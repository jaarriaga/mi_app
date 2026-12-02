import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { GestopagoError } from '../services/gestopago_error.js';

export const catalogDay = 86400000;
export const catalogAttemptWindow = 60000;
const applicationId = 1196442435;
export const defaultCatalogDatabase = process.env.DATA_DIR ? `${process.env.DATA_DIR}/gestopago-catalog.sqlite` : fileURLToPath(new URL('../../data/gestopago-catalog.sqlite', import.meta.url));
export const defaultLegacyCatalog = process.env.DATA_DIR ? `${process.env.DATA_DIR}/gestopago-catalog.json` : fileURLToPath(new URL('../../data/gestopago-catalog.json', import.meta.url));
const fail = () => { throw new GestopagoError(503, 'GESTOPAGO_STORAGE_FAILED'); };
export function catalogLocalDay(time, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(time);
  const value = type => parts.find(p => p.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}
function validTime(t) { return Number.isSafeInteger(t) && t >= 0 && t <= 8640000000000000 - catalogDay; }
export function validateSnapshot(s) {
  if (!s || !Array.isArray(s.products) || !s.products.length || s.products.length > 20000 ||
      !validTime(s.fetchedAtMs) || Date.parse(s.fetchedAt) !== s.fetchedAtMs ||
      typeof s.complete !== 'boolean' || typeof s.stale !== 'boolean' || s.total !== s.products.length ||
      new Set(s.products.map(p => p.idProducto)).size !== s.products.length ||
      s.products.some(p => !Number.isSafeInteger(p.idProducto) || p.idProducto < 1 ||
        !Number.isSafeInteger(p.idServicio) || p.idServicio < 1)) fail();
  const inspect = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (/token|password|authorization|secret|credential|api.?key|^signed$|^iv$/i.test(key)) fail();
      inspect(child);
    }
  };
  inspect(s);
}

// Independent database: no changes to digital.sqlite or its payment migrations.
export function openCatalogStore({ filename = defaultCatalogDatabase, legacyFile = process.env.GESTOPAGO_CATALOG_SEED_FILE || defaultLegacyCatalog, now = Date.now } = {}) {
  let db;
  try {
    if (filename !== ':memory:' && !isAbsolute(filename)) fail();
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    db = new DatabaseSync(filename);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    const atomic = fn => {
      db.exec('BEGIN IMMEDIATE');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    };
    atomic(() => {
      const id = db.prepare('PRAGMA application_id').get().application_id;
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (id === 0 && version === 0 && db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n === 0) {
        db.exec(readFileSync(new URL('../db/migrations/001_catalog.sql', import.meta.url), 'utf8'));
        db.exec(`PRAGMA application_id=${applicationId}`);
      } else if (id !== applicationId || version !== 1) fail();
    });
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    atomic(() => {
      if (db.prepare('SELECT 1 FROM catalog_import WHERE id=1').get()) return;
      let legacy = { attempts: [] }, hash = null;
      if (legacyFile && existsSync(legacyFile)) {
        const raw = readFileSync(legacyFile, 'utf8');
        hash = createHash('sha256').update(raw).digest('hex');
        legacy = JSON.parse(raw.replace(/^\uFEFF/, ''));
        if (!legacy || Object.keys(legacy).some(k => !['attempts','snapshot','retryAt'].includes(k)) ||
            !Array.isArray(legacy.attempts) || legacy.attempts.some(t => !validTime(t)) ||
            (legacy.retryAt !== undefined && !validTime(legacy.retryAt))) fail();
        if (legacy.snapshot) validateSnapshot(legacy.snapshot);
      }
      if (legacy.snapshot) db.prepare("INSERT INTO catalog_snapshots(fetched_at,snapshot_json,origin) VALUES(?,?,'legacy')")
        .run(legacy.snapshot.fetchedAtMs, JSON.stringify(legacy.snapshot));
      for (const time of legacy.attempts) db.prepare(`INSERT INTO catalog_attempts
        (id,origin,reserved_at,finished_at,local_day,timezone,state,error_code) VALUES(?,'legacy',?,?,?,'UTC','IMPORTED','LEGACY_RESULT_UNKNOWN')`)
        .run(randomUUID(), time, time, catalogLocalDay(time, 'UTC'));
      db.prepare('INSERT INTO catalog_import VALUES(1,?,?,?)').run(now(), hash, legacy.retryAt || 0);
      if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) fail();
    });
    function readSnapshot() {
      const row = db.prepare('SELECT snapshot_json FROM catalog_snapshots ORDER BY id DESC LIMIT 1').get();
      return row ? JSON.parse(row.snapshot_json) : null;
    }
    function nextAllowedAt() {
      const last = db.prepare(`SELECT MAX(MAX(reserved_at,COALESCE(dispatched_at,0),
        COALESCE(finished_at,reserved_at+${catalogAttemptWindow}))) AS at FROM catalog_attempts`).get().at;
      const snapshot = db.prepare('SELECT MAX(fetched_at) AS at FROM catalog_snapshots').get().at;
      const legacy = db.prepare('SELECT legacy_retry_at FROM catalog_import WHERE id=1').get().legacy_retry_at;
      return Math.max(last === null ? 0 : last + catalogDay, snapshot === null ? 0 : snapshot + catalogDay, legacy);
    }
    function status() {
      return { nextAllowedAt: nextAllowedAt(), attempts: db.prepare('SELECT count(*) AS n FROM catalog_attempts').get().n,
        lastAttempt: db.prepare('SELECT * FROM catalog_attempts ORDER BY reserved_at DESC,rowid DESC LIMIT 1').get() || null };
    }
    function reserve(time, timezone) {
      if (!validTime(time)) fail();
      const localDay = catalogLocalDay(time, timezone);
      return atomic(() => {
        if (time < nextAllowedAt()) return null;
        const previous = db.prepare('SELECT reserved_at FROM catalog_attempts ORDER BY reserved_at DESC LIMIT 1').get();
        if (previous && catalogLocalDay(previous.reserved_at, timezone) === localDay) return null;
        if (db.prepare("SELECT 1 FROM catalog_attempts WHERE origin='automatic' AND local_day=?").get(localDay)) return null;
        // A crashed attempt is retained, never replayed or released for retry.
        db.prepare("UPDATE catalog_attempts SET state='UNCERTAIN',error_code='CATALOG_PROCESS_INTERRUPTED' WHERE state IN ('RESERVED','SENT')").run();
        const id = randomUUID();
        db.prepare(`INSERT INTO catalog_attempts(id,origin,reserved_at,local_day,timezone,state)
          VALUES(?,'automatic',?,?,?,'RESERVED')`).run(id, time, localDay, timezone);
        return id;
      });
    }
    function markDispatched(id, time) {
      return atomic(() => {
        const a = db.prepare('SELECT * FROM catalog_attempts WHERE id=?').get(id);
        if (!a || a.state !== 'RESERVED' || time < a.reserved_at || time >= a.reserved_at + catalogAttemptWindow)
          throw new GestopagoError(503, 'CATALOG_RESERVATION_EXPIRED');
        db.prepare("UPDATE catalog_attempts SET state='SENT',dispatched_at=? WHERE id=?").run(time, id);
      });
    }
    function finish(id, time, { snapshot = null, httpStatus = null, providerCode = null, errorCode = null } = {}) {
      if (!validTime(time) || (httpStatus !== null && (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)) ||
          (providerCode !== null && !/^\d{2}$/.test(providerCode)) || (errorCode !== null && !/^[A-Z][A-Z0-9_]{0,79}$/.test(errorCode))) fail();
      if (snapshot) validateSnapshot(snapshot);
      return atomic(() => {
        const a = db.prepare('SELECT * FROM catalog_attempts WHERE id=?').get(id);
        if (!a || !['RESERVED','SENT'].includes(a.state) || time < a.reserved_at) fail();
        if (snapshot && (a.state !== 'SENT' || !snapshot.complete || snapshot.stale)) fail();
        if (snapshot) db.prepare("INSERT INTO catalog_snapshots(fetched_at,snapshot_json,origin,attempt_id) VALUES(?,?,'remote',?)")
          .run(snapshot.fetchedAtMs, JSON.stringify(snapshot), id);
        db.prepare('UPDATE catalog_attempts SET state=?,finished_at=?,http_status=?,provider_code=?,error_code=? WHERE id=?')
          .run(snapshot ? 'SUCCEEDED' : a.state === 'SENT' && (!httpStatus || (errorCode === 'INVALID_CATALOG' && (!providerCode || providerCode === '01'))) ? 'UNCERTAIN' : 'FAILED',
            time, httpStatus, providerCode, errorCode, id);
      });
    }
    return { readSnapshot, status, reserve, markDispatched, finish,
      attempts: () => db.prepare('SELECT * FROM catalog_attempts ORDER BY reserved_at,rowid').all(),
      integrity: () => ({ ok: db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok',
        foreignKeyIssues: db.prepare('PRAGMA foreign_key_check').all().length }), close: () => db.close() };
  } catch { try { db?.close(); } catch {} fail(); }
}
