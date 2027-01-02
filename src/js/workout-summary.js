/**
 * workout-summary.js
 * The "Workout complete" sheet shown when a lifter finishes: today against
 * last time (numbers from workout-summary-core.js). Uses the shared bottom
 * sheet chrome (css/session-sheets.css); Share opens the existing story
 * composer (workout-story.js openWorkoutStoryModal).
 *
 * Opened after the workout is saved, so nothing is lost if it fails: any
 * error is logged and the finish carries on exactly as before. Waits for
 * an Overload Win card to close instead of stacking on top of it.
 */
(function (global) {
  'use strict';

  const OVERLAY_ID = 'workoutSummaryOverlay';
  const WAIT_MAX_MS = 8000;

  function _esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function _icon(name) {
    // ICONS is a top-level const in js/app-inline-2.js (not on window).
    // eslint-disable-next-line no-undef
    const svg = (typeof ICONS !== 'undefined' && ICONS && ICONS[name]) || '';
    return svg ? `<span class="ui-icon" aria-hidden="true">${svg}</span>` : '';
  }

  function _user() {
    return global.coachLoggingClient || global.currentUser
      || (typeof localStorage !== 'undefined' && localStorage.getItem('fitnessAppUser')) || null;
  }

  function _readJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
  }

  function _fmt(n) {
    const r = Math.round(Number(n) * 100) / 100;
    return String(r);
  }

  function _volumeText(v) {
    const n = Math.round(Number(v) || 0);
    return n >= 10000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : n.toLocaleString('en-US');
  }

  function _setText(s) {
    return s ? `${_fmt(s.weight)} × ${s.reps}` : '';
  }

  const TAGS = {
    pr: { cls: 'pr', text: 'PR' },
    load_up: { cls: 'up', text: 'Load ↑' },
    reps_up: { cls: 'up', text: 'Reps ↑' },
    same: { cls: 'same', text: '=' },
    down: { cls: 'same', text: '↓' },
    first: { cls: 'same', text: 'First' },
  };

  /** The sheet's HTML for a summary (pure; tested). */
  function renderHTML(s) {
    const vs = s.lastWeekday ? ` · vs ${_esc(s.lastWeekday)}` : '';
    const dur = s.durationMin != null ? ` · ${s.durationMin} min` : '';
    const delta = s.volumeDeltaPct;
    const volDelta = delta == null ? '' : `<span class="ws-tile-delta ${delta >= 0 ? 'is-up' : 'is-down'}">${delta >= 0 ? '+' : ''}${delta}% vs last</span>`;
    const setsBeaten = s.setsCompared ? `${s.setsBeaten} / ${s.setsCompared}` : '—';
    const prCount = s.prs.length;
    const rows = s.exercises.map(ex => {
      const tag = TAGS[ex.tag] || TAGS.same;
      const was = ex.lastTopSet ? ` · was ${_esc(_setText(ex.lastTopSet))}` : '';
      return `<li class="ws-ex">
          <div class="ws-ex-main">
            <span class="ws-ex-name">${_esc(ex.name)}</span>
            <span class="ws-ex-sets">${_esc(_setText(ex.topSet))}${was}</span>
          </div>
          <span class="ws-tag ws-tag--${tag.cls}">${tag.text}</span>
        </li>`;
    }).join('');
    return `
    <div class="tl-sheet workout-summary" role="dialog" aria-modal="true" aria-labelledby="workoutSummaryTitle" tabindex="-1">
      <header class="tl-sheet-head">
        <span class="ws-check" aria-hidden="true">${_icon('check') || '✓'}</span>
        <div>
          <h2 class="tl-sheet-title" id="workoutSummaryTitle">Workout complete</h2>
          <p class="tl-sheet-sub">${_esc(s.title)}${dur}${vs}</p>
        </div>
      </header>
      <div class="tl-sheet-body">
        <div class="ws-tiles">
          <div class="ws-tile">
            <span class="ws-tile-label">Volume</span>
            <span class="ws-tile-value">${_volumeText(s.volume)}</span>
            ${volDelta}
          </div>
          <div class="ws-tile">
            <span class="ws-tile-label">Sets beaten</span>
            <span class="ws-tile-value">${setsBeaten}</span>
          </div>
          <div class="ws-tile${prCount ? ' ws-tile--pr' : ''}">
            <span class="ws-tile-label">New PRs</span>
            <span class="ws-tile-value">${prCount}</span>
          </div>
        </div>
        ${rows ? `<ul class="ws-list">${rows}</ul>` : ''}
      </div>
      <footer class="tl-sheet-actions">
        <button type="button" class="tl-sheet-btn tl-sheet-btn--ghost ws-share">${_icon('share')}Share</button>
        <button type="button" class="tl-sheet-btn tl-sheet-btn--primary ws-done">Done</button>
      </footer>
    </div>`;
  }

  function _overloadWinShowing() {
    return typeof document !== 'undefined' && !!document.getElementById('_overloadWin');
  }

  function close() {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    overlay.classList.remove('visible');
    document.removeEventListener('keydown', overlay._onKey);
    const done = overlay._onClose;
    setTimeout(() => overlay.remove(), 300);
    if (typeof done === 'function') { try { done(); } catch (err) { console.warn('[WorkoutSummary] onClose failed', err); } }
  }

  function _show(summary, workoutIndex, opts) {
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.className = 'tl-sheet-overlay workout-summary-overlay';
    overlay.id = OVERLAY_ID;
    const reduce = typeof global.matchMedia === 'function' && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) overlay.classList.add('no-motion');
    overlay.innerHTML = renderHTML(summary);
    overlay._onClose = opts.onClose;
    overlay._onKey = e => { if (e.key === 'Escape') close(); };
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.ws-done').addEventListener('click', close);
    overlay.querySelector('.ws-share').addEventListener('click', () => {
      // Share goes straight to the story composer (no rating sheet on top of
      // it; the session can still be rated from its card in the log).
      overlay._onClose = null;
      close();
      if (typeof global.openWorkoutStoryModal === 'function') global.openWorkoutStoryModal(workoutIndex);
    });
    document.addEventListener('keydown', overlay._onKey);
    document.body.appendChild(overlay);
    if (reduce) overlay.classList.add('visible');
    else requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('visible')));
    overlay.querySelector('.tl-sheet').focus({ preventScroll: true });
    return overlay;
  }

  /**
   * Open the summary for workouts[workoutIndex] of the logging user. opts:
   * { durationMin, onClose }. Returns true when the sheet will show (now or
   * once the Overload Win card closes); false when it couldn't be built, so
   * the caller finishes as before.
   */
  function open(workoutIndex, opts) {
    const o = opts || {};
    try {
      const core = global.WorkoutSummaryCore;
      const user = _user();
      if (!core || !user || typeof document === 'undefined') return false;
      const workouts = _readJSON(`workouts_${user}`, []);
      const today = workouts[workoutIndex];
      if (!today || !Array.isArray(today.log) || !today.log.length) return false;
      const history = typeof global.getOverloadWorkouts === 'function' ? global.getOverloadWorkouts(user, workouts) : workouts;
      const summary = core.buildWorkoutSummary(today, history, {
        durationMin: o.durationMin,
        prBoard: _readJSON(`prBoard_${user}`, {}),
      });
      if (!summary || !summary.exercises.length) return false;
      let waited = 0;
      (function tryShow() {
        if (_overloadWinShowing() && waited < WAIT_MAX_MS) {
          waited += 300;
          setTimeout(tryShow, 300);
          return;
        }
        try { _show(summary, workoutIndex, o); } catch (err) {
          console.warn('[WorkoutSummary] could not show the summary', err);
          if (typeof o.onClose === 'function') o.onClose();
        }
      })();
      return true;
    } catch (err) {
      console.warn('[WorkoutSummary] could not build the summary', err);
      return false;
    }
  }

  const api = { open, close, renderHTML };
  global.WorkoutSummary = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
