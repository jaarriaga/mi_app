import nodemailer from 'nodemailer';
import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { GestopagoError } from './gestopago_error.js';
import { createGoogleMail } from './google_mail.js';
// All transports execute on Node only. No secrets or SMTP sockets in Flutter Web.
export function createAppMailer({env=process.env,fetchImpl=fetch,transportFactory=nodemailer.createTransport,resolveHost=host=>lookup(host,{family:4})}={}) {
  return async(to,subject,text)=>{
    if(env.MAIL_TRANSPORT==='apps_script')return createGoogleMail({env,fetchImpl})(to,subject,text);
    if(env.MAIL_TRANSPORT==='resend'){
      if(!env.RESEND_API_KEY||!env.MAIL_FROM)throw new GestopagoError(503,'LOGIN_MAIL_NOT_CONFIGURED');
      try{
        const r=await fetchImpl('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(20000),
          headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','User-Agent':'mi-app-backend/1.0'},
          body:JSON.stringify({from:env.MAIL_FROM,to:[to],subject,text})});
        if(!r.ok)throw Error();
      }catch{throw new GestopagoError(502,'LOGIN_MAIL_FAILED');}
      return;
    }
    let username=env.SMTP_USERNAME,password=env.SMTP_PASSWORD;
    if(!username&&!password&&env.NODE_ENV!=='production'){
      try{const local=JSON.parse(readFileSync(new URL('../../../app_config.local.json',import.meta.url),'utf8'));username=local.SMTP_USERNAME;password=local.SMTP_PASSWORD;}catch{}
    }
    if(!username||!password)throw new GestopagoError(503,'LOGIN_MAIL_NOT_CONFIGURED');
    const host=env.SMTP_HOST||'smtp.gmail.com',port=Number(env.SMTP_PORT||587);
    let address;
    try{address=(await resolveHost(host)).address;}catch{throw new GestopagoError(502,'LOGIN_MAIL_FAILED');}
    const transport=transportFactory({host:address,port,secure:port===465,requireTLS:true,auth:{user:username,pass:password},
      tls:{servername:host,rejectUnauthorized:true},connectionTimeout:15000,socketTimeout:20000,logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true});
    try{await transport.sendMail({from:env.MAIL_FROM||username,to,subject,text});}
    catch{throw new GestopagoError(502,'LOGIN_MAIL_FAILED');}
    finally{transport.close?.();}
  };
}
