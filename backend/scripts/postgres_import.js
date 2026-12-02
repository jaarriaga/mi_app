import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApplicationPool } from '../src/services/postgres_resources.js';
import { createPostgresDatabase } from '../src/db/async_database.js';
import { checkedSchema, inspectPostgresSchema, migratePostgresSchema } from '../src/db/postgres_schema.js';
import { readSqliteSources, planPostgresImport, importSqliteSources } from '../src/db/postgres_import.js';
import { publicNeonError } from '../src/db/neon_connection.js';

dotenv.config({path:fileURLToPath(new URL('../.env',import.meta.url))});
const apply=process.argv.includes('--apply');let pool;
try{
  if(apply&&!process.argv.includes('--source-stopped'))throw Error('STOP_LOCAL_BACKEND_BEFORE_IMPORT');
  const source=readSqliteSources();pool=createApplicationPool();
  const schema=checkedSchema(process.env.APP_DATABASE_SCHEMA||'mi_app'),state=await inspectPostgresSchema(pool,schema);
  if(apply)await migratePostgresSchema(pool,schema);
  const db=createPostgresDatabase(pool,schema);
  if(!apply&&!state.tables.length){console.log(JSON.stringify({mode:'plan',schemaExists:false,sourceCounts:Object.fromEntries(Object.entries(source.tables).map(([t,r])=>[t,r.length])),sourceCheckouts:Object.keys(source.checkouts).length,sourceSessions:source.sessions.length}));}
  else console.log(JSON.stringify({mode:apply?'apply':'plan',...(apply?await importSqliteSources(db,source):await planPostgresImport(db,source))}));
}catch(error){const safe=/^(SOURCE_|CLOUD_|STOP_LOCAL_|NEON_SCHEMA_|INVALID_DATABASE_)/.test(error.message)?error.message:publicNeonError(error);console.error(JSON.stringify({ok:false,error:safe}));process.exitCode=1;}
finally{if(pool)await pool.end();}
