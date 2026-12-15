/**
 * program-move.js
 * "Move to another day": a program session that can't be trained on its
 * day moves to a later day of the same week (Home "Up today" card).
 *
 *  - The sheet lists the rest of the week: a free day takes the session,
 *    a day with a session offers Swap (the two trade days) or Push the
 *    week back (every later session moves back a day).
 *  - "Your week after" shows the result before confirming, with a
 *    heads-up when the session lands next to one training the same
 *    muscles, or when a pushed session no longer fits before Sunday.
 *  - The move is saved as program-schedule.js overrides, so Home, the Log
 *    plan and the calendar feed follow it. The overrides as they were are
 *    kept in programMoveUndo_<user> for the day, for Undo on the card.
 *
 * The rules live in program-schedule.js (planMove / moveSession /
 * restoreMove); this file is the sheet.
 */
(function () {
  'use strict';

  const UNDO_KEY = 'programMoveUndo_';
  const FULL = { Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday' };

  function _ps() { return window.programSchedule || null; }
  function _user() { return window.currentUser || localStorage.getItem('fitnessAppUser'); }
  function _esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function _icon(name) { return (typeof ICONS !== 'undefined' && ICONS[name]) || ''; }
  function _short(name) {
    return String(name || '').replace(/\s*\([^)]*\)/g, '').replace(/\b(body|day)\b/gi, '').replace(/\s{2,}/g, ' ').trim().slice(0, 10);
  }

  // ── Undo record ────────────────────────────────────────────────────────────

  /** Today's move, if one was made today from `fromKey` (or any, if omitted). */
  function readUndo(user, fromKey) {
    const ps = _ps();
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem(UNDO_KEY + (user || _user())) || 'null'); } catch { rec = null; }
    if (!rec || !ps || rec.madeOn !== ps.localDateKey()) return null;
    if (fromKey && rec.from !== fromKey) return null;
    return rec;
  }

  function undoMove(user) {
    const u = user || _user();
    const rec = readUndo(u);
    const ps = _ps();
    if (!rec || !ps || !ps.restoreMove(rec.undo, { user: u })) return false;
    try { localStorage.removeItem(UNDO_KEY + u); } catch { /* ignore */ }
    return rec;
  }

  // ── Sheet ──────────────────────────────────────────────────────────────────

  let _state = null;

  /** The back-to-back heads-up for a planned week, or ''. */
  function _warning(plan) {
    const ps = _ps();
    if (plan.spill.length) {
      const names = plan.spill.map(d => _esc(d.name)).join(' and ');
      return `${names} no longer fit${plan.spill.length === 1 ? 's' : ''} before Sunday, so ${plan.spill.length === 1 ? "it's" : "they're"} skipped this week.`;
    }
    const i = plan.week.findIndex(r => r.key === plan.to.key);
    const moved = plan.week[i] && plan.week[i].after;
    const muscleOf = typeof window.getMuscleGroup === 'function' ? window.getMuscleGroup : null;
    for (const j of [i - 1, i + 1]) {
      const other = plan.week[j] && plan.week[j].after;
      if (!other || !moved) continue;
      const shared = ps.sharedMuscles(moved, other, muscleOf);
      if (shared.length) {
        const when = j < i ? `the day after ${_esc(other.name)}` : `the day before ${_esc(other.name)}`;
        return `${_esc(moved.name)} lands ${when}: both train ${_esc(shared.slice(0, 2).join(' and '))}.`;
      }
    }
    return '';
  }

  function _render() {
    const { overlay, schedule, from, target, mode } = _state;
    const ps = _ps();
    const name = from.day.name;
    const targets = ps.moveTargets(schedule, from.date);
    const plan = target ? ps.planMove(schedule, from.date, target.date, mode) : null;

    const rows = targets.map(d => {
      const on = target && target.key === d.key;
      const what = d.isTraining ? _esc(d.day.name) : 'Rest day';
      const hint = d.isTraining ? 'Has a session: swap or push it back' : 'Free';
      return `<button type="button" class="pmv-day${on ? ' is-on' : ''}" data-pmv-day="${d.key}" role="radio" aria-checked="${on ? 'true' : 'false'}">
          <span class="pmv-day-abbr">${d.abbr}</span>
          <span class="pmv-day-text"><b>${what}</b><small>${hint}</small></span>
          <span class="pmv-radio" aria-hidden="true"></span>
        </button>`;
    }).join('');

    const showMode = target && target.isTraining;
    const modes = showMode ? `
      <div class="pmv-mode" role="radiogroup" aria-label="How to fit it in">
        <button type="button" class="pmv-mode-btn${mode !== 'push' ? ' is-on' : ''}" data-pmv-mode="swap" role="radio" aria-checked="${mode !== 'push'}">
          <b>Swap</b><small>${_esc(target.day.name)} comes to ${from.abbr}</small>
        </button>
        <button type="button" class="pmv-mode-btn${mode === 'push' ? ' is-on' : ''}" data-pmv-mode="push" role="radio" aria-checked="${mode === 'push'}">
          <b>Push the week back</b><small>Later sessions shift a day</small>
        </button>
      </div>` : '';

    let preview = '';
    if (plan) {
      const cells = plan.week.map(r => `
        <span class="pmv-cell${r.changed ? ' is-changed' : ''}${r.after ? '' : ' is-rest'}">
          <span class="pmv-cell-abbr">${r.abbr}</span>
          <span class="pmv-cell-name">${r.after ? _esc(_short(r.after.name)) : 'Rest'}</span>
        </span>`).join('');
      const warn = _warning(plan);
      preview = `
        <div class="pmv-preview">
          <p class="pmv-label">Your week after</p>
          <div class="pmv-strip">${cells}</div>
          ${warn ? `<p class="pmv-warn">${_icon('alertTriangle')}<span>${warn}</span></p>` : ''}
        </div>`;
    }

    let label = 'Pick a day';
    if (plan) {
      if (!target.isTraining) label = `Move ${_esc(name)} to ${FULL[target.abbr]}`;
      else if (plan.mode === 'swap') label = `Swap ${_esc(name)} and ${_esc(target.day.name)}`;
      else label = `Move to ${target.abbr}, push the rest back`;
    }

    overlay.querySelector('.tl-sheet-body').innerHTML = `
      <div class="pmv-days" role="radiogroup" aria-label="Day">${rows || '<p class="pmv-empty">No days left this week to move it to.</p>'}</div>
      ${modes}
      ${preview}`;
    const go = overlay.querySelector('[data-pmv-confirm]');
    go.innerHTML = label;
    go.setAttribute('aria-disabled', plan ? 'false' : 'true');
  }

  function _close() {
    if (!_state) return;
    const { overlay } = _state;
    document.removeEventListener('keydown', _onKey);
    overlay.classList.remove('visible');
    setTimeout(() => overlay.remove(), 320);
    const done = _state.onClose;
    _state = null;
    if (done) done();
  }

  function _onKey(e) { if (e.key === 'Escape') _close(); }

  function _confirm() {
    const { schedule, from, target, mode, onMoved } = _state;
    const ps = _ps();
    const user = _user();
    if (!target) return;
    const result = ps.moveSession(from.date, target.date, { user, schedule, mode });
    if (!result) return;
    const plan = result.plan;
    const label = !target.isTraining ? `${from.day.name} moved to ${FULL[target.abbr]}`
      : plan.mode === 'swap' ? `${from.day.name} swapped with ${target.day.name}`
        : `${from.day.name} moved to ${FULL[target.abbr]}, week pushed back`;
    try {
      localStorage.setItem(UNDO_KEY + user, JSON.stringify({
        madeOn: ps.localDateKey(), from: from.key, to: target.key, name: from.day.name, label, undo: result.undo,
      }));
    } catch { /* ignore */ }
    _state.onClose = null;
    _close();
    if (onMoved) onMoved({ plan, label });
  }

  /**
   * Open the sheet for the session on `dateKey` (today on Home).
   * opts.onMoved({ plan, label }) runs after a move is saved.
   */
  function open(dateKey, opts) {
    const options = opts || {};
    const ps = _ps();
    const schedule = ps && ps.getActiveSchedule(_user());
    if (!schedule) return false;
    const from = schedule.dayFor(ps.parseLocalDate(dateKey));
    if (!from.isTraining || !from.day) return false;
    if (_state) _close();

    const overlay = document.createElement('div');
    overlay.className = 'tl-sheet-overlay pmv-overlay';
    overlay.innerHTML = `
      <div class="tl-sheet pmv-sheet" role="dialog" aria-modal="true" aria-labelledby="pmvTitle" tabindex="-1">
        <header class="tl-sheet-head">
          <div>
            <h2 class="tl-sheet-title" id="pmvTitle">Move ${_esc(from.day.name)} to…</h2>
            <p class="tl-sheet-sub">Can't train it ${from.key === ps.localDateKey() ? 'today' : `on ${FULL[from.abbr]}`}? Pick another day this week.</p>
          </div>
          <button type="button" class="tl-sheet-close" aria-label="Close" data-pmv-close>${_icon('x') || '✕'}</button>
        </header>
        <div class="tl-sheet-body"></div>
        <footer class="tl-sheet-actions">
          <button type="button" class="tl-sheet-btn tl-sheet-btn--primary" data-pmv-confirm aria-disabled="true">Pick a day</button>
        </footer>
      </div>`;

    _state = { overlay, schedule, from, target: null, mode: 'swap', onMoved: options.onMoved, onClose: null };

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { _close(); return; }
      const t = e.target.closest('button');
      if (!t || !_state) return;
      if (t.hasAttribute('data-pmv-close')) { _close(); return; }
      if (t.dataset.pmvDay) {
        _state.target = schedule.dayFor(ps.parseLocalDate(t.dataset.pmvDay));
        _state.mode = 'swap';
        _render();
        return;
      }
      if (t.dataset.pmvMode) { _state.mode = t.dataset.pmvMode; _render(); return; }
      if (t.hasAttribute('data-pmv-confirm') && t.getAttribute('aria-disabled') !== 'true') _confirm();
    });

    _render();
    document.body.appendChild(overlay);
    document.addEventListener('keydown', _onKey);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      overlay.classList.add('visible');
      overlay.querySelector('.tl-sheet').focus({ preventScroll: true });
    }));
    return true;
  }

  window.ProgramMove = { open, close: _close, readUndo, undoMove, FULL };
})();
