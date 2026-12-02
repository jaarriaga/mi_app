import { GestopagoError } from './gestopago_error.js';
import { maxXmlBytes } from './gestopago_xml.js';
import { maxLogoBytes, validLogo } from './gestopago_png.js';
import { parseBalanceXml } from './gestopago_transaction_xml.js';
import { createHash } from 'node:crypto';
import { createGestopagoTokenStore, tokenLifetime, validGestopagoToken } from './gestopago_token_store.js';

// Only this documented JSON proves expiry. An arbitrary 401/403 must not renew tokens.
export function isExpiredGestopagoResponse(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 65536) return false;
  try {
    const body = JSON.parse(text);
    return body !== null && !Array.isArray(body) && body.success === false && body.token === 'EXPIRED';
  } catch { return false; }
}

export function createGestopagoClient({ env = process.env, fetchImpl = fetch, now = Date.now,
  tokenStore = env === process.env ? createGestopagoTokenStore() : null } = {}) {
  const base = env.GESTOPAGO_BASE_URL || 'https://gestopago.portalventas.net/sistema';
  const profile = createHash('sha256').update(JSON.stringify([base.replace(/\/$/, ''), env.GESTOPAGO_DISTRIBUIDOR_ID,
    env.GESTOPAGO_CODIGO_DISPOSITIVO, env.GESTOPAGO_PASSWORD, env.GESTOPAGO_API_KEY || ''])).digest('hex');
  let token = null;
  let tokenUntil = 0;
  let authPending = null;
  let retryAuthAt = 0;
  function configuration() {
    const url = new URL(base);
    if (url.origin !== 'https://gestopago.portalventas.net' || url.pathname.replace(/\/$/, '') !== '/sistema' ||
        url.search || url.hash || url.username || url.password) {
      throw new GestopagoError(503, 'GESTOPAGO_INVALID_URL');
    }
    for (const key of ['GESTOPAGO_DISTRIBUIDOR_ID', 'GESTOPAGO_CODIGO_DISPOSITIVO', 'GESTOPAGO_PASSWORD']) {
      if (!env[key] || /^(TU_|REEMPLAZA|CONFIGURA)/i.test(env[key])) {
        throw new GestopagoError(503, 'GESTOPAGO_NOT_CONFIGURED');
      }
    }
    return base.replace(/\/$/, '');
  }
  async function request(path, options = {}, limit = maxXmlBytes) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetchImpl(`${configuration()}${path}`, {
        ...options, signal: controller.signal, redirect: 'error',
        headers: { ...(env.GESTOPAGO_API_KEY ? { 'X-API-Key': env.GESTOPAGO_API_KEY } : {}), ...options.headers },
      });
      if (Number(response.headers.get('content-length')) > limit) throw new GestopagoError(502, 'GESTOPAGO_RESPONSE_TOO_LARGE');
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body || []) {
        bytes += chunk.byteLength;
        if (bytes > limit) { controller.abort(); throw new GestopagoError(502, 'GESTOPAGO_RESPONSE_TOO_LARGE'); }
        chunks.push(Buffer.from(chunk));
      }
      const downloaded = Buffer.concat(chunks);
      return { status: response.status, ok: response.ok, bytes: downloaded, text: downloaded.toString('utf8') };
    } catch (error) {
      if (error instanceof GestopagoError) throw error;
      throw new GestopagoError(502, 'GESTOPAGO_CONNECTION_FAILED');
    } finally { clearTimeout(timer); }
  }
  async function authenticate() {
    configuration();
    if (token && now() < tokenUntil) return token;
    if (authPending) return authPending;
    if (now() < retryAuthAt) throw new GestopagoError(503, 'GESTOPAGO_AUTH_RETRY_LATER');
    const obtain = async () => {
      const saved = await tokenStore?.load();
      if (saved && !saved.rejected && saved.profile === profile && validGestopagoToken(saved.token) &&
          Number.isSafeInteger(saved.obtainedAt) && saved.obtainedAt >= 0 && saved.obtainedAt <= now() &&
          saved.expiresAt === saved.obtainedAt + tokenLifetime && now() < saved.expiresAt) {
        token = saved.token; tokenUntil = saved.expiresAt; return token;
      }
      const obtainedAt = now();
      const body = new URLSearchParams({
        idDistribuidor: env.GESTOPAGO_DISTRIBUIDOR_ID || '',
        codigoDispositivo: env.GESTOPAGO_CODIGO_DISPOSITIVO || '',
        password: env.GESTOPAGO_PASSWORD || '',
      });
      const response = await request('/app/jwt-gp/authenticate/', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body,
      }, 65536);
      let result;
      try { result = JSON.parse(response.text); } catch { throw new GestopagoError(502, 'GESTOPAGO_INVALID_AUTH_RESPONSE'); }
      if (!response.ok || result.success !== true || !validGestopagoToken(result.token)) {
        throw new GestopagoError(502, 'GESTOPAGO_AUTH_FAILED');
      }
      // Token opaco: no decodificar ni suponer formato JWT estándar.
      await tokenStore?.save({ token: result.token, obtainedAt, expiresAt: obtainedAt + tokenLifetime, profile });
      token = result.token;
      tokenUntil = obtainedAt + tokenLifetime;
      return token;
    };
    authPending = tokenStore ? tokenStore.runExclusive(obtain) : obtain();
    try { return await authPending; }
    catch (error) { retryAuthAt = now() + 60000; throw error; }
    finally { authPending = null; }
  }
  async function invalidateAuthentication(expected = token) {
    if (token === expected) { token = null; tokenUntil = 0; }
    if (tokenStore && expected) await tokenStore.runExclusive(() => tokenStore.reject(expected, profile));
  }
  async function authorizedRequest(path, accept, limit, beforeRequest = () => {}) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await authenticate();
        await beforeRequest();
        const response = await request(path, {
          headers: { Authorization: `Bearer ${current}`, Accept: accept },
        }, limit);
        if (response.status === 403) {
          let expired;
          try { expired = JSON.parse(response.text); } catch { expired = null; }
          if (attempt === 0 && expired?.success === false && expired?.token === 'EXPIRED') {
            await invalidateAuthentication(current);
            continue;
          }
          throw new GestopagoError(502, 'GESTOPAGO_FORBIDDEN');
        }
        return response;
      }
      throw new GestopagoError(502, 'GESTOPAGO_AUTH_FAILED');
  }
  return {
    // A transaction must never be repeated automatically after an expired token.
    // Invalidate only: the separate reconciliation job obtains a fresh token.
    invalidateAuthentication,
    async getBalance() {
      const response = await authorizedRequest('/service/getBalance.do', 'application/xml, text/xml', 128 * 1024);
      if (!response.ok) throw new GestopagoError(502, 'GESTOPAGO_BALANCE_FAILED');
      return parseBalanceXml(response.text);
    },
    // Envelope shared with the restricted DEMO adapter. The general client
    // continues to block sendTx/confirmTx regardless of environment flags.
    async prepareTransactionRequest(operation, form) {
      if (!['sendTx', 'confirmTx'].includes(operation) || typeof form?.random !== 'string' || !form.random ||
          typeof form?.signed !== 'string' || !form.signed) throw new GestopagoError(400, 'GESTOPAGO_INVALID_FORM');
      const bearer = await authenticate();
      return { url: `${configuration()}/service/${operation}.do`, method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/xml',
          ...(env.GESTOPAGO_API_KEY ? { 'X-API-Key': env.GESTOPAGO_API_KEY } : {}) },
        body: new URLSearchParams({ random: form.random, signed: form.signed }).toString() };
    },
    async sendTx() { throw new GestopagoError(503, 'GESTOPAGO_REAL_OPERATIONS_BLOCKED'); },
    async confirmTx() { throw new GestopagoError(503, 'GESTOPAGO_REAL_OPERATIONS_BLOCKED'); },
    async getCatalog({ beforeRequest, onResponse = () => {} } = {}) {
      // Only the updater can supply a durable reservation. No token-expiry retry.
      if (typeof beforeRequest !== 'function') throw new GestopagoError(503, 'CATALOG_RESERVATION_REQUIRED');
      const current = await authenticate();
      await beforeRequest();
      const response = await request('/service/getProductList.do', {
        headers: { Authorization: `Bearer ${current}`, Accept: 'application/xml, text/xml' },
      }, maxXmlBytes);
      onResponse(response.status, response.text);
      if ([401, 403].includes(response.status)) {
        let expired;
        try { expired = JSON.parse(response.text); } catch { expired = null; }
        if (expired?.success === false && expired?.token === 'EXPIRED') await invalidateAuthentication(current);
        throw new GestopagoError(502, expired?.token === 'EXPIRED' ? 'GESTOPAGO_TOKEN_EXPIRED' : 'GESTOPAGO_FORBIDDEN');
      }
      if (!response.ok) throw new GestopagoError(502, 'GESTOPAGO_CATALOG_FAILED');
      return response.text;
    },
    async getLogo(idServicio) {
      if (!Number.isSafeInteger(idServicio) || idServicio < 1 || idServicio > 2147483647) {
        throw new GestopagoError(400, 'INVALID_SERVICE_ID');
      }
      const response = await authorizedRequest(`/images/gestopago/servicios/${idServicio}.png`, 'image/png', maxLogoBytes);
      if (response.status === 404) throw new GestopagoError(404, 'GESTOPAGO_LOGO_NOT_FOUND');
      if (!response.ok) throw new GestopagoError(502, 'GESTOPAGO_LOGO_FAILED');
      if (!validLogo(response.bytes)) throw new GestopagoError(502, 'GESTOPAGO_INVALID_LOGO');
      return response.bytes;
    },
  };
}
