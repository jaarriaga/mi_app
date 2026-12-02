import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { GestopagoError } from './gestopago_error.js';

export const maxXmlBytes = 4 * 1024 * 1024;
const fail = () => { throw new GestopagoError(502, 'INVALID_CATALOG'); };
function integer(value, optional = false) {
  if (optional && value === undefined) return null;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) fail();
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 1) fail();
  return result;
}
function boolean(value) {
  if (value === undefined) return null;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  fail();
}
function text(value, optional = false) {
  if (optional && (value === undefined || (typeof value === 'string' && !value.trim()))) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > 16000) fail();
  return value.trim();
}
function product(node) {
  const price = node['@_precio'];
  if (typeof price !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(price) ||
      !Number.isFinite(Number(price)) || Number(price) > 999999999) fail();
  let legend = node.legend;
  if (legend && typeof legend === 'object') legend = legend['#text'];
  return {
    idProducto: integer(node['@_idProducto']),
    idServicio: integer(node['@_idServicio']),
    servicio: text(node['@_servicio']),
    producto: text(node['@_producto']),
    idCatTipoServicio: integer(node['@_idCatTipoServicio']),
    tipoFront: integer(node['@_tipoFront'], true),
    hasDigitoVerificador: boolean(node['@_hasDigitoVerificador']),
    precio: Number(price),
    showAyuda: boolean(node['@_showAyuda']),
    tipoReferencia: text(node['@_tipoReferencia'], true),
    legend: text(legend, true),
  };
}

// Se acepta solamente el sobre RESPONSE/PRODUCTOS documentado. No DTD ni entidades externas.
export function parseCatalog(xml) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > maxXmlBytes ||
      /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) fail();
  let document;
  try {
    document = new XMLParser({
      ignoreAttributes: false, parseAttributeValue: false, parseTagValue: false,
      trimValues: true, processEntities: true, maxNestedTags: 32,
      onDangerousProperty: () => { throw Error('Unsafe XML'); },
    }).parse(xml);
  } catch { fail(); }
  const response = document.RESPONSE;
  if (!response || typeof response !== 'object' || response.MENSAJE?.CODIGO !== '01' || !Object.hasOwn(response, 'PRODUCTOS') ||
      Object.keys(document).some(key => key !== 'RESPONSE' && key !== '?xml')) fail();
  const nodes = response.PRODUCTOS.producto;
  const records = nodes === undefined ? [] : Array.isArray(nodes) ? nodes : [nodes];
  if (records.length > 20000) fail();
  const products = new Map();
  let invalidCount = 0;
  let duplicateCount = 0;
  let conflictCount = 0;
  for (const node of records) {
    try {
      const item = product(node);
      if (products.has(item.idProducto)) {
        duplicateCount++;
        if (JSON.stringify(products.get(item.idProducto)) !== JSON.stringify(item)) conflictCount++;
      } else products.set(item.idProducto, item);
    } catch { invalidCount++; }
  }
  if (records.length && !products.size) fail();
  return {
    products: [...products.values()], total: products.size, receivedCount: records.length,
    invalidCount, duplicateCount, conflictCount,
    complete: products.size > 0 && invalidCount === 0 && conflictCount === 0,
  };
}
