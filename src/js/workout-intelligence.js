/* =============================================================
   WORKOUT INTELLIGENCE
   - Progressive overload hints (shown when typing an exercise)
   - Workout history search (🔍 History sub-tab)
   - Water tracker widget
   ============================================================= */

(function initWorkoutIntelligence() {
  'use strict';

  /* ── Shared helpers ──────────────────────────────────────── */

  function _user() {
    return (window.getActiveUsername && window.getActiveUsername()) ||
      localStorage.getItem('fitnessAppUser') ||
      localStorage.getItem('username') ||
      localStorage.getItem('Username') ||
      null;
  }

  // Full history (recent + archive + backend cache), oldest first.
  // `workouts_{user}` alone only covers the last 7 days.
  function _loadWorkouts(username) {
    try {
      if (typeof window.getOverloadWorkouts === 'function') return window.getOverloadWorkouts(username);
      return JSON.parse(localStorage.getItem('workouts_' + username)) || [];
    } catch { return []; }
  }

  // Everything logged, oldest first: workouts_<user> only keeps the last ~7
  // days, the rest is archived (workout-data.js merges both).
  function _loadAllWorkouts(username) {
    const all = typeof window.getFullWorkoutHistory === 'function'
      ? window.getFullWorkoutHistory(username)
      : _loadWorkouts(username);
    return (Array.isArray(all) ? all.slice() : [])
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  }

  function _e1rm(weight, reps) {
    if (!weight || reps <= 0) return 0;
    if (reps === 1) return weight;
    return Math.round(weight * (1 + reps / 30) * 10) / 10;
  }

  function _esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ════════════════════════════════════════════════════════════
     1. PROGRESSIVE OVERLOAD HINTS
  ════════════════════════════════════════════════════════════ */

  /**
   * Find the most recent session where `exerciseName` was logged.
   * Returns { date, sets: [{reps, weight}], bestSet, totalVolume } or null.
   */
  function getLastExerciseSession(exerciseName, username) {
    if (!exerciseName || !username) return null;
    const query    = exerciseName.toLowerCase().trim();
    const workouts = _loadWorkouts(username);
    const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey(exerciseName) : '';
    if (gymKey === null) return null;

    // Search from newest to oldest
    for (let i = workouts.length - 1; i >= 0; i--) {
      const w   = workouts[i];
      const log = Array.isArray(w.log) ? w.log : [];

      for (const entry of log) {
        const name = (entry.exercise || entry.name || '').toLowerCase().trim();
        if (!name.includes(query) && !query.includes(name)) continue;
        // Only sessions at the gym you're at now, on the usual machine.
        if (typeof window.isComparableEntry === 'function' && !window.isComparableEntry(entry, w, gymKey)) continue;

        const repsArr    = Array.isArray(entry.repsArray)    ? entry.repsArray    : [];
        const weightsArr = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];

        // A loaded program/template day only counts the sets ticked off.
        const planned = _isPlanned(w);
        const doneArr = Array.isArray(entry.completedArray) ? entry.completedArray : [];
        const sets = repsArr.map((r, idx) => ({
          reps:   Number(r)               || 0,
          weight: Number(weightsArr[idx]) || 0,
          done:   !planned || !!doneArr[idx],
        })).filter(s => s.reps > 0 && s.done).map(({ reps, weight }) => ({ reps, weight }));

        if (!sets.length) continue;

        const bestSet = sets.reduce((best, s) =>
          _e1rm(s.weight, s.reps) > _e1rm(best.weight, best.reps) ? s : best
        , sets[0]);

        const totalVolume = sets.reduce((sum, s) => sum + s.weight * s.reps, 0);

        return {
          date:        w.date || '',
          sets,
          bestSet,
          totalVolume,
          unit:        entry.unit || 'kg',
          setCount:    sets.length,
        };
      }
    }
    return null;
  }

  function _isPlanned(w) {
    if (window.SetComplete && typeof window.SetComplete.isPlannedWorkout === 'function') return window.SetComplete.isPlannedWorkout(w);
    const meta = w && w.metadata;
    return !!(meta && (meta.planned === true || meta.source === 'program'));
  }

  function _fmtNum(v) {
    const n = Math.round((Number(v) || 0) * 100) / 100;
    return String(n);
  }

  // Latest recommendation the bubble is showing, so "Use" applies exactly
  // what the lifter saw. ✕ hides the tip for that exercise until the name
  // changes.
  let _shownRec = null;
  let _dismissedFor = '';

  function _weightSuggestionsOn() {
    try { return localStorage.getItem('autoIncrementEnabled') !== 'false'; }
    catch { return true; }
  }

  function _setBubbleLive(on) {
    const wrap = document.getElementById('exerciseBubble');
    if (wrap) wrap.classList.toggle('is-live', !!on);
  }

  function _clearHint(hintEl) {
    hintEl.innerHTML = '';
    _shownRec = null;
    _setBubbleLive(false);
  }

  /**
   * Render (or clear) the progression tip inside the silver bubble around
   * the exercise name. The weight/reps fields start at last time's numbers;
   * this only suggests what to add, and "Use" applies it.
   */
  function renderOverloadHint() {
    try { renderLastSessionCard(); } catch { /* the card is optional */ }
    const hintEl   = document.getElementById('overloadHint');
    const inputEl  = document.getElementById('exercise');
    if (!hintEl || !inputEl) return;

    const exerciseName = (inputEl.value || '').trim();
    if (_dismissedFor && _dismissedFor !== exerciseName.toLowerCase()) _dismissedFor = '';
    if (exerciseName.length < 3 || !_weightSuggestionsOn()) { _clearHint(hintEl); return; }
    if (_dismissedFor === exerciseName.toLowerCase()) { _clearHint(hintEl); return; }

    const username = _user();
    if (!username) { _clearHint(hintEl); return; }

    const workouts = _loadWorkouts(username);

    // Already into this exercise today → advise the next set.
    const nextSet = typeof window.suggestNextSet === 'function'
      ? window.suggestNextSet(exerciseName, workouts, { date: _todayKey() })
      : null;
    if (nextSet) {
      _shownRec = { kind: 'next-set', sets: [{ weight: nextSet.weight, reps: nextSet.reps }], setType: nextSet.setType };
      hintEl.innerHTML = renderNextSetTip(nextSet, exerciseName, workouts);
      _setBubbleLive(true);
      return;
    }

    const session = getLastExerciseSession(exerciseName, username);
    if (!session || !session.bestSet) { _clearHint(hintEl); return; }

    const recommendation = typeof window.suggestNextSession === 'function'
      ? window.suggestNextSession(exerciseName, workouts)
      : null;

    if (!recommendation || !Array.isArray(recommendation.sets) || !recommendation.sets.length) {
      _clearHint(hintEl);
      return;
    }

    _shownRec = {
      kind: 'next-session',
      sets: recommendation.sets,
      setType: recommendation.hasTaggedTop ? 'top-set' : null,
      strategy: recommendation.strategy
    };
    hintEl.innerHTML = renderOverloadTip(recommendation, session);
    // The "Last time" card under the bubble lists every set: drop the
    // one-line summary here so last session isn't shown twice.
    const card = document.getElementById('lastSessionCard');
    if (card && !card.hidden) hintEl.querySelectorAll('.exb-last, .exb-rule').forEach(n => n.remove());
    _setBubbleLive(true);
  }

  /* ── "Last time" card: every set of the last session, next to today's ── */

  function _sameLift(entry, key) {
    return String((entry && (entry.exercise || entry.name)) || '').trim().toLowerCase() === key;
  }

  function _comparable(entry, w, gymKey) {
    return typeof window.isComparableEntry !== 'function' || window.isComparableEntry(entry, w, gymKey);
  }

  /** Lifted sets of `key` in workouts `ws` (a planned day: ticked sets only), in order. */
  function _liftedSets(ws, key, gymKey) {
    const out = [];
    ws.forEach(w => {
      const planned = _isPlanned(w);
      (Array.isArray(w.log) ? w.log : []).forEach(entry => {
        if (!_sameLift(entry, key) || !_comparable(entry, w, gymKey)) return;
        const reps = Array.isArray(entry.repsArray) ? entry.repsArray : [];
        const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
        const types = Array.isArray(entry.setTypeArray) ? entry.setTypeArray : [];
        const done = Array.isArray(entry.completedArray) ? entry.completedArray : [];
        const skipped = Array.isArray(entry.skippedArray) ? entry.skippedArray : [];
        const rir = Array.isArray(entry.rirArray) ? entry.rirArray : [];
        reps.forEach((r, i) => {
          if (planned && !done[i]) return;
          if (skipped[i] || types[i] === 'warmup' || types[i] === 'warm-up') return;
          const n = Number(r) || 0;
          if (n <= 0) return;
          out.push({ weight: Number(weights[i]) || 0, reps: n, type: types[i] || 'standard',
            rir: rir[i] != null && rir[i] !== '' ? Number(rir[i]) : null, unit: entry.unit || 'kg' });
        });
      });
    });
    return out;
  }

  /**
   * The last day `exerciseName` was trained before today (at the gym being
   * trained at now), with every set, and today's sets so far.
   * Returns { date, unit, last: [...], today: [...] } or null.
   */
  function getLastSessionComparison(exerciseName, username, todayKey) {
    const key = String(exerciseName || '').trim().toLowerCase();
    if (!key || !username) return null;
    const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey(exerciseName) : '';
    if (gymKey === null) return null;
    const today = todayKey || _todayKey();
    const workouts = _loadWorkouts(username).filter(w => w && Array.isArray(w.log) && typeof w.date === 'string');
    const before = workouts.filter(w => w.date.slice(0, 10) < today);
    const dates = Array.from(new Set(before.map(w => w.date.slice(0, 10)))).sort().reverse();
    for (const d of dates) {
      const last = _liftedSets(before.filter(w => w.date.slice(0, 10) === d), key, gymKey);
      if (!last.length) continue;
      const todaySets = _liftedSets(workouts.filter(w => w.date.slice(0, 10) === today), key, gymKey);
      return { date: d, unit: last[last.length - 1].unit || 'kg', last, today: todaySets };
    }
    return null;
  }

  /**
   * The back-off to do next when last time's set at this position was a
   * back-off: its weight follows today's top set, not last session's.
   * Right after the top set it's the advised drop from it (suggestNextSet,
   * the same number the tip and a loaded plan use); after a back-off it's
   * that back-off's weight. Reps aim at last time's for the set.
   * Returns { index, weight, reps, unit, last, top } or null.
   */
  function getBackoffTarget(exerciseName, username, cmpIn) {
    const cmp = cmpIn || getLastSessionComparison(exerciseName, username);
    if (!cmp || !cmp.today.length) return null;
    const index = cmp.today.length;
    const last = cmp.last[index];
    if (!last || last.type !== 'backoff') return null;
    const prev = cmp.today[index - 1];
    const top = cmp.today.filter(s => s.type === 'top-set').pop() || null;
    if (!top) return null;
    let weight = null;
    if (prev.type === 'top-set' && typeof window.suggestNextSet === 'function') {
      try {
        const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey(exerciseName) : '';
        if (gymKey === null) return null;
        const adv = window.suggestNextSet(exerciseName, _loadWorkouts(username), { date: _todayKey(), gymKey: gymKey || '' });
        if (adv && adv.kind === 'backoff') weight = adv.weight;
      } catch { weight = null; }
    } else if (prev.type === 'backoff') {
      weight = prev.weight;
    }
    if (!(Number(weight) > 0)) return null;
    return { index, weight: Number(weight), reps: last.reps, unit: cmp.unit, last, top };
  }

  // Going up in weight usually costs a rep: 105 × 5 after 102.5 × 6 is
  // progress even though its e1RM comes out a hair lower (122.5 vs 123).
  // A heavier set only counts as a step back once its e1RM falls more than
  // this far below last time's (e.g. 105 × 3 after 102.5 × 6).
  const HEAVIER_E1RM_TOLERANCE = 0.025;

  /** ↑ / = / ↓ of today's set against the same set last time. */
  function compareSet(a, b) {
    if (!a || !b) return null;
    if (a.weight === b.weight) return a.reps > b.reps ? 'up' : a.reps === b.reps ? 'same' : 'down';
    const ea = _e1rm(a.weight, a.reps), eb = _e1rm(b.weight, b.reps);
    if (a.weight > b.weight) return a.reps >= b.reps || ea >= eb * (1 - HEAVIER_E1RM_TOLERANCE) ? 'up' : 'down';
    return 'down';
  }

  function _setTag(type) {
    if (type === 'top-set') return '<span class="lsc-tag">Top</span>';
    if (type === 'backoff') return '<span class="lsc-tag lsc-tag--bo">BO</span>';
    if (type === 'dropset') return '<span class="lsc-tag lsc-tag--bo">Drop</span>';
    return '';
  }

  function _ensureLastSessionEl() {
    let el = document.getElementById('lastSessionCard');
    if (el) return el;
    const bubble = document.getElementById('exerciseBubble');
    if (!bubble || !bubble.parentNode) return null;
    el = document.createElement('div');
    el.id = 'lastSessionCard';
    el.className = 'last-session-card';
    el.hidden = true;
    el.setAttribute('aria-live', 'polite');
    bubble.insertAdjacentElement('afterend', el);
    return el;
  }

  /**
   * The rep range the card's "beat" goal stays inside: today's planned range
   * (a coach's program day carries it), else the one the progression engine
   * works to from history (logged, or guessed from reps at this weight).
   */
  function _cardRepRange(name, username) {
    const key = name.toLowerCase();
    const workouts = _loadWorkouts(username).filter(w => w && Array.isArray(w.log) && typeof w.date === 'string');
    const today = _todayKey();
    const planned = workouts.filter(w => w.date.slice(0, 10) === today)
      .flatMap(w => w.log)
      .find(e => e && (e.exercise || '').trim().toLowerCase() === key && e.repRange);
    if (planned) return planned.repRange;
    if (typeof window.suggestNextSession !== 'function') return null;
    try {
      const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey() : '';
      const rec = window.suggestNextSession(name, workouts.filter(w => w.date.slice(0, 10) < today), { gymKey: gymKey || '' });
      return rec && Array.isArray(rec.repRange) ? rec.repRange : null;
    } catch { return null; }
  }

  /** Last time's set → the set that beats it inside the range. */
  function _beatGoal(name, username, last, unit) {
    const fn = window.overloadBeatLastTarget;
    if (typeof fn !== 'function') return { weight: last.weight, reps: last.reps + 1, addWeight: false };
    return fn(last, { name, unit, repRange: _cardRepRange(name, username) });
  }

  function renderLastSessionCard() {
    const el = _ensureLastSessionEl();
    const inputEl = document.getElementById('exercise');
    if (!el || !inputEl) return;
    const name = (inputEl.value || '').trim();
    const username = _user();
    const cmp = name.length >= 3 && username ? getLastSessionComparison(name, username) : null;
    if (!cmp) { el.hidden = true; el.innerHTML = ''; return; }

    const unit = cmp.unit;
    const rows = Math.max(cmp.last.length, cmp.today.length);
    const next = cmp.today.length; // index of the set to do now
    // A back-off follows today's top set: once that's heavier or lighter
    // than last time's, last time's back-off weight is the wrong target.
    let bo = null;
    try { bo = getBackoffTarget(name, username, cmp); } catch { bo = null; }
    const boMoved = !!(bo && cmp.last[next] && Math.abs(bo.weight - cmp.last[next].weight) > 1e-9);
    let up = 0;
    const body = [];
    for (let i = 0; i < rows; i++) {
      const l = cmp.last[i], t = cmp.today[i];
      const verdict = compareSet(t, l);
      if (verdict === 'up') up++;
      const mark = verdict === 'up' ? '<span class="lsc-mark lsc-up" aria-label="beat">↑</span>'
        : verdict === 'same' ? '<span class="lsc-mark lsc-same" aria-label="matched">=</span>'
        : verdict === 'down' ? '<span class="lsc-mark lsc-down" aria-label="below">↓</span>' : '';
      const lastTxt = l ? `${_fmtNum(l.weight)} × ${_esc(l.reps)}${l.rir != null && Number.isFinite(l.rir) ? ` <span class="lsc-rir">${_esc(l.rir)} left</span>` : ''}` : '<span class="lsc-none">—</span>';
      const todayTxt = t ? `${_fmtNum(t.weight)} × ${_esc(t.reps)} ${mark}`
        : (i === next ? `<span class="lsc-next-lbl">Next</span>${boMoved ? ` <span class="lsc-target">${_fmtNum(bo.weight)} × ${_esc(bo.reps)}</span>` : ''}` : '');
      body.push(`<div class="lsc-row${i === next && l ? ' is-next' : ''}${t ? ' is-done' : ''}">
        <span class="lsc-n">${i + 1}</span>
        <span class="lsc-last">${lastTxt}${l ? _setTag(l.type) : ''}</span>
        <span class="lsc-today">${todayTxt}</span>
      </div>`);
    }
    const best = cmp.last.reduce((b, s) => (_e1rm(s.weight, s.reps) > _e1rm(b.weight, b.reps) ? s : b), cmp.last[0]);
    const status = cmp.today.length
      ? `${up} of ${Math.min(cmp.today.length, cmp.last.length)} set${Math.min(cmp.today.length, cmp.last.length) === 1 ? '' : 's'} beaten`
      : `${cmp.last.length} set${cmp.last.length === 1 ? '' : 's'} · best ${_fmtNum(best.weight)} × ${_esc(best.reps)}`;
    const nextLast = cmp.last[next];
    const beat = nextLast && !boMoved ? _beatGoal(name, username, nextLast, unit) : null;
    const goal = boMoved
      ? `<div class="lsc-goal">Set ${next + 1} · back-off: <b>${_fmtNum(bo.weight)} ${_esc(unit)} × ${_esc(bo.reps)}+</b> — from today's ${_fmtNum(bo.top.weight)} ${_esc(unit)} top set (last time ${_fmtNum(nextLast.weight)} × ${_esc(nextLast.reps)})</div>`
      : nextLast
      ? (beat.addWeight
        ? `<div class="lsc-goal">Set ${next + 1}: top of the range at <b>${_fmtNum(nextLast.weight)} ${_esc(unit)} × ${_esc(nextLast.reps)}</b> — add weight: <b>${_fmtNum(beat.weight)} ${_esc(unit)} × ${_esc(beat.reps)}</b></div>`
        : `<div class="lsc-goal">Set ${next + 1}: beat <b>${_fmtNum(nextLast.weight)} ${_esc(unit)} × ${_esc(nextLast.reps)}</b> — ${_esc(beat.reps)} reps, or more weight</div>`)
      : (cmp.today.length >= cmp.last.length ? `<div class="lsc-goal lsc-goal--done">All ${cmp.last.length} sets from last time done${cmp.today.length > cmp.last.length ? ` · +${cmp.today.length - cmp.last.length} extra` : ''}</div>` : '');

    el.innerHTML = `
      <div class="lsc-head">
        <span class="lsc-kicker">Last time · ${_esc(_relativeDate(cmp.date))}</span>
        <span class="lsc-status">${status}</span>
      </div>
      <div class="lsc-cols"><span></span><span>Last time (${_esc(unit)})</span><span>Today</span></div>
      ${body.join('')}
      ${goal}`;
    el.hidden = false;
  }

  function _plural(n, word) { return `${_fmtNum(n)} ${word}${Number(n) === 1 ? '' : 's'}`; }

  function renderOverloadTip(recommendation, session) {
    const { bestSet, setCount, date, unit: sessionUnit } = session;
    const unit = recommendation.unit || sessionUnit || 'kg';
    const next = recommendation.topSet || recommendation.sets[0] || {};
    const range = Array.isArray(recommendation.repRange) ? recommendation.repRange : null;
    const rangeTxt = range ? (range[0] === range[1] ? `${range[0]}` : `${range[0]}–${range[1]}`) : '';
    const sets = `${_fmtNum(next.weight)} ${_esc(unit)} × ${_fmtNum(next.reps)}`;
    const topWord = recommendation.hasTaggedTop ? 'Top set ' : '';

    let main, label, why, warn = false;
    switch (recommendation.strategy) {
      case 'increase':
        main = `${topWord}${sets}`;
        label = 'Add weight';
        why = recommendation.effort === 'way-easier' ? 'last time was too easy' : `top of ${rangeTxt} reps hit`;
        break;
      case 'increase-reps':
        main = `${topWord}${sets}`;
        label = 'Add a rep';
        why = `add weight at ${range ? range[1] : 'the top of the range'} reps`;
        break;
      case 'maxed-out':
        main = `${topWord}${sets}`;
        label = 'Maxed out';
        why = 'no more weight on this machine';
        break;
      case 'repeat':
        main = `Repeat ${sets}`;
        label = 'Repeat';
        why = 'harder than planned or reps missed';
        warn = true;
        break;
      case 'deload':
        main = `Deload ~${_fmtNum(next.weight)} ${_esc(unit)}`;
        label = 'Stalled';
        why = '2 sessions without progress · 5–7 days lighter';
        warn = true;
        break;
      default:
        main = `Keep ${sets}`;
        label = 'Hold steady';
        why = _plural(Math.max(0, Number(recommendation.basedOnSessions) || 0), 'session');
    }
    const boSet = (recommendation.sets || []).find(s => s.setType === 'backoff');
    if (boSet && recommendation.strategy !== 'deload') why += ` · back-offs ~${_fmtNum(boSet.weight)} ${_esc(unit)}`;
    if (recommendation.effort === 'unknown') why += ' · log reps left';

    const ctx = typeof window.getSessionContext === 'function' ? window.getSessionContext() : null;
    const gymLabel = ctx && ctx.altGym ? String(ctx.gymName || '').trim() : '';
    const last = `${setCount}×${_esc(bestSet.reps)} @ ${_esc(bestSet.weight)} ${_esc(sessionUnit || unit)} · ${_esc(_relativeDate(date))}${gymLabel ? ' · ' + _esc(gymLabel) : ''}`;
    const canUse = true;

    return `
      <div class="exb-last">Last: ${last}</div>
      <div class="exb-rule"></div>
      <div class="exb-tip${warn ? ' is-warn' : ''}">
        <div class="exb-txt">
          <div class="exb-main">${main}</div>
          <div class="exb-why"><b>${_esc(label)}</b> · ${_esc(why)}</div>
        </div>
        ${canUse ? '<button class="exb-use" type="button" onclick="applyOverloadSuggestion()">Use</button>' : ''}
        <button class="exb-x" type="button" aria-label="Hide suggestion" onclick="dismissOverloadHint()">✕</button>
      </div>
    `;
  }

  function _todayKey() {
    const input = document.getElementById('entryDate');
    if (typeof window.resolveEntryDate === 'function') return window.resolveEntryDate(input);
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** Between-set tip: what to load on the next set of today's exercise. */
  function renderNextSetTip(rec, exerciseName, workouts) {
    const unit = rec.unit || 'kg';
    const range = rec.repRange || [rec.reps, rec.reps];
    const rangeTxt = range[0] === range[1] ? `${range[0]}` : `${range[0]}–${range[1]}`;
    const label = rec.kind === 'backoff' ? 'Back-off' : 'Next set';
    // Sets done today, across every workout of the day; a loaded plan's
    // sets count once ticked.
    const key = exerciseName.toLowerCase();
    const done = workouts.filter(w => w && w.date === _todayKey() && Array.isArray(w.log)).reduce((n, w) => {
      const planned = _isPlanned(w);
      return n + w.log.filter(e => (e.exercise || '').trim().toLowerCase() === key).reduce((m, e) => {
        const reps = Array.isArray(e.repsArray) ? e.repsArray : [];
        const doneArr = Array.isArray(e.completedArray) ? e.completedArray : [];
        return m + (planned ? reps.filter((_, i) => doneArr[i]).length : reps.length);
      }, 0);
    }, 0);
    return `
      <div class="exb-last">This session: ${_plural(done, 'set')} · rest ${_esc(rec.restLabel || '')}</div>
      <div class="exb-rule"></div>
      <div class="exb-tip${rec.warn ? ' is-warn' : ''}">
        <div class="exb-txt">
          <div class="exb-main">${_fmtNum(rec.weight)} ${_esc(unit)} × ${_esc(rangeTxt)}</div>
          <div class="exb-why"><b>${_esc(label)}</b> · ${_esc(rec.message)}</div>
        </div>
        <button class="exb-use" type="button" onclick="applyOverloadSuggestion()">Use</button>
        <button class="exb-x" type="button" aria-label="Hide suggestion" onclick="dismissOverloadHint()">✕</button>
      </div>
    `;
  }

  /** "Use": put the suggested weight/reps into the set rows (and Quick Log). */
  function applyOverloadSuggestion() {
    const rec = _shownRec;
    if (!rec || !Array.isArray(rec.sets) || !rec.sets.length) return;
    const rows = document.querySelectorAll('#setInputsContainer .set-input-row').length || 1;
    for (let i = 0; i < rows; i++) {
      const set = rec.sets[i] || rec.sets[rec.sets.length - 1];
      const w = document.getElementById(`weight_${i}`);
      const r = document.getElementById(`reps_${i}`);
      if (w && set.weight != null) w.value = set.weight;
      if (r && set.reps != null) r.value = set.reps;
    }
    if (typeof window.syncQuickLogFromRow0 === 'function') window.syncQuickLogFromRow0();
    // Carry the set's role (Top / Back-off) onto the Quick Log pills.
    const role = rec.kind === 'next-set' ? rec.setType : (rec.setType === 'top-set' ? 'top-set' : null);
    const pill = role === 'backoff' ? document.getElementById('qlBackoff') : role === 'top-set' ? document.getElementById('qlTopSet') : null;
    if (pill && !pill.checked && typeof window.toggleQuickLogSetRole === 'function') {
      pill.checked = true;
      window.toggleQuickLogSetRole(role === 'backoff' ? 'backoff' : 'top');
    }
    if (typeof window.updateAddButtonState === 'function') window.updateAddButtonState();
    dismissOverloadHint();
  }

  /** ✕: hide the tip for this exercise; the silver bubble goes back to a plain field. */
  function dismissOverloadHint() {
    const inputEl = document.getElementById('exercise');
    _dismissedFor = ((inputEl && inputEl.value) || '').trim().toLowerCase();
    const hintEl = document.getElementById('overloadHint');
    if (hintEl) _clearHint(hintEl);
  }

  function _relativeDate(dateStr) {
    if (!dateStr) return 'Last time';
    try {
      const d    = new Date(dateStr);
      const now  = new Date();
      const days = Math.round((now - d) / 86400000);
      if (days === 0) return 'Today';
      if (days === 1) return 'Yesterday';
      if (days < 7)   return `${days}d ago`;
      if (days < 30)  return `${Math.floor(days / 7)}w ago`;
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    } catch { return 'Last time'; }
  }

  /* ════════════════════════════════════════════════════════════
     2. WORKOUT HISTORY SEARCH
  ════════════════════════════════════════════════════════════ */

  /**
   * Search all workouts for entries matching `query`.
   * Returns array of { date, exercise, sets, bestSet, unit }.
   */
  function searchWorkoutHistory(query, username) {
    if (!query || !username) return [];
    const q        = query.toLowerCase().trim();
    const workouts = _loadAllWorkouts(username);
    const results  = [];

    for (let i = workouts.length - 1; i >= 0; i--) {
      const w   = workouts[i];
      const log = Array.isArray(w.log) ? w.log : [];

      for (const entry of log) {
        const name = (entry.exercise || entry.name || '').trim();
        if (!name.toLowerCase().includes(q)) continue;

        const repsArr    = Array.isArray(entry.repsArray)    ? entry.repsArray    : [];
        const weightsArr = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
        const unit       = entry.unit || 'kg';

        const sets = repsArr.map((r, idx) => ({
          reps:   Number(r)               || 0,
          weight: Number(weightsArr[idx]) || 0,
        })).filter(s => s.reps > 0);

        if (!sets.length) continue;

        const bestSet = sets.reduce((best, s) =>
          _e1rm(s.weight, s.reps) > _e1rm(best.weight, best.reps) ? s : best
        , sets[0]);

        results.push({ date: w.date || '', exercise: name, sets, bestSet, unit });

        // Cap at 60 results
        if (results.length >= 60) return results;
      }
    }
    return results;
  }

  /** Render results into #historyResults */
  function renderHistoryResults(query) {
    const host = document.getElementById('historyResults');
    if (!host) return;

    if (!query || query.trim().length < 2) {
      host.innerHTML = '<div class="history-empty">Type an exercise name to search your history.</div>';
      return;
    }

    const username = _user();
    if (!username) {
      host.innerHTML = '<div class="history-empty">Log in to search your history.</div>';
      return;
    }

    let results = searchWorkoutHistory(query, username);
    // Free accounts search the last 4 weeks (plan-limits.js).
    let hidden = 0;
    if (window.PlanLimits) {
      const clipped = window.PlanLimits.clipHistory(results, r => r.date);
      results = clipped.items;
      hidden = clipped.hidden;
    }
    const note = window.PlanLimits ? window.PlanLimits.historyNoteHtml(hidden) : '';

    if (!results.length) {
      host.innerHTML = `<div class="history-empty">No results for "<strong>${_esc(query)}</strong>"${hidden ? ' in the last 4 weeks' : ''}.</div>${note}`;
      return;
    }

    host.innerHTML = note;
    const list = document.createElement('div');
    list.className = 'history-results';

    results.forEach(r => {
      const card = document.createElement('div');
      card.className = 'history-result-card';

      const setsHTML = r.sets
        .map(s => `<span class="history-set-chip">${s.reps} × ${s.weight} ${r.unit}</span>`)
        .join('');

      card.innerHTML = `
        <div class="history-result-header">
          <span class="history-result-name">${_esc(r.exercise)}</span>
          <span class="history-result-date">${r.date}</span>
        </div>
        <div class="history-result-sets">${setsHTML}</div>
        <div class="history-result-best">
          Best: ${r.bestSet.weight} ${r.unit} × ${r.bestSet.reps} reps
          · Est. 1RM ${_e1rm(r.bestSet.weight, r.bestSet.reps)} ${r.unit}
        </div>
      `;
      list.appendChild(card);
    });

    host.appendChild(list);
  }

  /* ════════════════════════════════════════════════════════════
     3. WATER TRACKER
  ════════════════════════════════════════════════════════════ */

  const WATER_KEY    = 'waterTracker_v1';
  const WATER_CIRCUMFERENCE = 2 * Math.PI * 30; // r=30, viewBox 76×76

  function _loadWater() {
    try {
      const raw   = JSON.parse(localStorage.getItem(WATER_KEY)) || {};
      const today = new Date().toDateString();
      // Reset if it's a new day
      if (raw.date !== today) return { date: today, ml: 0, targetMl: raw.targetMl || 2500 };
      return raw;
    } catch {
      return { date: new Date().toDateString(), ml: 0, targetMl: 2500 };
    }
  }

  function _saveWater(data) {
    localStorage.setItem(WATER_KEY, JSON.stringify(data));
  }

  function _updateWaterUI() {
    const data    = _loadWater();
    const pct     = Math.min(data.ml / data.targetMl, 1);
    const offset  = WATER_CIRCUMFERENCE * (1 - pct);

    const valEl   = document.getElementById('waterMlVal');
    const fillEl  = document.getElementById('waterRingFill');
    const textEl  = document.getElementById('waterProgressText');
    const barEl   = document.getElementById('waterVisBar');

    if (valEl)  valEl.textContent  = data.ml;
    if (fillEl) fillEl.style.strokeDashoffset = offset;
    if (barEl)  barEl.style.width = `${Math.round(pct * 100)}%`;
    if (textEl) textEl.innerHTML   =
      `<strong>${data.ml}</strong> / ${data.targetMl} ml · ${Math.round(pct * 100)}%`;
  }

  window.addWater = function addWater(ml) {
    const data = _loadWater();
    data.ml    = Math.min(data.ml + ml, 9999);
    _saveWater(data);
    _updateWaterUI();
  };

  window.addWaterCustom = function addWaterCustom() {
    const inp = document.getElementById('waterCustomInput');
    const ml  = parseInt(inp?.value, 10);
    if (!ml || ml <= 0) return;
    addWater(ml);
    if (inp) inp.value = '';
  };

  window.resetWater = function resetWater() {
    const data = _loadWater();
    data.ml    = 0;
    _saveWater(data);
    _updateWaterUI();
  };

  window.setWaterTarget = function setWaterTarget() {
    const inp = document.getElementById('waterTargetInput');
    const ml  = parseInt(inp?.value, 10);
    if (!ml || ml < 100) return;
    const data       = _loadWater();
    data.targetMl    = ml;
    _saveWater(data);
    _updateWaterUI();
    // Hide edit row
    const row = document.getElementById('waterTargetRow');
    if (row) row.classList.remove('visible');
  };

  window.toggleWaterTargetEdit = function toggleWaterTargetEdit() {
    const row     = document.getElementById('waterTargetRow');
    const inp     = document.getElementById('waterTargetInput');
    if (!row) return;
    const showing = row.classList.toggle('visible');
    if (showing && inp) {
      inp.value = _loadWater().targetMl || 2500;
      inp.focus();
    }
  };

  /* ── Boot ─────────────────────────────────────────────────── */

  document.addEventListener('DOMContentLoaded', () => {

    /* ── Overload hint: listen on exercise input ── */
    setTimeout(() => {
      const exerciseInput = document.getElementById('exercise');
      if (exerciseInput) {
        // Debounced — only fires after 350ms pause
        let _hintTimer = null;
        // Switching gym changes which sessions count as "last time".
        document.addEventListener('tl:gym-changed', () => {
          clearTimeout(_hintTimer);
          _hintTimer = setTimeout(renderOverloadHint, 350);
        });
        exerciseInput.addEventListener('input', () => {
          clearTimeout(_hintTimer);
          _hintTimer = setTimeout(renderOverloadHint, 350);
        });
      }

      /* ── History search input ── */
      const searchInput = document.getElementById('historySearchInput');
      if (searchInput) {
        let _searchTimer = null;
        searchInput.addEventListener('input', e => {
          clearTimeout(_searchTimer);
          _searchTimer = setTimeout(() => renderHistoryResults(e.target.value), 300);
        });
        // Render empty state immediately
        renderHistoryResults('');
      }

      /* ── Water tracker initial paint ── */
      _updateWaterUI();

    }, 800);
  });

  /* ── Public API ───────────────────────────────────────────── */

  window.getLastExerciseSession  = getLastExerciseSession;
  window.renderOverloadHint      = renderOverloadHint;
  window.renderLastSessionCard   = renderLastSessionCard;
  window.getLastSessionComparison = getLastSessionComparison;
  window.getBackoffTarget        = getBackoffTarget;
  window.compareLastSessionSet   = compareSet;
  // A set ticked in a loaded session (set-complete.js) doesn't go through
  // quick log: refresh the card's Today column from the event too.
  document.addEventListener('tl:set-logged', () => setTimeout(() => { try { renderLastSessionCard(); } catch { /* optional */ } }, 0));
  window.applyOverloadSuggestion = applyOverloadSuggestion;
  window.dismissOverloadHint     = dismissOverloadHint;
  window.searchWorkoutHistory    = searchWorkoutHistory;
  window.renderHistoryResults    = renderHistoryResults;

})();
