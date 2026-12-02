// Paste in your own Google Apps Script project. Store API_SECRET in Script Properties.
// Never paste the secret into this source or publish it on GitHub.
function reply_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function sameSecret_(a,b){
  if(!/^[a-f0-9]{64}$/.test(a||'')||!/^[a-f0-9]{64}$/.test(b||''))return false;
  var difference=0;for(var i=0;i<64;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);
  return difference===0;
}
function fingerprint_(body){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify([body.to,body.subject,body.text]))
    .map(function(b){return ('0'+(b&255).toString(16)).slice(-2);}).join('');
}
function doGet(){return reply_({ok:false,error:'POST_REQUIRED'});}
function doPost(event){
  var lock=null,properties=null,key=null;
  try{
    var raw=event&&event.postData&&event.postData.contents;
    if(typeof raw!=='string'||raw.length>32000)return reply_({ok:false,error:'INVALID_REQUEST'});
    var body=JSON.parse(raw);properties=PropertiesService.getScriptProperties();
    if(!body||Array.isArray(body)||!sameSecret_(body.secret,properties.getProperty('API_SECRET')))return reply_({ok:false,error:'UNAUTHORIZED'});
    if(Object.keys(body).some(function(k){return ['secret','requestId','to','subject','text'].indexOf(k)<0;})||
       typeof body.requestId!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.requestId)||
       typeof body.to!=='string'||body.to.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(body.to)||/[\r\n,;<>]/.test(body.to)||
       typeof body.subject!=='string'||body.subject.length<1||body.subject.length>150||/[\r\n]/.test(body.subject)||
       typeof body.text!=='string'||body.text.length<1||body.text.length>24000)return reply_({ok:false,error:'INVALID_REQUEST'});
    lock=LockService.getScriptLock();if(!lock.tryLock(5000))return reply_({ok:false,error:'BUSY'});
    var all=properties.getProperties(),now=Date.now();
    Object.keys(all).forEach(function(k){if(k.indexOf('request:')===0){var old=JSON.parse(all[k]);if(now-old.at>86400000)properties.deleteProperty(k);}});
    key='request:'+body.requestId;var existing=properties.getProperty(key),fingerprint=fingerprint_(body);
    if(existing){
      var saved=JSON.parse(existing);
      return reply_(saved.state==='sent'&&saved.fingerprint===fingerprint?{ok:true,requestId:body.requestId}:{ok:false,error:'DELIVERY_UNCERTAIN'});
    }
    if(MailApp.getRemainingDailyQuota()<1)return reply_({ok:false,error:'QUOTA_EXCEEDED'});
    properties.setProperty(key,JSON.stringify({state:'reserved',fingerprint:fingerprint,at:now}));
    lock.releaseLock();lock=null;
    MailApp.sendEmail({to:body.to,subject:body.subject,body:body.text,name:'Mi App'});
    properties.setProperty(key,JSON.stringify({state:'sent',fingerprint:fingerprint,at:now}));
    return reply_({ok:true,requestId:body.requestId});
  }catch(error){return reply_({ok:false,error:'MAIL_DELIVERY_UNCERTAIN'});}
  finally{if(lock)lock.releaseLock();}
}
