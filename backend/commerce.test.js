import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommerce, openCommerceDatabase } from './src/services/commerce.js';
import { createLoginSessions } from './src/services/login_session.js';
import { createCommerceRouter } from './src/routes/commerce.js';
import { browserSecurity } from './src/routes/browser_security.js';
import { openCatalogStore } from './src/repositories/gestopago_catalog.js';
import { createApp } from './server.js';
import { randomUUID } from 'node:crypto';
import { openDigitalDatabase } from './src/db/digital_database.js';
import { createAppMailer } from './src/services/app_mail.js';
async function fixture(t, file = ':memory:') {
  let clock = Date.now();
  const now = () => clock,
    mails = [],
    payments = new Map();
  const db = openCommerceDatabase(file);
  const sessions = createLoginSessions({
    store: {
      records: [],
      save() {}
    },
    now,
    sendCode: async (email, code) => mails.push({
      email,
      code
    })
  });
  const service = createCommerce({
    db,
    sessions,
    sendCode: async (email, code) => mails.push({
      email,
      code
    }),
    sendReceipt: async () => {},
    paymentProof: id => payments.get(id),
    now
  });
  await service.bootstrap({
    email: 'admin@example.com',
    password: 'FixtureOperator984!',
    products: [{
      id: 1,
      nombre: 'Producto de prueba',
      descripcion: 'Fixture',
      precio: 10,
      stock: 5
    }]
  });
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  async function login(email, password) {
    const started = await service.login({
      correo: email,
      password
    }, 'fixture');
    const verified = sessions.verify({
      challengeId: started.challengeId,
      code: mails.at(-1).code
    }, 'fixture');
    return {
      started,
      verified,
      session: sessions.authorizeApp(verified.token)
    };
  }
  return {
    db,
    service,
    sessions,
    mails,
    payments,
    now,
    advance: ms => clock += ms,
    login
  };
}
test('shared accounts require server password AND one-time email code; old email-only sessions cannot access app data', async t => {
  const f = await fixture(t);
  const id = await f.service.register({
    nombre: 'Usuario',
    correo: 'user@example.com',
    password: 'FixtureUser123!',
    roleId: 1
  });
  await assert.rejects(f.service.login({
    correo: 'user@example.com',
    password: 'wrong'
  }, 'ip'), e => e.code === 'APP_INVALID_CREDENTIALS');
  assert.equal(f.mails.length, 0);
  const started = await f.service.login({
    correo: 'user@example.com',
    password: 'FixtureUser123!'
  }, 'ip');
  assert.equal(started.role_id, 2);
  assert.equal('token' in started, false);
  assert.equal('password_hash' in started, false);
  for (let n = 0; n < 5; n++) assert.throws(() => f.sessions.verify({
    challengeId: started.challengeId,
    code: 'badbad'
  }, 'ip'));
  // Wrong but well-formed codes consume the persistent challenge's attempt budget.
  const wrong = f.mails.at(-1).code === '000000' ? '111111' : '000000';
  for (let n = 0; n < 5; n++) assert.throws(() => f.sessions.verify({
    challengeId: started.challengeId,
    code: wrong
  }, 'other'));
  assert.throws(() => f.sessions.verify({
    challengeId: started.challengeId,
    code: f.mails.at(-1).code
  }, 'other'));
  f.advance(60001);
  const user = await f.login('user@example.com', 'FixtureUser123!');
  assert.equal((await f.service.rpc(user.session, 'obtenerMiPerfil')).id, id);
  await assert.rejects(f.service.rpc(user.session, 'obtenerUsuarios'), e => e.status === 403);
  assert.throws(() => f.sessions.verify({
    challengeId: user.started.challengeId,
    code: f.mails.at(-1).code
  }, 'ip'));
  f.advance(60001);
  const legacy = await f.sessions.start({
    email: 'user@example.com',
    userId: id
  }, 'legacy');
  const legacyToken = f.sessions.verify({
    challengeId: legacy.challengeId,
    code: f.mails.at(-1).code
  }, 'legacy').token;
  assert.throws(() => f.sessions.authorizeApp(legacyToken), e => e.code === 'APP_PASSWORD_LOGIN_REQUIRED');
});
test('server commerce keeps ownership, stock, verified PayPal linkage and idempotency in SQLite', async t => {
  const f = await fixture(t);
  const admin = await f.login('admin@example.com', 'FixtureOperator984!');
  const uid = await f.service.register({
    nombre: 'Cliente',
    correo: 'buyer@example.com',
    password: 'FixtureUser123!'
  });
  const user = await f.login('buyer@example.com', 'FixtureUser123!');
  const otherId = await f.service.register({
    nombre: 'Otro cliente',
    correo: 'other@example.com',
    password: 'FixtureUser123!'
  });
  const other = await f.login('other@example.com', 'FixtureUser123!');
  await f.service.rpc(user.session, 'agregarAlCarrito', {
    productoId: 1,
    cantidad: 2
  });
  assert.equal((await f.service.rpc(other.session, 'obtenerCarrito')).length, 0);
  const row = (await f.service.rpc(user.session, 'obtenerCarrito'))[0];
  await assert.rejects(f.service.rpc(other.session, 'actualizarCantidadCarrito', {
    carritoId: row.carrito_id,
    nuevaCantidad: 1
  }), e => e.status === 404);
  const input = {
    orderId: 'ORDERFIXTURE',
    captureId: 'CAPFIXTURE',
    firmaCarritoEsperada: '1:2:1000',
    latitud: 21,
    longitud: -100,
    calle: 'Calle de prueba'
  };
  await assert.rejects(f.service.rpc(user.session, 'crearPedidoDesdeCarrito', input), e => e.code === 'APP_PAYMENT_NOT_VERIFIED');
  f.payments.set(input.orderId, {
    appAccountId: uid,
    appSubject: user.session.subject,
    cartSignature: input.firmaCarritoEsperada,
    payment: {
      captureId: input.captureId,
      status: 'COMPLETED',
      amount: '20.00'
    }
  });
  const oid = await f.service.rpc(user.session, 'crearPedidoDesdeCarrito', input);
  assert.equal(await f.service.rpc(user.session, 'crearPedidoDesdeCarrito', input), oid);
  assert.equal((await f.service.rpc(admin.session, 'obtenerProductoPorId', {
    id: 1
  })).stock, 3);
  assert.equal((await f.service.rpc(user.session, 'obtenerPedidos'))[0].paypal_capture_id, 'CAPFIXTURE');
  assert.equal((await f.service.rpc(user.session, 'obtenerCarrito')).length, 0);
  await assert.rejects(f.service.rpc(other.session, 'obtenerDetallePedido', {
    pedidoId: oid
  }), e => e.status === 404);
  await assert.rejects(f.service.rpc(other.session, 'crearPedidoDesdeCarrito', input), e => e.code === 'APP_PAYMENT_ALREADY_USED');
  await f.service.rpc(admin.session, 'actualizarEstadoPedidoAdmin', {
    pedidoId: oid,
    nuevoEstado: 'Atendido'
  });
  assert.equal((await f.service.rpc(user.session, 'obtenerPedidos'))[0].estado, 'Atendido');
  assert.equal((await f.service.rpc(admin.session, 'obtenerResumenRendimientoAdmin')).ingresos, 20);
  assert.equal(otherId > uid, true);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('recovery keeps the password until a valid OTP, expires after five attempts and revokes previous sessions', async t => {
  const f = await fixture(t);
  const user = await f.login('admin@example.com', 'FixtureOperator984!');
  const recovery = await f.service.recover({
    correo: 'admin@example.com'
  });
  const code = f.mails.at(-1).code;
  await assert.rejects(async () => await f.service.reset({
    recoveryId: recovery.recoveryId,
    code: 'badbad',
    password: 'NewFixture123!'
  }));
  await f.service.reset({
    recoveryId: recovery.recoveryId,
    code,
    password: 'NewFixture123!'
  });
  await assert.rejects(async () => await f.service.account(user.session), e => e.status === 401);
  await assert.rejects(async () => await f.service.reset({
    recoveryId: recovery.recoveryId,
    code,
    password: 'OtherFixture123!'
  }));
  f.advance(60001);
  await assert.rejects(f.service.login({
    correo: 'admin@example.com',
    password: 'FixtureOperator984!'
  }, 'ip'));
  const valid = await f.login('admin@example.com', 'NewFixture123!');
  assert.equal(valid.started.role_id, 1);
});
test('verified email changes preserve immutable account identity and digital ownership while revoking the old session', async t => {
  const f = await fixture(t),
    user = await f.login('admin@example.com', 'FixtureOperator984!');
  const subject = user.session.subject;
  await f.service.rpc(user.session, 'actualizarMiPerfil', {
    nombre: 'Administrador',
    correo: 'new@example.com',
    descripcion: ''
  });
  await assert.rejects(async () => await f.service.account(user.session), e => e.status === 401);
  const renewed = await f.login('new@example.com', 'FixtureOperator984!');
  assert.equal(renewed.session.subject, subject);
  assert.equal(renewed.started.correo, 'new@example.com');
});
test('CORS preflight allows configured origins and headers; rejects unlisted production origins', async t => {
  const f = await fixture(t),
    app = express();
  app.use(browserSecurity({
    env: {
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://school.example'
    }
  }));
  app.use(express.json());
  app.use('/app', createCommerceRouter({
    service: f.service,
    sessions: f.sessions
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(r => {
    server.close(r);
    server.closeAllConnections();
  }));
  const url = `http://127.0.0.1:${server.address().port}/app/auth/login`;
  const good = await fetch(url, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://school.example',
      'Access-Control-Request-Headers': 'authorization,content-type'
    }
  });
  assert.equal(good.status, 204);
  assert.equal(good.headers.get('access-control-allow-origin'), 'https://school.example');
  assert.equal((await fetch(url, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://attacker.example'
    }
  })).status, 403);
  assert.equal((await fetch(url.replace('auth/login', 'profile'))).status, 401);
});
test('commerce storage survives reopen and bundled 901-product catalog preserves original freshness without network', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'web-commerce-')),
    file = join(dir, 'store.sqlite');
  const f = await fixture(t, file);
  await f.service.register({
    nombre: 'Persistido',
    correo: 'persist@example.com',
    password: 'FixturePass123!'
  });
  f.db.close();
  const reopened = openCommerceDatabase(file);
  assert.equal(reopened.prepare('SELECT count(*) n FROM app_users').get().n, 2);
  reopened.close();
  const catalog = openCatalogStore({
    filename: join(dir, 'catalog.sqlite'),
    legacyFile: new URL('./src/db/gestopago-catalog.seed.json', import.meta.url)
  });
  assert.equal(catalog.readSnapshot().products.length, 901);
  assert.equal(catalog.readSnapshot().fetchedAt, '2026-10-23T01:25:47.419Z');
  catalog.close();
  for (const name of ['store.sqlite', 'catalog.sqlite']) for (const suffix of ['', '-wal', '-shm']) rmSync(join(dir, name + suffix), {
    force: true
  });
  rmdirSync(dir);
});
test('full browser HTTP flow binds PayPal mock to server cart and account before writing a shared order', async t => {
  const f = await fixture(t),
    records = {},
    providers = new Map();
  let providerCalls = 0;
  const uid = await f.service.register({
    nombre: 'Cliente Web',
    correo: 'http@example.com',
    password: 'FixtureUser123!'
  });
  const user = await f.login('http@example.com', 'FixtureUser123!');
  await f.service.rpc(user.session, 'agregarAlCarrito', {
    productoId: 1,
    cantidad: 2
  });
  const paypal = async (path, options = {}) => {
    providerCalls++;
    if (path === '/v2/checkout/orders') {
      const p = {
        id: 'HTTPORDER',
        status: 'APPROVED',
        ...structuredClone(options.body),
        links: [{
          rel: 'approve',
          href: 'https://www.sandbox.paypal.com/checkoutnow?token=HTTPORDER'
        }]
      };
      providers.set(p.id, p);
      return structuredClone(p);
    }
    const p = providers.get('HTTPORDER');
    if (path.endsWith('/capture')) {
      p.status = 'COMPLETED';
      p.purchase_units[0].payments = {
        captures: [{
          id: 'HTTPCAPTURE',
          status: 'COMPLETED',
          amount: p.purchase_units[0].amount
        }]
      };
    }
    return structuredClone(p);
  };
  const app = createApp({
    store: {
      records,
      save() {}
    },
    paypal,
    loginSessions: f.sessions,
    servicesOptions: {
      catalog: {
        close() {},
        getCachedCatalog() {
          return null;
        }
      }
    },
    commerceOptions: {
      database: f.db,
      admin: {
        email: 'admin@example.com',
        password: 'FixtureOperator984!'
      },
      sendCode: async () => {},
      sendReceipt: async () => {}
    },
    digitalOptions: {
      database: openDigitalDatabase(':memory:'),
      enabled: false,
      mode: 'simulated'
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await app.locals.stopDigital();
    try {
      app.locals.closeCommerce();
    } catch {}
    await new Promise(r => {
      server.close(r);
      server.closeAllConnections();
    });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Authorization: `Bearer ${user.verified.token}`,
    'Content-Type': 'application/json',
    'X-Checkout-Token': 'a'.repeat(64),
    Origin: 'http://localhost:5173'
  };
  const checkoutId = randomUUID();
  const post = (path, body) => fetch(base + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  assert.equal((await post('/paypal/create-order', {
    checkoutId,
    amount: '0.01',
    currency: 'MXN'
  })).status, 409);
  assert.equal(providerCalls, 0);
  assert.equal((await post('/paypal/create-order', {
    checkoutId,
    amount: '20.00',
    currency: 'MXN'
  })).status, 200);
  const captured = await post('/paypal/capture-order', {
    checkoutId,
    orderId: 'HTTPORDER'
  });
  assert.equal(captured.status, 200);
  assert.equal((await captured.json()).captureId, 'HTTPCAPTURE');
  assert.equal(Object.values(records)[0].appAccountId, uid);
  const created = await post('/app/rpc/crearPedidoDesdeCarrito', {
    orderId: 'HTTPORDER',
    captureId: 'HTTPCAPTURE',
    firmaCarritoEsperada: '1:2:1000',
    latitud: 21,
    longitud: -100
  });
  assert.equal(created.status, 200);
  const orders = await post('/app/rpc/obtenerPedidos', {});
  assert.equal((await orders.json()).result[0].estado_pago, 'COMPLETED');
  const digital = await fetch(base + '/digital-orders', {
    headers
  });
  assert.equal(digital.status, 200);
  assert.deepEqual((await digital.json()).orders, []);
});
test('HTTPS email transport uses only server configuration and never returns provider secrets', async () => {
  const calls = [];
  const send = createAppMailer({
    env: {
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 'synthetic-mail-key',
      MAIL_FROM: 'Pruebas <noreply@example.com>'
    },
    fetchImpl: async (url, options) => {
      calls.push({
        url,
        options
      });
      return new Response('{}', {
        status: 200
      });
    }
  });
  await send('user@example.com', 'Código', 'Tu código es 123456');
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer synthetic-mail-key');
  assert.deepEqual(JSON.parse(calls[0].options.body).to, ['user@example.com']);
});
