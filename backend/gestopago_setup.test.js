import test from 'node:test';
import assert from 'node:assert/strict';
import { gestopagoSetupStatus } from './src/services/gestopago_setup.js';
import { isExpiredGestopagoResponse } from './src/services/gestopago_client.js';
import { nextConfirmationAt, maxConfirmationAttempts } from './src/services/gestopago_confirmation_policy.js';

const config = () => ({
  GESTOPAGO_TX_MODE: 'demo', DIGITAL_ORDERS_ENABLED: 'true',
  GESTOPAGO_DEMO_CONFIRMED: 'true', GESTOPAGO_DEMO_BASE_URL: 'https://gestopago.portalventas.net/sistema',
  GESTOPAGO_DEMO_DISTRIBUIDOR_ID: 'private-fixture-distributor', GESTOPAGO_DEMO_CODIGO_DISPOSITIVO: 'private-fixture-device',
  GESTOPAGO_DEMO_PASSWORD: 'private-fixture-password', GESTOPAGO_DEMO_UNIDAD: '083', GESTOPAGO_DEMO_TIMEZONE: 'America/Mexico_City',
  GESTOPAGO_DEMO_AES_KEY_BASE64: Buffer.alloc(32, 1).toString('base64'),
  GESTOPAGO_DEMO_AES_IV_BASE64: Buffer.alloc(16, 2).toString('base64'),
  GESTOPAGO_DEMO_AUDIT_KEY_BASE64: Buffer.alloc(32, 3).toString('base64'),
});

test('offline doctor identifies missing configuration without mutating or disclosing secrets', () => {
  const env = config(), before = JSON.stringify(env), status = gestopagoSetupStatus(env);
  assert.equal(status.profileValid, true); assert.equal(status.remoteConnectionVerified, false);
  assert.equal(status.apiKeyConfigured, false); assert.equal(JSON.stringify(env), before);
  const publicResult = JSON.stringify(status);
  for (const name of ['PASSWORD','DISTRIBUIDOR_ID','CODIGO_DISPOSITIVO','AES_KEY_BASE64','AES_IV_BASE64','AUDIT_KEY_BASE64']) {
    assert.equal(publicResult.includes(env[`GESTOPAGO_DEMO_${name}`]), false);
  }
  delete env.GESTOPAGO_DEMO_CONFIRMED; delete env.GESTOPAGO_DEMO_BASE_URL;
  const missing = gestopagoSetupStatus(env);
  assert.deepEqual(missing.checks.filter(c => !c.ok).map(c => c.key), ['GESTOPAGO_DEMO_CONFIRMED','GESTOPAGO_DEMO_BASE_URL']);
});

test('offline doctor blocks production, malformed keys and invalid zones with no credential fallback', () => {
  for (const override of [{ PAYPAL_BASE_URL: 'https://api-m.paypal.com' }, { GESTOPAGO_DEMO_AES_KEY_BASE64: 'invalid' },
    { GESTOPAGO_DEMO_BASE_URL: 'https://other.invalid' }, { GESTOPAGO_DEMO_TIMEZONE: 'invalid/zone' },
    { GESTOPAGO_DEMO_PASSWORD: '', GESTOPAGO_PASSWORD: 'must-not-fallback' }]) {
    assert.equal(gestopagoSetupStatus({ ...config(), ...override }).profileValid, false);
  }
});

test('only documented explicit JSON classifies token expiration', () => {
  assert.equal(isExpiredGestopagoResponse('{"success":false,"token":"EXPIRED"}'), true);
  for (const body of ['<html>Denied</html>', '{"token":"EXPIRED"}', '{"success":true,"token":"EXPIRED"}',
    '{"success":false,"token":"INVALID"}', '[]', 'null', 'malformed']) assert.equal(isExpiredGestopagoResponse(body), false);
});

test('confirmation policy enforces bounds, minimum wait, window and malformed counter safety', () => {
  const at = 1800000000000;
  assert.equal(nextConfirmationAt({ sentAt: at, now: at }), at + 62000);
  assert.equal(nextConfirmationAt({ sentAt: at, now: at, tries: 1 }), at + 300000);
  for (const tries of [-1, 0.5, NaN, maxConfirmationAttempts, 100]) assert.equal(nextConfirmationAt({ sentAt: at, now: at, tries }), null);
  assert.equal(nextConfirmationAt({ sentAt: at, now: at + 86400000 - 62000 }), null);
});
