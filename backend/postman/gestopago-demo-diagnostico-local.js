// DIAGNOSTICO LOCAL. Usar en una copia de la peticion, nunca en Collection Runner.
// Cambiar antes la URL a http://127.0.0.1:1/diagnostico-local.
// No envia solicitudes, no cambia gp_demo_operation ni imprime secretos/signed.
const informe = { diagnostico: 'LOCAL_SIN_ENVIO', cuentaDemoVerificada: false };
try {
  informe.urlLocalSegura = pm.request.url.toString() === 'http://127.0.0.1:1/diagnostico-local';
  if (!informe.urlLocalSegura) throw Error('CAMBIAR_URL_A_LOCALHOST_PRIMERO');
  informe.metodoPost = pm.request.method === 'POST';
  informe.bodyUrlEncoded = pm.request.body?.mode === 'urlencoded';
  const filas = [];
  pm.request.body?.urlencoded?.each(fila => { if (!fila.disabled) filas.push(fila); });
  informe.bodySoloRandomSigned = filas.length === 2 && ['random','signed'].every(nombre => filas.filter(f => f.key === nombre).length === 1);
  informe.variablesBodyCorrectas = filas.find(f => f.key === 'random')?.value === '{{gp_random}}' &&
    filas.find(f => f.key === 'signed')?.value === '{{gp_signed}}';
  const tipos = [];
  pm.request.headers.each(h => { if (!h.disabled && h.key.toLowerCase() === 'content-type') tipos.push(h.value.toLowerCase().trim()); });
  informe.contentTypeCorrecto = tipos.length === 1 && tipos[0] === 'application/x-www-form-urlencoded';
  informe.authBearer = pm.request.auth?.type === 'bearer';

  const guardada = pm.collectionVariables.get('gp_demo_operation');
  informe.operacionGuardada = typeof guardada === 'string' && !!guardada;
  if (!informe.operacionGuardada) throw Error('NO_HAY_GP_DEMO_OPERATION_GUARDADA');
  if (guardada.length > 64000) throw Error('OPERACION_GUARDADA_INVALIDA');
  let operacion;
  try { operacion = JSON.parse(guardada); } catch { throw Error('OPERACION_GUARDADA_NO_ES_JSON'); }
  const p = operacion?.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('FALTA_PAYLOAD');
  const campos = ['idProducto','idServicio','telefono','horaLocal','upc','unidad'];
  informe.jsonTieneSoloSeisCampos = Object.keys(p).length === 6 && campos.every(c => Object.hasOwn(p, c));
  informe.productoNumero582 = p.idProducto === 582;
  informe.servicioNumero133 = p.idServicio === 133;
  informe.telefonoDemoComoTexto = p.telefono === '5555555551';
  informe.unidadTexto083 = p.unidad === '083';
  informe.upcAlfanumerico3a15 = typeof p.upc === 'string' && /^[A-Za-z0-9]{3,15}$/.test(p.upc);
  informe.randomValido = typeof operacion.random === 'string' && /^(0|[1-9]\d{0,2})_rand$/.test(operacion.random);
  informe.horaLocal14Digitos = typeof p.horaLocal === 'string' && /^\d{14}$/.test(p.horaLocal);
  if (informe.horaLocal14Digitos) {
    const partes = [p.horaLocal.slice(0,4),p.horaLocal.slice(4,6),p.horaLocal.slice(6,8),p.horaLocal.slice(8,10),p.horaLocal.slice(10,12),p.horaLocal.slice(12,14)].map(Number);
    const fecha = new Date(partes[0],partes[1]-1,partes[2],partes[3],partes[4],partes[5]);
    informe.fechaCalendarioValida = fecha.getFullYear() === partes[0] && fecha.getMonth()+1 === partes[1] && fecha.getDate() === partes[2] &&
      fecha.getHours() === partes[3] && fecha.getMinutes() === partes[4] && fecha.getSeconds() === partes[5];
    if (informe.fechaCalendarioValida) {
      informe.horaLocalGuardada = p.horaLocal;
      informe.antiguedadHorasSegunPC = Math.round((Date.now()-fecha.getTime())/3600000 * 10)/10;
    }
  }
  let key64, iv64, token;
  try {
    key64 = await pm.vault.get('gp_demo_key');
    iv64 = await pm.vault.get('gp_demo_iv');
    token = await pm.vault.get('gp_demo_token');
    informe.vaultAccesible = true;
  } catch { informe.vaultAccesible = false; throw Error('NO_SE_PUDO_LEER_VAULT'); }
  const decode = (valor, longitud) => {
    try {
      if (typeof valor !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(valor)) return null;
      const bytes = Uint8Array.from(atob(valor), c => c.charCodeAt(0));
      return bytes.length === longitud && btoa(String.fromCharCode(...bytes)) === valor ? bytes : null;
    } catch { return null; }
  };
  const keyBytes = decode(key64,32), iv = decode(iv64,16);
  informe.keyBase64De32Bytes = !!keyBytes;
  informe.ivBase64De16Bytes = !!iv;
  informe.tokenPresente = typeof token === 'string' && !!token.trim();
  informe.tokenSinPrefijoBearer = informe.tokenPresente && !/^\s*Bearer\s/i.test(token) && token === token.trim() && !/[\r\n]/.test(token);
  if (keyBytes && iv) {
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt','decrypt']);
    const plano = JSON.stringify(p);
    const cifrado = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, new TextEncoder().encode(plano));
    const recuperado = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, cifrado);
    informe.aesCbcRoundTripCorrecto = new TextDecoder().decode(recuperado) === plano;
    const base64 = btoa(String.fromCharCode(...new Uint8Array(cifrado)));
    informe.base64SinSaltos = !/[\r\n]/.test(base64);
    informe.formConservaBase64 = decodeURIComponent(encodeURIComponent(base64)) === base64;
    keyBytes.fill(0); iv.fill(0);
  }
} catch (error) {
  // Only our literal error codes may be printed, never exceptions from Vault/crypto.
  const permitidos = ['CAMBIAR_URL_A_LOCALHOST_PRIMERO','NO_HAY_GP_DEMO_OPERATION_GUARDADA','OPERACION_GUARDADA_INVALIDA',
    'OPERACION_GUARDADA_NO_ES_JSON','FALTA_PAYLOAD','NO_SE_PUDO_LEER_VAULT'];
  informe.errorLocal = permitidos.includes(error?.message) ? error.message : 'REVISION_LOCAL_NO_COMPLETADA';
} finally {
  try { console.info('GP_DIAGNOSTICO_LOCAL', JSON.stringify(informe)); }
  finally { pm.execution.skipRequest(); }
}
