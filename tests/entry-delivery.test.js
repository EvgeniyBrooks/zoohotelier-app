'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {server}=require('../server.cjs');
const {createSupport}=require('../lib/noya-support.cjs');

test('start pages can render without blocking assets, including script failure recovery',async()=>{
 const {render}=require('../lib/noya-entry-page.cjs');
 for(const name of ['club.html','club-menu.html']){
  const html=render(name);
  assert.doesNotMatch(html,/<script src="[^"]+"><\/script>|<link rel="stylesheet"/);
  assert.match(html,/window\.TelegramWebviewProxy/);
  assert.match(html,/\/api\/entry-metric/);
  for(const [,s] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(s);
  if(name==='club.html'){
   assert.doesNotMatch(html,/<script src="[^"]*(noya-members|noya-library|noya-bonuses|noya-russian-cities)/);
   assert.match(html,/\[3500,5500\]/);
   assert.match(html,/Загрузка затянулась/);
   const src=html.slice(html.indexOf('const sectionFiles='),html.indexOf('function showScreen('));
   const requests=[],messages=[],root={querySelector:()=>null,prepend:el=>messages.push(el)};
   const window={};let fail=true;
   const document={getElementById:()=>root,createElement:()=>({dataset:{},remove(){}}),
    head:{append:s=>{requests.push(s.src);queueMicrotask(()=>fail?s.onerror():s.onload())}}};
   vm.runInNewContext(src,{window,document});
   assert.equal(await window.noyaLoadSection('members'),false);
   assert.equal(messages.length,1);fail=false;
   assert.equal(await window.noyaLoadSection('members'),true);
   await window.noyaLoadSection('members');
   assert.deepEqual(requests,['./assets/noya-russian-cities.js?v=1','./assets/noya-russian-cities.js?v=1','./assets/noya-members.js?v=14']);
  }
 }
});

test('Telegram Web can show the menu and open the cabinet before SDK download',async()=>{
 const {render}=require('../lib/noya-entry-page.cjs');
 const html=render('club-menu.html');
 assert.ok(require('node:zlib').gzipSync(html).length<4096);
 assert.ok(html.indexOf('web_app_ready')<html.indexOf('<script async'));
 const sent=[],urls=[];
 const window={parent:{postMessage:(s,target)=>sent.push([JSON.parse(s).eventType,target])},addEventListener(){}};
 let click;
 const document={querySelector:()=>({addEventListener:(_,f)=>{click=f;}})};
 const location={hash:'#tgWebAppData=sample&tgWebAppPlatform=web',assign:url=>urls.push(url)};
 const ctx=vm.createContext({window,document,location,URLSearchParams});
 for(const [,s] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))vm.runInContext(s,ctx);
 assert.deepEqual(sent,[['iframe_ready','https://web.telegram.org'],['web_app_ready','https://web.telegram.org']]);
 await click({target:{closest:()=>({getAttribute:()=>'/club.html?view=cabinet'})},preventDefault(){}});
 assert.deepEqual(urls,['/club.html?view=cabinet'+location.hash]);
});

test('sandboxed Telegram Web requests a native PDF download and offers a direct link',async()=>{
 let submit,open,asked,external;
 const name='noya-recall.pdf',origin='https://club.invalid';
 const url='https://imvtdholjeclyznonpdc.supabase.co/storage/v1/object/sign/club-rewards/'+name+'?token=sample';
 const relay='/api/material-pdf/recall?token=sample';
 const link={style:{removeProperty(){}},removeAttribute(){},addEventListener:(_,f)=>{open=f;}};
 const status={},card={querySelector:q=>q.includes('link')?link:status};
 const button={dataset:{downloadFilename:name,materialDownload:'recall'},closest:()=>card,addEventListener:(_,f)=>{submit=f;}};
 const tg={platform:'weba',initData:'test',isVersionAtLeast:()=>true,downloadFile:o=>{asked=o;},openLink:u=>{external=u;}};
 const source=await fs.readFile(path.join(__dirname,'../assets/noya-material-downloads.js'),'utf8');
 vm.runInNewContext(source,{document:{querySelectorAll:()=>[button]},window:{Telegram:{WebApp:tg}},location:{origin},URL,AbortController,
  setTimeout(){},clearTimeout(){},fetch:async()=>({ok:true,json:async()=>({ok:true,url,fileName:name,relay})})});
 await submit();
 assert.equal(asked.url,origin+relay);
 assert.equal(asked.file_name,name);
 open({preventDefault(){}});
 assert.equal(external,url);
});

test('start Telegram access before the SDK and only reuse it for the matching identity',async()=>{
 const html=require('../lib/noya-entry-page.cjs').render('club.html');
 const src=html.split('<script>').find(s=>s.includes('window.noyaFirstAccess=fetch')).split('</script>')[0];
 assert.ok(html.indexOf(src)<html.indexOf('Telegram.WebView'));
 const calls=[],window={};
 vm.runInNewContext(src,{window,location:{hash:'#tgWebAppData=test%3D1',search:'?view=cabinet'},URLSearchParams,
  setTimeout,clearTimeout,AbortController,fetch:async(url,o)=>{calls.push(o.headers['x-telegram-init-data']);return Response.json({paidActive:true});}});
 const first=window.noyaFirstAccess;
 window.noyaCheckEarly('test=1');
 assert.equal(window.noyaFirstAccess,first);
 window.noyaCheckEarly('test=2');
 assert.notEqual(window.noyaFirstAccess,first);
 await Promise.all([first,window.noyaFirstAccess]);
 assert.deepEqual(calls,['test=1','test=2']);
 window.noyaCheckEarly(undefined);
 assert.equal(window.noyaFirstAccess,null);
});

test('legacy support history survives restart and cleared history stays cleared',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'noya-test-support-'));
 t.after(()=>fs.rm(root,{force:true,recursive:true}));
 const env={NOYA_SUPPORT_DIR:path.join(root,'current'),NOYA_SUPPORT_LEGACY_DIR:root};
 const sent=[];
 const run=cmd=>createSupport({env,send:async(_,r)=>sent.push(r.text),cb:()=>({}),back:()=>[]})(42,cmd,{});
 await fs.writeFile(path.join(root,'42.json'),JSON.stringify({history:[{role:'user',content:'test'}],attempts:1}));
 await run('support');assert.match(sent.at(-1),/Продолжим/);
 assert.equal(JSON.parse(await fs.readFile(path.join(root,'current','42.json'),'utf8')).attempts,1);
 await run('care_done');await run('support');
 assert.doesNotMatch(sent.at(-1),/Продолжим/);
});

test('entry caching, aggregate metrics and private PDF relay',async t=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 const request=global.fetch;
 const page=await request(base+'/club.html?view=cabinet');
 assert.equal(page.status,200);assert.equal(page.headers.get('content-encoding'),'gzip');
 assert.match(await page.text(),/Меню|NOYA CLUB/);
 assert.equal((await request(base+'/club.html',{headers:{'If-None-Match':page.headers.get('etag')}})).status,304);
 const events=[];
 t.mock.method(console,'log',(...args)=>events.push(args.join(' ')));
 for(const body of ['club ready ios 850','club ready ios 0 private','club ready ios 1\nsecret','club ready other 100000','unknown']){
  const r=await request(base+'/api/entry-metric',{method:'POST',body});
  assert.equal(r.status,204);
 }
 assert.deepEqual(events,['NOYA entry club ready ios 850']);
 const before=process.env.NEXT_PUBLIC_SUPABASE_URL;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://db.invalid';
 t.after(()=>{if(before===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=before;});
 const upstream=t.mock.method(global,'fetch',async(url,options)=>{
  assert.equal(url.origin,'https://db.invalid');
  assert.equal(url.pathname,'/storage/v1/object/sign/club-rewards/noya-recall.pdf');
  assert.equal(options.headers,undefined);
  assert.equal(options.redirect,'error');
  if(url.searchParams.get('token')!=='fixture')return new Response('private storage error',{status:400});
  return new Response('%PDF-test',{headers:{'content-type':'application/pdf'}});
 });
 for(const p of ['recall','bad?token=fixture','recall?token=https://elsewhere.invalid']){
  assert.equal((await request(base+'/api/material-pdf/'+p)).status,404);
 }
 assert.equal(upstream.mock.calls.length,0);
 const pdf=await request(base+'/api/material-pdf/recall?token=fixture');
 assert.equal(pdf.status,200);
 assert.equal(pdf.headers.get('access-control-allow-origin'),'*');
 assert.match(pdf.headers.get('content-disposition'),/noya-recall.pdf/);
 assert.match(pdf.headers.get('cache-control'),/no-store/);
 assert.equal(await pdf.text(),'%PDF-test');
 const expired=await request(base+'/api/material-pdf/recall?token=expired');
 assert.equal(expired.status,403);assert.doesNotMatch(await expired.text(),/private/);
});
