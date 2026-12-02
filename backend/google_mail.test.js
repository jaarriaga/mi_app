import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { createGoogleMail } from './src/services/google_mail.js';
import { createLoginMailer } from './src/services/login_mail.js';

// Every value here is synthetic; Google services are replaced by local doubles.
function fixture({fail=false,quota=100}={}){
  const secret='a'.repeat(64),properties=new Map([['API_SECRET',secret]]),sent=[];
  const scriptProperties={getProperty:k=>properties.get(k)||null,setProperty:(k,v)=>properties.set(k,v),deleteProperty:k=>properties.delete(k),getProperties:()=>Object.fromEntries(properties)};
  const context=vm.createContext({PropertiesService:{getScriptProperties:()=>scriptProperties},LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:mail=>{sent.push(mail);if(fail)throw Error('synthetic send uncertainty');}},Utilities:{DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(_,value)=>[...createHash('sha256').update(value).digest()]},ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({text,setMimeType(){return this;}})}});
  vm.runInContext(readFileSync(new URL('./google-mail/Code.gs',import.meta.url),'utf8'),context);
  const call=body=>JSON.parse(context.doPost({postData:{contents:JSON.stringify(body)}}).text);
  const body=()=>({secret,requestId:randomUUID(),to:'user@example.com',subject:'Código de prueba',text:'Fixture 123456'});
  return {secret,sent,call,body};
}

test('Apps Script relay requires the shared secret and rejects header/recipient injection',()=>{
  const f=fixture();assert.equal(f.call({...f.body(),secret:'b'.repeat(64)}).ok,false);
  assert.equal(f.call({...f.body(),to:'one@example.com,two@example.com'}).ok,false);
  assert.equal(f.call({...f.body(),subject:'Fixture\r\nBcc: other@example.com'}).ok,false);
  assert.equal(f.sent.length,0);
});
test('Apps Script relay deduplicates accepted and uncertain sends without automatic repetition',()=>{
  const f=fixture(),body=f.body();assert.equal(f.call(body).ok,true);assert.equal(f.call(body).ok,true);assert.equal(f.sent.length,1);
  assert.equal(f.call({...body,text:'changed'}).ok,false);assert.equal(f.sent.length,1);
  const broken=fixture({fail:true}),pending=broken.body();assert.equal(broken.call(pending).ok,false);assert.equal(broken.call(pending).ok,false);assert.equal(broken.sent.length,1);
  assert.equal(fixture({quota:0}).call(body).ok,false);
});
test('login OTP uses HTTPS relay and confirms its request ID; SMTP is never selected',async()=>{
  const f=fixture(),env={MAIL_TRANSPORT:'apps_script',GOOGLE_MAIL_WEBAPP_URL:`https://script.google.com/macros/s/${'fixture'.repeat(8)}/exec`,GOOGLE_MAIL_SECRET:f.secret};
  const calls=[];
  const fetchImpl=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(f.call(JSON.parse(options.body))),{status:200});};
  await createLoginMailer({env,fetchImpl,transportFactory:()=>assert.fail('SMTP must not be used'),readLocal:()=>assert.fail('client configuration must not be read')})('user@example.com','123456');
  assert.equal(f.sent.length,1);assert.match(f.sent[0].body,/123456/);assert.equal(calls[0].options.method,'POST');
  assert.equal(new URL(calls[0].url).search,'');
  const reject=createGoogleMail({env,fetchImpl:async()=>new Response('{}',{status:200})});
  await assert.rejects(reject('user@example.com','Fixture','Fixture'),e=>e.code==='LOGIN_MAIL_FAILED');
  await assert.rejects(createGoogleMail({env:{...env,GOOGLE_MAIL_WEBAPP_URL:'http://untrusted.example/exec'},fetchImpl})('user@example.com','Fixture','Fixture'),e=>e.code==='LOGIN_MAIL_NOT_CONFIGURED');
});
