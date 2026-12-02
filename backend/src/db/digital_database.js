import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath } from '../services/data_path.js';

export function openDigitalDatabase(filename = dataPath('digital.sqlite'),
  { allowUpgrade = process.env.DIGITAL_SCHEMA_V2_APPROVED === 'true' } = {}) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > 2) throw Error('Unsupported digital database version');
    if (version === 1 && !allowUpgrade) throw Error('DIGITAL_SCHEMA_V2_REVIEW_REQUIRED');
    if (version === 0) db.exec(readFileSync(new URL('./migrations/001_digital.sql', import.meta.url), 'utf8'));
    if (version < 2) {
      db.exec('PRAGMA foreign_keys=OFF');
      try {
        db.exec(readFileSync(new URL('./migrations/002_demo.sql', import.meta.url), 'utf8'));
        if (db.prepare('PRAGMA foreign_key_check').all().length) throw Error('DIGITAL_MIGRATION_FOREIGN_KEYS');
        db.exec('COMMIT');
      } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
      finally { db.exec('PRAGMA foreign_keys=ON'); }
    }
    return db;
  } catch (error) { db.close(); throw error; }
}

// No await dentro de una transacción. BEGIN IMMEDIATE serializa escritores incluso entre procesos.
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
