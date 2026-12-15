const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require.resolve('../join.html'),'utf8');
const billing = fs.readFileSync(require.resolve('../assets/noya-join-checkout.js'),'utf8');

async function open({signed=true,trial={},subscription,priceRub=2900,closed=false,reject=false,url='https://merchant.payform.ru/order/'}={}) {
  const calls=[],links=[],items=new Map();
  const element = id => {
    if(!items.has(id))items.set(id,{
      hidden:id!=='join-renewal',textContent:'',listeners:{},
      addEventListener(name,func){this.listeners[name]=func;}
    });
    return items.get(id);
  };
  const window = signed ? {Telegram:{WebApp:{
    initData:'signed-fixture',initDataUnsafe:{user:{first_name:'Лена'}},openLink:url=>links.push(url)
  }}} : {};
  const document={getElementById:element,querySelector:element,addEventListener(){}};
  const location={hash:'#tgWebAppVersion=8',replace:x=>links.push(x)};
  const config={enabled:true,closed,priceRub,termsUrl:'https://merchant.payform.ru/terms'};
  const fetch=async(path,options)=>{
    calls.push({path,options});
    const value={
      '/api/club-trial':trial,
      '/api/club-diagnostic?account=1':{subscription},
      '/api/club-checkout?status=1':config,
      '/api/club-checkout':reject?{code:'SALES_CLOSED'}:{checkoutUrl:url}
    }[path];
    return {ok:!!value&&!value.code,json:async()=>value};
  };
  const ctx=vm.createContext({window,document,location,fetch,setTimeout,clearTimeout,AbortController,URL});
  await vm.runInContext(billing,ctx);
  return {calls,links,element,config,trial,click:element('noya-payment-open').listeners.click,
    orders:()=>calls.filter(c=>c.options.method==='POST')};
}

test('web invitation shows the video and current price without an account or an order',async()=>{
  const {calls,element,click}=await open({signed:false});
  assert.equal(element('noya-join').hidden,false);
  assert.equal(element('noya-personal').hidden,true);
  assert.equal(element('noya-payment-open').hidden,true);
  assert.equal(element('noya-telegram-open').hidden,false);
  assert.match(element('noya-telegram-open').textContent,/2\s900/);
  await click();
  assert.deepEqual(calls.map(c=>c.path),['/api/club-checkout?status=1']);
  assert.match(html,/href="https:\/\/t\.me\/NoyaClubBrooksBot\?startapp=join"/);
});

test('a signed invitation opens one personal checkout on tap and reloads access after payment',async()=>{
  const {element,links,trial,click,orders}=await open({priceRub:3100});
  assert.match(element('noya-payment-open').textContent,/Оплатить 3\s100\s₽/);
  assert.match(element('join-cost').textContent,/за 3\s100\s₽/);
  assert.equal(element('join-terms').href,'https://merchant.payform.ru/terms');
  assert.equal(element('noya-personal').hidden,false);
  assert.equal(orders().length,0);
  await Promise.all([click(),click()]);
  assert.equal(orders().length,1);
  assert.deepEqual(JSON.parse(orders()[0].options.body),{initData:'signed-fixture'});
  assert.deepEqual(links,['https://merchant.payform.ru/order/']);
  trial.welcomeRequired=true;
  await element('noya-check-access').listeners.click();
  assert.equal(links[1],'./club.html?view=cabinet#tgWebAppVersion=8');
  assert.equal(element('noya-payment-open').hidden,true);
});

test('active members can see the invitation and open the cabinet without paying again',async()=>{
  for(const state of [{trial:{paidActive:true}},{trial:{adminPreview:true}},{trial:{welcomeRequired:true}},{trial:{freeAccess:true}},{subscription:{status:'active'}}]){
    const {element,click,orders}=await open(state);
    assert.equal(element('noya-join').hidden,false);
    assert.equal(element('noya-payment-open').hidden,true);
    assert.equal(element('noya-telegram-open').textContent,'Открыть мой клуб');
    assert.equal(element('join-renewal').hidden,true);
    await click();
    assert.equal(orders().length,0);
  }
});

test('membership, price and sales changes block a stale checkout',async()=>{
  for(const state of [{closed:true},{signed:false,closed:true},{reject:true}]){
    const {element,click,links}=await open(state);
    await click();
    assert.deepEqual(links,[]);
    assert.equal(element('noya-payment-open').hidden,true);
    assert.equal(element('noya-payment-state').textContent,'Набор закрыт');
  }
  const {config,click,orders,element,trial}=await open();
  config.priceRub=3200;
  await click();
  assert.equal(orders().length,0);
  assert.match(element('noya-payment-open').textContent,/3\s200/);
  trial.paidActive=true;
  await click();
  assert.equal(orders().length,0);
  assert.equal(element('noya-payment-open').hidden,true);
  const bad = await open({url:'https://payform.ru.example.org/'});
  await bad.click();
  assert.deepEqual(bad.links,[]);
});

test('the guest offer opens with a muted introduction and loads the full version on tap',()=>{
  const page=html;
  const hero=page.slice(page.indexOf('<header class="join-cover">'),page.indexOf('</header>'));
  assert.doesNotMatch(hero,/join-portrait/);
  assert.match(hero,/15 минут в день/);
  assert.match(hero,/<video id="join-teaser"[^>]+muted loop[^>]+data-preview="\.\/assets\/join\/intro\.mp4/);
  assert.match(hero,/data-src="\.\/assets\/join\/about\.mp4[^>]*>[\s\S]*?Смотреть видео полностью/);
  assert.equal((page.match(/\/about\.mp4/g)||[]).length,1);
  assert.doesNotMatch(page,/join-introduction/);
  assert.match(page,/<video id="join-lesson"[^>]+data-src="\.\/assets\/join\/lesson\.mp4/);
  assert.ok(page.indexOf('id="join-teaser"')<page.indexOf('id="join-lesson"'));
  assert.match(page,/data-video="\.\/assets\/join\/podcast\.mp4/);
  assert.doesNotMatch(page,/youtu\.be|youtube\.com|<video[^>]+ src=/);
  assert.equal((page.match(/class="join-review"/g)||[]).length,4);
  const reviews = [...page.matchAll(/data-video="([^"]+-mobile\.mp4[^"]*)" data-original="([^"]+)"/g)];
  assert.equal(reviews.length,4);
  for(const [,small,original] of reviews)assert.equal(small.split('?')[0].replace('-mobile',''),original.split('?')[0]);
  assert.match(page,/class="join-external" target="_blank" rel="noopener noreferrer"/);
  const assets = [...page.matchAll(/"\.\/assets\/join\/([\w-]+\.(?:mp4|webp))\?v=\d+"/g)].map(m=>m[1]);
  const manifest=require('../lib/noya-join-media.json');
  assert.deepEqual([...new Set(assets)].sort(), Object.keys(manifest).sort());
  for(const file of assets){
    assert.match(manifest[file],/^noya-join-[a-f0-9]{12}-[a-z-]+\.(webp|mp4)$/);
    if(file.endsWith('.mp4'))assert.ok(assets.includes(file.replace('-mobile','').replace('.mp4','.webp'))||file==='about.mp4');
  }
});
