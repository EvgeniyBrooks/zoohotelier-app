(function(){
 let sdk;
 function loadPlayer(){
  if(window.Stream)return Promise.resolve(window.Stream);
  if(!sdk)sdk=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='https://embed.cloudflarestream.com/embed/sdk.latest.js';
   script.onload=()=>window.Stream?resolve(window.Stream):reject(new Error('Player unavailable'));
   script.onerror=()=>{script.remove();reject(new Error('Player unavailable'));};
   document.head.append(script);
  }).catch(error=>{sdk=null;throw error;});
  return sdk;
 }

 window.openNoyaWelcome=async function(initData,request){
  const screen=document.getElementById('noya-welcome');
  const message=screen.querySelector('[role=status]');
  const retry=screen.querySelector('[data-retry]');
  const enter=screen.querySelector('[data-enter]');
  const frame=screen.querySelector('iframe');
  document.getElementById('noya-payment-redirect').hidden=true;
  screen.hidden=false;
  screen.querySelector('h1').focus();
  const skip=screen.querySelector('[data-skip]');
  const menu=()=>location.replace('./club-menu.html');
  enter.onclick=menu;
  // Independent of Cloudflare and the playback progress queue.
  skip.onclick=async()=>{
   if(skip.disabled||skip.hidden)return;
   skip.disabled=true;
   skip.textContent='Открываем меню…';
   try{
    const response=await request('/api/club-welcome',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({initData,skip:true}),cache:'no-store'
    });
    if(!response.ok||(await response.json()).required!==false)throw Error('Skip failed');
    menu();
   }catch{
    skip.disabled=false;
    skip.textContent='Пропустить видео';
    failed('Не удалось открыть меню. Нажми «Пропустить видео» ещё раз.');
   }
  };

  let player;
  let saved=0,lastPosition=0;
  let pendingSample=false;
  let queue=Promise.resolve();
  function completed(){
   message.textContent='Приветствие просмотрено.';
   skip.hidden=true;
   enter.hidden=false;
   enter.disabled=false;
   retry.hidden=true;
  }
  function failed(text){
   message.textContent=text;
   retry.hidden=false;
  }
  function store(position,ended=false){
   queue=queue.then(async()=>{
    if(!enter.disabled||position<saved)return;
    const response=await request('/api/club-welcome',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({initData,position,ended}),cache:'no-store'
    });
    if(!response.ok)throw new Error('Could not save progress');
    const state=await response.json();
    if(!state.required){completed();return;}
    saved=state.position;
    message.textContent='Просмотрено '+Math.floor(saved/209*100)+'%';
    if(position>saved+1){
     player.currentTime=saved;
     lastPosition=saved;
    }
    if(ended)failed('Часть просмотра не сохранилась. Продолжи с последнего сохранённого места.');
   }).catch(()=>failed('Не удалось сохранить просмотр. Попробуй ещё раз.'));
  }
  async function start(){
   retry.hidden=true;
   message.textContent='Загружаем видео… Его можно пропустить.';
   try{
    const response=await request('/api/club-welcome',{headers:{'x-telegram-init-data':initData},cache:'no-store'});
    if(!response.ok)throw new Error('Welcome unavailable');
    const state=await response.json();
    if(!state.required){completed();return;}
    const Stream=await loadPlayer();
    saved=state.position;
    lastPosition=saved;
    const url=new URL(state.playerUrl);
    if(saved)url.searchParams.set('startTime',String(saved));
    frame.src=url;
    const currentPlayer=Stream(frame);
    player=currentPlayer;
    message.textContent=saved?'Можно продолжить с сохранённого места.':'Посмотри приветствие или сразу переходи в меню.';
    currentPlayer.addEventListener('play',()=>{
     if(player===currentPlayer)store(saved);
    });
    currentPlayer.addEventListener('seeking',()=>{
     if(player===currentPlayer&&currentPlayer.currentTime>lastPosition+1)
      currentPlayer.currentTime=lastPosition;
    });
    currentPlayer.addEventListener('timeupdate',()=>{
     if(player!==currentPlayer||currentPlayer.paused)return;
     const time=currentPlayer.currentTime;
     lastPosition=Math.max(lastPosition,time);
     const position=Math.min(209,Math.floor(lastPosition));
     if(position>=saved+4&&!pendingSample){
      pendingSample=true;
      store(position);
      queue.finally(()=>{pendingSample=false;});
     }
    });
    currentPlayer.addEventListener('pause',()=>{
     if(player===currentPlayer&&lastPosition>saved)store(Math.min(209,Math.floor(lastPosition)));
    });
    currentPlayer.addEventListener('ended',()=>{
     if(player===currentPlayer&&lastPosition>=208)store(209,true);
    });
    currentPlayer.addEventListener('error',()=>{
     if(player===currentPlayer)failed('Видео не загрузилось. Попробуй ещё раз.');
    });
   }catch{failed('Не удалось загрузить приветствие. Попробуй ещё раз.');}
  }
  retry.onclick=()=>location.reload();
  await start();
 };
})();
