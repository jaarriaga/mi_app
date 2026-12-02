import { validGestopagoToken, tokenLifetime } from './gestopago_token_store.js';
import { GestopagoError } from './gestopago_error.js';

export function createPostgresTokenStore(db,prefix='GESTOPAGO'){
  const fail=()=>{throw new GestopagoError(503,'GESTOPAGO_TOKEN_STORAGE_FAILED');};
  if(!['GESTOPAGO','GESTOPAGO_DEMO'].includes(prefix))fail();
  return {
    async load(){try{return (await db.prepare('SELECT record FROM cloud_tokens WHERE name=?').get(prefix))?.record||{};}catch{fail();}},
    async save(record){
      if(!validGestopagoToken(record.token)||!Number.isSafeInteger(record.obtainedAt)||record.obtainedAt<0||record.expiresAt!==record.obtainedAt+tokenLifetime||!/^[a-f0-9]{64}$/.test(record.profile))fail();
      try{await db.prepare('INSERT INTO cloud_tokens(name,record) VALUES(?,?::jsonb) ON CONFLICT(name) DO UPDATE SET record=excluded.record').run(prefix,JSON.stringify({...record,rejected:false}));}catch{fail();}
    },
    async reject(token,profile){
      const current=await this.load();
      if(current.token===token&&current.profile===profile){current.rejected=true;try{await db.prepare('UPDATE cloud_tokens SET record=?::jsonb WHERE name=?').run(JSON.stringify(current),prefix);}catch{fail();}}
    },
    runExclusive(fn){return db.transaction(async()=>{await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get(`token:${db.schema}:${prefix}`);return fn();});},
  };
}
