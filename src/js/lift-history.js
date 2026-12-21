/**
 * lift-history.js
 * Under the chart in Progress → Exercise: three tiles (Best set, Best
 * e1RM, Since first), the session list with its tags (numbers from
 * lift-history-core.js), "Show all", and "All lifts · progress since first
 * session". openExerciseHistory(name) jumps there from Libraries and from
 * an exercise card's History button.
 */
(function (global) {
  'use strict';

  const PAGE = 10;
  const TARGET_COLOR = '#c6944f';
  const _showAll = new Set();

  function _esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function _fmt(n) {
    return String(Math.round(Number(n) * 100) / 100);
  }

  function _workouts() {
    try {
      if (typeof global.getProgressWorkoutsSync === 'function') return global.getProgressWorkoutsSync() || [];
      const u = global.currentUser || (typeof localStorage !== 'undefined' && localStorage.getItem('fitnessAppUser'));
      return JSON.parse(localStorage.getItem(`workouts_${u}`)) || [];
    } catch { return []; }
  }

  function _localKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function _dateLabel(date, now = new Date()) {
    if (date === _localKey(now)) return 'Today';
    const y = new Date(now); y.setDate(y.getDate() - 1);
    if (date === _localKey(y)) return 'Yesterday';
    const d = new Date(`${date}T00:00:00`);
    return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function _targetText(t) {
    if (!t) return '';
    const reps = t.repsMin && t.repsMax && t.repsMax > t.repsMin ? `${t.repsMin}–${t.repsMax}` : t.repsMin ? String(t.repsMin) : '';
    if (t.weight > 0) return reps ? `target ${_fmt(t.weight)} × ${reps}` : `target ${_fmt(t.weight)}`;
    return reps ? `target ${reps} reps` : '';
  }

  function _chips(row) {
    const tags = row.deload ? row.tags.filter(t => t !== 'down') : row.tags;
    return tags.map(t => {
      if (t === 'load_up') return '<span class="set-chip set-chip--up">Load ↑</span>';
      if (t === 'reps_up') return '<span class="set-chip set-chip--up">Reps ↑</span>';
      if (t === 'same') return '<span class="set-chip set-chip--same">= Same</span>';
      return '<span class="set-chip set-chip--down">↓ Below</span>';
    }).join('');
  }

  /** The panel's HTML (pure, tested). */
  function renderHTML(name, workouts, opts) {
    const core = global.LiftHistoryCore;
    if (!core) return '';
    const o = opts || {};
    const rows = core.sessionsFor(name, workouts);
    if (!rows.length) return '';
    const s = core.summary(name, workouts);
    const u = s.unit;
    const since = s.sinceFirstKg == null
      ? '<span class="lh-tile-value">—</span>'
      : `<span class="lh-tile-value ${s.sinceFirstKg > 0 ? 'is-up' : ''}">${s.sinceFirstKg > 0 ? '+' : ''}${_fmt(s.sinceFirstKg)} ${_esc(u)}</span>`;
    const shown = o.all ? rows : rows.slice(0, PAGE);
    const list = shown.filter(r => r.topSet).map(r => {
      const sub = [_dateLabel(r.date, o.now), _targetText(r.target)].filter(Boolean).join(' · ');
      return `<li class="lh-row">
          <div class="lh-row-main">
            <span class="lh-row-set">${_fmt(r.topSet.weight)} × ${r.topSet.reps}</span>
            <span class="lh-row-sub">${_esc(sub)}</span>
          </div>
          <span class="lh-row-chips">${_chips(r)}</span>
        </li>`;
    }).join('');
    return `
      <div class="lh-tiles">
        <div class="lh-tile"><span class="lh-tile-label">Best set</span><span class="lh-tile-value">${s.bestSet ? `${_fmt(s.bestSet.weight)} × ${s.bestSet.reps}` : '—'}</span></div>
        <div class="lh-tile"><span class="lh-tile-label">Best e1RM</span><span class="lh-tile-value">${s.bestE1rm ? `${_fmt(s.bestE1rm)} ${_esc(u)}` : '—'}</span></div>
        <div class="lh-tile"><span class="lh-tile-label">Since first</span>${since}</div>
      </div>
      <ul class="lh-list" aria-label="${_esc(name)} sessions">${list}</ul>
      ${!o.all && rows.length > PAGE ? `<button type="button" class="lh-more" data-lh-all>Show all ${rows.length}</button>` : ''}
      <button type="button" class="lh-all-lifts" data-lh-lifts>All lifts · progress since first session</button>`;
  }

  function allLiftsHTML(workouts) {
    const core = global.LiftHistoryCore;
    if (!core) return '';
    const lifts = core.allLifts(workouts);
    const rows = lifts.map(l => {
      const gain = l.sinceFirstKg == null ? '—' : `${l.sinceFirstKg > 0 ? '+' : ''}${_fmt(l.sinceFirstKg)} ${_esc(l.unit)}`;
      return `<button type="button" class="sq-row sq-row--tap sq-row-btn" data-history-exercise="${_esc(l.name)}">
          <span class="sq-name">${_esc(l.name)}</span>
          <span class="sq-summary">${l.bestSet ? `Best ${_fmt(l.bestSet.weight)} × ${l.bestSet.reps}` : ''}</span>
          <span class="sq-e1rm ${l.sinceFirstKg > 0 ? 'is-up' : ''}">${gain}</span>
        </button>`;
    }).join('');
    return `<div class="pod sq-card lh-lifts">
        <div class="pod-row"><span class="pod-kicker">All lifts</span><span class="sq-count">best set · since first session</span></div>
        ${rows || '<p class="ws-empty-note">Nothing logged yet.</p>'}
      </div>`;
  }

  /** Draw the panel for `name` into `el` (Progress → Exercise). */
  function render(el, name) {
    if (!el) return;
    if (!name) { el.innerHTML = ''; return; }
    try {
      const workouts = _workouts();
      el.innerHTML = renderHTML(name, workouts, { all: _showAll.has(name) });
      el.querySelector('[data-lh-all]')?.addEventListener('click', () => { _showAll.add(name); render(el, name); });
      el.querySelector('[data-lh-lifts]')?.addEventListener('click', () => {
        el.innerHTML = allLiftsHTML(workouts);
        el.querySelectorAll('[data-history-exercise]').forEach(btn => btn.addEventListener('click', () => openExerciseHistory(btn.getAttribute('data-history-exercise'))));
      });
    } catch (err) {
      console.warn('[LiftHistory] render failed', err);
      el.innerHTML = '';
    }
  }

  /**
   * The coach's planned weight per chart point (null where none), for the
   * dashed "Coach target" line. `points` are the chart's [{ date }].
   */
  function targetSeries(name, points, workouts) {
    const core = global.LiftHistoryCore;
    if (!core) return null;
    const byDate = new Map();
    core.sessionsFor(name, workouts || _workouts()).forEach(r => {
      if (r.target && r.target.weight > 0 && !byDate.has(r.date)) byDate.set(r.date, r.target.weight);
    });
    const data = (points || []).map(p => (byDate.has(String(p.date).slice(0, 10)) ? byDate.get(String(p.date).slice(0, 10)) : null));
    return data.some(v => v != null) ? data : null;
  }

  /** Chart.js dataset for the target line, or null. */
  function targetDataset(name, points, workouts) {
    const data = targetSeries(name, points, workouts);
    if (!data) return null;
    return {
      label: 'Coach target',
      data,
      borderColor: TARGET_COLOR,
      borderDash: [5, 4],
      borderWidth: 1.5,
      pointRadius: 0,
      spanGaps: true,
      tension: 0,
      fill: false,
    };
  }

  /** Progress → Exercise with `name` picked. */
  function openExerciseHistory(name) {
    if (!name || typeof document === 'undefined') return;
    if (typeof global.showTab === 'function') global.showTab('progressTab');
    if (typeof global.showExerciseProgress === 'function') global.showExerciseProgress();
    const picker = document.getElementById('exPicker');
    if (!picker) return;
    if (![...picker.options].some(o => o.value === name)) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      picker.appendChild(opt);
    }
    picker.value = name;
    picker.dispatchEvent(new Event('change'));
    const panel = document.getElementById('exerciseProgress');
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const api = { render, renderHTML, allLiftsHTML, targetSeries, targetDataset, openExerciseHistory, PAGE };
  global.LiftHistory = api;
  global.openExerciseHistory = openExerciseHistory;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
