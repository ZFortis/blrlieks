(function () {
  const wall = document.getElementById('wall');
  const lb = document.getElementById('lightbox');
  const segButtons = document.querySelectorAll('.seg button');
  const HEADER_ZONE = 48; // 鼠标/触摸顶部热区，触发显示 header

  function setPressed(btn, on) {
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on);
  }

  function isInView(el) {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight;
  }

  const maxScrollY = () => document.documentElement.scrollHeight - innerHeight;

  // ---------- view switching ----------
  // masonry 为 CSS columns 逐列填充（样式表控制），grid 为 CSS grid
  function setView(view) {
    wall.classList.remove('masonry', 'grid');
    wall.classList.add(view);
    segButtons.forEach(b => setPressed(b, b.dataset.view === view));
  }

  const saved = localStorage.getItem('wallview');
  if (saved === 'masonry' || saved === 'grid') setView(saved);

  segButtons.forEach(b => {
    b.addEventListener('click', () => {
      setView(b.dataset.view);
      localStorage.setItem('wallview', b.dataset.view);
    });
  });

  // ---------- wall video autoplay ----------
  const videoToggle = document.getElementById('video-toggle');
  let videoEnabled = localStorage.getItem('wallvideo') !== 'off';
  const wallVideos = [...wall.querySelectorAll('video')];
  setPressed(videoToggle, videoEnabled);

  function setVideoEnabled(on) {
    videoEnabled = on;
    setPressed(videoToggle, on);
    localStorage.setItem('wallvideo', on ? 'on' : 'off');
    wallVideos.forEach(v => {
      if (!on) { v.pause(); return; }
      if (v.paused && isInView(v)) v.play().catch(() => {});
    });
  }

  const wallIO = new IntersectionObserver(entries => {
    entries.forEach(e => {
      const v = e.target;
      if (e.isIntersecting) {
        // preload="none" 下接近视口才拉元数据（省 602 个初始请求），动效关闭时也能显示首帧
        if (v.preload !== 'metadata') { v.preload = 'metadata'; v.load(); }
        if (videoEnabled && v.paused) v.play().catch(() => {});
      } else {
        v.pause();
      }
    });
  }, { threshold: 0.05 });

  wallVideos.forEach(v => {
    wallIO.observe(v);
    // IO 回调时数据常未就绪，加载完成后再补一次播放
    v.addEventListener('loadeddata', () => {
      if (!videoEnabled || v.paused) return;
      if (isInView(v)) v.play().catch(() => {});
    });
  });

  videoToggle.addEventListener('click', () => setVideoEnabled(!videoEnabled));

  // ---------- lightbox ----------
  function closeLb() {
    lb.classList.remove('open');
    lb.setAttribute('aria-hidden', 'true');
    const v = lb.querySelector('video');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    lb.innerHTML = '';
    document.body.style.overflow = '';
    resumeAuto();
  }

  wall.addEventListener('click', e => {
    const item = e.target.closest('.item');
    if (!item || item.classList.contains('broken')) return;
    pauseAuto();
    const src = item.dataset.src;
    const isVideo = item.dataset.isVideo !== undefined;
    lb.innerHTML = isVideo
      ? `<video src="${src}" autoplay controls playsinline loop></video>`
      : `<img src="${src}" alt="preview">`;
    lb.classList.add('open');
    lb.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  });

  // click on empty area (not the media itself) closes
  lb.addEventListener('click', e => {
    if (e.target === lb) closeLb();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && lb.classList.contains('open')) closeLb();
  });

  // ---------- header auto-hide ----------
  // 滚动不触发隐藏；鼠标/触摸不在顶部范围超过 3s 才隐藏。
  // 显示：下拉滚动 / 鼠标移到顶部 / 触摸顶部。
  const header = document.querySelector('header');
  let lastY = window.scrollY;
  let lastInRange = Date.now();
  let inHeader = false;

  function setHeaderHidden(h) {
    header.classList.toggle('hidden', h);
  }

  function showHeader() {
    lastInRange = Date.now();
    setHeaderHidden(false);
  }

  header.addEventListener('mouseenter', () => { inHeader = true; showHeader(); });
  header.addEventListener('mouseleave', () => { inHeader = false; lastInRange = Date.now(); });

  document.addEventListener('mousemove', e => {
    if (e.clientY <= HEADER_ZONE) showHeader();
  });

  document.addEventListener('touchstart', e => {
    const t = e.touches[0];
    if (t && t.clientY <= HEADER_ZONE) showHeader();
  }, { passive: true });

  // 轮询而非 scroll 事件：主线程繁忙时 scroll 事件会被合并/延迟，导致下拉检测丢失
  setInterval(() => {
    const y = window.scrollY;
    if (y < lastY - 8) showHeader(); // 下拉显示
    lastY = y;
    if (!inHeader && Date.now() - lastInRange > 3000) setHeaderHidden(true);
  }, 500);

  // ---------- auto scroll ----------
  const autoBtn = document.getElementById('autoscroll-btn');
  const speedBtn = document.getElementById('autoscroll-speed-btn');
  const SPEEDS = { slow: 90, medium: 240, fast: 480 }; // px/s
  const SPEED_ORDER = ['slow', 'medium', 'fast'];
  const SPEED_LABEL = { slow: '慢', medium: '中', fast: '快' };
  let autoOn = false;
  let autoSpeed = 'medium';
  let autoRaf = null;

  function updateAutoBtns() {
    setPressed(autoBtn, autoOn);
    speedBtn.textContent = SPEED_LABEL[autoSpeed];
    speedBtn.classList.toggle('active', autoOn);
    speedBtn.disabled = !autoOn;
  }

  function stopAuto() {
    autoOn = false;
    pauseAuto();
    updateAutoBtns();
    setHeaderHidden(false);
  }

  function pauseAuto() {
    if (autoRaf) { cancelAnimationFrame(autoRaf); autoRaf = null; }
  }

  function resumeAuto() {
    if (autoOn && !autoRaf) startAuto();
  }

  function startAuto() {
    if (autoRaf) cancelAnimationFrame(autoRaf);
    const maxY = maxScrollY();
    // 时间基准速度：帧率变化不影响实际速度（鼠标移动等会让 rAF 帧率上升）
    let last = performance.now();
    const tick = now => {
      if (!autoOn) return;
      const dt = Math.min(now - last, 100); // 切后台回来时防跳变
      last = now;
      const y = window.scrollY + SPEEDS[autoSpeed] * dt / 1000;
      if (y >= maxY) {
        window.scrollTo(0, maxY);
        stopAuto();
        return;
      }
      window.scrollTo(0, y);
      autoRaf = requestAnimationFrame(tick);
    };
    autoRaf = requestAnimationFrame(tick);
  }

  autoBtn.addEventListener('click', () => {
    autoOn = !autoOn;
    if (autoOn) {
      startAuto();
    } else {
      pauseAuto();
      setHeaderHidden(false);
    }
    updateAutoBtns();
  });

  speedBtn.addEventListener('click', () => {
    autoSpeed = SPEED_ORDER[(SPEED_ORDER.indexOf(autoSpeed) + 1) % SPEED_ORDER.length];
    updateAutoBtns();
    // 滚动中直接生效：tick 每帧读 autoSpeed
  });

  // ---------- random jump ----------
  const randomBtn = document.getElementById('random-btn');

  randomBtn.addEventListener('click', () => {
    stopAuto();
    const items = [...wall.querySelectorAll('.item')];
    if (!items.length) return;
    const el = items[Math.floor(Math.random() * items.length)];
    // 与 el 垂直重叠的图片视为同一行，对齐该行最靠上的顶部
    const y0 = el.offsetTop;
    let y = y0;
    for (const i of items) {
      const iy = i.offsetTop;
      if (iy < y0 + el.offsetHeight && iy + i.offsetHeight > y0 && iy < y) y = iy;
    }
    window.scrollTo(0, Math.max(0, Math.min(y - 60, maxScrollY())));
  });

  // any manual scroll input takes over
  document.addEventListener('wheel', e => {
    if (autoOn && e.deltaY) stopAuto();
  }, { passive: true });
  let touchY0 = null;
  document.addEventListener('touchstart', e => {
    touchY0 = e.touches[0] ? e.touches[0].clientY : null;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (autoOn && touchY0 !== null && e.touches[0].clientY !== touchY0) stopAuto();
  }, { passive: true });
})();
