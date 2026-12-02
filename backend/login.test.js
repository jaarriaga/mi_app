import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createLoginSessions } from './src/services/login_session.js';
import { createLoginMailer } from './src/services/login_mail.js';
import { createApp } from './server.js';

function fixture() {
  let time = 1000000, sent, saves = 0;
  const store = { records: [], save() { saves++; } };
  const sessions = createLoginSessions({ store, now: () => time,
    sendCode: async (email, code) => { sent = { email, code }; } });
  return { sessions, store, get sent() { return sent; }, get saves() { return saves; }, advance(ms) { time += ms; } };
}
const user = { userId: 2, email: 'usuario@example.com' };
test('el correo verifica la sesión y autoriza compras digitales sin otorgar administración', async () => {
  const f = fixture();
  const challenge = await f.sessions.start({ ...user, role: 'administrador' }, 'fixture-ip');
  assert.match(challenge.challengeId, /^[a-f0-9]{64}$/);
  assert.equal(challenge.code, undefined); assert.equal(challenge.token, undefined);
  const result = f.sessions.verify({ challengeId: challenge.challengeId, code: f.sent.code }, 'fixture-ip');
  assert.match(result.token, /^sga_[a-f0-9]{64}$/);
  assert.equal(result.scope, 'catalog:read'); assert.equal(result.userId, 2);
  assert.equal(f.sessions.authorize(result.token).role, 'usuario');
  assert.equal(f.sessions.authorizeDigital(result.token).subject, f.sessions.authorize(result.token).subject);
  assert.equal(f.store.records[0].token, undefined);
  assert.equal(JSON.stringify(f.store.records).includes(result.token), false);
  assert.equal(JSON.stringify(f.store.records).includes(user.email), false);
  assert.ok(f.saves > 0);
  assert.throws(() => f.sessions.verify({ challengeId: challenge.challengeId, code: f.sent.code }, 'fixture-ip'), error => error.code === 'LOGIN_INVALID_CODE');
  const restarted = createLoginSessions({ store: f.store, now: () => 1000001, sendCode: () => assert.fail('No enviar más correos') });
  assert.equal(restarted.authorize(result.token).userId, 2);
  restarted.revoke(result.token);
  assert.throws(() => f.sessions.authorize(result.token), error => error.status === 401);
});

test('una sesión antigua solo de catálogo requiere iniciar sesión de nuevo para comprar', async () => {
  const f = fixture();
  const challenge = await f.sessions.start(user, 'fixture-ip');
  const result = f.sessions.verify({ challengeId: challenge.challengeId, code: f.sent.code }, 'fixture-ip');
  f.store.records[0].scopes = ['catalog:read'];
  assert.equal(f.sessions.authorize(result.token).userId, 2);
  assert.throws(() => f.sessions.authorizeDigital(result.token), e => e.code === 'DIGITAL_LOGIN_REQUIRED');
});
test('cinco intentos fallidos y vencimiento invalidan el desafío', async () => {
  const f = fixture();
  const challenge = await f.sessions.start(user, 'fixture-ip');
  const wrong = f.sent.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.throws(() => f.sessions.verify({ challengeId: challenge.challengeId, code: wrong }, 'fixture-ip'));
  assert.throws(() => f.sessions.verify({ challengeId: challenge.challengeId, code: f.sent.code }, 'fixture-ip'));
  f.advance(61000);
  const next = await f.sessions.start(user, 'fixture-ip');
  f.advance(300001);
  assert.throws(() => f.sessions.verify({ challengeId: next.challengeId, code: f.sent.code }, 'fixture-ip'));
});
test('limita envíos por correo/IP y reemplaza el desafío anterior', async () => {
  const f = fixture();
  const first = await f.sessions.start(user, 'fixture-ip');
  const oldCode = f.sent.code;
  await assert.rejects(f.sessions.start({ ...user, email: user.email.toUpperCase() }, 'other-ip'), error => error.status === 429);
  f.advance(61000);
  await f.sessions.start(user, 'fixture-ip');
  assert.throws(() => f.sessions.verify({ challengeId: first.challengeId, code: oldCode }, 'fixture-ip'));
  f.advance(61000); await f.sessions.start(user, 'fixture-ip');
  f.advance(61000);
  await assert.rejects(f.sessions.start(user, 'other-ip'), error => error.status === 429);
  await assert.rejects(f.sessions.start({ ...user, email: 'bad\r\nBcc:attacker@example.com' }, 'fixture-ip'), error => error.status === 400);
});
test('sesión caducada, error de correo y almacén dañado fallan sin filtrar secretos', async () => {
  const f = fixture();
  const challenge = await f.sessions.start(user, 'fixture-ip');
  const result = f.sessions.verify({ challengeId: challenge.challengeId, code: f.sent.code }, 'fixture-ip');
  f.advance(12 * 60 * 60000);
  assert.throws(() => f.sessions.authorize(result.token), error => error.status === 401);
  const broken = createLoginSessions({ store: { records: [], save() {} }, sendCode: async () => { throw Error('fixture-secret'); } });
  await assert.rejects(broken.start(user, 'fixture-ip'), error => error.code === 'LOGIN_MAIL_FAILED' && !error.message.includes('fixture-secret'));
  const corrupt = createLoginSessions({ store: { records: null, save() { assert.fail(); } }, sendCode: () => assert.fail() });
  await assert.rejects(corrupt.start(user, 'fixture-ip'), error => error.code === 'LOGIN_STORAGE_FAILED');
});
test('SMTP reutiliza configuración local, prioriza entorno y conserva TLS', async () => {
  let options, message, closes = 0;
  const resolveHost = async hostname => { assert.equal(hostname, 'smtp.gmail.com'); return { address: '192.0.2.1' }; };
  const transportFactory = config => { options = config; return {
    async sendMail(value) { message = value; }, close() { closes++; },
  }; };
  await createLoginMailer({ env: {}, readLocal: () => ({ SMTP_USERNAME: 'sender@example.com', SMTP_PASSWORD: 'fixture-password' }), transportFactory, resolveHost })(user.email, '123456');
  assert.equal(options.host, '192.0.2.1'); assert.equal(options.auth.pass, 'fixture-password');
  assert.equal(options.service, undefined); assert.equal(options.port, 587); assert.equal(options.secure, false);
  assert.equal(options.requireTLS, true); assert.equal(options.tls.servername, 'smtp.gmail.com');
  assert.equal(options.tls.rejectUnauthorized, true); assert.equal(options.debug, false);
  assert.equal(message.to, user.email); assert.ok(message.text.includes('123456')); assert.equal(closes, 1);
  await createLoginMailer({ env: { SMTP_USERNAME: 'server@example.com', SMTP_PASSWORD: 'env-password' },
    readLocal: () => assert.fail('No leer configuración local'), transportFactory, resolveHost })(user.email, '123456');
  assert.equal(options.auth.user, 'server@example.com');
  await assert.rejects(createLoginMailer({ env: {}, readLocal: () => ({}), transportFactory, resolveHost })(user.email, '123456'), error => error.code === 'LOGIN_MAIL_NOT_CONFIGURED');
});
test('fallos SMTP/DNS se registran solo como códigos sin exponer contraseña, correo ni código', async () => {
  const events = [];
  const env = { SMTP_USERNAME: 'sender@example.com', SMTP_PASSWORD: 'fixture-secret' };
  const failing = createLoginMailer({ env, resolveHost: async () => ({ address: '192.0.2.1' }), logger: event => events.push(event),
    transportFactory: () => ({ async sendMail() { throw Object.assign(Error('fixture-secret 123456 sender@example.com'), { code: 'EAUTH', responseCode: 535 }); }, close() {} }) });
  await assert.rejects(failing(user.email, '123456'), error => error.code === 'LOGIN_MAIL_FAILED');
  assert.deepEqual(events[0], { module: 'login', event: 'mail_failed', code: 'EAUTH', smtpStatus: 535 });
  const dnsFailure = createLoginMailer({ env, logger: event => events.push(event), resolveHost: async () => { throw Error('fixture-secret'); },
    transportFactory: () => assert.fail('No conectar si DNS falla') });
  await assert.rejects(dnsFailure(user.email, '123456'), error => error.code === 'LOGIN_MAIL_FAILED');
  assert.equal(events[1].code, 'SMTP_FAILED');
  for (const secret of ['fixture-secret', '123456', 'sender@example.com']) assert.equal(JSON.stringify(events).includes(secret), false);
});
test('HTTP login completo autoriza catálogo automáticamente y logout revoca la sesión', async t => {
  const f = fixture(); let catalogCalls = 0;
  const app = createApp({ store: { records: {}, save() {} }, loginSessions: f.sessions,
    servicesOptions: { catalog: { async readCatalog() { catalogCalls++; return { products: [], total: 0 }; } } } });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, token) => fetch(`${base}${path}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const start = await post('/auth/login-code', user);
  assert.equal(start.status, 200); assert.equal(start.headers.get('cache-control'), 'private, no-store');
  const challenge = await start.json(); assert.equal(challenge.code, undefined);
  const verify = await post('/auth/verify-code', { challengeId: challenge.challengeId, code: f.sent.code });
  assert.equal(verify.status, 200); const session = await verify.json();
  const headers = { Authorization: `Bearer ${session.token}` };
  assert.equal((await fetch(`${base}/services/catalog`)).status, 401);
  assert.equal((await fetch(`${base}/services/catalog`, { headers })).status, 200); assert.equal(catalogCalls, 1);
  assert.equal((await post('/auth/logout', {}, session.token)).status, 200);
  assert.equal((await fetch(`${base}/services/catalog`, { headers })).status, 401);
  assert.equal((await post('/auth/verify-code', { challengeId: challenge.challengeId, code: f.sent.code })).status, 401);
});
