import { cents } from './digital_policy.js';

// UI practice rules, never a statement of the provider's transaction contract.
// Called only by explicitly enabled simulated purchases; DEMO uses its own policy.
export function simulationCatalogPolicy(product) {
  const price = cents(String(product.precio));
  const fixed = product.tipoFront === 1 && price > 0;
  const bill = product.tipoFront === 2;
  return {
    simulationOnly: true,
    input: fixed && product.idCatTipoServicio === 2 ? 'phone' : 'reference',
    pricing: fixed ? 'catalog-price' : bill ? 'bill-plus-catalog-commission' : 'practice-amount',
    merchantFeeCents: 0,
    referenceNumericOnly: false, referenceMinLength: 1, referenceMaxLength: 100,
    minBillCents: 100, maxBillCents: 1000000,
  };
}
