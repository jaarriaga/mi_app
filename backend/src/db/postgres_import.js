import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath } from '../services/data_path.js';
import { createGestopagoTokenStore, validGestopagoToken, tokenLifetime } from '../services/gestopago_token_store.js';

const commerceTables=['app_users','app_products','app_cart','app_orders','app_order_items','app_recovery','app_mail_receipts'];
const digitalTables=['digital_orders','digital_payments','gestopago_attempts','digital_jobs','gestopago_events'];
const catalogTables=['catalog_import','catalog_attempts','catalog_snapshots'];
const jsonFile=(file,fallback)=>existsSync(file)?JSON.parse(readFileSync(file,'utf8')):fallback;
export function readSqliteSources({directory=dataPath('.'),envFile=new URL('../../.env',import.meta.url),includeSessions=false,includeTokens=false}={}){
  const tables={};
  for(const [name,version,names]of [['commerce.sqlite',1,commerceTables],['digital.sqlite',2,digitalTables],['gestopago-catalog.sqlite',1,catalogTables]]){
    const file=join(directory,name);if(!existsSync(file))continue;
    const db=new DatabaseSync(file,{readOnly:true});
    try{
      db.exec('PRAGMA query_only=ON; BEGIN');
      if(db.prepare('PRAGMA user_version').get().user_version!==version||db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('SOURCE_SQLITE_REVIEW_REQUIRED');
      for(const table of names)tables[table]=db.prepare(`SELECT * FROM ${table}`).all();
    }finally{try{db.exec('ROLLBACK');}catch{}db.close();}
  }
  const sessions=includeSessions?jsonFile(join(directory,'login-sessions.json'),[]):[],checkouts=jsonFile(join(directory,'orders.json'),{});
  if(!Array.isArray(sessions)||sessions.some(r=>!/^[a-f0-9]{64}$/.test(r.tokenHash||'')||!Number.isFinite(r.expiresAt))||!checkouts||Array.isArray(checkouts)||Object.entries(checkouts).some(([id,r])=>!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)||!r||!/^[a-f0-9]{64}$/.test(r.token||'')))throw Error('SOURCE_JSON_REVIEW_REQUIRED');
  const tokens={};
  for(const prefix of includeTokens?['GESTOPAGO','GESTOPAGO_DEMO']:[]){
    const r=createGestopagoTokenStore({file:envFile instanceof URL?fileURLToPath(envFile):envFile,prefix}).load();
    if(validGestopagoToken(r.token)&&Number.isSafeInteger(r.obtainedAt)&&r.expiresAt===r.obtainedAt+tokenLifetime&&/^[a-f0-9]{64}$/.test(r.profile||''))tokens[prefix]=r;
  }
  const state={tables,sessions,checkouts,tokens};
  return {...state,digest:createHash('sha256').update(JSON.stringify(state)).digest('hex')};
}

export async function planPostgresImport(db,source){
  const counts=Object.fromEntries(Object.entries(source.tables).map(([name,rows])=>[name,rows.length]));
  const current=await db.prepare("SELECT document FROM cloud_documents WHERE name='sqlite-import-manifest'").get();
  const remote={};
  for(const name of [...commerceTables,...digitalTables,...catalogTables,'cloud_sessions','cloud_documents','cloud_tokens'])remote[name]=(await db.prepare(`SELECT count(*) AS n FROM ${name}`).get()).n;
  return {sourceCounts:counts,sourceSessions:source.sessions.length,sourceCheckouts:Object.keys(source.checkouts).length,
    alreadyImported:current?.document?.digest===source.digest,remoteEmpty:Object.values(remote).every(n=>n===0),remoteCounts:remote};
}

// Explicit one-time import into an empty namespace. Existing cloud data is never
// overwritten; source files are read-only, and the entire copy commits atomically.
export async function importSqliteSources(db,source){
  return db.transaction(async()=>{
    await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get(`sqlite-import:${db.schema}`);
    const plan=await planPostgresImport(db,source);
    if(plan.alreadyImported)return {...plan,changed:false};
    if(!plan.remoteEmpty)throw Error('CLOUD_NOT_EMPTY_IMPORT_REFUSED');
    for(const name of [...commerceTables,...digitalTables,...catalogTables]){
      for(const row of source.tables[name]||[]){
        const columns=Object.keys(row);if(columns.some(c=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c)))throw Error('SOURCE_SCHEMA_INVALID');
        const sql=`INSERT INTO ${name}(${columns.map(c=>`"${c}"`).join(',')}) VALUES(${columns.map(()=>'?').join(',')})`;
        await db.prepare(sql).run(...columns.map(c=>row[c]));
      }
    }
    for(const record of source.sessions)await db.prepare('INSERT INTO cloud_sessions(token_hash,record) VALUES(?,?::jsonb)').run(record.tokenHash,JSON.stringify(record));
    await db.prepare("INSERT INTO cloud_documents(name,document) VALUES('physical-checkouts',?::jsonb)").run(JSON.stringify(source.checkouts));
    for(const [name,record]of Object.entries(source.tokens))await db.prepare('INSERT INTO cloud_tokens(name,record) VALUES(?,?::jsonb)').run(name,JSON.stringify(record));
    for(const table of ['app_users','app_products','app_cart','app_orders','app_order_items','digital_jobs','gestopago_events','catalog_snapshots'])await db.syncSequence(table);
    await db.prepare("INSERT INTO cloud_documents(name,document) VALUES('sqlite-import-manifest',?::jsonb)").run(JSON.stringify({digest:source.digest,importedAt:Date.now(),counts:plan.sourceCounts}));
    return {...plan,changed:true};
  });
}
