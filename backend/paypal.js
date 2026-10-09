export const currency = 'MXN';

export class PaymentError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function validateAmount(amount, requestedCurrency) {
  if (requestedCurrency !== currency || typeof amount !== 'string' ||
      !/^\d{1,7}\.\d{2}$/.test(amount) || Number(amount) <= 0) {
    throw new PaymentError(400, 'INVALID_AMOUNT');
  }
  return Number(amount).toFixed(2);
}

export function validateOrder(order, record) {
  if (order?.id !== record.orderId || order.intent !== 'CAPTURE' ||
      order.purchase_units?.length !== 1 ||
      order.purchase_units[0].amount?.value !== record.amount ||
      order.purchase_units[0].amount?.currency_code !== currency) {
    throw new PaymentError(502, 'INVALID_PAYPAL_ORDER');
  }
}

export function completedPayment(order, record) {
  validateOrder(order, record);
  const captures = order.purchase_units[0].payments?.captures;
  const capture = captures?.[0];
  if (order.status !== 'COMPLETED' || captures?.length !== 1 ||
      capture?.status !== 'COMPLETED' || typeof capture.id !== 'string' ||
      !capture.id || capture.amount?.value !== record.amount ||
      capture.amount?.currency_code !== currency) {
    throw new PaymentError(409, 'PAYMENT_NOT_COMPLETED');
  }
  return { orderId: order.id, status: 'COMPLETED', captureId: capture.id,
    amount: capture.amount.value, currency };
}

export function isApprovalUrl(value, sandbox) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      url.hostname === (sandbox ? 'www.sandbox.paypal.com' : 'www.paypal.com');
  } catch { return false; }
}

export function createPaypalClient(env = process.env, fetchImpl = fetch) {
  const base = env.PAYPAL_BASE_URL || 'https://api-m.sandbox.paypal.com';
  if (!['https://api-m.sandbox.paypal.com', 'https://api-m.paypal.com'].includes(base)) {
    throw Error('PAYPAL_BASE_URL inválida');
  }
  async function request(path, options) {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        ...options, signal: AbortSignal.timeout(10000),
      });
    } catch { throw new PaymentError(502, 'PAYPAL_UNAVAILABLE'); }
    let json;
    try { json = await response.json(); }
    catch { throw new PaymentError(502, 'UNEXPECTED_PAYPAL_RESPONSE'); }
    if (!response.ok) {
      const issue = json.details?.[0]?.issue;
      if ([401, 403].includes(response.status)) throw new PaymentError(502, 'PAYPAL_CREDENTIALS_INVALID');
      if (response.status === 404) throw new PaymentError(404, 'ORDER_NOT_FOUND');
      if (response.status >= 500 || response.status === 429) throw new PaymentError(502, 'PAYPAL_UNAVAILABLE');
      throw new PaymentError(409, issue === 'ORDER_ALREADY_CAPTURED' ? issue : 'PAYPAL_REJECTED');
    }
    return json;
  }
  return async (path, { method = 'GET', body, requestId } = {}) => {
    if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET ||
        env.PAYPAL_CLIENT_ID.startsWith('COLOCA_') || env.PAYPAL_CLIENT_SECRET.startsWith('COLOCA_')) {
      throw new PaymentError(503, 'PAYPAL_NOT_CONFIGURED');
    }
    const token = await request('/v1/oauth2/token', {
      method: 'POST', headers: {
        Authorization: `Basic ${Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      }, body: 'grant_type=client_credentials',
    });
    if (typeof token.access_token !== 'string' || !token.access_token) {
      throw new PaymentError(502, 'UNEXPECTED_PAYPAL_RESPONSE');
    }
    return request(path, {
      method, headers: {
        Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
      }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
  };
}
