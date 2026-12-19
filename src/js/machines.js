/**
 * machines.js — which machine an exercise was done on.
 *
 * Optional, per exercise. A lifter can save their main machine and other
 * machines, each with an optional brand, model, gym and settings (seat 4,
 * handles mid, ...). Everything is optional, and with nothing saved the log
 * form shows the plain "Different machine" pill as before.
 *
 * How sets compare (progressiveOverload.js entryGymKey):
 *   main machine        — no tag; the usual track, counts for PRs.
 *   other saved machine — sessionCtx { altMachine, machineId, machineName };
 *                         compared only with that machine's own sessions,
 *                         kept out of the usual PRs.
 *   some other machine  — sessionCtx { altMachine } with no id; not compared
 *                         with anything (the old one-off toggle).
 *
 * Storage:
 *   machines_<user>   — [{ id, exercise, brand, model, gym, settings:[{k,v}],
 *                         ratio, main, createdAt, updatedAt }], synced (cloud-sync.js).
 *
 * Cable ratio: '1:1', '2:1' or '' (not sure). On a 2:1 (double pulley)
 * cable the stack number is about twice what you move, so volume and the
 * "PRs by machine" card count half of it (entryLoadFactor). What you type
 * and the overload advice stay in stack numbers — that's what you set.
 * Looked up when stats are counted, so setting a ratio later corrects old
 * sessions on that machine too.
 *   machineSel_<user> — today's pick per exercise: { date, map: {ex: 'main' |
 *                         'other' | id} }. This device only, one day.
 *
 * Free accounts save one other machine per exercise (plan-limits.js).
 * Styles: css/machines.css (.mch-).
 */
(function (global) {
  'use strict';

  const STORE = 'machines';
  const SEL = 'machineSel';
  const BRANDS = ['Hammer Strength', 'Life Fitness', 'Technogym', 'Matrix', 'Gym80', 'Panatta', 'Cybex', 'Nautilus', 'Prime', 'Precor'];
  const SETTING_HINTS = ['Seat', 'Back pad', 'Handles', 'Foot plate', 'Range', 'Pin'];
  const MAX_SETTINGS = 8;
  const MAX_TEXT = 40;
  const RATIOS = ['1:1', '2:1'];

  /* ── Pure helpers (exported for tests) ───────────────────── */

  function exerciseKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function clean(str, max) {
    return String(str == null ? '' : str).replace(/\s+/g, ' ').trim().slice(0, max || MAX_TEXT);
  }

  function cleanSettings(settings) {
    return (Array.isArray(settings) ? settings : [])
      .map(s => ({ k: clean(s && s.k, 24), v: clean(s && s.v, 24) }))
      .filter(s => s.k || s.v)
      .slice(0, MAX_SETTINGS);
  }

  /** "Life Fitness Signature", "Life Fitness", "Signature" or "Machine". */
  function machineLabel(m) {
    if (!m) return 'Machine';
    const parts = [clean(m.brand), clean(m.model)].filter(Boolean);
    return parts.join(' ') || 'Machine';
  }

  /** "Seat 4 · Handles mid". */
  function settingsText(m) {
    return cleanSettings(m && m.settings)
      .map(s => [s.k, s.v].filter(Boolean).join(' '))
      .join(' · ');
  }

  /** '1:1', '2:1' or '' (not sure). */
  function cleanRatio(v) {
    const r = String(v == null ? '' : v).replace(/\s+/g, '');
    return RATIOS.indexOf(r) >= 0 ? r : '';
  }

  /** Share of the stack number you actually move: 0.5 on a 2:1 cable. */
  function ratioFactor(ratio) {
    return cleanRatio(ratio) === '2:1' ? 0.5 : 1;
  }

  /**
   * Lookup for entryFactor: { main: {exerciseKey: f}, byId: {id: f} },
   * holding only machines whose factor isn't 1.
   */
  function factorIndex(all) {
    const idx = { main: {}, byId: {} };
    (Array.isArray(all) ? all : []).forEach(m => {
      if (!m) return;
      const f = ratioFactor(m.ratio);
      if (f === 1) return;
      if (m.id) idx.byId[m.id] = f;
      if (m.main && m.exercise) idx.main[exerciseKey(m.exercise)] = f;
    });
    return idx;
  }

  /**
   * Load factor for a logged entry: its saved machine's ratio, or the main
   * machine's for untagged sets at the usual gym. 1 otherwise (unsaved
   * machine, main machine at another gym, no ratio set).
   */
  function entryFactor(idx, entry, workout) {
    if (!idx || !entry) return 1;
    const ctx = entry.sessionCtx || (workout && workout._sessionCtx) || null;
    if (ctx && ctx.altMachine) {
      return (ctx.machineId && idx.byId[ctx.machineId]) || 1;
    }
    if (ctx && ctx.altGym) return 1;
    return idx.main[exerciseKey(entry.exercise)] || 1;
  }

  function forExercise(all, exercise) {
    const key = exerciseKey(exercise);
    if (!key) return [];
    return (Array.isArray(all) ? all : [])
      .filter(m => m && m.exercise === key)
      .sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0) || (a.createdAt || 0) - (b.createdAt || 0));
  }

  function mainOf(list) {
    return (Array.isArray(list) ? list : []).find(m => m && m.main) || null;
  }

  /**
   * Save `machine` into `all` (replacing one with the same id). A machine
   * marked main makes every other machine of that exercise non-main.
   * Returns the new list.
   */
  function upsert(all, machine) {
    const list = Array.isArray(all) ? all.slice() : [];
    const m = Object.assign({}, machine, {
      exercise: exerciseKey(machine.exercise),
      brand: clean(machine.brand),
      model: clean(machine.model),
      gym: clean(machine.gym),
      settings: cleanSettings(machine.settings),
      ratio: cleanRatio(machine.ratio),
      main: !!machine.main,
    });
    const out = list.filter(x => x && x.id !== m.id).map(x => (
      m.main && x.exercise === m.exercise && x.main ? Object.assign({}, x, { main: false, updatedAt: m.updatedAt }) : x
    ));
    out.push(m);
    return out;
  }

  function removeById(all, id) {
    return (Array.isArray(all) ? all : []).filter(m => m && m.id !== id);
  }

  /** Comparison key for a pick, given the gym key ('' usual, name, or null). */
  function compareKey(gymKey, pick, list) {
    if (gymKey === null) return null;
    const gym = gymKey || '';
    if (!pick || pick === 'main') return gym;
    if (pick === 'other') return null;
    const m = (list || []).find(x => x && x.id === pick);
    if (!m || m.main) return gym;
    return typeof global.machineCompareKey === 'function'
      ? global.machineCompareKey(gym, m.id)
      : gym + '|m:' + m.id;
  }

  /** What to put on a log entry for a pick: null (usual machine) or a tag. */
  function tagFor(pick, list) {
    if (!pick || pick === 'main') return null;
    if (pick === 'other') return { altMachine: true };
    const m = (list || []).find(x => x && x.id === pick);
    if (!m || m.main) return null;
    return { altMachine: true, machineId: m.id, machineName: machineLabel(m) };
  }

  /**
   * The pick when none was made today: a saved machine at the gym you're
   * at (Alt Gym), otherwise the main machine.
   */
  function defaultPick(list, gymName) {
    const g = clean(gymName).toLowerCase();
    if (g) {
      const atGym = (list || []).find(m => m && !m.main && clean(m.gym).toLowerCase() === g);
      if (atGym) return atGym.id;
    }
    return 'main';
  }

  /**
   * Best set per machine for an exercise, by estimated 1RM (Epley), from
   * lifted working sets (no warm-ups or skipped sets).
   *   'main' — untagged sets at the usual gym (the usual PR track)
   *   <id>   — sets on that saved machine, at any gym
   * Unsaved "different machine" sets and alt-gym sets on the main machine
   * belong to no machine and are left out.
   * → { [key]: { weight, reps, unit, date, e1rm } }
   */
  function bestByMachine(workouts, exercise) {
    const key = exerciseKey(exercise);
    const out = {};
    if (!key) return out;
    (Array.isArray(workouts) ? workouts : []).forEach(w => {
      (w && Array.isArray(w.log) ? w.log : []).forEach(e => {
        if (exerciseKey(e && e.exercise) !== key) return;
        const ctx = e.sessionCtx || w._sessionCtx || null;
        let track;
        if (!ctx || (!ctx.altMachine && !ctx.altGym)) track = 'main';
        else if (ctx.altMachine && ctx.machineId) track = ctx.machineId;
        else return;
        const unit = e.unit === 'lbs' || e.unit === 'lb' ? 'lbs' : 'kg';
        const reps = Array.isArray(e.repsArray) ? e.repsArray : [];
        const weights = Array.isArray(e.weightsArray) ? e.weightsArray : [];
        const types = Array.isArray(e.setTypeArray) ? e.setTypeArray : [];
        const skipped = Array.isArray(e.skippedArray) ? e.skippedArray : [];
        reps.forEach((r, i) => {
          const repsN = Number(r);
          const weight = Number(weights[i]);
          if (skipped[i] || /^warm-?up$/.test(String(types[i] || ''))) return;
          if (!(repsN > 0) || !(weight > 0)) return;
          const kg = unit === 'lbs' ? weight * 0.45359237 : weight;
          const e1rm = repsN === 1 ? kg : kg * (1 + repsN / 30);
          const best = out[track];
          if (!best || e1rm > best.e1rm + 1e-9) {
            out[track] = { weight, reps: repsN, unit, date: String(w.date || e.date || '').slice(0, 10), e1rm: Math.round(e1rm * 10) / 10 };
          }
        });
      });
    });
    return out;
  }

  function newId() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  const pure = {
    BRANDS, RATIOS, exerciseKey, machineLabel, settingsText, cleanSettings, forExercise, mainOf,
    cleanRatio, ratioFactor, factorIndex, entryFactor,
    upsert, removeById, compareKey, tagFor, defaultPick, bestByMachine,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  /* ── Storage ─────────────────────────────────────────────── */

  function _user() {
    return global.currentUser || localStorage.getItem('fitnessAppUser') || '';
  }

  function _read(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(`${key}_${_user()}`));
      return v == null ? fallback : v;
    } catch { return fallback; }
  }

  function _write(key, val) {
    localStorage.setItem(`${key}_${_user()}`, JSON.stringify(val));
  }

  function _today() {
    if (global.AppTime && typeof global.AppTime.today === 'function') return global.AppTime.today();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getAll() {
    const v = _read(STORE, []);
    return Array.isArray(v) ? v : [];
  }

  function list(exercise) {
    return forExercise(getAll(), exercise);
  }

  function _picks() {
    const v = _read(SEL, null);
    return v && v.date === _today() && v.map && typeof v.map === 'object' ? v.map : {};
  }

  function _gymName() {
    const ctx = typeof global.getSessionContext === 'function' ? global.getSessionContext() : null;
    return ctx && ctx.altGym ? ctx.gymName : '';
  }

  /** Today's pick for an exercise: 'main', 'other' or a machine id. */
  function getPick(exercise) {
    const key = exerciseKey(exercise);
    if (!key) return 'main';
    const items = list(key);
    const pick = _picks()[key];
    if (pick === 'other' || pick === 'main') return pick;
    if (pick && items.some(m => m.id === pick)) return pick;
    return defaultPick(items, _gymName());
  }

  function setPick(exercise, pick) {
    const key = exerciseKey(exercise);
    if (!key) return;
    const map = Object.assign({}, _picks(), { [key]: pick || 'main' });
    _write(SEL, { date: _today(), map });
    render();
    // "Last time", pre-fill and the progression tip follow the machine.
    document.dispatchEvent(new CustomEvent('tl:gym-changed', { detail: { machine: pick } }));
  }

  /** Tag for an entry being logged now (null = usual machine). */
  function currentTag(exercise) {
    return tagFor(getPick(exercise), list(exercise));
  }

  /** Comparison key for an exercise right now: gym plus picked machine. */
  function currentCompareKey(exercise, gymKey) {
    return compareKey(gymKey, getPick(exercise), list(exercise));
  }

  function save(machine) {
    _write(STORE, upsert(getAll(), machine));
  }

  // Cached on the raw stored string, so a cloud-sync write is picked up
  // without an event. Volume sums call this once per entry.
  let _idxRaw = null; let _idx = null;
  function _factorIndex() {
    let raw = null;
    try { raw = localStorage.getItem(`${STORE}_${_user()}`); } catch { raw = null; }
    if (raw !== _idxRaw || !_idx) {
      let all = [];
      try { all = JSON.parse(raw) || []; } catch { all = []; }
      _idx = factorIndex(all);
      _idxRaw = raw;
    }
    return _idx;
  }

  /** See entryFactor. Used by every weight × reps volume sum. */
  function loadFactor(entry, workout) {
    return entryFactor(_factorIndex(), entry, workout);
  }
  global.entryLoadFactor = loadFactor;

  function remove(id) {
    _write(STORE, removeById(getAll(), id));
  }

  /* ── Log form chip ───────────────────────────────────────── */

  const WRENCH = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.8-.6-.6-2.8z"/></svg>';
  const LOCK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Small "2:1" chip for a double-pulley machine, '' otherwise. */
  function ratioChip(m) {
    return m && cleanRatio(m.ratio) === '2:1'
      ? '<span class="mch-tag mch-tag--ratio" title="Double pulley — the stack is about twice what you move">2:1</span>'
      : '';
  }

  function _exerciseName() {
    const el = document.getElementById('exercise');
    return el ? el.value.trim() : '';
  }

  function render() {
    const host = document.getElementById('machinePicker');
    if (!host) return;
    const exercise = _exerciseName();
    const items = list(exercise);
    const pick = getPick(exercise);
    const picked = pick !== 'main' && pick !== 'other' ? items.find(m => m.id === pick) : null;
    const main = mainOf(items);

    if (!items.length) {
      // Nothing saved: the pill from before, opening the picker.
      const on = pick === 'other';
      host.innerHTML = `<button type="button" class="set-opt-pill mch-pill${on ? ' is-on' : ''}" aria-pressed="${on}" data-mch="open"
        title="Different machine or equipment than usual — this exercise won't be compared with your normal sessions or count for PRs.">🔧 Different machine</button>`;
      return;
    }

    let title; let tag = ''; let sub;
    if (pick === 'other') {
      title = 'Some other machine';
      sub = 'Not compared with your usual sessions';
    } else {
      const m = picked || main;
      if (m) {
        title = machineLabel(m);
        tag = (m.main ? '<span class="mch-tag mch-tag--main">Main</span>' : '') + ratioChip(m);
        sub = settingsText(m) || (m.main ? 'Your usual machine' : 'Compared with its own sessions');
      } else {
        title = 'Usual machine';
        sub = 'Tap to pick a saved machine';
      }
    }
    host.innerHTML = `<button type="button" class="mch-chip${pick === 'main' ? '' : ' is-alt'}" data-mch="open" aria-haspopup="dialog">
        <span class="mch-chip-ic">${WRENCH}</span>
        <span class="mch-chip-t"><b>${esc(title)}${tag}</b><small>${esc(sub)}</small></span>
        <span class="mch-chev" aria-hidden="true">›</span>
      </button>`;
  }

  /* ── Sheets ──────────────────────────────────────────────── */

  let _onKey = null;

  function closeSheet() {
    const el = document.getElementById('machineSheet');
    if (el) el.remove();
    if (_onKey) document.removeEventListener('keydown', _onKey, true);
    _onKey = null;
  }

  function _openOverlay(html) {
    closeSheet();
    const wrap = document.createElement('div');
    wrap.id = 'machineSheet';
    wrap.className = 'mch-overlay';
    wrap.innerHTML = `<div class="mch-sheet" role="dialog" aria-modal="true" aria-labelledby="mchTitle">${html}</div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap) closeSheet(); });
    _onKey = e => { if (e.key === 'Escape') { e.preventDefault(); closeSheet(); } };
    document.addEventListener('keydown', _onKey, true);
    document.body.appendChild(wrap);
    return wrap;
  }

  function _paid() {
    return !!(global.PlanLimits && global.PlanLimits.isPaid());
  }

  /** Whether a new non-main machine can be added for this exercise. */
  function _canAddOther(items) {
    if (!global.PlanLimits || typeof global.PlanLimits.canSaveMachine !== 'function') return true;
    return global.PlanLimits.canSaveMachine(items, { id: '__new', main: false });
  }

  function _toast(msg) {
    if (typeof global.showToast === 'function') global.showToast(msg);
  }

  function _history() {
    const user = _user();
    let ws = [];
    try {
      ws = typeof global.getOverloadWorkouts === 'function'
        ? global.getOverloadWorkouts(user)
        : (JSON.parse(localStorage.getItem(`workouts_${user}`)) || []);
    } catch { ws = []; }
    // A loaded program day lays out sets ahead: only ticked ones were lifted.
    const sc = global.SetComplete;
    return sc && typeof sc.completedWorkouts === 'function' ? sc.completedWorkouts(ws) : ws;
  }

  function _fmtDate(ymd) {
    if (!ymd) return '';
    const d = new Date(ymd + 'T12:00:00');
    return isNaN(d) ? ymd : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  /** "PRs by machine": best set on the main machine and each saved one. */
  function prCardHtml(exercise, items) {
    if (!items.length) return '';
    const best = bestByMachine(_history(), exercise);
    const main = mainOf(items);
    const rows = [{ key: 'main', label: main ? machineLabel(main) : 'Usual machine', isMain: true, m: main }]
      .concat(items.filter(m => !m.main).map(m => ({ key: m.id, label: machineLabel(m), isMain: false, m })));
    const fmtW = w => (Math.round(w * 100) / 100).toString();
    return `<section class="mch-prs" aria-label="PRs by machine">
        <h3 class="mch-prs-h">PRs by machine</h3>
        ${rows.map(r => {
          const b = best[r.key];
          return `<div class="mch-pr-row">
            <span class="mch-pr-name">${esc(r.label)}${r.isMain ? '<span class="mch-tag mch-tag--main">Main</span>' : ''}${ratioChip(r.m)}</span>
            ${b
              ? `<span class="mch-pr-val"><b>${fmtW(b.weight)} ${b.unit} × ${b.reps}</b><small>${ratioFactor(r.m && r.m.ratio) !== 1
                ? `≈ ${fmtW(b.weight * ratioFactor(r.m.ratio))} ${b.unit} moved · ` : ''}${esc(_fmtDate(b.date))}</small></span>`
              : '<span class="mch-pr-val mch-pr-val--none">No sets yet</span>'}
          </div>`;
        }).join('')}
      </section>`;
  }

  function openPicker() {
    const exercise = _exerciseName();
    if (!exercise) { _toast('Pick an exercise first'); return; }
    const items = list(exercise);
    const pick = getPick(exercise);
    const main = mainOf(items);
    const others = items.filter(m => !m.main);
    const canAdd = _canAddOther(items) || !main;

    const row = (value, title, sub, extra, edit) => `
      <div class="mch-opt${pick === value ? ' is-sel' : ''}">
        <button type="button" class="mch-opt-pick" data-mch="pick" data-pick="${esc(value)}" role="radio" aria-checked="${pick === value}">
          <span class="mch-radio" aria-hidden="true"></span>
          <span class="mch-opt-t"><b>${title}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${extra || ''}</span>
        </button>
        ${edit ? `<button type="button" class="mch-edit" data-mch="edit" data-id="${esc(edit)}">Edit</button>` : ''}
      </div>`;

    const settingsChips = m => {
      const s = cleanSettings(m.settings);
      return s.length ? `<span class="mch-sets">${s.map(x => `<span class="mch-set"><i>${esc(x.k)}</i>${esc(x.v)}</span>`).join('')}</span>` : '';
    };

    const mainRow = main
      ? row('main', `${esc(machineLabel(main))}<span class="mch-tag mch-tag--main">Main</span>${ratioChip(main)}`, main.gym, settingsChips(main), main.id)
      : row('main', 'My usual machine', 'Counts for your PRs as always');

    const otherRows = others.map(m => row(m.id, esc(machineLabel(m)) + ratioChip(m), m.gym, settingsChips(m), m.id)).join('');

    const addBtn = canAdd
      ? '<button type="button" class="mch-add" data-mch="add">+ Add a machine</button>'
      : `<button type="button" class="mch-add mch-add--locked" data-mch="upgrade">${LOCK}<span>Add more machines</span><span class="mch-pro">Pro</span></button>
         <p class="mch-limit-note">Free saves your main machine plus ${global.PlanLimits.FREE_OTHER_MACHINES} other per exercise.</p>`;

    const wrap = _openOverlay(`
      <div class="mch-grab" aria-hidden="true"></div>
      <h2 class="mch-title" id="mchTitle">Machine for ${esc(exercise)}</h2>
      <p class="mch-sub">Each saved machine keeps its own history.</p>
      <div role="radiogroup" aria-label="Machine">
        ${mainRow}
        ${otherRows}
        ${row('other', 'Some other machine', 'Not saved — not compared with anything')}
      </div>
      ${addBtn}
      ${prCardHtml(exercise, items)}`);

    wrap.addEventListener('click', e => {
      const btn = e.target.closest('[data-mch]');
      if (!btn) return;
      const act = btn.dataset.mch;
      if (act === 'pick') { setPick(exercise, btn.dataset.pick); closeSheet(); }
      else if (act === 'edit') openEditor(exercise, btn.dataset.id);
      else if (act === 'add') openEditor(exercise, null);
      else if (act === 'upgrade') { closeSheet(); if (global.PlanLimits) global.PlanLimits.upgrade(); }
    });
    const sel = wrap.querySelector('.mch-opt.is-sel .mch-opt-pick');
    if (sel) sel.focus();
  }

  function openEditor(exercise, id) {
    const items = list(exercise);
    const existing = id ? items.find(m => m.id === id) : null;
    const hasMain = !!mainOf(items);
    const m = existing || { id: newId(), exercise, brand: '', model: '', gym: _gymName() || '', settings: [], main: !hasMain };
    let settings = cleanSettings(m.settings);
    if (!settings.length) settings = [{ k: 'Seat', v: '' }];

    const brandChips = BRANDS.map(b => `<button type="button" class="mch-bchip${clean(m.brand) === b ? ' is-on' : ''}" data-brand="${esc(b)}">${esc(b)}</button>`).join('');
    const kvRow = s => `
      <div class="mch-kv">
        <input type="text" class="mch-in" data-k maxlength="24" placeholder="Setting" value="${esc(s.k)}" aria-label="Setting name" />
        <input type="text" class="mch-in" data-v maxlength="24" placeholder="Value" value="${esc(s.v)}" aria-label="Setting value" />
        <button type="button" class="mch-kv-x" data-mch="rmset" aria-label="Remove setting">✕</button>
      </div>`;

    const wrap = _openOverlay(`
      <div class="mch-grab" aria-hidden="true"></div>
      <h2 class="mch-title" id="mchTitle">${existing ? 'Edit machine' : 'New machine'}</h2>
      <p class="mch-sub">${esc(exercise)} · everything is optional.</p>
      <form class="mch-form" novalidate>
        <label class="mch-field"><span>Brand <em>optional</em></span>
          <input type="text" class="mch-in" name="brand" maxlength="${MAX_TEXT}" placeholder="e.g. Hammer Strength" value="${esc(m.brand)}" autocomplete="off" />
        </label>
        <div class="mch-bchips">${brandChips}</div>
        <label class="mch-field"><span>Model or nickname <em>optional</em></span>
          <input type="text" class="mch-in" name="model" maxlength="${MAX_TEXT}" placeholder="e.g. ISO-Lateral, the one by the window" value="${esc(m.model)}" autocomplete="off" />
        </label>
        <label class="mch-field"><span>Gym <em>optional</em></span>
          <input type="text" class="mch-in" name="gym" maxlength="${MAX_TEXT}" placeholder="Where this machine is" value="${esc(m.gym)}" autocomplete="off" />
        </label>
        <div class="mch-field"><span>Settings <em>optional</em></span>
          <div class="mch-kvs">${settings.map(kvRow).join('')}</div>
          <div class="mch-bchips">${SETTING_HINTS.map(h => `<button type="button" class="mch-bchip" data-mch="addset" data-hint="${esc(h)}">+ ${esc(h)}</button>`).join('')}</div>
        </div>
        <div class="mch-field" role="group" aria-labelledby="mchRatioLbl"><span id="mchRatioLbl">Cable ratio <em>optional</em></span>
          <div class="mch-seg">
            ${[['', 'Not sure'], ['1:1', '1:1 single'], ['2:1', '2:1 double']].map(([v, t]) => `<button type="button" class="mch-seg-b${cleanRatio(m.ratio) === v ? ' is-on' : ''}" data-ratio="${v}" aria-pressed="${cleanRatio(m.ratio) === v}">${t}</button>`).join('')}
          </div>
          <small class="mch-hint">On a 2:1 (double pulley) cable the stack feels about half as heavy — common on dual-cable stations. Your stats count half the stack.</small>
        </div>
        <label class="mch-switch-row">
          <span><b>Main machine</b><small>Your usual one for ${esc(exercise)}. Counts for PRs.</small></span>
          <input type="checkbox" name="main" class="mch-switch" ${m.main ? 'checked' : ''} />
        </label>
        <p class="mch-err" role="alert" hidden></p>
        <button type="submit" class="mch-save">Save machine</button>
        ${existing ? '<button type="button" class="mch-del" data-mch="delete">Delete machine</button>' : ''}
        <button type="button" class="mch-back" data-mch="back">Back</button>
      </form>`);

    const form = wrap.querySelector('form');
    const kvs = wrap.querySelector('.mch-kvs');
    const brandIn = form.elements.brand;

    const syncBrandChips = () => {
      wrap.querySelectorAll('.mch-bchip[data-brand]').forEach(c => c.classList.toggle('is-on', c.dataset.brand === clean(brandIn.value)));
    };
    brandIn.addEventListener('input', syncBrandChips);

    let ratio = cleanRatio(m.ratio);
    wrap.addEventListener('click', e => {
      const seg = e.target.closest('.mch-seg-b[data-ratio]');
      if (seg) {
        ratio = cleanRatio(seg.dataset.ratio);
        wrap.querySelectorAll('.mch-seg-b').forEach(b => {
          const on = b.dataset.ratio === ratio;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', String(on));
        });
        return;
      }
      const chip = e.target.closest('.mch-bchip[data-brand]');
      if (chip) { brandIn.value = chip.dataset.brand; syncBrandChips(); return; }
      const btn = e.target.closest('[data-mch]');
      if (!btn) return;
      const act = btn.dataset.mch;
      if (act === 'addset') {
        if (kvs.children.length >= MAX_SETTINGS) return;
        const empty = Array.from(kvs.querySelectorAll('[data-k]')).find(i => !i.value.trim());
        if (empty) { empty.value = btn.dataset.hint; empty.parentNode.querySelector('[data-v]').focus(); return; }
        kvs.insertAdjacentHTML('beforeend', kvRow({ k: btn.dataset.hint, v: '' }));
        kvs.lastElementChild.querySelector('[data-v]').focus();
      } else if (act === 'rmset') {
        btn.closest('.mch-kv').remove();
      } else if (act === 'delete') {
        remove(m.id);
        if (getPick(exercise) === m.id) setPick(exercise, 'main');
        render();
        openPicker();
      } else if (act === 'back') {
        openPicker();
      }
    });

    form.addEventListener('submit', e => {
      e.preventDefault();
      const next = Object.assign({}, m, {
        brand: brandIn.value,
        model: form.elements.model.value,
        gym: form.elements.gym.value,
        main: form.elements.main.checked,
        ratio,
        settings: Array.from(kvs.querySelectorAll('.mch-kv')).map(r => ({ k: r.querySelector('[data-k]').value, v: r.querySelector('[data-v]').value })),
        createdAt: m.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
      if (global.PlanLimits && typeof global.PlanLimits.canSaveMachine === 'function'
        && !global.PlanLimits.canSaveMachine(items, next)) {
        const err = form.querySelector('.mch-err');
        err.hidden = false;
        err.innerHTML = `Free saves your main machine plus ${global.PlanLimits.FREE_OTHER_MACHINES} other per exercise. <button type="button" class="mch-err-link" data-mch-up>Get Pro</button>`;
        err.querySelector('[data-mch-up]').onclick = () => { closeSheet(); global.PlanLimits.upgrade(); };
        return;
      }
      save(next);
      // A new machine is the one you're on now.
      setPick(exercise, existing ? getPick(exercise) : (next.main ? 'main' : next.id));
      closeSheet();
      _toast(existing ? 'Machine saved' : `${machineLabel(next)} saved`);
    });

    const first = existing ? form.querySelector('.mch-save') : brandIn;
    if (first) first.focus();
  }

  /* ── Wiring ──────────────────────────────────────────────── */

  let _renderTimer = null;
  function _renderSoon() {
    clearTimeout(_renderTimer);
    _renderTimer = setTimeout(render, 150);
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('#machinePicker [data-mch="open"]');
    if (btn) { e.preventDefault(); openPicker(); }
  });
  document.addEventListener('input', e => { if (e.target && e.target.id === 'exercise') _renderSoon(); });
  document.addEventListener('change', e => { if (e.target && e.target.id === 'exercise') _renderSoon(); });
  document.addEventListener('tl:gym-changed', e => { if (!(e.detail && 'machine' in e.detail)) _renderSoon(); });
  document.addEventListener('userChanged', _renderSoon);
  // Synced from another device.
  global.addEventListener('storage', e => { if (e.key && e.key.indexOf(`${STORE}_`) === 0) _renderSoon(); });

  // The exercise field is also filled from code (program rows, the queue)
  // through initQuickLog — follow it there too.
  function _wrapInitQuickLog() {
    const orig = global.initQuickLog;
    if (typeof orig !== 'function' || orig._mch) return;
    const wrapped = function () {
      const out = orig.apply(this, arguments);
      _renderSoon();
      return out;
    };
    wrapped._mch = true;
    global.initQuickLog = wrapped;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { _wrapInitQuickLog(); render(); });
  } else {
    _wrapInitQuickLog();
    render();
  }

  global.Machines = Object.assign({}, pure, {
    getAll, list, getPick, setPick, currentTag, currentCompareKey, save, remove, loadFactor,
    render, openPicker, openEditor, closeSheet, prCardHtml,
  });
})(typeof window !== 'undefined' ? window : globalThis);
