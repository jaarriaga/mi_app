import { createHash } from 'node:crypto';
import { createLoginSessions } from './login_session.js';
import { GestopagoError } from './gestopago_error.js';
import { PaymentError } from '../../paypal.js';

const digest = token => createHash('sha256').update(token).digest('hex');
export function createPostgresSessions({ database: db, sendCode, now = Date.now }) {
  const memory = { records: [], save() {} };
  const challenges = createLoginSessions({ store: memory, sendCode, now });
  async function forToken(token) {
    if (typeof token !== 'string' || !/^sga_[a-f0-9]{64}$/.test(token)) throw new GestopagoError(401,'SERVICES_UNAUTHORIZED');
    const row = await db.prepare('SELECT record FROM cloud_sessions WHERE token_hash=?').get(digest(token));
    return createLoginSessions({ store: { records: row ? [row.record] : [], save() {} }, now });
  }
  return {
    start: (...args) => challenges.start(...args),
    async verify(...args) {
      const result = challenges.verify(...args);
      const hash = digest(result.token), record = memory.records.find(row => row.tokenHash === hash);
      try { await db.transaction(async()=>{
        await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get(`sessions:${db.schema}`);
        await db.prepare("DELETE FROM cloud_sessions WHERE (record->>'expiresAt')::bigint<=?").run(now());
        if((await db.prepare('SELECT count(*) AS n FROM cloud_sessions').get()).n>=10000)throw new GestopagoError(503,'LOGIN_STORAGE_FAILED');
        await db.prepare('INSERT INTO cloud_sessions(token_hash,record) VALUES(?,?::jsonb)').run(hash,JSON.stringify(record));
      }); }
      finally { const i=memory.records.indexOf(record);if(i>=0)memory.records.splice(i,1); }
      return result;
    },
    async authorize(token) { return (await forToken(token)).authorize(token); },
    async authorizeDigital(token) { return (await forToken(token)).authorizeDigital(token); },
    async authorizeApp(token) { return (await forToken(token)).authorizeApp(token); },
    async revoke(token) {
      await this.authorize(token);
      await db.prepare('DELETE FROM cloud_sessions WHERE token_hash=?').run(digest(token));
    },
  };
}

// Single Render instance, plus a database version check: an old process cannot
// overwrite another process's newer payment proofs. Fail closed on uncertainty.
export function createPostgresCheckoutStore(db) {
  const records = {};
  let version, tail = Promise.resolve(), failed = false;
  return { records,
    async load() {
      await db.prepare("INSERT INTO cloud_documents(name,document) VALUES('physical-checkouts','{}'::jsonb) ON CONFLICT(name) DO NOTHING").run();
      const row = await db.prepare("SELECT document,version FROM cloud_documents WHERE name='physical-checkouts'").get();
      if (!row || !row.document || Array.isArray(row.document)) throw Error('CHECKOUT_STORAGE_INVALID');
      for (const key of Object.keys(records)) delete records[key];
      Object.assign(records,row.document); version=row.version;
    },
    save() {
      const snapshot=JSON.stringify(records);
      const save=tail.then(async()=>{
        if(failed||version===undefined)throw new PaymentError(503,'CHECKOUT_STORAGE_UNAVAILABLE');
        try{
          const result=await db.prepare("UPDATE cloud_documents SET document=?::jsonb,version=version+1 WHERE name='physical-checkouts' AND version=?").run(snapshot,version);
          if(result.changes!==1)throw Error();
          version++;
        }catch{failed=true;throw new PaymentError(503,'CHECKOUT_STORAGE_UNAVAILABLE');}
      });
      tail=save.catch(()=>{});return save;
    },
  };
}
