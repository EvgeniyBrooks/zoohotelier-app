const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const entry=fs.readFileSync(require.resolve('../assets/noya-entry.js'),'utf8');
function route(search,hash='#tgWebAppData=sample&tgWebAppVersion=8'){
 let result=null;
 vm.runInNewContext(entry,{URLSearchParams,location:{search,hash,replace(url){result=url;}}});
 return result;
}
test('Telegram launches open the menu with launch data intact',()=>{
 assert.equal(route(''),'./club-menu.html#tgWebAppData=sample&tgWebAppVersion=8');
 assert.equal(route('?tgWebAppStartParam=menu',''),'./club-menu.html?tgWebAppStartParam=menu');
});
test('explicit destinations bypass the menu',()=>{
 for(const query of ['?ref=abc','?tgWebAppStartParam=ref_abc','?view=cabinet','?payment=success'])assert.equal(route(query),null);
 for(const hash of ['','#route','#home','#ai'])assert.equal(route('',hash),null);
});
test('cabinet button cannot loop to the menu',()=>{
 const html=fs.readFileSync(require.resolve('../club-menu.html'),'utf8');
 const url=new URL(html.match(/href="([^"]+)">Личный кабинет/)[1],'https://example.org');
 assert.equal(url.pathname,'/club.html');
 assert.equal(route(url.search),null);
});

test('the join launch preserves the Telegram fragment and never loops on return to the cabinet',()=>{
 for(const hash of ['#tgWebAppStartParam=join','#tgWebAppStartParam=join&tgWebAppVersion=8','#tgWebAppData=start_param%3Djoin%26hash%3Dsample']){
  assert.equal(route('',hash),'./join'+hash);
  assert.equal(route('?view=cabinet',hash),null);
 }
 assert.equal(route('?tgWebAppStartParam=join',''),'./join?tgWebAppStartParam=join');
});

test('a personal activation link opens the join page with its signed launch data',()=>{
 const ticket='paid_'+'Z'.repeat(43);
 const hash='#tgWebAppData=start_param%3D'+ticket+'%26hash%3Dsample';
 assert.equal(route('',hash),'./join'+hash);
 assert.equal(route('?view=cabinet',hash),null);
 assert.equal(route('?tgWebAppStartParam='+ticket,''),'./join?tgWebAppStartParam='+ticket);
 assert.equal(route('?tgWebAppStartParam=paid_abc',''),null);
});
