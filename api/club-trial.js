'use strict';
const {verifyTelegram}=require('../lib/noya-prodamus');
const welcome=require('../lib/noya-welcome.cjs');
const base=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
const reply=(res,status,data)=>{res.setHeader('Cache-Control','private,no-store');return res.status(status).json(data)};
async function db(path,options={}){
 const resp=await fetch(base+'/rest/v1/'+path,{...options,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',...(options.headers||{})},signal:AbortSignal.timeout(10000)});
 if(!resp.ok)throw Object.assign(new Error('Database temporarily unavailable'),{status:502});
 return resp.status===204?[]:resp.json();
}
module.exports=async(req,res)=>{
 try{
  if(!['GET','POST'].includes(req.method))return reply(res,405,{error:'Method not allowed'});
  if(!base||!key||!process.env.NOYA_TELEGRAM_BOT_TOKEN)return reply(res,503,{error:'Service unavailable'});
  const raw=req.method==='POST'?req.body?.initData:req.headers['x-telegram-init-data'];
  const user=verifyTelegram(raw,process.env.NOYA_TELEGRAM_BOT_TOKEN);
  if(req.method==='POST')return reply(res,403,{error:'Бесплатные приглашения отключены'});
  const student=(await db('students?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1'))[0]?.id;
  if(req.method==='GET'){
   // Admin preview is based exclusively on verified Telegram initData and the
   // server-owned admins table, never an ID or role supplied by the client.
   const [admins,subs]=await Promise.all([
    db('admins?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1'),
    student?db('noya_verified_club_subscriptions?select=status,start_date,end_date,gift_campaign_id&student_id=eq.'+student+'&status=eq.active&limit=20'):Promise.resolve([])
   ]);
   const adminPreview=admins.length>0;
   const now=Date.now();
   const paidActive=subs.some(t=>t.status==='active'&&(!t.start_date||Date.parse(t.start_date)<=now)&&(!t.end_date||Date.parse(t.end_date)>now));
   const freeAccess=subs.some(t=>t.gift_campaign_id&&t.status==='active'&&(!t.start_date||Date.parse(t.start_date)<=now)&&(!t.end_date||Date.parse(t.end_date)>now));
   const welcomeRequired=paidActive&&!adminPreview&&await welcome.pending(user.id);
   return reply(res,200,{ok:true,adminPreview,trialActive:false,paidActive,freeAccess,welcomeRequired,trialEndsAt:null,courseEnabled:paidActive&&!welcomeRequired});
  }
 }catch(e){
  if(!e.status)console.error('NOYA trial endpoint',e.message);
  return reply(res,e.status||500,{error:e.status===401?'Open in Telegram':'Unable to process trial'});
 }
};
