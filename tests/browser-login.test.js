'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'noya-sessions-'));
Object.assign(process.env,{NOYA_BROWSER_DIR:dir,NOYA_TELEGRAM_BOT_TOKEN:'local-token',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',NOYA_WELCOME_START_AT:''});
const {createBot}=require('../lib/noya-bot.cjs');
const browser=require('../lib/noya-browser.cjs');
const {server}=require('../server.cjs');
const request=global.fetch;
let origin,active=true,admin=false;
const messages=[];
async function mock(url,options){
 if(url.startsWith('https://api.telegram.org/')){
  if(url.endsWith('/sendMessage'))messages.push(JSON.parse(options.body).text);
  return Response.json({ok:true,result:{}});
 }
 const u=new URL(url);
 assert.equal(u.origin,'https://db.invalid');
 if(u.pathname.endsWith('/students')){
  assert.equal(u.searchParams.get('telegram_id'),'eq.42');
  return Response.json([{id:'fixture-student'}]);
 }
 if(u.pathname.endsWith('/courses'))return Response.json([{id:'33333333-3333-4333-8333-333333333333'}]);
 const block='44444444-4444-4444-8444-444444444444';
 if(u.pathname.endsWith('/course_blocks'))return Response.json([{id:block,block_number:0,title:'Предобучение'}]);
 if(u.pathname.endsWith('/lessons'))return Response.json([{id:'55555555-5555-4555-8555-555555555555',block_id:block,day_number:1,title:'Тестовый урок',is_published:true}]);
 if(u.pathname.endsWith('/noya_course_drip_start'))return Response.json(new Date().toISOString());
 if(u.pathname.endsWith('/noya_course_drip_starts'))return Response.json([{started_at:new Date().toISOString()}]);
 if(u.pathname.endsWith('/admins'))return Response.json(admin?[{id:'admin'}]:[]);
 if(u.pathname.endsWith('/noya_verified_club_subscriptions')){
  assert.equal(u.searchParams.get('student_id'),'eq.fixture-student');
  return Response.json(active?[{status:'active',end_date:new Date(Date.now()+86400000).toISOString()}]:[]);
 }
 return Response.json([]);
}
before(async()=>{
 global.fetch=mock;
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 origin='http://127.0.0.1:'+server.address().port;
});
after(async()=>{
 global.fetch=request;
 await new Promise(r=>server.close(r));
 for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));
 fs.rmdirSync(dir);
});
async function botRequest(text,chat='private',callback=false){
 const bot=createBot({fetcher:mock}),out={setHeader(){},status(n){this.n=n;return this;},json(v){this.v=v;}};
 const user={id:42,first_name:'Тест'},message={chat:{id:42,type:chat},text,from:user};
 const update=callback?{callback_query:{message,from:user,data:'noya:login'}}:{message};
 messages.length=0;
 await bot.handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':bot.secret()},body:{update_id:3,...update}},out);
 assert.equal(out.n,200);
 return messages[0]||'';
}
function post(url,body,cookie='',site=browser.ORIGIN){
 return request(origin+url,{method:'POST',headers:{'Content-Type':'application/json',origin:site,cookie},body:JSON.stringify(body)});
}
const exchange=(code,site)=>post('/api/browser-session',{action:'login',code},'',site);
const get=(url,cookie,marker)=>request(origin+url,{headers:{cookie,'x-telegram-init-data':marker}});
test('browser login is private, for active members only and reachable via both bot controls',async()=>{
 assert.equal(await botRequest('/login','group'),'');
 active=false;assert.match(await botRequest('/login'),/нет действующего/);active=true;
 admin=true;assert.match(await botRequest('/login'),/администраторов/);admin=false;
 assert.match(await botRequest('/start login'),/<code>[A-F0-9]{20}<\/code>/);
 assert.match(await botRequest('','private',true),/<code>[A-F0-9]{20}<\/code>/);
});
test('one private code, one session, live membership checks, logout and no identity spoofing',async()=>{
 const message=await botRequest('/login');
 const code=message.match(/<code>(\w+)<\/code>/)[1];
 assert.equal((await exchange(code,'https://other.invalid')).status,403);
 const results=await Promise.all([exchange(code.toLowerCase()),exchange(code)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
 const success=results.find(r=>r.ok);
 const cookies=success.headers.getSetCookie();
 assert.match(cookies[0],/Secure; SameSite=Strict; Max-Age=\d+; HttpOnly/);
 assert.deepEqual(await success.json(),{ok:true});
 const cookie=cookies.map(s=>s.split(';')[0]).join('; ');
 const marker='browser:'+cookies[1].split(';')[0].split('=')[1];
 const course=await post('/api/telegram-auth',{initData:marker},cookie);
 assert.equal((await course.json()).access.paidClubAccess,true);
 const catalog=await post('/api/stream-token',{action:'course_catalog',initData:marker},cookie);
 assert.equal(catalog.status,200);
 assert.equal((await catalog.json()).lessons[0].title,'Тестовый урок');
 const gate=()=>get('/api/club-trial',cookie,marker);
 assert.equal((await (await gate()).json()).paidActive,true);
 assert.equal((await get('/api/club-trial','',marker)).status,401);
 assert.equal((await get('/api/club-trial',cookie,'browser:wrong')).status,401);
 assert.equal((await get('/api/club-diagnostic?authOnly=1',cookie,marker)).status,200);
 assert.equal((await get('/api/club-lessons?memory=1',cookie,marker)).status,200);
 assert.equal((await get('/api/club-lessons?admin=overview',cookie,marker)).status,401);
 assert.equal((await post('/api/club-members',{initData:marker,action:'profile'},cookie)).status,200);
 assert.equal((await post('/api/club-members',{initData:{id:42},action:'profile'},cookie)).status,401);
 assert.equal((await post('/api/club-members',{initData:marker,action:'profile'},cookie,'https://other.invalid')).status,401);
 assert.equal((await post('/api/club-checkout',{initData:marker},cookie)).status,401);
 active=false;
 assert.equal((await (await gate()).json()).paidActive,false);
 assert.equal((await (await post('/api/telegram-auth',{initData:marker},cookie)).json()).access.hasAccess,false);
 assert.equal((await get('/api/club-lessons?memory=1',cookie,marker)).status,403);
 assert.equal((await post('/api/stream-token',{action:'course_catalog',initData:marker},cookie)).status,403);
 active=true;
 assert.equal((await post('/api/browser-session',{action:'logout'},cookie)).status,200);
 assert.equal((await gate()).status,401);
});
test('expired codes and expired memberships cannot mint sessions',async()=>{
 const now=Date.now();
 const expired=await browser.issue({id:42},now+50000,process.env,now-310000);
 assert.equal((await exchange(expired)).status,401);
 const ended=await browser.issue({id:42},now-1000,process.env,now-2000);
 assert.equal((await exchange(ended)).status,401);
});
test('boot screen and native readiness precede SDK, cabinet check overlaps nonessential scripts',async()=>{
 const page=await (await request(origin+'/club.html?view=cabinet')).text();
 assert.ok(page.indexOf('id="noya-boot"')<page.indexOf('<script src='));
 assert.ok(page.indexOf('web_app_ready')<page.indexOf('<script src='));
 assert.ok(page.indexOf('window.noyaFirstAccess=fetch')<page.indexOf('club-account.js'));
 const start=page.split('<script>').find(s=>s.includes('window.noyaFirstAccess=fetch')).split('</script>')[0];
 const calls=[],window={noyaBrowser:'browser:fixture'};
 vm.runInNewContext(start,{window,location:{search:'?view=cabinet'},setTimeout,clearTimeout,AbortController,fetch:async(url,options)=>{calls.push([url,options.headers['x-telegram-init-data']]);return Response.json({paidActive:true});}});
 assert.equal((await (await window.noyaFirstAccess).json()).paidActive,true);
 assert.deepEqual(calls,[['/api/club-trial','browser:fixture']]);
 const login=await request(origin+'/login');
 assert.equal(login.status,200);
 assert.match(login.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.match(await login.text(),/NoyaClubBrooksBot\?start=login/);
});
