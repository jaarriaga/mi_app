// Preparacion LOCAL y explicita. Nunca envia HTTP ni escribe gp_demo_operation.
try {
  const fail = code => { const error = new Error('Preparacion local bloqueada'); error.gpCode = code; throw error; };
  if (pm.request.url.toString() !== 'http://127.0.0.1:1/preparar-demo') fail('USAR_URL_LOCAL_DE_PREPARACION');
  if (pm.collectionVariables.get('gp_demo_prepare_authorized') !== 'true') fail('FALTA_AUTORIZACION_PARA_PREPARAR');
  if (pm.collectionVariables.get('gp_demo_previous_result_resolved') !== 'true') fail('OPERACION_ANTERIOR_SIN_RESULTADO_CONFIRMADO');
  if (pm.collectionVariables.get('gp_demo_prepared_operation')) fail('PREPARACION_EXISTENTE_CONSERVADA');
  const timezone = pm.collectionVariables.get('gp_demo_timezone') || 'America/Mexico_City';
  const ahora = new Date();
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit' }).formatToParts(ahora);
  const valores = Object.fromEntries(partes.map(p => [p.type,p.value]));
  const horaLocal = ['year','month','day','hour','minute','second'].map(k => valores[k]).join('');
  if (!/^\d{14}$/.test(horaLocal)) fail('FECHA_GENERADA_INVALIDA');
  const aleatorio = crypto.getRandomValues(new Uint8Array(7));
  const upc = 'D' + Array.from(aleatorio, n => n.toString(16).padStart(2,'0')).join('');
  if (pm.collectionVariables.get(`gp_demo_attempted_${upc}`)) fail('UPC_EXISTENTE_NO_REUTILIZAR');
  const nueva = { random:`${ahora.getMilliseconds()}_rand`,
    payload:{idProducto:582,idServicio:133,telefono:'5555555551',horaLocal,upc,unidad:'083'},
    createdAtUtc:ahora.toISOString(),timezone };
  pm.collectionVariables.set('gp_demo_prepare_authorized','false');
  pm.collectionVariables.set('gp_demo_send_authorized','false');
  pm.collectionVariables.set('gp_demo_prepared_operation',JSON.stringify(nueva));
  console.info('GP_DEMO_PREPARACION_LOCAL_LISTA: operacion nueva guardada por separado; no se envio ninguna solicitud.');
} catch (error) {
  const permitidos = ['USAR_URL_LOCAL_DE_PREPARACION','FALTA_AUTORIZACION_PARA_PREPARAR','OPERACION_ANTERIOR_SIN_RESULTADO_CONFIRMADO',
    'PREPARACION_EXISTENTE_CONSERVADA','FECHA_GENERADA_INVALIDA','UPC_EXISTENTE_NO_REUTILIZAR'];
  console.error('GP_DEMO_PREPARACION_BLOQUEADA',permitidos.includes(error?.gpCode) ? error.gpCode : 'REVISAR_ZONA_HORARIA_O_CRYPTO_LOCAL');
} finally {
  pm.execution.skipRequest();
}
