/* Lazy Lagoon - shared seed JSON + optional online board + device-local overlay */
(function (global) {
  const STORAGE_KEY = 'leaderboard.local';
  const LEGACY_PENDING_KEY = 'leaderboard.pending';
  const LEGACY_KEY = 'leaderboard';
  const MAX_NAME = 16;
  const MAX_ENTRIES = 10;
  const GAMES = ['snake', 'minesweeper', 'tictactoe', 'sudoku', 'memory', 'twenty48', 'breakout'];
  const DIFFS = ['easy', 'medium', 'hard'];

  const SEED_PATH = 'data/leaderboard-seed.json';

  let boardCache = null;
  let seedCache = null;
  let seedFailed = false;
  // Online board (see js/leaderboard-config.js). status: 'off' | 'loading' | 'ok' | 'failed'
  let remoteCache = null;
  let remoteStatus = 'off';
  let remotePromise = null;
  let lastFocus = null;
  let roundSubmitted = false;
  let uiState = { game: 'snake', difficulty: 'easy' };

  function emptyBoard() {
    return {
      snake: [],
      minesweeper: { easy: [], medium: [], hard: [] },
      sudoku: { easy: [], medium: [], hard: [] },
      tictactoe: [],
      memory: { easy: [], medium: [], hard: [] },
      twenty48: [],
      breakout: [],
    };
  }

  function sanitizeName(raw) {
    let s = String(raw == null ? '' : raw);
    s = s.replace(/<[^>]*>/g, '');
    s = s.replace(/[<>&"'`]/g, '');
    s = s.trim().replace(/\s+/g, ' ');
    if (s.length > MAX_NAME) s = s.slice(0, MAX_NAME);
    return s || 'Anon';
  }

  function lowerBetter(game) {
    return game === 'minesweeper' || game === 'sudoku' || game === 'memory' || game === 'breakout';
  }

  function needsDifficulty(game) {
    return game === 'minesweeper' || game === 'sudoku' || game === 'memory';
  }

  function normalizeEntry(raw, game) {
    if (!raw || typeof raw !== 'object') return null;
    const score = Number(raw.score);
    if (!Number.isFinite(score)) return null;
    const entry = {
      name: sanitizeName(raw.name),
      score,
      at: typeof raw.at === 'string' && raw.at ? raw.at : new Date().toISOString(),
    };
    if (game === 'tictactoe' || raw.mode) {
      const mode = String(raw.mode || raw.difficulty || '').toLowerCase();
      if (mode === 'pvp' || mode === 'pvai') entry.mode = mode;
      else if (raw.note) entry.note = String(raw.note).slice(0, 32);
    }
    return entry;
  }

  function sortList(game, list) {
    const arr = (list || []).slice();
    if (game === 'tictactoe') {
      arr.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    } else if (lowerBetter(game)) {
      arr.sort((a, b) => a.score - b.score);
    } else {
      arr.sort((a, b) => b.score - a.score);
    }
    return arr.slice(0, MAX_ENTRIES);
  }

  function normalizeBoard(data) {
    const board = emptyBoard();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return board;

    if (Array.isArray(data.snake)) {
      board.snake = sortList(
        'snake',
        data.snake.map((e) => normalizeEntry(e, 'snake')).filter(Boolean)
      );
    }

    ['minesweeper', 'sudoku', 'memory'].forEach((game) => {
      const src = data[game];
      if (!src) return;
      // Migrate legacy flat memory[] into medium; never wipe other games
      if (game === 'memory' && Array.isArray(src)) {
        board.memory.medium = sortList(
          'memory',
          src.map((e) => normalizeEntry(e, 'memory')).filter(Boolean)
        );
        return;
      }
      if (typeof src !== 'object' || Array.isArray(src)) return;
      DIFFS.forEach((d) => {
        if (!Array.isArray(src[d])) return;
        board[game][d] = sortList(
          game,
          src[d].map((e) => normalizeEntry(e, game)).filter(Boolean)
        );
      });
    });

    if (Array.isArray(data.tictactoe)) {
      board.tictactoe = sortList(
        'tictactoe',
        data.tictactoe.map((e) => normalizeEntry(e, 'tictactoe')).filter(Boolean)
      );
    }

    ['twenty48', 'breakout'].forEach((game) => {
      if (!Array.isArray(data[game])) return;
      board[game] = sortList(
        game,
        data[game].map((e) => normalizeEntry(e, game)).filter(Boolean)
      );
    });

    return board;
  }

  function cloneBoard(board) {
    return JSON.parse(JSON.stringify(board || emptyBoard()));
  }

  function getList(board, game, difficulty) {
    if (!board) return [];
    if (needsDifficulty(game)) {
      const bag = board[game];
      if (!bag || typeof bag !== 'object') return [];
      const d = DIFFS.includes(difficulty) ? difficulty : 'easy';
      return Array.isArray(bag[d]) ? bag[d] : [];
    }
    return Array.isArray(board[game]) ? board[game] : [];
  }

  function setList(board, game, difficulty, list) {
    const sorted = sortList(game, list);
    if (needsDifficulty(game)) {
      if (!board[game] || typeof board[game] !== 'object') {
        board[game] = { easy: [], medium: [], hard: [] };
      }
      const d = DIFFS.includes(difficulty) ? difficulty : 'easy';
      board[game][d] = sorted;
    } else {
      board[game] = sorted;
    }
    return sorted;
  }

  function qualifies(board, game, difficulty, score) {
    const list = getList(board, game, difficulty);
    if (game === 'tictactoe') return true;
    if (list.length < MAX_ENTRIES) return true;
    const nth = list[MAX_ENTRIES - 1];
    if (!nth) return true;
    if (lowerBetter(game)) return score < nth.score;
    return score > nth.score;
  }

  function insertEntry(board, game, difficulty, entry) {
    const list = getList(board, game, difficulty).slice();
    list.push(entry);
    return setList(board, game, difficulty, list);
  }

  function entryKey(e) {
    return String(e.name) + '\0' + String(e.score) + '\0' + String(e.at);
  }

  function mergeList(game, seedList, localList) {
    const seen = new Set();
    const out = [];
    (seedList || []).concat(localList || []).forEach((e) => {
      if (!e) return;
      const k = entryKey(e);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(e);
    });
    return sortList(game, out);
  }

  function mergeBoards(seed, local) {
    const s = seed || emptyBoard();
    const l = local || emptyBoard();
    const out = emptyBoard();

    out.snake = mergeList('snake', s.snake, l.snake);
    out.tictactoe = mergeList('tictactoe', s.tictactoe, l.tictactoe);
    out.twenty48 = mergeList('twenty48', s.twenty48, l.twenty48);
    out.breakout = mergeList('breakout', s.breakout, l.breakout);

    DIFFS.forEach((d) => {
      out.minesweeper[d] = mergeList('minesweeper', s.minesweeper[d], l.minesweeper[d]);
      out.sudoku[d] = mergeList('sudoku', s.sudoku[d], l.sudoku[d]);
      out.memory[d] = mergeList('memory', s.memory[d], l.memory[d]);
    });

    return out;
  }

  async function loadSeed() {
    try {
      const res = await fetch(SEED_PATH + '?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      seedCache = normalizeBoard(data);
      seedFailed = false;
    } catch {
      seedCache = emptyBoard();
      seedFailed = true;
    }
    boardCache = null;
    startRemoteLoad();
    return seedCache;
  }

  /** Online API base URL from js/leaderboard-config.js, or '' when not configured. */
  function apiBase() {
    const cfg = global.LAZY_LAGOON_CONFIG || {};
    const raw = String(cfg.leaderboardApi || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s]+$/i.test(raw) ? raw : '';
  }

  function apiTimeout() {
    const cfg = global.LAZY_LAGOON_CONFIG || {};
    const ms = Number(cfg.leaderboardTimeoutMs);
    return Number.isFinite(ms) && ms > 0 ? ms : 4000;
  }

  async function fetchWithTimeout(url, opts) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), apiTimeout());
    try {
      return await fetch(url, { ...opts, signal: ctrl ? ctrl.signal : undefined });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fetch the online top 10 boards. Any failure leaves the offline behavior untouched. */
  async function loadRemote() {
    const base = apiBase();
    if (!base) {
      remoteCache = null;
      remoteStatus = 'off';
      return null;
    }
    remoteStatus = 'loading';
    try {
      const res = await fetchWithTimeout(base + '/scores', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !data.ok || !data.board) throw new Error('Bad response');
      remoteCache = normalizeBoard(data.board);
      remoteStatus = 'ok';
    } catch {
      remoteCache = null;
      remoteStatus = 'failed';
    }
    boardCache = null;
    return remoteCache;
  }

  /** Load the online board in the background and refresh the modal when it arrives. */
  function startRemoteLoad() {
    remotePromise = loadRemote().then(() => {
      if (typeof document === 'undefined') return;
      const ov = document.getElementById('lb-overlay');
      if (ov && ov.classList.contains('visible')) renderModal();
    });
    return remotePromise;
  }

  /** Send a qualifying score to the online board. Never throws. */
  async function submitRemote(game, difficulty, entry) {
    const base = apiBase();
    if (!base) return { status: 'off' };
    try {
      const body = { game, name: entry.name, score: entry.score };
      if (difficulty) body.difficulty = difficulty;
      if (entry.mode) body.mode = entry.mode;
      const res = await fetchWithTimeout(base + '/scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (res.ok && data && data.ok && data.entry) {
        return { status: 'ok', entry: data.entry, kept: !!data.kept };
      }
      return { status: res.status === 429 ? 'busy' : 'rejected' };
    } catch {
      return { status: 'unreachable' };
    }
  }

  /** Device-only overlay from localStorage (never the seed). */
  function loadLocalOverlay() {
    let raw = LazyStorage.get(STORAGE_KEY, null);
    if (!raw) {
      raw = LazyStorage.get(LEGACY_PENDING_KEY, null);
      if (raw) {
        LazyStorage.set(STORAGE_KEY, raw);
        try {
          LazyStorage.set(LEGACY_PENDING_KEY, null);
        } catch {
          /* ignore */
        }
      }
    }
    return normalizeBoard(raw);
  }

  function saveLocalOverlay(board) {
    const normalized = normalizeBoard(board);
    LazyStorage.set(STORAGE_KEY, normalized);
    boardCache = null;
    try {
      LazyStorage.set(LEGACY_KEY, null);
      LazyStorage.set(LEGACY_PENDING_KEY, null);
    } catch {
      /* ignore */
    }
    return cloneBoard(normalized);
  }

  function loadBoard() {
    if (boardCache) return cloneBoard(boardCache);
    const shared = remoteCache ? mergeBoards(seedCache || emptyBoard(), remoteCache) : seedCache || emptyBoard();
    const merged = mergeBoards(shared, loadLocalOverlay());
    boardCache = cloneBoard(merged);
    return cloneBoard(boardCache);
  }

  /** Persist device overlay only (never write the merged seed+local board). */
  function saveBoard(board) {
    return saveLocalOverlay(board);
  }

  function formatScore(game, entry) {
    if (!entry) return '-';
    if (game === 'minesweeper' || game === 'sudoku' || game === 'breakout') {
      return LazyStorage.formatTime(entry.score);
    }
    if (game === 'memory') {
      return String(entry.score) + ' moves';
    }
    if (game === 'tictactoe') {
      const mode = entry.mode ? ' · ' + entry.mode.toUpperCase() : '';
      return 'Win' + mode;
    }
    return String(entry.score) + ' pts';
  }

  function formatDate(iso) {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return '';
    }
  }

  function resetRound() {
    roundSubmitted = false;
  }

  function wasSubmittedThisRound() {
    return roundSubmitted;
  }

  /**
   * @param {{ name, game, score, difficulty?, mode?, metric?, unit? }} payload
   */
  async function submit(payload) {
    if (roundSubmitted) {
      return { ok: false, already: true, message: 'Already submitted this round.' };
    }

    const game = String(payload.game || '');
    if (!GAMES.includes(game)) {
      return { ok: false, message: 'Unknown game.' };
    }

    const difficulty = needsDifficulty(game)
      ? String(payload.difficulty || 'easy').toLowerCase()
      : undefined;
    if (needsDifficulty(game) && !DIFFS.includes(difficulty)) {
      return { ok: false, message: 'Invalid difficulty.' };
    }

    const score = Number(payload.score);
    if (!Number.isFinite(score)) {
      return { ok: false, message: 'Invalid score.' };
    }

    const local = loadLocalOverlay();
    const merged = loadBoard();
    if (!qualifies(merged, game, difficulty, score)) {
      return {
        ok: false,
        worthy: false,
        message: 'Not a top-10 score. Keep playing!',
      };
    }

    const entry = normalizeEntry(
      {
        name: payload.name,
        score: game === 'tictactoe' ? 1 : score,
        at: new Date().toISOString(),
        mode: payload.mode || payload.difficulty,
      },
      game
    );
    if (!entry) return { ok: false, message: 'Invalid score.' };

    // Online board first (when configured) so the device copy can reuse the server's
    // timestamp. Same name + score + time means the merged list shows it only once.
    const remote = await submitRemote(game, difficulty, entry);
    if (remote.status === 'ok') {
      const serverEntry = normalizeEntry(remote.entry, game);
      if (serverEntry) {
        entry.name = serverEntry.name;
        entry.score = serverEntry.score;
        entry.at = serverEntry.at;
      }
    }

    insertEntry(local, game, difficulty, entry);
    saveLocalOverlay(local);
    roundSubmitted = true;

    let message = 'Saved on this device.';
    if (remote.status === 'ok') {
      message = remote.kept ? 'Saved to the online leaderboard.' : 'Saved on this device. Not in the online top 10.';
      startRemoteLoad();
    } else if (remote.status === 'busy') {
      message = 'Saved on this device. The online board is busy, too many submits for now.';
    } else if (remote.status === 'rejected') {
      message = 'Saved on this device. The online board did not accept this score.';
    } else if (remote.status === 'unreachable') {
      message = 'Saved on this device (online board unreachable).';
    }

    return {
      ok: true,
      entry,
      local: true,
      online: remote.status === 'ok',
      message,
    };
  }

  function fillScoreForm(root, opts) {
    if (!root) return;
    const form = root.querySelector('[data-score-form]');
    if (!form) return;
    const show = opts && opts.show !== false;
    form.hidden = !show;
    if (!show) return;

    resetRound();
    const input = form.querySelector('.score-name');
    const msg = form.querySelector('.score-submit-msg');
    const btn = form.querySelector('[data-submit-score]');
    if (input) input.value = '';
    if (msg) {
      msg.hidden = true;
      msg.textContent = '';
    }
    if (btn) btn.disabled = false;

    form._scoreOpts = opts;
  }

  function bindScoreForms(doc) {
    (doc || document).querySelectorAll('[data-score-form]').forEach((form) => {
      if (form.dataset.bound) return;
      form.dataset.bound = '1';
      const btn = form.querySelector('[data-submit-score]');
      btn?.addEventListener('click', async () => {
        const opts = form._scoreOpts;
        if (!opts || typeof opts.getPayload !== 'function') return;
        const msg = form.querySelector('.score-submit-msg');
        if (roundSubmitted) {
          if (msg) {
            msg.hidden = false;
            msg.textContent = 'Already submitted this round.';
          }
          return;
        }
        const name = form.querySelector('.score-name')?.value;
        const base = opts.getPayload();
        if (!base) return;
        btn.disabled = true;
        const result = await submit({ ...base, name });
        if (msg) {
          msg.hidden = false;
          msg.textContent = result.message || (result.ok ? 'Saved.' : 'Could not save.');
        }
        if (result.ok) {
          // Keep button disabled after success
        } else if (!result.already) {
          btn.disabled = false;
        }
        if (result.ok) {
          const ov = document.getElementById('lb-overlay');
          if (ov && ov.classList.contains('visible')) renderModal();
        }
      });
    });
  }

  function gameTitle(id) {
    return (
      {
        snake: 'Snake',
        minesweeper: 'Minesweeper',
        tictactoe: 'Tic-Tac-Toe',
        sudoku: 'Sudoku',
        memory: 'Memory',
        twenty48: '2048',
        breakout: 'Breakout',
      }[id] || id
    );
  }

  function renderTable(game, list) {
    const wrap = document.createElement('div');
    wrap.className = 'lb-table-wrap';
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'No scores yet. Be the first!';
      wrap.appendChild(empty);
      return wrap;
    }

    const table = document.createElement('table');
    table.className = 'lb-table';
    table.innerHTML =
      '<thead><tr>' +
      '<th scope="col">#</th>' +
      '<th scope="col">Name</th>' +
      '<th scope="col">' +
      (game === 'memory' ? 'Moves' : lowerBetter(game) ? 'Time' : game === 'tictactoe' ? 'Result' : 'Score') +
      '</th>' +
      '<th scope="col">Date</th>' +
      '</tr></thead>';
    const tbody = document.createElement('tbody');
    list.forEach((e, i) => {
      const tr = document.createElement('tr');
      const rank = document.createElement('td');
      rank.className = 'lb-rank';
      rank.textContent = String(i + 1);
      const name = document.createElement('td');
      name.className = 'lb-name';
      name.textContent = e.name;
      const score = document.createElement('td');
      score.className = 'lb-score';
      score.textContent = formatScore(game, e);
      const date = document.createElement('td');
      date.className = 'lb-date';
      date.textContent = formatDate(e.at);
      tr.appendChild(rank);
      tr.appendChild(name);
      tr.appendChild(score);
      tr.appendChild(date);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function syncTabButtons(root) {
    root.querySelectorAll('[data-lb-game]').forEach((btn) => {
      const on = btn.getAttribute('data-lb-game') === uiState.game;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    const sub = root.querySelector('.lb-subtabs');
    if (sub) {
      const show = needsDifficulty(uiState.game);
      sub.hidden = !show;
      sub.querySelectorAll('[data-lb-diff]').forEach((btn) => {
        const on = btn.getAttribute('data-lb-diff') === uiState.difficulty;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      });
    }
    const panel = root.querySelector('[data-lb-panel]');
    if (panel) {
      const ids = ['lb-tab-' + uiState.game];
      if (needsDifficulty(uiState.game)) ids.push('lb-diff-' + uiState.difficulty);
      panel.setAttribute('aria-labelledby', ids.join(' '));
    }
  }

  function selectGameTab(game) {
    uiState.game = game;
    if (needsDifficulty(uiState.game) && !DIFFS.includes(uiState.difficulty)) {
      uiState.difficulty = 'easy';
    }
    renderModal();
  }

  function selectDiffTab(diff) {
    uiState.difficulty = diff;
    renderModal();
  }

  function onTabListKey(e, tabs, activate) {
    if (!tabs.length) return;
    const i = tabs.indexOf(e.target);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    const btn = tabs[next];
    activate(btn);
    btn.focus();
  }

  function bindTabLists(root) {
    const gameList = root.querySelector('.lb-tabs');
    if (gameList) {
      gameList.addEventListener('keydown', (e) => {
        const tabs = Array.from(gameList.querySelectorAll('[data-lb-game]'));
        onTabListKey(e, tabs, (btn) => selectGameTab(btn.getAttribute('data-lb-game')));
      });
    }
    const diffList = root.querySelector('.lb-subtabs');
    if (diffList) {
      diffList.addEventListener('keydown', (e) => {
        const tabs = Array.from(diffList.querySelectorAll('[data-lb-diff]'));
        onTabListKey(e, tabs, (btn) => selectDiffTab(btn.getAttribute('data-lb-diff')));
      });
    }
  }

  async function renderModal() {
    const body = document.getElementById('lb-modal-body');
    if (!body) return;

    if (!body.dataset.built) {
      body.dataset.built = '1';
      body.innerHTML =
        '<div class="lb-tabs diff-group" role="tablist" aria-label="Game">' +
        GAMES.map(
          (g) =>
            '<button type="button" class="btn btn-sm" role="tab" id="lb-tab-' +
            g +
            '" data-lb-game="' +
            g +
            '">' +
            gameTitle(g) +
            '</button>'
        ).join('') +
        '</div>' +
        '<div class="lb-subtabs diff-group" role="tablist" aria-label="Difficulty" hidden>' +
        DIFFS.map(
          (d) =>
            '<button type="button" class="btn btn-sm" role="tab" id="lb-diff-' +
            d +
            '" data-lb-diff="' +
            d +
            '">' +
            d.charAt(0).toUpperCase() +
            d.slice(1) +
            '</button>'
        ).join('') +
        '</div>' +
        '<div class="lb-panel" data-lb-panel role="tabpanel"></div>' +
        '<p class="hint lb-note" data-lb-note aria-live="polite" aria-atomic="true"></p>';

      body.querySelectorAll('[data-lb-game]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectGameTab(btn.getAttribute('data-lb-game'));
        });
      });
      body.querySelectorAll('[data-lb-diff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectDiffTab(btn.getAttribute('data-lb-diff'));
        });
      });
      bindTabLists(body);
    }

    const panel = body.querySelector('[data-lb-panel]');
    const note = body.querySelector('[data-lb-note]');
    syncTabButtons(body);

    const board = loadBoard();
    const list = getList(board, uiState.game, uiState.difficulty);
    panel.innerHTML = '';
    panel.appendChild(renderTable(uiState.game, list));

    note.textContent = boardNote();
  }

  function boardNote() {
    if (remoteStatus === 'ok') return 'Top 10 (online).';
    const offline = seedFailed
      ? 'Shared scores could not load. Serve the site over http (not file://) to see them. Showing this device only.'
      : 'Top 10 (shared seed + this device).';
    if (remoteStatus === 'loading') return offline + ' Checking the online board...';
    if (remoteStatus === 'failed') return 'Online board unreachable. ' + offline;
    return offline;
  }

  function showModal() {
    const ov = document.getElementById('lb-overlay');
    if (!ov) return;
    lastFocus = document.activeElement;
    ov.classList.add('visible');
    ov.setAttribute('aria-hidden', 'false');
    renderModal();
    const closeBtn = document.getElementById('lb-close');
    if (closeBtn) closeBtn.focus();
  }

  function hideModal() {
    const ov = document.getElementById('lb-overlay');
    if (!ov) return;
    ov.classList.remove('visible');
    ov.setAttribute('aria-hidden', 'true');
    if (lastFocus && typeof lastFocus.focus === 'function' && document.contains(lastFocus)) {
      lastFocus.focus();
    }
    lastFocus = null;
  }

  function onModalKey(e) {
    const ov = document.getElementById('lb-overlay');
    if (!ov || !ov.classList.contains('visible')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideModal();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(ov.querySelectorAll('button:not([disabled])')).filter(
      (b) => !b.closest('[hidden]') && b.tabIndex !== -1
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!ov.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function bindUi() {
    document.getElementById('btn-leaderboard')?.addEventListener('click', showModal);
    document.getElementById('lb-close')?.addEventListener('click', hideModal);
    document.getElementById('lb-refresh')?.addEventListener('click', async () => {
      boardCache = null;
      await loadSeed();
      renderModal();
      if (remotePromise) await remotePromise;
    });
    document.getElementById('lb-overlay')?.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'lb-overlay') hideModal();
    });
    document.addEventListener('keydown', onModalKey, true);
    bindScoreForms(document);
  }
  global.LazyLeaderboard = {
    sanitizeName,
    submit,
    qualifies,
    resetRound,
    wasSubmittedThisRound,
    fillScoreForm,
    bindScoreForms,
    bindUi,
    showModal,
    hideModal,
    renderModal,
    loadSeed,
    loadRemote,
    loadBoard,
    loadLocalOverlay,
    mergeBoards,
    emptyBoard,
    normalizeBoard,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MAX_ENTRIES, lowerBetter, sortList, qualifies, emptyBoard, getList, setList };
  }
})(typeof window !== 'undefined' ? window : globalThis);
