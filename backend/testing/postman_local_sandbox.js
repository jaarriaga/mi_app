import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';

export const validationScript = readFileSync(new URL('../postman/gestopago-demo-prerequest.js', import.meta.url), 'utf8');
export const preparationScript = readFileSync(new URL('../postman/gestopago-demo-prepare.js', import.meta.url), 'utf8');
export const testNow = Date.parse('2026-11-18T18:30:05.123Z');
export const testPayload = () => ({ idProducto:582,idServicio:133,telefono:'5555555551',horaLocal:'20261118123005',upc:'AUDITONLY01',unidad:'083' });
export const testOperation = () => ({ random:'123_rand',payload:testPayload() });

// No real collection, Vault, credentials or transport. Writes are restricted to in-memory Maps.
export function postmanSandbox({ operation = JSON.stringify(testOperation()), key, iv, vaultError = false, clock = testNow } = {}) {
  const secrets = new Map([['gp_demo_key',key ?? Buffer.alloc(32,7).toString('base64')],['gp_demo_iv',iv ?? Buffer.alloc(16,3).toString('base64')]]);
  const saved = new Map(operation === undefined ? [] : [['gp_demo_operation',operation]]);
  const variables = new Map(), writes = [], logs = [];
  let now = clock, skipped = false, vaultReads = 0;
  const request = { method:'POST',url:{toString:()=>request.urlValue},
    urlValue:'https://gestopago.portalventas.net/sistema/service/sendTx.do',
    body:{mode:'urlencoded',urlencoded:{each:fn=>request.fields.forEach(fn)}},
    fields:[{key:'random',value:'{{gp_random}}'},{key:'signed',value:'{{gp_signed}}'}] };
  class FakeDate extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} }
  const context = vm.createContext({Date:FakeDate,crypto:{subtle:webcrypto.subtle,getRandomValues(bytes){bytes.set([1,2,3,4,5,6,7]);return bytes;}},atob,btoa,TextEncoder,
    console:Object.fromEntries(['info','warn','error'].map(level=>[level,(...args)=>logs.push({level,args})])),
    fetch(){assert.fail('External HTTP prohibited');},
    pm:{request,variables:{get:k=>variables.get(k),set:(k,v)=>variables.set(k,v),unset:k=>variables.delete(k)},
      collectionVariables:{get:k=>saved.get(k),set(k,v){assert.notEqual(k,'gp_demo_operation','Never overwrite original operation');writes.push(k);saved.set(k,v);},
        unset(){assert.fail('Never delete persistent history');}},
      vault:{async get(k){vaultReads++;if(vaultError)throw Error('private-synthetic-vault-error');return secrets.get(k);}},
      execution:{skipRequest(){skipped=true;}},sendRequest(){assert.fail('No transaction request allowed in tests');}}});
  async function run(source, prepared=false){
    skipped=false;
    await new vm.Script(`(async()=>{${prepared?'const GP_DEMO_PREPARED_SOURCE=true;':''}\n${source}\n})()`).runInContext(context);
    return {skipped,variables,saved,writes,logs};
  }
  return {saved,variables,writes,logs,secrets,request,get vaultReads(){return vaultReads;},setClock:t=>now=t,
    validate:prepared=>run(validationScript,prepared),prepare:()=>run(preparationScript),
    authorizePreparation(){saved.set('gp_demo_prepare_authorized','true');saved.set('gp_demo_previous_result_resolved','true');request.urlValue='http://127.0.0.1:1/preparar-demo';},
    authorizeSend(){saved.set('gp_demo_send_authorized','true');request.urlValue='https://gestopago.portalventas.net/sistema/service/sendTx.do';},
    error:()=>logs.filter(l=>l.level==='error').at(-1)?.args[1] };
}
