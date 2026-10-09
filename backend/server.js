import dotenv from 'dotenv';
import express from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PaymentError, currency, validateAmount, validateOrder, completedPayment,
  isApprovalUrl, createPaypalClient } from './paypal.js';

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) });

function fileStore() {
  const directory = fileURLToPath(new URL('./data/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  const file = `${directory}/orders.json`;
  const records = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { records, save() {
    writeFileSync(`${file}.tmp`, JSON.stringify(records), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } };
}

// Una instancia de Node. Los bloqueos son en memoria; el estado es duradero.
export function createApp({ store = fileStore(), paypal = createPaypalClient(),
  publicBase = process.env.PUBLIC_BASE_URL || 'http://10.0.2.2:3000',
  sandbox = (process.env.PAYPAL_BASE_URL || '').includes('sandbox') || !process.env.PAYPAL_BASE_URL,
} = {}) {
  const { records: orders, save } = store;
  const busy = new Set();
  const returnBase = new URL(publicBase);
  if (!['https:', 'http:'].includes(returnBase.protocol) || returnBase.username || returnBase.password) {
    throw Error('PUBLIC_BASE_URL inválida');
  }
  if (!sandbox && returnBase.protocol !== 'https:') throw Error('Producción requiere HTTPS');
  const publicUrl = publicBase.replace(/\/$/, '');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4kb' }));
  const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  function owned(req, requireOrder = true) {
    const record = Object.hasOwn(orders, req.body?.checkoutId) ? orders[req.body.checkoutId] : null;
    const provided = Buffer.from(req.get('X-Checkout-Token') || '');
    const expected = Buffer.from(record?.token || '');
    if (!record || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new PaymentError(401, 'INVALID_CHECKOUT');
    }
    if (requireOrder && (!record.orderId || req.body.orderId !== record.orderId)) {
      throw new PaymentError(400, 'INVALID_ORDER');
    }
    return record;
  }
  async function locked(checkoutId, fn) {
    if (busy.has(checkoutId)) throw new PaymentError(409, 'CHECKOUT_BUSY');
    busy.add(checkoutId);
    try { return await fn(); }
    finally { busy.delete(checkoutId); }
  }
  app.get('/health', (_req, res) => res.json({ status: 'ok', environment: sandbox ? 'sandbox' : 'live' }));
  app.post('/paypal/create-order', route(async (req, res) => {
    const amount = validateAmount(req.body?.amount, req.body?.currency);
    const checkoutId = req.body?.checkoutId;
    const token = req.get('X-Checkout-Token');
    if (typeof checkoutId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(checkoutId) ||
        !token || !/^[a-f0-9]{64}$/.test(token)) {
      throw new PaymentError(400, 'INVALID_CHECKOUT');
    }
    await locked(checkoutId, async () => {
      let record = orders[checkoutId];
      if (record && (record.amount !== amount || record.token !== token)) throw new PaymentError(409, 'CHECKOUT_CONFLICT');
      if (record?.abandoned) throw new PaymentError(409, 'CHECKOUT_CANCELLED');
      if (!record) {
        record = orders[checkoutId] = { amount, token, captureRequestId: randomUUID() };
        save();
      }
      if (!record.orderId) {
        // No repetir una creación incierta fuera de la ventana de idempotencia.
        if (record.createAttemptedAt && Date.now() - record.createAttemptedAt > 5 * 60 * 60 * 1000) {
          throw new PaymentError(409, 'CHECKOUT_REQUIRES_REVIEW');
        }
        record.createAttemptedAt ||= Date.now();
        save();
        const order = await paypal('/v2/checkout/orders', {
          method: 'POST', requestId: checkoutId, body: {
            intent: 'CAPTURE', purchase_units: [{ amount: { currency_code: currency, value: amount } }],
            payment_source: { paypal: { experience_context: {
              shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW',
              return_url: `${publicUrl}/paypal/return`, cancel_url: `${publicUrl}/paypal/cancel`,
            } } },
          },
        });
        const approvalUrl = order.links?.find(link => ['payer-action', 'approve'].includes(link.rel))?.href;
        if (typeof order.id !== 'string' || !/^[A-Z0-9]+$/.test(order.id) ||
            !isApprovalUrl(approvalUrl, sandbox)) throw new PaymentError(502, 'UNEXPECTED_PAYPAL_RESPONSE');
        Object.assign(record, { orderId: order.id, status: order.status, approvalUrl });
        save();
      }
      res.json({ orderId: record.orderId, status: record.status, approvalUrl: record.approvalUrl });
    });
  }));
  app.post('/paypal/capture-order', route(async (req, res) => {
    const record = owned(req);
    await locked(req.body.checkoutId, async () => {
      if (record.abandoned) throw new PaymentError(409, 'CHECKOUT_CANCELLED');
      if (record.payment) return res.json(record.payment);
      let order = await paypal(`/v2/checkout/orders/${record.orderId}`);
      validateOrder(order, record);
      if (order.status !== 'COMPLETED') {
        if (order.status !== 'APPROVED') throw new PaymentError(409, 'ORDER_NOT_APPROVED');
        if (record.captureAttemptedAt && Date.now() - record.captureAttemptedAt > 5 * 60 * 60 * 1000) {
          throw new PaymentError(409, 'CHECKOUT_REQUIRES_REVIEW');
        }
        record.captureAttemptedAt ||= Date.now();
        save();
        try {
          await paypal(`/v2/checkout/orders/${record.orderId}/capture`, {
            method: 'POST', body: {}, requestId: record.captureRequestId,
          });
        } catch (error) {
          if (error.code !== 'ORDER_ALREADY_CAPTURED') throw error;
        }
        // Consultar la representación actual incluso si el POST devolvió solo id/status.
        order = await paypal(`/v2/checkout/orders/${record.orderId}`);
      }
      const payment = completedPayment(order, record);
      record.payment = payment;
      save();
      res.json(payment);
    });
  }));
  app.post('/paypal/cancel-order', route(async (req, res) => {
    const record = owned(req, false);
    await locked(req.body.checkoutId, async () => {
      if (record.abandoned) return res.json({ status: 'CANCELLED' });
      if (record.payment) throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
      if (record.orderId) {
        const order = await paypal(`/v2/checkout/orders/${record.orderId}`);
        validateOrder(order, record);
        if (order.status === 'COMPLETED' || record.captureAttemptedAt) {
          throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
        }
      }
      record.abandoned = true;
      save();
      res.json({ status: 'CANCELLED' });
    });
  }));
  // El redirect informa al comprador; nunca es prueba de pago ni captura fondos.
  app.get('/paypal/return', (_req, res) => res.type('html').send('<h1>Autorización recibida</h1><p>Regresa a la app y pulsa Verificar y finalizar.</p>'));
  app.get('/paypal/cancel', (_req, res) => res.type('html').send('<h1>El pago fue cancelado.</h1><p>Regresa a la app y pulsa Cancelar pago. Tu carrito se conserva.</p>'));
  app.use((error, _req, res, _next) => {
    const status = error instanceof PaymentError ? error.status : error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    res.status(status).json({ error: error instanceof PaymentError ? error.code : 'REQUEST_FAILED' });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createApp().listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('PayPal backend listo'));
}
