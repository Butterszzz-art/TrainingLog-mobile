/* =============================================================
   WORKOUT SUMMARY — core (pure, tested: tests/workoutSummary.test.js)
   What the "Workout complete" sheet (workout-summary.js) shows when a
   lifter finishes: today against last time.

   buildWorkoutSummary(today, history, opts) → {
     title, durationMin, lastDate, lastWeekday,
     volume, lastVolume, volumeDeltaPct,
     setsBeaten, setsCompared,     // from the set chips (set-compare-core.js)
     prs: [{ exercise, weight, reps }],
     exercises: [{ name, unit, topSet, lastTopSet, tag }]
   }
   tag: 'pr' | 'load_up' | 'reps_up' | 'same' | 'down' | 'first'

   "Last time" is the last earlier session with the same title or program
   day, else the one that shares the most exercises. Planned sessions
   count ticked sets only.
   ============================================================= */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.WorkoutSummaryCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const WARMUP = new Set(['warmup', 'warm-up']);

  function _req(path) {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require(path); } catch { return null; }
    }
    return null;
  }

  function _deps(opts) {
    const o = opts || {};
    const po = _req('../../progressiveOverload') || {};
    const vol = _req('../../calculateWorkoutVolume') || {};
    const sc = (root && root.SetComplete) || _req('./set-complete') || {};
    const cmp = (root && root.SetCompareCore) || _req('./set-compare-core') || {};
    return {
      volume: o.calculateWorkoutVolume || (root && root.calculateWorkoutVolume) || vol.calculateWorkoutVolume,
      topSetOf: o.topSetOf || (root && root.overloadTopSetOf) || po.topSetOf,
      isComparableEntry: o.isComparableEntry || (root && root.isComparableEntry) || po.isComparableEntry,
      entryGymKey: (root && root.entryGymKey) || po.entryGymKey,
      isPlanned: o.isPlannedWorkout || sc.isPlannedWorkout || (w => !!(w && w.metadata && (w.metadata.planned === true || w.metadata.source === 'program'))),
      completedView: o.completedView || sc.completedView,
      compareSet: cmp.compareSet,
      isUp: cmp.isUp || (c => !!c && /_up$/.test(c.kind)),
    };
  }

  function _name(s) {
    return String(s || '').trim().toLowerCase();
  }

  function _num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  /** The workout with only the sets that count (ticked, for a planned one). */
  function countedView(w, d) {
    if (!w) return w;
    if (d.isPlanned(w) && typeof d.completedView === 'function') return d.completedView(w);
    return w;
  }

  function _titleKey(w) {
    const meta = (w && w.metadata) || {};
    const t = meta.programDay || meta.sessionName || meta.templateName || (w && w.title) || '';
    const key = _name(t);
    return /^workout on /.test(key) ? '' : key;
  }

  function _exerciseNames(w) {
    const out = new Set();
    (w && Array.isArray(w.log) ? w.log : []).forEach(e => {
      if (e && _name(e.exercise) && Array.isArray(e.repsArray) && e.repsArray.length) out.add(_name(e.exercise));
    });
    return out;
  }

  /** The session to compare with, or null. */
  function pickLastSession(today, history, d) {
    const date = String((today && today.date) || '');
    const past = (Array.isArray(history) ? history : [])
      .filter(w => w && w !== today && typeof w.date === 'string' && (!date || w.date < date))
      .map(w => countedView(w, d))
      .filter(w => w && _exerciseNames(w).size);
    if (!past.length) return null;
    const latestFirst = past.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const key = _titleKey(today);
    if (key) {
      const same = latestFirst.find(w => _titleKey(w) === key);
      if (same) return same;
    }
    const mine = _exerciseNames(countedView(today, d));
    let best = null;
    let bestShared = 0;
    latestFirst.forEach(w => {
      let shared = 0;
      _exerciseNames(w).forEach(n => { if (mine.has(n)) shared++; });
      if (shared > bestShared) { best = w; bestShared = shared; }
    });
    return best;
  }

  function _setsOf(entries) {
    const sets = [];
    entries.forEach(e => {
      const reps = Array.isArray(e.repsArray) ? e.repsArray : [];
      const weights = Array.isArray(e.weightsArray) ? e.weightsArray : [];
      const types = Array.isArray(e.setTypeArray) ? e.setTypeArray : [];
      const skipped = Array.isArray(e.skippedArray) ? e.skippedArray : [];
      reps.forEach((r, i) => {
        const type = types[i] || 'standard';
        if (WARMUP.has(type) || skipped[i] || !(_num(r) > 0)) return;
        sets.push({ weight: _num(weights[i]), reps: _num(r), type });
      });
    });
    return sets;
  }

  function _top(sets, d) {
    if (!sets.length) return null;
    const t = typeof d.topSetOf === 'function' ? d.topSetOf(sets) : sets[0];
    return t ? { weight: t.weight, reps: t.reps } : null;
  }

  /** PRs pr-tracker.js recorded on `date` for lifts in this session. */
  function prsFrom(board, names, date) {
    const out = [];
    if (!board || typeof board !== 'object' || !date) return out;
    const byName = new Map(Object.keys(board).map(k => [_name(k), k]));
    names.forEach(n => {
      const key = byName.get(_name(n));
      const pr = key ? board[key] : null;
      if (!pr) return;
      if (pr.weightDate === date && pr.weight > 0) out.push({ exercise: n, weight: pr.weight, reps: pr.weightReps || null });
      else if (pr.e1rmDate === date && pr.e1rmWeight > 0) out.push({ exercise: n, weight: pr.e1rmWeight, reps: pr.e1rmReps || null });
    });
    return out;
  }

  function _weekday(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m) return '';
    return WEEKDAYS[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
  }

  function _tag(top, lastTop, isPR, d) {
    if (isPR) return 'pr';
    if (!lastTop) return 'first';
    const c = typeof d.compareSet === 'function' ? d.compareSet(top, lastTop) : null;
    if (!c) return 'same';
    if (c.kind === 'load_up' || c.kind === 'load_reps_up') return 'load_up';
    return c.kind; // reps_up | same | down
  }

  function buildWorkoutSummary(today, history, opts) {
    const o = opts || {};
    const d = _deps(o);
    if (!today || !Array.isArray(today.log)) return null;
    const view = countedView(today, d);
    const date = String(today.date || '');
    const meta = today.metadata || {};
    const title = String(today.title || meta.programDay || meta.sessionName || 'Workout').trim();
    const durationRaw = o.durationMin != null ? o.durationMin : today.durationMin;
    const durationMin = Number.isFinite(Number(durationRaw)) && durationRaw !== null && durationRaw !== '' ? Math.round(Number(durationRaw)) : null;

    const last = pickLastSession(today, history, d);
    const vol = w => (typeof d.volume === 'function' ? Math.round(_num(d.volume(w))) : 0);
    const volume = vol(view);
    const lastVolume = last ? vol(last) : null;
    const volumeDeltaPct = lastVolume > 0 ? Math.round(((volume - lastVolume) / lastVolume) * 100) : null;

    // Sets beaten: the chips stamped on today's sets (ticked ones only).
    let setsBeaten = 0;
    let setsCompared = 0;
    const planned = d.isPlanned(today);
    today.log.forEach(e => {
      const cmp = e && Array.isArray(e.setCompare) ? e.setCompare : [];
      const done = Array.isArray(e && e.completedArray) ? e.completedArray : [];
      cmp.forEach((c, i) => {
        if (!c || (planned && !done[i])) return;
        setsCompared++;
        if (d.isUp(c)) setsBeaten++;
      });
    });

    // Exercises, in the order they were done.
    const order = [];
    const byName = new Map();
    (view.log || []).forEach(e => {
      const n = _name(e && e.exercise);
      if (!n) return;
      if (!byName.has(n)) { byName.set(n, []); order.push(String(e.exercise).trim()); }
      byName.get(n).push(e);
    });
    const prs = prsFrom(o.prBoard, order, date);
    const prNames = new Set(prs.map(p => _name(p.exercise)));

    const exercises = [];
    order.forEach(name => {
      const entries = byName.get(_name(name));
      const sets = _setsOf(entries);
      const topSet = _top(sets, d);
      if (!topSet) return;
      const unit = (entries[0] && entries[0].unit) || 'kg';
      // Last time on the same gym / machine (like the chips).
      const gymKey = typeof d.entryGymKey === 'function' ? d.entryGymKey(entries[0], today) : '';
      const lastEntries = last && gymKey !== null
        ? last.log.filter(e => e && _name(e.exercise) === _name(name)
          && (typeof d.isComparableEntry !== 'function' || d.isComparableEntry(e, last, gymKey || '')))
        : [];
      const lastTopSet = _top(_setsOf(lastEntries), d);
      exercises.push({ name, unit, topSet, lastTopSet, tag: _tag(topSet, lastTopSet, prNames.has(_name(name)), d) });
    });

    return {
      title,
      date,
      durationMin,
      lastDate: last ? last.date : null,
      lastWeekday: last ? _weekday(last.date) : '',
      volume,
      lastVolume,
      volumeDeltaPct,
      setsBeaten,
      setsCompared,
      prs,
      exercises,
      first: !last,
    };
  }

  return { buildWorkoutSummary, pickLastSession: (t, h, o) => pickLastSession(t, h, _deps(o)), prsFrom };
});
