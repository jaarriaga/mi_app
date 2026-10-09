import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './server.js';
import { PaymentError, createPaypalClient, completedPayment, validateAmount } from './paypal.js';

const token = 'a'.repeat(64);
function order(status = 'APPROVED', amount = '1250.00') {
  return { id: 'ORDER123', intent: 'CAPTURE', status,
    purchase_units: [{ amount: { value: amount, currency_code: 'MXN' },
      payments: { captures: [{ id: 'CAPTURE123', status: 'COMPLETED',
        amount: { value: amount, currency_code: 'MXN' } }] } }],
    links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER123' }] };
}
async function fixture(t, paypal, records = {}) {
  const store = { records, save() {} };
  const app = createApp({ store, paypal, sandbox: true });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const checkoutId = randomUUID();
  async function post(route, data = {}, auth = token, id = checkoutId) {
    const response = await fetch(`${base}/paypal/${route}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Checkout-Token': auth },
      body: JSON.stringify({ checkoutId: id, orderId: 'ORDER123', ...data }) });
    return { status: response.status, body: await response.json() };
  }
  async function create() {
    return post('create-order', { amount: '1250.00', currency: 'MXN' });
  }
  return { post, create, checkoutId, records, base };
}

test('rechaza montos ambiguos, cero, negativos y moneda distinta', () => {
  for (const amount of ['0.00', '-1.00', '1.00000001', '1e3', 'NaN', 1250, null]) {
    assert.throws(() => validateAmount(amount, 'MXN'));
  }
  assert.throws(() => validateAmount('1.00', 'USD'));
  assert.equal(validateAmount('1250.00', 'MXN'), '1250.00');
});

test('captura una sola vez y recupera respuesta tras reiniciar backend', async t => {
  let captures = 0;
  let current = order('PAYER_ACTION_REQUIRED');
  const paypal = async (path, options = {}) => {
    if (path.endsWith('/capture')) { captures++; current = order('COMPLETED'); return { id: current.id, status: current.status }; }
    if (options.method === 'POST') return current;
    return current;
  };
  const f = await fixture(t, paypal);
  assert.equal((await f.create()).status, 200);
  assert.equal((await f.create()).status, 200);
  assert.equal((await f.post('capture-order')).body.error, 'ORDER_NOT_APPROVED');
  current = order();
  const first = await f.post('capture-order');
  assert.equal(first.body.status, 'COMPLETED');
  assert.equal(first.body.captureId, 'CAPTURE123');
  assert.deepEqual((await f.post('capture-order')).body, first.body);
  const restarted = await fixture(t, paypal, JSON.parse(JSON.stringify(f.records)));
  assert.deepEqual((await restarted.post('capture-order', {}, token, f.checkoutId)).body, first.body);
  assert.equal(captures, 1);
});

test('ignora COMPLETED enviado por cliente y no captura sin aprobación', async t => {
  let captures = 0;
  const f = await fixture(t, async path => {
    if (path.endsWith('/capture')) captures++;
    return order('CREATED');
  });
  await f.create();
  const response = await f.post('capture-order', { status: 'COMPLETED' });
  assert.equal(response.status, 409);
  assert.equal(captures, 0);
});

test('rechaza captura pendiente, importe y moneda que no coinciden', () => {
  const record = { orderId: 'ORDER123', amount: '1250.00' };
  const pending = order('COMPLETED');
  pending.purchase_units[0].payments.captures[0].status = 'PENDING';
  assert.throws(() => completedPayment(pending, record));
  assert.throws(() => completedPayment(order('COMPLETED', '1.00'), record));
  const wrongCurrency = order('COMPLETED');
  wrongCurrency.purchase_units[0].payments.captures[0].amount.currency_code = 'USD';
  assert.throws(() => completedPayment(wrongCurrency, record));
});

test('valida monto otra vez antes de capturar', async t => {
  let created = false;
  let captures = 0;
  const f = await fixture(t, async (path, options = {}) => {
    if (path.endsWith('/capture')) captures++;
    if (!created && options.method === 'POST') { created = true; return order(); }
    return order('APPROVED', '1.00');
  });
  await f.create();
  assert.equal((await f.post('capture-order')).status, 502);
  assert.equal(captures, 0);
});

test('cancelar una orden aprobada sin captura impide cobros posteriores', async t => {
  let captures = 0;
  const f = await fixture(t, async path => { if (path.endsWith('/capture')) captures++; return order(); });
  await f.create();
  assert.equal((await f.post('cancel-order')).body.status, 'CANCELLED');
  assert.equal((await f.post('cancel-order')).body.status, 'CANCELLED');
  assert.equal((await f.post('capture-order')).body.error, 'CHECKOUT_CANCELLED');
  assert.equal(captures, 0);
});

test('timeout de captura conserva orden y recupera el pago confirmado', async t => {
  let captures = 0;
  let current = order();
  const f = await fixture(t, async path => {
    if (path.endsWith('/capture')) {
      captures++; current = order('COMPLETED');
      throw new PaymentError(502, 'PAYPAL_UNAVAILABLE');
    }
    return current;
  });
  await f.create();
  assert.equal((await f.post('capture-order')).status, 502);
  assert.equal((await f.post('cancel-order')).body.error, 'VERIFY_PAYMENT_FIRST');
  assert.equal((await f.post('capture-order')).body.status, 'COMPLETED');
  assert.equal(captures, 1);
});

test('creación incierta reutiliza PayPal-Request-Id', async t => {
  const ids = [];
  const f = await fixture(t, async (_path, options) => {
    ids.push(options.requestId);
    if (ids.length === 1) throw new PaymentError(502, 'PAYPAL_UNAVAILABLE');
    return order();
  });
  assert.equal((await f.create()).status, 502);
  assert.equal((await f.create()).status, 200);
  assert.deepEqual(ids, [f.checkoutId, f.checkoutId]);
});

test('doble solicitud concurrente crea solo una orden', async t => {
  let release;
  let calls = 0;
  const wait = new Promise(resolve => { release = resolve; });
  const f = await fixture(t, async () => { calls++; await wait; return order(); });
  const first = f.create();
  while (calls === 0) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal((await f.create()).body.error, 'CHECKOUT_BUSY');
  release();
  assert.equal((await first).status, 200);
  assert.equal(calls, 1);
});

test('no permite capturar una orden ajena ni filtra errores internos', async t => {
  const f = await fixture(t, async () => { throw Error('SECRET_STACK'); });
  assert.equal((await f.post('capture-order')).status, 401);
  assert.equal((await f.create()).body.error, 'REQUEST_FAILED');
  assert.equal((await f.post('capture-order', {}, 'b'.repeat(64))).status, 401);
});

test('credenciales inválidas, red y respuestas inesperadas se sanitizan', async () => {
  const env = { PAYPAL_CLIENT_ID: 'test', PAYPAL_CLIENT_SECRET: 'test' };
  const unauthorized = createPaypalClient(env, async () => new Response('{"secret":"hidden"}', { status: 401 }));
  await assert.rejects(unauthorized('/test'), { code: 'PAYPAL_CREDENTIALS_INVALID', status: 502 });
  const network = createPaypalClient(env, async () => { throw Error('network'); });
  await assert.rejects(network('/test'), { code: 'PAYPAL_UNAVAILABLE' });
  const malformed = createPaypalClient(env, async () => new Response('not json'));
  await assert.rejects(malformed('/test'), { code: 'UNEXPECTED_PAYPAL_RESPONSE' });
});

test('no usa aprobación fuera de PayPal Sandbox', async t => {
  const f = await fixture(t, async () => ({ ...order(), links: [{ rel: 'approve', href: 'https://evil.example/pay' }] }));
  assert.equal((await f.create()).body.error, 'UNEXPECTED_PAYPAL_RESPONSE');
});
