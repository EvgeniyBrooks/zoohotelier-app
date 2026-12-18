/* Private material downloads: the server verifies Telegram and club access. */
(() => {
 'use strict';
 document.querySelectorAll('[data-material-download]').forEach(button=>{
  const card=button.closest('article'),status=card.querySelector('[data-download-status]'),link=card.querySelector('[data-download-link]');
  const buttonLabel=button.textContent;
  const filename=button.dataset.downloadFilename||'NOYA_4_principles.pdf';
  let busy=false,expiryTimer=null;
  function clearLink(){clearTimeout(expiryTimer);link.hidden=true;link.removeAttribute('href');}
  // A CSS display rule on .button must not override the HTML hidden attribute.
  link.style.display='none';
  link.addEventListener('click',event=>{
   const tg=window.Telegram?.WebApp;
   if(!link.hidden&&tg?.initData&&typeof tg.openLink==='function'){
    try{tg.openLink(link.href);event.preventDefault();}catch{}
   }
  });
  button.addEventListener('click',async()=>{
   if(busy)return;
   const tg=window.Telegram?.WebApp,initData=(tg?.initData||window.noyaBrowser);
   clearLink();link.style.display='none';
   if(!initData){status.textContent='Открой NOYA CLUB через Telegram, чтобы скачать материал.';return;}
   busy=true;button.disabled=true;button.textContent='Готовим PDF…';status.textContent='';
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
   try{
    const response=await fetch('/api/member-materials',{
     method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,
     body:JSON.stringify({action:'download',id:button.dataset.materialDownload,initData})
    });
    const data=await response.json();
    if(!response.ok||data?.ok!==true)throw Error(response.status===401?'Сессия закончилась. Открой клуб заново.':response.status===403?'Материалы доступны при активной подписке NOYA CLUB.':'Не удалось скачать PDF. Попробуй ещё раз.');
    const url=new URL(data.url);
    if(url.protocol!=='https:'||url.hostname!=='imvtdholjeclyznonpdc.supabase.co'||url.pathname!=='/storage/v1/object/sign/club-rewards/'+encodeURIComponent(filename)||data.fileName!==filename)throw Error('Не удалось подготовить PDF. Попробуй ещё раз.');
    link.href=url.href;link.download=data.fileName;link.hidden=false;link.style.removeProperty('display');
    expiryTimer=setTimeout(()=>{clearLink();link.style.display='none';status.textContent='Чтобы скачать файл ещё раз, нажми «'+buttonLabel+'».';},Math.max(1,Number(data.expiresIn)||300)*1000);
    status.textContent='PDF готов. Если скачивание не началось, нажми «Открыть PDF».';
    const relay=new URL(data.relay||url.href,location.origin);
    const local=relay.origin===location.origin&&relay.pathname==='/api/material-pdf/'+button.dataset.materialDownload;
    const downloadUrl=local?relay.href:url.href;
    if(!tg?.initData){
     // Only a standalone browser can safely use an anchor. The Telegram Web
     // iframe may omit allow-downloads, even for same-origin attachments.
     const anchor=document.createElement('a');
     anchor.href=downloadUrl;anchor.download=data.fileName;anchor.rel='noopener noreferrer';
     document.body.append(anchor);anchor.click();anchor.remove();
    }else if(typeof tg.downloadFile==='function'&&tg.isVersionAtLeast?.('8.0')){
     try{tg.downloadFile({url:downloadUrl,file_name:data.fileName},accepted=>{status.textContent=accepted?'Если файл не сохранился, нажми «Открыть PDF».':'Файл доступен по кнопке «Открыть PDF».';});}
     catch{status.textContent='Файл готов. Нажми «Открыть PDF».';}
    }else if(typeof tg.openLink==='function'){
     status.textContent='Файл готов. Нажми «Открыть PDF».';
    }else link.click();
   }catch(error){status.textContent=error.name==='AbortError'?'Загрузка занимает больше времени. Попробуй ещё раз.':error.message;}
   finally{clearTimeout(timeout);busy=false;button.disabled=false;button.textContent=buttonLabel;}
  });
 });
})();
