import { readFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { catalogDay, catalogAttemptWindow, catalogLocalDay, validateSnapshot } from './gestopago_catalog.js';
import { GestopagoError } from '../services/gestopago_error.js';

const fail=()=>{throw new GestopagoError(503,'GESTOPAGO_STORAGE_FAILED');};
const validTime=t=>Number.isSafeInteger(t)&&t>=0&&t<=8640000000000000-catalogDay;
export function createPostgresCatalogStore(db) {
  const lock=()=>db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get(`catalog:${db.schema}`);
  async function nextAllowedAt(){
    const last=(await db.prepare(`SELECT MAX(GREATEST(reserved_at,COALESCE(dispatched_at,0),COALESCE(finished_at,reserved_at+${catalogAttemptWindow}))) AS at FROM catalog_attempts`).get()).at;
    const snapshot=(await db.prepare('SELECT MAX(fetched_at) AS at FROM catalog_snapshots').get()).at;
    const legacy=(await db.prepare('SELECT legacy_retry_at FROM catalog_import WHERE id=1').get())?.legacy_retry_at||0;
    return Math.max(last===null?0:last+catalogDay,snapshot===null?0:snapshot+catalogDay,legacy);
  }
  return {
    async seed(file=new URL('../db/gestopago-catalog.seed.json',import.meta.url)){
      return db.transaction(async()=>{
        await lock();
        if(await db.prepare('SELECT 1 FROM catalog_import WHERE id=1').get())return;
        const raw=readFileSync(file,'utf8'),data=JSON.parse(raw);
        if(Object.keys(data).some(k=>!['snapshot','attempts','retryAt'].includes(k))||!Array.isArray(data.attempts)||data.attempts.some(t=>!validTime(t)))fail();
        if(data.snapshot){validateSnapshot(data.snapshot);await db.prepare("INSERT INTO catalog_snapshots(fetched_at,snapshot_json,origin) VALUES(?,?,'legacy')").run(data.snapshot.fetchedAtMs,JSON.stringify(data.snapshot));}
        for(const at of data.attempts)await db.prepare("INSERT INTO catalog_attempts(id,origin,reserved_at,finished_at,local_day,timezone,state,error_code) VALUES(?,'legacy',?,?,?,'UTC','IMPORTED','LEGACY_RESULT_UNKNOWN')").run(randomUUID(),at,at,catalogLocalDay(at,'UTC'));
        await db.prepare('INSERT INTO catalog_import(id,imported_at,source_sha256,legacy_retry_at) VALUES(1,?,?,?)').run(Date.now(),createHash('sha256').update(raw).digest('hex'),data.retryAt||0);
      });
    },
    async readSnapshot(){const r=await db.prepare('SELECT snapshot_json FROM catalog_snapshots ORDER BY id DESC LIMIT 1').get();return r?JSON.parse(r.snapshot_json):null;},
    async status(){return {nextAllowedAt:await nextAllowedAt(),attempts:(await db.prepare('SELECT count(*) AS n FROM catalog_attempts').get()).n,lastAttempt:await db.prepare('SELECT * FROM catalog_attempts ORDER BY reserved_at DESC,id DESC LIMIT 1').get()||null};},
    async reserve(time,timezone){
      if(!validTime(time))fail();const day=catalogLocalDay(time,timezone);
      return db.transaction(async()=>{await lock();if(time<await nextAllowedAt())return null;
        const old=await db.prepare('SELECT reserved_at FROM catalog_attempts ORDER BY reserved_at DESC LIMIT 1').get();
        if(old&&catalogLocalDay(old.reserved_at,timezone)===day)return null;
        if(await db.prepare("SELECT 1 FROM catalog_attempts WHERE origin='automatic' AND local_day=?").get(day))return null;
        await db.prepare("UPDATE catalog_attempts SET state='UNCERTAIN',error_code='CATALOG_PROCESS_INTERRUPTED' WHERE state IN ('RESERVED','SENT')").run();
        const id=randomUUID();await db.prepare("INSERT INTO catalog_attempts(id,origin,reserved_at,local_day,timezone,state) VALUES(?,'automatic',?,?,?,'RESERVED')").run(id,time,day,timezone);return id;});
    },
    async markDispatched(id,time){return db.transaction(async()=>{
      const a=await db.prepare('SELECT * FROM catalog_attempts WHERE id=? FOR UPDATE').get(id);
      if(!a||a.state!=='RESERVED'||time<a.reserved_at||time>=a.reserved_at+catalogAttemptWindow)throw new GestopagoError(503,'CATALOG_RESERVATION_EXPIRED');
      await db.prepare("UPDATE catalog_attempts SET state='SENT',dispatched_at=? WHERE id=?").run(time,id);
    });},
    async finish(id,time,{snapshot=null,httpStatus=null,providerCode=null,errorCode=null}={}){
      if(!validTime(time)||(httpStatus!==null&&(!Number.isInteger(httpStatus)||httpStatus<100||httpStatus>599))||(providerCode!==null&&!/^\d{2}$/.test(providerCode))||(errorCode!==null&&!/^[A-Z][A-Z0-9_]{0,79}$/.test(errorCode)))fail();
      if(snapshot)validateSnapshot(snapshot);
      return db.transaction(async()=>{
        const a=await db.prepare('SELECT * FROM catalog_attempts WHERE id=? FOR UPDATE').get(id);
        if(!a||!['RESERVED','SENT'].includes(a.state)||time<a.reserved_at)fail();
        if(snapshot&&(a.state!=='SENT'||!snapshot.complete||snapshot.stale))fail();
        if(snapshot)await db.prepare("INSERT INTO catalog_snapshots(fetched_at,snapshot_json,origin,attempt_id) VALUES(?,?,'remote',?)").run(snapshot.fetchedAtMs,JSON.stringify(snapshot),id);
        const state=snapshot?'SUCCEEDED':a.state==='SENT'&&(!httpStatus||(errorCode==='INVALID_CATALOG'&&(!providerCode||providerCode==='01')))?'UNCERTAIN':'FAILED';
        await db.prepare('UPDATE catalog_attempts SET state=?,finished_at=?,http_status=?,provider_code=?,error_code=? WHERE id=?').run(state,time,httpStatus,providerCode,errorCode,id);
      });
    },
    attempts:()=>db.prepare('SELECT * FROM catalog_attempts ORDER BY reserved_at,id').all(),
    close(){},
  };
}
