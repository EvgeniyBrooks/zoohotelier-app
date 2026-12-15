// The offer and its media are independent of the Telegram billing request.
(() => {
  'use strict';
  const offer = document.getElementById('noya-join');
  const clips = offer.querySelectorAll('video');
  const viewer = document.getElementById('join-viewer');
  const player = viewer.querySelector('video');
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
        player.currentTime = Number(time);
        markChapter();
        player.play().catch(() => {});
      });
      chapters.append(button);
    }
    markChapter();
  }

  for (const button of offer.querySelectorAll('[data-video]')) {
    button.addEventListener('click', () => {
      const silent = button.hasAttribute('data-silent');
      pauseClips();
      document.getElementById('join-viewer-title').textContent =
        button.dataset.title || button.closest('article').querySelector('h3').textContent;
      playerBox.classList.toggle('is-focus', silent);
      viewer.classList.toggle('is-review', button.classList.contains('join-review'));
      viewer.classList.toggle('is-portrait', button.hasAttribute('data-portrait'));
      showChapters(button.dataset.chapters);
      message.textContent = button.dataset.note || '';
      player.setAttribute('aria-label', document.getElementById('join-viewer-title').textContent);
      viewer.showModal();
      player.loop = silent;
      player.muted = silent;
      player.src = button.dataset.video;
      player.play().catch(error => {
        if (error.name !== 'AbortError' && viewer.open && error.name !== 'NotAllowedError') {
          message.textContent = 'Не удалось загрузить видео. Закрой его и попробуй ещё раз.';
        }
      });
    });
  }
  // The cue follows the actual video time, including after a seek or loop.
  player.addEventListener('timeupdate', () => {
    if (!chapters.hidden) markChapter();
    playerBox.classList.toggle('has-cue', player.currentTime >= 1.95 && player.currentTime < 3.5);
  });
  viewer.querySelector('[data-close]').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target === viewer) viewer.close();
  });
  viewer.addEventListener('close', () => {
    player.pause();
    showChapters();
    playerBox.classList.remove('has-cue');
    player.removeAttribute('src');
    player.load();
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
