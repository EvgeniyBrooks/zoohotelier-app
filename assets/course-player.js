'use strict';
(() => {
  let library;
  function loadHls() {
    if (!library) library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/assets/hls-1.7.5.light.min.js?v=1';
      script.onload = () => resolve(window.Hls);
      script.onerror = () => { library = null; reject(new Error('HLS unavailable')); };
      document.head.append(script);
    });
    return library;
  }

  window.mountCoursePlayer = (host, getToken) => {
    const box = document.getElementById('course-video-player');
    const status = document.getElementById('course-watch-status');
    const button = document.getElementById('course-switch');
    let generation = 0, timer, engine, video, embedded = false, position = 0;
    function clear() {
      generation++;
      clearTimeout(timer);
      if (video) {
        position = video.currentTime || position;
        video.pause();
        engine?.destroy();
        video.removeAttribute('src');
        video.load();
        engine = video = null;
      }
      box.replaceChildren();
    }
    const observer = new MutationObserver(() => {
      if (!box.isConnected) { observer.disconnect(); clear(); }
    });
    observer.observe(box.parentElement.parentElement, {childList:true});

    async function open(useFrame) {
      clear();
      embedded = useFrame;
      const id = generation;
      const active = () => id === generation && box.isConnected;
      button.disabled = false;
      button.textContent = 'Сменить плеер';
      status.textContent = useFrame ? 'Подключаем запасной плеер…' : 'Загружаем видео…';
      function failed() {
        if (!active()) return;
        window.noyaPlayerSignal?.('player_error');
        if (!useFrame) return open(true);
        status.textContent = 'Видео загружается долго. Попробуй сменить плеер.';
      }
      let token;
      try {
        ({token} = await getToken());
        if (!token) throw new Error();
      } catch {
        if (!active()) return;
        status.textContent = 'Не удалось получить доступ к видео. Открой клуб заново или повтори попытку.';
        button.textContent = 'Повторить попытку';
        return;
      }
      if (!active()) return;
      const base = 'https://' + host + '/' + encodeURIComponent(token);
      timer = setTimeout(failed, 7000);
      if (useFrame) {
        const frame = document.createElement('iframe');
        frame.title = 'Видео урока';
        frame.allowFullscreen = true;
        frame.allow = 'autoplay; encrypted-media; picture-in-picture';
        frame.onload = () => {
          if (!active()) return;
          clearTimeout(timer);
          status.textContent = 'Запасной плеер';
        };
        frame.src = base + '/iframe?preload=metadata&startTime=' + Math.floor(position);
        box.append(frame);
        return;
      }
      const media = video = document.createElement('video');
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.setAttribute('controlslist','nodownload noremoteplayback');
      media.oncontextmenu = e => e.preventDefault();
      media.onerror = failed;
      media.onloadedmetadata = () => {
        if (!active()) return;
        clearTimeout(timer);
        status.textContent = '';
        if (position && position < media.duration) media.currentTime = position;
      };
      media.onplaying = () => {
        if (!active()) return;
        clearTimeout(timer);
        window.noyaPlayerSignal?.('player_playing');
      };
      box.append(media);
      const url = base + '/manifest/video.m3u8';
      if (media.canPlayType('application/vnd.apple.mpegurl')) {
        media.src = url;
        return;
      }
      try {
        const Hls = await loadHls();
        if (!active()) return;
        if (!Hls.isSupported()) return failed();
        engine = new Hls({maxBufferLength: 20});
        engine.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) failed(); });
        engine.loadSource(url);
        engine.attachMedia(media);
      } catch { failed(); }
    }
    button.onclick = () => open(button.textContent === 'Повторить попытку' ? embedded : !embedded);
    open(false);
  };
})();
