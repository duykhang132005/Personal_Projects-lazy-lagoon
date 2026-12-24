/* Lazy Lagoon - Memory Match */
(function (global) {
  const DIFFS = {
    easy: { cols: 4, rows: 3, pairs: 6, label: 'Easy' },
    medium: { cols: 4, rows: 4, pairs: 8, label: 'Medium' },
    hard: { cols: 6, rows: 4, pairs: 12, label: 'Hard' },
  };
  const LEGACY_BEST_KEY = 'memory.bestMoves';
  const EMOJI_POOL = [
    '🌲', '🌳', '🌴', '🌵', '🌿', '🍀', '🍁', '🍂',
    '🍃', '🌺', '🌻', '🌸', '🌼', '🌷', '🍄', '🌾',
    '🌱', '🪴', '🪨', '⛰️', '🦋', '🐝', '🐞', '🦉',
    '🦊', '🦌', '🐿️', '🦔', '🌍', '🌙', '☀️', '🌈',
  ];
  const FLIP_DELAY = 650;

  let difficulty = 'medium';
  let pairCount = DIFFS.medium.pairs;
  let cards = [];
  let flipped = [];
  let matched = 0;
  let moves = 0;
  let locked = false;
  let flipBackTimer = 0; // mismatch flip-back; cleared on reset/unmount so it never touches a new deck
  let startedAt = 0;
  let hiddenAt = 0;
  let timerId = null;
  let elapsed = 0;
  let won = false;
  let bound = false;
  let best = null;
  let cardEls = [];
  let cardBoardRoot = null;

  function bestKey(diff) {
    return 'memory.' + diff + '.bestMoves';
  }

  function migrateLegacyBest() {
    const legacy = LazyStorage.get(LEGACY_BEST_KEY, null);
    if (legacy == null) return;
    const mediumKey = bestKey('medium');
    if (LazyStorage.get(mediumKey, null) == null) {
      LazyStorage.set(mediumKey, Number(legacy));
    }
    try {
      LazyStorage.set(LEGACY_BEST_KEY, null);
    } catch {
      /* ignore */
    }
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function pickSymbols(count) {
    return shuffle(EMOJI_POOL).slice(0, count);
  }

  function updateHud() {
    const m = document.getElementById('memory-moves');
    const t = document.getElementById('memory-time');
    const b = document.getElementById('memory-best');
    if (m && m.textContent !== String(moves)) m.textContent = String(moves); // aria-live pill, write on change only
    if (t) t.textContent = LazyStorage.formatTime(elapsed);
    if (b) b.textContent = best == null ? '-' : String(best);
    document.querySelectorAll('[data-memory-diff]').forEach((btn) => {
      const on = btn.getAttribute('data-memory-diff') === difficulty;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function elapsedSeconds(startedAt, now, hiddenAt) {
    if (!startedAt) return 0;
    const end = hiddenAt || now;
    return Math.max(0, Math.floor((end - startedAt) / 1000));
  }

  function shiftStartedAt(startedAt, hiddenAt, now) {
    if (!startedAt || !hiddenAt) return startedAt;
    return startedAt + (now - hiddenAt);
  }

  function stopTimer() {
    clearInterval(timerId);
    timerId = null;
  }

  function syncElapsed() {
    elapsed = elapsedSeconds(startedAt, Date.now(), hiddenAt);
    return elapsed;
  }

  function startTimer() {
    if (timerId || won) return;
    if (!startedAt) startedAt = Date.now();
    timerId = setInterval(() => {
      if (!hiddenAt && !won) {
        syncElapsed();
        updateHud();
      }
    }, 250);
  }

  // Freeze the timer while the tab is hidden; shift startedAt when returning.
  function onVisibility() {
    const view = document.getElementById('view-memory');
    const active = !!view && view.classList.contains('active');
    if (document.hidden) {
      if (!active || won || !startedAt || hiddenAt) return;
      hiddenAt = Date.now();
      syncElapsed();
      stopTimer();
      return;
    }
    if (!hiddenAt) return;
    if (startedAt && !won) {
      startedAt = shiftStartedAt(startedAt, hiddenAt, Date.now());
      hiddenAt = 0;
      syncElapsed();
      updateHud();
      startTimer();
    } else {
      hiddenAt = 0;
    }
  }

  function hideOverlay() {
    const ov = document.getElementById('memory-overlay');
    if (!ov) return;
    ov.classList.remove('visible');
    ov.setAttribute('aria-hidden', 'true');
  }

  function showOverlay(title, msg, canSubmit) {
    const ov = document.getElementById('memory-overlay');
    if (!ov) return;
    ov.querySelector('h3').textContent = title;
    ov.querySelector('p').textContent = msg;
    if (global.LazyLeaderboard) {
      LazyLeaderboard.fillScoreForm(ov, {
        show: !!canSubmit,
        getPayload: () => ({
          game: 'memory',
          score: moves,
          unit: 'moves',
          metric: 'moves',
          difficulty: difficulty,
        }),
      });
    }
    ov.classList.add('visible');
    ov.setAttribute('aria-hidden', 'false');
  }

  function ensureBoard(board) {
    if (
      cardBoardRoot === board &&
      cardEls.length === cards.length &&
      board.childElementCount === cards.length
    ) {
      return;
    }
    board.innerHTML = '';
    cardEls = [];
    cardBoardRoot = board;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < cards.length; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'memory-card';
      const front = document.createElement('span');
      front.className = 'memory-face memory-front';
      front.setAttribute('aria-hidden', 'true');
      front.textContent = '?';
      const back = document.createElement('span');
      back.className = 'memory-face memory-back';
      back.setAttribute('aria-hidden', 'true');
      btn.appendChild(front);
      btn.appendChild(back);
      btn.addEventListener('click', () => flip(i));
      cardEls.push({ btn, back });
      frag.appendChild(btn);
    }
    board.appendChild(frag);
  }

  function render() {
    const board = document.getElementById('memory-board');
    if (!board) return;
    board.className = 'memory-board ' + difficulty;
    ensureBoard(board);
    cards.forEach((card, i) => {
      const { btn, back } = cardEls[i];
      if (back.textContent !== card.symbol) back.textContent = card.symbol;
      const isUp = !!(card.flipped || card.matched);
      btn.classList.toggle('flipped', isUp);
      btn.classList.toggle('matched', !!card.matched);
      const disabled = !!(won || card.matched || locked);
      if (btn.disabled !== disabled) btn.disabled = disabled;
      const label = isUp ? 'Card ' + card.symbol : 'Face-down card';
      if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
    });
  }

  function resolvePair(cardA, cardB, matchedSoFar, pairCount) {
    const match = !!(cardA && cardB && cardA.symbol === cardB.symbol);
    const matchedCount = match ? matchedSoFar + 1 : matchedSoFar;
    return { match, matchedCount, complete: match && matchedCount >= pairCount };
  }

  function flip(i) {
    if (won || locked) return;
    const card = cards[i];
    if (!card || card.flipped || card.matched) return;
    startTimer();
    card.flipped = true;
    flipped.push(i);
    render();

    if (flipped.length < 2) return;

    moves += 1;
    updateHud();
    const a = cards[flipped[0]];
    const b = cards[flipped[1]];
    const result = resolvePair(a, b, matched, pairCount);
    if (result.match) {
      a.matched = true;
      b.matched = true;
      flipped = [];
      matched = result.matchedCount;
      render();
      if (result.complete) win();
    } else {
      locked = true;
      const pending = flipped.slice();
      clearTimeout(flipBackTimer);
      flipBackTimer = setTimeout(() => {
        flipBackTimer = 0;
        pending.forEach((idx) => {
          if (cards[idx] && !cards[idx].matched) cards[idx].flipped = false;
        });
        flipped = [];
        locked = false;
        render();
      }, FLIP_DELAY);
    }
  }

  function win() {
    won = true;
    stopTimer();
    syncElapsed();
    best = LazyStorage.updateBestLow(bestKey(difficulty), moves);
    updateHud();
    refreshLobbyStats();
    const msg =
      'Moves: ' +
      moves +
      ' · Time: ' +
      LazyStorage.formatTime(elapsed) +
      (best === moves ? ' · New best!' : '');
    showOverlay('All matched!', msg, true);
  }

  function clearFlipBack() {
    clearTimeout(flipBackTimer);
    flipBackTimer = 0;
  }

  function reset() {
    stopTimer();
    clearFlipBack();
    const cfg = DIFFS[difficulty] || DIFFS.medium;
    pairCount = cfg.pairs;
    const pool = pickSymbols(pairCount);
    const deck = shuffle(pool.concat(pool));
    cards = deck.map((symbol) => ({ symbol, flipped: false, matched: false }));
    cardEls = [];
    flipped = [];
    matched = 0;
    moves = 0;
    locked = false;
    startedAt = 0;
    hiddenAt = 0;
    elapsed = 0;
    won = false;
    best = LazyStorage.get(bestKey(difficulty), null);
    if (best != null) best = Number(best);
    if (global.LazyLeaderboard) LazyLeaderboard.resetRound();
    hideOverlay();
    updateHud();
    render();
  }

  const DIFF_KEY = 'lazy-lagoon.memory.difficulty';

  function loadDifficulty() {
    try {
      const v = localStorage.getItem(DIFF_KEY);
      return v && Object.prototype.hasOwnProperty.call(DIFFS, v) ? v : 'medium';
    } catch {
      return 'medium';
    }
  }

  function saveDifficulty(v) {
    try {
      localStorage.setItem(DIFF_KEY, v);
    } catch {
      /* storage unavailable (private mode or quota); keep the in-memory value */
    }
  }

  function setDifficulty(diff) {
    if (!DIFFS[diff]) return;
    difficulty = diff;
    saveDifficulty(diff);
    hideOverlay();
    reset();
  }

  function bind() {
    if (bound) return;
    bound = true;
    document.addEventListener('visibilitychange', onVisibility);
    document.querySelectorAll('[data-memory-diff]').forEach((btn) => {
      btn.addEventListener('click', () => setDifficulty(btn.getAttribute('data-memory-diff')));
    });
    document.getElementById('memory-restart')?.addEventListener('click', reset);
    document.getElementById('memory-again')?.addEventListener('click', reset);
    document.getElementById('memory-exit')?.addEventListener('click', () => {
      hideOverlay();
      if (global.LazyLagoon) LazyLagoon.navigate('/');
    });
  }

  function refreshLobbyStats() {
    const el = document.querySelector('[data-stat="memory"]');
    if (!el) return;
    migrateLegacyBest();
    const parts = ['easy', 'medium', 'hard'].map((d) => {
      const v = LazyStorage.get(bestKey(d), null);
      return DIFFS[d].label[0] + ':' + (v == null ? '-' : String(v));
    });
    el.textContent = parts.join(' | ');
  }

  function mount() {
    bind();
    migrateLegacyBest();
    difficulty = loadDifficulty();
    reset();
    refreshLobbyStats();
  }

  function unmount() {
    stopTimer();
    hiddenAt = 0;
    if (flipBackTimer) {
      clearFlipBack();
      flipped.forEach((idx) => {
        if (cards[idx] && !cards[idx].matched) cards[idx].flipped = false;
      });
      flipped = [];
      locked = false;
    }
    hideOverlay();
  }

  global.MemoryGame = { mount, unmount, refreshLobbyStats, DIFFS, bestKey };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { resolvePair, elapsedSeconds, shiftStartedAt };
  }
})(typeof window !== 'undefined' ? window : globalThis);
