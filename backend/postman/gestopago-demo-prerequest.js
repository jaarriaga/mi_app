// Validacion DEMO estricta. Por defecto SOLO lee gp_demo_operation y omite el envio.
// La peticion separada de envio preparado agrega GP_DEMO_PREPARED_SOURCE=true.
// Nunca escribe, borra o reemplaza gp_demo_operation. No llama pm.sendRequest.
pm.variables.unset('gp_random');
pm.variables.unset('gp_signed');
let gpPermitirEnvio = false;
let gpKeyBytes, gpIvBytes;
try {
  const fail = code => { const error = new Error('Validacion DEMO bloqueada'); error.gpCode = code; throw error; };
  const preparada = typeof GP_DEMO_PREPARED_SOURCE !== 'undefined' && GP_DEMO_PREPARED_SOURCE === true;
  const origen = preparada ? 'gp_demo_prepared_operation' : 'gp_demo_operation';
  const guardada = pm.collectionVariables.get(origen);
  if (typeof guardada !== 'string' || !guardada || guardada.length > 64000) fail('OPERACION_AUSENTE_O_INVALIDA');
  let operacion;
  try { operacion = JSON.parse(guardada); } catch { fail('OPERACION_NO_ES_JSON'); }
  const p = operacion?.payload;
  const campos = ['idProducto','idServicio','telefono','horaLocal','upc','unidad'];
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 6 ||
      !campos.every(c => Object.hasOwn(p, c))) fail('PAYLOAD_REQUIERE_SEIS_CAMPOS');
  if (p.idProducto !== 582 || p.idServicio !== 133 || p.telefono !== '5555555551' || p.unidad !== '083') fail('CASO_DEMO_NO_PERMITIDO');
  if (typeof p.upc !== 'string' || !/^[A-Za-z0-9]{3,15}$/.test(p.upc)) fail('UPC_DEBE_SER_STRING_ALFANUMERICO_3_A_15');
  if (typeof p.horaLocal !== 'string' || !/^\d{14}$/.test(p.horaLocal)) fail('HORA_LOCAL_DEBE_SER_STRING_14_DIGITOS');
  if (typeof operacion.random !== 'string' || !/^(0|[1-9]\d{0,2})_rand$/.test(operacion.random)) fail('RANDOM_INVALIDO');

  const [y, m, d, h, min, s] = [p.horaLocal.slice(0,4),p.horaLocal.slice(4,6),p.horaLocal.slice(6,8),
    p.horaLocal.slice(8,10),p.horaLocal.slice(10,12),p.horaLocal.slice(12,14)].map(Number);
  const bisiesto = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const dias = [31,bisiesto ? 29 : 28,31,30,31,30,31,31,30,31,30,31];
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > dias[m-1] || h > 23 || min > 59 || s > 59) fail('FECHA_U_HORA_INEXISTENTE');
  // El calendario se valida sin normalizar el payload ni depender de cambios DST.
  const fechaLocal = new Date(0);
  fechaLocal.setFullYear(y,m-1,d); fechaLocal.setHours(h,min,s,0);
  const creada = preparada ? Date.parse(operacion.createdAtUtc) : fechaLocal.getTime();
  if (preparada && !Number.isFinite(creada)) fail('PREPARACION_SIN_FECHA_DE_CREACION');
  if (preparada) {
    if (typeof operacion.timezone !== 'string' || !operacion.timezone) fail('FECHA_PREPARADA_INCONSISTENTE');
    let formateada;
    try {
      const partes = new Intl.DateTimeFormat('en-GB',{timeZone:operacion.timezone,hourCycle:'h23',year:'numeric',month:'2-digit',
        day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(creada));
      const valores = Object.fromEntries(partes.map(parte => [parte.type,parte.value]));
      formateada = ['year','month','day','hour','minute','second'].map(k => valores[k]).join('');
    } catch { fail('FECHA_PREPARADA_INCONSISTENTE'); }
    if (formateada !== p.horaLocal) fail('FECHA_PREPARADA_INCONSISTENTE');
  }
  const antigua = Date.now() - creada >= 86400000;
  if (antigua) console.warn('GP_DEMO_OPERACION_ANTIGUA: al menos 24 horas; conservada sin regenerar. Esto no interpreta el resultado del proveedor.');

  const decode = (valor, longitud, code) => {
    if (typeof valor !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(valor)) fail(code);
    let bytes;
    try { bytes = Uint8Array.from(atob(valor), c => c.charCodeAt(0)); } catch { fail(code); }
    if (bytes.length !== longitud || btoa(String.fromCharCode(...bytes)) !== valor) fail(code);
    return bytes;
  };
  const key64 = await pm.vault.get('gp_demo_key');
  const iv64 = await pm.vault.get('gp_demo_iv');
  gpKeyBytes = decode(key64,32,'KEY_BASE64_CANONICO_32_BYTES_REQUERIDO');
  gpIvBytes = decode(iv64,16,'IV_BASE64_CANONICO_16_BYTES_REQUERIDO');
  const key = await crypto.subtle.importKey('raw', gpKeyBytes, { name: 'AES-CBC' }, false, ['encrypt']);
  const bytes = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: gpIvBytes }, key,
    new TextEncoder().encode(JSON.stringify(p)));
  pm.variables.set('gp_random', operacion.random);
  pm.variables.set('gp_signed', btoa(String.fromCharCode(...new Uint8Array(bytes))));

  if (!preparada) {
    console.info('GP_DEMO_GUARDADA_VALIDADA: parametros conservados. Peticion omitida; no reenviar una operacion incierta.');
  } else if (pm.collectionVariables.get('gp_demo_send_authorized') !== 'true') {
    console.info('GP_DEMO_PREPARADA_VALIDADA: envio deshabilitado; requiere autorizacion explicita.');
  } else {
    if (antigua) fail('PREPARACION_ANTIGUA_NO_ENVIABLE');
    if (pm.request.method !== 'POST' || pm.request.url.toString() !== 'https://gestopago.portalventas.net/sistema/service/sendTx.do') fail('DESTINO_DE_ENVIO_NO_PERMITIDO');
    const filas = [];
    pm.request.body?.urlencoded?.each(f => { if (!f.disabled) filas.push(f); });
    if (pm.request.body?.mode !== 'urlencoded' || filas.length !== 2 ||
        !['random','signed'].every(nombre => filas.filter(f => f.key === nombre && f.value === `{{gp_${nombre}}}`).length === 1)) fail('BODY_URLENCODED_INVALIDO');
    const marcador = `gp_demo_attempted_${p.upc}`;
    if (pm.collectionVariables.get(marcador)) fail('OPERACION_YA_MARCADA_NO_REENVIAR');
    // Consumir antes del posible envio: un timeout tampoco permite otro sendTx.
    pm.collectionVariables.set('gp_demo_send_authorized','false');
    pm.collectionVariables.set(marcador,'true');
    gpPermitirEnvio = true;
  }
} catch (error) {
  pm.variables.unset('gp_random'); pm.variables.unset('gp_signed');
  const permitidos = ['OPERACION_AUSENTE_O_INVALIDA','OPERACION_NO_ES_JSON','PAYLOAD_REQUIERE_SEIS_CAMPOS','CASO_DEMO_NO_PERMITIDO',
    'UPC_DEBE_SER_STRING_ALFANUMERICO_3_A_15','HORA_LOCAL_DEBE_SER_STRING_14_DIGITOS','RANDOM_INVALIDO','FECHA_U_HORA_INEXISTENTE',
    'PREPARACION_SIN_FECHA_DE_CREACION','FECHA_PREPARADA_INCONSISTENTE','KEY_BASE64_CANONICO_32_BYTES_REQUERIDO','IV_BASE64_CANONICO_16_BYTES_REQUERIDO',
    'PREPARACION_ANTIGUA_NO_ENVIABLE','DESTINO_DE_ENVIO_NO_PERMITIDO','BODY_URLENCODED_INVALIDO','OPERACION_YA_MARCADA_NO_REENVIAR'];
  console.error('GP_DEMO_VALIDACION_FALLIDA', permitidos.includes(error?.gpCode) ? error.gpCode : 'VAULT_O_CIFRADO_NO_DISPONIBLE');
} finally {
  gpKeyBytes?.fill(0); gpIvBytes?.fill(0);
  if (!gpPermitirEnvio) pm.execution.skipRequest();
}
