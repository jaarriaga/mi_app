import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { asyncDatabase, postgresSql, createPostgresDatabase } from './src/db/async_database.js';

test('SQLite async queue rolls back all writes and isolates concurrent readers',async()=>{
  const raw=new DatabaseSync(':memory:');raw.exec('CREATE TABLE values_fixture(id INTEGER PRIMARY KEY,value TEXT)');
  const db=asyncDatabase(raw);let enter,release;
  const entered=new Promise(r=>enter=r),wait=new Promise(r=>release=r);
  const writing=db.transaction(async()=>{await db.prepare('INSERT INTO values_fixture VALUES(?,?)').run(1,'temporary');enter();await wait;throw Error('rollback fixture');});
  const rejected=assert.rejects(writing,/rollback fixture/);
  await entered;const reading=db.prepare('SELECT * FROM values_fixture').all();release();await rejected;
  assert.deepEqual(await reading,[]);raw.close();
});

test('PostgreSQL translation preserves string literals and parameterizes values',()=>{
  const source="INSERT OR IGNORE INTO digital_jobs(order_id,kind,state,due_at) VALUES(?,'FULFILL','READY',?)";
  assert.equal(postgresSql(source,'mi_app_test',true),'INSERT INTO "mi_app_test"."digital_jobs"(order_id,kind,state,due_at) VALUES($1,\'FULFILL\',\'READY\',$2) ON CONFLICT DO NOTHING RETURNING id');
  assert.equal(postgresSql("SELECT '?' AS label,createdAT FROM app_users WHERE correo=?"),'SELECT \'?\' AS label,"createdAT" FROM "mi_app"."app_users" WHERE correo=$1');
  assert.throws(()=>postgresSql('SELECT 1','bad.schema'));
});

test('PostgreSQL transaction uses one client, rolls back and releases on error',async()=>{
  const calls=[];let released=false;
  const client={async query(sql,args){calls.push({sql,args});return {rows:[],rowCount:1};},release(){released=true;}};
  const db=createPostgresDatabase({async connect(){return client;},query(){assert.fail('transaction must use its leased client');}});
  await assert.rejects(db.transaction(async()=>{await db.prepare('UPDATE app_cart SET cantidad=? WHERE id=?').run(3,7);throw Error('fixture');}));
  assert.equal(calls[0].sql,'BEGIN');assert.equal(calls[1].sql,'UPDATE "mi_app"."app_cart" SET cantidad=$1 WHERE id=$2');
  assert.equal(calls.at(-1).sql,'ROLLBACK');assert.equal(released,true);
});
