// Browser checkout goes straight to Prodamus. Access requires a verified payment and a signed Telegram session.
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
  const title = byId('join-receipt-title');
  const support = byId('join-receipt-help');
  const start = new URLSearchParams(initData||'').get('start_param')||'';
  const launch = new URLSearchParams(location.search).get('tgWebAppStartParam')||'';
  const claim = /^paid_[A-Za-z0-9_-]{43}$/.test(start||launch);
  const returned = new URLSearchParams(location.hash.slice(1)).get('receipt')||'';
  const afterPayment = new URLSearchParams(location.search).get('paid')==='1'||!!returned;
  if(returned) history.replaceState(null,'','/join?paid=1');
  let attempts = 0;
  let polling = false;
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
  }

  const post = body=>request('/api/club-checkout',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  });

  function receiptView(message) {
    offer.hidden = pay.hidden = retry.hidden = check.hidden = enter.hidden = renewal.hidden = true;
    title.hidden = support.hidden = false;
    state.textContent = message;
  }

  function showReceipt(data) {
    if(data.receipt==='active') {
      receiptView('Всё готово. Открываем клуб…');
      location.replace(cabinet);
    } else if(data.receipt==='paid' && /^[A-Za-z0-9_-]{43}$/.test(data.activation)) {
      receiptView('Оплата подтверждена. Открой Telegram с того аккаунта, в котором будешь заниматься.');
      enter.href='https://t.me/NoyaClubBrooksBot?startapp=paid_'+data.activation;
      enter.textContent='Открыть клуб в Telegram';
      enter.hidden=false;
    } else if(data.receipt==='linked') {
      receiptView('Подписка уже привязана к Telegram. Войди с того же аккаунта.');
      enter.href='https://t.me/NoyaClubBrooksBot?startapp';
      enter.textContent='Открыть клуб в Telegram';
      enter.hidden=false;
    } else if(data.receipt==='used') {
      receiptView('Эта оплата уже привязана к другому аккаунту Telegram. Если нужна помощь, напиши в службу заботы.');
    } else if(data.receipt==='pending') {
      receiptView('Ждём подтверждения от Prodamus. Если деньги списались, повторно платить не нужно.');
      if(++attempts<=8) {
        polling=true;
        setTimeout(begin,3000);
      } else retry.hidden=false;
    } else {
      receiptView('Не удалось найти оплату. Открой страницу возврата из Prodamus или напиши в службу заботы. Сохрани чек.');
      retry.hidden=false;
    }
  }

  async function begin() {
    if(busy) return;
    busy = true;
    pay.hidden = retry.hidden = enter.hidden = check.hidden = true;
    polling=false;
    wait.hidden = false;
    state.textContent = 'Проверяем доступ…';
    try {
      if(afterPayment || claim) {
        if(afterPayment) return showReceipt(await post({action:'web_status',receipt:returned||undefined}));
        if(!initData || !start.startsWith('paid_')) {
          receiptView('Открой личную ссылку после оплаты в Telegram. Повторно платить не нужно.');
          return;
        }
        return showReceipt(await post({action:'web_claim',initData}));
      }
      const [config,member] = await Promise.all([request('/api/club-checkout?status=1'+(initData?'':'&web=1')),hasAccess()]);
      if(!initData && ['paid','linked'].includes(config.receipt)) return showReceipt(config);
      if(!config.enabled || config.closed) {
        if(member) showCabinet();
        else closeSales();
        return;
      }
      updatePrice(config);
      if(initData) {
        showCard();
        byId('join-existing').hidden=true;
        byId('join-instructions').textContent='Вернись в Telegram и открой NOYA CLUB. В личном кабинете добавь собаку и начни с первого урока курса «Управление вниманием».';
      }
      offer.hidden = renewal.hidden = false;
      state.textContent = '';
      if(member) showCabinet();
      else pay.hidden = false;
      if(!initData && config.receipt==='pending') {
        check.textContent='Уже оплатил? Проверить оплату';
        check.hidden=false;
      }
    } catch(error) {
      if(afterPayment || claim) {
        receiptView('Пока не удалось проверить платёж. Повтори проверку или напиши в службу заботы. Ещё раз платить не нужно.');
        retry.hidden=false;
      } else if(error.status===401) {
        state.textContent = 'Открой страницу заново в Telegram.';
        enter.hidden = false;
      } else {
        state.textContent = 'Не удалось проверить доступ. Попробуй ещё раз.';
        retry.hidden = false;
      }
    } finally {
      wait.hidden=!polling;
      busy = false;
    }
  }

  async function refreshAccess() {
    if(document.hidden || busy) return;
    if(!initData) {
      if(!checkoutOpened && check.hidden) return;
      busy=pay.disabled=true;
      try {
        const data=await post({action:'web_status'});
        if(['paid','linked'].includes(data.receipt)) showReceipt(data);
        else {
          check.textContent='Проверить оплату';
          check.hidden=false;
          state.textContent='Подтверждение ещё не пришло. Если деньги списались, повторно платить не нужно.';
        }
      } catch { state.textContent='Не удалось проверить оплату. Попробуй ещё раз.'; }
      finally { busy=pay.disabled=false; }
      return;
    }
    if(!checkoutOpened) return;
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
    if(pay.hidden || busy || pay.disabled || offer.hidden) return;
    busy = pay.disabled = true;
    const label = pay.textContent;
    let leaving=false;
    state.textContent = '';
    pay.textContent = 'Открываем Prodamus…';
    try {
      if(initData) {
        // Recheck on this tap to avoid selling to an existing member.
        const [config,member] = await Promise.all([request('/api/club-checkout?status=1'),hasAccess()]);
        if(member) return showCabinet();
        if(!config.enabled || config.closed) return closeSales();
        if(Number(config.priceRub)!==price) {
          updatePrice(config);
          state.textContent = 'Стоимость изменилась. Проверь сумму перед оплатой.';
          return;
        }
      }
      const data = await post(initData?{initData}:{action:'web_checkout',priceRub:price});
      if(!initData && data.receipt) return showReceipt(data);
      const destination = new URL(data.checkoutUrl);
      if(destination.protocol!=='https:' || destination.username || destination.password ||
         !/(^|\.)payform\.ru$/.test(destination.hostname)) throw new Error();
      checkoutOpened = true;
      if(!initData) {
        location.assign(destination.href);
        leaving=true;
        return;
      }
      check.hidden = false;
      if(typeof tg.openLink==='function'){
        try { tg.openLink(destination.href); return; } catch {}
      }
      location.assign(destination.href);
    } catch(error) {
      if(error.code==='SALES_CLOSED') closeSales();
      else if(error.code==='PRICE_CHANGED') {
        pay.hidden=true;
        retry.hidden=false;
        state.textContent='Стоимость изменилась. Обнови страницу и проверь сумму.';
      }
      else state.textContent = 'Не удалось открыть Prodamus. Нажми «Оплатить» ещё раз.';
    } finally {
      if(pay.textContent==='Открываем Prodamus…') pay.textContent = label;
      busy=false;
      pay.disabled=leaving;
    }
  });
  retry.addEventListener('click',begin);
  check.addEventListener('click',refreshAccess);
  document.addEventListener('visibilitychange',refreshAccess);
  window.addEventListener('pageshow',event=>{
    if(event.persisted && !initData && checkoutOpened){
      pay.disabled=false;
      refreshAccess();
    }
  });
  await begin();
})();
