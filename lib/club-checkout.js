'use strict';
// NOYA CLUB recurring subscription checkout. Entirely separate from course payments.
// Disabled unless operator explicitly configures and enables the Prodamus club product.
const crypto=require('node:crypto');
const web=require('./noya-web-checkout.cjs');
const {verifyTelegram,signedPayload,configuredPayformURL,safePaymentLink}=require('./noya-prodamus');
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,service=process.env.SUPABASE_SERVICE_ROLE_KEY;
function config(){
 const form=configuredPayformURL(process.env.NOYA_PRODAMUS_FORM_URL);
 const product=process.env.NOYA_PRODAMUS_SUBSCRIPTION_ID;
 // Subscription-specific notifications are configured directly in the Prodamus
 // "Подписки" settings, without overriding the existing course notification URL.
 let safeTerms=false;
 try{const terms=new URL(process.env.NOYA_CLUB_TERMS_URL);safeTerms=terms.protocol==='https:'&&!terms.username&&!terms.password;}catch{}
 return {form,product,
  enabled:process.env.NOYA_PRODAMUS_ENABLE==='1'&&!!form&&/^\d{1,15}$/.test(product||'')&&!!process.env.NOYA_PRODAMUS_SECRET&&safeTerms&&/^\d{1,6}$/.test(process.env.NOYA_CLUB_PRICE_RUB||'')};
}
function response(res,status,data){res.setHeader('Cache-Control','private, no-store, max-age=0');return res.status(status).json(data);}
function headers(){return {apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'};}
async function rows(path,options={}){
 const r=await fetch(url+'/rest/v1/'+path,{...options,headers:{...headers(),...(options.headers||{})},cache:'no-store'});
 const json=await r.json().catch(()=>null);
 if(!r.ok||!Array.isArray(json))throw Object.assign(new Error('Database unavailable'),{status:502});
 return json;
}
const salesPath='noya_club_sales?id=eq.true&select=is_open';
async function salesOpen(){
 const [state]=await rows(salesPath);
 if(typeof state?.is_open!=='boolean')throw Object.assign(new Error('Sales state unavailable'),{status:503});
 return state.is_open;
}
async function manageSales(req,res,cfg){
 const user=verifyTelegram(req.body?.initData,process.env.NOYA_TELEGRAM_BOT_TOKEN);
 const admins=await rows('admins?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1');
 if(!admins.length)return response(res,403,{error:'Administrator access required'});
 if(req.body.action==='sales_status')return response(res,200,{open:await salesOpen(),configured:cfg.enabled});
 const open=req.body.open;
 if(typeof open!=='boolean')return response(res,400,{error:'Invalid sales state'});
 if(open&&!cfg.enabled)return response(res,409,{error:'Payment settings are incomplete'});
 const [state]=await rows(salesPath,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({is_open:open})});
 if(state?.is_open!==open)throw Object.assign(new Error('Sales update failed'),{status:503});
 return response(res,200,{open:state.is_open,configured:cfg.enabled});
}
async function studentFromTelegram(user){
 const current=await rows('students?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1');
 if(current.length)return current[0].id;
 const created=await rows('students?on_conflict=telegram_id',{
  method:'POST',
  headers:{Prefer:'resolution=merge-duplicates,return=representation'},
  body:JSON.stringify({telegram_id:Number(user.id),first_name:user.first_name,last_name:user.last_name,username:user.username||null})
 });
 if(!created[0]?.id)throw Object.assign(new Error('Student creation failed'),{status:502});
 return created[0].id;
}
module.exports=async function handler(req,res){
 const cfg=config();
 if(req.method==='GET'&&req.query?.status==='1'){
  let enabled=cfg.enabled;
  const demo=process.env.NOYA_PRODAMUS_TEST_MODE==='1'&&process.env.NOYA_PRODAMUS_DEMO_MODE!=='0';
  if(enabled && process.env.NOYA_PRODAMUS_TEST_MODE==='1'){
   try {
    const user=verifyTelegram(req.headers['x-telegram-init-data'],process.env.NOYA_TELEGRAM_BOT_TOKEN);
    const admins=await rows('admins?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1');
    enabled=admins.length>0;
   }catch(_){enabled=false;}
  }
  let closed=false;
  if(enabled){
   try{closed=!(await salesOpen());}
   catch{return response(res,503,{error:'Sales state unavailable'});}
  }
  let current={};
  if(req.query.web==='1'&&web.storedKey(req)){
   try{current=await web.status(req,res,rows);}
   catch{return response(res,503,{error:'Web order unavailable'});}
  }
  return response(res,200,{ok:true,enabled,closed,demo:enabled&&demo,priceRub:enabled?Number(process.env.NOYA_CLUB_PRICE_RUB):null,termsUrl:enabled?process.env.NOYA_CLUB_TERMS_URL:null,...current});
 }
 if(req.method!=='POST'){res.setHeader('Allow','POST,GET');return response(res,405,{error:'Method not allowed'});}
 try{
  if(['sales_status','set_sales'].includes(req.body?.action))return await manageSales(req,res,cfg);
  // Returns and paid claims must keep working when enrollment closes.
  if(req.body?.action==='web_claim'){
   const user=verifyTelegram(req.body.initData,process.env.NOYA_TELEGRAM_BOT_TOKEN);
   return response(res,200,{ok:true,...await web.claim(req.body.initData,user,rows)});
  }
  if(req.body?.action==='web_status'){
   web.requireWeb(req);
   return response(res,200,{ok:true,...await web.status(req,res,rows,req.body.receipt)});
  }
  if(req.body?.demoOnly===true&&(process.env.NOYA_PRODAMUS_TEST_MODE!=='1'||process.env.NOYA_PRODAMUS_DEMO_MODE==='0')){
   return response(res,403,{error:'Demo checkout is disabled'});
  }
  if(!cfg.enabled)return response(res,503,{error:'Club payments are not configured yet'});
  // Creating a payment link is not a charge. Prodamus collects explicit recurring
  // subscription consent, price acknowledgement and payment credentials on its own page.
  if(!url||!service)throw Object.assign(new Error('Database unavailable'),{status:503});
  const fromWeb=req.body?.action==='web_checkout';
  let user;
  if(fromWeb){
   web.requireWeb(req);
   if(process.env.NOYA_PRODAMUS_TEST_MODE==='1'||req.body.demoOnly)return response(res,403,{code:'SALES_CLOSED'});
   web.throttle(req);
   if(req.body.priceRub!==Number(process.env.NOYA_CLUB_PRICE_RUB))return response(res,409,{code:'PRICE_CHANGED'});
   if(web.storedKey(req)){
    const previous=await web.status(req,res,rows);
    if(['paid','linked'].includes(previous.receipt))return response(res,200,{ok:true,...previous});
   }
  }else user=verifyTelegram(req.body?.initData,process.env.NOYA_TELEGRAM_BOT_TOKEN);
  if(process.env.NOYA_PRODAMUS_TEST_MODE==='1'){
   const admins=await rows('admins?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1');
   if(!admins.length)return response(res,403,{error:'Checkout restricted to club administrators during testing'});
  }
  if(!(await salesOpen()))return response(res,403,{code:'SALES_CLOSED',error:'Набор в клуб закрыт'});
  // TEST_MODE restricts checkout to admins; DEMO_MODE controls whether Prodamus
  // receives a simulation link. Keep demo on by default during admin tests.
  const isDemo=process.env.NOYA_PRODAMUS_TEST_MODE==='1'&&process.env.NOYA_PRODAMUS_DEMO_MODE!=='0';
  const id=crypto.randomUUID();
  const order=(isDemo?'noya-demo-':'noya-')+id;
  let receipt;
  if(fromWeb){
   receipt=await web.reserve(rows,order,cfg.product,Number(process.env.NOYA_CLUB_PRICE_RUB));
  }else{
   const studentId=await studentFromTelegram(user);
   const intent=await rows('noya_club_checkout_intents',{
    method:'POST',headers:{Prefer:'return=representation'},
    body:JSON.stringify({id,student_id:studentId,order_num:order,provider_plan_id:cfg.product,status:'pending',is_demo:isDemo})
   });
   if(intent[0]?.order_num!==order)throw Object.assign(new Error('Order creation failed'),{status:502});
  }
  const data={
   do:'link', callbackType:'json', subscription:cfg.product, order_id:order,currency:'rub'
  };
  // Prodamus expects a local date and time in the merchant's Moscow time zone.
  const expires=new Intl.DateTimeFormat('ru-RU',{
   timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'
  }).format(new Date(Date.now()+10*60*1000));
  data.link_expired=expires.replace(',','');
  // Documented Prodamus demo_mode=1 applies only to this checkout link,
  // not the merchant's whole payform (which also sells existing courses).
  // Demo orders are never processed as real club payments.
  if(isDemo)data.demo_mode='1';
  const returnUrl=process.env.NOYA_CLUB_RETURN_URL;
  if(receipt){
   data.urlReturn=receipt.urlReturn;
   data.urlSuccess=receipt.urlSuccess;
  }else if(returnUrl){
   const u=new URL(returnUrl);
   if(u.protocol!=='https:')throw Error('Invalid return URL');
   data.urlReturn=u.href;
   data.urlSuccess=u.href;
  }
  data.signature=signedPayload(data,process.env.NOYA_PRODAMUS_SECRET);
  const upstream=await fetch(cfg.form.href,{method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams(data).toString(),
   redirect:'manual',
   signal:AbortSignal.timeout(12000)
  });
  const raw=(await upstream.text()).trim();
  // Prodamus do=link normally returns a plain URL. Handle JSON and trusted
  // HTTP redirects defensively; never expose upstream details to the client.
  let link=raw;
  try{
   const parsed=JSON.parse(raw);
   if(typeof parsed==='string')link=parsed;
   else if(parsed&&typeof parsed==='object')link=parsed.url||parsed.link||parsed.payment_url||parsed.paymentUrl||parsed.result?.url||parsed.result?.link||raw;
  }catch{}
  const redirect=upstream.status>=300&&upstream.status<400?upstream.headers.get('location'):null;
  const safe=safePaymentLink(link)||(redirect?safePaymentLink(new URL(redirect,cfg.form.href).href):null);
  if(!safe||(!upstream.ok&&!(upstream.status>=300&&upstream.status<400))){
   // Log diagnostics only: no payment URLs, response bodies, PII or signatures.
   const kind=/https?:/i.test(raw)?'unrecognized-url':/<html|<!doctype/i.test(raw)?'html':/подписк|subscription/i.test(raw)?'subscription-error':/подпис|signature|hmac/i.test(raw)?'signature-error':/ошибк|error/i.test(raw)?'provider-error':raw?'other':'empty';
   console.error('NOYA upstream Prodamus:',JSON.stringify({
    status:upstream.status,contentType:String(upstream.headers.get('content-type')||'').slice(0,48),
    responseKind:kind,hasRedirect:!!redirect,length:raw.length
   }));
   throw Object.assign(new Error('Checkout link unavailable'),{status:502});
  }
  if(!(await salesOpen()))return response(res,403,{code:'SALES_CLOSED',error:'Набор в клуб закрыт'});
  if(receipt)web.remember(res,receipt.key);
  return response(res,200,{ok:true,checkoutUrl:safe});
 }catch(err){
  console.error('NOYA checkout:',err.status||500,err.message);
  return response(res,err.status||502,{error:err.status===401?'Open club through Telegram':'Unable to start payment'});
 }
};
