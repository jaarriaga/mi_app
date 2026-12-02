import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { openCatalogStore } from '../src/repositories/gestopago_catalog.js';
import { createGestopagoClient } from '../src/services/gestopago_client.js';
import { createCatalogUpdater, createCatalogScheduler } from '../src/services/gestopago_catalog_updater.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
if (process.env.GESTOPAGO_CATALOG_UPDATER_ENABLED !== 'true') {
  console.log('Actualizador deshabilitado. Revisa GESTOPAGO_CATALOG_UPDATER_ENABLED antes de habilitarlo.');
} else {
  let store;
  try {
    const timezone = process.env.GESTOPAGO_CATALOG_TIMEZONE || 'America/Mexico_City';
    store = openCatalogStore();
    const updater = createCatalogUpdater({ store, client: createGestopagoClient(), enabled: true, timezone });
    const scheduler = createCatalogScheduler({ updater, timezone, dailyTime: process.env.GESTOPAGO_CATALOG_UPDATE_TIME || '04:00' });
    scheduler.start();
    console.log(JSON.stringify({ module: 'gestopago', event: 'catalog_scheduler_started', timezone,
      nextDue: new Date(scheduler.nextDue).toISOString() }));
    let stopping = false;
    const stop = async () => { if (stopping) return; stopping = true; await scheduler.stop(); store.close(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } catch {
    try { store?.close(); } catch {}
    console.error('No se pudo iniciar el actualizador: revisa SQLite, zona horaria y horario.');
    process.exitCode = 1;
  }
}
