'use strict';
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {test}=require('node:test');
const {createSupport}=require('../lib/noya-support.cjs');

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'noya-care-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const sent=[];
 const support=createSupport({
  env:{NOYA_SUPPORT_DIR:dir},
  send:async(id,payload)=>sent.push({id,...payload}),
  account:async()=>({status:'none'}),
  subscriptionMessage:()=>({text:'Активная подписка не найдена.'}),
  telegram:async()=>[{status:'creator',user:{id:17,username:'jonbrooks13'}}],
  cb:(text)=>({text}),back:()=>[{text:'Меню'}],app:text=>({text}),
 });
 return {sent,support,write:(text,cmd=null)=>support(20,cmd,{text})};
}

test('free-form payment problem keeps its context across the menu and forwards the payment time',async t=>{
 const {sent,write}=await fixture(t);
 await write('Деньги списали, но меня не пускает в канал');
 assert.match(sent.at(-1).text,/повторно платить не нужно/);
 assert.equal(await write('/menu','menu'),false);
 await write('Вчера в 12:30');
 assert.ok(sent.at(-1).reply_markup.inline_keyboard.flat().some(button=>button.text==='Позвать оператора'));
 assert.equal(sent.some(message=>message.id===17),false);
 await write('', 'care_human');
 const ticket=sent.find(message=>message.id===17);
 assert.match(ticket.text,/Вчера в 12:30/);
 assert.match(ticket.text,/Активная подписка не найдена/);
 assert.match(sent.at(-1).text,/Передала/);
});

test('a free-form unresolved issue can reach a human without matching a known topic',async t=>{
 const {sent,write}=await fixture(t);
 await write('У меня проблема с уведомлениями');
 await write('Не помогло, всё ещё нет уведомлений');
 assert.match(sent.at(-1).text,/позвать оператора/);
 assert.equal(sent.some(message=>message.id===17),false);
 await write('', 'care_human');
 assert.match(sent.find(message=>message.id===17).text,/нет уведомлений/);
});

test('care invites the member to write directly or choose a topic',async t=>{
 const {sent,write}=await fixture(t);
 await write('', 'support');
 assert.match(sent.at(-1).text,/^Опишите проблему\. Что у вас происходит\? Напишите прямо в этот чат или выберите/);
 assert.deepEqual(sent.at(-1).reply_markup.inline_keyboard.flat().map(button=>button.text),
  ['Видео и кабинет','Канал','Подписка','О клубе','Меню']);
 await write('Деньги списали, но доступа нет');
 assert.match(sent.at(-1).text,/Активная подписка не найдена/);
 await write('', 'care_subscription');
 assert.match(sent.at(-1).text,/Активная подписка не найдена/);
});


test('a schedule question is not mistaken for a card charge',async t=>{
 const {sent,write}=await fixture(t);
 await write('Где посмотреть расписание клуба?');
 assert.match(sent.at(-1).text,/По понедельникам эфиры/);
 assert.doesNotMatch(sent.at(-1).text,/Активная подписка не найдена/);
});

test('the verified owner can reply to the transferred case',async t=>{
 const {sent,support,write}=await fixture(t);
 await write('У меня проблема с уведомлениями');
 await write('Не помогло');
 await write('', 'care_human');
 const ticket=sent.find(message=>message.id===17);
 await support(17,null,{text:'Проверил настройки.',reply_to_message:{text:ticket.text,
  from:{is_bot:true,username:'NoyaClubBrooksBot'}}});
 assert.match(sent.at(-2).text,/Проверил настройки/);
 assert.equal(sent.at(-2).id,20);
 assert.match(sent.at(-1).text,/Ответ отправлен участнику/);
});
