import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';

const wrappers = new WeakMap();
const tables = new Set(['app_users','app_products','app_cart','app_orders','app_order_items',
  'app_recovery','app_mail_receipts','digital_orders','digital_payments','gestopago_attempts',
  'digital_jobs','gestopago_events','catalog_import','catalog_attempts','catalog_snapshots',
  'cloud_sessions','cloud_documents','cloud_tokens','cloud_migrations']);
const serialTables = new Set(['app_users','app_products','app_cart','app_orders','app_order_items','digital_jobs','gestopago_events','catalog_snapshots']);

export function postgresSql(source, schema = 'mi_app', returning = false) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw Error('INVALID_DATABASE_SCHEMA');
  const ignore = /^\s*INSERT OR IGNORE\b/i.test(source);
  const inserted = source.match(/^\s*INSERT(?: OR IGNORE)? INTO\s+(\w+)/i)?.[1];
  source = source.replace(/\bINSERT OR IGNORE\b/gi, 'INSERT')
    .replace(/\bdesc(?=\s*(?:,\s*correo\b|=))/gi, '"desc"')
    .replace(/SUM\(estado='([^']+)'\)/g, "SUM(CASE WHEN estado='$1' THEN 1 ELSE 0 END)");
  let index = 0;
  let sql = source.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?|\b[a-zA-Z_][a-zA-Z0-9_]*\b/g, word => {
    if (word[0] === "'" || word[0] === '"') return word;
    if (word === '?') return `$${++index}`;
    if (word.toLowerCase() === 'createdat') return '"createdAT"';
    if (word.toLowerCase() === 'authorization') return '"authorization"';
    if (tables.has(word)) return `"${schema}"."${word}"`;
    return word;
  });
  if (ignore) sql += ' ON CONFLICT DO NOTHING';
  if (returning && serialTables.has(inserted)) sql += ' RETURNING id';
  return sql;
}

function postgresError(error) {
  if (['23505','23503','23514','23502'].includes(error.code)) {
    const safe = new Error('DATABASE_CONSTRAINT');
    safe.code = error.code === '23505' ? 'ERR_SQLITE_CONSTRAINT_UNIQUE' : 'ERR_SQLITE_CONSTRAINT';
    return safe;
  }
  return error;
}

export function postgresTypes() {
  return { getTypeParser(oid, format) {
    if ([20,1700].includes(oid) && format !== 'binary') return value => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || oid === 20 && !Number.isSafeInteger(parsed)) throw Error('DATABASE_NUMBER_OUT_OF_RANGE');
      return parsed;
    };
    return pg.types.getTypeParser(oid, format);
  } };
}

export function createPostgresDatabase(pool, schema = 'mi_app') {
  const scope = new AsyncLocalStorage();
  async function query(sql, args = [], returning = false) {
    try { return await (scope.getStore() || pool).query(postgresSql(sql, schema, returning), args); }
    catch (error) { throw postgresError(error); }
  }
  return { kind: 'postgres', pool, schema,
    async syncSequence(table) {
      if(!serialTables.has(table))throw Error('INVALID_SEQUENCE_TABLE');
      await query(`SELECT setval(pg_get_serial_sequence(?, 'id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM ${table}`,[`"${schema}"."${table}"`]);
    },
    prepare(sql) { return {
      async get(...args) { return (await query(sql, args)).rows[0]; },
      async all(...args) { return (await query(sql, args)).rows; },
      async run(...args) { const r = await query(sql, args, true); return { changes: r.rowCount, lastInsertRowid: r.rows[0]?.id }; },
    }; },
    async transaction(fn) {
      if (scope.getStore()) return fn();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const value = await scope.run(client, fn);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch {}
        throw postgresError(error);
      } finally { client.release(); }
    },
    async close() {}, // The application owns the shared pool, not individual repositories.
  };
}

// Existing SQLite files retain their schema and behavior. A queue prevents other
// requests from observing an open transaction while an async callback yields.
export function asyncDatabase(raw) {
  if (raw.kind === 'postgres' || raw.kind === 'async-sqlite') return raw;
  if (wrappers.has(raw)) return wrappers.get(raw);
  const scope = new AsyncLocalStorage();
  let tail = Promise.resolve();
  function serialize(fn) {
    if (scope.getStore()) return Promise.resolve().then(fn);
    const run = tail.then(() => scope.run(true, fn));
    tail = run.catch(() => {});
    return run;
  }
  const wrapper = { kind: 'async-sqlite', raw,
    prepare(sql) { return Object.fromEntries(['get','all','run'].map(method =>
      [method, (...args) => serialize(() => raw.prepare(sql)[method](...args))])); },
    transaction(fn) {
      if (scope.getStore()) return Promise.resolve().then(fn);
      return serialize(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try { const value = await fn(); raw.exec('COMMIT'); return value; }
        catch (error) { raw.exec('ROLLBACK'); throw error; }
      });
    },
    close() { return serialize(() => raw.close()); },
  };
  wrappers.set(raw, wrapper);
  return wrapper;
}
