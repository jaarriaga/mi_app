import { randomUUID } from 'node:crypto';
import { GestopagoError } from './gestopago_error.js';

// Gmail via the owner's Apps Script deployment, over HTTPS. Never used by Flutter.
export function createGoogleMail({env=process.env,fetchImpl=fetch}={}){
  return async(to,subject,text)=>{
    if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(env.GOOGLE_MAIL_WEBAPP_URL||'')||!/^[a-f0-9]{64}$/.test(env.GOOGLE_MAIL_SECRET||''))throw new GestopagoError(503,'LOGIN_MAIL_NOT_CONFIGURED');
    const requestId=randomUUID();
    try{
      const r=await fetchImpl(env.GOOGLE_MAIL_WEBAPP_URL,{
        method:'POST',signal:AbortSignal.timeout(25000),redirect:'follow',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({secret:env.GOOGLE_MAIL_SECRET,requestId,to,subject,text}),
      });
      if(!r.ok)throw Error();
      const body=await r.json();
      if(body.ok!==true||body.requestId!==requestId)throw Error();
    }catch{throw new GestopagoError(502,'LOGIN_MAIL_FAILED');}
  };
}
