const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const api=require('../api/club-welcome.js');
const source=fs.readFileSync(require.resolve('../assets/noya-welcome.js'),'utf8');
const ok=data=>({ok:true,json:async()=>data});

for(const mode of ['stalled','failed','sdk pending','retry']){
 test('skip welcome to menu with player '+mode,async()=>{
  const buttons={'h1':{focus(){}},'[data-enter]':{disabled:true,hidden:true}};
  const screen={querySelector:key=>buttons[key]??={}};
  const window={},routes=[],posts=[];
  const document={getElementById:()=>screen,createElement:()=>({}),head:{append(){}}};
  vm.runInNewContext(source,{document,window,location:{replace:url=>routes.push(url)}});
  const open=window.openNoyaWelcome('signed',async(url,opt)=>{
   assert.equal(url,'/api/club-welcome');
   if(opt.method==='POST'){
    posts.push(JSON.parse(opt.body));
    if(mode==='retry'&&posts.length===1)return {ok:false};
    return ok({required:false});
   }
   if(mode==='stalled')return new Promise(()=>{});
   if(mode==='sdk pending')return ok({required:true});
   throw Error('unavailable');
  });
  if(mode==='failed'||mode==='retry')await open;
  await new Promise(resolve=>setImmediate(resolve));
  const skip=buttons['[data-skip]'];
  if(mode==='retry'){
   await skip.onclick();
   assert.equal(skip.disabled,false);
   assert.deepEqual(routes,[]);
   assert.deepEqual(posts,[{initData:'signed',skip:true}]);

  }
  await Promise.all([skip.onclick(),skip.onclick()]);
  assert.deepEqual(routes,['./club-menu.html']);
  assert.deepEqual(posts.slice(mode==='retry'?1:0),[{initData:'signed',skip:true}]);
 });
}

test('only the signed member can finish onboarding, preserving playback position',async t=>{
 Object.assign(process.env,{NOYA_WELCOME_START_AT:'2026-01-01',NOYA_WELCOME_STREAM_ID:'a'.repeat(32),
  NOYA_TELEGRAM_BOT_TOKEN:'test',NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'test'});
 const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:'{"id":42}'});
 const secret=crypto.createHmac('sha256','WebAppData').update('test').digest();
 params.set('hash',crypto.createHmac('sha256',secret).update([...params].map(x=>x.join('=')).join('\n')).digest('hex'));
 let writes=0,completed=false;
 t.mock.method(global,'fetch',async(url,opt)=>{
  const body=JSON.parse(opt.body);
  if(url.endsWith('/rpc/noya_club_welcome_status')){
   assert.equal(body.p_telegram_id,'42');
   return ok([{student_id:'member',position_seconds:22,completed}]);
  }
  assert.match(url,/\/noya_club_welcome\?on_conflict=student_id$/);
  assert.equal(body.student_id,'member');
  assert.ok(Date.parse(body.completed_at));
  assert.equal(body.position_seconds,undefined);
  writes++;
  completed=true;
  return {ok:true};
 });
 const call=initData=>api({method:'POST',body:{skip:true,student_id:'other',initData},headers:{}},
  {status(code){return {json:data=>({code,data})}}});
 assert.equal((await call('invalid')).code,401);
 assert.equal(writes,0);
 for(let i=0;i<2;i++)assert.deepEqual(await call(params.toString()),{code:200,data:{required:false}});
 assert.equal(writes,1);
});
