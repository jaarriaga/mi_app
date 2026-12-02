import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { GestopagoError } from './gestopago_error.js';

export function parseTransactionXml(xml) {
  const invalid = () => { throw new GestopagoError(502, 'GESTOPAGO_INVALID_TRANSACTION_XML'); };
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > 128 * 1024 || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) invalid();
  let doc;
  try {
    doc = new XMLParser({ parseTagValue: false, trimValues: true, maxNestedTags: 12,
      onDangerousProperty: () => { throw Error(); } }).parse(xml);
  } catch { invalid(); }
  const r = doc?.RESPONSE, m = r?.MENSAJE;
  if (!r || !m || Array.isArray(r) || Array.isArray(m) || Object.keys(doc).some(k => !['RESPONSE', '?xml'].includes(k)) ||
      typeof m.CODIGO !== 'string' || !/^\d{1,4}$/.test(m.CODIGO)) invalid();
  const field = (key, max = 500) => {
    if (r[key] !== undefined && m[key] !== undefined && r[key] !== m[key]) invalid();
    const value = r[key] ?? m[key] ?? null;
    if (value !== null && (typeof value !== 'string' || value.length > max)) invalid();
    return value;
  };
  return { code: m.CODIGO, message: field('TEXTO', 2000), transactionId: field('ID_TX'), authorization: field('NUM_AUTORIZACION'),
    amount: field('MONTO'), commission: field('COMISION'), balance: field('SALDO'), date: field('FECHA'),
    formattedBalance: field('SALDO_F'), formattedCommission: field('COMISION_F'),
    reference: field('REFERENCIA'), pin: field('PIN', 1000), legend: field('legend', 66000) };
}

export function parseBalanceXml(xml) {
  const result = parseTransactionXml(xml);
  if (result.code !== '10' || !/^\d+(\.\d{1,2})?$/.test(result.balance || '')) throw new GestopagoError(502, 'GESTOPAGO_INVALID_BALANCE');
  return { balance: result.balance, currency: 'MXN' };
}
