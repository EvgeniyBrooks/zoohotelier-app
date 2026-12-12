const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
Object.assign(process.env,{NOYA_TELEGRAM_BOT_TOKEN:'mock-noya-token',NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'mock-key',NOYA_AI_ENABLED:'false'});
const handler=require('../api/club-lessons.js');
function auth(){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:12345})});const sorted=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');const secret=crypto.createHmac('sha256','WebAppData').update('mock-noya-token').digest();p.set('hash',crypto.createHmac('sha256',secret).update(sorted).digest('hex'));return p.toString()}
function res(){return {statusCode:200,setHeader(){return this},status(n){this.statusCode=n;return this},json(v){this.body=v;return this}}}
test('rejects invalid Telegram auth before database',async()=>{const old=global.fetch;global.fetch=async()=>{throw Error('No DB access expected')};try{const r=res();await handler({method:'POST',body:{initData:'invalid',action:'noya_chat',messages:[{role:'user',content:'Привет'}]}},r);assert.equal(r.statusCode,401)}finally{global.fetch=old}});
test('does not call AI when feature disabled',async()=>{const old=global.fetch;let aiCalled=false;global.fetch=async(url)=>{if(url.includes('openai.com')){aiCalled=true;throw Error('AI must be disabled')}let data=[];if(url.includes('/students?'))data=[{id:'11111111-1111-4111-8111-111111111111'}];if(url.includes('/admins?'))data=[{id:'22222222-2222-4222-8222-222222222222'}];return {ok:true,json:async()=>data}};try{const r=res();await handler({method:'POST',body:{initData:auth(),action:'noya_chat',messages:[{role:'user',content:'Как научить собаку?' }]}},r);assert.equal(r.statusCode,503);assert.equal(aiCalled,false)}finally{global.fetch=old}});

async function withAi(run,courseData={}){
 const old=global.fetch,oldKey=process.env.OPENAI_API_KEY;let calls=0,prompt='',sent=[];
 process.env.NOYA_AI_ENABLED='true';process.env.OPENAI_API_KEY='mock-openai-key';
 global.fetch=async(url,options={})=>{
  let data=[];
  if(url.includes('/students?'))data=[{id:'11111111-1111-4111-8111-111111111111'}];
  if(url.includes('/noya_verified_club_subscriptions?'))data=[{status:'active',start_date:null,end_date:null}];
  if(url.includes('/club_dogs?'))data=[{id:'22222222-2222-4222-8222-222222222222',name:'Тест'}];
  if(url.includes('/noya_practice_feedback?'))data=[{lesson_id:'lesson',outcome:'partial',note:null}];
  if(url.includes('/rpc/noya_ai_reserve_request'))data=true;
  const resource=new URL(url).pathname.split('/').pop();
  if(Object.hasOwn(courseData,resource))data=courseData[resource];
  if(url.includes('api.openai.com')){calls++;sent=JSON.parse(options.body).messages;prompt=sent[0].content;data={choices:[{message:{content:'Ответ '.repeat(600)}}]};}
  return {ok:true,json:async()=>data};
 };
 const ask=async(messages,extra={})=>{const r=res();await handler({method:'POST',body:{initData:auth(),action:'noya_chat',messages,...extra}},r);return r;};
 try{await run(ask,()=>calls,()=>prompt,()=>sent);}finally{global.fetch=old;process.env.NOYA_AI_ENABLED='false';if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;}
}
test('member can ask a follow-up after a long NOYA answer',()=>withAi(async(ask,calls)=>{
 const first=await ask([{role:'user',content:'Что делать?'}]);assert.equal(first.statusCode,200);assert.ok(first.body.answer.length>1200);
 const next=await ask([{role:'user',content:'Что делать?'},{role:'assistant',content:first.body.answer},{role:'user',content:'А если не получилось?'}]);
 assert.equal(next.statusCode,200);assert.equal(calls(),2);
}));
test('chat limits reject oversized user and assistant input before spending AI quota',()=>withAi(async(ask,calls)=>{
 for(const messages of [[{role:'user',content:'x'.repeat(1201)}],[{role:'assistant',content:'x'.repeat(4001)},{role:'user',content:'Вопрос'}]])assert.equal((await ask(messages)).statusCode,400);
 assert.equal(calls(),0);
}));
test('dog feedback without a note does not break NOYA',()=>withAi(async(ask)=>{
 assert.equal((await ask([{role:'user',content:'Как упростить упражнение?'}],{dogId:'22222222-2222-4222-8222-222222222222'})).statusCode,200);
}));

const course={courses:[{id:'attention'}],course_blocks:[{id:'block',block_number:1}],
 lessons:[{id:'home',block_id:'block',day_number:1,title:'Правила дома'},
  {id:'street',block_id:'block',day_number:2,title:'Закрытый урок'}],
 noya_course_drip_starts:[{started_at:new Date().toISOString()}]};
const question=[{role:'user',content:'Что делать на прогулке?'}];
test('NOYA offers beginners the course and the available first lesson',()=>withAi(async(ask,calls,prompt)=>{
 const response=await ask(question);
 assert.equal(response.body.courseAction,'start');
 assert.deepEqual(response.body.nextCourseLesson,{id:'home',title:'Правила дома'});
 assert.match(prompt(),/"title":"Правила дома","available":true/);
 assert.doesNotMatch(prompt(),/Закрытый урок/);
},course));
test('NOYA uses the real release date without sending the locked lesson title',()=>withAi(async(ask,calls,prompt)=>{
 const response=await ask(question);
 assert.equal(response.body.courseAction,'continue');
 assert.equal(response.body.nextCourseLesson,null);
 assert.match(prompt(),/"available":false,"opensMsk":"[^"]+"/);
 assert.doesNotMatch(prompt(),/Закрытый урок/);
},{...course,course_lesson_completions:[{lesson_id:'home'}]}));
test('NOYA switches to practical help after course completion',()=>withAi(async(ask,calls,prompt)=>{
 const response=await ask(question);
 assert.equal(response.body.courseAction,null);
 assert.equal(response.body.nextCourseLesson,null);
 assert.match(prompt(),/"status":"completed","completed":2,"total":2/);
},{...course,course_lesson_completions:[{lesson_id:'home'},{lesson_id:'street'}]}));
test('NOYA directs returning participants to their first unwatched available lesson',()=>withAi(async(ask)=>{
 const response=await ask(question);
 assert.deepEqual(response.body.nextCourseLesson,{id:'street',title:'Закрытый урок'});
},{...course,noya_course_drip_starts:[{started_at:'2025-01-01T05:00:00Z'}],
 course_lesson_completions:[{lesson_id:'home'}]}));

const startAdvice={action:'noya_start_advice',dogId:'22222222-2222-4222-8222-222222222222'};
test('start advice uses the saved observation and one practical next step',()=>withAi(async(ask,calls,prompt,sent)=>{
 const response=await ask(null,startAdvice);
 assert.equal(response.statusCode,200);
 assert.ok(response.body.answer.length<=1000);
 assert.match(prompt(),/одно простое действие на сегодня/);
 assert.match(sent()[1].content,/У двери тянет поводок/);
 assert.match(sent()[1].content,/walks/);
 assert.equal(calls(),1);
},{noya_dog_journeys:[{primary_goal:'walks',baseline:'У двери тянет поводок'}]}));
test('start advice does not call AI for a dog owned by someone else',()=>withAi(async(ask,calls)=>{
 assert.equal((await ask(null,startAdvice)).statusCode,404);
 assert.equal(calls(),0);
},{club_dogs:[]}));


test('administrators can edit published lessons without changing access, while new lessons are drafts',async()=>{
 const originalFetch=global.fetch;
 const id='33333333-3333-4333-8333-333333333333';
 const lesson={id,title:'Урок внимания',slug:'attention-lesson',topic:'attention',sort_order:1,cloudflare_video_id:'a'.repeat(32)};
 let admin=true;
 const writes=[];
 global.fetch=async(url,options={})=>{
  const target=new URL(url);
  if(target.pathname.endsWith('/students'))return Response.json([{id}]);
  if(target.pathname.endsWith('/admins'))return Response.json(admin?[{id}]:[]);
  if(target.pathname.endsWith('/noya_verified_club_subscriptions'))return Response.json([]);
  assert.ok(target.pathname.endsWith('/club_lessons'));
  if(!options.method)return Response.json([{is_published:true}]);
  const body=JSON.parse(options.body);
  writes.push({method:options.method,body});
  if(target.searchParams.get('is_published')==='eq.false')return Response.json([]);
  return Response.json([{id,is_published:options.method==='PATCH',...body}]);
 };
 async function save(lesson){
  const result=res();
  await handler({method:'POST',body:{initData:auth(),action:'admin_save_lesson',lesson}},result);
  return result;
 }
 try{
  assert.equal((await save(lesson)).body.lesson.is_published,true);
  assert.equal(Object.hasOwn(writes[0].body,'is_published'),false);
  assert.equal((await save({...lesson,cloudflare_video_id:''})).statusCode,400);
  assert.equal((await save({...lesson,id:undefined,cloudflare_video_id:''})).body.lesson.is_published,false);
  assert.equal(writes[2].method,'POST');
  admin=false;
  assert.equal((await save(lesson)).statusCode,403);
  assert.equal(writes.length,3);
 }finally{global.fetch=originalFetch;}
});
