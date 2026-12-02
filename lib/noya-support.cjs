'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

const guide='NOYA CLUB — Telegram-клуб Евгения Брукса о воспитании собак. Меню → Личный кабинет открывает мини-приложение. На главной есть Управление вниманием, урок о поощрениях и наказаниях, Выбор щенка, подкасты и записи эфиров. Для урока о щенке нажмите Личный кабинет → карточка «Выбор щенка» → «Начать путь» → «Урок 1. Как выбрать щенка при первой встрече». У него нет предыдущих обязательных уроков. Для зачёта видео нужно посмотреть 90%, ускорение допустимо. Новые уроки основного курса открываются по порядку с учётом предыдущего урока и расписания 08:00 МСК. По понедельникам эфиры Евгения, по средам разборы с Дарьей, по пятницам новые видео. Меню → Подписка показывает личный статус и управление продлением. Для закрытого канала нужна действующая подтверждённая оплата или права администратора. Для новой ссылки нажмите Перейти в канал и отправьте заявку.';
function createSupport({env,fetcher,send,account,allowed,subscriptionMessage,app,cb,back,supportUrl,origin,telegram,channel}){
 const dir=env.NOYA_SUPPORT_DIR||'/data/noya-support';
 const file=id=>path.join(dir,String(id)+'.json');
 const locks=new Map();
 const human={text:'Написать Евгению',url:supportUrl};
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
   await send(id,{text:'Обращение передано Евгению. Его ответ придёт сюда. Также можно написать ему напрямую.',reply_markup:{inline_keyboard:[[human],back()]}});
  }catch{
   await send(id,{text:'Автоматическая передача не удалась. Нажмите «Написать Евгению» и перешлите ему описание:\n\n'+details,reply_markup:{inline_keyboard:[[human],back()]}});
  }
 }
 const end=()=>[cb('Вопрос решён','care_done'),cb('Нужен Евгений','care_human')];
 async function save(id,state){
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const temp=file(id)+'.tmp';
  await fs.writeFile(temp,JSON.stringify(state),{mode:0o600});
  await fs.rename(temp,file(id));
 }
 async function read(id){
  try{return JSON.parse(await fs.readFile(file(id),'utf8'));}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
 }
 async function clear(id){await fs.rm(file(id),{force:true});}
 async function answer(id,text,rows=[]){return send(id,{text,reply_markup:{inline_keyboard:[...rows,end(),back()]}});}
 async function handle(id,cmd,message){
  const original=message.reply_to_message;
  const ticket=original?.from?.is_bot&&original.from.username==='NoyaClubBrooksBot'&&/^Обращение NOYA #(\d+)\n/.exec(original.text||'');
  if(!cmd&&ticket&&message.text&&id===await owner()){
   const member=Number(ticket[1]);
   await send(member,{text:'Евгений Брукс:\n'+message.text.slice(0,3900),reply_markup:{inline_keyboard:[end()]}});
   await send(id,{text:'Ответ отправлен участнику.'});return true;
  }
  if(cmd==='menu'){await clear(id);return false;}
  if(cmd==='support'){
   const prior=await read(id);
   if(!prior)await save(id,{history:[],topic:'',attempts:0});
   await answer(id,prior?'Продолжим ваше обращение. Что сейчас видно на экране?':'Я виртуальная помощница NOYA CLUB. Опишите, что вы пытались сделать и что произошло, или выберите тему ниже. Не присылайте пароли и данные карты.',[[cb('Видео и кабинет','care_video'),cb('Канал','care_channel')],[cb('Подписка','care_subscription'),cb('О клубе','care_club')]]);
   return true;
  }
  if(cmd==='care_done'){await clear(id);await send(id,{text:'Спасибо! Если появится новый вопрос, я здесь.',reply_markup:{inline_keyboard:[back()]}});return true;}
  if(cmd&& !cmd.startsWith('care_'))return false;
  const state=await read(id);
  if(!state&&!cmd)return false;
  const s=state||{topic:'',history:[],attempts:0};
  const text=(message.text||message.caption||'').slice(0,1500).replace(/(?:\d[ -]?){13,19}/g,'[номер скрыт]').replace(/(?:пароль|код из смс|код подтверждения)\s*[:=]?\s*\S+/gi,'[секрет скрыт]');
  if(cmd==='care_human'||(!cmd&&/евгени[юя]|позовите человека|живой оператор|нужен оператор/i.test(text))){
   await escalate(id,s);
   return true;
  }
  if(s.escalated&&!cmd&&text){
   try{const recipient=await owner();if(!recipient)throw Error('owner unavailable');await send(recipient,{text:'Обращение NOYA #'+id+'\nДополнение участника: '+text});await send(id,{text:'Дополнение отправлено Евгению.',reply_markup:{inline_keyboard:[end()]}});}
   catch{await send(id,{text:'Дополнение не доставлено. Можно написать напрямую.',reply_markup:{inline_keyboard:[[human]]}});}
   return true;
  }
  if(!cmd&&!text){await answer(id,'Напишите словами, что показано на экране, или пришлите текст ошибки.');return true;}
  const input=cmd?cmd.slice(5):text;
  let topic=cmd?input:/канал|ссылк.*пригла/i.test(text)?'channel':/подписк|списан|оплат/i.test(text)?'subscription':/видео|урок|груз|кабинет|прогресс/i.test(text)?'video':/эфиры|расписани|что.*клуб/i.test(text)?'club':s.topic;
  const repeat=!cmd&&s.topic===topic&&s.attempts>0;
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
    s.lastCheck=status;reply=status+'\n\nСовпадает с тем, что вы ожидали?';rows=[[cb('Управление подпиской','subscription')]];
   }else if(topic==='video'){
    const r=await fetcher(origin+'/healthz',{signal:AbortSignal.timeout(5000)});
    const healthy=r.ok&&(await r.json()).ok===true;
    s.lastCheck=healthy?'Сервер клуба отвечает.':'Сервер не подтвердил готовность.';
    reply=s.lastCheck+' '+(healthy?'Какой урок вы открыли? Напишите, что именно происходит: кабинет не открывается, видео не начинается или просмотр не засчитался.':'Попробуйте открыть кабинет ещё раз через минуту. Если ошибка останется, передам детали для проверки.');
    rows=[[app('Открыть кабинет')]];
   }else if(topic==='club'){reply=guide;}
   else reply='На каком шаге возник вопрос? Напишите, на какую кнопку нажали и что появилось на экране.';
  }catch{reply='Сейчас не удалось получить результат проверки. Если вопрос об оплате, не платите повторно. Можно повторить проверку или обратиться к Евгению.';s.lastCheck='Проверка временно недоступна.';}
  if(!cmd&&s.attempts<4&&env.OPENAI_API_KEY&&env.NOYA_AI_ENABLED==='true'){
   try{
    const result=await fetcher('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{authorization:'Bearer '+env.OPENAI_API_KEY,'content-type':'application/json'},body:JSON.stringify({model:'gpt-4o-mini',max_tokens:330,temperature:0.2,messages:[{role:'system',content:'Ты виртуальная помощница NOYA CLUB. Коротко ответь по-русски про клуб или предложи один следующий шаг и спроси результат. У тебя нет инструментов и полномочий менять оплату, подписку, код или прогресс. Не заявляй о выполненных действиях и не запрашивай секреты. Используй только справку и результат текущей проверки. При неясности предложи кнопку «Нужен Евгений». Не придумывай ссылки. Справка: '+guide+' Текущая подсказка: '+reply},...s.history.slice(-6)]}),signal:AbortSignal.timeout(8000)});
    if(result.ok){const body=await result.json();const advice=body.choices?.[0]?.message?.content;if(typeof advice==='string'&&advice.trim())reply=advice.trim().slice(0,2800);}
   }catch{/* The verified local answer remains available. */}
  }
  if(repeat&&s.attempts>=3)reply+='\n\nЕсли проблема сохраняется, нажмите «Нужен Евгений». Я подготовлю описание для передачи.';
  else if(repeat&&topic==='video'&&reply.startsWith(s.lastCheck))reply=s.lastCheck+' Если видео останавливается, закройте плеер и снова откройте урок из кабинета. Для зачёта нужно посмотреть 90%. Напишите, помогло ли это, или выберите «Нужен Евгений».';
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
