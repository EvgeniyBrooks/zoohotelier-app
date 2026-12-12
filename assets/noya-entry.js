// Only route fresh launches. Keep lesson fragments, referrals and explicit cabinet links.
(()=>{
 const query=new URLSearchParams(location.search);
 const hash=location.hash.slice(1);
 const launch=new URLSearchParams(hash);
 if(hash&&!launch.has('tgWebAppData')&&!launch.has('tgWebAppVersion'))return;
 const start=query.get('tgWebAppStartParam')||launch.get('tgWebAppStartParam');
 if(start&&start!=='menu')return;
 if([...query.keys()].some(key=>!key.startsWith('tgWebApp')))return;
 if(start==='menu'||launch.has('tgWebAppData')||launch.has('tgWebAppVersion')){
  location.replace('./club-menu.html'+location.search+location.hash);
 }
})();
