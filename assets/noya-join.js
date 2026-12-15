// The offer and its media are independent of the Telegram billing request.
(() => {
  'use strict';
  const offer = document.getElementById('noya-join');
  const clips = offer.querySelectorAll('video');
  const viewer = document.getElementById('join-viewer');
  let player = viewer.querySelector('video');
  const playerBox = player.parentElement;
  const message = viewer.querySelector('p');
  const chapters = viewer.querySelector('.join-chapters');
  const views = document.getElementById('join-views');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function revealViews() {
    if (reduced.matches) return;
    const original = views.textContent;
    const total = Number(original.replace(/\s/g, ''));
    const format = new Intl.NumberFormat('ru-RU');
    const startAt = performance.now();
    function update(now) {
      const t = Math.max(0, (now - startAt) / 950);
      if (t >= 1 || reduced.matches) {
        views.textContent = original;
        return;
      }
      views.textContent = format.format(Math.floor(total * (1 - (1 - t) ** 3)));
      requestAnimationFrame(update);
    }
    requestAnimationFrame(update);
  }

  function pauseClips(except) {
    for (const clip of clips) {
      if (clip !== except) clip.pause();
    }
  }

  // A small silent introduction and the full talk use the same inline player.
  // Assign the full source only in the tap handler, so speech always starts at 0:00.
  const film = document.getElementById('join-teaser');
  const openFilm = document.getElementById('join-teaser-open');
  const toggle = document.getElementById('join-preview-toggle');
  const label = openFilm.querySelector('strong');
  let inView = false;
  let previewPaused = false;
  let full = false;

  function reflectPreview() {
    toggle.classList.toggle('is-paused', film.paused);
    toggle.setAttribute('aria-label', film.paused ? 'Продолжить фрагмент' : 'Приостановить фрагмент');
  }

  function syncPreview() {
    if (full) return;
    if (!inView || previewPaused || document.hidden || viewer.open || reduced.matches ||
        navigator.connection?.saveData || Array.from(clips).some(clip => clip !== film && !clip.paused)) {
      film.pause();
      return;
    }
    if (!film.hasAttribute('src')) film.src = film.dataset.preview;
    film.muted = true;
    film.loop = true;
    film.play().catch(error => {
      if (!full && error.name !== 'AbortError') {
        previewPaused = true;
        toggle.hidden = true;
      }
    });
  }

  function resetFilm(text) {
    const restoreFocus = document.activeElement === film;
    previewPaused = true;
    full = false;
    toggle.hidden = true;
    openFilm.hidden = false;
    label.textContent = text;
    if (restoreFocus) openFilm.focus({preventScroll:true});
    film.controls = false;
    film.setAttribute('aria-hidden','true');
    film.removeAttribute('src');
    film.load();
  }

  film.addEventListener('playing', () => {
    if (full) return;
    toggle.hidden = false;
    reflectPreview();
  });
  film.addEventListener('pause', reflectPreview);
  film.addEventListener('play', () => pauseClips(film));
  film.addEventListener('ended', () => resetFilm('Смотреть ещё раз'));
  film.addEventListener('error', () => {
    if (film.hasAttribute('src')) resetFilm(full ? 'Повторить загрузку' : label.textContent);
  });
  toggle.addEventListener('click', () => {
    previewPaused = !film.paused;
    if (!previewPaused) pauseClips(film);
    syncPreview();
  });
  openFilm.addEventListener('click', event => {
    pauseClips();
    full = true;
    toggle.hidden = true;
    openFilm.hidden = true;
    film.removeAttribute('aria-hidden');
    film.loop = false;
    film.muted = false;
    film.controls = true;
    film.src = film.dataset.src;
    film.scrollIntoView({block:'nearest',behavior:'instant'});
    if (!event.detail) film.focus({preventScroll:true});
    film.play().catch(error => {
      if (full && error.name !== 'AbortError') resetFilm('Смотреть ещё раз');
    });
  });
  reduced.addEventListener?.('change', () => {
    if (reduced.matches) toggle.hidden = true;
    syncPreview();
  });

  function start() {
    for (const clip of clips) clip.poster = clip.dataset.poster;
    if (!('IntersectionObserver' in window)) return;
    // The desktop film sits beside the scrollable story, outside its clipping area.
    const observer = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (target === film) {
          inView = isIntersecting;
          if (!inView) film.pause();
          else syncPreview();
        } else if (target.tagName === 'VIDEO') {
          if (!isIntersecting) target.pause();
        } else if (isIntersecting) {
          if (target === views) revealViews();
          target.classList.add('in-view');
          observer.unobserve(target);
        }
      }
    });
    for (const clip of clips) observer.observe(clip);
    const previews = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && !reduced.matches) prepareReview(entry.target);
      }
    }, {root:offer,rootMargin:'0px 0px 520px 0px'});
    for (const review of offer.querySelectorAll('.join-review')) previews.observe(review);
    observer.observe(views);
    observer.observe(offer.querySelector('.join-results'));
    observer.observe(offer.querySelector('.join-week'));
    observer.observe(document.getElementById('noya-personal'));
  }

  for (const clip of offer.querySelectorAll('.join-preview video')) {
    const button = clip.parentElement.querySelector('button');
    const time = button.querySelector('.join-time');
    const duration = time.textContent.split(' · ').pop();
    const label = button.getAttribute('aria-label');
    // Before a source is selected, only the play button is actionable.
    clip.setAttribute('aria-hidden', 'true');

    function showPoster(action) {
      const restoreFocus = document.activeElement === clip;
      button.hidden = false;
      time.textContent = action + ' · ' + duration;
      button.setAttribute('aria-label', action + '. ' + label);
      if (restoreFocus) button.focus({preventScroll:true});
      clip.controls = false;
      clip.setAttribute('aria-hidden', 'true');
      clip.removeAttribute('src');
      clip.load();
    }

    button.addEventListener('click', event => {
      pauseClips(clip);
      clip.parentElement.scrollIntoView({block:'nearest', behavior:reduced.matches ? 'instant' : 'smooth'});
      clip.removeAttribute('aria-hidden');
      clip.controls = true;
      button.hidden = true;
      if (!clip.src) clip.src = clip.dataset.src;
      if (!event.detail) clip.focus({preventScroll:true});
      clip.play().catch(error => {
        if (error.name !== 'AbortError' && clip.hasAttribute('src')) showPoster('Повторить');
      });
    });
    clip.addEventListener('play', () => pauseClips(clip));
    clip.addEventListener('ended', () => {
      showPoster('Ещё раз');
    });
    clip.addEventListener('error', () => {
      if (clip.hasAttribute('src')) showPoster('Повторить');
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseClips();
      player.pause();
    } else syncPreview();
  });
  document.getElementById('noya-payment-open').addEventListener('click', () => pauseClips());
  document.getElementById('noya-telegram-open').addEventListener('click', () => pauseClips());

  // The chapters are timestamps in the same recording, so a tap seeks without reloading.
  function markChapter() {
    let active;
    for (const item of chapters.children) {
      if (Number(item.dataset.time) <= player.currentTime) active = item;
    }
    for (const item of chapters.children) {
      if (item === active) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  }

  function showChapters(list) {
    chapters.replaceChildren();
    chapters.hidden = !list;
    if (!list) return;
    for (const chapter of list.split(';')) {
      const [time, title] = chapter.split('|');
      const button = document.createElement('button');
      const stamp = document.createElement('small');
      const sec = Math.round(Number(time));
      stamp.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
      button.type = 'button';
      button.dataset.time = time;
      button.append(stamp, title);
      button.addEventListener('click', () => {
        if (player.readyState) player.currentTime = Number(time);
        else pendingTime = Number(time);
        markChapter();
        playVideo(player);
      });
      chapters.append(button);
    }
    markChapter();
  }

  // Prepare only nearby reviews, without starting playback, including in Telegram WebViews.
  const prepared = new Map();
  const openSeparate = viewer.querySelector('.join-external');
  const status = viewer.querySelector('.join-loading');
  const retry = viewer.querySelector('.join-retry');
  let currentButton;
  let timer;
  let pendingTime = 0;

  function prepareReview(button) {
    if (!button.dataset.original || prepared.has(button) || document.hidden || viewer.open ||
        navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType)) return;
    const clip = document.createElement('video');
    clip.playsInline = true;
    clip.preload = 'metadata';
    clip.src = button.dataset.video;
    prepared.set(button,clip);
  }

  function showStatus(text, allowRetry = false) {
    clearTimeout(timer);
    status.hidden = !text;
    status.textContent = text;
    retry.hidden = !allowRetry;
  }

  function waiting() {
    if (!viewer.open || player.error) return;
    showStatus('Загружаем видео…');
    timer = setTimeout(() => {
      if (viewer.open && player.readyState < 3) showStatus('Видео загружается дольше обычного',true);
    }, 6500);
  }

  function failed() {
    if (viewer.open) showStatus('Не удалось загрузить видео',true);
  }

  function playVideo(video) {
    video.play().catch(error => {
      if (video !== player || !viewer.open || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') showStatus('Нажми ▶ в плеере');
      else failed();
    });
  }

  function startPlayer(button, resume = 0) {
    const cached = prepared.get(button);
    prepared.delete(button);
    const clip = cached && !cached.error ? cached : document.createElement('video');
    pendingTime = resume;
    clip.controls = true;
    clip.playsInline = true;
    clip.setAttribute('webkit-playsinline','');
    clip.loop = clip.muted = button.hasAttribute('data-silent');
    clip.setAttribute('aria-label', document.getElementById('join-viewer-title').textContent);
    if (button.dataset.original) clip.poster = button.querySelector('img').src;
    const old = player;
    player = clip;
    old.replaceWith(clip);
    old.pause();
    old.removeAttribute('src');
    old.load();
    const listen = (event, fn) => clip.addEventListener(event, () => {
      if (clip === player && viewer.open) fn();
    });
    listen('error',failed);
    listen('waiting',waiting);
    listen('playing',()=>showStatus(''));
    listen('loadedmetadata',()=>{
      if (pendingTime) clip.currentTime = pendingTime;
      pendingTime = 0;
    });
    listen('timeupdate',()=>{
      if (!chapters.hidden) markChapter();
      playerBox.classList.toggle('has-cue',clip.currentTime >= 1.95 && clip.currentTime < 3.5);
    });
    waiting();
    if (!clip.hasAttribute('src')) clip.src = button.dataset.video;
    clip.preload = 'auto';
    playVideo(clip);
  }

  retry.addEventListener('click',()=>{
    if (currentButton) startPlayer(currentButton,player.currentTime || pendingTime);
  });
  openSeparate.addEventListener('click',event=>{
    player.pause();
    const tg = window.Telegram?.WebApp;
    if (tg?.initData && typeof tg.openLink === 'function') {
      try {
        tg.openLink(openSeparate.href);
        event.preventDefault();
      } catch {}
    }
  });
  for (const button of offer.querySelectorAll('[data-video]')) {
    button.addEventListener('click', () => {
      pauseClips();
      currentButton = button;
      const review = button.classList.contains('join-review');
      document.getElementById('join-viewer-title').textContent =
        button.dataset.title || button.closest('article').querySelector('h3').textContent;
      playerBox.classList.toggle('is-focus',button.hasAttribute('data-silent'));
      viewer.classList.toggle('is-review',review);
      viewer.classList.toggle('is-portrait',button.hasAttribute('data-portrait'));
      openSeparate.hidden = !review;
      if (review) openSeparate.href = button.dataset.original;
      showChapters(button.dataset.chapters);
      message.textContent = button.dataset.note || '';
      viewer.showModal();
      startPlayer(button);
    });
  }
  viewer.querySelector('[data-close]').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close();
  });
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    currentButton = null;
    pendingTime = 0;
    showStatus('');
    player.pause();
    showChapters();
    playerBox.classList.remove('has-cue');
    player.removeAttribute('src');
    player.removeAttribute('poster');
    player.load();
    openSeparate.removeAttribute('href');
  });

  if (!offer.hidden) start();
  else {
    const gate = new MutationObserver(() => {
      if (offer.hidden) return;
      gate.disconnect();
      start();
    });
    gate.observe(offer, {attributes: true, attributeFilter: ['hidden']});
  }
})();
