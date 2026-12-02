import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
const script = readFileSync(new URL('./postman/gestopago-demo-diagnostico-local.js', import.meta.url), 'utf8');

function fixture({ payload = {}, operation = true, url = 'http://127.0.0.1:1/diagnostico-local', vaultError = false,
  key = Buffer.alloc(32,7).toString('base64'), bodyMode = 'urlencoded', raw } = {}) {
  const values = { payload: { idProducto:582, idServicio:133, telefono:'5555555551',horaLocal:'20261111120000',upc:'TEST123',unidad:'083',...payload }, random:'123_rand' };
  const saved = raw ?? (operation ? JSON.stringify(values) : '');
  let skipped = false, output;
  const each = items => ({ each: fn => items.forEach(fn) });
  const secrets = { gp_demo_key:key,gp_demo_iv:Buffer.alloc(16,3).toString('base64'),gp_demo_token:'private-fixture-token' };
  const context = vm.createContext({ crypto:webcrypto,atob,btoa,TextEncoder,TextDecoder,
    console:{ info(label,json) { assert.equal(label,'GP_DIAGNOSTICO_LOCAL'); output=JSON.parse(json); } },
    pm:{ request:{ method:'POST',url:{toString:()=>url},auth:{type:'bearer'},
      body:{mode:bodyMode,urlencoded:each([{key:'random',value:'{{gp_random}}'},{key:'signed',value:'{{gp_signed}}'}])},
      headers:each([{key:'Content-Type',value:'application/x-www-form-urlencoded'}]) },
      collectionVariables:{ get:()=>saved,set(){assert.fail('Cannot mutate history');},unset(){assert.fail();} },
      vault:{async get(name){if(vaultError)throw Error('private-provider-error');return secrets[name];}},
      sendRequest(){assert.fail('No network');},execution:{skipRequest(){skipped=true;}} } });
  return { run:async()=>{await new vm.Script(`(async()=>{${script}\n})()`).runInContext(context);return{skipped,output,saved,secrets};} };
}
test('diagnostic skips sending, checks encrypted form locally and never prints secrets or changes history', async () => {
  const r=await fixture().run(); assert.equal(r.skipped,true);
  for(const k of ['bodySoloRandomSigned','variablesBodyCorrectas','jsonTieneSoloSeisCampos','horaLocal14Digitos','fechaCalendarioValida',
    'keyBase64De32Bytes','ivBase64De16Bytes','tokenSinPrefijoBearer','aesCbcRoundTripCorrecto','formConservaBase64']) assert.equal(r.output[k],true,k);
  const output=JSON.stringify(r.output);for(const value of Object.values(r.secrets))assert.equal(output.includes(value),false);
  assert.equal(output.includes('5555555551'),false);assert.equal(r.output.cuentaDemoVerificada,false);
});
test('diagnostic always skips for wrong URLs, missing/corrupt saved operation or unavailable Vault', async () => {
  for(const options of [{url:'https://gestopago.portalventas.net/sistema/service/sendTx.do'}, {operation:false}, {raw:'{bad'}, {vaultError:true}]) {
    const r=await fixture(options).run();assert.equal(r.skipped,true);assert.ok(r.output.errorLocal);assert.equal(JSON.stringify(r.output).includes('private-provider-error'),false);
  }
});
test('diagnostic detects wrong types, extra fields, invalid dates, keys and raw body without sending', async () => {
  for(const [options,check] of [[{payload:{idProducto:'582'}},'productoNumero582'],[{payload:{unidad:83}},'unidadTexto083'],
    [{payload:{extra:'private-value'}},'jsonTieneSoloSeisCampos'],[{payload:{horaLocal:'20260231120000'}},'fechaCalendarioValida'],
    [{key:Buffer.alloc(16).toString('base64')},'keyBase64De32Bytes'],[{bodyMode:'raw'},'bodyUrlEncoded']]) {
    const r=await fixture(options).run();assert.equal(r.skipped,true);assert.equal(r.output[check],false);
    assert.equal(JSON.stringify(r.output).includes('private-value'),false);
  }
});
