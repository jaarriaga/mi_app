import { readFileSync,writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
import { updateTokenEnvironment } from '../src/services/gestopago_token_store.js';
const file=new URL('../.env',import.meta.url),source=readFileSync(file,'utf8'),values=dotenv.parse(source);
if(values.GOOGLE_MAIL_SECRET&&!/^[a-f0-9]{64}$/.test(values.GOOGLE_MAIL_SECRET)){
  console.error('GOOGLE_MAIL_SECRET existente requiere revisión; no se sobrescribió.');process.exitCode=1;
}else{
  if(!values.GOOGLE_MAIL_SECRET)writeFileSync(file,updateTokenEnvironment(source,{GOOGLE_MAIL_SECRET:randomBytes(32).toString('hex')}),{mode:0o600});
  console.log('Secreto preparado en backend/.env. No se muestra, no se activa el transporte y no se envía correo.');
}
