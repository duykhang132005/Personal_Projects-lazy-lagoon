/* Lazy Lagoon - Breakout */
(function (global) {
  const BEST_KEY = 'breakout.bestTime';
  const LEGACY_BEST_KEY = 'breakout.best';
  const W = 480;
  const H = 360;
  const PADDLE_W = 80;
  const PADDLE_H = 12;
  const BALL_R = 6;
  const ROWS = 4;
  const COLS = 10;
  const BRICK_PAD = 4;
  const BRICK_TOP = 48;
  const LIVES0 = 3;

  let canvas, ctx;
  let paddleX, ballX, ballY, vx, vy;
  let bricks = [];
  let score = 0;
  let lives = LIVES0;
  let best = null;
  let running = false;
  let paused = false;
  let over = false;
  let won = false;
  let raf = 0;
  let bound = false;
  let keys = { left: false, right: false };
  let reducedMotion = false;
  let startedAt = 0;
  let pauseStartedAt = 0;
  let elapsed = 0;
  let timerId = null;
  let hiddenAt = 0;

  const COLORS = ['#39ff14', '#7ec8ff', '#ff9f1c', '#ff5ec8'];

  function initDom() {
    canvas = document.getElementById('breakout-canvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    try {
      reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch { /* */ }
    resize();
  }

  function resize() {
    if (!canvas) return;
    const css = Math.min(W, canvas.parentElement ? canvas.parentElement.clientWidth : W);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = css + 'px';
    canvas.style.height = (css * H / W) + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function buildBricks() {
    bricks = [];
    const totalPad = BRICK_PAD * (COLS + 1);
    const bw = (W - totalPad) / COLS;
    const bh = 16;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        bricks.push({
          x: BRICK_PAD + c * (bw + BRICK_PAD),
          y: BRICK_TOP + r * (bh + BRICK_PAD),
          w: bw,
          h: bh,
          alive: true,
          color: COLORS[r % COLORS.length],
        });
      }
    }
  }

  function resetBall() {
    ballX = W / 2;
    ballY = H - 60;
    const angle = (-Math.PI / 3) + Math.random() * (Math.PI / 3);
    const speed = 3.6;
    vx = Math.cos(angle) * speed;
    vy = -Math.abs(Math.sin(angle) * speed);
  }

  function stopTimer() {
    clearInterval(timerId);
    timerId = null;
  }

  function syncElapsed() {
    if (!startedAt) {
      elapsed = 0;
      return elapsed;
    }
    let end = Date.now();
    if (paused && pauseStartedAt) end = pauseStartedAt;
    elapsed = Math.max(0, Math.floor((end - startedAt) / 1000));
    return elapsed;
  }

  function startTimer() {
    if (timerId || over) return;
    if (!startedAt) startedAt = Date.now();
    stopTimer();
    timerId = setInterval(() => {
      if (!paused && !over) {
        syncElapsed();
        updateHud();
      }
    }, 250);
  }

  function updateHud() {
    const s = document.getElementById('breakout-score');
    const l = document.getElementById('breakout-lives');
    const t = document.getElementById('breakout-time');
    const b = document.getElementById('breakout-best');
    // Only write on change: score and lives pills are aria-live regions and this runs every 250ms.
    if (s && s.textContent !== String(score)) s.textContent = String(score);
    if (l && l.textContent !== String(lives)) l.textContent = String(lives);
    if (t) t.textContent = LazyStorage.formatTime(elapsed);
    if (b) b.textContent = best == null ? '-' : LazyStorage.formatTime(best);
    const pauseBtn = document.getElementById('breakout-pause');
    if (pauseBtn) pauseBtn.textContent = paused ? 'Resume' : 'Pause';
  }

  function hideOverlay() {
    const ov = document.getElementById('breakout-overlay');
    if (!ov) return;
    ov.classList.remove('visible');
    ov.setAttribute('aria-hidden', 'true');
  }

  function showOverlay(title, msg, canSubmit, isPause) {
    const ov = document.getElementById('breakout-overlay');
    if (!ov) return;
    ov.querySelector('h3').textContent = title;
    ov.querySelector('p').textContent = msg;
    const resume = document.getElementById('breakout-resume');
    if (resume) resume.style.display = isPause ? '' : 'none';
    const again = document.getElementById('breakout-again');
    if (again) again.style.display = isPause ? 'none' : '';
    const exitBtn = document.getElementById('breakout-exit');
    if (exitBtn) exitBtn.style.display = isPause ? 'none' : '';
    if (global.LazyLeaderboard) {
      LazyLeaderboard.fillScoreForm(ov, {
        show: !!canSubmit && !isPause,
        getPayload: () => ({
          game: 'breakout',
          score: elapsed,
          unit: 's',
          metric: 'time',
        }),
      });
    }
    ov.classList.add('visible');
    ov.setAttribute('aria-hidden', 'false');
  }

  function remaining() {
    return bricks.filter((b) => b.alive).length;
  }

  function endWin() {
    over = true;
    won = true;
    running = false;
    stopTimer();
    syncElapsed();
    best = LazyStorage.updateBestLow(BEST_KEY, elapsed);
    updateHud();
    refreshLobbyStats();
    const msg =
      'Time: ' +
      LazyStorage.formatTime(elapsed) +
      ' · Bricks: ' +
      score +
      (best === elapsed ? ' · New best!' : '');
    showOverlay('Cleared!', msg, true, false);
  }

  function endLose() {
    over = true;
    won = false;
    running = false;
    stopTimer();
    syncElapsed();
    updateHud();
    showOverlay('Game Over', 'Score: ' + score + ' · Time: ' + LazyStorage.formatTime(elapsed), false, false);
  }

  function draw() {
    if (!ctx) return;
    ctx.fillStyle = '#020c10';
    ctx.fillRect(0, 0, W, H);

    bricks.forEach((b) => {
      if (!b.alive) return;
      ctx.fillStyle = b.color;
      if (!reducedMotion) {
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 8;
      }
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.shadowBlur = 0;
    });

    ctx.fillStyle = '#b8ff9a';
    if (!reducedMotion) {
      ctx.shadowColor = '#39ff14';
      ctx.shadowBlur = 10;
    }
    ctx.fillRect(paddleX, H - 28, PADDLE_W, PADDLE_H);
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.fillStyle = '#7ec8ff';
    if (!reducedMotion) {
      ctx.shadowColor = '#7ec8ff';
      ctx.shadowBlur = 12;
    }
    ctx.arc(ballX, ballY, BALL_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    if (!running && !over && !paused) {
      ctx.fillStyle = 'rgba(184,255,154,0.85)';
      ctx.font = '16px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('Click / Space / Arrow to launch', W / 2, H / 2);
    }
  }

  function step() {
    if (!running || paused || over) {
      draw();
      return;
    }

    const speed = 6;
    if (keys.left) paddleX -= speed;
    if (keys.right) paddleX += speed;
    paddleX = Math.max(0, Math.min(W - PADDLE_W, paddleX));

    ballX += vx;
    ballY += vy;

    if (ballX < BALL_R) { ballX = BALL_R; vx = Math.abs(vx); }
    if (ballX > W - BALL_R) { ballX = W - BALL_R; vx = -Math.abs(vx); }
    if (ballY < BALL_R) { ballY = BALL_R; vy = Math.abs(vy); }

    const py = H - 28;
    if (
      ballY + BALL_R >= py &&
      ballY + BALL_R <= py + PADDLE_H + 4 &&
      ballX >= paddleX &&
      ballX <= paddleX + PADDLE_W &&
      vy > 0
    ) {
      ballY = py - BALL_R;
      const hit = (ballX - (paddleX + PADDLE_W / 2)) / (PADDLE_W / 2);
      const angle = hit * (Math.PI / 3);
      const spd = Math.min(7.5, Math.hypot(vx, vy) * 1.02 + 0.05);
      vx = Math.sin(angle) * spd;
      vy = -Math.abs(Math.cos(angle) * spd);
    }

    for (let i = 0; i < bricks.length; i++) {
      const b = bricks[i];
      if (!b.alive) continue;
      if (
        ballX + BALL_R > b.x &&
        ballX - BALL_R < b.x + b.w &&
        ballY + BALL_R > b.y &&
        ballY - BALL_R < b.y + b.h
      ) {
        b.alive = false;
        score += 10;
        updateHud();
        const overlapL = ballX + BALL_R - b.x;
        const overlapR = b.x + b.w - (ballX - BALL_R);
        const overlapT = ballY + BALL_R - b.y;
        const overlapB = b.y + b.h - (ballY - BALL_R);
        const minX = Math.min(overlapL, overlapR);
        const minY = Math.min(overlapT, overlapB);
        if (minX < minY) vx = -vx;
        else vy = -vy;
        if (remaining() === 0) {
          endWin();
          draw();
          return;
        }
        break;
      }
    }

    if (ballY - BALL_R > H) {
      lives -= 1;
      updateHud();
      if (lives <= 0) {
        endLose();
        draw();
        return;
      }
      running = false;
      resetBall();
      paddleX = (W - PADDLE_W) / 2;
    }

    draw();
  }

  function loop() {
    step();
    raf = requestAnimationFrame(loop);
  }

  function launch() {
    if (over) return;
    if (!running) {
      running = true;
      paused = false;
      pauseStartedAt = 0;
      hideOverlay();
      startTimer();
    }
  }

  function togglePause() {
    if (over || (!running && !paused)) return;
    paused = !paused;
    if (paused) {
      pauseStartedAt = Date.now();
      syncElapsed();
      showOverlay('Paused', 'Resume when ready.', false, true);
    } else {
      if (pauseStartedAt && startedAt) {
        startedAt += Date.now() - pauseStartedAt;
      }
      pauseStartedAt = 0;
      hideOverlay();
      running = true;
      startTimer();
    }
    updateHud();
  }

  // Auto-pause when the tab is hidden. No auto-resume: the player resumes manually.
  // togglePause() freezes the clock via pauseStartedAt, so hidden time never counts.
  // Between lives (ball waiting to relaunch) the clock still runs but there is nothing
  // to pause, so hidden time is subtracted from startedAt when the tab comes back.
  function onVisibility() {
    const view = document.getElementById('view-breakout');
    const active = !!view && view.classList.contains('active');
    if (document.hidden) {
      if (!active || over || paused) return;
      if (running) togglePause();
      else if (startedAt && timerId) hiddenAt = Date.now();
      return;
    }
    if (!hiddenAt) return;
    if (startedAt && !over && !paused && !running) {
      startedAt += Date.now() - hiddenAt;
      syncElapsed();
      updateHud();
    }
    hiddenAt = 0;
  }

  function loadBest() {
    const v = LazyStorage.get(BEST_KEY, null);
    if (v != null && Number.isFinite(Number(v))) return Number(v);
    try {
      LazyStorage.set(LEGACY_BEST_KEY, null);
    } catch { /* */ }
    return null;
  }

  function reset() {
    cancelAnimationFrame(raf);
    stopTimer();
    score = 0;
    lives = LIVES0;
    over = false;
    won = false;
    running = false;
    paused = false;
    startedAt = 0;
    pauseStartedAt = 0;
    hiddenAt = 0;
    elapsed = 0;
    paddleX = (W - PADDLE_W) / 2;
    best = loadBest();
    buildBricks();
    resetBall();
    if (global.LazyLeaderboard) LazyLeaderboard.resetRound();
    hideOverlay();
    updateHud();
    draw();
    raf = requestAnimationFrame(loop);
  }

  function pointerToPaddle(clientX) {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    paddleX = Math.max(0, Math.min(W - PADDLE_W, x - PADDLE_W / 2));
    if (!running && !over) launch();
  }

  function isOverlayOpen(ov) {
    if (!ov) return false;
    return ov.classList.contains('visible') && ov.getAttribute('aria-hidden') === 'false';
  }

  function isBlockingOverlayOpen(doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.getElementById !== 'function') return false;
    return (
      isOverlayOpen(d.getElementById('lb-overlay')) ||
      isOverlayOpen(d.getElementById('loader-overlay'))
    );
  }

  function onKey(e) {
    const view = document.getElementById('view-breakout');
    if (!view || !view.classList.contains('active')) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
    if (isBlockingOverlayOpen()) {
      if (e.type === 'keyup') {
        const kk = e.key.toLowerCase();
        if (kk === 'arrowleft' || kk === 'a') keys.left = false;
        else if (kk === 'arrowright' || kk === 'd') keys.right = false;
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'a', 'd', ' ', 'arrowup', 'w'].includes(k) || e.code === 'Space') {
      e.preventDefault();
    }
    if (k === 'arrowleft' || k === 'a') {
      keys.left = e.type === 'keydown';
      if (e.type === 'keydown') launch();
    } else if (k === 'arrowright' || k === 'd') {
      keys.right = e.type === 'keydown';
      if (e.type === 'keydown') launch();
    } else if (k === ' ' || e.code === 'Space' || k === 'arrowup' || k === 'w') {
      if (e.type === 'keydown') {
        if (over) {
          if (isOverlayOpen(document.getElementById('breakout-overlay'))) return;
          reset();
        }
        else if (paused) togglePause();
        else if (!running) launch();
        else togglePause();
      }
    }
  }

  function bind() {
    if (bound) return;
    bound = true;
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKey);
    document.addEventListener('visibilitychange', onVisibility);
    document.getElementById('breakout-restart')?.addEventListener('click', reset);
    document.getElementById('breakout-pause')?.addEventListener('click', () => {
      if (!running && !paused && !over) return;
      togglePause();
    });
    document.getElementById('breakout-resume')?.addEventListener('click', () => {
      if (paused) togglePause();
    });
    document.getElementById('breakout-again')?.addEventListener('click', reset);
    document.getElementById('breakout-exit')?.addEventListener('click', () => {
      hideOverlay();
      if (global.LazyLagoon) LazyLagoon.navigate('/');
    });

    if (canvas) {
      canvas.addEventListener('mousemove', (e) => pointerToPaddle(e.clientX));
      canvas.addEventListener('mousedown', (e) => {
        pointerToPaddle(e.clientX);
        launch();
      });
      canvas.addEventListener('touchmove', (e) => {
        if (e.touches[0]) {
          e.preventDefault();
          pointerToPaddle(e.touches[0].clientX);
        }
      }, { passive: false });
      canvas.addEventListener('touchstart', (e) => {
        if (e.touches[0]) {
          e.preventDefault();
          pointerToPaddle(e.touches[0].clientX);
          launch();
        }
      }, { passive: false });
    }
    // Only redraw while this game is on screen; coalesce bursts of resize events into one frame.
    window.addEventListener('resize', () => {
      if (!mounted || resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (!mounted) return;
        resize();
        draw();
      });
    });
  }

  function refreshLobbyStats() {
    const el = document.querySelector('[data-stat="breakout"]');
    if (!el) return;
    const v = LazyStorage.get(BEST_KEY, null);
    el.textContent = v == null ? 'Best: -' : 'Best: ' + LazyStorage.formatTime(Number(v));
  }

  let mounted = false;
  let resizeRaf = 0;

  function mount() {
    mounted = true;
    initDom();
    bind();
    reset();
    refreshLobbyStats();
  }

  function unmount() {
    mounted = false;
    if (resizeRaf) {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
    }
    cancelAnimationFrame(raf);
    stopTimer();
    running = false;
    keys.left = false;
    keys.right = false;
    hideOverlay();
  }

  global.BreakoutGame = { mount, unmount, refreshLobbyStats, BEST_KEY };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isOverlayOpen, isBlockingOverlayOpen };
  }
})(typeof window !== 'undefined' ? window : globalThis);