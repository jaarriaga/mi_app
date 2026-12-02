// Storage only: selects the configured backend, never creates a provider client.
import dotenv from 'dotenv';
import { openCatalogStore } from '../src/repositories/gestopago_catalog.js';
import { createApplicationPool } from '../src/services/postgres_resources.js';
import { createPostgresDatabase } from '../src/db/async_database.js';
import { assertPostgresSchema } from '../src/db/postgres_schema.js';
import { createPostgresCatalogStore } from '../src/repositories/postgres_catalog.js';
dotenv.config({path:new URL('../.env',import.meta.url)});
let store,pool;
try {
  if(process.env.APP_STORAGE==='postgres'){
    pool=createApplicationPool();const schema=process.env.APP_DATABASE_SCHEMA||'mi_app';await assertPostgresSchema(pool,schema);
    store=createPostgresCatalogStore(createPostgresDatabase(pool,schema));
  }else store=openCatalogStore();
  const snapshot = await store.readSnapshot();
  console.log(JSON.stringify({ products: snapshot?.products.length || 0, fetchedAt: snapshot?.fetchedAt || null,
    ...await store.status(), storage:pool?'postgres':'sqlite', integrity:store.integrity?.() }));
} catch { console.error('No se pudo verificar el catálogo local. El JSON original se conserva.'); process.exitCode = 1; }
finally { await store?.close();await pool?.end(); }
