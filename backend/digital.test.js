import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createDecipheriv } from 'node:crypto';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { once } from 'node:events';
import { openDigitalDatabase } from './src/db/digital_database.js';
import { createDigitalRepository } from './src/repositories/digital_orders.js';
import { createDigitalOrders } from './src/services/digital_orders.js';
import { createDigitalWorker, pendingReviewSupplier } from './src/workers/digital_fulfillment.js';
import { encryptGestopago, prepareGestopagoForm } from './src/services/gestopago_crypto.js';
import { parseTransactionXml, parseBalanceXml } from './src/services/gestopago_transaction_xml.js';
import { createGestopagoClient } from './src/services/gestopago_client.js';
import { createDigitalRouter } from './src/routes/digital_orders.js';
import { createApp } from './server.js';
import { PaymentError } from './paypal.js';
import { createCatalogService } from './src/services/gestopago_catalog.js';
const user = {
  subject: 'a'.repeat(64),
  userId: 2
};
const other = {
  subject: 'b'.repeat(64),
  userId: 2
};
const phone = {
  idProducto: 1,
  idServicio: 79,
  producto: 'Recarga fixture',
  servicio: 'Proveedor fixture',
  tipoFront: 1,
  idCatTipoServicio: 2,
  precio: 100,
  hasDigitoVerificador: false
};
const bill = {
  ...phone,
  idProducto: 2,
  tipoFront: 2,
  idCatTipoServicio: 5,
  precio: 6
};
const policies = {
  1: {
    confirmed: true,
    idServicio: 79,
    tipoFront: 1,
    idCatTipoServicio: 2,
    input: 'phone',
    pricing: 'catalog-price',
    merchantFeeCents: 200
  },
  2: {
    confirmed: true,
    idServicio: 79,
    tipoFront: 2,
    idCatTipoServicio: 5,
    input: 'reference',
    pricing: 'bill-plus-catalog-commission',
    merchantFeeCents: 100,
    referenceMinLength: 4,
    referenceMaxLength: 20,
    minBillCents: 1000,
    maxBillCents: 100000
  }
};
const request = () => ({
  productId: 1,
  application: {
    telefono: '5555555551'
  }
});
const xml = (code, extra = '') => `<RESPONSE>${extra}<MENSAJE><CODIGO>${code}</CODIGO></MENSAJE></RESPONSE>`;
const applied = code => xml(code, '<ID_TX>000123</ID_TX><NUM_AUTORIZACION>00045</NUM_AUTORIZACION>');
function fixture(t, overrides = {}, filename = ':memory:') {
  let clock = 1800000000000,
    creates = 0,
    captures = 0,
    captureId;
  const now = () => clock;
  const db = openDigitalDatabase(filename),
    repo = createDigitalRepository(db, now),
    provider = new Map();
  const snapshot = () => ({
    products: [phone, bill],
    complete: true,
    stale: false,
    fetchedAtMs: clock
  });
  const catalog = {
    getCachedCatalog: snapshot,
    async getCatalog() {
      return snapshot();
    }
  };
  const paypal = async (path, options = {}) => {
    if (path === '/v2/checkout/orders') {
      const id = `ORDER${++creates}`;
      const result = {
        ...structuredClone(options.body),
        id,
        status: 'APPROVED',
        links: [{
          rel: 'approve',
          href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}`
        }]
      };
      provider.set(id, result);
      return structuredClone(result);
    }
    const id = path.split('/')[4],
      p = provider.get(id);
    assert.ok(p, 'Solo se permiten órdenes creadas por el mock');
    if (path.endsWith('/capture')) {
      captures++;
      p.status = 'COMPLETED';
      p.purchase_units[0].payments = {
        captures: [{
          id: captureId || `CAPTURE${id}`,
          status: 'COMPLETED',
          amount: p.purchase_units[0].amount
        }]
      };
    }
    return structuredClone(p);
  };
  const service = createDigitalOrders({
    repository: repo,
    catalog,
    paypal,
    policies,
    enabled: true,
    sandbox: true,
    mode: 'simulated',
    now,
    ...overrides
  });
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  return {
    db,
    repo,
    service,
    catalog,
    paypal,
    now,
    provider,
    advance: ms => clock += ms,
    get captures() {
      return captures;
    },
    get creates() {
      return creates;
    },
    set captureId(id) {
      captureId = id;
    },
    async order(body = request()) {
      return service.create(user, body, randomUUID());
    },
    async paid() {
      const o = await this.order();
      await service.createPaypal(user, o.id);
      await service.confirm(user, o.id);
      return o.id;
    }
  };
}
test('cotiza en servidor, rechaza inyección de precio y conserva ceros de referencia', async t => {
  const f = fixture(t),
    o = await f.order();
  assert.equal(o.amount, '102.00');
  assert.equal(o.feeAmount, '2.00');
  await assert.rejects(f.order({
    ...request(),
    amount: '0.01'
  }), e => e.code === 'DIGITAL_INVALID_REQUEST');
  await assert.rejects(f.order({
    ...request(),
    application: {
      telefono: '5555555551',
      amount: '0.01'
    }
  }));
  const b = await f.order({
    productId: 2,
    application: {
      referencia: '00001234',
      montoPago: '100.50'
    }
  });
  assert.equal(b.amount, '107.50');
  assert.equal(b.application.referencia, '00001234');
  await assert.rejects(f.order({
    productId: 2,
    application: {
      referencia: '1234',
      montoPago: '1.00'
    }
  }));
});
test('idempotencia y propiedad usan correo verificado, no el ID SQLite local', async t => {
  const f = fixture(t),
    key = randomUUID();
  const first = await f.service.create(user, request(), key);
  const again = await f.service.create({
    ...user,
    userId: 100
  }, request(), key);
  assert.equal(first.id, again.id);
  await assert.rejects(f.service.create(user, {
    ...request(),
    application: {
      telefono: '5555555552'
    }
  }, key), e => e.code === 'DIGITAL_REQUEST_CONFLICT');
  await assert.rejects(async () => await f.service.get(other, first.id), e => e.status === 404);
  assert.equal((await f.service.list(other)).orders.length, 0);
  assert.equal((await f.service.list({
    ...user,
    userId: 999
  })).orders.length, 1);
});
test('bloqueos de modo, producción, caché incompleta y productos no configurados evitan cobrar', async t => {
  for (const config of [{
    enabled: false
  }, {
    sandbox: false
  }, {
    mode: 'live'
  }, {
    policies: {}
  }]) {
    const f = fixture(t, config);
    await assert.rejects(f.order());
    assert.equal(f.creates, 0);
  }
  const f = fixture(t, {
    catalog: {
      getCachedCatalog() {
        return {
          products: [phone],
          complete: false,
          stale: true,
          fetchedAtMs: 1800000000000
        };
      }
    }
  });
  await assert.rejects(f.order(), e => e.code === 'DIGITAL_CATALOG_NOT_FRESH');
});
test('simulación cotiza y completa con caché antigua sin consultar proveedor ni alterar fechas/cuota', async t => {
  const f = fixture(t),
    fetchedAtMs = f.now() - 30 * 86400000;
  const store = {
    state: {
      attempts: [f.now() - 1],
      retryAt: f.now() + 1800000,
      snapshot: {
        products: [phone],
        complete: true,
        stale: false,
        fetchedAtMs,
        fetchedAt: new Date(fetchedAtMs).toISOString()
      }
    },
    save() {
      assert.fail('Una simulación no modifica la caché ni sus fechas');
    }
  };
  const original = JSON.stringify(store.state);
  const catalog = createCatalogService({
    store: {
      readSnapshot: () => store.state.snapshot
    },
    now: f.now,
    client: {
      getCatalog() {
        assert.fail('No debe consultar Gestopago');
      }
    }
  });
  const service = createDigitalOrders({
    repository: f.repo,
    catalog,
    paypal: f.paypal,
    policies,
    enabled: true,
    sandbox: true,
    mode: 'simulated',
    now: f.now
  });
  const options = await service.options(1);
  assert.equal(options.available, true);
  assert.equal(options.simulationCatalog.stale, true);
  const o = await service.create(user, request(), randomUUID());
  assert.equal(o.amount, '102.00');
  assert.equal(o.mode, 'simulated');
  assert.equal(o.simulationCatalog.fetchedAt, new Date(fetchedAtMs).toISOString());
  await service.createPaypal(user, o.id);
  await service.confirm(user, o.id);
  await createDigitalWorker({
    repository: f.repo,
    now: f.now
  }).tick();
  const receipt = await service.get(user, o.id);
  assert.equal(receipt.state, 'SUCCEEDED');
  assert.equal(receipt.code, '01');
  assert.match(receipt.transactionId, /^SIM/);
  assert.equal(f.captures, 1);
  assert.equal(JSON.stringify(store.state), original);
});
test('explicit simulation catalog forms cover cached types without provider contracts, freshness updates or extra calls', async t => {
  const products = [phone, bill, {
    ...phone,
    idProducto: 3,
    idCatTipoServicio: 10
  }, {
    ...phone,
    idProducto: 4,
    idCatTipoServicio: 11
  }, ...[4, 40, 30, 5].map((tipoFront, n) => ({
    ...phone,
    idProducto: 5 + n,
    tipoFront
  })), {
    ...phone,
    idProducto: 9,
    precio: 0
  }, {
    ...phone,
    idProducto: 10,
    hasDigitoVerificador: true
  }];
  const snapshot = {
    products,
    complete: true,
    stale: true,
    fetchedAtMs: 1
  };
  const original = JSON.stringify(snapshot);
  const f = fixture(t, {
    policies: {},
    simulationCatalogForms: true,
    catalog: {
      getCachedCatalog: () => snapshot,
      getCatalog() {
        assert.fail('No upstream refresh');
      }
    }
  });
  for (const p of products) {
    const options = await f.service.options(p.idProducto);
    assert.equal(options.available, true);
    assert.equal(options.mode, 'simulated');
    assert.equal(options.policy.simulationOnly, true);
    assert.equal(options.simulationCatalog.stale, true);
    const application = options.policy.input === 'phone' ? {
      telefono: '5555555551'
    } : {
      referencia: 'PRUEBA-001',
      ...(options.policy.pricing !== 'catalog-price' ? {
        montoPago: '100.50'
      } : {})
    };
    const o = await f.order({
      productId: p.idProducto,
      application
    });
    assert.equal(o.mode, 'simulated');
    assert.equal(o.application.referencia, application.referencia);
    if (options.policy.pricing === 'catalog-price') assert.equal(o.baseAmount, '100.00');else assert.equal(o.baseAmount, '100.50');
    assert.equal(o.feeAmount, options.policy.pricing === 'bill-plus-catalog-commission' ? '6.00' : '0.00');
    // Only one explicit fake PayPal flow; local fulfillment retains the existing linkage.
    if (p.idProducto === 3) {
      await f.service.createPaypal(user, o.id);
      await f.service.confirm(user, o.id);
      await createDigitalWorker({
        repository: f.repo,
        now: f.now
      }).tick();
      const receipt = await f.service.get(user, o.id);
      assert.equal(receipt.state, 'SUCCEEDED');
      assert.match(receipt.transactionId, /^SIM/);
      assert.ok(receipt.captureId);
    }
  }
  assert.equal(f.captures, 1);
  assert.equal(JSON.stringify(snapshot), original);
});
test('generic simulation forms preserve explicit policies, enforce amounts and do not bypass DEMO or Sandbox', async t => {
  const f = fixture(t, {
    simulationCatalogForms: true
  });
  assert.equal((await f.service.options(1)).policy.simulationOnly, false);
  assert.equal((await f.order()).amount, '102.00');
  const automatic = fixture(t, {
    policies: {},
    simulationCatalogForms: true
  });
  for (const application of [{
    referencia: 'ABC',
    montoPago: '0'
  }, {
    referencia: 'ABC',
    montoPago: '10000.01'
  }, {
    referencia: 'ABC',
    montoPago: '1.00',
    signed: 'not-allowed'
  }, {
    referencia: '<unsafe>',
    montoPago: '1.00'
  }]) {
    await assert.rejects(automatic.order({
      productId: 2,
      application
    }));
  }
  const production = fixture(t, {
    policies: {},
    simulationCatalogForms: true,
    sandbox: false
  });
  await assert.rejects(production.order());
  assert.equal(production.creates, 0);
  const demo = fixture(t, {
    policies: {},
    simulationCatalogForms: true,
    mode: 'demo',
    demoSupplier: {
      policy() {
        throw new PaymentError(409, 'GESTOPAGO_DEMO_CASE_ONLY');
      }
    }
  });
  assert.equal((await demo.service.options(1)).available, false);
  await assert.rejects(demo.order(), e => e.code === 'GESTOPAGO_DEMO_CASE_ONLY');
  assert.equal(demo.creates, 0);
});
test('application preview preserves verified payment and leaves delivery in review without invented XML or provider IDs', async t => {
  const f = fixture(t),
    id = await f.paid();
  const capture = (await f.repo.get(id)).capture_id;
  const worker = createDigitalWorker({
    repository: f.repo,
    supplier: pendingReviewSupplier(),
    now: f.now
  });
  await worker.tick();
  await worker.tick();
  const receipt = await f.service.get(user, id);
  assert.equal(receipt.state, 'MANUAL_REVIEW');
  assert.equal(receipt.paymentStatus, 'COMPLETED');
  assert.equal(receipt.incident, true);
  assert.equal(receipt.captureId, capture);
  assert.equal(receipt.transactionId, null);
  assert.equal(receipt.authorization, null);
  assert.match(receipt.receipt.testAuthorization, /^[1-9][0-9]{9}$/);
  assert.equal(JSON.parse((await f.repo.get(id)).product_json).receiptPresentation.testAuthorization, receipt.receipt.testAuthorization);
  assert.equal((await f.service.list(user, undefined, 'incidents')).orders[0].receipt.testAuthorization, receipt.receipt.testAuthorization);
  assert.equal(receipt.code, null);
  assert.equal(receipt.providerHttpStatus, null);
  assert.equal(receipt.providerError, 'DIGITAL_DELIVERY_REVIEW_PENDING');
  assert.deepEqual((await f.service.list(user, undefined, 'incidents')).orders.map(o => o.id), [id]);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM digital_jobs WHERE kind='CONFIRM'").get().n, 0);
  const event = f.db.prepare('SELECT * FROM gestopago_events WHERE order_id=?').get(id);
  assert.equal(event.code, null);
  assert.equal(event.http_status, null);
  assert.deepEqual(JSON.parse(event.evidence), {
    response: {
      localReview: true
    },
    result: null
  });
  f.advance(86400000);
  await createDigitalWorker({
    repository: f.repo,
    supplier: pendingReviewSupplier(),
    now: f.now
  }).tick();
  assert.equal((await f.repo.events(id)).length, 1);
  assert.equal(f.captures, 1);
});
test('paid receipt persists in SQLite across reopen; historical paid rows remain readable without writes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'digital-receipt-'));
  const filename = join(directory, 'orders.sqlite');
  const f = fixture(t, {}, filename);
  let reopened;
  t.after(() => {
    try { reopened?.close(); } finally {
      for (const suffix of ['', '-wal', '-shm']) rmSync(filename + suffix, { force: true });
      rmdirSync(directory);
    }
  });
  const quoted = await f.order();
  assert.equal(quoted.receipt, undefined);
  await f.service.createPaypal(user, quoted.id);
  assert.equal((await f.service.get(user, quoted.id)).receipt, undefined);
  await f.service.confirm(user, quoted.id);
  const first = await f.service.get(user, quoted.id);
  const stored = JSON.parse((await f.repo.get(quoted.id)).product_json);
  assert.deepEqual(stored.receiptPresentation, first.receipt);
  assert.equal(stored.idProducto, phone.idProducto);
  f.db.close();
  reopened = openDigitalDatabase(filename);
  const repo = createDigitalRepository(reopened);
  assert.deepEqual((await repo.receipt(await repo.get(quoted.id))).receipt, first.receipt);
  assert.equal((await repo.receipt((await repo.list(user.subject))[0])).receipt.testAuthorization, first.receipt.testAuthorization);
  // This synthetic row now represents an older order with no presentation snapshot.
  delete stored.receiptPresentation;
  const historical = JSON.stringify(stored);
  reopened.prepare('UPDATE digital_orders SET product_json=? WHERE id=?').run(historical, quoted.id);
  const legacy = await repo.receipt(await repo.get(quoted.id));
  assert.equal(legacy.receipt.testAuthorization, first.receipt.testAuthorization);
  assert.equal(reopened.prepare('SELECT product_json FROM digital_orders WHERE id=?').get(quoted.id).product_json, historical);
  assert.equal(f.captures, 1);
});
test('an expired async payment guard cannot persist a receipt or payment', async t => {
  const f = fixture(t), order = await f.order();
  await assert.rejects(f.repo.paid(order.id, { captureId: 'SYNTHETICCAPTURE' }, async () => {
    await Promise.resolve();
    throw new PaymentError(409, 'DIGITAL_ORDER_BUSY');
  }), e => e.code === 'DIGITAL_ORDER_BUSY');
  const unchanged = await f.service.get(user, order.id);
  assert.equal(unchanged.receipt, undefined);
  assert.equal(unchanged.captureId, null);
  assert.equal(unchanged.state, 'QUOTED');
});
test('simulación rechaza caché ausente/incompleta/inválida y productos sin política sin intentar refrescar', async t => {
  for (const saved of [null, {
    products: [phone],
    complete: false,
    fetchedAtMs: 1
  }, {
    products: [phone],
    complete: true
  }, {
    products: [phone],
    complete: true,
    fetchedAtMs: 1900000000000
  }]) {
    const f = fixture(t, {
      catalog: {
        getCachedCatalog: () => saved,
        getCatalog() {
          assert.fail('No refrescar');
        }
      }
    });
    await assert.rejects(f.order(), e => e.code === 'DIGITAL_CATALOG_NOT_FRESH');
    assert.equal(f.creates, 0);
  }
  const f = fixture(t, {
    policies: {},
    catalog: {
      getCachedCatalog: () => ({
        products: [phone],
        complete: true,
        fetchedAtMs: 1
      }),
      getCatalog() {
        assert.fail('No refrescar');
      }
    }
  });
  await assert.rejects(f.order(), e => e.code === 'DIGITAL_PRODUCT_NOT_CONFIGURED');
  assert.equal(f.creates, 0);
});
test('verifica COMPLETED, importe, moneda y vínculo comercial antes de acreditar', async t => {
  for (const corrupt of [p => p.purchase_units[0].amount.value = '0.01', p => p.purchase_units[0].amount.currency_code = 'USD', p => p.purchase_units[0].custom_id = 'physical', p => p.purchase_units[0].invoice_id = 'another', p => p.status = 'CREATED']) {
    const f = fixture(t),
      o = await f.order();
    await f.service.createPaypal(user, o.id);
    corrupt(f.provider.get('ORDER1'));
    await assert.rejects(f.service.confirm(user, o.id));
    assert.equal(f.captures, 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM digital_jobs').get().n, 0);
  }
});
test('captura una sola vez, SQL acredita y encola atómicamente; no cancela ni reutiliza una captura', async t => {
  const f = fixture(t);
  f.captureId = 'SAMECAPTURE';
  const id = await f.paid();
  await f.service.confirm(user, id);
  assert.equal(f.captures, 1);
  await assert.rejects(f.service.cancel(user, id), e => e.code === 'VERIFY_PAYMENT_FIRST');
  const otherOrder = await f.order();
  await f.service.createPaypal(user, otherOrder.id);
  await assert.rejects(f.service.confirm(user, otherOrder.id), e => e.code === 'DIGITAL_CAPTURE_REQUIRES_REVIEW');
  assert.equal((await f.repo.get(otherOrder.id)).state, 'MANUAL_REVIEW');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM digital_jobs').get().n, 1);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM digital_payments WHERE capture_id IS NOT NULL').get().n, 1);
});
test('cotización vencida no crea PayPal; cancelación conserva historial y bloquea posteriores pagos', async t => {
  const f = fixture(t),
    o = await f.order();
  f.advance(600001);
  await assert.rejects(f.service.createPaypal(user, o.id), e => e.code === 'DIGITAL_QUOTE_EXPIRED');
  assert.equal(f.creates, 0);
  const next = await f.order();
  await f.service.createPaypal(user, next.id);
  assert.equal((await f.service.cancel(user, next.id)).state, 'CANCELLED');
  await assert.rejects(f.service.confirm(user, next.id), e => e.code === 'DIGITAL_CANCELLED');
});
test('timeout después de capturar recupera la misma captura sin volver a cobrar', async t => {
  const f = fixture(t);
  let fail = true;
  const service = createDigitalOrders({
    repository: f.repo,
    catalog: f.catalog,
    policies,
    enabled: true,
    mode: 'simulated',
    now: f.now,
    paypal: async (path, options) => {
      const result = await f.paypal(path, options);
      if (path.endsWith('/capture') && fail) {
        fail = false;
        throw Error('Respuesta perdida');
      }
      return result;
    }
  });
  const o = await f.order();
  await service.createPaypal(user, o.id);
  await assert.rejects(service.confirm(user, o.id));
  assert.equal((await f.repo.get(o.id)).state, 'PAYPAL_PENDING');
  assert.equal(f.captures, 1);
  await service.confirm(user, o.id);
  assert.equal((await f.repo.get(o.id)).state, 'PAID');
  assert.equal(f.captures, 1);
});
test('creación PayPal incierta reutiliza su ID persistido y no se repite después del límite', async t => {
  const f = fixture(t);
  let saved,
    firstId,
    requests = 0;
  const service = createDigitalOrders({
    repository: f.repo,
    catalog: f.catalog,
    policies,
    enabled: true,
    mode: 'simulated',
    now: f.now,
    paypal: async (path, options) => {
      requests++;
      if (!saved) {
        firstId = options.requestId;
        saved = await f.paypal(path, options);
        throw Error('Respuesta perdida');
      }
      assert.equal(options.requestId, firstId);
      return saved;
    }
  });
  const o = await f.order();
  await assert.rejects(service.createPaypal(user, o.id));
  await service.createPaypal(user, o.id);
  assert.equal(f.creates, 1);
  assert.equal(requests, 2);
  const otherOrder = await f.order();
  f.db.prepare('UPDATE digital_payments SET create_attempted_at=? WHERE order_id=?').run(f.now() - 18000001, otherOrder.id);
  await assert.rejects(service.createPaypal(user, otherOrder.id), e => e.code === 'DIGITAL_PAYMENT_REVIEW');
  assert.equal(requests, 2);
});
test('paginación no pierde órdenes con fechas idénticas ni mezcla propietarios', async t => {
  const f = fixture(t);
  for (let i = 0; i < 53; i++) await f.order();
  const first = await f.service.list(user);
  assert.equal(first.orders.length, 50);
  assert.ok(first.nextCursor);
  const second = await f.service.list(user, first.nextCursor);
  assert.equal(second.orders.length, 3);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.orders, ...second.orders].map(o => o.id)).size, 53);
  assert.equal((await f.service.list(other, first.nextCursor)).orders.length, 0);
  await assert.rejects(async () => await f.service.list(user, 'invalid'), e => e.code === 'DIGITAL_INVALID_CURSOR');
});
test('una respuesta tardía no puede escribir tras vencer el bloqueo de pago', async t => {
  const f = fixture(t);
  let release, started;
  const gate = new Promise(r => release = r),
    entered = new Promise(r => started = r);
  const service = createDigitalOrders({
    repository: f.repo,
    catalog: f.catalog,
    policies,
    enabled: true,
    mode: 'simulated',
    now: f.now,
    paypal: async (path, options) => {
      const result = await f.paypal(path, options);
      started();
      await gate;
      return result;
    }
  });
  const o = await f.order();
  const pending = service.createPaypal(user, o.id);
  await entered;
  f.advance(180001);
  await f.repo.lock(o.id, user.subject, async () => {});
  release();
  await assert.rejects(pending, e => e.code === 'DIGITAL_ORDER_BUSY');
  assert.equal((await f.repo.get(o.id)).paypal_order_id, null);
});
test('persistencia real entre conexiones y trabajador procesa el trabajo después de reiniciar', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'digital-test-')),
    path = join(dir, 'orders.sqlite');
  let reopened;
  t.after(() => {
    reopened?.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, {
      force: true
    });
    rmdirSync(dir);
  });
  const f = fixture(t, {}, path),
    id = await f.paid();
  f.db.close();
  const db = reopened = openDigitalDatabase(path);
  const repo = createDigitalRepository(db, f.now),
    worker = createDigitalWorker({
      repository: repo,
      now: f.now
    });
  assert.equal((await repo.get(id)).state, 'PAID');
  await worker.tick();
  assert.equal((await repo.get(id)).state, 'SUCCEEDED');
  assert.match((await repo.receipt(await repo.get(id))).upc, /^SIM-/);
  assert.equal(await worker.tick(), false);
});
test('timeout persiste UNKNOWN; confirmTx no antes de 62s, mismos parámetros y nunca otro sendTx', async t => {
  const f = fixture(t),
    id = await f.paid();
  let sends = 0,
    confirms = 0,
    original;
  const worker = createDigitalWorker({
    repository: f.repo,
    now: f.now,
    supplier: {
      async sendTx(form) {
        sends++;
        original = structuredClone(form);
        throw Error('Timeout con datos que no se deben registrar');
      },
      async confirmTx(form) {
        confirms++;
        assert.deepEqual(form, original);
        return applied('06');
      }
    }
  });
  await worker.tick();
  assert.equal((await f.repo.get(id)).state, 'UNKNOWN');
  f.advance(61999);
  await worker.tick();
  assert.equal(confirms, 0);
  f.advance(1);
  await worker.tick();
  assert.equal(confirms, 1);
  assert.equal(sends, 1);
  assert.equal((await f.repo.get(id)).state, 'SUCCEEDED');
  const receipt = await f.repo.receipt(await f.repo.get(id));
  assert.equal(receipt.transactionId, '000123');
});
test('06 en sendTx requiere conciliación; 02 o confirmación 70 requieren revisar reembolso', async t => {
  for (const code of ['02', '06']) {
    const f = fixture(t),
      id = await f.paid();
    let sends = 0;
    const worker = createDigitalWorker({
      repository: f.repo,
      now: f.now,
      supplier: {
        async sendTx() {
          sends++;
          return xml(code);
        },
        async confirmTx() {
          return xml('70');
        }
      }
    });
    await worker.tick();
    assert.equal((await f.repo.get(id)).state, code === '02' ? 'REFUND_REVIEW' : 'UNKNOWN');
    f.advance(62000);
    await worker.tick();
    assert.equal((await f.repo.get(id)).state, 'REFUND_REVIEW');
    assert.equal(sends, 1);
  }
});
test('lease expirada concilia sin reenviar; vencimiento de 24h requiere revisión manual', async t => {
  for (const expired of [false, true]) {
    const f = fixture(t),
      id = await f.paid();
    let confirms = 0;
    const w = createDigitalWorker({
      repository: f.repo,
      now: f.now,
      supplier: {
        async sendTx() {
          throw Error();
        },
        async confirmTx() {
          assert.fail();
        }
      }
    });
    await w.tick();
    f.db.prepare("UPDATE digital_jobs SET state='RUNNING',lease_until=? WHERE kind='CONFIRM'").run(f.now() + 1);
    f.advance(expired ? 86400001 : 62000);
    const restarted = createDigitalWorker({
      repository: f.repo,
      now: f.now,
      supplier: {
        async sendTx() {
          assert.fail('Jamás reenviar');
        },
        async confirmTx() {
          confirms++;
          return applied('06');
        }
      }
    });
    await restarted.tick();
    if (!expired) {
      assert.equal(confirms, 0);
      f.advance(62000);
      await restarted.tick();
    }
    assert.equal((await f.repo.get(id)).state, expired ? 'MANUAL_REVIEW' : 'SUCCEEDED');
    assert.equal(confirms, expired ? 0 : 1);
  }
});
test('concurrencia: dos trabajadores solo envían una vez y dos capturas concurrentes se bloquean', async t => {
  const f = fixture(t),
    id = await f.paid();
  let release, entered;
  const waiting = new Promise(r => release = r),
    started = new Promise(r => entered = r);
  let sends = 0;
  const supplier = {
    async sendTx() {
      sends++;
      entered();
      await waiting;
      return applied('01');
    }
  };
  const a = createDigitalWorker({
    repository: f.repo,
    now: f.now,
    supplier
  });
  const b = createDigitalWorker({
    repository: f.repo,
    now: f.now,
    supplier
  });
  const pending = a.tick();
  await started;
  await b.tick();
  release();
  await pending;
  assert.equal(sends, 1);
  assert.equal((await f.repo.get(id)).state, 'SUCCEEDED');
  let unlock;
  const held = new Promise(r => unlock = r);
  const lock = f.repo.lock(id, user.subject, () => held);
  await assert.rejects(f.repo.lock(id, user.subject, async () => {}), e => e.code === 'DIGITAL_ORDER_BUSY');
  unlock();
  await lock;
});
test('parser separado no confunde HTTP 200/códigos ni ceros; rechaza XML peligroso', () => {
  assert.equal(parseTransactionXml(applied('01')).authorization, '00045');
  assert.equal(parseTransactionXml('<RESPONSE><MENSAJE><CODIGO>06</CODIGO><ID_TX>001</ID_TX></MENSAJE></RESPONSE>').transactionId, '001');
  for (const bad of ['<RESPONSE>', '<RESPONSE><MENSAJE><CODIGO>00001</CODIGO></MENSAJE></RESPONSE>', '<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///secret">]><RESPONSE>&x;</RESPONSE>']) assert.throws(() => parseTransactionXml(bad));
  assert.equal(parseBalanceXml(xml('10', '<SALDO>154697.91</SALDO>')).balance, '154697.91');
  assert.throws(() => parseBalanceXml(xml('01', '<SALDO>100.00</SALDO>')));
  assert.throws(() => parseTransactionXml('<RESPONSE><ID_TX>1</ID_TX><MENSAJE><CODIGO>01</CODIGO><ID_TX>2</ID_TX></MENSAJE></RESPONSE>'));
});
test('AES-256-CBC Base64/padding y UTF8; no inventa KEY ni IV ni parámetros del contrato', () => {
  // Claves exclusivamente sintéticas de fixture; nunca se configuran como credenciales reales.
  const config = {
    keyBase64: Buffer.alloc(32, 7).toString('base64'),
    ivBase64: Buffer.alloc(16, 3).toString('base64')
  };
  const original = {
    referencia: '000123',
    mensaje: 'Información'
  };
  const encoded = encryptGestopago(original, config);
  const decipher = createDecipheriv('aes-256-cbc', Buffer.alloc(32, 7), Buffer.alloc(16, 3));
  assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(Buffer.from(encoded, 'base64')), decipher.final()]).toString('utf8')), original);
  assert.throws(() => encryptGestopago(original, {}));
  assert.throws(() => encryptGestopago(original, {
    ...config,
    keyBase64: Buffer.alloc(16).toString('base64')
  }));
  assert.throws(() => prepareGestopagoForm({
    product: phone,
    application: {
      telefono: '5555555551'
    },
    crypto: config
  }));
  const prepared = prepareGestopagoForm({
    product: phone,
    application: {
      telefono: '5555555551'
    },
    crypto: config,
    upc: 'fixtureUPC',
    random: 'fixtureRandom',
    horaLocal: '20261015110000',
    unidad: 'fixtureUnit'
  });
  assert.equal(prepared.payload.horaLocal, '20261015110000');
  assert.equal(prepared.form.random, 'fixtureRandom');
});
test('getBalance reutiliza Bearer/API key y valida XML; sendTx/confirmTx están bloqueados incluso con flags reales', async () => {
  let calls = 0;
  const client = createGestopagoClient({
    env: {
      GESTOPAGO_DISTRIBUIDOR_ID: 'fixture',
      GESTOPAGO_CODIGO_DISPOSITIVO: 'fixture',
      GESTOPAGO_PASSWORD: 'fixture',
      GESTOPAGO_API_KEY: 'fixtureKey',
      GESTOPAGO_TX_MODE: 'live',
      GESTOPAGO_REAL_ENABLED: 'true'
    },
    fetchImpl: async (url, options) => {
      calls++;
      if (url.endsWith('authenticate/')) return new Response(JSON.stringify({
        success: true,
        token: 'fixtureToken'
      }));
      assert.ok(url.endsWith('getBalance.do'));
      assert.equal(options.headers.Authorization, 'Bearer fixtureToken');
      assert.equal(options.headers['X-API-Key'], 'fixtureKey');
      return new Response(xml('10', '<SALDO>100.00</SALDO>'));
    }
  });
  assert.equal((await client.getBalance()).balance, '100.00');
  await assert.rejects(client.sendTx({}), e => e.code === 'GESTOPAGO_REAL_OPERATIONS_BLOCKED');
  await assert.rejects(client.confirmTx({}), e => e.code === 'GESTOPAGO_REAL_OPERATIONS_BLOCKED');
  assert.equal(calls, 2);
  const prepared = await client.prepareTransactionRequest('sendTx', {
    random: 'a+b',
    signed: 'abc+='
  });
  assert.equal(prepared.method, 'POST');
  assert.equal(new URLSearchParams(prepared.body).get('signed'), 'abc+=');
  assert.equal(prepared.headers.Authorization, 'Bearer fixtureToken');
});
test('HTTP exige sesión servidor; no admite accesos manuales, cuerpos de propietario ni consulta ajena', async t => {
  const f = fixture(t),
    app = express();
  app.use(express.json());
  app.use('/digital-orders', createDigitalRouter({
    service: f.service,
    authorize: token => token === `sga_${'a'.repeat(64)}` ? user : other
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}/digital-orders`;
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await fetch(base, {
    headers: {
      Authorization: `Bearer sgp_${'a'.repeat(64)}`
    }
  })).status, 401);
  const headers = {
    Authorization: `Bearer sga_${'a'.repeat(64)}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': randomUUID()
  };
  const created = await fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify(request())
  });
  assert.equal(created.status, 201);
  const o = await created.json();
  assert.equal((await fetch(`${base}/${o.id}`, {
    headers: {
      Authorization: `Bearer sga_${'b'.repeat(64)}`
    }
  })).status, 404);
});
test('review endpoints require server authorization; incident filters and event access preserve ownership', async t => {
  const f = fixture(t),
    paidId = await f.paid(),
    unpaid = await f.order();
  await createDigitalWorker({
    repository: f.repo,
    supplier: {
      sendTx: async () => xml('04')
    },
    now: f.now
  }).tick();
  const app = express();
  app.use('/digital-orders', createDigitalRouter({
    service: f.service,
    authorize: token => token === `sga_${'a'.repeat(64)}` ? user : other,
    canReview: u => u.subject === other.subject
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}/digital-orders`;
  const headers = {
    Authorization: `Bearer sga_${'a'.repeat(64)}`
  };
  const admin = {
    Authorization: `Bearer sga_${'b'.repeat(64)}`
  };
  assert.equal((await fetch(`${base}/review`, {
    headers
  })).status, 403);
  assert.equal((await fetch(`${base}/review/${paidId}`, {
    headers
  })).status, 403);
  const incidents = await (await fetch(`${base}?filter=incidents`, {
    headers
  })).json();
  assert.deepEqual(incidents.orders.map(o => o.id), [paidId]);
  assert.ok(!incidents.orders.some(o => o.id === unpaid.id));
  assert.equal((await fetch(`${base}?filter=invalid`, {
    headers
  })).status, 400);
  assert.equal((await fetch(`${base}/${paidId}/events`, {
    headers: admin
  })).status, 404);
  const review = await (await fetch(`${base}/review/${paidId}`, {
    headers: admin
  })).json();
  assert.equal(review.captureId, (await f.repo.get(paidId)).capture_id);
  assert.equal(review.application, undefined);
  assert.equal(review.events.length, 1);
  assert.equal(review.events[0].code, '04');
  assert.equal(review.authorization, null);
  const summary = await (await fetch(`${base}/review`, {
    headers: admin
  })).json();
  assert.deepEqual(summary.orders.map(o => o.id), [paidId]);
  assert.equal(summary.orders[0].application, undefined);
  assert.equal((await fetch(`${base}/review/${paidId}/confirm-payment`, {
    headers: admin,
    method: 'POST'
  })).status, 404);
  assert.equal(f.captures, 1);
});
test('servidor completo monta el flujo digital separado y responde 201/202 con clientes simulados', async t => {
  const f = fixture(t);
  const authorize = token => {
    if (token !== `sga_${'a'.repeat(64)}`) throw new PaymentError(401, 'SERVICES_UNAUTHORIZED');
    return user;
  };
  const app = createApp({
    store: {
      records: {},
      save() {}
    },
    paypal: f.paypal,
    sandbox: true,
    loginSessions: {
      authorize,
      authorizeDigital: authorize
    },
    servicesOptions: {
      catalog: f.catalog
    },
    digitalOptions: {
      database: f.db,
      now: f.now,
      enabled: true,
      mode: 'simulated',
      policies
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Authorization: `Bearer sga_${'a'.repeat(64)}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': randomUUID()
  };
  const post = (path, body = {}) => fetch(`${base}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  assert.equal((await fetch(`${base}/digital-orders`)).status, 401);
  const created = await post('/digital-orders', request());
  assert.equal(created.status, 201);
  const o = await created.json();
  assert.equal((await fetch(`${base}/digital-paypal/return`)).status, 200);
  assert.equal((await fetch(`${base}/digital-paypal/cancel`)).status, 200);
  assert.equal((await f.repo.get(o.id)).state, 'QUOTED');
  assert.equal((await post(`/digital-orders/${o.id}/paypal-order`)).status, 200);
  assert.ok(f.provider.get('ORDER1').payment_source.paypal.experience_context.return_url.endsWith('/digital-paypal/return'));
  const confirmed = await post(`/digital-orders/${o.id}/confirm-payment`);
  assert.equal(confirmed.status, 202);
  assert.equal((await confirmed.json()).state, 'PAID');
  const status = await fetch(`${base}/digital-orders/${o.id}`, {
    headers
  });
  assert.equal(status.headers.get('cache-control'), 'private, no-store');
  assert.equal((await status.json()).captureId, 'CAPTUREORDER1');
  assert.equal((await fetch(`${base}/health`)).status, 200);
  await app.locals.stopDigital();
});
