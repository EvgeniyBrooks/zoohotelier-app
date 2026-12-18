'use strict';
const crypto=require('node:crypto');
const {verifyTelegram}=require('./noya-prodamus.js');
const {lifecycle}=require('./noya-lifecycle.cjs');
const welcome=require('./noya-welcome.cjs');
const browser=require('./noya-browser.cjs');
const ORIGIN='https://noya-club-joka13.msk1.amvera.tech';
const CHANNEL='-1004454031969';
const BOT_COMMAND=/^\/(start|menu|chat|login)(?:@NoyaClubBrooksBot)?(?:\s+([a-z]+))?(?:\s|$)/i;
const MENU_DESTINATIONS=new Set(['channel','community','subscription','support','login']);
const COMMENTS='-1005973812390';
const COMMUNITY_GROUP='-1005684126324';
const SUPPORT='https://t.me/m/RC7qGJtgNWVi';
const WEBHOOK=ORIGIN+'/api/telegram-bot';
const UPDATE_TYPES=['message','callback_query','chat_join_request','chat_member'];
const cb=(text,data)=>({text,callback_data:'noya:'+data});
const app=text=>({text,web_app:{url:ORIGIN+'/club.html?view=cabinet'}});
const back=()=>[cb('Вернуться в меню ↩️','menu')];
const welcomeMessage=()=>({
 text:'Оплата подтверждена. Посмотри приветствие или нажми «Пропустить видео», чтобы сразу перейти в меню клуба.',
 reply_markup:{inline_keyboard:[[app('Открыть NOYA CLUB')],[cb('Войти в браузере','login')]]}
});
function menu(){return {text:'NOYA CLUB by Brooks\n\nВыберите раздел',reply_markup:{inline_keyboard:[
 [app('Личный кабинет')],[cb('Перейти в канал','channel')],
 [cb('Общий чат и подгруппы','community')],[cb('Моя подписка','subscription')],[cb('Служба заботы','support')],[cb('Войти в браузере','login')]
]}};}
function stamp(value){const n=typeof value==='string'?Date.parse(value):NaN;return Number.isFinite(n)?n:null;}
function selectSubscription(rows,trial,now=Date.now()){
 const periods=rows.map(row=>{
  const start=stamp(row.start_date),end=stamp(row.end_date);
  const invalid=(row.start_date!=null&&start===null)||(row.end_date!=null&&end===null)||(start!==null&&end!==null&&end<=start);
  let status='inactive';
  if(['cancelled','canceled'].includes(row.status))status='cancelled';
  else if(row.status==='expired')status='expired';
  else if(row.status==='active'&&!invalid)status=end!==null&&end<=now?'expired':start!==null&&start>now?'scheduled':'active';
  return {row,start,end,status};
 });
 const newest=(a,b)=>(b.start??-Infinity)-(a.start??-Infinity)||(stamp(b.row.created_at)??0)-(stamp(a.row.created_at)??0);
 const current=periods.filter(p=>p.status==='active').sort(newest);
 const scheduled=periods.filter(p=>p.status==='scheduled').sort((a,b)=>a.start-b.start);
 const selected=current[0]||scheduled[0]||periods.sort(newest)[0];
 if(!current.length&&trial&&stamp(trial.starts_at)!==null&&stamp(trial.starts_at)<=now&&stamp(trial.ends_at)>now)return {status:'trial',end:trial.ends_at,next:null};
 return selected?{status:selected.status,end:selected.row.end_date,next:selected.status==='active'&&!selected.row.autorenew_cancelled_at?selected.row.next_payment_date:null,autoRenewCancelled:!!selected.row.autorenew_cancelled_at,freeAccess:!!selected.row.gift_campaign_id}:{status:'none',end:null,next:null};
}
function date(value){return stamp(value)===null?null:new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value));}
function subscriptionMessage(s){
 const states={active:'✅ Активна',trial:'🎁 Пробный доступ',cancelled:'Автопродление отключено',expired:'Срок подписки истёк',scheduled:'Подписка ещё не началась',inactive:'Неактивна',none:'Подписка не оформлена'};
 let text='Статус подписки на NOYA CLUB:\n'+states[s.status];
 if(s.status==='active')text+='\n'+(s.freeAccess?'Бесплатный бессрочный доступ по приглашению.\nЭтот доступ не создаёт платежей или автосписаний.':s.autoRenewCancelled?'Автопродление отключено.\nОплаченный доступ до: '+date(s.end)+' (МСК)':date(s.next)?'Следующее списание: '+date(s.next):'Дата следующего списания пока не получена от платёжного сервиса.');
 if(s.status==='trial'&&date(s.end))text+='\nДоступ до: '+date(s.end)+' (МСК)\nАвтосписаний нет.';
 return {text,reply_markup:{inline_keyboard:[[cb('Перейти в канал','channel')],[cb('Отменить подписку','cancel')],[cb('Продление подписки','renew')],back()]}};
}
function createBot({env=process.env,fetcher=fetch,signal,now=()=>Date.now(),schedulePoll=(fn,delay)=>setTimeout(fn,delay).unref()}={}){
 const token=env.NOYA_TELEGRAM_BOT_TOKEN;
 const secret=()=>crypto.createHmac('sha256',token||'').update('NOYA CLUB telegram webhook v1').digest('hex');
 const seen=new Map(),careLaunches=new Map(),loginRequests=new Map();
 async function telegram(method,body={},timeout=12000){
  const r=await fetcher('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
  const data=await r.json();
  if(!r.ok||!data.ok)throw new Error('Telegram '+method+' failed ('+(data.error_code||r.status)+')');
  return data.result;
 }
 async function db(path,options={}){
  if(!env.NEXT_PUBLIC_SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY)throw new Error('Membership database not configured');
  const r=await fetcher(env.NEXT_PUBLIC_SUPABASE_URL+'/rest/v1/'+path,{...options,body:options.body===undefined?undefined:JSON.stringify(options.body),headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(10000),cache:'no-store'});
  const data=await r.json().catch(()=>null);if(!r.ok||(!options.method&&!Array.isArray(data)))throw new Error('Membership database unavailable');return data||[];
 }
 async function account(id){
  const students=await db('students?select=id&telegram_id=eq.'+encodeURIComponent(id)+'&limit=1');
  if(!students.length)return {status:'none',end:null,next:null};
  const sid=encodeURIComponent(students[0].id),rows=[];
  for(let offset=0;;offset+=1000){
   const page=await db('noya_verified_club_subscriptions?select=status,start_date,end_date,next_payment_date,created_at,autorenew_cancelled_at,gift_campaign_id&student_id=eq.'+sid+'&order=created_at.desc,id.desc&limit=1000&offset='+offset);
   rows.push(...page);if(page.length<1000)break;
  }
  return selectSubscription(rows,null,now());
 }
 async function allowed(id,chatId=CHANNEL){
  const admins=await db('admins?select=id&telegram_id=eq.'+encodeURIComponent(id)+'&limit=1');
  if(admins.length)return true;
  const students=await db('students?select=id&telegram_id=eq.'+encodeURIComponent(id)+'&limit=1');
  if(!students.length)return false;
  const student=encodeURIComponent(students[0].id);
  const at=encodeURIComponent(new Date(now()).toISOString());
  if(chatId===COMMUNITY_GROUP){
   // Only this individual pass includes the community. Recheck ownership and validity on every request.
   const pass='561dbe01-cacb-4922-89df-8cb5cba020eb';
   const grants=await db('club_subscriptions?select=id&id=eq.'+pass+'&student_id=eq.'+student+'&status=eq.active&gift_campaign_id=not.is.null&price=eq.0&start_date=lte.'+at+'&end_date=is.null&limit=1');
   if(grants.some(row=>row.id===pass))return true;
  }
  const filter='&student_id=eq.'+student+'&status=eq.active&gift_campaign_id=is.null&price=gt.0&start_date=lte.'+at+'&end_date=gt.'+at;
  for(let offset=0;;offset+=1000){
   const periods=await db('club_subscriptions?select=prodamus_subscription_id'+filter+'&prodamus_subscription_id=not.is.null&order=id&limit=1000&offset='+offset);
   for(const period of periods){
    if(!period.prodamus_subscription_id)continue;
    const product=encodeURIComponent('noya:'+period.prodamus_subscription_id);
    const payments=await db('noya_confirmed_club_payments_v?select=id&student_id=eq.'+student+'&product_id=eq.'+product+'&limit=1');
    if(payments.length)return true;
   }
   if(periods.length<1000)return false;
  }
 }
 const send=(id,payload)=>telegram('sendMessage',{chat_id:id,...payload});
 const support=require('./noya-support.cjs').createSupport({db,env,fetcher,send,account,allowed,subscriptionMessage,app,cb,back,supportUrl:SUPPORT,origin:ORIGIN,telegram,channel:CHANNEL});
 const operations=lifecycle({db,telegram,allowed,send,env,fetcher,now});
 async function processUpdate(update){
  if(update.chat_member)return operations.memberEvent(update.chat_member);
  if(update.chat_join_request){
   const j=update.chat_join_request;
   const chatId=String(j.chat?.id);
   if([CHANNEL,COMMUNITY_GROUP,COMMENTS].includes(chatId)&&Number.isSafeInteger(j.from?.id)){
    if(await allowed(j.from.id,chatId)){
     if(await welcome.pending(j.from.id,env,fetcher)){
      await send(j.user_chat_id||j.from.id,welcomeMessage()).catch(()=>console.warn('NOYA welcome message unavailable for join requester'));
      await telegram('declineChatJoinRequest',{chat_id:chatId,user_id:j.from.id});
      return;
     }
     // Record before approval so a restart cannot lose the eventual expiry check.
     await operations.track(j.from.id,'member',undefined,chatId);
     await telegram('approveChatJoinRequest',{chat_id:chatId,user_id:j.from.id});
    }else await telegram('declineChatJoinRequest',{chat_id:chatId,user_id:j.from.id});
   }
   return;
  }
  const comment=update.message;
  if(String(comment?.chat?.id)===COMMENTS&&!comment.new_chat_members&&!comment.left_chat_member&&comment.from&&!comment.from.is_bot&&!comment.sender_chat){
   if(!await allowed(comment.from.id,COMMENTS))await telegram('deleteMessage',{chat_id:COMMENTS,message_id:comment.message_id});
   return;
  }
  const c=update.callback_query,m=c?.message||update.message,user=c?.from||m?.from;
  if(!m||m.chat?.type!=='private'||!Number.isSafeInteger(user?.id)||m.chat.id!==user.id||user.is_bot)return;
  // A private, admin-only upload returns to the sender. No target ID in the caption.
  if(!c&&m.caption?.trim()==='/round'&&(m.video||m.document)){
   const admins=await db('admins?select=id&telegram_id=eq.'+encodeURIComponent(user.id)+'&limit=1');
   if(!admins.length)return;
   const file=m.video||m.document;
   if(file.mime_type!=='video/mp4'||!file.file_id||!file.file_size||file.file_size>19000000||
      (m.video&&(file.width!==file.height||file.duration>60))){
    await send(user.id,{text:'Пришли квадратный MP4 до 60 секунд и 19 МБ с подписью /round.'});
    return;
   }
   try{
    const info=await telegram('getFile',{file_id:file.file_id});
    if(!/^(documents|videos)\/[a-zA-Z0-9_.-]+$/.test(info.file_path)||info.file_size>19000000)throw Error();
    const response=await fetcher('https://api.telegram.org/file/bot'+token+'/'+info.file_path,{signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!response.ok)throw Error();
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength!==file.file_size)throw Error();
    const form=new FormData();
    form.set('chat_id',String(user.id));
    if(m.video)form.set('length',String(file.width));
    form.set('video_note',new Blob([bytes],{type:'video/mp4'}),'round.mp4');
    const result=await fetcher('https://api.telegram.org/bot'+token+'/sendVideoNote',{method:'POST',body:form,signal:AbortSignal.timeout(25000)});
    const sent=await result.json();
    if(!result.ok||!sent.ok||!sent.result?.video_note)throw Error();
   }catch{
    // Never replay an ambiguous send or log the file URL.
    await send(user.id,{text:'Не удалось подтвердить отправку кружочка. Проверь чат перед повтором.'}).catch(()=>{});
   }
   return;
  }
  const match=BOT_COMMAND.exec(m.text||'');
  const typed=match?.[1].toLowerCase(),destination=match?.[2]?.toLowerCase();
  const startDestination=typed==='start'&&MENU_DESTINATIONS.has(destination)?destination:'menu';
  const command=c?.data?.startsWith('noya:')?c.data.slice(5):typed==='chat'?'community':typed?startDestination:null;
  const id=user.id;
  if(c)telegram('answerCallbackQuery',{callback_query_id:c.id}).catch(error=>{
   if(!error.message.endsWith('(400)'))console.warn('NOYA callback acknowledgement failed');
  });
  if(command==='login'||typed==='login'){
   const at=now();
   for(const [key,end] of loginRequests)if(end<=at)loginRequests.delete(key);
   if(loginRequests.has(id))return send(id,{text:'Код уже запрошен. Подожди 15 секунд, прежде чем запросить новый.'});
   loginRequests.set(id,at+15000);
   try{
    const [admins,sub]=await Promise.all([db('admins?select=id&telegram_id=eq.'+id+'&limit=1'),account(id)]);
    if(admins.length)return send(id,{text:'Для администраторов вход доступен только в мини-приложении.'});
    if(sub.status!=='active')return send(id,{text:'На этом аккаунте нет действующего доступа в клуб. Проверь аккаунт в «Моя подписка».',reply_markup:{inline_keyboard:[[cb('Моя подписка','subscription')],back()]}});
    const code=await browser.issue(user,sub.end?Date.parse(sub.end):Infinity,env,now());
    return await send(id,{parse_mode:'HTML',link_preview_options:{is_disabled:true},
     reply_markup:{inline_keyboard:[[{text:'Открыть страницу входа',url:ORIGIN+'/login'}]]},
     text:'<b>Вход в NOYA CLUB через браузер</b>\n\nОткрой в Safari, Chrome или на компьютере\n'+ORIGIN+'/login\n\nСкопируй код и вставь на странице клуба\n<code>'+code+'</code>\n\nКод действует 5 минут и подходит для одного входа. Никому его не пересылай, даже службе заботы.'});
   }catch{
    loginRequests.delete(id);
    return send(id,{text:'Сейчас не удалось выдать код. Попробуй /login через минуту.'});
   }
  }
  if(command==='menu'){
   const started=now();
   try{
    await send(id,await welcome.pending(id,env,fetcher)?welcomeMessage():menu());
    console.info('NOYA menu sent',JSON.stringify({elapsedMs:now()-started,source:c?'button':'command'}));
   }catch(error){
    console.warn('NOYA menu send failed',JSON.stringify({elapsedMs:now()-started,source:c?'button':'command'}));
    throw error;
   }
   return;
  }
  if(await support(id,command,m))return;
  if(!command)return;
  if(command==='subscription')return send(id,subscriptionMessage(await account(id)));
  if(command==='cancel'){
   const targets=await operations.cancelPrompt(id);
   if(!targets.length)return send(id,{text:'Нет активной платной подписки с включённым автопродлением. Пробный доступ не создаёт автосписаний.',reply_markup:{inline_keyboard:[[cb('Статус подписки','subscription')],back()]}});
   return send(id,{text:'Отключить автопродление NOYA CLUB?\n\nНовые списания по выбранной подписке прекратятся после подтверждения Prodamus. Оплаченный доступ сохранится до конца срока. Для возвращения после его окончания потребуется новая подписка.',reply_markup:{inline_keyboard:[...targets.map(t=>[{text:'Отключить автопродление · до '+date(t.end),callback_data:t.callback}]),[cb('Оставить подписку','subscription')],back()]}});
  }
  if(command.startsWith('stop:')){
   const result=await operations.confirmCancellation(id,command);
   if(result.notified)return;
   const text=result.state==='confirmed'?'Автопродление уже отключено. Оплаченный доступ сохраняется до '+date(result.end)+' (МСК).':result.state==='pending'?'Запрос на отключение сохранён. Prodamus пока не подтвердил отмену. Бот повторит запрос автоматически и сообщит результат.':'Подтверждение недействительно или устарело. Откройте «Подписку» и повторите отмену.';
   return send(id,{text,reply_markup:{inline_keyboard:[[cb('Статус подписки','subscription')],back()]}});
  }
  if(command==='renew')return send(id,{text:'Продление подписки NOYA CLUB\n\nОткройте личный кабинет, чтобы проверить условия и оформить доступ. Если подписка активна и автопродление включено у платёжного сервиса, повторно оформлять её не нужно.',reply_markup:{inline_keyboard:[[app('Открыть личный кабинет')],[cb('Статус подписки','subscription')],back()]}});
  if(command==='community'){
   if(await welcome.pending(id,env,fetcher))return send(id,welcomeMessage());
   if(!await allowed(id,COMMUNITY_GROUP))return send(id,{text:'Сообщество доступно по действующей оплаченной подписке NOYA CLUB. Оформить подписку можно в личном кабинете.',reply_markup:{inline_keyboard:[[app('Личный кабинет')],back()]}});
   const invite=await telegram('createChatInviteLink',{chat_id:COMMUNITY_GROUP,name:'NOYA '+id,expire_date:Math.floor(now()/1000)+3600,creates_join_request:true});
   return send(id,{text:'Общий чат и подгруппы NOYA CLUB\n\nОткройте группу «Noya | Сообщество» и выберите «Общий чат» или другую тему. Если вы ещё не в группе, отправьте заявку по ссылке. Бот проверит доступ. Ссылка действует 1 час.',reply_markup:{inline_keyboard:[[{text:'Открыть общий чат и темы',url:invite.invite_link}],back()]}});
  }
  if(command==='channel'){
   if(await welcome.pending(id,env,fetcher))return send(id,welcomeMessage());
   if(!await allowed(id))return send(id,{text:'Канал доступен по действующей оплаченной подписке NOYA CLUB. Оформить подписку можно в личном кабинете.',reply_markup:{inline_keyboard:[[app('Личный кабинет')],back()]}});
   const member=await telegram('getChatMember',{chat_id:CHANNEL,user_id:id});
   if(member.status==='kicked')await telegram('unbanChatMember',{chat_id:CHANNEL,user_id:id,only_if_banned:true});
   const invite=await telegram('createChatInviteLink',{chat_id:CHANNEL,name:'NOYA '+id,expire_date:Math.floor(now()/1000)+3600,creates_join_request:true});
   return send(id,{text:'Закрытый канал NOYA CLUB\n\nАнонсы, видео и заметки Евгения. Отправьте заявку по кнопке — бот проверит доступ и впустит вас. Ссылка действует 1 час.',reply_markup:{inline_keyboard:[[{text:'Перейти в канал',url:invite.invite_link}],back()]}});
  }
 }
 async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
  if(req.query?.action==='open-care'){
   let id;
   try{id=Number(verifyTelegram(req.body?.initData,token,now()).id);}
   catch{return res.status(401).json({error:'Telegram login required'});}
   const time=now();
   for(const [user,expires] of careLaunches)if(expires<=time)careLaunches.delete(user);
   if(careLaunches.has(id))return res.status(429).json({error:'Please wait'});
   careLaunches.set(id,time+10000);
   try{await support(id,'support',{});return res.status(200).json({ok:true});}
   catch{careLaunches.delete(id);return res.status(502).json({error:'Could not open care'});}
  }
  const supplied=req.headers?.['x-telegram-bot-api-secret-token'];
  if(!token||typeof supplied!=='string'||!/^[a-f0-9]{64}$/.test(supplied)||!crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(secret())))return res.status(403).json({error:'Forbidden'});
  const update=req.body;
  if(!Number.isSafeInteger(update?.update_id))return res.status(400).json({error:'Invalid update'});
  try{
   await dispatch(update);
   return res.status(200).json({ok:true});
  }catch(error){console.error('NOYA bot update failed:',error.message.startsWith('Telegram ')?error.message:'Membership request unavailable');return res.status(503).json({error:'Temporarily unavailable'});}
 }
 async function dispatch(update){
  for(const [key,entry] of seen)if(entry.done&&entry.at<now()-86400000)seen.delete(key);
  const previous=seen.get(update.update_id);
  if(previous)return previous.promise;
  const entry={at:now(),done:false};
  entry.promise=processUpdate(update).then(()=>{entry.done=true;}).catch(error=>{seen.delete(update.update_id);throw error;});
  seen.set(update.update_id,entry);
  return entry.promise;
 }
 let polling=false,offset,failedAttempts=0;
 async function poll(){
  if(signal?.aborted)return;
  let delay=0;
  try{
   const updates=await telegram('getUpdates',{offset,timeout:20,allowed_updates:UPDATE_TYPES},28000);
   for(const update of updates){
    if(signal?.aborted)return;
    try{await dispatch(update);}
    catch(error){
     failedAttempts++;
     console.warn('NOYA Telegram update failed:',JSON.stringify({
      attempt:failedAttempts,kind:UPDATE_TYPES.find(type=>Object.hasOwn(update,type)),
      reason:/^Telegram /.test(error.message)?error.message:error.code||error.name
     }));
     if(failedAttempts<3)throw error;
    }
    failedAttempts=0;
    offset=update.update_id+1;
   }
   if(updates.length)console.info('NOYA Telegram updates processed:',updates.length);
  }catch(error){
   if(signal?.aborted)return;
   delay=2000;
   console.warn('NOYA Telegram polling retry:',/^Telegram /.test(error.message)?error.message:error.name);
  }
  if(!signal?.aborted)schedulePoll(poll,delay);
 }
 async function bootstrap(){
  if(!token||polling)return;
  const me=await telegram('getMe');
  if(me.username!=='NoyaClubBrooksBot'){console.error('NOYA bot setup skipped: unexpected bot identity');return;}
  const info=await telegram('getWebhookInfo');
  if(info.url&&info.url!==WEBHOOK){console.error('NOYA bot setup skipped: another webhook is configured');return;}
  if(info.url)await telegram('deleteWebhook',{drop_pending_updates:false});
  if(signal?.aborted)return;
  polling=true;
  schedulePoll(poll,0);
  const timer=operations.start();
  signal?.addEventListener('abort',()=>clearInterval(timer),{once:true});
  console.info('NOYA Telegram long polling started');
  try{
  const commands=[
   {command:'menu',description:'Меню участника NOYA CLUB'},
   {command:'login',description:'Войти в клуб через браузер'},
   {command:'chat',description:'Общий чат и подгруппы'},
   {command:'start',description:'Открыть NOYA CLUB'}
  ];
  await telegram('setMyCommands',{commands,scope:{type:'all_private_chats'},language_code:'ru'});
  await telegram('setMyCommands',{commands,scope:{type:'all_private_chats'}});
  await telegram('setChatMenuButton',{menu_button:{type:'web_app',text:'Меню',web_app:{url:ORIGIN+'/club-menu.html'}}});
  console.log('NOYA member bot menu configured');
  const rights=await telegram('getChatMember',{chat_id:CHANNEL,user_id:me.id});
  console.log('NOYA channel automation permissions:',JSON.stringify({admin:rights.status==='administrator',invite:!!rights.can_invite_users,restrict:!!rights.can_restrict_members}));
  for(const chat_id of [COMMUNITY_GROUP,COMMENTS]){
   try{const r=await telegram('getChatMember',{chat_id,user_id:me.id});console.log('NOYA group rights',chat_id,JSON.stringify({invite:!!r.can_invite_users,restrict:!!r.can_restrict_members,remove:!!r.can_delete_messages}));}catch{console.warn('NOYA missing group rights',chat_id);}
  }
  }catch{
   if(!signal?.aborted)console.warn('NOYA bot menu setup unavailable');
  }
 }
 return {handler,bootstrap,secret};
}
const bot=createBot();
module.exports={...bot,createBot,selectSubscription,subscriptionMessage,menu,SUPPORT,CHANNEL};
