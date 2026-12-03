// Opt-in only. Uses a generated temporary schema and synthetic PayPal/email doubles.
// It never contacts payment/provider APIs or imports existing customer information.
import './block_provider_network.js';
import dotenv from 'dotenv';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.js';
import { createApplicationPool, createPostgresResources } from '../src/services/postgres_resources.js';
import { migratePostgresSchema, checkedSchema } from '../src/db/postgres_schema.js';
import { createPostgresSessions } from '../src/services/postgres_state.js';
import { publicNeonError } from '../src/db/neon_connection.js';
import { createCatalogUpdater } from '../src/services/gestopago_catalog_updater.js';
import { createPostgresDatabase } from '../src/db/async_database.js';
import { importSqliteSources } from '../src/db/postgres_import.js';
import { createPostgresTokenStore } from '../src/services/postgres_tokens.js';
import { tokenLifetime } from '../src/services/gestopago_token_store.js';

// This explicit opt-in checker restores the real DB URL after the unit-test guard.
// Provider HTTP remains blocked; only the generated Neon test schemas are written.
dotenv.config({path:fileURLToPath(new URL('../.env',import.meta.url)),override:true});
const schema=checkedSchema(`mi_app_test_${randomUUID().replaceAll('-','').slice(0,20)}`);
const importSchema=checkedSchema(`${schema}_import`);
const pool=createApplicationPool(),mails=[],providers=new Map();
let server,app,creates=0,captures=0,phase='schema';
async function stop(){
  if(server)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  server=null;if(app){await app.locals.stopDigital();await app.locals.closeCommerce();await app.locals.closeStorage();}app=null;
}
const paypal=async(path,options={})=>{
  if(path==='/v2/checkout/orders'){
    const id=`NEONFIXTURE${++creates}`;
    const value={...structuredClone(options.body),id,status:'APPROVED',links:[{rel:'approve',href:`https://www.sandbox.paypal.com/checkoutnow?token=${id}`}]};
    providers.set(id,value);return structuredClone(value);
  }
  const id=path.split('/')[4],value=providers.get(id);assert.ok(value,'synthetic provider order must exist');
  if(path.endsWith('/capture')){captures++;value.status='COMPLETED';value.purchase_units[0].payments={captures:[{id:`FIXTURECAPTURE${id}`,status:'COMPLETED',amount:value.purchase_units[0].amount}]};}
  return structuredClone(value);
};
async function boot(){
  const cloud=createPostgresResources({pool,schema});
  const sessions=createPostgresSessions({database:cloud.database,sendCode:async(email,code)=>{mails.push({email,code});}});
  app=createApp({cloud,loginSessions:sessions,paypal,publicBase:'http://localhost:3000',sandbox:true,
    commerceOptions:{admin:{email:'admin@example.com',password:'FixtureOperator984!'},sendCode:async(email,code)=>mails.push({email,code}),sendReceipt:async()=>{}},
    digitalOptions:{enabled:true,mode:'simulated',simulationCatalogForms:true,workerAutostart:false}});
  await app.locals.ready();server=app.listen(0,'127.0.0.1');await once(server,'listening');
  return {base:`http://127.0.0.1:${server.address().port}`,cloud};
}

try{
  await migratePostgresSchema(pool,schema);
  phase='startup';
  let {base,cloud}=await boot();
  // Opaque synthetic tokens only: verify isolation and durable locking without HTTP.
  phase='token-storage';
  const tokens=createPostgresTokenStore(cloud.database),obtainedAt=Date.now();
  const tokenRecord={token:'synthetic-provider-token',obtainedAt,expiresAt:obtainedAt+tokenLifetime,profile:'a'.repeat(64)};
  const anotherStore=createPostgresTokenStore(createPostgresDatabase(pool,schema));
  let tokenWrites=0;
  await Promise.all([tokens,anotherStore].map(store=>store.runExclusive(async()=>{
    if(!(await store.load()).token){await store.save(tokenRecord);tokenWrites++;}
  })));
  assert.equal(tokenWrites,1);
  assert.deepEqual(await anotherStore.load(),{...tokenRecord,rejected:false});
  assert.deepEqual(await createPostgresTokenStore(cloud.database,'GESTOPAGO_DEMO').load(),{});
  await anotherStore.reject(tokenRecord.token,tokenRecord.profile);
  assert.equal((await tokens.load()).rejected,true);
  const post=async(path,body={},token,extra={})=>{
    phase=path;
    const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`} : {}),...extra},body:JSON.stringify(body)});
    const data=await r.json();assert.ok(r.ok,`HTTP fixture ${path}: ${data.error||r.status}`);return data;
  };
  const registered=await post('/app/auth/register',{nombre:'Cliente de prueba',correo:'user@example.com',password:'FixtureUser123!'});
  const challenge=await post('/app/auth/login',{correo:'user@example.com',password:'FixtureUser123!'});
  const verified=await post('/auth/verify-code',{challengeId:challenge.challengeId,code:mails.at(-1).code});
  const token=verified.token;
  const adminChallenge=await post('/app/auth/login',{correo:'admin@example.com',password:'FixtureOperator984!'});
  const adminToken=(await post('/auth/verify-code',{challengeId:adminChallenge.challengeId,code:mails.at(-1).code})).token;
  const adminRpc=async(op,args={})=>(await post(`/app/rpc/${op}`,args,adminToken)).result;
  const addedProduct=await adminRpc('crearProducto',{nombre:'Producto sintético adicional',descripcion:'Solo prueba temporal',precio:25,stock:3,imagen:''});
  assert.ok(addedProduct>6);
  await adminRpc('actualizarProducto',{id:addedProduct,nombre:'Producto sintético actualizado',descripcion:'Solo prueba temporal',precio:30,stock:2,imagen:''});
  assert.equal((await adminRpc('obtenerProductoPorId',{id:addedProduct})).stock,2);
  const rpc=async(op,args={})=>(await post(`/app/rpc/${op}`,args,token)).result;
  const products=await rpc('obtenerProductos');assert.ok(products.length);
  await rpc('agregarAlCarrito',{productoId:products[0].id,cantidad:1});
  const cart=await rpc('obtenerCarrito');assert.equal(cart.length,1);
  const amount=Number(cart[0].precio).toFixed(2),signature=`${cart[0].producto_id}:1:${Math.round(cart[0].precio*100)}`;
  const checkout=randomUUID(),checkoutHeaders={'X-Checkout-Token':'f'.repeat(64)};
  const provider=await post('/paypal/create-order',{checkoutId:checkout,amount,currency:'MXN'},token,checkoutHeaders);
  const payment=await post('/paypal/capture-order',{checkoutId:checkout,orderId:provider.orderId},token,checkoutHeaders);
  const orderInput={orderId:provider.orderId,captureId:payment.captureId,firmaCarritoEsperada:signature,latitud:21,longitud:-100};
  const orderId=await rpc('crearPedidoDesdeCarrito',orderInput);
  assert.equal(await rpc('crearPedidoDesdeCarrito',orderInput),orderId);
  assert.equal((await rpc('obtenerPedidos'))[0].paypal_capture_id,payment.captureId);
  const snapshot=await cloud.catalogStore.readSnapshot();assert.equal(snapshot.products.length,901);
  const p=snapshot.products.find(p=>p.idProducto===582);assert.ok(p);
  const digital=await post('/digital-orders',{productId:p.idProducto,application:{telefono:'5555555551'}},token,{'Idempotency-Key':randomUUID()});
  await post(`/digital-orders/${digital.id}/paypal-order`,{},token);
  await post(`/digital-orders/${digital.id}/confirm-payment`,{},token);
  await app.locals.tickDigital();
  let r=await fetch(`${base}/digital-orders/${digital.id}`,{headers:{Authorization:`Bearer ${token}`}});let receipt=await r.json();
  assert.equal(receipt.state,'MANUAL_REVIEW');assert.equal(receipt.paymentStatus,'COMPLETED');assert.ok(receipt.captureId);
  assert.equal(receipt.transactionId,null);assert.equal(receipt.authorization,null);
  assert.match(receipt.receipt.testAuthorization,/^[1-9][0-9]{9}$/);
  assert.equal(receipt.receipt.legend,p.legend);
  const receiptSnapshot=JSON.parse((await cloud.database.prepare('SELECT product_json FROM digital_orders WHERE id=?').get(digital.id)).product_json).receiptPresentation;
  assert.deepEqual(receiptSnapshot,receipt.receipt);
  const noCalls={async getCatalog(){assert.fail('disabled updater cannot contact Gestopago');}};
  const disabled=createCatalogUpdater({store:cloud.catalogStore,client:noCalls,enabled:false});assert.equal((await disabled.runOnce()).state,'DISABLED');
  const reserved=await Promise.all([cloud.catalogStore.reserve(Date.now(),'America/Mexico_City'),createPostgresResources({pool,schema}).catalogStore.reserve(Date.now(),'America/Mexico_City')]);
  assert.equal(reserved.filter(Boolean).length,1);
  const before=snapshot.fetchedAt;
  await stop();({base,cloud}=await boot());
  r=await fetch(`${base}/app/profile`,{headers:{Authorization:`Bearer ${token}`}});assert.equal(r.status,200);assert.equal((await r.json()).id,registered.id);
  r=await fetch(`${base}/digital-orders?filter=incidents`,{headers:{Authorization:`Bearer ${token}`}});const history=await r.json();assert.equal(history.orders[0].id,digital.id);assert.equal(history.orders[0].captureId,receipt.captureId);
  assert.deepEqual(history.orders[0].receipt,receipt.receipt);
  assert.equal((await cloud.catalogStore.readSnapshot()).fetchedAt,before);
  assert.equal(captures,2);
  phase='synthetic-import';
  await migratePostgresSchema(pool,importSchema);
  const importDb=createPostgresDatabase(pool,importSchema);
  const source={tables:{app_users:[{id:42,subject:'c'.repeat(64),nombre:'Fuente sintética',desc:'',correo:'import@example.com',password_hash:'0'.repeat(32)+':'+ '0'.repeat(64),role_id:2,auth_version:1,createdAT:'2026-01-01 00:00:00'}]},sessions:[],checkouts:{},tokens:{},digest:'d'.repeat(64)};
  const broken=structuredClone(source);broken.tables.app_cart=[{id:1,usuario_id:999,producto_id:999,cantidad:1}];
  await assert.rejects(importSqliteSources(importDb,broken));
  assert.equal((await importDb.prepare('SELECT count(*) AS n FROM app_users').get()).n,0);
  assert.equal((await importSqliteSources(importDb,source)).changed,true);
  assert.equal((await importSqliteSources(importDb,source)).changed,false);
  assert.equal((await importDb.prepare('SELECT id FROM app_users').get()).id,42);
  const newId=Number((await importDb.prepare('INSERT INTO app_users(subject,nombre,correo,password_hash,role_id) VALUES(?,?,?,?,?)').run('e'.repeat(64),'Nuevo','new@example.com','synthetic-hash',2)).lastInsertRowid);assert.equal(newId,43);
  await assert.rejects(importSqliteSources(importDb,{...source,digest:'f'.repeat(64)}));
  console.log(JSON.stringify({ok:true,syntheticPayments:true,realProviderRequests:0,checks:['password-and-otp','admin-products','cart','verified-payment-linkage','order-idempotency','digital-paid-incident','catalog-901','catalog-concurrency','session-after-restart','digital-history-after-restart','import-rollback','import-idempotency','preserved-ids-and-sequences','refuse-overwrite','token-durability-lock-and-profile-isolation']}));
}catch(error){console.error(JSON.stringify({ok:false,error:publicNeonError(error),checkFailure:error.name==='AssertionError',phase,position:Number(error.position)||null,diagnostic:/^[A-Z0-9_]+$/.test(error.code||'')?error.code:null}));process.exitCode=1;}
finally{
  try{await stop();}finally{
    // Only this invocation's generated test schema is eligible for cleanup.
    if(!/^mi_app_test_[a-f0-9]{20}$/.test(schema))throw Error('TEST_SCHEMA_CLEANUP_REFUSED');
    if(importSchema!==`${schema}_import`)throw Error('TEST_SCHEMA_CLEANUP_REFUSED');
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.query(`DROP SCHEMA IF EXISTS "${importSchema}" CASCADE`);await pool.end();
  }
}
