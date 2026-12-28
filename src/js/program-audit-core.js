/* Program audit: what a planned program misses, before anyone runs it.
 *
 * Counts a program's weekly sets per muscle region with the same rules as
 * Insights → Regional Volume (regionalVolume.js) and lists the gaps: core
 * muscles with little or no work, and regions far behind the rest of their
 * muscle. Each gap comes with up to two fixes, already tried out on a copy
 * of the program so the numbers shown are what you get:
 *   { type: 'more', dayIndex, name, sets }   more sets of a lift it already has
 *   { type: 'add',  dayIndex, name, sets }   a new exercise on the best day
 *   { type: 'swap', dayIndex, name, to }     one lift for another, same sets;
 *                                            only for a lift that doubles up
 *                                            on another, and opens no new gap
 *
 * `gear` ('gym' | 'home' | 'body', exercise-swaps.js) limits what is suggested.
 * Days may hold sets as a list (the lifter's programs) or as a count (the
 * coach builder, which calls auditDays and makes the change itself).
 *
 * Fixed rules, no AI and no network. Nothing here touches storage or the
 * DOM; the sheet is program-audit.js.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const api = factory(
    () => (node ? require('../../regionalVolume.js') : root.RegionalVolume),
    () => (node ? require('./program-quick-adjust-core.js') : root.ProgramQuickAdjustCore),
    () => (node ? require('./exercise-swaps.js') : root.ExerciseSwaps)
  );
  if (node) module.exports = api;
  if (root) root.ProgramAuditCore = api;
})(typeof window !== 'undefined' ? window : null, function (regional, quickAdjust, exerciseSwaps) {
  'use strict';

  const MAX_GAPS = 5;
  const LOW_SETS = 4;       // a core muscle under this many weekly sets is low
  const ENOUGH_SETS = 6;    // a region with this many is fine, however much the rest gets
  const MAX_EX_SETS = 6;    // don't pile more than this onto one exercise
  const FULL_CREDIT = 0.9;

  // What to add for a region, best first. Every name fully trains its region
  // (checked in tests/programAudit.test.js).
  const SUGGESTIONS = {
    chest_upper: ['Incline Dumbbell Press', 'Incline Barbell Bench Press'],
    chest_mid: ['Bench Press', 'Dumbbell Bench Press', 'Machine Chest Press', 'Push Up'],
    chest_lower: ['Chest Dip', 'Decline Bench Press', 'Decline Dumbbell Press'],
    delt_front: ['Overhead Press', 'Dumbbell Shoulder Press', 'Pike Push Up'],
    delt_side: ['Dumbbell Lateral Raise', 'Cable Lateral Raise', 'Band Lateral Raise'],
    delt_rear: ['Reverse Pec Deck', 'Face Pull', 'Dumbbell Reverse Fly', 'Band Pull Apart'],
    lats: ['Lat Pulldown', 'Pull Up', 'Dumbbell Pullover', 'Band Lat Pulldown'],
    upper_back: ['Chest Supported Row', 'Seated Cable Row', 'Dumbbell Row', 'Band Row'],
    biceps_long: ['Incline Dumbbell Curl', 'Dumbbell Curl', 'Band Curl'],
    biceps_short: ['Preacher Curl', 'Concentration Curl', 'Dumbbell Curl', 'Band Curl'],
    brachialis: ['Hammer Curl', 'Reverse Curl', 'Band Hammer Curl'],
    triceps_long: ['Overhead Cable Triceps Extension', 'Dumbbell Overhead Triceps Extension', 'Band Overhead Triceps Extension'],
    triceps_lateral: ['Triceps Pushdown', 'Dumbbell Skull Crusher', 'Diamond Push Up', 'Band Triceps Pushdown'],
    rectus_femoris: ['Leg Extension', 'Sissy Squat', 'Reverse Nordic Curl'],
    vasti: ['Leg Press', 'Hack Squat', 'Goblet Squat', 'Split Squat'],
    hams_bf: ['Seated Leg Curl', 'Romanian Deadlift', 'Dumbbell Romanian Deadlift', 'Single Leg Deadlift'],
    hams_short: ['Seated Leg Curl', 'Lying Leg Curl', 'Nordic Curl'],
    hams_semis: ['Seated Leg Curl', 'Lying Leg Curl', 'Nordic Curl'],
    glute_upper: ['Hip Abduction Machine', 'Cable Hip Abduction', 'Band Hip Abduction'],
    glute_lower: ['Hip Thrust', 'Dumbbell Hip Thrust', 'Glute Bridge'],
    gastrocs: ['Standing Calf Raise', 'Leg Press Calf Raise', 'Single Leg Calf Raise'],
    soleus: ['Seated Calf Raise', 'Dumbbell Seated Calf Raise', 'Bent Knee Calf Raise'],
    abs_rectus: ['Cable Crunch', 'Hanging Leg Raise', 'Reverse Crunch'],
    obliques: ['Pallof Press', 'Cable Woodchop', 'Dumbbell Side Bend', 'Side Plank'],
  };

  // The region to start with when a whole muscle is missing.
  const FIRST_REGION = {
    chest: 'chest_mid', delts: 'delt_side', back: 'lats', biceps: 'biceps_long', triceps: 'triceps_long',
    quads: 'vasti', hamstrings: 'hams_short', glutes: 'glute_lower', calves: 'gastrocs',
  };

  // Days that suit a muscle they don't train yet.
  const FITS_WITH = {
    chest: ['delts', 'triceps'], delts: ['chest', 'back'], back: ['biceps'], biceps: ['back'],
    triceps: ['chest', 'delts'], quads: ['hamstrings', 'glutes', 'calves'],
    hamstrings: ['quads', 'glutes', 'calves'], glutes: ['quads', 'hamstrings'], calves: ['quads', 'hamstrings', 'glutes'],
  };

  const clone = v => JSON.parse(JSON.stringify(v));
  const key = v => String(v || '').trim().toLowerCase();
  const round1 = n => Math.round(n * 10) / 10;
  const isWarmup = s => /^(w|warm[- ]?up)$/i.test(String((s && s.setType) || '').trim());

  function hardSets(ex) {
    if (!ex) return 0;
    return Array.isArray(ex.sets) ? ex.sets.filter(s => !isWarmup(s)).length : Math.max(0, Math.floor(Number(ex.sets)) || 0);
  }

  // How often each day comes round in a week. Days rotate over the training
  // days (program-schedule.js), so 3 days trained 4× a week count 4/3 each.
  function weeklyFactor(program, dayCount) {
    if (!dayCount) return 1;
    const s = (program && program.schedule) || {};
    if (s.mode === 'async') {
      const on = Math.min(7, Math.max(0, Math.floor(Number(s.onDays)) || 0));
      const off = Math.min(7, Math.max(0, Math.floor(Number(s.offDays)) || 0));
      return on ? (7 * on) / (on + off) / dayCount : 1;
    }
    const freq = [program && program.frequency, s.weekdays].find(a => Array.isArray(a) && a.length);
    return freq ? new Set(freq).size / dayCount : 1;
  }

  const itemsOf = (day, factor) => ((day && day.exercises) || [])
    .filter(ex => ex && key(ex.name))
    .map(ex => ({ exercise: String(ex.name).trim(), sets: hardSets(ex) * factor, muscle: ex.muscle || undefined }));

  const gapKey = g => g.muscle + ':' + (g.regionId || '');

  function analyse(days, factor) {
    const R = regional();
    const tally = R.tallyRegions(days.flatMap(d => itemsOf(d, factor)));
    const muscles = R.muscleBreakdown(tally);
    const found = R.findGaps(muscles).filter(g => g.kind === 'muscle' || g.sets < ENOUGH_SETS);
    const low = muscles
      .filter(m => FIRST_REGION[m.muscle] && m.sets < LOW_SETS && !found.some(g => g.kind === 'muscle' && g.muscle === m.muscle))
      .map(m => ({ kind: 'muscle', muscle: m.muscle, regionId: null, label: m.label, sets: m.sets, topLabel: null, topSets: 0, tip: '' }));
    const gaps = [...found.filter(g => g.kind === 'muscle'), ...low, ...found.filter(g => g.kind === 'region')];
    return { tally, muscles, gaps };
  }

  /* ── Changing days ─────────────────────────────────────────── */

  let seq = 0;
  const newId = () => 'ex-audit-' + Date.now() + '-' + (++seq);

  // Returns { days, changed } with one fix made on a copy.
  function applyToDays(days, fix) {
    const out = clone(Array.isArray(days) ? days : []);
    const day = out[fix.dayIndex];
    if (!day) return { days: out, changed: false };
    const list = Array.isArray(day.exercises) ? day.exercises : (day.exercises = []);
    const at = name => list.findIndex(ex => ex && key(ex.name) === key(name));

    if (fix.type === 'add') {
      if (at(fix.name) !== -1) return { days: out, changed: false };
      list.push({
        exerciseId: newId(), name: fix.name, notes: '', rirNote: '', rpeNote: '', progressionNotes: '', archetypeTags: [],
        sets: Array.from({ length: fix.sets }, () => ({ setType: 'straight', reps: 10, repsMax: 12, weight: null, rpe: null, rir: null, restSec: 90 })),
      });
      return { days: out, changed: true };
    }

    const ex = list[at(fix.name)];
    if (!ex) return { days: out, changed: false };
    if (fix.type === 'more') {
      if (!Array.isArray(ex.sets)) { ex.sets = hardSets(ex) + fix.sets; return { days: out, changed: true }; }
      const last = ex.sets[ex.sets.length - 1];
      for (let i = 0; i < fix.sets; i++) ex.sets.push(clone(last));
      return { days: out, changed: true };
    }
    // swap: same sets, reps and rest; the old lift's loads and notes don't carry over
    if (at(fix.to) !== -1) return { days: out, changed: false };
    list[at(fix.name)] = {
      exerciseId: newId(), name: fix.to, notes: '', rirNote: '', rpeNote: '', progressionNotes: '',
      archetypeTags: Array.isArray(ex.archetypeTags) ? ex.archetypeTags : [],
      ...(ex.supersetGroup ? { supersetGroup: ex.supersetGroup } : {}),
      sets: Array.isArray(ex.sets) ? ex.sets.map(s => ({ ...s, weight: null })) : ex.sets,
    };
    return { days: out, changed: true };
  }

  // The fix on a whole program. `days` mirrors the first real week
  // (programBuilderV2Core.normalizeDraft); every other week gets the same
  // change on the same day, except deload and break weeks, and weeks that
  // don't have the exercise. Weeks that point at another one (sameAs) follow it.
  function applyFix(program, fix) {
    const out = clone(program || {});
    const base = applyToDays(quickAdjust().baseDays(program), fix).days;
    if (Array.isArray(out.days) && out.days.length) out.days = base;
    const weeks = Array.isArray(out.weeks) ? out.weeks : [];
    const first = weeks.findIndex(w => w && Array.isArray(w.days));
    weeks.forEach((w, i) => {
      if (!w || !Array.isArray(w.days)) return;
      if (i === first) w.days = clone(base);
      else if (!w.deload && !w.break) w.days = applyToDays(w.days, fix).days;
    });
    return out;
  }

  /* ── Fixes for one gap ─────────────────────────────────────── */

  const setsFor = (result, gap) => {
    const m = result.muscles.find(x => x.muscle === gap.muscle);
    if (!m) return 0;
    return gap.regionId ? m.regions.find(r => r.id === gap.regionId).sets : m.sets;
  };

  function fixesFor(days, factor, before, gap, gear) {
    const R = regional();
    const options = id => (SUGGESTIONS[id] || []).filter(n => exerciseSwaps().fits(n, gear));
    const target = gap.regionId || FIRST_REGION[gap.muscle];
    const known = new Set(before.gaps.map(gapKey));
    const tryFix = fix => {
      const after = analyse(applyToDays(days, fix).days, factor);
      return {
        ...fix, day: days[fix.dayIndex].name || 'Day ' + (fix.dayIndex + 1),
        before: round1(gap.sets), after: setsFor(after, gap),
        clears: !after.gaps.some(g => gapKey(g) === gapKey(gap)),
        opens: after.gaps.filter(g => !known.has(gapKey(g))).length,
      };
    };
    // The fewest extra sets that close the gap (2–5), else 4.
    const sized = (fix, max) => {
      const tries = [2, 3, 4, 5].filter(n => n <= max).map(n => tryFix({ ...fix, sets: n }));
      return tries.find(t => t.clears) || tries.find(t => t.sets === 4) || tries[tries.length - 1] || null;
    };

    const rows = days.flatMap((d, dayIndex) => ((d && d.exercises) || [])
      .filter(ex => ex && key(ex.name) && hardSets(ex))
      .map((ex, index) => ({ dayIndex, index, name: String(ex.name).trim(), sets: hardSets(ex), credits: R.getExerciseRegions(ex.name, ex.muscle).regions })));
    const out = [];

    // 1. More of a lift that already trains it, else a new exercise.
    const existing = rows
      .filter(r => (r.credits[target] || 0) >= FULL_CREDIT && r.sets + 2 <= MAX_EX_SETS)
      .sort((a, b) => a.sets - b.sets)
      .map(r => sized({ type: 'more', dayIndex: r.dayIndex, name: r.name }, MAX_EX_SETS - r.sets))
      .find(f => f && f.clears);
    if (existing) {
      out.push(existing);
    } else {
      const names = options(target);
      const has = name => rows.some(r => key(r.name) === key(name));
      const name = names.find(n => !has(n)) || names[0];
      const onDays = days.map((d, dayIndex) => {
        const t = R.tallyRegions(itemsOf(d, 1));
        const trains = m => (t.muscles[m] || 0) >= 2;
        const total = ((d && d.exercises) || []).reduce((n, ex) => n + hardSets(ex), 0);
        const fit = trains(gap.muscle) ? 2 : (FITS_WITH[gap.muscle] || []).some(trains) ? 1 : 0;
        return { dayIndex, total, fit, taken: ((d && d.exercises) || []).some(ex => ex && key(ex.name) === key(name)) };
      }).filter(o => o.total > 0 && !o.taken)
        .sort((a, b) => b.fit - a.fit || a.total - b.total);
      if (name && onDays.length) out.push(sized({ type: 'add', dayIndex: onDays[0].dayIndex, name }, 5));
    }

    // 2. Swap a lift that repeats what the muscle's best-trained region gets.
    // Later lifts in a day go first: the opener is usually the main lift.
    if (gap.regionId) {
      const swaps = rows
        .filter(r => {
          const own = Object.keys(r.credits).filter(id => r.credits[id] >= FULL_CREDIT);
          return own.length && own.every(id => regionMuscle(id) === gap.muscle) && (r.credits[gap.regionId] || 0) < FULL_CREDIT
            // Only a double: never the program's one squat or one hinge.
            && rows.some(x => key(x.name) !== key(r.name) && own.every(id => (x.credits[id] || 0) >= FULL_CREDIT));
        })
        .sort((a, b) => b.index - a.index || a.sets - b.sets);
      for (const r of swaps) {
        const to = options(gap.regionId).find(n => !rows.some(x => x.dayIndex === r.dayIndex && key(x.name) === key(n)));
        if (!to) continue;
        const s = tryFix({ type: 'swap', dayIndex: r.dayIndex, name: r.name, to });
        if (s.clears && !s.opens) { out.push(s); break; }
      }
    }
    return out.filter(Boolean);
  }

  function regionMuscle(id) {
    const m = regional().MUSCLE_REGIONS.find(x => x.regions.some(r => r.id === id));
    return m ? m.muscle : null;
  }

  // { days, weeklySets, multiWeek, gaps: [gap + fixes], moreGaps, muscles, exercises, unmapped }
  // or null when the program has no sets to count.
  function audit(program, opts) {
    const days = quickAdjust().baseDays(program);
    const r = auditDays(days, { ...(opts || {}), factor: weeklyFactor(program, days.length) });
    return r && { ...r, multiWeek: Array.isArray(program.weeks) && program.weeks.length > 1 };
  }

  // One training week. opts: { factor, gear, fixes: false to skip the suggestions }
  function auditDays(days, opts) {
    const o = opts || {};
    const factor = o.factor || 1;
    const weekly = days.reduce((n, d) => n + itemsOf(d, factor).reduce((a, i) => a + i.sets, 0), 0);
    if (!weekly) return null;
    const result = analyse(days, factor);
    return {
      days: days.length,
      weeklySets: Math.round(weekly),
      gaps: result.gaps.slice(0, MAX_GAPS).map(g => ({ ...g, fixes: o.fixes === false ? [] : fixesFor(days, factor, result, g, o.gear) })),
      moreGaps: Math.max(0, result.gaps.length - MAX_GAPS),
      muscles: result.muscles,
      exercises: result.tally.exercises,
      unmapped: result.tally.unmapped,
    };
  }

  // The words for a gap and a fix, shared by every screen that shows them.
  const count = (n, word) => round1(n) + ' ' + word + (n === 1 ? '' : 's');
  function gapText(g) {
    if (g.kind === 'region') return `${count(g.sets, 'set')} a week, against ${round1(g.topSets)} for ${g.topLabel}.`;
    return g.sets > 0 ? `Only ${count(g.sets, 'set')} a week, counting help from other lifts.` : 'Nothing in this program trains it.';
  }
  function fixText(f) {
    if (f.type === 'swap') return `Swap ${f.name} for ${f.to}`;
    return f.type === 'more' ? `Add ${count(f.sets, 'set')} to ${f.name}` : `Add ${count(f.sets, 'set')} of ${f.name}`;
  }

  return { audit, auditDays, gapText, fixText, applyFix, weeklyFactor, SUGGESTIONS, MAX_GAPS };
});
