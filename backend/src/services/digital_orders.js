import { createHash } from 'node:crypto';
import { PaymentError, completedPayment, validateOrder, isApprovalUrl } from '../../paypal.js';
import { productPolicy, quoteDigital } from './digital_policy.js';
import { simulationCatalogPolicy } from './digital_simulation_policy.js';
const fiveHours = 5 * 60 * 60 * 1000;
export function createDigitalOrders({
  repository: repo,
  catalog,
  paypal,
  policies = {},
  enabled = false,
  sandbox = true,
  mode = 'disabled',
  demoSupplier,
  simulationCatalogForms = false,
  publicBase = 'http://10.0.2.2:3000',
  now = Date.now
}) {
  const db = repo.driver;
  function ready() {
    if (!enabled || !['simulated', 'demo'].includes(mode)) throw new PaymentError(503, 'DIGITAL_DISABLED');
    if (!sandbox) throw new PaymentError(503, 'DIGITAL_SANDBOX_REQUIRED');
  }
  function boundMode(order) {
    if (order.fulfillment_mode === 'demo') {
      if (mode !== 'demo') throw new PaymentError(503, 'DIGITAL_DEMO_PAUSED');
      if (!demoSupplier) throw new PaymentError(503, 'GESTOPAGO_DEMO_PROFILE_INVALID');
      demoSupplier.preflight(order);
    } else if (order.fulfillment_mode !== 'simulated') throw new PaymentError(503, 'DIGITAL_DISABLED');
  }
  function policyFor(p) {
    if (mode === 'simulated' && simulationCatalogForms && !Object.hasOwn(policies, String(p.idProducto))) {
      return simulationCatalogPolicy(p);
    }
    if (mode !== 'demo') return productPolicy(p, policies);
    if (!demoSupplier) throw new PaymentError(503, 'GESTOPAGO_DEMO_PROFILE_INVALID');
    return demoSupplier.policy(p);
  }
  async function product(id) {
    // Both modes read storage only. DEMO still requires a fresh, complete catalog.
    const snapshot = await catalog.getCachedCatalog?.();
    if (!snapshot || !snapshot.complete || !Array.isArray(snapshot.products) || !Number.isFinite(snapshot.fetchedAtMs) || snapshot.fetchedAtMs < 0 || snapshot.fetchedAtMs > now() || mode !== 'simulated' && (snapshot.stale || now() - snapshot.fetchedAtMs >= 86400000)) {
      throw new PaymentError(409, 'DIGITAL_CATALOG_NOT_FRESH');
    }
    const p = snapshot.products.find(p => p.idProducto === id);
    if (!p) throw new PaymentError(404, 'DIGITAL_PRODUCT_NOT_FOUND');
    return mode === 'simulated' ? {
      ...p,
      simulationCatalog: {
        fetchedAt: new Date(snapshot.fetchedAtMs).toISOString(),
        stale: snapshot.stale === true || now() - snapshot.fetchedAtMs >= 86400000
      }
    } : p;
  }
  const paymentRecord = o => ({
    orderId: o.paypal_order_id,
    amount: (o.total_cents / 100).toFixed(2)
  });
  function validateBound(provider, order) {
    validateOrder(provider, paymentRecord(order));
    const unit = provider.purchase_units[0];
    if (unit.custom_id !== `digital:${order.id}` || unit.invoice_id !== order.id) throw new PaymentError(502, 'DIGITAL_PAYPAL_BINDING_INVALID');
  }
  return {
    async options(id) {
      if (!enabled || !['simulated', 'demo'].includes(mode) || !sandbox) return {
        available: false,
        reason: 'DIGITAL_DISABLED',
        mode,
        simulated: mode !== 'demo'
      };
      const p = await product(id);
      try {
        const policy = policyFor(p);
        return {
          available: true,
          mode,
          simulated: mode === 'simulated',
          ...(mode === 'demo' ? {
            fixedTelephone: '5555555551'
          } : {
            simulationCatalog: p.simulationCatalog
          }),
          policy: {
            input: policy.input,
            pricing: policy.pricing,
            simulationOnly: policy.simulationOnly === true,
            referenceNumericOnly: policy.referenceNumericOnly !== false,
            merchantFeeCents: policy.merchantFeeCents,
            referenceMinLength: policy.referenceMinLength,
            referenceMaxLength: policy.referenceMaxLength,
            minBillCents: policy.minBillCents,
            maxBillCents: policy.maxBillCents
          },
          catalogAmount: String(p.precio),
          currency: 'MXN'
        };
      } catch (error) {
        if (error instanceof PaymentError) return {
          available: false,
          mode,
          simulated: mode === 'simulated',
          reason: error.code
        };
        throw error;
      }
    },
    async create(user, body, key) {
      ready();
      if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key) || !Number.isSafeInteger(body?.productId) || !body?.application || Object.keys(body).some(k => !['productId', 'application'].includes(k))) throw new PaymentError(400, 'DIGITAL_INVALID_REQUEST');
      // Huella canónica, incluyendo los datos de aplicación; nunca importe/propietario del cliente.
      const raw = body.application;
      const fingerprint = createHash('sha256').update(JSON.stringify({
        productId: body.productId,
        application: Object.fromEntries(Object.keys(raw).sort().map(k => [k, raw[k]]))
      })).digest('hex');
      const existing = await repo.existing(user.subject, key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new PaymentError(409, 'DIGITAL_REQUEST_CONFLICT');
        return await repo.receipt(await repo.owned(existing.id, user.subject));
      }
      const p = await product(body.productId);
      const policy = policyFor(p);
      if (mode === 'demo') demoSupplier.validateCase(p, raw);
      const quoted = quoteDigital(p, raw, policy);
      return await repo.receipt(await repo.create({
        subject: user.subject,
        userId: user.userId,
        key,
        fingerprint,
        product: {
          ...p,
          digitalPolicy: policy
        },
        ...quoted,
        mode,
        supplierProfile: mode === 'demo' ? demoSupplier.profileId : null
      }));
    },
    async get(user, id) {
      return await repo.receipt(await repo.owned(id, user.subject));
    },
    async events(user, id) {
      await repo.owned(id, user.subject);
      return {
        events: await repo.events(id)
      };
    },
    async reviewGet(id) {
      const order = await repo.get(id);
      if (!order) throw new PaymentError(404, 'DIGITAL_ORDER_NOT_FOUND');
      const receipt = await repo.receipt(order);
      // Administrator needs transaction linkage, not customer phone/reference input.
      delete receipt.application;
      return {
        ...receipt,
        events: await repo.events(id)
      };
    },
    async reviewList(cursor, filter = 'incidents') {
      return await this.list({
        subject: null
      }, cursor, filter, true);
    },
    async list(user, cursor, filter = 'all', review = false) {
      if (!['all', 'incidents', 'completed'].includes(filter)) throw new PaymentError(400, 'DIGITAL_INVALID_FILTER');
      if (user.subject === null && !review) throw new PaymentError(403, 'DIGITAL_REVIEW_FORBIDDEN');
      let before;
      if (cursor !== undefined) {
        try {
          if (typeof cursor !== 'string' || cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw Error();
          before = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
          if (!Number.isSafeInteger(before.at) || before.at < 0 || typeof before.id !== 'string' || !/^[a-f0-9-]{36}$/.test(before.id)) throw Error();
        } catch {
          throw new PaymentError(400, 'DIGITAL_INVALID_CURSOR');
        }
      }
      const rows = await repo.list(user.subject, before, filter),
        page = rows.slice(0, 50),
        last = page.at(-1);
      return {
        orders: await Promise.all(page.map(async o => {
          const receipt = await repo.receipt(o);
          if (review) delete receipt.application;
          return receipt;
        })),
        nextCursor: rows.length > 50 ? Buffer.from(JSON.stringify({
          at: last.created_at,
          id: last.id
        })).toString('base64url') : null
      };
    },
    async createPaypal(user, id) {
      ready();
      return repo.lock(id, user.subject, async (o, guard) => {
        boundMode(o);
        if (o.state === 'CANCELLED') throw new PaymentError(409, 'DIGITAL_CANCELLED');
        if (o.state === 'MANUAL_REVIEW') throw new PaymentError(409, 'DIGITAL_PAYMENT_REVIEW');
        if (o.capture_id) return {
          order: await repo.receipt(o)
        };
        if (!o.paypal_order_id) {
          if (now() >= o.expires_at && !o.create_attempted_at) throw new PaymentError(409, 'DIGITAL_QUOTE_EXPIRED');
          if (o.create_attempted_at && now() - o.create_attempted_at > fiveHours) throw new PaymentError(409, 'DIGITAL_PAYMENT_REVIEW');
          await db.prepare('UPDATE digital_payments SET create_attempted_at=COALESCE(create_attempted_at,?) WHERE order_id=?').run(now(), id);
          const provider = await paypal('/v2/checkout/orders', {
            method: 'POST',
            requestId: o.create_request_id,
            body: {
              intent: 'CAPTURE',
              purchase_units: [{
                custom_id: `digital:${id}`,
                invoice_id: id,
                amount: {
                  currency_code: 'MXN',
                  value: paymentRecord(o).amount
                }
              }],
              payment_source: {
                paypal: {
                  experience_context: {
                    shipping_preference: 'NO_SHIPPING',
                    user_action: 'PAY_NOW',
                    return_url: `${publicBase}/digital-paypal/return`,
                    cancel_url: `${publicBase}/digital-paypal/cancel`
                  }
                }
              }
            }
          });
          const approval = provider.links?.find(l => ['approve', 'payer-action'].includes(l.rel))?.href;
          if (typeof provider.id !== 'string' || !/^[A-Z0-9]+$/.test(provider.id) || !isApprovalUrl(approval, true)) throw new PaymentError(502, 'UNEXPECTED_PAYPAL_RESPONSE');
          await repo.transaction(async () => {
            await guard();
            await db.prepare('UPDATE digital_payments SET paypal_order_id=?,approval_url=? WHERE order_id=?').run(provider.id, approval, id);
            await db.prepare("UPDATE digital_orders SET state='PAYPAL_PENDING',updated_at=? WHERE id=?").run(now(), id);
          });
          o = await repo.get(id);
        }
        return {
          order: await repo.receipt(o),
          approvalUrl: o.approval_url
        };
      });
    },
    async confirm(user, id) {
      ready();
      return repo.lock(id, user.subject, async (o, guard) => {
        if (o.state === 'CANCELLED') throw new PaymentError(409, 'DIGITAL_CANCELLED');
        if (o.state === 'MANUAL_REVIEW') throw new PaymentError(409, 'DIGITAL_PAYMENT_REVIEW');
        if (o.capture_id) return await repo.receipt(o);
        boundMode(o);
        if (!o.paypal_order_id) throw new PaymentError(409, 'DIGITAL_PAYPAL_MISSING');
        let provider = await paypal(`/v2/checkout/orders/${o.paypal_order_id}`);
        await guard();
        validateBound(provider, o);
        if (provider.status !== 'COMPLETED') {
          if (provider.status !== 'APPROVED') throw new PaymentError(409, 'ORDER_NOT_APPROVED');
          if (o.capture_attempted_at && now() - o.capture_attempted_at > fiveHours) throw new PaymentError(409, 'DIGITAL_PAYMENT_REVIEW');
          await db.prepare('UPDATE digital_payments SET capture_attempted_at=COALESCE(capture_attempted_at,?) WHERE order_id=?').run(now(), id);
          try {
            await paypal(`/v2/checkout/orders/${o.paypal_order_id}/capture`, {
              method: 'POST',
              requestId: o.capture_request_id,
              body: {}
            });
          } catch (error) {
            if (error.code !== 'ORDER_ALREADY_CAPTURED') throw error;
          }
          provider = await paypal(`/v2/checkout/orders/${o.paypal_order_id}`);
          validateBound(provider, o);
        }
        const payment = completedPayment(provider, paymentRecord(o));
        try {
          await repo.paid(id, payment, guard);
        } catch (error) {
          if (error.code?.startsWith('ERR_SQLITE') && (await db.prepare('SELECT order_id FROM digital_payments WHERE capture_id=? AND order_id<>?').get(payment.captureId, id))) {
            await repo.transaction(async () => {
              await guard();
              await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), id);
              await db.prepare("UPDATE digital_payments SET status='REVIEW',review_capture_id=?,review_reason='CAPTURE_ALREADY_USED' WHERE order_id=?").run(payment.captureId, id);
            });
            throw new PaymentError(409, 'DIGITAL_CAPTURE_REQUIRES_REVIEW');
          }
          throw error;
        }
        return await repo.receipt(await repo.get(id));
      });
    },
    async cancel(user, id) {
      return repo.lock(id, user.subject, async (o, guard) => {
        if (o.state === 'CANCELLED') return await repo.receipt(o);
        if (o.state === 'MANUAL_REVIEW' || o.capture_id || o.capture_attempted_at || o.create_attempted_at && !o.paypal_order_id) throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
        if (o.paypal_order_id) {
          const provider = await paypal(`/v2/checkout/orders/${o.paypal_order_id}`);
          validateBound(provider, o);
          if (provider.status === 'COMPLETED') throw new PaymentError(409, 'VERIFY_PAYMENT_FIRST');
        }
        await repo.transaction(async () => {
          await guard();
          await db.prepare("UPDATE digital_orders SET state='CANCELLED',updated_at=? WHERE id=?").run(now(), id);
        });
        return await repo.receipt(await repo.get(id));
      });
    }
  };
}
