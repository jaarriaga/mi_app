import pg from 'pg';
import { neonConnectionConfig } from '../db/neon_connection.js';
import { createPostgresDatabase, postgresTypes } from '../db/async_database.js';
import { checkedSchema, assertPostgresSchema } from '../db/postgres_schema.js';
import { createPostgresCatalogStore } from '../repositories/postgres_catalog.js';
import { createPostgresCheckoutStore } from './postgres_state.js';

export function createApplicationPool(env=process.env){
  const pool=new pg.Pool({...neonConnectionConfig(env),types:postgresTypes(),max:3,application_name:'mi_app'});
  pool.on('error',()=>console.error(JSON.stringify({module:'storage',code:'NEON_IDLE_CONNECTION_FAILED'})));
  return pool;
}

export function createPostgresResources({env=process.env,pool,schema=env.APP_DATABASE_SCHEMA||'mi_app'}={}){
  const ownsPool=!pool;pool||=createApplicationPool(env);checkedSchema(schema);
  const database=createPostgresDatabase(pool,schema),catalogStore=createPostgresCatalogStore(database);
  const checkoutStore=createPostgresCheckoutStore(database);
  return {pool,database,catalogStore,checkoutStore,
    async initialize(){
      await assertPostgresSchema(pool,schema);
      await catalogStore.seed();
      await checkoutStore.load();
    },
    async close(){if(ownsPool)await pool.end();},
  };
}
