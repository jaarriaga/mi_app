import { createHash } from 'node:crypto';

// Presentation only. This number is never a Gestopago authorization, UPC,
// transaction identifier, or proof of delivery, and is never sent to a supplier.
function testAuthorization(order) {
  const digest = createHash('sha256')
    .update(JSON.stringify(['digital-receipt-v1', order.id, order.capture_id]))
    .digest('hex');
  return (1000000000n + BigInt(`0x${digest.slice(0, 16)}`) % 9000000000n).toString();
}

function serviceType(product) {
  if ([1, 2, 3, 4, 6, 12, 13, 17].includes(product.idCatTipoServicio)) return 'Recarga telefónica';
  if (product.idCatTipoServicio === 15) return 'Pago de agua';
  if (product.idCatTipoServicio === 10) return 'Servicio de prepago';
  if (product.idCatTipoServicio === 19) return 'Internet de prepago';
  if (product.tipoFront === 2) return 'Pago de servicios';
  if (product.idCatTipoServicio === 11) return 'Entretenimiento';
  return 'Producto digital';
}

function text(value) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 8000)
    : '';
}

function fallbackLegend(product) {
  const type = serviceType(product);
  const instructions = type === 'Servicio de prepago'
    ? 'Consulta las instrucciones de canje y las condiciones de uso en los canales oficiales del proveedor. El número de autorización de prueba no es un código de canje.'
    : type === 'Recarga telefónica' || type === 'Internet de prepago'
      ? 'Para cualquier duda o aclaración sobre tu recarga, consulta los canales oficiales de atención del proveedor.'
      : 'Para cualquier duda o aclaración sobre tu solicitud, consulta los canales oficiales de atención del proveedor.';
  return `${instructions} Conserva este comprobante y tu número de orden. Puedes consultar el estado de la solicitud en Compras digitales.`;
}

export function digitalReceiptPresentation(order, product) {
  if (order.payment_status !== 'COMPLETED' || typeof order.capture_id !== 'string' || !order.capture_id) return null;
  const simulated = order.fulfillment_mode === 'simulated';
  const authorization = simulated ? testAuthorization(order) : null;
  const saved = product.receiptPresentation;
  // New simulated purchases persist a snapshot with the verified PayPal capture.
  // Historical paid orders derive the same stable number from persisted IDs,
  // without updating historical rows or dispatching any provider operation.
  if (simulated && saved?.version === 1 && saved.testAuthorization === authorization &&
      typeof saved.serviceType === 'string' && saved.serviceType.length <= 80 &&
      typeof saved.legend === 'string' && saved.legend.length > 0 && saved.legend.length <= 8000 &&
      ['catalog', 'local'].includes(saved.legendSource)) return {
    version: 1, serviceType: saved.serviceType, legend: saved.legend,
    legendSource: saved.legendSource, testAuthorization: authorization,
  };
  const legend = text(product.legend);
  return {
    version: 1,
    serviceType: serviceType(product),
    legend: legend || fallbackLegend(product),
    legendSource: legend ? 'catalog' : 'local',
    ...(simulated ? { testAuthorization: authorization } : {}),
  };
}
