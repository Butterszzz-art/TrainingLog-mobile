/* =============================================================
   LIFT HISTORY — core (pure, tested: tests/liftHistory.test.js)
   Progress → Exercise, readable at a glance: one row per session with
   its top set, the coach's target if there was one, and tags against
   the session before it on the same gym / machine.

   sessionsFor(name, workouts) → newest first:
     [{ date, unit, gymKey, topSet: {weight, reps},
        target: {weight, repsMin, repsMax} | null, tags: [], deload }]
     tags: 'load_up' | 'reps_up' (both can show) | 'same' | 'down'
   summary(name, workouts) → { bestSet, bestE1rm, firstTopSet,
     latestTopSet, sinceFirstKg, sessionCount, firstDate, unit }
   allLifts(workouts) → every lift with its best set and gain since
     its first session, biggest gain first.

   Planned sessions count ticked sets only. Warm-ups and skipped sets
   never count. e1RM is libraries.js _e1rm.
   ============================================================= */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LiftHistoryCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const SAME = 0.01;
  const WARMUP = new Set(['warmup', 'warm-up']);
  const LB_PER_KG = 2.20462;

  function _req(path) {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require(path); } catch { return null; }
    }
    return null;
  }

  let _po = null;
  function _overload() {
    if (_po) return _po;
    const mod = _req('../../progressiveOverload') || {};
    _po = {
      entryGymKey: (root && root.entryGymKey) || mod.entryGymKey,
      topSetOf: (root && root.overloadTopSetOf) || mod.topSetOf,
    };
    return _po;
  }

  /** libraries.js _e1rm (exported there as libraryE1rm / e1rm). */
  function e1rm(weight, reps) {
    const lib = (root && root.libraryE1rm) || null;
    if (typeof lib === 'function') return lib(weight, reps);
    if (weight == null || reps == null) return 0;
    return Number(weight) * (1 + Number(reps) / 30);
  }

  function _name(s) {
    return String(s || '').trim().toLowerCase();
  }

  function _num(v) {
    const n = Number(v);
    return v !== null && v !== '' && v !== undefined && Number.isFinite(n) ? n : null;
  }

  function _round(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  function _convert(weight, from, to) {
    if ((from || 'kg') === (to || 'kg')) return weight;
    return to === 'lb' ? weight * LB_PER_KG : weight / LB_PER_KG;
  }

  function _isPlanned(w) {
    const sc = root && root.SetComplete;
    if (sc && typeof sc.isPlannedWorkout === 'function') {
      try { return !!sc.isPlannedWorkout(w); } catch { /* fall through */ }
    }
    const meta = w && w.metadata;
    return !!(meta && (meta.planned === true || meta.source === 'program'));
  }

  function _gymKey(entry, workout) {
    const fn = _overload().entryGymKey;
    if (typeof fn !== 'function') return '';
    try { return fn(entry, workout); } catch { return null; }
  }

  /** "8-10" → { repsMin: 8, repsMax: 10 }; "8" → 8 / 8. */
  function parseRange(range) {
    const s = String(range == null ? '' : range).trim();
    const m = /^(\d+)\s*(?:[-–]\s*(\d+))?$/.exec(s);
    if (!m) return null;
    const lo = Number(m[1]);
    const hi = m[2] ? Number(m[2]) : lo;
    if (!(lo > 0)) return null;
    return { repsMin: Math.min(lo, hi), repsMax: Math.max(lo, hi) };
  }

  /**
   * What the plan / coach asked for on this lift that day, or null:
   * the program's rep range and planned weight (session-queue.js
   * repRange / plannedWeightsArray), else the log form's target weight and
   * reps (goal / repGoal).
   */
  function targetFor(entries) {
    let weight = null;
    let reps = null;
    entries.forEach(e => {
      const range = parseRange(e.repRange);
      if (range && !reps) reps = range;
      if (Array.isArray(e.plannedWeightsArray)) {
        const types = Array.isArray(e.setTypeArray) ? e.setTypeArray : [];
        e.plannedWeightsArray.forEach((w, i) => {
          const n = _num(w);
          if (n > 0 && types[i] !== 'backoff' && (weight === null || n > weight)) weight = n;
        });
      }
      const goal = _num(e.goal);
      if (weight === null && goal > 0) weight = goal;
      const repGoal = _num(e.repGoal);
      if (!reps && repGoal > 0) reps = { repsMin: repGoal, repsMax: repGoal };
    });
    if (weight === null && !reps) return null;
    return { weight, repsMin: reps ? reps.repsMin : null, repsMax: reps ? reps.repsMax : null };
  }

  function _sets(entry, planned) {
    const reps = Array.isArray(entry.repsArray) ? entry.repsArray : [];
    const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
    const types = Array.isArray(entry.setTypeArray) ? entry.setTypeArray : [];
    const done = Array.isArray(entry.completedArray) ? entry.completedArray : [];
    const skipped = Array.isArray(entry.skippedArray) ? entry.skippedArray : [];
    const out = [];
    reps.forEach((r, i) => {
      const type = types[i] || 'standard';
      if (WARMUP.has(type) || skipped[i] || (planned && !done[i])) return;
      const n = _num(r);
      if (!(n > 0)) return;
      out.push({ weight: _num(weights[i]) || 0, reps: n, type });
    });
    return out;
  }

  function _top(sets) {
    if (!sets.length) return null;
    const fn = _overload().topSetOf;
    const t = typeof fn === 'function' ? fn(sets) : sets.reduce((b, s) => (!b || s.weight > b.weight ? s : b), null);
    return t ? { weight: t.weight, reps: t.reps } : null;
  }

  function _isDeload(entries, workout) {
    const meta = (workout && workout.metadata) || {};
    if (meta.deload === true || /deload/i.test(String(meta.phase || ''))) return true;
    return entries.some(e => e.plannedLighter || e.deload);
  }

  /** Tags for `cur` against `prev` (same gym / machine). */
  function tagsFor(cur, prev) {
    if (!cur || !prev) return [];
    const dw = cur.weight - prev.weight;
    const dr = cur.reps - prev.reps;
    const tags = [];
    if (dw > SAME) tags.push('load_up');
    if (dr > 0 && dw >= -SAME) tags.push('reps_up');
    if (tags.length) return tags;
    if (Math.abs(dw) <= SAME && dr === 0) return ['same'];
    return ['down'];
  }

  /** Raw sessions oldest first: one per date + gym key. */
  function _collect(exerciseName, workouts) {
    const name = _name(exerciseName);
    const byKey = new Map();
    (Array.isArray(workouts) ? workouts : []).forEach(w => {
      if (!w || typeof w.date !== 'string' || !Array.isArray(w.log)) return;
      const planned = _isPlanned(w);
      w.log.forEach(e => {
        if (!e || _name(e.exercise) !== name) return;
        const sets = _sets(e, planned);
        if (!sets.length) return;
        const gymKey = _gymKey(e, w);
        const k = `${w.date.slice(0, 10)}|${gymKey === null ? '\u0000' : gymKey}`;
        if (!byKey.has(k)) byKey.set(k, { date: w.date.slice(0, 10), gymKey, unit: e.unit || 'kg', sets: [], entries: [], workout: w });
        const s = byKey.get(k);
        s.sets.push(...sets);
        s.entries.push(e);
      });
    });
    return Array.from(byKey.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  function sessionsFor(exerciseName, workouts) {
    const raw = _collect(exerciseName, workouts);
    const lastByGym = new Map();
    const rows = raw.map(s => {
      const topSet = _top(s.sets);
      let tags = [];
      if (s.gymKey !== null && topSet) {
        const prev = lastByGym.get(s.gymKey);
        if (prev) {
          const prevTop = { weight: _convert(prev.topSet.weight, prev.unit, s.unit), reps: prev.topSet.reps };
          tags = tagsFor(topSet, prevTop);
        }
      }
      const row = {
        date: s.date,
        unit: s.unit,
        gymKey: s.gymKey,
        topSet,
        target: targetFor(s.entries),
        tags,
        deload: _isDeload(s.entries, s.workout),
      };
      if (s.gymKey !== null && topSet) lastByGym.set(s.gymKey, row);
      return row;
    });
    return rows.reverse();
  }

  function summary(exerciseName, workouts) {
    const rows = sessionsFor(exerciseName, workouts).slice().reverse(); // oldest first
    const raw = _collect(exerciseName, workouts);
    if (!rows.length) {
      return { bestSet: null, bestE1rm: 0, firstTopSet: null, latestTopSet: null, sinceFirstKg: null, sessionCount: 0, firstDate: null, unit: 'kg' };
    }
    const unit = rows[rows.length - 1].unit || 'kg';
    // Best set by e1RM, usual gym and machine only (like PRs), else anywhere.
    const usual = raw.filter(s => s.gymKey === '');
    const pool = usual.length ? usual : raw;
    let bestSet = null;
    let bestE1rm = 0;
    pool.forEach(s => s.sets.forEach(set => {
      const w = _convert(set.weight, s.unit, unit);
      const e = e1rm(w, set.reps);
      if (e > bestE1rm) { bestE1rm = e; bestSet = { weight: _round(w), reps: set.reps }; }
    }));
    // Since first: latest top set vs the first, on the usual gym when it has
    // two sessions or more.
    const usualRows = rows.filter(r => r.gymKey === '' && r.topSet);
    const track = usualRows.length ? usualRows : rows.filter(r => r.topSet);
    const first = track[0];
    const latest = track[track.length - 1];
    const sinceFirstKg = track.length > 1
      ? _round(_convert(latest.topSet.weight, latest.unit, unit) - _convert(first.topSet.weight, first.unit, unit))
      : null;
    return {
      bestSet,
      bestE1rm: Math.round(bestE1rm * 10) / 10,
      firstTopSet: first ? first.topSet : null,
      latestTopSet: latest ? latest.topSet : null,
      sinceFirstKg,
      sessionCount: rows.length,
      firstDate: rows[0].date,
      unit,
    };
  }

  function allLifts(workouts) {
    const names = new Map();
    (Array.isArray(workouts) ? workouts : []).forEach(w => (w && Array.isArray(w.log) ? w.log : []).forEach(e => {
      const n = _name(e && e.exercise);
      if (n && !names.has(n)) names.set(n, String(e.exercise).trim());
    }));
    const out = [];
    names.forEach(display => {
      const s = summary(display, workouts);
      if (!s.sessionCount) return;
      out.push({ name: display, bestSet: s.bestSet, bestE1rm: s.bestE1rm, sinceFirstKg: s.sinceFirstKg, sessionCount: s.sessionCount, unit: s.unit });
    });
    return out.sort((a, b) => (b.sinceFirstKg ?? -Infinity) - (a.sinceFirstKg ?? -Infinity) || a.name.localeCompare(b.name));
  }

  return { sessionsFor, summary, allLifts, tagsFor, targetFor, parseRange, e1rm };
});
