'use strict';
const {configuredPayformURL,signedPayload}=require('./noya-prodamus');
const day=86400000;
function moscowDate(ms){
 return new Date(ms+3*3600000).toISOString().slice(0,16).replace('T',' ');
}
async function syncDates(env=process.env,request=fetch,now=Date.now()){
 const form=configuredPayformURL(env.NOYA_PRODAMUS_FORM_URL);
 const key=env.SUPABASE_SERVICE_ROLE_KEY, secret=env.NOYA_PRODAMUS_SECRET;
 if(!form||!key||!secret||!env.NEXT_PUBLIC_SUPABASE_URL||env.NOYA_PRODAMUS_ENABLE!=='1'||env.NOYA_PRODAMUS_TEST_MODE==='1')return;
 async function db(path,body){
  const res=await request(env.NEXT_PUBLIC_SUPABASE_URL+'/rest/v1/'+path,{
   method:body?'POST':'GET',headers:{apikey:key,Authorization:'Bearer '+key,
    'Content-Type':'application/json',...(body?{Prefer:'resolution=merge-duplicates,return=minimal'}:{})},
   body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('Billing database unavailable');
  if(!body)return res.json();
 }
 const jobs=await db('noya_billing_pending?select=*&order=target_at.asc');
 for(const job of jobs){
  const target=Date.parse(job.target_at), paid=Date.parse(job.paid_at);
  if(job.plan!==env.NOYA_PRODAMUS_SUBSCRIPTION_ID||!/^\d{1,30}$/.test(job.profile)||
    !Number.isFinite(target-paid)||target<=now+3600000||target-paid>35*day||
    moscowDate(target).slice(0,10)<=moscowDate(paid+30*day).slice(0,10))continue;
  try{
   const data={subscription:job.plan,auth_type:'profile',profile:job.profile,date:moscowDate(target)};
   const res=await request(new URL('/rest/setSubscriptionPaymentDate/',form).href,{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({...data,signature:signedPayload(data,secret)}).toString(),
    redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!res.ok||(await res.text()).trim()!=='success'){
    console.error('NOYA billing date not confirmed',res.status);continue;
   }
   await db('noya_billing_sync?on_conflict=subscription_id',{subscription_id:job.subscription_id,
    target_at:job.target_at,synced_at:new Date(now).toISOString()});
  }catch{console.error('NOYA billing date sync failed');}
 }
}
function start(){
 async function tick(){
  try{await syncDates();}catch{console.error('NOYA billing schedule unavailable');}
  finally{setTimeout(tick,300000).unref();}
 }
 void tick();
}
module.exports={syncDates,start};
