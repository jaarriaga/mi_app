import { randomUUID } from 'node:crypto';
import { asyncDatabase } from '../db/async_database.js';
import { PaymentError } from '../../paypal.js';
import { maxConfirmationAttempts } from '../services/gestopago_confirmation_policy.js';
import { deliveryStatus, publicProviderId, publicProviderMessage, incidentSql } from '../services/digital_incidents.js';
import { digitalReceiptPresentation } from '../services/digital_receipt.js';
export function createDigitalRepository(db, now = Date.now) {
  const raw = db;
  db = asyncDatabase(db);
  const get = async id => await db.prepare(`SELECT o.*, p.paypal_order_id, p.capture_id, p.approval_url,
    p.create_request_id,p.capture_request_id,p.create_attempted_at,p.capture_attempted_at,p.status AS payment_status
    FROM digital_orders o JOIN digital_payments p ON p.order_id=o.id WHERE o.id=?`).get(id);
  async function owned(id, subject) {
    const order = await get(id);
    if (!order || order.subject !== subject) throw new PaymentError(404, 'DIGITAL_ORDER_NOT_FOUND');
    return order;
  }
  return {
    db: raw,
    driver: db,
    now,
    get,
    owned,
    transaction: fn => db.transaction(fn),
    async existing(subject, key) {
      return await db.prepare('SELECT id,fingerprint FROM digital_orders WHERE subject=? AND request_key=?').get(subject, key);
    },
    async create({
      subject,
      userId,
      key,
      fingerprint,
      product,
      data,
      base,
      fee,
      mode = 'simulated',
      supplierProfile = null
    }) {
      return await db.transaction(async () => {
        const old = await this.existing(subject, key);
        if (old) {
          if (old.fingerprint !== fingerprint) throw new PaymentError(409, 'DIGITAL_REQUEST_CONFLICT');
          return await get(old.id);
        }
        const id = randomUUID(),
          at = now();
        await db.prepare(`INSERT INTO digital_orders(id,subject,local_user_id,request_key,fingerprint,product_id,service_id,
          product_json,application_json,base_cents,fee_cents,total_cents,currency,environment,fulfillment_mode,state,created_at,updated_at,expires_at,supplier_profile)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'MXN','sandbox',?,'QUOTED',?,?,?,?)`).run(id, subject, userId, key, fingerprint, product.idProducto, product.idServicio, JSON.stringify(product), JSON.stringify(data), base, fee, base + fee, mode, at, at, at + 10 * 60000, supplierProfile);
        await db.prepare('INSERT INTO digital_payments(order_id,create_request_id,capture_request_id) VALUES(?,?,?)').run(id, randomUUID(), randomUUID());
        return await get(id);
      });
    },
    async list(subject, before = {
      at: Number.MAX_SAFE_INTEGER,
      id: ''
    }, filter = 'all') {
      const scope = subject === null ? '1=1' : 'o.subject=?';
      const condition = filter === 'incidents' ? incidentSql : filter === 'completed' ? "o.state='SUCCEEDED'" : '1=1';
      return await Promise.all((await db.prepare(`SELECT o.id FROM digital_orders o JOIN digital_payments p ON p.order_id=o.id
        WHERE ${scope} AND ${condition} AND (o.created_at<? OR (o.created_at=? AND o.id<?))
        ORDER BY o.created_at DESC,o.id DESC LIMIT 51`).all(...(subject === null ? [] : [subject]), before.at, before.at, before.id)).map(async row => await get(row.id)));
    },
    async events(id) {
      // Allowlist columns: never load evidence or the original form for an API response.
      return (await db.prepare(`SELECT id,operation,created_at,http_status,error_code,code,message FROM gestopago_events
        WHERE order_id=? ORDER BY id DESC LIMIT 100`).all(id)).map(e => ({
        id: e.id,
        operation: e.operation,
        createdAt: new Date(e.created_at).toISOString(),
        httpStatus: e.http_status,
        error: e.error_code,
        code: e.code,
        message: publicProviderMessage(e.message)
      }));
    },
    async lock(id, subject, fn) {
      await owned(id, subject);
      const token = randomUUID();
      const result = await db.prepare('UPDATE digital_orders SET lock_token=?,lock_until=? WHERE id=? AND (lock_token IS NULL OR lock_until<=?)').run(token, now() + 180000, id, now());
      if (!result.changes) throw new PaymentError(409, 'DIGITAL_ORDER_BUSY');
      const guard = async () => {
        const lease = await db.prepare('SELECT lock_token,lock_until FROM digital_orders WHERE id=?').get(id);
        if (lease.lock_token !== token || lease.lock_until <= now()) throw new PaymentError(409, 'DIGITAL_ORDER_BUSY');
      };
      try {
        return await fn(await get(id), guard);
      } finally {
        await db.prepare('UPDATE digital_orders SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?').run(id, token);
      }
    },
    async paid(id, payment, guard = () => {}) {
      await db.transaction(async () => {
        await guard();
        // Restricción UNIQUE sobre capture_id: nunca puede acreditarse en otra orden digital.
        await db.prepare(`UPDATE digital_payments SET capture_id=?,captured_at=?,status='COMPLETED' WHERE order_id=?`).run(payment.captureId, now(), id);
        const order = await get(id);
        if (order.fulfillment_mode === 'simulated') {
          const product = JSON.parse(order.product_json);
          product.receiptPresentation = digitalReceiptPresentation(order, product);
          await db.prepare('UPDATE digital_orders SET product_json=? WHERE id=?').run(JSON.stringify(product), id);
        }
        await db.prepare("UPDATE digital_orders SET state='PAID',updated_at=? WHERE id=?").run(now(), id);
        await db.prepare("INSERT OR IGNORE INTO digital_jobs(order_id,kind,state,due_at) VALUES(?,'FULFILL','READY',?)").run(id, now());
      });
    },
    async receipt(order) {
      const attempt = await db.prepare('SELECT upc,code,message,transaction_id,authorization FROM gestopago_attempts WHERE order_id=?').get(order.id);
      const diagnostic = await db.prepare('SELECT http_status,error_code FROM gestopago_events WHERE order_id=? ORDER BY id DESC LIMIT 1').get(order.id);
      const confirmation = await db.prepare("SELECT state,due_at,tries FROM digital_jobs WHERE order_id=? AND kind='CONFIRM'").get(order.id);
      const product = JSON.parse(order.product_json);
      const receipt = digitalReceiptPresentation(order, product);
      return {
        id: order.id,
        productId: order.product_id,
        serviceId: order.service_id,
        product: product.producto,
        service: product.servicio,
        application: JSON.parse(order.application_json),
        amount: (order.total_cents / 100).toFixed(2),
        baseAmount: (order.base_cents / 100).toFixed(2),
        feeAmount: (order.fee_cents / 100).toFixed(2),
        currency: order.currency,
        state: order.state,
        environment: order.environment,
        mode: order.fulfillment_mode,
        simulated: order.fulfillment_mode === 'simulated',
        paymentStatus: order.payment_status,
        providerStatus: deliveryStatus(order),
        incident: order.payment_status === 'COMPLETED' && !!order.capture_id && order.state !== 'SUCCEEDED',
        updatedAt: new Date(order.updated_at).toISOString(),
        ...(order.fulfillment_mode === 'simulated' && product.simulationCatalog ? {
          simulationCatalog: product.simulationCatalog
        } : {}),
        paypalOrderId: order.paypal_order_id,
        captureId: order.capture_id,
        ...(receipt ? { receipt } : {}),
        createdAt: new Date(order.created_at).toISOString(),
        expiresAt: new Date(order.expires_at).toISOString(),
        ...(attempt ? {
          upc: attempt.upc,
          code: attempt.code,
          message: publicProviderMessage(attempt.message),
          transactionId: publicProviderId(attempt.transaction_id),
          authorization: publicProviderId(attempt.authorization)
        } : {}),
        ...(diagnostic ? {
          providerHttpStatus: diagnostic.http_status,
          providerError: diagnostic.error_code
        } : {}),
        ...(confirmation ? {
          confirmationAttempts: confirmation.tries,
          maxConfirmationAttempts,
          nextConfirmationAt: order.state === 'UNKNOWN' && confirmation.state === 'READY' ? new Date(confirmation.due_at).toISOString() : null
        } : {}),
        compensation: order.state === 'REFUND_REVIEW' ? 'REQUIRES_MANUAL_REFUND_REVIEW' : null
      };
    }
  };
}
