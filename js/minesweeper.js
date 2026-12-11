/* Lazy Lagoon - Minesweeper */
(function (global) {
  const DIFFS = {
    easy: { rows: 9, cols: 9, mines: 10, label: 'Easy' },
    medium: { rows: 16, cols: 16, mines: 40, label: 'Medium' },
    hard: { rows: 16, cols: 30, mines: 99, label: 'Hard' },
  };

  let difficulty = 'easy';
  let grid = [];
  let rows, cols, mineCount;
  let revealed, flagged, started, won, lost;
  let timerId = null;
  let elapsed = 0;
  let startedAt = 0;
  let hiddenAt = 0;
  let longPressTimer = null;
  let bound = false;
  let cellButtons = [];
  let boardRows = 0;
  let boardCols = 0;
  let boardRoot = null;

  function bestKey(diff) {
    return 'minesweeper.' + diff + '.bestTime';
  }

  function initGrid() {
    const d = DIFFS[difficulty];
    rows = d.rows;
    cols = d.cols;
    mineCount = d.mines;
    grid = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        row.push({ mine: false, adj: 0, revealed: false, flagged: false });
      }
      grid.push(row);
    }
    revealed = 0;
    flagged = 0;
    started = false;
    won = false;
    lost = false;
    elapsed = 0;
    startedAt = 0;
    hiddenAt = 0;
    stopTimer();
    if (global.LazyLeaderboard) LazyLeaderboard.resetRound();
    render();
    updateHud();
  }

  function countAdjacent(grid, rows, cols, r, c) {
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && grid[rr][cc].mine) n++;
      }
    }
    return n;
  }

  function floodReveal(grid, rows, cols, r, c) {
    const newly = [];
    const stack = [[r, c]];
    while (stack.length) {
      const [cr, cc] = stack.pop();
      const cur = grid[cr][cc];
      if (cur.revealed || cur.flagged) continue;
      cur.revealed = true;
      newly.push([cr, cc]);
      if (cur.adj === 0) {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const rr = cr + dr, ccc = cc + dc;
            if (rr >= 0 && rr < rows && ccc >= 0 && ccc < cols) {
              const n = grid[rr][ccc];
              if (!n.revealed && !n.flagged && !n.mine) stack.push([rr, ccc]);
            }
          }
        }
      }
    }
    return newly;
  }

  function placeMines(safeR, safeC) {
    let placed = 0;
    while (placed < mineCount) {
      const r = (Math.random() * rows) | 0;
      const c = (Math.random() * cols) | 0;
      if (grid[r][c].mine) continue;
      if (Math.abs(r - safeR) <= 1 && Math.abs(c - safeC) <= 1) continue;
      grid[r][c].mine = true;
      placed++;
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c].mine) continue;
        grid[r][c].adj = countAdjacent(grid, rows, cols, r, c);
      }
    }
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
    if (timerId || won || lost) return;
    if (!startedAt) startedAt = Date.now();
    timerId = setInterval(() => {
      if (!hiddenAt && !won && !lost) {
        syncElapsed();
        updateHud();
      }
    }, 250);
  }

  // Auto-pause the clock when the tab is hidden. There is no pause UI, so
  // hidden time is subtracted from startedAt when the tab comes back and
  // the clock runs again. The clock only counts while the page is visible.
  function onVisibility() {
    const view = document.getElementById('view-minesweeper');
    const active = !!view && view.classList.contains('active');
    if (document.hidden) {
      if (!active || won || lost || !started || !startedAt || hiddenAt) return;
      hiddenAt = Date.now();
      syncElapsed();
      stopTimer();
      return;
    }
    if (!hiddenAt) return;
    if (startedAt && !won && !lost) {
      startedAt = shiftStartedAt(startedAt, hiddenAt, Date.now());
      hiddenAt = 0;
      syncElapsed();
      updateHud();
      startTimer();
    } else {
      hiddenAt = 0;
    }
  }

  function updateHud() {
    const minesLeft = document.getElementById('ms-mines');
    const timeEl = document.getElementById('ms-time');
    const bestEl = document.getElementById('ms-best');
    // aria-live pill: write on change only (updateHud also runs every timer tick).
    if (minesLeft && minesLeft.textContent !== String(mineCount - flagged)) minesLeft.textContent = String(mineCount - flagged);
    if (timeEl) timeEl.textContent = LazyStorage.formatTime(elapsed);
    const best = LazyStorage.get(bestKey(difficulty), null);
    if (bestEl) {
      bestEl.textContent = best == null ? '-' : LazyStorage.formatTime(best);
    }
    document.querySelectorAll('[data-ms-diff]').forEach((btn) => {
      const on = btn.getAttribute('data-ms-diff') === difficulty;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function reveal(r, c) {
    if (won || lost) return;
    const cell = grid[r][c];
    if (cell.revealed || cell.flagged) return;

    if (!started) {
      started = true;
      placeMines(r, c);
      startTimer();
    }

    if (cell.mine) {
      cell.revealed = true;
      lost = true;
      stopTimer();
      syncElapsed();
      for (let i = 0; i < rows; i++) {
        for (let j = 0; j < cols; j++) {
          if (grid[i][j].mine) grid[i][j].revealed = true;
        }
      }
      render();
      showOverlay('Boom!', 'You hit a mine. Try again?', false);
      return;
    }

    revealed += floodReveal(grid, rows, cols, r, c).length;

    checkWin();
    render();
  }

  function toggleFlag(r, c) {
    if (won || lost) return;
    const cell = grid[r][c];
    if (cell.revealed) return;
    cell.flagged = !cell.flagged;
    flagged += cell.flagged ? 1 : -1;
    updateHud();
    render();
  }

  function checkWin() {
    const totalSafe = rows * cols - mineCount;
    if (revealed >= totalSafe) {
      won = true;
      stopTimer();
      syncElapsed();
      LazyStorage.updateBestLow(bestKey(difficulty), elapsed);
      updateHud();
      refreshLobbyStats();
      showOverlay('Cleared!', 'Time: ' + LazyStorage.formatTime(elapsed), true);
    }
  }

  function ensureBoard(board) {
    if (
      boardRoot === board &&
      boardRows === rows &&
      boardCols === cols &&
      cellButtons.length === rows * cols &&
      board.childElementCount === rows * cols
    ) {
      return;
    }
    board.innerHTML = '';
    cellButtons = [];
    boardRows = rows;
    boardCols = cols;
    boardRoot = board;
    const frag = document.createDocumentFragment();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ms-cell';
        btn.dataset.r = r;
        btn.dataset.c = c;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          reveal(r, c);
        });
        btn.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          toggleFlag(r, c);
        });
        btn.addEventListener('touchstart', () => {
          longPressTimer = setTimeout(() => {
            longPressTimer = 'fired';
            toggleFlag(r, c);
          }, 450);
        }, { passive: true });
        btn.addEventListener('touchend', (e) => {
          if (longPressTimer === 'fired') {
            e.preventDefault();
          }
          clearTimeout(longPressTimer);
          longPressTimer = null;
        });
        btn.addEventListener('touchmove', () => {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }, { passive: true });
        cellButtons.push(btn);
        frag.appendChild(btn);
      }
    }
    board.appendChild(frag);
  }

  function render() {
    const board = document.getElementById('ms-board');
    if (!board) return;
    board.className = 'ms-board ' + difficulty;
    board.style.gridTemplateColumns = `repeat(${cols}, auto)`;
    board.setAttribute('role', 'group');
    board.setAttribute('aria-label', 'Minesweeper board');
    ensureBoard(board);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = grid[r][c];
        const btn = cellButtons[r * cols + c];
        const where = 'Row ' + (r + 1) + ', column ' + (c + 1) + ', ';
        let cls = 'ms-cell';
        let text = '';
        let label = where + 'hidden';
        let disabled = false;

        if (cell.revealed) {
          cls += ' revealed';
          disabled = true;
          if (cell.mine) {
            label = where + 'mine';
            cls += ' mine';
            text = '✱';
          } else if (cell.adj > 0) {
            label = where + cell.adj + (cell.adj === 1 ? ' adjacent mine' : ' adjacent mines');
            cls += ' n' + cell.adj;
            text = String(cell.adj);
          } else {
            label = where + 'empty';
          }
        } else if (cell.flagged) {
          cls += ' flagged';
          text = '⚑';
          label = where + 'flagged';
        }

        if (btn.className !== cls) btn.className = cls;
        if (btn.disabled !== disabled) btn.disabled = disabled;
        if (btn.textContent !== text) btn.textContent = text;
        if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
      }
    }
  }

  function showOverlay(title, msg, canSubmit) {
    const ov = document.getElementById('ms-overlay');
    if (!ov) return;
    ov.querySelector('h3').textContent = title;
    ov.querySelector('p').textContent = msg;
    if (global.LazyLeaderboard) {
      LazyLeaderboard.fillScoreForm(ov, {
        show: !!canSubmit,
        getPayload: () => ({
          game: 'minesweeper',
          score: elapsed,
          unit: 's',
          metric: 'time',
          difficulty: difficulty,
        }),
      });
    }
    ov.classList.add('visible');
    ov.setAttribute('aria-hidden', 'false');
  }

  function hideOverlay() {
    const ov = document.getElementById('ms-overlay');
    if (!ov) return;
    ov.classList.remove('visible');
    ov.setAttribute('aria-hidden', 'true');
  }

  const DIFF_KEY = 'lazy-lagoon.minesweeper.difficulty';

  function loadDifficulty() {
    try {
      const v = localStorage.getItem(DIFF_KEY);
      return v && Object.prototype.hasOwnProperty.call(DIFFS, v) ? v : 'easy';
    } catch {
      return 'easy';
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
    initGrid();
  }

  function refreshLobbyStats() {
    const el = document.querySelector('[data-stat="minesweeper"]');
    if (!el) return;
    const parts = ['easy', 'medium', 'hard'].map((d) => {
      const t = LazyStorage.get(bestKey(d), null);
      return DIFFS[d].label[0] + ':' + (t == null ? '-' : LazyStorage.formatTime(t));
    });
    el.textContent = parts.join(' | ');
  }

  function bind() {
    if (bound) return;
    bound = true;
    document.addEventListener('visibilitychange', onVisibility);
    document.querySelectorAll('[data-ms-diff]').forEach((btn) => {
      btn.addEventListener('click', () => setDifficulty(btn.getAttribute('data-ms-diff')));
    });
    document.getElementById('ms-new')?.addEventListener('click', () => {
      hideOverlay();
      initGrid();
    });
    document.getElementById('ms-again')?.addEventListener('click', () => {
      hideOverlay();
      initGrid();
    });
    document.getElementById('ms-exit')?.addEventListener('click', () => {
      hideOverlay();
      if (global.LazyLagoon) LazyLagoon.navigate('/');
    });
  }

  function mount() {
    bind();
    difficulty = loadDifficulty();
    hideOverlay();
    initGrid();
    refreshLobbyStats();
  }

  function unmount() {
    stopTimer();
    hideOverlay();
  }

  global.MinesweeperGame = { mount, unmount, refreshLobbyStats, DIFFS, bestKey };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { countAdjacent, floodReveal, elapsedSeconds, shiftStartedAt };
  }
})(typeof window !== 'undefined' ? window : globalThis);
