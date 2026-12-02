import { readFileSync,writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
const env=dotenv.parse(readFileSync(new URL('../.env',import.meta.url),'utf8'));
let local={};try{local=JSON.parse(readFileSync(new URL('../../app_config.local.json',import.meta.url),'utf8'));}catch{}
const values={DATABASE_URL:env.DATABASE_URL,APP_ADMIN_EMAIL:env.APP_ADMIN_EMAIL||local.INITIAL_ADMIN_EMAIL,
  APP_ADMIN_PASSWORD:env.APP_ADMIN_PASSWORD||local.INITIAL_ADMIN_PASSWORD,
  PAYPAL_CLIENT_ID:env.PAYPAL_CLIENT_ID,PAYPAL_CLIENT_SECRET:env.PAYPAL_CLIENT_SECRET,
  GOOGLE_MAIL_WEBAPP_URL:env.GOOGLE_MAIL_WEBAPP_URL,GOOGLE_MAIL_SECRET:env.GOOGLE_MAIL_SECRET};
const missing=Object.keys(values).filter(k=>!values[k]);
const content=Object.entries(values).map(([key,value])=>{
  value=value||'';if(/[\r\n]/.test(value))throw Error('INVALID_PRIVATE_ENV_VALUE');
  const quote=['"',"'",'`'].find(q=>dotenv.parse(`${key}=${q}${value}${q}`)[key]===value);
  if(!quote)throw Error('INVALID_PRIVATE_ENV_VALUE');return `${key}=${quote}${value}${quote}`;
}).join('\n')+'\n';
writeFileSync(new URL('../.env.render.local',import.meta.url),content,{mode:0o600});
console.log(JSON.stringify({file:'backend/.env.render.local',missing,valuesPrinted:false}));
