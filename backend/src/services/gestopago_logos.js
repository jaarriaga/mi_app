import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GestopagoError } from './gestopago_error.js';
import { createGestopagoClient } from './gestopago_client.js';
import { validLogo, maxLogoBytes } from './gestopago_png.js';
import { dataPath } from './data_path.js';

const week = 7 * 24 * 60 * 60 * 1000;
export function logoStore({ directory = dataPath('gestopago-logos'), seedDirectory = process.env.GESTOPAGO_LOGO_SEED_DIR } = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = id => {
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new GestopagoError(400, 'INVALID_SERVICE_ID');
    return `${directory}/${id}`;
  };
  return {
    read(id) {
      const cached = `${path(id)}.png`;
      const file = existsSync(cached) || !seedDirectory ? cached : `${seedDirectory}/${id}.png`;
      try {
        const stats = statSync(file);
        return stats.size <= maxLogoBytes ? { bytes: readFileSync(file), fetchedAt: stats.mtimeMs } : null;
      }
      catch { return null; }
    },
    retryAt(id) {
      try { const at = JSON.parse(readFileSync(`${path(id)}.retry.json`, 'utf8')); return Number.isFinite(at) ? at : 0; }
      catch { return 0; }
    },
    retry(id, at) {
      const file = `${path(id)}.retry.json`;
      if (!at) { if (existsSync(file)) unlinkSync(file); return; }
      writeFileSync(file, JSON.stringify(at), { mode: 0o600 });
    },
    write(id, bytes) {
      const file = `${path(id)}.png`;
      writeFileSync(`${file}.tmp`, bytes, { mode: 0o600 }); renameSync(`${file}.tmp`, file);
      const files = readdirSync(directory).filter(name => /^\d+\.png$/.test(name)).map(name => {
        const target = `${directory}/${name}`, stats = statSync(target);
        return { target, size: stats.size, at: stats.mtimeMs };
      }).sort((a, b) => a.at - b.at);
      let total = files.reduce((sum, item) => sum + item.size, 0);
      for (const item of files) {
        if (total <= 64 * 1024 * 1024) break;
        if (item.target !== file) { unlinkSync(item.target); total -= item.size; }
      }
    },
  };
}

export function createLogoService({ store = logoStore(), client = createGestopagoClient(), now = Date.now,
  logger = event => console.info(JSON.stringify(event)), concurrency = 4,
} = {}) {
  const pending = new Map(), queue = [];
  let active = 0;
  async function slot(fn) {
    if (active >= concurrency) await new Promise(resolve => queue.push(resolve));
    else active++;
    try { return await fn(); }
    finally { const next = queue.shift(); if (next) next(); else active--; }
  }
  return {
    async get(id) {
      if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new GestopagoError(400, 'INVALID_SERVICE_ID');
      const saved = store.read(id), cached = saved && validLogo(saved.bytes) ? saved : null;
      if (cached && now() - cached.fetchedAt < week) return cached.bytes;
      if (now() < store.retryAt(id)) {
        if (cached) return cached.bytes;
        throw new GestopagoError(503, 'GESTOPAGO_LOGO_RETRY_LATER');
      }
      if (pending.has(id)) return pending.get(id);
      // Cola acotada para que una página muy grande no acumule peticiones upstream.
      if (pending.size >= 64) throw new GestopagoError(429, 'SERVICES_RATE_LIMIT');
      const request = slot(async () => {
        try {
          const bytes = await client.getLogo(id);
          if (!validLogo(bytes)) throw new GestopagoError(502, 'GESTOPAGO_INVALID_LOGO');
          store.write(id, bytes); store.retry(id, 0);
          return bytes;
        } catch (error) {
          const code = error instanceof GestopagoError ? error.code : 'GESTOPAGO_LOGO_FAILED';
          try { store.retry(id, now() + 60 * 60 * 1000); } catch { /* No ocultar el error original. */ }
          logger({ module: 'gestopago', event: 'logo_failed', service: id, code });
          if (cached) return cached.bytes;
          throw error instanceof GestopagoError ? error : new GestopagoError(502, code);
        }
      });
      pending.set(id, request);
      try { return await request; } finally { pending.delete(id); }
    },
  };
}
