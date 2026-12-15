// The public invitation is readable without Telegram. Only a signed visitor can request an order.
(async function joinClub(){
  'use strict';
  const byId = id => document.getElementById(id);
  const offer = byId('noya-join');
  const state = byId('noya-payment-state');
  const wait = document.querySelector('.noya-waiting');
  const retry = byId('noya-payment-retry');
  const pay = byId('noya-payment-open');
  const enter = byId('noya-telegram-open');
  const check = byId('noya-check-access');
  const renewal = byId('join-renewal');
  const tg = window.Telegram?.WebApp;
  const initData = tg?.initData;
  const headers = initData ? {'x-telegram-init-data':initData} : {};
  let busy = false;
  let checkoutOpened = false;
  let price;
  try { tg?.ready?.(); tg?.expand?.(); } catch {}

  async function request(url, options={headers}) {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),15000);
    try {
      const result = await fetch(url,{...options,signal:controller.signal,cache:'no-store'});
      const data = await result.json();
      if(!result.ok || data.ok===false) throw Object.assign(new Error(),{code:data.code,status:result.status});
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function hasAccess() {
    if(!initData) return false;
    const user = await request('/api/club-trial');
    if(user.paidActive || user.adminPreview || user.welcomeRequired || user.freeAccess) return true;
    const profile = await request('/api/club-diagnostic?account=1');
    return profile.subscription?.status==='active';
  }

  function showCard() {
    const user = tg.initDataUnsafe?.user;
    const first = String(user?.first_name || '').trim();
    byId('noya-greeting').textContent = first ? first+', твоя карта' : 'Твоя карта';
    byId('noya-holder').textContent = [first,user?.last_name].filter(Boolean).join(' ').toUpperCase();
    byId('noya-handle').textContent = user?.username ? '@'+user.username : '';
    byId('noya-personal').hidden = false;
  }

  function closeSales() {
    pay.hidden = enter.hidden = check.hidden = renewal.hidden = true;
    state.textContent = 'Набор закрыт';
  }

  const cabinet = './club.html?view=cabinet'+location.hash;
  function showCabinet() {
    pay.hidden = check.hidden = renewal.hidden = true;
    enter.textContent = 'Открыть мой клуб';
    enter.href = cabinet;
    enter.hidden = false;
    state.textContent = 'У тебя уже есть доступ';
  }

  function updatePrice(config) {
    const rub = Number(config.priceRub);
    if(!Number.isFinite(rub) || rub<=0) throw new Error();
    price = rub;
    const text = rub.toLocaleString('ru-RU')+' ₽';
    byId('join-cost').textContent = 'за '+text;
    if(/^https:\/\//i.test(config.termsUrl||'')) byId('join-terms').href = config.termsUrl;
    pay.textContent = 'Оплатить '+text;
    enter.textContent = 'Вступить через Telegram · '+text;
  }

  async function begin() {
    if(busy) return;
    busy = true;
    retry.hidden = true;
    wait.hidden = false;
    state.textContent = 'Проверяем доступ…';
    try {
      const [config,member] = await Promise.all([request('/api/club-checkout?status=1'),hasAccess()]);
      if(!config.enabled || config.closed) {
        if(member) showCabinet();
        else closeSales();
        return;
      }
      updatePrice(config);
      if(initData) showCard();
      offer.hidden = false;
      state.textContent = '';
      if(member) showCabinet();
      else if(initData) pay.hidden = false;
      else enter.hidden = false;
    } catch(error) {
      if(error.status===401) {
        state.textContent = 'Открой страницу заново в Telegram.';
        enter.hidden = false;
      } else {
        state.textContent = 'Не удалось проверить доступ. Попробуй ещё раз.';
        retry.hidden = false;
      }
    } finally {
      wait.hidden = true;
      busy = false;
    }
  }

  async function refreshAccess() {
    if(!checkoutOpened || document.hidden || busy) return;
    busy = pay.disabled = true;
    try {
      if(await hasAccess()) {
        showCabinet();
        location.replace(cabinet);
      } else {
        state.textContent = 'Если ты уже оплатил, дождись подтверждения и проверь доступ.';
      }
    } catch {
      state.textContent = 'Не удалось проверить доступ. Попробуй ещё раз.';
    } finally {
      busy = pay.disabled = false;
    }
  }

  pay.addEventListener('click',async()=>{
    if(!initData || pay.hidden || busy || offer.hidden) return;
    busy = pay.disabled = true;
    const label = pay.textContent;
    state.textContent = '';
    pay.textContent = 'Открываем Prodamus…';
    try {
      // A stale page should never silently change the amount or sell a second subscription.
      const [config,member] = await Promise.all([request('/api/club-checkout?status=1'),hasAccess()]);
      if(member) return showCabinet();
      if(!config.enabled || config.closed) return closeSales();
      if(Number(config.priceRub)!==price) {
        updatePrice(config);
        state.textContent = 'Стоимость изменилась. Проверь сумму перед оплатой.';
        return;
      }
      const data = await request('/api/club-checkout',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData})
      });
      const destination = new URL(data.checkoutUrl);
      if(destination.protocol!=='https:' || destination.username || destination.password ||
         !/(^|\.)payform\.ru$/.test(destination.hostname)) throw new Error();
      checkoutOpened = true;
      check.hidden = false;
      if(typeof tg.openLink==='function'){
        try { tg.openLink(destination.href); return; } catch {}
      }
      location.assign(destination.href);
    } catch(error) {
      if(error.code==='SALES_CLOSED') closeSales();
      else state.textContent = 'Не удалось открыть Prodamus. Нажми «Оплатить» ещё раз.';
    } finally {
      if(pay.textContent==='Открываем Prodamus…') pay.textContent = label;
      busy = pay.disabled = false;
    }
  });
  retry.addEventListener('click',begin);
  check.addEventListener('click',refreshAccess);
  document.addEventListener('visibilitychange',refreshAccess);
  await begin();
})();
