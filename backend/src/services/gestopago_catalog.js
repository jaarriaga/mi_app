import { openCatalogStore, catalogDay } from '../repositories/gestopago_catalog.js';
import { GestopagoError } from './gestopago_error.js';

// Read side only: no provider client, refresh operation, or network fallback.
export function createCatalogService({
  store,
  now = Date.now
} = {}) {
  const storage = () => store ??= openCatalogStore();
  async function getCachedCatalog() {
    try {
      const snapshot = await storage().readSnapshot();
      if (!snapshot?.products?.length) return null;
      return {
        ...snapshot,
        stale: snapshot.stale === true || now() - snapshot.fetchedAtMs >= catalogDay
      };
    } catch {
      throw new GestopagoError(503, 'GESTOPAGO_STORAGE_FAILED');
    }
  }
  async function readCatalog() {
    const snapshot = await getCachedCatalog();
    if (!snapshot) throw new GestopagoError(503, 'CATALOG_NOT_AVAILABLE');
    let status;
    try {
      status = await storage().status();
    } catch {
      throw new GestopagoError(503, 'GESTOPAGO_STORAGE_FAILED');
    }
    const last = status.lastAttempt;
    return {
      ...snapshot,
      complete: snapshot.complete && !snapshot.stale,
      // Downloads from our backend, never permission to refresh upstream.
      syncAfter: new Date(now() + 15 * 60000).toISOString(),
      nextRemoteUpdateAllowedAt: new Date(status.nextAllowedAt).toISOString(),
      lastUpdateAttempt: last ? {
        at: new Date(last.reserved_at).toISOString(),
        state: last.state,
        httpStatus: last.http_status,
        providerCode: last.provider_code,
        errorCode: last.error_code
      } : null,
      source: 'backend-cache',
      ...(snapshot.stale ? {
        warning: 'CATALOG_STALE'
      } : {})
    };
  }
  return {
    readCatalog,
    getCachedCatalog,
    // Compatibility alias; strictly local, even for old callers.
    async getCatalog() {
      return await readCatalog();
    },
    async hasService(id) {
      return !!(await getCachedCatalog())?.products.some(item => item.idServicio === id);
    },
    close() {
      store?.close?.();
      store = undefined;
    }
  };
}
