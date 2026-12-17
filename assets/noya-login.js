'use strict';
(()=>{
 const form=document.querySelector('form'),field=document.getElementById('code');
 const button=form.querySelector('button'),status=document.getElementById('status');
 if(location.search==='?expired')status.textContent='Время входа истекло. Запроси новый код в боте.';
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(button.disabled)return;
  const code=field.value.replace(/[\s-]/g,'').toUpperCase();
  if(!/^[0-9A-F]{20}$/.test(code)){
   status.textContent='Вставь все 20 символов кода из сообщения бота.';
   field.focus();return;
  }
  button.disabled=true;status.textContent='Проверяем код…';
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const response=await fetch('/api/browser-session',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'login',code}),cache:'no-store',signal:controller.signal});
   if(response.ok&&(await response.json()).ok){
    field.value='';
    if(!document.cookie.includes('__Host-noya-mode=')){
     status.textContent='Разреши cookie для сайта клуба и запроси новый код.';return;
    }
    location.replace('/club.html?view=cabinet');return;
   }
   status.textContent=response.status===401?'Код неверный, истёк или уже использован. Запроси новый через /login.':
    response.status===429?'Слишком много попыток. Попробуй через минуту.':'Не удалось войти. Обнови страницу и попробуй ещё раз.';
  }catch{status.textContent='Связь прервалась. Проверь соединение и попробуй ещё раз.';}
  finally{clearTimeout(timer);button.disabled=false;}
 });
 button.disabled=false;
})();
