import { randomUUID, randomBytes } from 'node:crypto';
import { parseTransactionXml } from '../services/gestopago_transaction_xml.js';
import { cents } from '../services/digital_policy.js';
import { nextConfirmationAt, maxConfirmationAttempts } from '../services/gestopago_confirmation_policy.js';
import { publicProviderId, publicProviderMessage } from '../services/digital_incidents.js';

// Exclusivamente simulación local. No importa ni llama al cliente HTTP de GestoPago.
export function simulatedSupplier() {
  return {
    async sendTx(original) {
      return `<RESPONSE><ID_TX>SIM${original.upc.replaceAll('-', '')}</ID_TX><NUM_AUTORIZACION>SIMULADO</NUM_AUTORIZACION><MENSAJE><CODIGO>01</CODIGO></MENSAJE></RESPONSE>`;
    },
    async confirmTx() {
      return '<RESPONSE><MENSAJE><CODIGO>70</CODIGO></MENSAJE></RESPONSE>';
    }
  };
}

// Application preview: no provider request, XML, business code or fabricated IDs.
export function pendingReviewSupplier() {
  const pending = async () => ({
    localReview: true
  });
  return {
    sendTx: pending,
    confirmTx: pending
  };
}
export function createDigitalWorker({
  repository: repo,
  supplier = simulatedSupplier(),
  demoSupplier,
  demoEnabled = false,
  now = Date.now,
  logger = event => console.error(JSON.stringify(event))
}) {
  const db = repo.driver;
  let timer,
    pending = null,
    failing = false;
  async function scheduleConfirm(id, sentAt) {
    const job = await db.prepare("SELECT tries FROM digital_jobs WHERE order_id=? AND kind='CONFIRM'").get(id);
    const at = nextConfirmationAt({
      sentAt,
      now: now(),
      tries: job?.tries || 0
    });
    if (at === null) {
      await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), id);
      await db.prepare("UPDATE gestopago_attempts SET state='MANUAL_REVIEW',updated_at=? WHERE order_id=?").run(now(), id);
      await db.prepare("UPDATE digital_jobs SET state='DONE',lease_token=NULL,lease_until=NULL WHERE order_id=? AND kind='CONFIRM'").run(id);
      return false;
    }
    await db.prepare(`INSERT INTO digital_jobs(order_id,kind,state,due_at) VALUES(?,'CONFIRM','READY',?)
      ON CONFLICT(order_id,kind) DO UPDATE SET state='READY',due_at=excluded.due_at,lease_token=NULL,lease_until=NULL`).run(id, at);
    return true;
  }
  async function claim() {
    return await repo.transaction(async () => {
      // Un proceso pudo morir después del envío. Jamás recuperar la tarea mediante otro sendTx.
      const lost = await db.prepare("SELECT * FROM digital_jobs WHERE state='RUNNING' AND lease_until<=?").all(now());
      for (const j of lost) {
        const a = await db.prepare('SELECT * FROM gestopago_attempts WHERE order_id=?').get(j.order_id);
        await db.prepare("UPDATE digital_jobs SET state='DONE' WHERE id=?").run(j.id);
        if (['SUCCEEDED', 'REFUND_REVIEW', 'MANUAL_REVIEW', 'CANCELLED'].includes((await repo.get(j.order_id))?.state)) continue;
        if (a && now() < a.sent_at + 86400000) {
          await db.prepare("UPDATE digital_orders SET state='UNKNOWN',updated_at=? WHERE id=?").run(now(), j.order_id);
          await scheduleConfirm(j.order_id, a.sent_at);
        } else await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), j.order_id);
      }
      const j = await db.prepare(`SELECT * FROM digital_jobs WHERE state='READY' AND due_at<=?
        AND (?=1 OR order_id IN (SELECT id FROM digital_orders WHERE fulfillment_mode='simulated'))
        ORDER BY due_at,id LIMIT 1`).get(now(), demoEnabled ? 1 : 0);
      if (!j) return null;
      const order = await repo.get(j.order_id);
      if (!order?.capture_id || order.payment_status !== 'COMPLETED' || order.environment !== 'sandbox' || !['simulated', 'demo'].includes(order.fulfillment_mode)) {
        await db.prepare("UPDATE digital_jobs SET state='DONE' WHERE id=?").run(j.id);
        return null;
      }
      // Historical queues obey the same cap after restart. Do not recover terminal orders.
      const terminal = ['SUCCEEDED', 'REFUND_REVIEW', 'MANUAL_REVIEW', 'CANCELLED'].includes(order.state);
      if (terminal || j.kind === 'CONFIRM' && j.tries >= maxConfirmationAttempts) {
        await db.prepare("UPDATE digital_jobs SET state='DONE',lease_token=NULL,lease_until=NULL WHERE id=?").run(j.id);
        if (!terminal) {
          await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), order.id);
          await db.prepare("UPDATE gestopago_attempts SET state='MANUAL_REVIEW',updated_at=? WHERE order_id=?").run(now(), order.id);
        }
        return null;
      }
      const remote = order.fulfillment_mode === 'demo';
      if (remote) {
        try {
          if (!demoSupplier) throw Error();
          demoSupplier.preflight(order);
        } catch (error) {
          await db.prepare("UPDATE digital_jobs SET state='DONE' WHERE id=?").run(j.id);
          await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), order.id);
          await db.prepare('INSERT INTO gestopago_events(order_id,operation,created_at,error_code) VALUES(?,?,?,?)').run(order.id, j.kind === 'FULFILL' ? 'sendTx' : 'confirmTx', now(), error.code === 'GESTOPAGO_DEMO_PROFILE_MISMATCH' ? error.code : 'GESTOPAGO_DEMO_PROFILE_INVALID');
          return null;
        }
      }
      const token = randomUUID();
      await db.prepare("UPDATE digital_jobs SET state='RUNNING',lease_until=?,lease_token=?,tries=tries+1 WHERE id=?").run(now() + 120000, token, j.id);
      let attempt = await db.prepare('SELECT * FROM gestopago_attempts WHERE order_id=?').get(j.order_id);
      if (attempt && (attempt.mode !== order.fulfillment_mode || remote && attempt.supplier_profile !== order.supplier_profile)) {
        await db.prepare("UPDATE digital_jobs SET state='DONE' WHERE id=?").run(j.id);
        await db.prepare("UPDATE digital_orders SET state='MANUAL_REVIEW',updated_at=? WHERE id=?").run(now(), order.id);
        return null;
      }
      if (j.kind === 'FULFILL') {
        if (attempt) {
          await db.prepare("UPDATE digital_jobs SET state='DONE' WHERE id=?").run(j.id);
          await scheduleConfirm(j.order_id, attempt.sent_at);
          return null;
        }
        let upc;
        do {
          upc = remote ? `D${randomBytes(7).toString('hex')}` : `SIM-${randomUUID()}`;
        } while (await db.prepare('SELECT 1 FROM gestopago_attempts WHERE upc=?').get(upc));
        const original = remote ? demoSupplier.prepare(order, upc, now()) : {
          simulation: true,
          upc,
          productId: order.product_id,
          serviceId: order.service_id,
          application: JSON.parse(order.application_json)
        };
        await db.prepare(`INSERT INTO gestopago_attempts(id,order_id,upc,mode,original_form_json,payload_json,state,sent_at,updated_at,supplier_profile)
          VALUES(?,?,?,?,?,?,'SENDING',?,?,?)`).run(randomUUID(), order.id, upc, order.fulfillment_mode, remote ? demoSupplier.seal(original) : JSON.stringify(original), remote ? demoSupplier.seal(original.payload) : order.application_json, now(), now(), order.supplier_profile);
        attempt = await db.prepare('SELECT * FROM gestopago_attempts WHERE order_id=?').get(order.id);
        await db.prepare("UPDATE digital_orders SET state='PROCESSING',updated_at=? WHERE id=?").run(now(), order.id);
      }
      return {
        ...j,
        token,
        order,
        attempt
      };
    });
  }
  async function execute() {
    const j = await claim();
    if (!j) return false;
    let result = null,
      response = null,
      errorCode = null,
      notDispatched = false,
      httpOk = true,
      localReview = false;
    const remote = j.order.fulfillment_mode === 'demo';
    const adapter = remote ? demoSupplier : supplier;
    const expired = !j.attempt || now() >= j.attempt.sent_at + 86400000;
    try {
      if (!expired) {
        if (j.kind === 'CONFIRM' && now() < j.attempt.sent_at + 62000) throw Error('Too early');
        const original = remote ? adapter.unseal(j.attempt.original_form_json) : JSON.parse(j.attempt.original_form_json);
        if (remote && original.payload?.upc !== j.attempt.upc) {
          const error = Error('GESTOPAGO_STORED_FORM_MISMATCH');
          error.notDispatched = true;
          throw error;
        }
        response = await adapter[j.kind === 'FULFILL' ? 'sendTx' : 'confirmTx'](original, {
          async beforeDispatch() {
            const lease = await db.prepare('SELECT lease_token,state,lease_until FROM digital_jobs WHERE id=?').get(j.id);
            if (lease.lease_token !== j.token || lease.state !== 'RUNNING' || lease.lease_until <= now()) throw Error();
            if (j.kind === 'FULFILL') {
              j.attempt.sent_at = now();
              await db.prepare('UPDATE gestopago_attempts SET sent_at=?,updated_at=? WHERE order_id=?').run(now(), now(), j.order.id);
            } else if (now() < j.attempt.sent_at + 62000 || now() >= j.attempt.sent_at + 86400000) throw Error();
          }
        });
        localReview = !remote && response?.localReview === true;
        if (localReview) {
          errorCode = 'DIGITAL_DELIVERY_REVIEW_PENDING';
        } else {
          const xml = typeof response === 'string' ? response : response.xml;
          httpOk = typeof response === 'string' || response.httpStatus >= 200 && response.httpStatus < 300;
          if (!httpOk) errorCode = ['GESTOPAGO_TOKEN_EXPIRED', 'GESTOPAGO_AUTHORIZATION_REJECTED', 'GESTOPAGO_TOKEN_STORAGE_FAILED'].includes(response.errorCode) ? response.errorCode : 'GESTOPAGO_HTTP_ERROR';
          // Extract diagnostic XML even on HTTP failures; it must never authorize the sale.
          try {
            result = parseTransactionXml(xml);
          } catch {
            if (httpOk) errorCode = 'GESTOPAGO_INVALID_TRANSACTION_XML';
          }
        }
      }
    } catch (error) {
      notDispatched = error.notDispatched === true;
      errorCode = notDispatched ? 'GESTOPAGO_DEMO_NOT_DISPATCHED' : 'GESTOPAGO_RESULT_UNCERTAIN';
    }
    await repo.transaction(async () => {
      const current = await db.prepare('SELECT lease_token,state,lease_until FROM digital_jobs WHERE id=?').get(j.id);
      if (current.lease_token !== j.token || current.state !== 'RUNNING' || current.lease_until <= now()) return;
      let state = expired || notDispatched || localReview ? 'MANUAL_REVIEW' : 'UNKNOWN';
      if (response?.httpStatus >= 400 && response.httpStatus < 500) state = 'MANUAL_REVIEW';
      if (result && httpOk && state !== 'MANUAL_REVIEW') {
        const positive = v => publicProviderId(v) !== null;
        // DEMO requires exact 01. Keep historical local simulation semantics only.
        const applied = result.code === '01' || !remote && j.kind === 'CONFIRM' && result.code === '06';
        let amountMatches = !remote || result.amount !== null;
        try {
          if (result.amount !== null) amountMatches = cents(result.amount) === j.order.base_cents;
        } catch {
          amountMatches = false;
        }
        if (applied && positive(result.transactionId) && positive(result.authorization) && amountMatches) state = 'SUCCEEDED';else if (applied) errorCode = 'GESTOPAGO_INCOMPLETE_CONFIRMATION';else if (result.code === '02' || j.kind === 'CONFIRM' && result.code === '70') state = 'REFUND_REVIEW';else if (remote && j.kind === 'CONFIRM' && result.code === '06') {
          state = 'MANUAL_REVIEW';
          errorCode = 'GESTOPAGO_CONFIRMATION_REQUIRES_REVIEW';
        }
        // Unknown business codes (including 55/101) are preserved, not interpreted or polled.
        else if (!['01', '06', '82'].includes(result.code)) {
          state = 'MANUAL_REVIEW';
          errorCode = 'GESTOPAGO_UNCLASSIFIED_RESPONSE';
        }
      }
      let transactionId = httpOk ? publicProviderId(result?.transactionId) : null;
      if (remote && transactionId && !['0', '-1'].includes(transactionId) && (await db.prepare("SELECT 1 FROM gestopago_attempts WHERE mode='demo' AND transaction_id=? AND order_id<>?").get(transactionId, j.order.id))) {
        state = 'MANUAL_REVIEW';
        errorCode = 'GESTOPAGO_TRANSACTION_ALREADY_USED';
        transactionId = null;
      }
      const evidence = response === null ? null : remote ? adapter.seal({
        response,
        result
      }) : JSON.stringify({
        response,
        result
      });
      await db.prepare(`INSERT INTO gestopago_events(order_id,operation,created_at,http_status,error_code,code,message,evidence)
        VALUES(?,?,?,?,?,?,?,?)`).run(j.order.id, j.kind === 'FULFILL' ? 'sendTx' : 'confirmTx', now(), response?.httpStatus ?? null, errorCode, result?.code ?? null, publicProviderMessage(result?.message), evidence);
      await db.prepare("UPDATE digital_jobs SET state='DONE',lease_until=NULL WHERE id=?").run(j.id);
      await db.prepare('UPDATE digital_orders SET state=?,updated_at=? WHERE id=?').run(state, now(), j.order.id);
      await db.prepare(`UPDATE gestopago_attempts SET state=?,code=COALESCE(?,code),message=COALESCE(?,message),
        transaction_id=COALESCE(?,transaction_id),authorization=COALESCE(?,authorization),response_json=COALESCE(?,response_json),updated_at=? WHERE order_id=?`).run(state, result?.code ?? null, publicProviderMessage(result?.message), transactionId, httpOk ? publicProviderId(result?.authorization) : null, result ? remote ? adapter.seal(result) : JSON.stringify(result) : null, now(), j.order.id);
      if (state === 'UNKNOWN') {
        if (!(await scheduleConfirm(j.order.id, j.attempt.sent_at))) {
          await db.prepare("UPDATE gestopago_attempts SET state='MANUAL_REVIEW' WHERE order_id=?").run(j.order.id);
        }
      }
    });
    return true;
  }
  const worker = {
    tick() {
      if (!pending) pending = execute().finally(() => {
        pending = null;
      });
      return pending;
    },
    start() {
      if (!timer) {
        timer = setInterval(() => {
          worker.tick().then(() => {
            failing = false;
          }).catch(() => {
            if (!failing) logger({
              module: 'digital',
              event: 'worker_failed',
              code: 'DIGITAL_WORKER_FAILED'
            });
            failing = true;
          });
        }, 1000);
        timer.unref();
      }
    },
    async stop() {
      clearInterval(timer);
      timer = null;
      if (pending) await pending;
    }
  };
  return worker;
}
