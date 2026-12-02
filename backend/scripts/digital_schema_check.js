import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Read-only inspection. Does not import server/dotenv, migrate, print rows or call providers.
const file = resolve(process.argv[2] || fileURLToPath(new URL('../data/digital.sqlite', import.meta.url)));
let db;
try {
  db = new DatabaseSync(file, { readOnly: true });
  const version = db.prepare('PRAGMA user_version').get().user_version;
  const tables = ['digital_orders', 'digital_payments', 'gestopago_attempts', 'digital_jobs'];
  const counts = Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));
  console.log(JSON.stringify({ version, counts,
    integrityOk: db.prepare('PRAGMA integrity_check').all().every(row => row.integrity_check === 'ok'),
    foreignKeyIssues: db.prepare('PRAGMA foreign_key_check').all().length,
    migration: version === 1 ? 'REVIEW_002_DEMO_BEFORE_APPROVING' : version === 2 ? 'CURRENT' : 'UNSUPPORTED' }));
} catch { console.error('DIGITAL_SCHEMA_CHECK_FAILED'); process.exitCode = 1; }
finally { db?.close(); }
