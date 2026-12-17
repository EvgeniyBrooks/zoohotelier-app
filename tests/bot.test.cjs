const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createBot,selectSubscription,subscriptionMessage,menu,SUPPORT}=require('../lib/noya-bot.cjs');
const now=Date.parse('2026-11-23T12:00:00Z');
test('status uses real Moscow next charge date and never invents one',()=>{
 const s=selectSubscription([{status:'active',start_date:'2026-11-01T00:00:00Z',end_date:'2026-12-01T00:00:00Z',next_payment_date:'2026-11-28T22:00:00Z'}],null,now);
 assert.match(subscriptionMessage(s).text,/29.11.2026/);
 assert.match(subscriptionMessage({...s,next:null}).text,/пока не получена/);
 assert.equal(selectSubscription([{status:'active',end_date:'bad'}],null,now).status,'inactive');
 assert.equal(selectSubscription([{status:'active',end_date:'2026-11-01T00:00:00Z'}],null,now).status,'expired');
 assert.equal(selectSubscription([],{starts_at:'2026-11-22T00:00:00Z',ends_at:'2026-11-24T00:00:00Z'},now).status,'trial');
});
test('menu and support have expected destinations',()=>{
 assert.deepEqual(menu().reply_markup.inline_keyboard.map(r=>r[0].text),['Личный кабинет','Перейти в канал','Общий чат и подгруппы','Моя подписка','Служба заботы','Войти в браузере']);
 assert.equal(SUPPORT,'https://t.me/m/RC7qGJtgNWVi');
});
function fixture({admin=false,existingWebhook='',expiredAck=false,stalledAck=false,pollUpdates=[],subscriptions=[],payments=[],welcomeState}={}){
 const calls=[],polls=[],env={NOYA_TELEGRAM_BOT_TOKEN:'test-token',NEXT_PUBLIC_SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'test-service'};
 if(welcomeState){
  env.NOYA_WELCOME_START_AT='2026-11-21T00:00:00Z';
  env.NOYA_WELCOME_STREAM_ID='a'.repeat(32);
 }
 const fetcher=async(url,options)=>{
  calls.push({url,body:options.body?JSON.parse(options.body):null});
  if(url.startsWith('https://api.telegram.org/')){
   const method=url.split('/').at(-1);
   if(stalledAck&&method==='answerCallbackQuery')return new Promise(()=>{});
   if(expiredAck&&method==='answerCallbackQuery')return {ok:false,status:400,json:async()=>({ok:false,error_code:400})};
   return {ok:true,json:async()=>({ok:true,result:method==='getMe'?{username:'NoyaClubBrooksBot'}:method==='getWebhookInfo'?{url:existingWebhook}:method==='getUpdates'?pollUpdates.splice(0):method==='createChatInviteLink'?{invite_link:'https://t.me/+test'}:{}})};
  }
  if(url.includes('/club_subscriptions?'))return {ok:true,json:async()=>subscriptions};
  if(url.includes('/noya_confirmed_club_payments_v?'))return {ok:true,json:async()=>payments};
  if(url.endsWith('/rpc/noya_club_welcome_status'))return {ok:true,json:async()=>[welcomeState]};
  return {ok:true,json:async()=>url.includes('/admins?')?(admin?[{id:'admin'}]:[]):url.includes('/students?')?[{id:'student-42'}]:[]};
 };
 const bot=createBot({env,fetcher,now:()=>now,schedulePoll:(fn)=>polls.push(fn)});
 async function request(body,auth=bot.secret()){
  const res={code:200,setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  await bot.handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':auth},body},res);return res;
 }
 const update=(data='noya:subscription',id=1)=>({update_id:id,callback_query:{id:'callback',from:{id:42},data,message:{chat:{id:42,type:'private'}}}});
 return {calls,bot,request,update,polls};
}
test('webhook rejects forged request before Telegram or DB access',async()=>{
 const f=fixture();assert.equal((await f.request(f.update(),'x'.repeat(64))).code,403);assert.equal(f.calls.length,0);
});
test('welcome gates the bot menu, invitations and existing join links until completion',async()=>{
 const welcomeState={completed:false};
 const f=fixture({subscriptions:[{prodamus_subscription_id:'profile'}],payments:[{id:'payment'}],welcomeState});
 const join={chat:{id:-1004454031969},from:{id:42}};
 for(const [i,command] of ['menu','channel','community'].entries()){
  assert.equal((await f.request(f.update('noya:'+command,i+1))).code,200);
  assert.equal(f.calls.filter(c=>c.url.endsWith('/sendMessage')).at(-1).body.reply_markup.inline_keyboard[0][0].text,'Открыть NOYA CLUB');
 }
 await f.request({update_id:4,chat_join_request:join});
 assert.ok(f.calls.some(c=>c.url.endsWith('/declineChatJoinRequest')));
 assert.ok(!f.calls.some(c=>/\/(createChatInviteLink|approveChatJoinRequest)$/.test(c.url)));
 welcomeState.completed=true;
 await f.request(f.update('noya:channel',5));
 await f.request({update_id:6,chat_join_request:join});
 assert.ok(f.calls.some(c=>c.url.endsWith('/createChatInviteLink')));
 assert.ok(f.calls.some(c=>c.url.endsWith('/approveChatJoinRequest')));
});
test('status is scoped to sender, callback acknowledged, retries deduplicated',async()=>{
 const f=fixture();assert.equal((await f.request(f.update())).code,200);await f.request(f.update());
 assert.equal(f.calls.filter(c=>c.url.endsWith('/sendMessage')).length,1);
 assert.ok(f.calls.some(c=>c.url.includes('telegram_id=eq.42')));
 assert.ok(f.calls.some(c=>c.url.includes('student_id=eq.student-42')));
 assert.match(f.calls.find(c=>c.url.endsWith('/sendMessage')).body.text,/не оформлена/);
});
test('foreign chat and group cannot expose personal status',async()=>{
 const f=fixture(),u=f.update();u.callback_query.message.chat.id=99;await f.request(u);assert.equal(f.calls.length,0);
 u.update_id=2;u.callback_query.message.chat={id:42,type:'group'};await f.request(u);assert.equal(f.calls.length,0);
});
test('expired callback acknowledgement cannot block webhook retries',async()=>{
 const f=fixture({expiredAck:true});assert.equal((await f.request(f.update('noya:cancel'))).code,200);
 assert.ok(f.calls.some(c=>c.url.endsWith('/sendMessage')));
});
test('channel refuses nonmember and gives admin expiring join-request invite',async()=>{
 let f=fixture();await f.request(f.update('noya:channel'));assert.ok(!f.calls.some(c=>c.url.endsWith('/createChatInviteLink')));
 f=fixture({admin:true});await f.request(f.update('noya:channel'));
 const invite=f.calls.find(c=>c.url.endsWith('/createChatInviteLink')).body;
 assert.equal(invite.creates_join_request,true);assert.equal(invite.expire_date,Math.floor(now/1000)+3600);
});
test('join requests approved only for eligible users in NOYA channel',async()=>{
 const f=fixture({admin:true});await f.request({update_id:1,chat_join_request:{chat:{id:-1004454031969},from:{id:42}}});
 assert.ok(f.calls.some(c=>c.url.endsWith('/approveChatJoinRequest')));
 const n=fixture();await n.request({update_id:1,chat_join_request:{chat:{id:-1004454031969},from:{id:42}}});
 assert.ok(!n.calls.some(c=>c.url.endsWith('/approveChatJoinRequest')));
});
test('community invitations and approvals use the group and require club access',async()=>{
 for(const paid of [false,true]){
  const f=fixture({subscriptions:[{prodamus_subscription_id:'profile'}],payments:paid?[{id:'payment'}]:[]});
  const chatId=-1005684126324;
  assert.equal((await f.request({update_id:1,message:{text:'/chat',chat:{id:42,type:'private'},from:{id:42}}})).code,200);
  const invite=f.calls.find(c=>c.url.endsWith('/createChatInviteLink'))?.body;
  assert.deepEqual(invite,paid?{chat_id:String(chatId),name:'NOYA 42',expire_date:Math.floor(now/1000)+3600,creates_join_request:true}:undefined);
  assert.equal((await f.request({update_id:2,chat_join_request:{chat:{id:chatId},from:{id:42}}})).code,200);
  const decision=f.calls.find(c=>c.url.endsWith(paid?'/approveChatJoinRequest':'/declineChatJoinRequest'));
  assert.deepEqual(decision?.body,{chat_id:String(chatId),user_id:42});
  assert.ok(f.calls.every(c=>!c.url.includes('/noya_channel_members')));
 }
});
test('channel invitation and join approval require a confirmed payment for the active paid period',async()=>{
 for(const paid of [false,true]){
  const f=fixture({subscriptions:[{prodamus_subscription_id:'profile'}],payments:paid?[{id:'payment'}]:[]});
  await f.request(f.update('noya:channel'));
  await f.request({update_id:2,chat_join_request:{chat:{id:-1004454031969},from:{id:42}}});
  const called=method=>f.calls.some(c=>c.url.endsWith('/'+method));
  assert.equal(called('createChatInviteLink'),paid);
  assert.equal(called('approveChatJoinRequest'),paid);
  assert.equal(called('declineChatJoinRequest'),!paid);
  const period=new URL(f.calls.find(c=>c.url.includes('/club_subscriptions?')).url).searchParams;
  for(const [k,v] of Object.entries({student_id:'eq.student-42',status:'eq.active',price:'gt.0',gift_campaign_id:'is.null',start_date:'lte.'+new Date(now).toISOString(),end_date:'gt.'+new Date(now).toISOString()}))assert.equal(period.get(k),v);
  const receipt=new URL(f.calls.find(c=>c.url.includes('/noya_confirmed_club_payments_v?')).url).searchParams;
  assert.equal(receipt.get('product_id'),'eq.noya:profile');
  assert.equal(receipt.get('student_id'),'eq.student-42');
  assert.equal(receipt.get('limit'),'1');
 }
});
test('cancel without paid subscription does not call payment provider',async()=>{
 const f=fixture();await f.request(f.update('noya:cancel'));
 assert.match(f.calls.find(c=>c.url.endsWith('/sendMessage')).body.text,/Нет активной платной/);
 assert.ok(!f.calls.some(c=>c.url.includes('payform.ru')));
});
test('bootstrap preserves foreign webhooks and switches the owned webhook to polling without dropping updates',async()=>{
 let f=fixture({existingWebhook:'https://another.example/hook'});await f.bot.bootstrap();assert.equal(f.calls.length,2);
 f=fixture({existingWebhook:'https://noya-club-joka13.msk1.amvera.tech/api/telegram-bot',
  pollUpdates:[{update_id:11,message:{text:'/menu',chat:{id:42,type:'private'},from:{id:42}}}]});
 await f.bot.bootstrap();
 assert.deepEqual(f.calls.find(c=>c.url.endsWith('/deleteWebhook')).body,{drop_pending_updates:false});
 assert.deepEqual(f.calls.find(c=>c.url.endsWith('/setChatMenuButton')).body.menu_button,{type:'web_app',text:'Меню',web_app:{url:'https://noya-club-joka13.msk1.amvera.tech/club-menu.html'}});
 await f.polls.shift()();
 assert.ok(f.calls.some(c=>c.url.endsWith('/sendMessage')));
 await f.polls.shift()();
 assert.equal(f.calls.filter(c=>c.url.endsWith('/getUpdates')).at(-1).body.offset,12);
});

test('the menu is sent even when Telegram has not yet acknowledged the button', {timeout:1000}, async()=>{
 const f=fixture({stalledAck:true});
 assert.equal((await f.request(f.update('noya:menu'))).code,200);
 assert.deepEqual(f.calls.find(c=>c.url.endsWith('/sendMessage')).body.reply_markup,menu().reply_markup);
});


test('quick menu deep links reuse the protected community flow',async()=>{
 const f=fixture();
 await f.request({update_id:1,message:{text:'/start community',chat:{id:42,type:'private'},from:{id:42}}});
 assert.match(f.calls.find(c=>c.url.endsWith('/sendMessage')).body.text,/оплаченной подписке/);
 assert.ok(!f.calls.some(c=>c.url.endsWith('/createChatInviteLink')));
});

test('individual permanent pass admits only its owner to community, never to channel',async()=>{
 const pass='561dbe01-cacb-4922-89df-8cb5cba020eb';
 for(const id of [pass,'another-pass']){
  const f=fixture({subscriptions:[{id}]});
  await f.request(f.update('noya:community'));
  for(const chat of [-1005684126324,-1004454031969]){
   await f.request({update_id:chat===-1005684126324?2:3,chat_join_request:{chat:{id:chat},from:{id:42}}});
  }
  for(const method of ['createChatInviteLink','approveChatJoinRequest']){
   assert.deepEqual(f.calls.filter(c=>c.url.endsWith('/'+method)).map(c=>String(c.body.chat_id)),id===pass?['-1005684126324']:[]);
  }
  const checks=f.calls.filter(c=>c.url.includes('id=eq.'+pass));
  assert.equal(checks.length,2);
  for(const c of checks){
   const q=new URL(c.url).searchParams;
   for(const [key,value] of Object.entries({student_id:'eq.student-42',status:'eq.active',gift_campaign_id:'not.is.null',end_date:'is.null',price:'eq.0',start_date:'lte.'+new Date(now).toISOString()}))assert.equal(q.get(key),value);
  }
 }
});

test('comments require confirmed NOYA payment for requests and direct messages in the discussion',async()=>{
 for(const paid of [false,true]){
  const f=fixture({subscriptions:[{prodamus_subscription_id:'profile'}],payments:paid?[{id:'receipt'}]:[]});
  const chat={id:-1005973812390,type:'supergroup'},from={id:42};
  await f.request({update_id:1,chat_join_request:{chat,from}});
  await f.request({update_id:2,message:{message_id:13,chat,from,text:'comment'}});
  const called=method=>f.calls.some(c=>c.url.endsWith('/'+method));
  assert.equal(called('approveChatJoinRequest'),paid);
  assert.equal(called('declineChatJoinRequest'),!paid);
  assert.equal(called('deleteMessage'),!paid);
  assert.equal(f.calls.some(c=>c.url.includes('noya_group_members?')&&c.body.chat_id===String(chat.id)),paid);
 }
});

test('round upload returns a video note to the private admin once, never to another chat',async()=>{
 const env={NOYA_TELEGRAM_BOT_TOKEN:'test-token',NEXT_PUBLIC_SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'test-service'};
 const uploads=[];
 const fetcher=async(url,opts)=>{
  if(url.includes('/admins?'))return Response.json(url.includes('eq.42&')?[{id:1}]:[]);
  if(url.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'documents/file_12.mp4',file_size:3}});
  if(url.includes('/file/bot'))return new Response('abc');
  if(url.endsWith('/sendVideoNote')){uploads.push(opts.body);return Response.json({ok:true,result:{video_note:{length:400}}});}
  throw Error('unexpected call');
 };
 const bot=createBot({env,fetcher});
 async function run(id,uid,chat=uid){
  const message={from:{id:uid},chat:{id:chat,type:'private'},caption:'/round',document:{file_id:'test',file_size:3,mime_type:'video/mp4'}};
  const res={setHeader(){},status(n){this.code=n;return this},json(){}};
  await bot.handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':bot.secret()},body:{update_id:id,message}},res);
  assert.equal(res.code,200);
 }
 await run(1,12);await run(2,42,12);assert.equal(uploads.length,0);
 await run(3,42);await run(3,42);
 assert.equal(uploads.length,1);
 assert.equal(uploads[0].get('chat_id'),'42');
 assert.equal(await uploads[0].get('video_note').text(),'abc');
});
