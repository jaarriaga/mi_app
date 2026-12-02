import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTransactionXml } from './src/services/gestopago_transaction_xml.js';

for(const code of ['01','03','04']) {
  test(`synthetic XML ${code} preserves code as text without claiming a real supplier response`, () => {
    const xml=readFileSync(new URL(`./test/fixtures/gestopago-synthetic-${code}.xml`,import.meta.url),'utf8');
    assert.ok(xml.includes('FIXTURE SINTETICO'));
    const parsed=parseTransactionXml(xml);assert.equal(parsed.code,code);assert.ok(parsed.message);
    if(code==='01') {
      assert.equal(parsed.transactionId,'TESTTX0001');assert.equal(parsed.authorization,'TESTAUTH0001');assert.equal(parsed.amount,'10.00');
    } else {
      assert.equal(parsed.transactionId,null);assert.equal(parsed.authorization,'-1');assert.equal(parsed.amount,null);
    }
  });
}
