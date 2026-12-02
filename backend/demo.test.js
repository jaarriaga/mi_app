import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createDecipheriv } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createGestopagoDemoSupplier } from './src/services/gestopago_demo_supplier.js';
import { openDigitalDatabase } from './src/db/digital_database.js';
import { createDigitalRepository } from './src/repositories/digital_orders.js';
import { createDigitalOrders } from './src/services/digital_orders.js';
import { createDigitalWorker } from './src/workers/digital_fulfillment.js';
import { parseTransactionXml } from './src/services/gestopago_transaction_xml.js';
import { confirmationDelaysMs, maxConfirmationAttempts } from './src/services/gestopago_confirmation_policy.js';

// Synthetic credentials: never read .env or use a real transport in these fixtures.
const environment = () => ({
  PAYPAL_BASE_URL: 'https://api-m.sandbox.paypal.com',
  GESTOPAGO_DEMO_CONFIRMED: 'true',
  GESTOPAGO_DEMO_BASE_URL: 'https://gestopago.portalventas.net/sistema',
  GESTOPAGO_DEMO_DISTRIBUIDOR_ID: 'fixture-distributor',
  GESTOPAGO_DEMO_CODIGO_DISPOSITIVO: 'fixture-device',
  GESTOPAGO_DEMO_PASSWORD: 'fixture-password',
  GESTOPAGO_DEMO_UNIDAD: '083',
  GESTOPAGO_DEMO_TIMEZONE: 'America/Mexico_City',
  GESTOPAGO_DEMO_AES_KEY_BASE64: Buffer.alloc(32, 1).toString('base64'),
  GESTOPAGO_DEMO_AES_IV_BASE64: Buffer.alloc(16, 2).toString('base64'),
  GESTOPAGO_DEMO_AUDIT_KEY_BASE64: Buffer.alloc(32, 3).toString('base64')
});
const product = {
  idProducto: 582,
  idServicio: 133,
  tipoFront: 1,
  idCatTipoServicio: 2,
  producto: 'Caso DEMO',
  servicio: 'Proveedor DEMO',
  precio: 10,
  hasDigitoVerificador: false
};
const user = {
  subject: 'a'.repeat(64),
  userId: 2
};
const body = () => ({
  productId: 582,
  application: {
    telefono: '5555555551'
  }
});
const response = (code = '01', extra = '<ID_TX>000123</ID_TX><NUM_AUTORIZACION>000456</NUM_AUTORIZACION><MONTO>10.0</MONTO>') => `<RESPONSE>${extra}<MENSAJE><CODIGO>${code}</CODIGO><TEXTO>Resultado DEMO</TEXTO></MENSAJE></RESPONSE>`;

// Every XML below is SYNTHETIC. It is not a record received from Gestopago.
test('synthetic incidents persist payment linkage, real returned fields and private evidence across SQLite reopen', async t => {
  const cases = [{
    xml: response('01'),
    state: 'SUCCEEDED',
    status: 'CONFIRMED',
    code: '01',
    ids: true
  }, ...['03', '04', '05'].map(code => ({
    xml: response(code, '<NUM_AUTORIZACION>-1</NUM_AUTORIZACION>'),
    state: 'MANUAL_REVIEW',
    status: 'REQUIRES_REVIEW',
    code
  })), {
    xml: '<RESPONSE>',
    state: 'UNKNOWN',
    status: 'UNCERTAIN',
    code: null
  }, {
    xml: response('01', '<MONTO>10.0</MONTO>'),
    state: 'UNKNOWN',
    status: 'UNCERTAIN',
    code: '01'
  }, {
    xml: response('01', '<ID_TX>000</ID_TX><NUM_AUTORIZACION>0</NUM_AUTORIZACION><MONTO>10</MONTO>'),
    state: 'UNKNOWN',
    status: 'UNCERTAIN',
    code: '01'
  }, {
    timeout: true,
    state: 'UNKNOWN',
    status: 'UNCERTAIN',
    code: null
  }, {
    xml: response('02', ''),
    state: 'REFUND_REVIEW',
    status: 'NOT_APPLIED',
    code: '02'
  }];
  for (const [index, c] of cases.entries()) {
    const dir = mkdtempSync(join(tmpdir(), 'gp-incidents-')),
      file = join(dir, 'fixture.sqlite');
    t.after(() => {
      for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, {
        force: true
      });
      rmdirSync(dir);
    });
    let f, orderId;
    f = fixture(t, {
      database: openDigitalDatabase(file),
      remote: async () => {
        // Capture must already be committed before the adapter receives a request.
        assert.equal((await f.repo.get(orderId)).payment_status, 'COMPLETED');
        assert.ok((await f.repo.get(orderId)).capture_id);
        if (c.timeout) throw Error('Synthetic timeout');
        return new Response(c.xml);
      }
    });
    orderId = await f.paid();
    await f.worker.tick();
    await f.worker.tick();
    const before = await f.service.get(user, orderId);
    assert.equal(before.state, c.state, `case ${index}`);
    assert.equal(before.providerStatus, c.status);
    assert.equal(before.paymentStatus, 'COMPLETED');
    assert.equal(before.code, c.code);
    assert.equal(before.incident, !c.ids);
    assert.equal(before.transactionId, c.ids ? '000123' : null);
    assert.equal(before.authorization, c.ids ? '000456' : null);
    assert.equal(f.txCalls().length, 1);
    assert.equal(f.captures, 1);
    const attempt = f.db.prepare('SELECT * FROM gestopago_attempts WHERE order_id=?').get(orderId);
    assert.equal(f.demo.unseal(attempt.original_form_json).payload.upc, before.upc);
    assert.equal(attempt.upc, before.upc);
    const event = f.db.prepare('SELECT * FROM gestopago_events WHERE order_id=?').get(orderId);
    if (!c.timeout) assert.equal(f.demo.unseal(event.evidence).response.xml, c.xml);
    assert.equal((await f.repo.get(orderId)).capture_id, before.captureId);
    f.db.close();
    const reopened = openDigitalDatabase(file);
    try {
      const repo = createDigitalRepository(reopened, f.now);
      assert.deepEqual(await repo.receipt(await repo.get(orderId)), before);
      assert.equal((await repo.list(user.subject, undefined, 'incidents')).length, c.ids ? 0 : 1);
      assert.equal((await repo.list(user.subject, undefined, 'completed')).length, c.ids ? 1 : 0);
      assert.equal((await repo.events(orderId)).length, 1);
      const publicJson = JSON.stringify({
        receipt: before,
        events: await repo.events(orderId)
      });
      for (const key of ['evidence', 'original_form_json', 'payload_json', 'signed', 'pin', 'balance']) assert.ok(!publicJson.includes(`"${key}"`));
      assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
      reopened.close();
    }
  }
});
test('synthetic provider messages cannot disclose PIN, tokens or XML in review projections', async t => {
  const synthetic = response('04', '<NUM_AUTORIZACION>-1</NUM_AUTORIZACION>').replace('Resultado DEMO', 'PIN=synthetic-private-value');
  const f = fixture(t, {
    remote: () => new Response(synthetic)
  });
  const id = await f.paid();
  await f.worker.tick();
  const receipt = await f.service.reviewGet(id);
  assert.equal(receipt.application, undefined);
  assert.ok(!JSON.stringify(receipt).includes('synthetic-private-value'));
  assert.ok(f.demo.unseal(f.db.prepare('SELECT evidence FROM gestopago_events').get().evidence).response.xml.includes('synthetic-private-value'));
});
test('synthetic DEMO reconciliation accepts only 01 with IDs and matching amount; 06 needs human review', async t => {
  for (const c of [{
    xml: response('01'),
    state: 'SUCCEEDED'
  }, {
    xml: response('06'),
    state: 'MANUAL_REVIEW'
  }, {
    xml: response('01', '<ID_TX>12</ID_TX><NUM_AUTORIZACION>34</NUM_AUTORIZACION>'),
    state: 'UNKNOWN'
  }]) {
    const f = fixture(t, {
      remote: url => {
        if (url.endsWith('/sendTx.do')) throw Error('Synthetic timeout');
        return new Response(c.xml);
      }
    });
    const id = await f.paid();
    await f.worker.tick();
    f.advance(62000);
    await f.worker.tick();
    assert.equal((await f.repo.get(id)).state, c.state);
    assert.equal(f.txCalls().filter(c => c.url.endsWith('/sendTx.do')).length, 1);
    assert.equal(f.captures, 1);
    assert.equal((await f.repo.events(id)).length, 2);
  }
});
function fixture(t, {
  env = environment(),
  remote = () => new Response(response()),
  authFailure = false,
  database
} = {}) {
  let clock = Date.parse('2026-10-23T18:30:05.123Z'),
    creates = 0,
    captures = 0;
  const now = () => clock,
    calls = [],
    providers = new Map();
  const fetchImpl = async (url, options) => {
    calls.push({
      url,
      options
    });
    if (url.endsWith('/authenticate/')) return new Response(JSON.stringify(authFailure ? {
      success: false
    } : {
      success: true,
      token: 'opaque-fixture-token'
    }));
    assert.match(url, /^https:\/\/gestopago\.portalventas\.net\/sistema\/service\/(sendTx|confirmTx)\.do$/);
    return remote(url, options);
  };
  const demo = createGestopagoDemoSupplier({
    env,
    fetchImpl,
    now
  });
  const db = database || openDigitalDatabase(':memory:'),
    repo = createDigitalRepository(db, now);
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  const snapshot = () => ({
    products: [product],
    complete: true,
    stale: false,
    fetchedAtMs: now()
  });
  const catalog = {
    getCachedCatalog: snapshot,
    async getCatalog() {
      return snapshot();
    }
  };
  const paypal = async (path, options = {}) => {
    if (path === '/v2/checkout/orders') {
      const id = `ORDER${++creates}`,
        p = {
          ...structuredClone(options.body),
          id,
          status: 'APPROVED',
          links: [{
            rel: 'approve',
            href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}`
          }]
        };
      providers.set(id, p);
      return structuredClone(p);
    }
    const p = providers.get(path.split('/')[4]);
    assert.ok(p);
    if (path.endsWith('/capture')) {
      captures++;
      p.status = 'COMPLETED';
      p.purchase_units[0].payments = {
        captures: [{
          id: `CAP${p.id}`,
          status: 'COMPLETED',
          amount: p.purchase_units[0].amount
        }]
      };
    }
    return structuredClone(p);
  };
  const opts = {
    repository: repo,
    catalog,
    paypal,
    enabled: true,
    sandbox: true,
    now,
    mode: 'demo',
    demoSupplier: demo
  };
  const service = createDigitalOrders(opts),
    worker = createDigitalWorker({
      repository: repo,
      demoSupplier: demo,
      demoEnabled: true,
      now
    });
  return {
    db,
    repo,
    service,
    worker,
    demo,
    calls,
    opts,
    providers,
    now,
    advance: ms => clock += ms,
    get creates() {
      return creates;
    },
    get captures() {
      return captures;
    },
    async order() {
      return service.create(user, body(), randomUUID());
    },
    async paid() {
      const o = await this.order();
      await service.createPaypal(user, o.id);
      await service.confirm(user, o.id);
      return o.id;
    },
    txCalls() {
      return calls.filter(c => c.url.includes('/service/'));
    }
  };
}
test('55 and 101 remain unclassified, retain diagnostics and never authorize or poll automatically', async t => {
  for (const code of ['55', '101', '1', '0001']) {
    const f = fixture(t, {
      remote: () => new Response(response(code, '<NUM_AUTORIZACION>-1</NUM_AUTORIZACION>'))
    });
    const id = await f.paid();
    await f.worker.tick();
    const receipt = await f.service.get(user, id);
    assert.equal(receipt.state, 'MANUAL_REVIEW');
    assert.equal(receipt.code, code);
    assert.equal(receipt.providerHttpStatus, 200);
    assert.equal(receipt.providerError, 'GESTOPAGO_UNCLASSIFIED_RESPONSE');
    f.advance(86400000);
    await f.worker.tick();
    assert.equal(f.txCalls().length, 1);
    assert.equal(f.captures, 1);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM digital_jobs WHERE kind='CONFIRM'").get().n, 0);
  }
});
test('ordinary 403 does not invalidate a valid cached token or create authentication/confirmation loops', async t => {
  const f = fixture(t, {
    remote: () => new Response('<html>Denied</html>', {
      status: 403
    })
  });
  const id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  f.advance(62000);
  await f.worker.tick();
  // A separate explicit purchase still reuses the token, rather than treating all 403 as expiry.
  const second = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(second)).state, 'MANUAL_REVIEW');
  assert.equal(f.calls.filter(c => c.url.endsWith('/authenticate/')).length, 1);
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/confirmTx.do')).length, 0);
  assert.equal((await f.service.get(user, id)).providerError, 'GESTOPAGO_AUTHORIZATION_REJECTED');
});
test('HTTP failures preserve parsed code/message but never accept positive XML or trust its identifiers', async t => {
  for (const status of [401, 403, 429, 500]) {
    const f = fixture(t, {
      remote: () => new Response(response('01'), {
        status
      })
    });
    const id = await f.paid();
    await f.worker.tick();
    const receipt = await f.service.get(user, id);
    assert.notEqual(receipt.state, 'SUCCEEDED');
    assert.equal(receipt.providerHttpStatus, status);
    assert.equal(receipt.code, '01');
    assert.equal(receipt.message, 'Resultado DEMO');
    assert.equal(receipt.transactionId, null);
    assert.equal(receipt.authorization, null);
    assert.equal(f.db.prepare('SELECT code FROM gestopago_events').get().code, '01');
  }
  const f = fixture(t, {
    remote: () => new Response(response('55', '<NUM_AUTORIZACION>-1</NUM_AUTORIZACION>'), {
      status: 403
    })
  });
  const id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.service.get(user, id)).code, '55');
  assert.equal((await f.service.get(user, id)).state, 'MANUAL_REVIEW');
});
test('bounded confirmation backoff survives worker restarts; exactly one send and at most five confirms', async t => {
  const f = fixture(t, {
    remote: () => {
      throw Error('Synthetic disconnect');
    }
  });
  const id = await f.paid();
  await f.worker.tick();
  const sentAt = f.db.prepare('SELECT sent_at FROM gestopago_attempts WHERE order_id=?').get(id).sent_at;
  for (let n = 0; n < maxConfirmationAttempts; n++) {
    const job = f.db.prepare("SELECT * FROM digital_jobs WHERE order_id=? AND kind='CONFIRM'").get(id);
    assert.equal(job.tries, n);
    assert.equal(job.state, 'READY');
    assert.ok(job.due_at >= sentAt + 62000);
    assert.equal(job.due_at - f.now(), confirmationDelaysMs[n]);
    f.advance(job.due_at - f.now() - 1);
    const restarted = createDigitalWorker({
      repository: f.repo,
      demoSupplier: f.demo,
      demoEnabled: true,
      now: f.now
    });
    await restarted.tick();
    assert.equal(f.txCalls().length, 1 + n);
    f.advance(1);
    await restarted.tick();
    assert.equal(f.txCalls().length, 2 + n);
  }
  assert.equal((await f.service.get(user, id)).state, 'MANUAL_REVIEW');
  assert.equal((await f.service.get(user, id)).confirmationAttempts, 5);
  assert.equal((await f.service.get(user, id)).nextConfirmationAt, null);
  f.advance(86400000);
  await f.worker.tick();
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/sendTx.do')).length, 1);
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/confirmTx.do')).length, 5);
});
test('historical exhausted confirmation queue and interrupted terminal orders cannot resume sending', async t => {
  const f = fixture(t, {
    remote: () => {
      throw Error();
    }
  });
  const id = await f.paid();
  await f.worker.tick();
  f.db.prepare("UPDATE digital_jobs SET tries=5,due_at=? WHERE kind='CONFIRM'").run(f.now());
  f.db.prepare("UPDATE digital_orders SET state='PROCESSING' WHERE id=?").run(id);
  const restarted = createDigitalWorker({
    repository: f.repo,
    demoSupplier: f.demo,
    demoEnabled: true,
    now: f.now
  });
  await restarted.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  f.db.prepare("UPDATE digital_jobs SET state='RUNNING',lease_until=? WHERE kind='CONFIRM'").run(f.now() - 1);
  await restarted.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.txCalls().length, 1);
});
test('a failed confirmation retains earlier supplier code and immutable evidence', async t => {
  const f = fixture(t, {
    remote: url => url.endsWith('/sendTx.do') ? new Response(response('82', '')) : new Response('<html>Denied</html>', {
      status: 403
    })
  });
  const id = await f.paid();
  await f.worker.tick();
  f.advance(62000);
  await f.worker.tick();
  const receipt = await f.service.get(user, id);
  assert.equal(receipt.state, 'MANUAL_REVIEW');
  assert.equal(receipt.code, '82');
  assert.equal(receipt.message, 'Resultado DEMO');
  assert.equal(receipt.providerHttpStatus, 403);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM gestopago_events').get().n, 2);
  assert.equal(f.txCalls().length, 2);
});
test('DEMO exige perfil separado, Sandbox y llaves válidas; ninguna configuración general lo habilita', async t => {
  const bad = [{
    GESTOPAGO_DEMO_CONFIRMED: 'false'
  }, {
    GESTOPAGO_DEMO_BASE_URL: 'https://other.invalid/sistema'
  }, {
    GESTOPAGO_DEMO_PASSWORD: ''
  }, {
    GESTOPAGO_DEMO_AES_KEY_BASE64: ''
  }, {
    GESTOPAGO_DEMO_AES_IV_BASE64: 'invalid'
  }, {
    GESTOPAGO_DEMO_AUDIT_KEY_BASE64: ''
  }, {
    GESTOPAGO_DEMO_UNIDAD: '084'
  }, {
    GESTOPAGO_DEMO_TIMEZONE: 'unknown/zone'
  }, {
    PAYPAL_BASE_URL: 'https://api-m.paypal.com'
  }];
  for (const override of bad) {
    const f = fixture(t, {
      env: {
        ...environment(),
        ...override
      }
    });
    await assert.rejects(f.order(), e => e.code === 'GESTOPAGO_DEMO_PROFILE_INVALID');
    assert.equal(f.calls.length, 0);
    assert.equal(f.creates, 0);
  }
  const f = fixture(t, {
    env: {
      GESTOPAGO_DISTRIBUIDOR_ID: 'production',
      GESTOPAGO_PASSWORD: 'production'
    }
  });
  await assert.rejects(f.order());
  assert.equal(f.calls.length, 0);
});
test('solo caso 582/133 y teléfono fijo, catálogo de $10 y sin campos arbitrarios', async t => {
  const f = fixture(t);
  for (const b of [{
    ...body(),
    application: {
      telefono: '5555555552'
    }
  }, {
    ...body(),
    signed: 'injection'
  }, {
    ...body(),
    application: {
      telefono: '5555555551',
      unidad: '084'
    }
  }, {
    ...body(),
    productId: 123
  }]) {
    await assert.rejects(f.service.create(user, b, randomUUID()));
  }
  for (const override of [{
    idServicio: 134
  }, {
    precio: 200
  }, {
    tipoFront: 2
  }, {
    idCatTipoServicio: 10
  }]) {
    assert.throws(() => f.demo.validateCase({
      ...product,
      ...override
    }, body().application));
  }
  assert.equal((await f.service.options(582)).fixedTelephone, '5555555551');
  assert.equal(f.creates, 0);
  assert.equal(f.calls.length, 0);
});
test('DEMO exige catálogo local vigente y completo sin activar actualizaciones remotas', async t => {
  const f = fixture(t);
  for (const override of [{
    stale: true
  }, {
    complete: false
  }, {
    fetchedAtMs: f.now() - 86400000
  }, {
    fetchedAtMs: f.now() + 1
  }]) {
    const service = createDigitalOrders({
      ...f.opts,
      catalog: {
        getCatalog() {
          assert.fail('No remote refresh');
        },
        getCachedCatalog() {
          return {
            products: [product],
            complete: true,
            stale: false,
            fetchedAtMs: f.now(),
            ...override
          };
        }
      }
    });
    await assert.rejects(service.create(user, body(), randomUUID()), e => e.code === 'DIGITAL_CATALOG_NOT_FRESH');
  }
  assert.equal(f.creates, 0);
  assert.equal(f.calls.length, 0);
});
test('sin captura COMPLETED verificada no hay sendTx, preserva idempotencia y asociación PayPal', async t => {
  const f = fixture(t),
    key = randomUUID(),
    o = await f.service.create(user, body(), key);
  assert.equal((await f.service.create(user, body(), key)).id, o.id);
  await f.worker.tick();
  assert.equal(f.calls.length, 0);
  await f.service.createPaypal(user, o.id);
  f.providers.get('ORDER1').purchase_units[0].custom_id = 'another-order';
  await assert.rejects(f.service.confirm(user, o.id));
  await f.worker.tick();
  assert.equal(f.calls.length, 0);
  assert.equal(f.captures, 0);
  f.providers.get('ORDER1').purchase_units[0].custom_id = `digital:${o.id}`;
  await f.service.confirm(user, o.id);
  await f.service.confirm(user, o.id);
  assert.equal(f.captures, 1);
  await f.worker.tick();
  await f.worker.tick();
  assert.equal(f.txCalls().length, 1);
});
test('POST DEMO real con transporte falso: Bearer, AES-CBC/PKCS7, hora zonificada, UPC y XML persistido cifrado', async t => {
  const env = {
      ...environment(),
      GESTOPAGO_DEMO_API_KEY: 'fixture-api-key'
    },
    f = fixture(t, {
      env
    });
  const id = await f.paid();
  await f.worker.tick();
  const call = f.txCalls()[0];
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.redirect, 'error');
  assert.equal(call.options.headers.Authorization, 'Bearer opaque-fixture-token');
  assert.equal(call.options.headers['X-API-Key'], 'fixture-api-key');
  assert.equal(call.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(call.options.headers.Accept, 'application/xml');
  const form = new URLSearchParams(call.options.body);
  assert.deepEqual([...form.keys()], ['random', 'signed']);
  assert.equal(form.get('random'), '123_rand');
  const decipher = createDecipheriv('aes-256-cbc', Buffer.from(env.GESTOPAGO_DEMO_AES_KEY_BASE64, 'base64'), Buffer.from(env.GESTOPAGO_DEMO_AES_IV_BASE64, 'base64'));
  const payload = JSON.parse(Buffer.concat([decipher.update(Buffer.from(form.get('signed'), 'base64')), decipher.final()]).toString('utf8'));
  assert.match(payload.upc, /^[A-Za-z0-9]{3,15}$/);
  assert.deepEqual(payload, {
    idProducto: 582,
    idServicio: 133,
    telefono: '5555555551',
    horaLocal: '20261023123005',
    upc: payload.upc,
    unidad: '083'
  });
  const receipt = await f.service.get(user, id);
  assert.equal(receipt.mode, 'demo');
  assert.equal(receipt.simulated, false);
  assert.equal(receipt.state, 'SUCCEEDED');
  assert.equal(receipt.code, '01');
  assert.equal(receipt.message, 'Resultado DEMO');
  assert.equal(receipt.transactionId, '000123');
  assert.equal(receipt.authorization, '000456');
  assert.equal(receipt.amount, '10.00');
  const a = f.db.prepare('SELECT * FROM gestopago_attempts WHERE order_id=?').get(id);
  assert.ok(!a.original_form_json.includes('signed'));
  assert.ok(!a.payload_json.includes('5555555551'));
  assert.deepEqual(f.demo.unseal(a.original_form_json).payload, payload);
  const event = f.db.prepare('SELECT * FROM gestopago_events WHERE order_id=?').get(id);
  assert.equal(event.http_status, 200);
  assert.ok(!event.evidence.includes('<RESPONSE>'));
  assert.equal(f.demo.unseal(event.evidence).response.xml, response());
  assert.equal(receipt.balance, undefined);
  assert.equal(receipt.signed, undefined);
});
test('timeout conserva sobre y concilia a partir de 62s incluso con una nueva instancia; no reenvía sendTx', async t => {
  let sendBody,
    confirms = 0;
  const f = fixture(t, {
    remote: (url, options) => {
      if (url.endsWith('/sendTx.do')) {
        sendBody = options.body;
        throw Error('Disconnected after dispatch');
      }
      confirms++;
      assert.equal(options.body, sendBody);
      return new Response(response('06'));
    }
  });
  const id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'UNKNOWN');
  f.advance(61999);
  await f.worker.tick();
  assert.equal(confirms, 0);
  f.advance(1);
  const restarted = createGestopagoDemoSupplier({
    env: environment(),
    now: f.now,
    fetchImpl: async (url, opts) => {
      if (url.endsWith('/authenticate/')) return new Response(JSON.stringify({
        success: true,
        token: 'new-token'
      }));
      assert.ok(url.endsWith('/confirmTx.do'));
      confirms++;
      assert.equal(opts.body, sendBody);
      return new Response(response('06'));
    }
  });
  const worker = createDigitalWorker({
    repository: f.repo,
    demoSupplier: restarted,
    demoEnabled: true,
    now: f.now
  });
  await worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(confirms, 1);
  assert.equal((await f.service.get(user, id)).code, '06');
  assert.equal((await f.service.get(user, id)).providerError, 'GESTOPAGO_CONFIRMATION_REQUIRES_REVIEW');
  assert.equal((await f.service.get(user, id)).transactionId, '000123');
  assert.equal(f.txCalls().length, 1);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM gestopago_events').get().n, 2);
});
test('token EXPIRED invalida sin repetir sendTx ni iniciar consultas automaticas', async t => {
  const f = fixture(t, {
    remote: url => url.endsWith('/sendTx.do') ? new Response(JSON.stringify({
      success: false,
      token: 'EXPIRED'
    }), {
      status: 403
    }) : new Response(response('06'))
  });
  const id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.txCalls().length, 1);
  f.advance(62000);
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.calls.filter(c => c.url.endsWith('/authenticate/')).length, 1);
  assert.equal((await f.service.get(user, id)).providerError, 'GESTOPAGO_TOKEN_EXPIRED');
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/sendTx.do')).length, 1);
});
test('HTTP fallido, XML inválido, código 06 y monto incorrecto nunca acreditan; vencimiento no reenvía', async t => {
  for (const remote of [() => new Response(response(), {
    status: 500
  }), () => new Response('<invalid'), () => new Response(response('06')), () => new Response(response('01', '<ID_TX>12</ID_TX><NUM_AUTORIZACION>34</NUM_AUTORIZACION><MONTO>200</MONTO>')), () => new Response(response('01', '<ID_TX>12</ID_TX><NUM_AUTORIZACION>34</NUM_AUTORIZACION>'))]) {
    const f = fixture(t, {
        remote
      }),
      id = await f.paid();
    await f.worker.tick();
    assert.equal((await f.repo.get(id)).state, 'UNKNOWN');
    f.advance(86400000);
    await f.worker.tick();
    assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
    assert.equal(f.txCalls().length, 1);
  }
});
test('02 y confirmTx 70 pasan a revisión de reembolso; nunca reembolsan ni reenvían automáticamente', async t => {
  for (const firstCode of ['02', '82']) {
    const f = fixture(t, {
      remote: url => new Response(response(url.endsWith('/sendTx.do') ? firstCode : '70', ''))
    });
    const id = await f.paid();
    await f.worker.tick();
    if (firstCode === '82') {
      assert.equal((await f.repo.get(id)).state, 'UNKNOWN');
      f.advance(62000);
      await f.worker.tick();
    }
    assert.equal((await f.repo.get(id)).state, 'REFUND_REVIEW');
    assert.equal(f.captures, 1);
    assert.equal((await f.service.get(user, id)).compensation, 'REQUIRES_MANUAL_REFUND_REVIEW');
  }
});
test('error de autenticación antes de sendTx requiere revisión y no crea una falsa operación remota', async t => {
  const f = fixture(t, {
      authFailure: true
    }),
    id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.txCalls().length, 0);
  assert.equal(f.db.prepare('SELECT error_code FROM gestopago_events').get().error_code, 'GESTOPAGO_DEMO_NOT_DISPATCHED');
});
test('no hay fallback remoto para historial simulado; perfil cambiado bloquea antes de cobrar o enviar', async t => {
  const f = fixture(t),
    policies = {
      582: f.demo.policy(product)
    };
  const simulated = createDigitalOrders({
    ...f.opts,
    mode: 'simulated',
    policies
  });
  const old = await simulated.create(user, body(), randomUUID());
  await f.service.createPaypal(user, old.id);
  await f.service.confirm(user, old.id);
  await f.worker.tick();
  assert.equal((await f.service.get(user, old.id)).mode, 'simulated');
  assert.equal((await f.repo.get(old.id)).state, 'SUCCEEDED');
  assert.equal(f.calls.length, 0);
  const o = await f.order(),
    next = createGestopagoDemoSupplier({
      env: {
        ...environment(),
        GESTOPAGO_DEMO_PASSWORD: 'rotated'
      },
      fetchImpl: () => {
        throw Error('must not call');
      }
    });
  const changed = createDigitalOrders({
    ...f.opts,
    demoSupplier: next
  });
  await assert.rejects(changed.createPaypal(user, o.id), e => e.code === 'GESTOPAGO_DEMO_PROFILE_MISMATCH');
  const id = await f.paid();
  await createDigitalWorker({
    repository: f.repo,
    demoSupplier: next,
    demoEnabled: true,
    now: f.now
  }).tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.calls.length, 0);
});
test('concurrencia y unicidad de ID_TX evitan enviar dos veces o acreditar otra compra con el mismo ID', async t => {
  const f = fixture(t),
    first = await f.paid();
  await Promise.all([f.worker.tick(), createDigitalWorker({
    repository: f.repo,
    demoSupplier: f.demo,
    demoEnabled: true,
    now: f.now
  }).tick()]);
  assert.equal(f.txCalls().length, 1);
  assert.equal((await f.repo.get(first)).state, 'SUCCEEDED');
  const second = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(second)).state, 'MANUAL_REVIEW');
  assert.equal(f.db.prepare('SELECT error_code FROM gestopago_events WHERE order_id=?').get(second).error_code, 'GESTOPAGO_TRANSACTION_ALREADY_USED');
});
test('volver a simulated pausa las órdenes DEMO sin convertirlas, enviarlas ni perder tareas', async t => {
  const f = fixture(t),
    quoted = await f.order(),
    id = await f.paid();
  const paused = createDigitalOrders({
    ...f.opts,
    mode: 'simulated'
  });
  await assert.rejects(paused.createPaypal(user, quoted.id), e => e.code === 'DIGITAL_DEMO_PAUSED');
  const worker = createDigitalWorker({
    repository: f.repo,
    demoSupplier: f.demo,
    now: f.now
  });
  await worker.tick();
  assert.equal(f.calls.length, 0);
  assert.equal((await f.repo.get(id)).state, 'PAID');
  assert.equal(f.db.prepare("SELECT state FROM digital_jobs WHERE order_id=?").get(id).state, 'READY');
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'SUCCEEDED');
});
test('un sobre que no cifra el payload permitido se bloquea antes de autenticar', async t => {
  const f = fixture(t),
    o = await f.order(),
    original = f.demo.prepare(await f.repo.get(o.id), 'DEMO123', f.now());
  original.form.signed = 'arbitrary-ciphertext';
  await assert.rejects(f.demo.sendTx(original), e => e.notDispatched === true);
  assert.equal(f.calls.length, 0);
});
test('una respuesta posterior a la lease no acredita; la recuperación solo usa confirmTx', async t => {
  let f;
  f = fixture(t, {
    remote: url => {
      if (url.endsWith('/sendTx.do')) f.advance(120001);
      return new Response(response(url.endsWith('/sendTx.do') ? '01' : '06'));
    }
  });
  const id = await f.paid();
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'PROCESSING');
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'UNKNOWN');
  f.advance(62000);
  await f.worker.tick();
  assert.equal((await f.repo.get(id)).state, 'MANUAL_REVIEW');
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/sendTx.do')).length, 1);
  assert.equal(f.txCalls().filter(c => c.url.endsWith('/confirmTx.do')).length, 1);
});
test('parser preserva TEXTO, campos, ceros e impide XML ambiguo o peligroso', () => {
  const p = parseTransactionXml(response('01', '<ID_TX>0001</ID_TX><NUM_AUTORIZACION>0002</NUM_AUTORIZACION><MONTO>10.0</MONTO><COMISION>0.7</COMISION><SALDO>123.45</SALDO><SALDO_F>123.45</SALDO_F><COMISION_F>0.7</COMISION_F><FECHA>fecha</FECHA><REFERENCIA>0003</REFERENCIA><PIN>0004</PIN>'));
  assert.deepEqual(p, {
    code: '01',
    message: 'Resultado DEMO',
    transactionId: '0001',
    authorization: '0002',
    amount: '10.0',
    commission: '0.7',
    balance: '123.45',
    formattedBalance: '123.45',
    formattedCommission: '0.7',
    date: 'fecha',
    reference: '0003',
    pin: '0004',
    legend: null
  });
  for (const bad of [response('01', '<TEXTO>different</TEXTO>'), response('00001'), response('1x'), '<!DOCTYPE x><RESPONSE/>', response('01', '<ID_TX>1</ID_TX><ID_TX>2</ID_TX>')]) assert.throws(() => parseTransactionXml(bad));
});
test('migración v1→v2 exige revisión, conserva historial/pagos/tareas/modos y valida claves foráneas', t => {
  const dir = mkdtempSync(join(tmpdir(), 'gp-demo-migration-')),
    file = join(dir, 'fixture.sqlite');
  t.after(() => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, {
      force: true
    });
    rmdirSync(dir);
  });
  let db = new DatabaseSync(file);
  db.exec(readFileSync(new URL('./src/db/migrations/001_digital.sql', import.meta.url), 'utf8'));
  db.prepare(`INSERT INTO digital_orders VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('old', user.subject, 2, 'request', 'fingerprint', 582, 133, JSON.stringify(product), '{}', 1000, 0, 1000, 'MXN', 'sandbox', 'simulated', 'PAID', 1, 2, 3, null, null);
  db.prepare(`INSERT INTO digital_payments(order_id,create_request_id,capture_request_id,capture_id,status) VALUES('old','create','capture','oldcapture','COMPLETED')`).run();
  db.prepare(`INSERT INTO gestopago_attempts(id,order_id,upc,mode,state,sent_at,updated_at) VALUES('attempt','old','SIM-historical','simulated','UNKNOWN',1,2)`).run();
  db.prepare(`INSERT INTO digital_jobs(order_id,kind,state,due_at) VALUES('old','CONFIRM','READY',3)`).run();
  db.close();
  assert.throws(() => openDigitalDatabase(file, {
    allowUpgrade: false
  }), /REVIEW_REQUIRED/);
  db = openDigitalDatabase(file, {
    allowUpgrade: true
  });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
    const o = db.prepare('SELECT * FROM digital_orders').get();
    assert.equal(o.fulfillment_mode, 'simulated');
    assert.equal(o.supplier_profile, null);
    assert.equal(db.prepare('SELECT * FROM digital_payments').get().capture_id, 'oldcapture');
    assert.equal(db.prepare('SELECT * FROM gestopago_attempts').get().upc, 'SIM-historical');
    assert.equal(db.prepare('SELECT * FROM digital_jobs').get().state, 'READY');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.throws(() => db.prepare("UPDATE digital_orders SET fulfillment_mode='demo'").run());
  } finally {
    db.close();
  }
  db = openDigitalDatabase(file);
  assert.equal(db.prepare('SELECT count(*) AS n FROM digital_orders').get().n, 1);
  db.close();
});
test('una migración con integridad inválida revierte esquema y conserva filas originales', t => {
  const dir = mkdtempSync(join(tmpdir(), 'gp-demo-rollback-')),
    file = join(dir, 'fixture.sqlite');
  t.after(() => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, {
      force: true
    });
    rmdirSync(dir);
  });
  let db = new DatabaseSync(file);
  db.exec(readFileSync(new URL('./src/db/migrations/001_digital.sql', import.meta.url), 'utf8'));
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare("INSERT INTO digital_payments(order_id,create_request_id,capture_request_id) VALUES('orphan','request','capture')").run();
  db.close();
  assert.throws(() => openDigitalDatabase(file, {
    allowUpgrade: true
  }), /FOREIGN_KEYS/);
  db = new DatabaseSync(file, {
    readOnly: true
  });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(db.prepare('SELECT order_id FROM digital_payments').get().order_id, 'orphan');
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='gestopago_events'").get().n, 0);
  } finally {
    db.close();
  }
});
