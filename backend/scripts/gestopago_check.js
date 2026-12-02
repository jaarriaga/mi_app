import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { gestopagoSetupStatus } from '../src/services/gestopago_setup.js';
try {
  const values = dotenv.parse(readFileSync(new URL('../.env', import.meta.url), 'utf8'));
  const result = gestopagoSetupStatus({ ...values, ...process.env });
  console.log('Revision local de Gestopago: sin red, pagos ni cambios de datos.');
  console.log(`Modo actual: ${result.mode}. Perfil DEMO local: ${result.profileValid ? 'valido' : 'pendiente'}.`);
  if (result.mode !== 'demo') console.log('El envio remoto sendTx de nuevas compras no esta habilitado.');
  for (const item of result.checks) console.log(`${item.ok ? 'OK' : 'PENDIENTE'} ${item.key}${item.ok ? '' : ': ' + item.action}`);
  console.log('API key: opcional; solo es necesaria si PuntoRed la exige para tu cuenta.');
  console.log('Para revisar: VS Code > Ctrl+P > backend/.env > Enter. No publiques sus valores.');
  console.log('La conexion remota y el significado del codigo 55 requieren confirmacion de PuntoRed. No se envio ninguna solicitud.');
  if (result.mode === 'demo' && !result.profileValid) process.exitCode = 1;
} catch {
  console.error('No se pudo leer la configuracion local. Abre backend/.env en VS Code; no compartas sus secretos.');
  process.exitCode = 1;
}
