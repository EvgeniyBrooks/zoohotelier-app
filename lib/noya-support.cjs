'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

const {libraryIssue,checkLibrary}=require('./noya-care-library.cjs');
const unresolved=/не помог|не работа|не открыва|по-прежнему|всё ещё|все еще|не груз|не загру|погас|исчез|не появ|не вижу|не приш|не пуска|не получ|та же ошибка/i;
function identifyTopic(text){
 if(libraryIssue(text))return 'library';
 if(/подписк|(?<![а-яё])списа[нл]|оплат|плат[её]ж|продлен|продлён/i.test(text))return 'subscription';
 if(/канал|ссылк.*пригла/i.test(text))return 'channel';
 if(/видео|урок|гру[зж]|кабинет|прогресс|белый экран|ч[её]рный экран|мини.приложени/i.test(text))return 'video';
 if(/эфиры|расписани|что.*клуб/i.test(text))return 'club';
 return '';
}
const guide='NOYA CLUB — Telegram-клуб Евгения Брукса о воспитании собак. Меню → Личный кабинет открывает мини-приложение. На главной есть Управление вниманием, урок о поощрениях и наказаниях, Выбор щенка, подкасты и записи эфиров. Для урока о щенке нажмите Личный кабинет → карточка «Выбор щенка» → «Начать путь» → «Урок 1. Как выбрать щенка при первой встрече». У него нет предыдущих обязательных уроков. Для зачёта видео нужно посмотреть 90%, ускорение допустимо. Новые уроки основного курса открываются по порядку с учётом предыдущего урока и расписания 08:00 МСК. По понедельникам эфиры Евгения, по средам разборы с Дарьей, по пятницам новые видео. Меню → Подписка показывает личный статус и управление продлением. Для закрытого канала нужна действующая подтверждённая оплата или права администратора. Для новой ссылки нажмите Перейти в канал и отправьте заявку.';
function createSupport({db,env,fetcher,send,account,allowed,subscriptionMessage,app,cb,back,supportUrl,origin,telegram,channel}){
 // Keep support state separate from legacy files created by a different
 // runtime user. The active bot already owns its private lease directory.
 const dir=env.NOYA_SUPPORT_DIR||'/data/.noya-bot/support-v2';
 const legacy=env.NOYA_SUPPORT_LEGACY_DIR||(env.NOYA_SUPPORT_DIR?null:'/data/noya-support');
 const file=(id,root=dir)=>path.join(root,String(id)+'.json');
 let warned=false;
 const locks=new Map(),fallback=new Map();

 async function owner(){
  const admins=await telegram('getChatAdministrators',{chat_id:channel});
  return admins.find(a=>a.status==='creator'&&a.user?.username?.toLowerCase()==='jonbrooks13')?.user.id;
 }
 async function escalate(id,s){
  const summary=s.history.filter(h=>h.role==='user').slice(-3).map(h=>h.content).join('\n');
  const details=(summary||'Участник запросил связь с Евгением.')+(s.lastCheck?'\nРезультат проверки: '+s.lastCheck:'');
  try{
   const recipient=await owner();
   if(!recipient)throw Error('No verified recipient');
   if(!s.escalated){
    await send(recipient,{text:'Обращение NOYA #'+id+'\n'+details+'\n\nОтветьте на это сообщение, чтобы бот доставил ответ участнику.'});
    s.escalated=true;await save(id,s);
   }
   await send(id,{text:'Передала ваше описание на техническую проверку. Ответ придёт в этот чат.',reply_markup:{inline_keyboard:[back()]}});
  }catch{
   await send(id,{text:'Не удалось передать обращение. Напишите «повторить проверку» здесь:\n\n'+details,reply_markup:{inline_keyboard:[back()]}});
  }
 }
 const end=()=>[cb('Вопрос решён','care_done')];
 async function save(id,state){
  try{
   await fs.mkdir(dir,{recursive:true,mode:0o700});
   const temp=file(id)+'.'+require('node:crypto').randomUUID()+'.tmp';
   try{
    await fs.writeFile(temp,JSON.stringify(state),{flag:'wx',mode:0o600});
    await fs.rename(temp,file(id));
   }catch(error){await fs.unlink(temp).catch(()=>{});throw error;}
   fallback.delete(id);
  }catch(error){
   console.warn('NOYA care storage write failed:',error.code||error.name);
   fallback.set(id,structuredClone(state));
  }
 }
 async function read(id){
  if(fallback.has(id))return structuredClone(fallback.get(id));
  try{return JSON.parse(await fs.readFile(file(id),'utf8'));}
  catch(error){
   if(error.code!=='ENOENT'){console.warn('NOYA care storage read failed:',error.code||error.name);return null;}
   if(!legacy)return null;
   try{
    const state=JSON.parse(await fs.readFile(file(id,legacy),'utf8'));
    await save(id,state);
    return state;
   }catch(old){
    if(old.code!=='ENOENT'&&!warned){console.warn('NOYA care legacy state unavailable:',old.code||old.name);warned=true;}
    return null;
   }
  }
 }
 async function clear(id){
  // A tombstone prevents a completed conversation from being imported again.
  if(legacy)return save(id,null);
  try{await fs.rm(file(id),{force:true});fallback.delete(id);}
  catch(error){
   console.warn('NOYA care storage clear failed:',error.code||error.name);
   fallback.set(id,null);
  }
 }
 async function answer(id,text,rows=[]){return send(id,{text,reply_markup:{inline_keyboard:[...rows,end(),back()]}});}
 async function handle(id,cmd,message){
  const original=message.reply_to_message;
  const ticket=original?.from?.is_bot&&original.from.username==='NoyaClubBrooksBot'&&/^Обращение NOYA #(\d+)\n/.exec(original.text||'');
  if(!cmd&&ticket&&message.text&&id===await owner()){
   const member=Number(ticket[1]);
   await send(member,{text:'Евгений Брукс:\n'+message.text.slice(0,3900),reply_markup:{inline_keyboard:[end()]}});
   await send(id,{text:'Ответ отправлен участнику.'});return true;
  }
  if(cmd==='menu')return false;
  if(cmd==='support'){
   const prior=await read(id);
   if(!prior)await save(id,{history:[],topic:'',attempts:0});
   const prompt='Опишите проблему. Что у вас происходит? Напишите прямо в этот чат или выберите один из пунктов ниже.';
   await send(id,{
    text:prior?.history?.length?'Продолжим ваше обращение. '+prompt:prompt,
    reply_markup:{inline_keyboard:[
     [cb('Видео и кабинет','care_video'),cb('Канал','care_channel')],
     [cb('Подписка','care_subscription'),cb('О клубе','care_club')],
     back()
    ]}
   });
   return true;
  }
  if(cmd==='care_done'){await clear(id);await send(id,{text:'Спасибо! Если появится новый вопрос, я здесь.',reply_markup:{inline_keyboard:[back()]}});return true;}
  if(cmd&& !cmd.startsWith('care_'))return false;
  const state=await read(id);
  if(!state&&!cmd&&(!(message.text||message.caption)||/^\//.test(message.text||message.caption)))return false;
  const s=state||{topic:'',history:[],attempts:0};
  const text=(message.text||message.caption||'').slice(0,1500).replace(/(?:\d[ -]?){13,19}/g,'[номер скрыт]').replace(/(?:пароль|код из смс|код подтверждения)\s*[:=]?\s*\S+/gi,'[секрет скрыт]');
  if(cmd==='care_human'||(!cmd&&/позовите человека|позвать оператора|живой оператор|нужен оператор|связаться с евгением/i.test(text))){
   if(!s.history?.some(h=>h.role==='user')){
    await answer(id,'Опишите проблему своими словами. Так у оператора будет информация, с которой можно начать проверку.');
    return true;
   }
   await escalate(id,s);
   return true;
  }
  if(s.escalated&&!cmd&&text){
   try{const recipient=await owner();if(!recipient)throw Error('owner unavailable');await send(recipient,{text:'Обращение NOYA #'+id+'\nДополнение участника: '+text});await send(id,{text:'Добавила уточнение к обращению.',reply_markup:{inline_keyboard:[end()]}});}
   catch{await send(id,{text:'Дополнение не доставлено. Попробуйте отправить его ещё раз.',reply_markup:{inline_keyboard:[back()]}});}
   return true;
  }
  if(!cmd&&!text){await answer(id,'Напишите словами, что показано на экране, или пришлите текст ошибки.');return true;}
  const detected=cmd?cmd.slice(5):identifyTopic(text);
  const pendingLibrary=!cmd&&s.topic==='library'&&!s.libraryLesson&&detected==='video'&&!unresolved.test(text);
  const topic=pendingLibrary?'library':detected||s.topic;
  const repeat=!cmd&&s.topic===topic&&s.attempts>0;
  if(s.topic!==topic)s.lastCheck=null;
  s.attempts=repeat?s.attempts+1:1;s.topic=topic;
  if(!cmd)s.history.push({role:'user',content:text});
  let reply='',rows=[];
  try{
   if(topic==='channel'){
    const ok=await allowed(id);s.lastCheck=ok?'Доступ к каналу подтверждён.':'Подтверждённый доступ к каналу не найден.';
    reply=s.lastCheck+(ok?' Нажмите кнопку ниже: бот выдаст свежую ссылку и проверит заявку.':' Если оплата уже прошла, повторно платить не нужно. Сообщите, когда вы платили и что показывает раздел «Подписка».');
    rows=[ok?[cb('Получить новую ссылку','channel')]:[cb('Проверить подписку','care_subscription')]];
   }else if(topic==='subscription'){
    const status=subscriptionMessage(await account(id)).text;
    s.lastCheck=status;
    reply=status+'\n\n'+(/оплат|плат[её]ж|(?<![а-яё])списа[нл]/i.test(text)
      ?'Если списание уже прошло, повторно платить не нужно. Если доступ ещё закрыт, напишите дату и примерное время оплаты по Москве. По этим данным оператор сможет найти платёж.'
      :'Совпадает с тем, что вы ожидали?');
    rows=[[cb('Управление подпиской','subscription')]];
   }else if(topic==='library'){
    reply=await checkLibrary({db,id,text,state:s});s.lastCheck=reply;rows=[[app('Открыть кабинет')]];
   }else if(topic==='video'){
    reply=await require('./noya-care-diagnose.cjs').diagnose({id,account,fetcher,origin,text,state:s});s.lastCheck=reply;
    rows=[[app('Открыть кабинет')]];
   }else if(topic==='club'){reply=guide;}
   else reply='На каком шаге возник вопрос? Напишите, на какую кнопку нажали и что появилось на экране.';
  }catch{reply=topic==='library'?'Не получилось прочитать отметки из вашей библиотеки. Напишите «проверить ещё раз», и я повторю проверку.':'Сейчас не удалось получить результат проверки. Если вопрос об оплате, не платите повторно. Напишите, что сейчас видно на экране.';s.lastCheck='Проверка временно недоступна.';}
  if(!cmd&&topic!=='library'&&topic!=='club'&&(topic!=='video'||/как (?:открыть|найти)|где (?:найти|урок)/i.test(text))&&s.attempts<4&&env.OPENAI_API_KEY&&env.NOYA_AI_ENABLED==='true'){
   try{
    const result=await fetcher('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{authorization:'Bearer '+env.OPENAI_API_KEY,'content-type':'application/json'},body:JSON.stringify({model:'gpt-4o-mini',max_tokens:330,temperature:0.2,messages:[{role:'system',content:'Ты виртуальная помощница NOYA CLUB. Сначала разберись, что человек пытается сделать. Используй подтверждённую диагностику и предложи конкретное решение, если оно есть. После шага спроси, получилось ли. Не повторяй действие, которое уже не помогло. У тебя нет инструментов и полномочий менять оплату, подписку, код или прогресс. Не заявляй о выполненных действиях и не запрашивай секреты. Используй только справку и результат текущей проверки. Если информации мало, задай один конкретный вопрос. Пиши естественно. Не придумывай ссылки. Справка: '+guide+' Текущая подсказка: '+reply},...s.history.slice(-6)]}),signal:AbortSignal.timeout(8000)});
    if(result.ok){const body=await result.json();const advice=body.choices?.[0]?.message?.content;if(typeof advice==='string'&&advice.trim())reply=advice.trim().slice(0,2800);}
   }catch{/* The verified local answer remains available. */}
  }
  const reportedPaymentTime=topic==='subscription'&&/\d{1,2}[:.]\d{2}|сегодня|вчера|\d{1,2} (?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)/i.test(text)
    &&s.history.some(h=>h.role==='user'&&/оплат|плат[её]ж|(?<![а-яё])списа[нл]/i.test(h.content));
  const stillBroken=repeat&&unresolved.test(text);
  if(!cmd&&(reportedPaymentTime||stillBroken||(!topic&&s.attempts>=2)||s.lastCheck==='Проверка временно недоступна.')){
   reply+='\n\nМогу позвать оператора и передать ему описание и результаты проверки.';
   rows.push([cb('Позвать оператора','care_human')]);
  }
  s.history.push({role:'assistant',content:reply});s.history=s.history.slice(-8);
  await save(id,s);await answer(id,reply,rows);return true;
 }
 return async(id,cmd,m)=>{
  const previous=locks.get(id)||Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>handle(id,cmd,m));locks.set(id,next);
  try{return await next;}finally{if(locks.get(id)===next)locks.delete(id);}
 };
}
module.exports={createSupport};
