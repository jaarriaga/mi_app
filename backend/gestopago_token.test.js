import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import dotenv from 'dotenv';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { createGestopagoTokenStore, updateTokenEnvironment, tokenLifetime } from './src/services/gestopago_token_store.js';
import { createGestopagoDemoSupplier } from './src/services/gestopago_demo_supplier.js';

const credentials = { GESTOPAGO_DISTRIBUIDOR_ID: 'fixture-distributor', GESTOPAGO_CODIGO_DISPOSITIVO: 'fixture-device', GESTOPAGO_PASSWORD: 'fixture-password' };
const catalog = '<RESPONSE><MENSAJE><CODIGO>01</CODIGO></MENSAJE><PRODUCTOS/></RESPONSE>';
function fixture(t, source = '# Local settings\r\nPORT=3000\r\nSMTP_PASSWORD="fixture # password"\r\n') {
  const dir = mkdtempSync(join(tmpdir(), 'gestopago-token-')), file = join(dir, '.env');
  writeFileSync(file, source, { mode: 0o600 });
  t.after(() => {
    for (const name of readdirSync(dir)) rmSync(join(dir, name), { force: true });
    rmdirSync(dir);
  });
  let clock = 1800000000000, auth = 0;
  const headers = [], now = () => clock;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/authenticate/')) return new Response(JSON.stringify({ success: true, token: `fixture-token-${++auth}+/==#opaque` }));
    headers.push(options.headers.Authorization); return new Response(catalog);
  };
  const store = (prefix = 'GESTOPAGO') => createGestopagoTokenStore({ file, prefix });
  return { dir, file, now, fetchImpl, headers, store, get auth() { return auth; }, advance: ms => clock += ms,
    client(options = {}) { return createGestopagoClient({ env: credentials, now, fetchImpl, tokenStore: store(), ...options }); },
    env() { return dotenv.parse(readFileSync(file)); } };
}

test('token persists in .env, survives client restart, and refreshes only at the 24-hour boundary', async t => {
  const f = fixture(t), first = f.client();
  await first.getCatalog({ beforeRequest() {} }); assert.equal(f.auth, 1);
  const saved = f.env();
  assert.equal(saved.GESTOPAGO_TOKEN, 'fixture-token-1+/==#opaque');
  assert.equal(Date.parse(saved.GESTOPAGO_TOKEN_OBTAINED_AT), f.now());
  assert.equal(Date.parse(saved.GESTOPAGO_TOKEN_EXPIRES_AT), f.now() + tokenLifetime);
  assert.equal(saved.SMTP_PASSWORD, 'fixture # password');
  f.advance(tokenLifetime - 1);
  await f.client().getCatalog({ beforeRequest() {} }); await first.getCatalog({ beforeRequest() {} }); assert.equal(f.auth, 1);
  f.advance(1); await f.client().getCatalog({ beforeRequest() {} }); await first.getCatalog({ beforeRequest() {} });
  assert.equal(f.auth, 2); assert.equal(f.headers.at(-1), 'Bearer fixture-token-2+/==#opaque');
  assert.deepEqual(readdirSync(f.dir), ['.env']);
});

test('simultaneous requests from multiple clients share one persisted authentication', async t => {
  const f = fixture(t), a = f.client(), b = f.client();
  await Promise.all([a.getCatalog({ beforeRequest() {} }), a.getCatalog({ beforeRequest() {} }), b.getCatalog({ beforeRequest() {} }), f.client().getCatalog({ beforeRequest() {} })]);
  assert.equal(f.auth, 1); assert.equal(new Set(f.headers).size, 1);
});

test('updating tokens preserves BOM, CRLF, comments, credentials and multiline values', () => {
  const source = '\uFEFF# original\r\nPORT=3000 # port\r\nSMTP_PASSWORD="secret # untouched"\r\n' +
    'PRIVATE_VALUE="line one\r\nGESTOPAGO_TOKEN=inside-a-secret\r\nline three"\r\n' +
    "export GESTOPAGO_TOKEN='old' # token\r\nGESTOPAGO_TOKEN=duplicate\r\nGESTOPAGO_DEMO_TOKEN='separate'\r\n";
  const output = updateTokenEnvironment(source, { GESTOPAGO_TOKEN: 'new+/==#opaque' });
  const before = dotenv.parse(source), after = dotenv.parse(output);
  assert.equal(output.slice(0, source.indexOf('export GESTOPAGO_TOKEN')), source.slice(0, source.indexOf('export GESTOPAGO_TOKEN')));
  assert.equal(after.GESTOPAGO_TOKEN, 'new+/==#opaque');
  for (const key of ['PORT', 'SMTP_PASSWORD', 'PRIVATE_VALUE', 'GESTOPAGO_DEMO_TOKEN']) assert.equal(after[key], before[key]);
  assert.ok(!/(?<!\r)\n/.test(output)); assert.ok(output.startsWith('\uFEFF'));
  assert.equal((output.match(/^GESTOPAGO_TOKEN=/gm) || []).length, 2); // One is inside the preserved multiline secret.
});

test('provider tokens containing quotes or hash round-trip without .env injection', () => {
  for (const token of ['opaque#tail', "opaque'quoted", 'opaque"quoted', 'opaque`quoted', String.raw`opaque\nvalue`]) {
    const output = updateTokenEnvironment('PORT=3000\n', { GESTOPAGO_TOKEN: token });
    assert.equal(dotenv.parse(output).GESTOPAGO_TOKEN, token); assert.equal(dotenv.parse(output).PORT, '3000');
  }
  assert.throws(() => updateTokenEnvironment('PORT=3000\n', { GESTOPAGO_TOKEN: 'fake\nPORT=1' }),
    e => e.code === 'GESTOPAGO_TOKEN_STORAGE_FAILED');
});

test('changed credentials or inconsistent/future expiry cannot reuse a cached token', async t => {
  const f = fixture(t); await f.client().getCatalog({ beforeRequest() {} });
  const original = readFileSync(f.file, 'utf8');
  await f.client({ env: { ...credentials, GESTOPAGO_PASSWORD: 'changed-fixture-password' } }).getCatalog({ beforeRequest() {} });
  assert.equal(f.auth, 2);
  for (const values of [
    { GESTOPAGO_TOKEN_OBTAINED_AT: new Date(f.now() + 1000).toISOString() },
    { GESTOPAGO_TOKEN_EXPIRES_AT: new Date(f.now() + 2 * tokenLifetime).toISOString() },
    { GESTOPAGO_TOKEN_OBTAINED_AT: '' },
    { GESTOPAGO_TOKEN_PROFILE: '' },
  ]) {
    writeFileSync(f.file, updateTokenEnvironment(original, values));
    const before = f.auth; await f.client().getCatalog({ beforeRequest() {} }); assert.equal(f.auth, before + 1);
  }
});

test('catalog EXPIRED invalidates without retry; a later authorized attempt renews safely', async t => {
  const f = fixture(t), first = f.client(); await first.getCatalog({ beforeRequest() {} });
  let requests = 0;
  const second = f.client({ fetchImpl: async (url, options) => {
    if (!url.endsWith('/authenticate/') && ++requests === 1) return new Response('{"success":false,"token":"EXPIRED"}', { status: 403 });
    return f.fetchImpl(url, options);
  } });
  await assert.rejects(second.getCatalog({ beforeRequest() {} }), e => e.code === 'GESTOPAGO_TOKEN_EXPIRED');
  assert.equal(f.auth, 1); assert.equal(requests, 1);
  f.advance(tokenLifetime);
  await f.client().getCatalog({ beforeRequest() {} }); assert.equal(f.auth, 2);
  await first.invalidateAuthentication('fixture-token-1+/==#opaque');
  await f.client().getCatalog({ beforeRequest() {} }); assert.equal(f.auth, 2);
  assert.equal(f.env().GESTOPAGO_TOKEN_REJECTED, 'false');
});

test('a rejected token is not resurrected by restarting the client', async t => {
  const f = fixture(t), client = f.client(); await client.getCatalog({ beforeRequest() {} });
  await client.invalidateAuthentication(); assert.equal(f.env().GESTOPAGO_TOKEN_REJECTED, 'true');
  await f.client().getCatalog({ beforeRequest() {} }); assert.equal(f.auth, 2); assert.equal(f.env().GESTOPAGO_TOKEN_REJECTED, 'false');
});

test('ordinary 403 or business response 05 does not trigger repeated authentication', async t => {
  const f = fixture(t); await f.client().getCatalog({ beforeRequest() {} });
  await assert.rejects(f.client({ fetchImpl: async () => new Response('{"success":false,"token":"INVALID"}', { status: 403 }) }).getCatalog({ beforeRequest() {} }),
    e => e.code === 'GESTOPAGO_FORBIDDEN');
  const xml = '<RESPONSE><MENSAJE><CODIGO>05</CODIGO><TEXTO>Origen Valido</TEXTO></MENSAJE></RESPONSE>';
  assert.equal(await f.client({ fetchImpl: async () => new Response(xml) }).getCatalog({ beforeRequest() {} }), xml);
  assert.equal(f.auth, 1); assert.equal(f.env().GESTOPAGO_TOKEN_REJECTED, 'false');
});

test('catalog and DEMO caches remain separate, with concurrent updates preserving both', async t => {
  const f = fixture(t), a = f.client(), b = f.client({ tokenStore: f.store('GESTOPAGO_DEMO') });
  await Promise.all([a.getCatalog({ beforeRequest() {} }), b.getCatalog({ beforeRequest() {} })]); assert.equal(f.auth, 2);
  const saved = f.env(); assert.ok(saved.GESTOPAGO_TOKEN); assert.ok(saved.GESTOPAGO_DEMO_TOKEN);
  assert.notEqual(saved.GESTOPAGO_TOKEN, saved.GESTOPAGO_DEMO_TOKEN);
  await Promise.all([f.client().getCatalog({ beforeRequest() {} }), f.client({ tokenStore: f.store('GESTOPAGO_DEMO') }).getCatalog({ beforeRequest() {} })]);
  assert.equal(f.auth, 2); assert.equal(f.env().SMTP_PASSWORD, 'fixture # password');
});

test('DEMO token renewal metadata does not change purchase profile binding', () => {
  const env = { GESTOPAGO_DEMO_CONFIRMED: 'true', GESTOPAGO_DEMO_BASE_URL: 'https://gestopago.portalventas.net/sistema',
    GESTOPAGO_DEMO_DISTRIBUIDOR_ID: 'fixture', GESTOPAGO_DEMO_CODIGO_DISPOSITIVO: 'fixture', GESTOPAGO_DEMO_PASSWORD: 'fixture',
    GESTOPAGO_DEMO_UNIDAD: '083', GESTOPAGO_DEMO_TIMEZONE: 'America/Mexico_City',
    GESTOPAGO_DEMO_AES_KEY_BASE64: Buffer.alloc(32, 1).toString('base64'), GESTOPAGO_DEMO_AES_IV_BASE64: Buffer.alloc(16, 2).toString('base64'),
    GESTOPAGO_DEMO_AUDIT_KEY_BASE64: Buffer.alloc(32, 3).toString('base64') };
  const before = createGestopagoDemoSupplier({ env });
  const after = createGestopagoDemoSupplier({ env: { ...env, GESTOPAGO_DEMO_TOKEN: 'rotated-fixture-token',
    GESTOPAGO_DEMO_TOKEN_OBTAINED_AT: '2026-01-01T00:00:00.000Z', GESTOPAGO_DEMO_TOKEN_EXPIRES_AT: '2026-01-02T00:00:00.000Z',
    GESTOPAGO_DEMO_TOKEN_PROFILE: 'a'.repeat(64), GESTOPAGO_DEMO_TOKEN_REJECTED: 'false' } });
  before.validateProfile(); after.validateProfile(); assert.equal(before.profileId, after.profileId);
});

test('storage failures are sanitized and cannot overwrite an unrelated .env', async t => {
  const f = fixture(t), original = readFileSync(f.file, 'utf8');
  const store = createGestopagoTokenStore({ file: join(f.dir, 'missing-parent', '.env') });
  await assert.rejects(f.client({ tokenStore: store }).getCatalog({ beforeRequest() {} }), e => e.code === 'GESTOPAGO_TOKEN_STORAGE_FAILED' && !e.message.includes('fixture-token'));
  assert.equal(readFileSync(f.file, 'utf8'), original);
  assert.deepEqual(readdirSync(f.dir), ['.env']);
});

test('failed authentication never persists an invalid response or credentials', async t => {
  const f = fixture(t), original = readFileSync(f.file, 'utf8');
  for (const data of [{ success: false, token: 'fixture-rejected' }, { success: true, token: '' }, { success: true, token: 'token\nPORT=1' }]) {
    await assert.rejects(f.client({ fetchImpl: async () => new Response(JSON.stringify(data)) }).getCatalog({ beforeRequest() {} }), e => e.code === 'GESTOPAGO_AUTH_FAILED');
    assert.equal(readFileSync(f.file, 'utf8'), original);
  }
});
