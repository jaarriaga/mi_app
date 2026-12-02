import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { createGestopagoClient, isExpiredGestopagoResponse } from './gestopago_client.js';
import { encryptGestopago, prepareGestopagoForm } from './gestopago_crypto.js';
import { PaymentError } from '../../paypal.js';
import { cents } from './digital_policy.js';
import { createGestopagoTokenStore } from './gestopago_token_store.js';

const base = 'https://gestopago.portalventas.net/sistema';
const fail = () => { throw new PaymentError(503, 'GESTOPAGO_DEMO_PROFILE_INVALID'); };
const policy = Object.freeze({ confirmed: true, idServicio: 133, tipoFront: 1, idCatTipoServicio: 2,
  input: 'phone', pricing: 'catalog-price', merchantFeeCents: 0 });

// This profile never inherits credentials from the general/production client.
export function createGestopagoDemoSupplier({ env = process.env, fetchImpl = fetch, now = Date.now,
  tokenStore = env === process.env ? createGestopagoTokenStore({ prefix: 'GESTOPAGO_DEMO' }) : null } = {}) {
  const config = Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith('GESTOPAGO_DEMO_') &&
    !/^GESTOPAGO_DEMO_TOKEN(?:_|$)/.test(key)));
  const paypalBase = env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
  const required = suffix => {
    const value = config[`GESTOPAGO_DEMO_${suffix}`];
    if (typeof value !== 'string' || !value.trim() || /^(TU_|REEMPLAZA|CONFIGURA)/i.test(value)) fail();
    return value;
  };
  function validateProfile() {
    if (config.GESTOPAGO_DEMO_CONFIRMED !== 'true' || config.GESTOPAGO_DEMO_BASE_URL !== base ||
        config.GESTOPAGO_DEMO_UNIDAD !== '083' || paypalBase !== 'https://api-m.sandbox.paypal.com') fail();
    for (const suffix of ['DISTRIBUIDOR_ID', 'CODIGO_DISPOSITIVO', 'PASSWORD']) required(suffix);
    for (const [suffix, length] of [['AES_KEY_BASE64', 32], ['AES_IV_BASE64', 16], ['AUDIT_KEY_BASE64', 32]]) {
      const value = required(suffix), bytes = Buffer.from(value, 'base64');
      if (bytes.length !== length || bytes.toString('base64') !== value) fail();
    }
    try { new Intl.DateTimeFormat('en', { timeZone: required('TIMEZONE') }).format(new Date()); } catch { fail(); }
  }
  const profileId = createHash('sha256').update(JSON.stringify(Object.keys(config).sort().map(k => [k, config[k]]))).digest('hex');
  const client = createGestopagoClient({ env: {
    GESTOPAGO_BASE_URL: base,
    GESTOPAGO_DISTRIBUIDOR_ID: config.GESTOPAGO_DEMO_DISTRIBUIDOR_ID,
    GESTOPAGO_CODIGO_DISPOSITIVO: config.GESTOPAGO_DEMO_CODIGO_DISPOSITIVO,
    GESTOPAGO_PASSWORD: config.GESTOPAGO_DEMO_PASSWORD,
    GESTOPAGO_API_KEY: config.GESTOPAGO_DEMO_API_KEY,
  }, fetchImpl, now, tokenStore });
  function validateCase(product, application) {
    validateProfile();
    if (product.idProducto !== 582 || product.idServicio !== 133 || product.tipoFront !== 1 ||
        product.idCatTipoServicio !== 2 || product.hasDigitoVerificador === true || cents(String(product.precio)) !== 1000 ||
        (application && (application.telefono !== '5555555551' || Object.keys(application).some(k => k !== 'telefono')))) {
      throw new PaymentError(409, 'GESTOPAGO_DEMO_CASE_ONLY');
    }
  }
  function preflight(order) {
    validateCase(JSON.parse(order.product_json), JSON.parse(order.application_json));
    if (order.fulfillment_mode !== 'demo' || order.supplier_profile !== profileId || order.environment !== 'sandbox' ||
        order.product_id !== 582 || order.service_id !== 133 || order.currency !== 'MXN' ||
        order.base_cents !== 1000 || order.fee_cents !== 0 || order.total_cents !== 1000) {
      throw new PaymentError(409, 'GESTOPAGO_DEMO_PROFILE_MISMATCH');
    }
  }
  function seal(value) {
    validateProfile();
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(required('AUDIT_KEY_BASE64'), 'base64'), iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
  }
  function unseal(value) {
    validateProfile();
    const box = JSON.parse(value);
    if (box.v !== 1) fail();
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(required('AUDIT_KEY_BASE64'), 'base64'), Buffer.from(box.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8'));
  }
  function prepare(order, upc, at) {
    preflight(order);
    if (!/^[A-Za-z0-9]{3,15}$/.test(upc)) fail();
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: required('TIMEZONE'), year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
    const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
    const horaLocal = ['year', 'month', 'day', 'hour', 'minute', 'second'].map(k => values[k]).join('');
    return prepareGestopagoForm({ product: JSON.parse(order.product_json), application: JSON.parse(order.application_json),
      upc, random: `${new Date(at).getMilliseconds()}_rand`, horaLocal, unidad: '083',
      crypto: { keyBase64: required('AES_KEY_BASE64'), ivBase64: required('AES_IV_BASE64') } });
  }
  async function transact(operation, original, { beforeDispatch = () => {} } = {}) {
    let dispatched = false;
    const controller = new AbortController();
    let timer;
    try {
      validateProfile();
      // Recheck decrypted data as well as order binding; no arbitrary encrypted input.
      const p = original.payload;
      if (p.idProducto !== 582 || p.idServicio !== 133 || p.telefono !== '5555555551' || p.unidad !== '083' ||
          !/^[A-Za-z0-9]{3,15}$/.test(p.upc) || !/^\d{14}$/.test(p.horaLocal) ||
          Object.keys(p).some(k => !['idProducto','idServicio','telefono','unidad','upc','horaLocal'].includes(k))) fail();
      if (!/^(0|[1-9]\d{0,2})_rand$/.test(original.form?.random) ||
          Object.keys(original.form).some(k => !['random', 'signed'].includes(k)) ||
          original.form.signed !== encryptGestopago(p, {
            keyBase64: required('AES_KEY_BASE64'), ivBase64: required('AES_IV_BASE64'),
          })) fail();
      const request = await client.prepareTransactionRequest(operation, original.form);
      await beforeDispatch();
      // Authentication has its own deadline. Give the actual POST its full timeout.
      timer = setTimeout(() => controller.abort(), 15000);
      dispatched = true;
      const response = await fetchImpl(request.url, { method: request.method, headers: request.headers, body: request.body,
        redirect: 'error', signal: controller.signal });
      let size = 0; const chunks = [];
      for await (const chunk of response.body || []) {
        size += chunk.byteLength;
        if (size > 128 * 1024) { controller.abort(); throw Error(); }
        chunks.push(Buffer.from(chunk));
      }
      const xml = Buffer.concat(chunks).toString('utf8');
      let errorCode = null;
      const tokenExpired = [401, 403].includes(response.status) && isExpiredGestopagoResponse(xml);
      if ([401, 403].includes(response.status)) {
        errorCode = tokenExpired ? 'GESTOPAGO_TOKEN_EXPIRED' : 'GESTOPAGO_AUTHORIZATION_REJECTED';
        if (tokenExpired) {
          try { await client.invalidateAuthentication(request.headers.Authorization.slice(7)); }
          catch { errorCode = 'GESTOPAGO_TOKEN_STORAGE_FAILED'; }
        }
      }
      // Return HTTP diagnostics even when authentication was rejected. Never retry the POST.
      return { xml, httpStatus: response.status, ...(errorCode ? { errorCode, tokenExpired } : {}) };
    } catch {
      const error = new PaymentError(502, dispatched ? 'GESTOPAGO_DEMO_RESULT_UNCERTAIN' : 'GESTOPAGO_DEMO_NOT_DISPATCHED');
      error.notDispatched = !dispatched;
      throw error;
    } finally { clearTimeout(timer); }
  }
  return { profileId, validateProfile, validateCase, preflight, prepare, seal, unseal,
    policy(product) { validateCase(product); return policy; },
    sendTx: (original, context) => transact('sendTx', original, context),
    confirmTx: (original, context) => transact('confirmTx', original, context) };
}
