import test from 'node:test';
import assert from 'node:assert/strict';
import { digitalReceiptPresentation } from './src/services/digital_receipt.js';

// Synthetic fixtures only: no supplier, PayPal, or email requests.
const paid = {
  id: '12345678-1234-4234-8234-123456789012',
  capture_id: 'SYNTHETICCAPTURE', payment_status: 'COMPLETED', fulfillment_mode: 'simulated',
};

test('test authorization has ten digits, is stable, and appears only after verified simulated payment', () => {
  const product = { idCatTipoServicio: 2, tipoFront: 1 };
  const first = digitalReceiptPresentation(paid, product);
  assert.match(first.testAuthorization, /^[1-9][0-9]{9}$/);
  assert.deepEqual(digitalReceiptPresentation({ ...paid }, { ...product }), first);
  assert.notEqual(digitalReceiptPresentation({ ...paid, id: 'another-order' }, product).testAuthorization, first.testAuthorization);
  assert.equal(digitalReceiptPresentation({ ...paid, capture_id: null }, product), null);
  assert.equal(digitalReceiptPresentation({ ...paid, payment_status: 'PENDING' }, product), null);
  assert.equal(digitalReceiptPresentation({ ...paid, fulfillment_mode: 'demo' }, product).testAuthorization, undefined);
  assert.equal(first.authorization, undefined);
  assert.equal(first.transactionId, undefined);
});

test('receipt uses each saved catalog legend, with a local fallback that invents no contacts', () => {
  const gift = digitalReceiptPresentation(paid, { idCatTipoServicio: 10, legend: 'Instrucciones sintéticas de canje del proveedor.' });
  assert.equal(gift.legendSource, 'catalog');
  assert.equal(gift.serviceType, 'Servicio de prepago');
  assert.equal(gift.legend, 'Instrucciones sintéticas de canje del proveedor.');
  const water = digitalReceiptPresentation(paid, { idCatTipoServicio: 15, tipoFront: 2, legend: '' });
  assert.equal(water.serviceType, 'Pago de agua');
  assert.equal(water.legendSource, 'local');
  assert.match(water.legend, /canales oficiales/);
  assert.doesNotMatch(water.legend, /https?:|www\.|\b\d{3,}\b/);
  const fallbackGift = digitalReceiptPresentation(paid, { idCatTipoServicio: 10 });
  assert.match(fallbackGift.legend, /no es un código de canje/);
});

test('persisted presentation is an allowlisted snapshot and cannot add supplier identifiers', () => {
  const original = digitalReceiptPresentation(paid, { idCatTipoServicio: 2, legend: 'Leyenda sintética original.' });
  const saved = { ...original, authorization: 'FORGED', transactionId: 'FORGED', signed: 'PRIVATE_FIXTURE' };
  const result = digitalReceiptPresentation(paid, { legend: 'Nueva leyenda que no debe reemplazar el comprobante.', receiptPresentation: saved });
  assert.deepEqual(result, original);
  assert.equal(result.signed, undefined);
});
