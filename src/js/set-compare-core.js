/* =============================================================
   SET COMPARE — core (pure, tested: tests/setCompare.test.js)
   The "vs last time" chip under every logged set: how this set did
   against the same set last session ("↑ Load +2.5 kg", "↑ Reps +2",
   "= Same as last", "↓ Below last").

   Ticking a planned set (set-complete.js completeSet) and quick
   logging (js/app-main.js addLogEntry) call stampExercise() on the
   workouts they already have in memory. It writes entry.setCompare[si]
   (same length as repsArray; null = no chip) for every set of that
   exercise in that workout, and createSetRow draws chipsFor() it.

   Rules (same as the Overload Win card, overload-win.js):
    - Like for like only: sets compare with the last session at the same
      gym on the same machine (progressiveOverload.js isComparableEntry).
      An unnamed alt gym or unsaved alt machine compares with nothing.
    - No chip for a lift's first session.
    - Planned sessions: only ticked sets count, today and last time.
    - A back-off never compares with a top set (or the other way round).
    - No 'down' chip on a set the plan prescribed lower: a back-off, a
      deload, or a planned weight under last time's.
   ============================================================= */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SetCompareCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const SAME_KG = 0.01;
  const LB_PER_KG = 2.20462;
  const WARMUP = new Set(['warmup', 'warm-up']);

  // ── Helpers ────────────────────────────────────────────────────

  function _num(v) {
    const n = Number(v);
    return v !== null && v !== '' && v !== undefined && Number.isFinite(n) ? n : null;
  }

  /** Same formula as libraries.js _e1rm / addLogEntry's estimated1RM. */
  function e1rm(weight, reps) {
    if (weight == null || reps == null) return 0;
    return Number(weight) * (1 + Number(reps) / 30);
  }

  function roundQuarter(n) {
    return Math.round((Number(n) || 0) * 4) / 4;
  }

  function _name(s) {
    return String(s || '').trim().toLowerCase();
  }

  function _overload() {
    let mod = null;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { mod = require('../../progressiveOverload'); } catch { mod = null; }
    }
    const pick = name => (mod && mod[name]) || (root && root[name]);
    return { entryGymKey: pick('entryGymKey'), isComparableEntry: pick('isComparableEntry') };
  }

  function _gymKeyOf(entry, workout) {
    const fn = _overload().entryGymKey;
    if (typeof fn !== 'function') return '';
    try { return fn(entry, workout); } catch { return null; }
  }

  function _comparable(entry, workout, gymKey) {
    const fn = _overload().isComparableEntry;
    if (typeof fn !== 'function') return gymKey === '' || gymKey === undefined;
    try { return !!fn(entry, workout, gymKey); } catch { return false; }
  }

  function isPlanned(w) {
    const sc = root && root.SetComplete;
    if (sc && typeof sc.isPlannedWorkout === 'function') {
      try { return !!sc.isPlannedWorkout(w); } catch { /* fall through */ }
    }
    const meta = w && w.metadata;
    return !!(meta && (meta.planned === true || meta.source === 'program'));
  }

  function _role(type) {
    if (type === 'top-set') return 'top';
    if (type === 'backoff') return 'backoff';
    return 'work';
  }

  function _mismatch(a, b) {
    return (a === 'top' && b === 'backoff') || (a === 'backoff' && b === 'top');
  }

  function convert(weight, from, to) {
    const f = from === 'lb' ? 'lb' : 'kg';
    const t = to === 'lb' ? 'lb' : 'kg';
    if (f === t) return weight;
    return t === 'lb' ? weight * LB_PER_KG : weight / LB_PER_KG;
  }

  // ── Compare one set ────────────────────────────────────────────

  /**
   * today / last: { weight, reps } (or null). Returns
   *   { kind: 'load_up', delta } | { kind: 'reps_up', delta }
   *   | { kind: 'load_reps_up', loadDelta, repsDelta }
   *   | { kind: 'same' } | { kind: 'down' }, or null with nothing to compare.
   * Trading weight for reps is judged on e1RM: heavier with fewer reps is
   * load_up when e1RM holds, else down (and lighter with more reps is
   * reps_up when e1RM holds, else down).
   */
  function compareSet(today, last) {
    if (!today || !last) return null;
    const tw = _num(today.weight) ?? 0;
    const tr = _num(today.reps);
    const lw = _num(last.weight) ?? 0;
    const lr = _num(last.reps);
    if (tr === null || lr === null || !(tr > 0) || !(lr > 0)) return null;

    const dw = tw - lw;
    const dr = tr - lr;
    if (Math.abs(dw) <= SAME_KG) {
      if (dr > 0) return { kind: 'reps_up', delta: dr };
      if (dr === 0) return { kind: 'same' };
      return { kind: 'down' };
    }
    const holds = e1rm(tw, tr) >= e1rm(lw, lr) - 1e-9;
    if (dw > 0) {
      const delta = roundQuarter(dw);
      if (dr > 0) return { kind: 'load_reps_up', loadDelta: delta, repsDelta: dr };
      if (dr === 0 || holds) return { kind: 'load_up', delta };
      return { kind: 'down' };
    }
    // Lighter.
    if (dr > 0 && holds) return { kind: 'reps_up', delta: dr };
    return { kind: 'down' };
  }

  // ── Last time ──────────────────────────────────────────────────

  /** The sets that count in one entry: [{ weight, reps, type, setIndex }]. */
  function _countedSets(entry, planned) {
    const reps = Array.isArray(entry && entry.repsArray) ? entry.repsArray : [];
    const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
    const types = Array.isArray(entry.setTypeArray) ? entry.setTypeArray : [];
    const done = Array.isArray(entry.completedArray) ? entry.completedArray : [];
    const skipped = Array.isArray(entry.skippedArray) ? entry.skippedArray : [];
    const out = [];
    reps.forEach((r, i) => {
      const type = types[i] || 'standard';
      if (WARMUP.has(type) || skipped[i]) return;
      if (planned && !done[i]) return;
      const n = _num(r);
      if (!(n > 0)) return;
      out.push({ weight: _num(weights[i]) ?? 0, reps: n, type, setIndex: i });
    });
    return out;
  }

  /**
   * Last comparable session of `exerciseName` before workouts[workoutIndex]:
   * { date, unit, sets, entries } or null. Sessions on the same date as
   * today don't count; the latest earlier date wins.
   */
  function lastSessionFor(exerciseName, workouts, workoutIndex, gymKey) {
    const list = Array.isArray(workouts) ? workouts : [];
    const today = list[workoutIndex];
    const name = _name(exerciseName);
    if (!name || gymKey === null) return null;
    const todayDate = today && typeof today.date === 'string' ? today.date : null;
    const found = [];
    list.forEach((w, wi) => {
      if (!w || wi === workoutIndex || !Array.isArray(w.log)) return;
      if (todayDate && !(typeof w.date === 'string' && w.date < todayDate)) return;
      const planned = isPlanned(w);
      const entries = w.log.filter(e => e && _name(e.exercise) === name && _comparable(e, w, gymKey || ''));
      const sets = [];
      entries.forEach(e => sets.push(..._countedSets(e, planned).map(s => Object.assign(s, { unit: e.unit || 'kg' }))));
      if (sets.length) found.push({ date: String(w.date || ''), sets, entries });
    });
    if (!found.length) return null;
    const date = found.reduce((d, f) => (f.date > d ? f.date : d), found[0].date);
    const same = found.filter(f => f.date === date); // index order
    const sets = [].concat(...same.map(f => f.sets));
    return { date, sets, entries: [].concat(...same.map(f => f.entries)), unit: sets[sets.length - 1].unit };
  }

  /**
   * The set to compare with: last session's set at the same position,
   * skipping back-off vs top-set mismatches; past the end of last session,
   * its last working set. opts: { gymKey, type, roleIndex }.
   * Returns { weight, reps, unit, type } or null.
   */
  function pickLastSet(lastSets, setIndex, type, roleIndex) {
    const sets = Array.isArray(lastSets) ? lastSets : [];
    if (!sets.length) return null;
    const role = _role(type);
    const cand = sets[setIndex] || sets[sets.length - 1];
    if (cand && !_mismatch(role, _role(cand.type))) return cand;
    const same = sets.filter(s => _role(s.type) === role);
    if (!same.length) return null;
    return same[Math.min(roleIndex || 0, same.length - 1)];
  }

  function lastSetFor(exerciseName, setIndex, workouts, workoutIndex, opts) {
    const o = opts || {};
    const list = Array.isArray(workouts) ? workouts : [];
    let gymKey = o.gymKey;
    if (gymKey === undefined) {
      const today = list[workoutIndex];
      const entry = today && Array.isArray(today.log) ? today.log.find(e => e && _name(e.exercise) === _name(exerciseName)) : null;
      gymKey = entry ? _gymKeyOf(entry, today) : '';
    }
    const session = lastSessionFor(exerciseName, list, workoutIndex, gymKey);
    if (!session) return null;
    const s = pickLastSet(session.sets, setIndex, o.type || 'standard', o.roleIndex || 0);
    return s ? { weight: s.weight, reps: s.reps, unit: s.unit || session.unit || 'kg', type: s.type } : null;
  }

  // ── Stamp a workout's sets ─────────────────────────────────────

  function _isDeloadWorkout(w) {
    const meta = (w && w.metadata) || {};
    if (meta.deload === true) return true;
    return /deload/i.test(String(meta.phase || '')) || /deload/i.test(String((w && w.title) || ''));
  }

  /** The plan asked for less than last time on this set. */
  function _plannedLower(entry, workout, si, lastSession, lastSet) {
    const type = (entry.setTypeArray && entry.setTypeArray[si]) || 'standard';
    if (type === 'backoff') return true;
    if (entry.plannedLighter || entry.deload) return true;
    if (_isDeloadWorkout(workout)) return true;
    const planned = Array.isArray(entry.plannedWeightsArray) ? _num(entry.plannedWeightsArray[si]) : null;
    if (planned !== null && lastSet && planned < convert(lastSet.weight, lastSet.unit, entry.unit || 'kg') - SAME_KG) return true;
    // Last session's advice for this one was a deload.
    const lastEntries = (lastSession && lastSession.entries) || [];
    return lastEntries.some(e => e && e.nextSessionRecommendation && e.nextSessionRecommendation.strategy === 'deload');
  }

  /**
   * Work out entry.setCompare for every set of `exerciseName` in
   * workouts[workoutIndex]. Mutates the entries. Never throws.
   */
  function stampExercise(workouts, workoutIndex, exerciseName) {
    try {
      const list = Array.isArray(workouts) ? workouts : [];
      const workout = list[workoutIndex];
      const name = _name(exerciseName);
      if (!workout || !Array.isArray(workout.log) || !name) return;
      const planned = isPlanned(workout);
      const entries = workout.log.filter(e => e && _name(e.exercise) === name);
      if (!entries.length) return;

      const sessions = new Map();
      const sessionFor = key => {
        if (!sessions.has(key)) sessions.set(key, lastSessionFor(name, list, workoutIndex, key));
        return sessions.get(key);
      };

      let position = 0;
      const roleCount = { top: 0, backoff: 0, work: 0 };
      entries.forEach(entry => {
        const reps = Array.isArray(entry.repsArray) ? entry.repsArray : [];
        const types = Array.isArray(entry.setTypeArray) ? entry.setTypeArray : [];
        const done = Array.isArray(entry.completedArray) ? entry.completedArray : [];
        const skipped = Array.isArray(entry.skippedArray) ? entry.skippedArray : [];
        const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
        const unit = entry.unit || 'kg';
        const gymKey = _gymKeyOf(entry, workout);
        const out = reps.map(() => null);
        reps.forEach((r, si) => {
          const type = types[si] || 'standard';
          if (WARMUP.has(type)) return;
          const pos = position++;
          const role = _role(type);
          const roleIndex = roleCount[role]++;
          if (skipped[si] || (planned && !done[si]) || gymKey === null) return;
          const session = sessionFor(gymKey);
          if (!session) return;
          const last = pickLastSet(session.sets, pos, type, roleIndex);
          if (!last) return;
          const lastInUnit = { weight: convert(last.weight, last.unit || session.unit, unit), reps: last.reps };
          const cmp = compareSet({ weight: weights[si], reps: r }, lastInUnit);
          if (!cmp) return;
          if (cmp.kind === 'down' && _plannedLower(entry, workout, si, session, last)) return;
          out[si] = Object.assign({ unit }, cmp);
        });
        entry.setCompare = out;
      });
    } catch {
      /* fail-silent: no chip, logging carries on */
    }
  }

  // ── Display ────────────────────────────────────────────────────

  function _fmt(n) {
    const r = roundQuarter(n);
    return String(Number.isInteger(r) ? r : Number(r.toFixed(2)));
  }

  /** Chips for a stored compare: [{ tone: 'up'|'same'|'down', text }]. */
  function chipsFor(cmp, unit) {
    if (!cmp || typeof cmp !== 'object') return [];
    const u = cmp.unit || unit || 'kg';
    switch (cmp.kind) {
      case 'load_up': return [{ tone: 'up', text: `↑ Load +${_fmt(cmp.delta)} ${u}` }];
      case 'reps_up': return [{ tone: 'up', text: `↑ Reps +${cmp.delta}` }];
      case 'load_reps_up': return [
        { tone: 'up', text: `↑ Load +${_fmt(cmp.loadDelta)} ${u}` },
        { tone: 'up', text: `↑ Reps +${cmp.repsDelta}` },
      ];
      case 'same': return [{ tone: 'same', text: '= Same as last' }];
      case 'down': return [{ tone: 'down', text: '↓ Below last' }];
      default: return [];
    }
  }

  /** Did this set beat last time (for "sets beaten" counts)? */
  function isUp(cmp) {
    return !!cmp && (cmp.kind === 'load_up' || cmp.kind === 'reps_up' || cmp.kind === 'load_reps_up');
  }

  return {
    compareSet, lastSetFor, lastSessionFor, pickLastSet, stampExercise, chipsFor, isUp,
    e1rm, roundQuarter, convert,
  };
});
