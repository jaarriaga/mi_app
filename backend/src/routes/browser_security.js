export function browserSecurity({ env=process.env, publicBase }={}) {
  const allowed=new Set((env.CORS_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean));
  if(publicBase)allowed.add(new URL(publicBase).origin);
  return (req,res,next)=>{
    res.set('X-Content-Type-Options','nosniff');res.set('X-Frame-Options','DENY');
    const origin=req.get('Origin');
    if(origin){
      const local=env.NODE_ENV!=='production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if(!local&&!allowed.has(origin))return res.status(403).json({error:'CORS_ORIGIN_DENIED'});
      res.vary('Origin');res.set('Access-Control-Allow-Origin',origin);
      res.set('Access-Control-Allow-Headers','Authorization, Content-Type, Idempotency-Key, X-Checkout-Token');
      res.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      res.set('Access-Control-Expose-Headers','Retry-After');
      res.set('Access-Control-Max-Age','600');
    }
    if(req.method==='OPTIONS')return res.sendStatus(204);
    next();
  };
}
