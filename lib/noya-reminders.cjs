'use strict';
const moscow=ms=>new Date(ms+10800000).toISOString();
const date=ms=>moscow(ms).slice(0,10);
const pretty=ms=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long'}).format(ms);
function chargeMessage(row){
 const amount=Number(row.price).toLocaleString('ru-RU',{minimumFractionDigits:0});
 return {
  text:'Привет! Через два дня, '+pretty(Date.parse(row.due_at))+', с карты автоматически спишется '+amount+' ₽ за следующие 30 дней в NOYA CLUB.\n\nЕсли хочешь продолжить занятия, ничего делать не нужно 🐾',
  reply_markup:{inline_keyboard:[[{text:'Управлять подпиской',callback_data:'noya:subscription'}]]}
 };
}
function reminders({db,send,now=Date.now}){
 let busy=false;
 async function once(row,kind,makeMessage){
  const key={subscription_id:row.subscription_id,due_at:row.due_at,kind};
  const filter='subscription_id=eq.'+key.subscription_id+'&due_at=eq.'+encodeURIComponent(key.due_at);
  const claims=await db('noya_renewal_notices?select=subscription_id',{method:'POST',body:key,
   headers:{Prefer:'resolution=ignore-duplicates,return=representation'}});
  if(!claims.length)return;
  const mark=state=>db('noya_renewal_notices?'+filter+'&kind=eq.'+kind,{method:'PATCH',
   body:{state,...(state==='sent'?{sent_at:new Date(now()).toISOString()}:{})}});
  try{
   const [current]=await db('noya_renewal_schedule?select=*&'+filter);
   if(!current||current.telegram_id!==row.telegram_id||current.student_id!==row.student_id)return await mark('skipped');
   const payload=await makeMessage(current);
   if(!payload)return await mark('skipped');
   await send(Number(current.telegram_id),payload);
  }catch(e){
   await mark('failed');throw e;
  }
  await mark('sent');
 }
 async function sweep(){
  const at=now(),hour=Number(moscow(at).slice(11,13));
  if(busy||hour<10||hour>=20)return;
  busy=true;
  try{
   const rows=await db('noya_renewal_schedule?select=*&notice_day=eq.'+date(at)+'&order=subscription_id');
   for(const row of rows){
    if(row.notice_day!==date(now())||date(Date.parse(row.due_at))!==date(now()+2*86400000))continue;
    try{await once(row,'charge',chargeMessage);}catch{console.error('NOYA charge reminder failed');}
   }
  }finally{busy=false;}
 }
 function start(){
  const run=()=>sweep().catch(()=>console.error('NOYA renewal schedule unavailable'));
  void run();setInterval(run,15*60000).unref();
 }
 return {sweep,start};
}
module.exports={reminders,chargeMessage};
