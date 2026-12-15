'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {claim, supervise, STALE_MS} = require('../lib/noya-bot-owner.cjs');
const {createBot} = require('../lib/noya-bot.cjs');
const {setTimeout: sleep} = require('node:timers/promises');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'noya-polling-'));
  t.after(async()=>{await fs.rmdir(root)});
  return root;
}

test('concurrent deployments elect one poller and release ownership cleanly', async t=>{
  const root = await fixture(t);
  const leases = (await Promise.all(Array.from({length:8},()=>claim(root)))).filter(Boolean);
  assert.equal(leases.length,1);
  await leases[0].renew();
  assert.equal(await claim(root),null);
  await leases[0].release();
  const next = await claim(root);
  assert.ok(next);
  await next.release();
});

test('a stale replica cannot renew or remove a successor lease', async t=>{
  const root = await fixture(t);
  const first = await claim(root);
  assert.equal(await claim(root,Date.now()+STALE_MS+5000),null);
  const second = await claim(root);
  assert.ok(second);
  await assert.rejects(first.renew(),{code:'ENOENT'});
  await first.release();
  assert.equal(await claim(root),null);
  await second.release();
});

test('unfinished creation of a lock is recovered after a crash', async t=>{
  const root = await fixture(t);
  await fs.mkdir(path.join(root,'polling'));
  assert.equal(await claim(root),null);
  await claim(root,Date.now()+STALE_MS+5000);
  const next = await claim(root);
  assert.ok(next);
  await next.release();
});

test('two HTTP replicas hand off Telegram long polling with no overlapping requests', {timeout:10000}, async t=>{
  const root = await fixture(t);
  let active=0, peak=0;
  const controllers=[new AbortController(),new AbortController()];
  const pollers=[];
  const started=controllers.map(()=>Promise.withResolvers());
  const jobs=controllers.map((controller,i)=>supervise({
    root, signal:controller.signal,
    createBot:opts=>createBot({...opts,env:{NOYA_TELEGRAM_BOT_TOKEN:'fixture',NEXT_PUBLIC_SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'fixture'}}),
    fetcher:async(url,opts)=>{
      if(url.startsWith('https://db.example/'))return Response.json([]);
      if(url.endsWith('/getUpdates')){
        pollers.push(i);
        peak=Math.max(++active,peak);
        started[i].resolve(i);
        try{await sleep(25000,undefined,{signal:opts.signal})}
        finally{active--;}
      }
      return Response.json({ok:true,result:url.endsWith('/getMe')?{username:'NoyaClubBrooksBot'}:{}});
    }
  }));
  try{
    const first=await Promise.race(started.map(s=>s.promise));
    await sleep(100);
    assert.deepEqual(pollers,[first]);
    controllers[first].abort();
    await jobs[first];
    await started[1-first].promise;
    assert.deepEqual(pollers,[first,1-first]);
    assert.equal(peak,1);
  }finally{
    for(const c of controllers)c.abort();
    await Promise.all(jobs);
  }
  assert.equal(active,0);
});

test('Amvera overlaps HTTP replicas and mounts the shared bot directory', async()=>{
  const config=await fs.readFile(path.join(__dirname,'../amvera.yml'),'utf8');
  assert.match(config,/^  singleton: false$/m);
  assert.match(config,/^  zeroDowntime: true$/m);
  assert.match(config,/^  persistenceMount: \/data$/m);
});
