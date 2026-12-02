import test from 'node:test';
import assert from 'node:assert/strict';
import { neonConnectionConfig, checkNeonConnection, publicNeonError } from './src/db/neon_connection.js';

const url = 'postgresql://fixture:fixture-only-password@ep-fixture-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

test('Neon connection configuration requires a private URL and verified TLS', () => {
  assert.throws(() => neonConnectionConfig({}), { code: 'NEON_DATABASE_URL_MISSING' });
  const config = neonConnectionConfig({ DATABASE_URL: url });
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.enableChannelBinding, true);
  assert.equal(config.connectionString, undefined);
  assert.equal(config.max, 2);
  assert.equal(config.database, 'neondb');
  for (const value of ['invalid', url.replace('postgresql:', 'http:'),
    url.replace('sslmode=require', 'sslmode=disable'), `${url}&sslrootcert=anything`,
    url.replace('.neon.tech', '.neon.tech.example.com'), `${url}&sslmode=require`]) {
    assert.throws(() => neonConnectionConfig({ DATABASE_URL: value }), { code: 'NEON_DATABASE_URL_INVALID' });
  }
});

test('Neon checker uses only a read-only transaction and releases its client', async () => {
  const queries = []; let released = false;
  const pool = { async connect() { return {
    async query(sql) { queries.push(sql); return { rows: [{ ok: 1 }] }; },
    release() { released = true; },
  }; } };
  assert.deepEqual(await checkNeonConnection(pool), { ok: true, provider: 'neon', readOnly: true });
  assert.deepEqual(queries, ['BEGIN READ ONLY', 'SELECT 1 AS ok', 'COMMIT']);
  assert.equal(released, true);
});

test('Neon checker rolls back on failure and public errors never include credentials', async () => {
  const queries = []; let released = false;
  const error = Object.assign(new Error('synthetic sensitive detail'), { code: '28P01' });
  const pool = { async connect() { return {
    async query(sql) { queries.push(sql); if (sql.startsWith('SELECT')) throw error; },
    release() { released = true; },
  }; } };
  await assert.rejects(checkNeonConnection(pool), error);
  assert.deepEqual(queries, ['BEGIN READ ONLY', 'SELECT 1 AS ok', 'ROLLBACK']);
  assert.equal(released, true);
  assert.equal(publicNeonError(error), 'NEON_AUTHENTICATION_FAILED');
  assert.equal(publicNeonError(new Error('private detail')), 'NEON_CONNECTION_FAILED');
});
