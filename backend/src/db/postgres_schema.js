import { readFileSync } from 'node:fs';
import { postgresSql } from './async_database.js';

export const cloudTables = ['app_users','app_products','app_cart','app_orders','app_order_items',
  'app_recovery','app_mail_receipts','digital_orders','digital_payments','gestopago_attempts',
  'digital_jobs','gestopago_events','catalog_import','catalog_attempts','catalog_snapshots',
  'cloud_sessions','cloud_documents','cloud_tokens','cloud_migrations'];

export function checkedSchema(schema = 'mi_app') {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw Error('INVALID_DATABASE_SCHEMA');
  return schema;
}

export async function inspectPostgresSchema(pool, schema = 'mi_app') {
  checkedSchema(schema);
  const r = await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename', [schema]);
  return { schema, tables: r.rows.map(r => r.tablename) };
}

export async function assertPostgresSchema(pool, schema = 'mi_app') {
  const state = await inspectPostgresSchema(pool, schema);
  if (cloudTables.some(name => !state.tables.includes(name))) throw Error('NEON_SCHEMA_MIGRATION_REQUIRED');
  const r = await pool.query(`SELECT version FROM "${checkedSchema(schema)}".cloud_migrations ORDER BY version DESC LIMIT 1`);
  if (Number(r.rows[0]?.version) !== 1) throw Error('NEON_SCHEMA_UNSUPPORTED');
}

// Additive, reviewed schema initialization. Refuses any unrelated/nonempty namespace.
// SQLite migrations and files are never opened or modified by this function.
export async function migratePostgresSchema(pool, schema = 'mi_app') {
  checkedSchema(schema);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`mi-app-schema:${schema}`]);
    const state = await inspectPostgresSchema(client, schema);
    if (state.tables.length) {
      if (cloudTables.some(name => !state.tables.includes(name))) throw Error('NEON_SCHEMA_CONFLICT');
      await assertPostgresSchema(client, schema);
      await client.query('COMMIT');
      return { schema, version: 1, changed: false };
    }
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    const source = readFileSync(new URL('./migrations/003_postgres.sql', import.meta.url), 'utf8');
    await client.query(postgresSql(source, schema));
    await client.query('COMMIT');
    return { schema, version: 1, changed: true };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally { client.release(); }
}
