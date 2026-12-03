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
 return {sent,write:(text,cmd=null)=>support(20,cmd,{text})};
}

test('free-form payment problem keeps its context across the menu and forwards the payment time',async t=>{
 const {sent,write}=await fixture(t);
 await write('Деньги списали, но меня не пускает в канал');
 assert.match(sent.at(-1).text,/повторно платить не нужно/);
 assert.equal(await write('/menu','menu'),false);
 await write('Вчера в 12:30');
 const ticket=sent.find(message=>message.id===17);
 assert.match(ticket.text,/Вчера в 12:30/);
 assert.match(ticket.text,/Активная подписка не найдена/);
 assert.match(sent.at(-1).text,/Передала/);
});

test('a free-form unresolved issue can reach a human without matching a known topic',async t=>{
 const {sent,write}=await fixture(t);
 await write('У меня проблема с уведомлениями');
 await write('Не помогло, всё ещё нет уведомлений');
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
