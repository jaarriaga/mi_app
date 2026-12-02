import express from 'express';
import { PaymentError } from '../../paypal.js';
import { GestopagoError } from '../services/gestopago_error.js';
export function createCommerceRouter({ service, sessions, now=Date.now }) {
  const router=express.Router(), limits=new Map();
  router.use((req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    for(const [k,b] of limits)if(b.until<=now())limits.delete(k);
    const key=req.ip, b=limits.get(key)||{until:now()+60000,n:0};
    if(++b.n>120||limits.size>10000)return res.status(429).json({error:'LOGIN_RATE_LIMIT'});
    limits.set(key,b);next();
  });
  const route=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
  router.post('/auth/register',route(async(req,res)=>res.status(201).json({id:await service.register(req.body)})));
  router.post('/auth/login',route(async(req,res)=>res.json(await service.login(req.body,req.ip))));
  router.post('/auth/recovery',route(async(req,res)=>res.json(await service.recover(req.body))));
  router.post('/auth/reset',route(async(req,res)=>res.json(await service.reset(req.body))));
  router.use(async(req,_res,next)=>{
    try{req.appUser=await sessions.authorizeApp((req.get('Authorization')||'').replace(/^Bearer /,''));await service.account(req.appUser);next();}catch(e){next(e);}
  });
  router.get('/profile',route(async(req,res)=>res.json(await service.rpc(req.appUser,'obtenerMiPerfil'))));
  router.post('/rpc/:operation',route(async(req,res)=>res.json({result:await service.rpc(req.appUser,req.params.operation,req.body)})));
  router.use((error,_req,res,_next)=>{
    const known=error instanceof PaymentError||error instanceof GestopagoError;
    if(known&&error.status===429)res.set('Retry-After','60');
    const constraint=error.code?.startsWith('ERR_SQLITE');
    res.status(known?error.status:constraint?409:500).json({error:known?error.code:constraint?'APP_DATA_CONFLICT':'APP_REQUEST_FAILED'});
  });
  return router;
}
