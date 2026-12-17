window.noyaPlayerSignal=function(event){
 const initData=(window.Telegram?.WebApp?.initData||window.noyaBrowser);
 if(initData)fetch('/api/care-playback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event,initData})}).catch(()=>{});
};
window.noyaObservePlayer=function(player){
 let last='';
 for(const [name,event] of [['playing','player_playing'],['error','player_error']]){
  player.addEventListener(name,()=>{if(last!==event){last=event;window.noyaPlayerSignal(event);}});
 }
};
