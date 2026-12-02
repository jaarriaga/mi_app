import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { openCatalogStore } from '../src/repositories/gestopago_catalog.js';
import { createGestopagoClient } from '../src/services/gestopago_client.js';
import { createCatalogUpdater, createCatalogScheduler } from '../src/services/gestopago_catalog_updater.js';
import { createApplicationPool } from '../src/services/postgres_resources.js';
import { createPostgresDatabase } from '../src/db/async_database.js';
import { assertPostgresSchema } from '../src/db/postgres_schema.js';
import { createPostgresCatalogStore } from '../src/repositories/postgres_catalog.js';
import { createPostgresTokenStore } from '../src/services/postgres_tokens.js';
dotenv.config({
  path: fileURLToPath(new URL('../.env', import.meta.url))
});
if (process.env.GESTOPAGO_CATALOG_UPDATER_ENABLED !== 'true') {
  console.log('Actualizador deshabilitado. Revisa GESTOPAGO_CATALOG_UPDATER_ENABLED antes de habilitarlo.');
} else {
  let store,pool,client;
  try {
    const timezone = process.env.GESTOPAGO_CATALOG_TIMEZONE || 'America/Mexico_City';
    if(process.env.APP_STORAGE==='postgres'){
      pool=createApplicationPool();const schema=process.env.APP_DATABASE_SCHEMA||'mi_app';
      await assertPostgresSchema(pool,schema);const db=createPostgresDatabase(pool,schema);
      store=createPostgresCatalogStore(db);await store.seed();
      client=createGestopagoClient({tokenStore:createPostgresTokenStore(db)});
    }else{store=openCatalogStore();client=createGestopagoClient();}
    const updater = createCatalogUpdater({
      store,
      client,
      enabled: true,
      timezone
    });
    const scheduler = createCatalogScheduler({
      updater,
      timezone,
      dailyTime: process.env.GESTOPAGO_CATALOG_UPDATE_TIME || '04:00'
    });
    await scheduler.start();
    console.log(JSON.stringify({
      module: 'gestopago',
      event: 'catalog_scheduler_started',
      timezone,
      nextDue: new Date(scheduler.nextDue).toISOString()
    }));
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await scheduler.stop();
      await store.close();await pool?.end();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  } catch {
    try {
      store?.close();
    } catch {}
    console.error('No se pudo iniciar el actualizador: revisa SQLite, zona horaria y horario.');
    await pool?.end();
    process.exitCode = 1;
  }
}
