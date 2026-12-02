// Offline only: imports the legacy JSON once; never reads .env or creates a provider client.
import { openCatalogStore } from '../src/repositories/gestopago_catalog.js';
let store;
try {
  store = openCatalogStore();
  const snapshot = store.readSnapshot();
  console.log(JSON.stringify({ products: snapshot?.products.length || 0, fetchedAt: snapshot?.fetchedAt || null,
    ...store.status(), integrity: store.integrity() }));
} catch { console.error('No se pudo verificar el catálogo local. El JSON original se conserva.'); process.exitCode = 1; }
finally { store?.close(); }
