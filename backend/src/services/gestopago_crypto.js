import { createCipheriv } from 'node:crypto';
import { GestopagoError } from './gestopago_error.js';

function decode(value, length) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new GestopagoError(503, 'GESTOPAGO_CRYPTO_NOT_CONFIGURED');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== length || bytes.toString('base64') !== value) throw new GestopagoError(503, 'GESTOPAGO_CRYPTO_NOT_CONFIGURED');
  return bytes;
}
export function encryptGestopago(payload, { keyBase64, ivBase64 }) {
  const key = decode(keyBase64, 32), iv = decode(ivBase64, 16);
  try {
    // Auto-padding de OpenSSL: PKCS#7, compatible con AES/CBC/PKCS5Padding de Java.
    const cipher = createCipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]).toString('base64');
  } finally { key.fill(0); iv.fill(0); }
}

// No se generan random, UPC, horaLocal ni teléfonos fijos sin el contrato confirmado.
export function prepareGestopagoForm({ product, application, upc, random, horaLocal, unidad, fixedTelephone, crypto }) {
  if (typeof upc !== 'string' || !upc || upc.length > 100 || typeof random !== 'string' || !random || random.length > 200 ||
      typeof horaLocal !== 'string' || !/^\d{14}$/.test(horaLocal) || typeof unidad !== 'string' || !unidad || unidad.length > 100) {
    throw new GestopagoError(503, 'GESTOPAGO_CONTRACT_NOT_CONFIRMED');
  }
  const payload = { idProducto: product.idProducto, idServicio: product.idServicio,
    telefono: application.telefono || fixedTelephone, horaLocal, upc, unidad };
  if (typeof payload.telefono !== 'string' || !payload.telefono) throw new GestopagoError(503, 'GESTOPAGO_CONTRACT_NOT_CONFIRMED');
  if (application.referencia !== undefined) {
    payload.referencia = application.referencia;
    payload.montoPago = Number(application.montoPago);
  }
  return { payload, form: { random, signed: encryptGestopago(payload, crypto) } };
}
