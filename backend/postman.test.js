import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encryptGestopago } from './src/services/gestopago_crypto.js';
import { postmanSandbox, testOperation, testPayload, testNow, validationScript, preparationScript } from './testing/postman_local_sandbox.js';

function assertHistory(f, original) { assert.equal(f.saved.get('gp_demo_operation'),original); assert.ok(!f.writes.includes('gp_demo_operation')); }
async function blocked(operation, expected, options={}) {
  const original=typeof operation==='string'?operation:JSON.stringify(operation), f=postmanSandbox({operation:original,...options});
  f.variables.set('gp_signed','stale'); const r=await f.validate();
  assert.equal(r.skipped,true);assert.equal(f.variables.has('gp_signed'),false);assert.equal(f.error(),expected);assertHistory(f,original);return f;
}

test('saved operation encrypts identically to backend but never dispatches or writes history', async () => {
  for(const seed of [0,7,255]) {
    const original=JSON.stringify(testOperation(),null,2), f=postmanSandbox({operation:original,key:Buffer.alloc(32,seed).toString('base64')});
    const r=await f.validate();assert.equal(r.skipped,true);
    const expected=encryptGestopago(testPayload(),{keyBase64:f.secrets.get('gp_demo_key'),ivBase64:f.secrets.get('gp_demo_iv')});
    assert.ok(f.variables.get('gp_signed')===expected,'AES-CBC result must match backend');
    assert.equal(f.variables.get('gp_random'),'123_rand');assertHistory(f,original);assert.equal(f.writes.length,0);
    assert.equal(JSON.stringify(f.logs).includes(expected),false);
  }
});

test('same exact payload key order is preserved without normalizing or overwriting saved JSON', async () => {
  const operation=testOperation();operation.payload=Object.fromEntries(Object.entries(operation.payload).reverse());
  const original=JSON.stringify(operation,null,2),f=postmanSandbox({operation:original});await f.validate();
  assert.ok(f.variables.get('gp_signed')===encryptGestopago(operation.payload,{keyBase64:f.secrets.get('gp_demo_key'),ivBase64:f.secrets.get('gp_demo_iv')}));
  const first=f.variables.get('gp_signed');await f.validate();assert.ok(first===f.variables.get('gp_signed'));assertHistory(f,original);
});

test('payload requires exactly six own fields, no omissions, arrays or additions', async () => {
  for(const payload of [null,[],{...testPayload(),extra:'private-value'},Object.fromEntries(Object.entries(testPayload()).filter(([k])=>k!=='horaLocal'))]) {
    await blocked({...testOperation(),payload},'PAYLOAD_REQUIERE_SEIS_CAMPOS');
  }
});

test('horaLocal and upc must be strings; identifiers, phone and unit retain documented types', async () => {
  for(const [field,value,error] of [['horaLocal',20261118123005,'HORA_LOCAL_DEBE_SER_STRING_14_DIGITOS'],
    ['upc',123,'UPC_DEBE_SER_STRING_ALFANUMERICO_3_A_15'],['idProducto','582','CASO_DEMO_NO_PERMITIDO'],
    ['idServicio','133','CASO_DEMO_NO_PERMITIDO'],['telefono',5555555551,'CASO_DEMO_NO_PERMITIDO'],['unidad',83,'CASO_DEMO_NO_PERMITIDO']]) {
    await blocked({...testOperation(),payload:{...testPayload(),[field]:value}},error);
  }
});

test('strict Gregorian calendar rejects impossible days, leap-year errors and invalid clock fields', async () => {
  for(const horaLocal of ['00000101000000','20260229000000','21000229000000','20260431000000','20260001000000','20261301000000',
    '20260100000000','20260101240000','20260101006000','20260101000060']) {
    await blocked({...testOperation(),payload:{...testPayload(),horaLocal}},'FECHA_U_HORA_INEXISTENTE');
  }
  for(const horaLocal of ['20000229000000','20240229235959','20261118123005','00010101000000']) {
    const f=postmanSandbox({operation:JSON.stringify({...testOperation(),payload:{...testPayload(),horaLocal}})});
    const r=await f.validate();assert.equal(r.skipped,true);assert.equal(f.error(),undefined);assert.ok(f.variables.has('gp_signed'));
  }
});

test('random exactly follows the current DEMO millisecond pattern', async () => {
  for(const random of [123,'','random','1000_rand','00_rand','-1_rand','123_RAND',' 1_rand','1_rand\n']) await blocked({...testOperation(),random},'RANDOM_INVALIDO');
  for(const random of ['0_rand','1_rand','999_rand']) {
    const f=postmanSandbox({operation:JSON.stringify({...testOperation(),random})});await f.validate();assert.equal(f.variables.get('gp_random'),random);
  }
});

test('upc follows the current DEMO alphanumeric 3 to 15 character restriction', async () => {
  for(const upc of ['AA','A'.repeat(16),'ABC_DEF','AB C','\u00e1BC']) await blocked({...testOperation(),payload:{...testPayload(),upc}},'UPC_DEBE_SER_STRING_ALFANUMERICO_3_A_15');
  for(const upc of ['ABC','A'.repeat(15)]) {
    const f=postmanSandbox({operation:JSON.stringify({...testOperation(),payload:{...testPayload(),upc}})});await f.validate();assert.equal(f.error(),undefined);
  }
});

test('key must be canonical standard Base64 and exactly 32 bytes, including padding bits', async () => {
  const canonical=Buffer.alloc(32).toString('base64');
  for(const key of ['',canonical.trimEnd()+' ',canonical+'\n',canonical.replace(/=$/,''),canonical.replace(/A=$/,'B='),
    Buffer.alloc(16).toString('base64'),Buffer.alloc(33).toString('base64'),Buffer.alloc(32,255).toString('base64').replaceAll('/','_')]) {
    await blocked(testOperation(),'KEY_BASE64_CANONICO_32_BYTES_REQUERIDO',{key});
  }
});

test('iv must be canonical standard Base64 and exactly 16 bytes', async () => {
  const canonical=Buffer.alloc(16).toString('base64');
  for(const iv of ['',canonical+' ',canonical.replace(/==$/,''),canonical.replace(/AA==$/,'AB=='),Buffer.alloc(15).toString('base64'),Buffer.alloc(17).toString('base64')]) {
    await blocked(testOperation(),'IV_BASE64_CANONICO_16_BYTES_REQUERIDO',{iv});
  }
});

test('missing/corrupt old operation never creates a replacement or reveals Vault errors', async () => {
  await blocked('','OPERACION_AUSENTE_O_INVALIDA');await blocked('{bad','OPERACION_NO_ES_JSON');
  const f=await blocked(testOperation(),'VAULT_O_CIFRADO_NO_DISPONIBLE',{vaultError:true});
  assert.equal(JSON.stringify(f.logs).includes('private-synthetic-vault-error'),false);
});

test('old operation warns without changing random, UPC, time, history or authorizing send', async () => {
  const original=JSON.stringify(testOperation()),f=postmanSandbox({operation:original,clock:testNow+86400000});
  f.saved.set('gp_demo_send_authorized','true');const r=await f.validate();
  assert.equal(r.skipped,true);assert.ok(f.logs.some(l=>l.level==='warn'&&l.args[0].startsWith('GP_DEMO_OPERACION_ANTIGUA')));
  assertHistory(f,original);assert.equal(f.writes.length,0);assert.equal(f.saved.get('gp_demo_send_authorized'),'true');
});

test('form encoding round trip preserves plus, slash and equals without pre-encoding Base64', async () => {
  const f=postmanSandbox();await f.validate();const signed=f.variables.get('gp_signed');
  assert.ok(['+','/','='].every(c=>signed.includes(c)));
  const form=new URLSearchParams({random:f.variables.get('gp_random'),signed}).toString();
  assert.ok(['%2B','%2F','%3D'].every(c=>form.includes(c)));assert.ok(new URLSearchParams(form).get('signed')===signed);
});

test('local preparation requires independent authorization and a resolved/no-previous-operation declaration', async () => {
  const f=postmanSandbox(),original=f.saved.get('gp_demo_operation');f.request.urlValue='http://127.0.0.1:1/preparar-demo';
  assert.equal((await f.prepare()).skipped,true);assert.equal(f.error(),'FALTA_AUTORIZACION_PARA_PREPARAR');
  f.saved.set('gp_demo_prepare_authorized','true');await f.prepare();assert.equal(f.error(),'OPERACION_ANTERIOR_SIN_RESULTADO_CONFIRMADO');
  assertHistory(f,original);assert.equal(f.writes.length,0);assert.equal(f.vaultReads,0);
});

test('preparation stores a different immutable operation and never sends or changes original', async () => {
  const f=postmanSandbox(),original=f.saved.get('gp_demo_operation');f.authorizePreparation();
  const r=await f.prepare();assert.equal(r.skipped,true);assertHistory(f,original);assert.equal(f.vaultReads,0);
  const raw=f.saved.get('gp_demo_prepared_operation'),op=JSON.parse(raw);
  assert.equal(Object.keys(op.payload).length,6);assert.match(op.payload.upc,/^D[0-9a-f]{14}$/);
  assert.equal(op.payload.horaLocal,'20261118123005');assert.equal(op.random,'123_rand');assert.equal(op.createdAtUtc,new Date(testNow).toISOString());
  assert.equal(f.saved.get('gp_demo_prepare_authorized'),'false');assert.equal(f.saved.get('gp_demo_send_authorized'),'false');
  f.authorizePreparation();await f.prepare();assert.equal(f.error(),'PREPARACION_EXISTENTE_CONSERVADA');
  assert.equal(f.saved.get('gp_demo_prepared_operation'),raw);assertHistory(f,original);
});

test('preparation blocks invalid timezones and wrong destinations without writes', async () => {
  for(const mode of ['zone','url']) {
    const f=postmanSandbox();f.authorizePreparation();
    if(mode==='zone')f.saved.set('gp_demo_timezone','Invalid/Zone');else f.request.urlValue='https://gestopago.portalventas.net/sistema/service/sendTx.do';
    assert.equal((await f.prepare()).skipped,true);assert.equal(f.writes.length,0);assert.equal(f.vaultReads,0);
  }
});

test('prepared validation defaults to skip; explicit send marks once locally without using a transport', async () => {
  const f=postmanSandbox(),original=f.saved.get('gp_demo_operation');f.authorizePreparation();await f.prepare();
  assert.equal((await f.validate(true)).skipped,true);assertHistory(f,original);
  f.authorizeSend();const first=await f.validate(true);
  // This only checks the pre-request decision in a VM: there is no HTTP transport.
  assert.equal(first.skipped,false);assert.equal(f.saved.get('gp_demo_send_authorized'),'false');
  const op=JSON.parse(f.saved.get('gp_demo_prepared_operation'));
  assert.equal(f.saved.get(`gp_demo_attempted_${op.payload.upc}`),'true');
  assert.ok(f.variables.get('gp_signed')===encryptGestopago(op.payload,{keyBase64:f.secrets.get('gp_demo_key'),ivBase64:f.secrets.get('gp_demo_iv')}));
  f.authorizeSend();assert.equal((await f.validate(true)).skipped,true);assert.equal(f.error(),'OPERACION_YA_MARCADA_NO_REENVIAR');assertHistory(f,original);
});

test('old or inconsistent prepared operation cannot authorize remote send and remains intact', async () => {
  for(const mode of ['old','inconsistent']) {
    const f=postmanSandbox();f.authorizePreparation();await f.prepare();
    if(mode==='old')f.setClock(testNow+86400000);else {
      const op=JSON.parse(f.saved.get('gp_demo_prepared_operation'));op.payload.horaLocal='20261117123005';f.saved.set('gp_demo_prepared_operation',JSON.stringify(op));
    }
    const raw=f.saved.get('gp_demo_prepared_operation');f.authorizeSend();const r=await f.validate(true);
    assert.equal(r.skipped,true);assert.equal(f.error(),mode==='old'?'PREPARACION_ANTIGUA_NO_ENVIABLE':'FECHA_PREPARADA_INCONSISTENTE');
    assert.equal(f.saved.get('gp_demo_prepared_operation'),raw);assert.ok(!f.writes.some(k=>k.startsWith('gp_demo_attempted_')));
  }
});

test('exported scripts match source files and start with all permissions disabled', () => {
  const collection=JSON.parse(readFileSync(new URL('./postman/Gestopago-Demo.postman_collection.json',import.meta.url),'utf8'));
  assert.deepEqual(collection.item[0].event[0].script.exec,validationScript.split(/\r?\n/));
  assert.deepEqual(collection.item[1].event[0].script.exec,preparationScript.split(/\r?\n/));
  assert.deepEqual(collection.item[2].event[0].script.exec,['const GP_DEMO_PREPARED_SOURCE = true;',...validationScript.split(/\r?\n/)]);
  for(const v of collection.variable.filter(v=>v.key.endsWith('authorized')||v.key.endsWith('resolved')))assert.equal(v.value,'false');
  for(const i of [0,2]){const r=collection.item[i].request;assert.equal(r.method,'POST');assert.equal(r.body.mode,'urlencoded');assert.equal(r.auth.bearer[0].value,'{{vault:gp_demo_token}}');}
  assert.equal(collection.variable.find(v=>v.key==='gp_demo_operation').value,'');
  assert.ok(!/collectionVariables\.(?:set|unset)\(['"]gp_demo_operation['"]/.test(validationScript+preparationScript));
});
