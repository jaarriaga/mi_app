import { readFileSync } from 'node:fs';
import { PaymentError } from '../../paypal.js';

const fail = code => { throw new PaymentError(409, code); };
export function cents(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) fail('DIGITAL_INVALID_AMOUNT');
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// Política explícita por producto; no deducir reglas de cobro de nombres o leyendas.
export function loadDigitalPolicies(env = process.env) {
  if (!env.DIGITAL_POLICY_FILE) return {};
  try {
    const parsed = JSON.parse(readFileSync(env.DIGITAL_POLICY_FILE, 'utf8'));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error();
    return parsed;
  } catch { throw new PaymentError(503, 'DIGITAL_POLICY_INVALID'); }
}
export function productPolicy(product, policies) {
  const p = policies[String(product.idProducto)];
  if (!p || p.confirmed !== true || p.idServicio !== product.idServicio || p.tipoFront !== product.tipoFront ||
      p.idCatTipoServicio !== product.idCatTipoServicio || [10, 11].includes(product.idCatTipoServicio) || product.hasDigitoVerificador === true ||
      !Number.isSafeInteger(p.merchantFeeCents) || p.merchantFeeCents < 0 || p.merchantFeeCents > 100000 ||
      !((p.input === 'phone' && product.tipoFront === 1 && p.pricing === 'catalog-price') ||
        (p.input === 'reference' && product.tipoFront === 2 && p.pricing === 'bill-plus-catalog-commission'))) {
    fail('DIGITAL_PRODUCT_NOT_CONFIGURED');
  }
  if (p.input === 'reference' && (!Number.isSafeInteger(p.referenceMinLength) || !Number.isSafeInteger(p.referenceMaxLength) ||
      p.referenceMinLength < 1 || p.referenceMaxLength > 100 || p.referenceMaxLength < p.referenceMinLength ||
      !Number.isSafeInteger(p.minBillCents) || !Number.isSafeInteger(p.maxBillCents) ||
      p.minBillCents < 1 || p.maxBillCents < p.minBillCents || p.maxBillCents > 100000000)) fail('DIGITAL_POLICY_INVALID');
  return p;
}
export function quoteDigital(product, data, policy) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('DIGITAL_INVALID_APPLICATION');
  let base, fee = policy.merchantFeeCents, application;
  const price = cents(String(product.precio));
  if (policy.input === 'phone') {
    if (Object.keys(data).some(k => k !== 'telefono') || typeof data.telefono !== 'string' || !/^\d{10}$/.test(data.telefono)) fail('DIGITAL_INVALID_PHONE');
    application = { telefono: data.telefono }; base = price;
  } else {
    const fixed = policy.simulationOnly === true && policy.pricing === 'catalog-price';
    const referencePattern = policy.simulationOnly === true && policy.referenceNumericOnly === false ? /^[A-Za-z0-9._/ -]+$/ : /^[0-9]+$/;
    if (Object.keys(data).some(k => !(fixed ? ['referencia'] : ['referencia', 'montoPago']).includes(k)) || typeof data.referencia !== 'string' ||
        !referencePattern.test(data.referencia) || !data.referencia.trim() || data.referencia.length < policy.referenceMinLength || data.referencia.length > policy.referenceMaxLength) fail('DIGITAL_INVALID_REFERENCE');
    if (fixed) {
      base = price; application = { referencia: data.referencia };
    } else {
      base = cents(data.montoPago);
      if (base < policy.minBillCents || base > policy.maxBillCents) fail('DIGITAL_INVALID_AMOUNT');
      if (policy.pricing === 'bill-plus-catalog-commission') fee += price;
      application = { referencia: data.referencia, montoPago: (base / 100).toFixed(2) };
    }
  }
  if (base < 1 || base + fee > 100000000) fail('DIGITAL_INVALID_AMOUNT');
  return { base, fee, data: application };
}
