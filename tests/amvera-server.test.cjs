'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {before,after}=require('node:test');
const {server,ENDPOINTS,REWRITES}=require('../server.cjs');
let origin;

before(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
});
after(async()=>{await new Promise(resolve=>server.close(resolve));});

test('Amvera serves the existing course, club and libraries unchanged',async()=>{
  for(const [uri,type] of [
    ['/','text/html'],['/club.html','text/html'],
    ['/index.html','text/html'],['/course-live.html','text/html'],
    ['/assets/noya-library.js','text/javascript'],
    ['/assets/noya-members.js','text/javascript']
  ]){
    const res=await fetch(origin+uri);
    assert.equal(res.status,200,uri);
    assert.match(res.headers.get('content-type')||'',new RegExp(type),uri);
    assert.ok((await res.text()).length>100,uri);
  }
});

test('the new link and Telegram launch share the offer and leave other launches alone', async()=>{
  for(const path of ['/join','/join/','/club.html?view=join','/club.html?tgWebAppStartParam=join','/club-menu.html?tgWebAppStartParam=join','/club.html?tgWebAppStartParam=paid_'+'x'.repeat(43),'/club-menu.html?tgWebAppStartParam=paid_'+'y'.repeat(43)]){
    const res=await fetch(origin+path);
    assert.equal(res.status,200,path);
    const page=await res.text();
    assert.match(page,/id="join-teaser"/);
    assert.match(page,/assets\/noya-join-checkout\.js/);
    assert.doesNotMatch(page,/offline-preview|id="handoff"|id="noya-account-slot"/);
  }
  for(const path of ['/club.html','/club.html?view=cabinet','/club.html?view=cabinet&tgWebAppStartParam=join','/club.html?tgWebAppStartParam=ref_abc','/club-menu.html']){
    const res=await fetch(origin+path);
    assert.equal(res.status,200,path);
    assert.doesNotMatch(await res.text(),/id="join-teaser"/);
  }
});

test('only the invitation media manifest is served from storage, with range support', async t=>{
  const fs=require('node:fs'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'noya-media-'));
  const original=process.env.NOYA_JOIN_MEDIA_DIR;
  process.env.NOYA_JOIN_MEDIA_DIR=dir;
  const manifest=require('../lib/noya-join-media.json');
  t.after(()=>{
    if(original===undefined) delete process.env.NOYA_JOIN_MEDIA_DIR;
    else process.env.NOYA_JOIN_MEDIA_DIR=original;
    fs.unlinkSync(path.join(dir,manifest['intro.mp4']));
    fs.unlinkSync(path.join(dir,manifest['review-emira-mobile.mp4']));
    fs.rmdirSync(dir);
  });
  const bytes=Buffer.alloc(1400);
  bytes.write('ftyp',4);
  fs.writeFileSync(path.join(dir,manifest['intro.mp4']),bytes);
  const review=Buffer.alloc(528000,1);
  fs.writeFileSync(path.join(dir,manifest['review-emira-mobile.mp4']),review);
  const reviewUrl=origin+'/assets/join/review-emira-mobile.mp4?v=2';
  const first=await fetch(reviewUrl,{headers:{Range:'bytes=0-'}});
  const rest=await fetch(reviewUrl,{headers:{Range:'bytes=393216-'}});
  assert.equal(first.headers.get('content-range'),'bytes 0-393215/528000');
  assert.equal(rest.headers.get('content-range'),'bytes 393216-527999/528000');
  assert.deepEqual(Buffer.concat([Buffer.from(await first.arrayBuffer()),Buffer.from(await rest.arrayBuffer())]),review);
  const full=await fetch(reviewUrl);
  assert.equal(full.status,200);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()),review);
  for(const uri of ['/assets/join/unknown.mp4','/assets/join/__proto__','/assets/join/..%2Fnoya-support%2Fintro.mp4','/data/'+manifest['intro.mp4']]){
    assert.equal((await fetch(origin+uri)).status,404,uri);
  }
  const url=origin+'/assets/join/intro.mp4?v=1';
  const head=await fetch(url,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-type'),'video/mp4');
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  const size=Number(head.headers.get('content-length'));
  assert.equal(size,bytes.length);
  const read=range=>fetch(url,{headers:{Range:'bytes='+range}});
  for(const [range,start,end] of [['0-1',0,1],['4-7',4,7],['-100',size-100,size-1],[size-10+'-',size-10,size-1],[size-5+'-'+size,size-5,size-1]]){
    const res=await read(range);
    assert.equal(res.status,206);
    assert.equal(res.headers.get('content-range'),`bytes ${start}-${end}/${size}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes.subarray(start,end+1));
  }
  const invalid=await read(size+'-');
  assert.equal(invalid.status,416);
  assert.equal(invalid.headers.get('content-range'),'bytes */'+size);
});

test('Health endpoint does not reveal secrets or configuration',async()=>{
 const res=await fetch(origin+'/healthz');
 assert.equal(res.status,200);
  assert.match(res.headers.get('x-noya-build'),/^[a-f0-9]{12}$/);
 assert.deepEqual(await res.json(),{ok:true,service:'noya-club'});
});

test('Private files are not exposed by static web serving',async()=>{
 for(const uri of ['/server.cjs','/package.json','/.env','/vercel.json',
   '/lib/club-checkout.js','/api/club-diagnostic.js',
   '/supabase/migrations/club_profiles_draft.sql',
   '/assets/%2e%2e%2fserver.cjs']){
  const res=await fetch(origin+uri);
  assert.equal(res.status,404,uri);
 }
});

test('Static HEAD and method restrictions are respected',async()=>{
 const head=await fetch(origin+'/club.html',{method:'HEAD'});
 assert.equal(head.status,200);assert.equal((await head.text()).length,0);
 const post=await fetch(origin+'/club.html',{method:'POST'});
 assert.equal(post.status,405);
});

test('registered API endpoints include club access and every legacy rewrite has a destination',()=>{
 assert.deepEqual([...ENDPOINTS].sort(), ['admin-cohorts','care-playback','club-diagnostic','club-journey','club-lessons','club-members','club-progress','club-shop','club-trial','club-video-token','club-welcome','member-materials','stream-token','telegram-auth','telegram-bot'].sort());
 for(const [old,[target]] of Object.entries(REWRITES)){
  assert.ok(old.startsWith('/api/'));
  assert.ok(ENDPOINTS.has(target));
 }
 assert.equal(Object.keys(REWRITES).length,8);
});

test('Malformed JSON is rejected before authentication',async()=>{
 const res=await fetch(origin+'/api/member-materials',{
  method:'POST',headers:{'content-type':'application/json'},body:'{bad json'
 });
 assert.equal(res.status,400);
 assert.match((await res.json()).error,/Invalid JSON/);
});

test('API handlers require real Telegram authentication',async()=>{
 const res=await fetch(origin+'/api/member-materials',{
  method:'POST',headers:{'content-type':'application/json'},body:'{}'
 });
 assert.equal(res.status,401);
});

test('Legacy admin and payment URLs still reach their handlers',async()=>{
 const legacy=await fetch(origin+'/api/admin-students',{method:'GET'});
 assert.equal(legacy.status,405);
 const status=await fetch(origin+'/api/club-checkout?status=1');
 assert.equal(status.status,200);
 const info=await status.json();
 assert.equal(info.ok,true);
 assert.equal(info.enabled,false);
});

test('Prodamus callbacks reach the correct handler and are never accepted without configuration',async()=>{
 const response=await fetch(origin+'/api/club-prodamus-webhook',{
  method:'POST',headers:{'content-type':'application/json'},body:'{}'
 });
 assert.equal(response.status,503);
 assert.match(await response.text(),/not configured/i);
});
