// Offline checks only. Does not authenticate, open databases, or mutate .env.
export function gestopagoSetupStatus(env) {
  const checks = [];
  const check = (key, ok, action) => checks.push({ key, ok, action });
  const present = key => typeof env[key] === 'string' && !!env[key].trim() && !/^(TU_|REEMPLAZA|CONFIGURA)/i.test(env[key]);
  check('GESTOPAGO_DEMO_CONFIRMED', env.GESTOPAGO_DEMO_CONFIRMED === 'true', 'Solo marcar true cuando PuntoRed confirme que la cuenta es DEMO.');
  check('GESTOPAGO_DEMO_BASE_URL', env.GESTOPAGO_DEMO_BASE_URL === 'https://gestopago.portalventas.net/sistema',
    'La URL esperada es https://gestopago.portalventas.net/sistema.');
  for (const suffix of ['DISTRIBUIDOR_ID','CODIGO_DISPOSITIVO','PASSWORD']) {
    const key = `GESTOPAGO_DEMO_${suffix}`;
    check(key, present(key), 'Usar exclusivamente el dato de la cuenta DEMO proporcionado por PuntoRed; no compartirlo en el chat.');
  }
  for (const [suffix, size] of [['AES_KEY_BASE64',32],['AES_IV_BASE64',16],['AUDIT_KEY_BASE64',32]]) {
    const key = `GESTOPAGO_DEMO_${suffix}`, value = env[key] || '', bytes = Buffer.from(value, 'base64');
    check(key, present(key) && bytes.length === size && bytes.toString('base64') === value,
      suffix === 'AUDIT_KEY_BASE64' ? 'Conservar la clave privada de auditoria de 32 bytes en Base64; no sustituirla si hay ordenes guardadas.'
        : `Debe corresponder a la cuenta DEMO y decodificar ${size} bytes desde Base64.`);
  }
  check('GESTOPAGO_DEMO_UNIDAD', env.GESTOPAGO_DEMO_UNIDAD === '083', 'El caso autorizado requiere la cadena 083.');
  let zone = false;
  try { if (present('GESTOPAGO_DEMO_TIMEZONE')) { new Intl.DateTimeFormat('en', { timeZone: env.GESTOPAGO_DEMO_TIMEZONE }); zone = true; } } catch {}
  check('GESTOPAGO_DEMO_TIMEZONE', zone, 'Configurar una zona IANA, por ejemplo America/Mexico_City.');
  check('PAYPAL_BASE_URL', !env.PAYPAL_BASE_URL || env.PAYPAL_BASE_URL === 'https://api-m.sandbox.paypal.com', 'Las compras digitales requieren PayPal Sandbox.');
  const mode = ['demo','simulated','disabled'].includes(env.GESTOPAGO_TX_MODE) ? env.GESTOPAGO_TX_MODE : 'disabled';
  return { mode, purchasesEnabled: env.DIGITAL_ORDERS_ENABLED === 'true', profileValid: checks.every(c => c.ok),
    apiKeyConfigured: present('GESTOPAGO_DEMO_API_KEY'), checks,
    // This cannot establish the remote account's environment or explain business code 55.
    remoteConnectionVerified: false };
}
