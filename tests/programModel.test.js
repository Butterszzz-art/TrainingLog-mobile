// src/js/program-model.js — pocketcoach.program/2. The same file is
// src/programs/model.js in traininglog-backend; these cases mirror its tests.
const M = require('../src/js/program-model.js');

const row = (name, extra = {}) => ({ name, sets: 2, repsMin: 6, repsMax: 10, rir: 3, lastSetRir: null, restSec: 120, restSecMax: 180, type: 'compound', ...extra });
const block = () => ({
  schema: M.SCHEMA,
  name: 'Upper / Lower',
  weeks: [{ days: [
    { dayId: 'd4', weekday: 5, label: 'Upper B', exercises: [row('Machine lateral raise', { sets: 4, repsMin: 12, repsMax: 20, type: 'isolation' })] },
    { dayId: 'd1', weekday: 1, label: 'Lower A', exercises: [row('Hack squat'), row('Ab-wheel roll-out', { rir: null, type: 'core' })] },
    { dayId: 'd2', weekday: 2, label: 'Upper A', exercises: [row('Cable lateral raise', { sets: 4, type: 'isolation' })] },
    { dayId: 'd3', weekday: 4, label: 'Lower B', exercises: [row('Lying leg curl')] },
  ] }],
});

describe('program model', () => {
  test('parsers read the spreadsheet notation', () => {
    expect(M.parseReps('6-10')).toEqual({ repsMin: 6, repsMax: 10 });
    expect(M.parseRir('3 (last set 2)')).toEqual({ rir: 3, lastSetRir: 2 });
    expect(M.parseRir('-')).toEqual({ rir: null, lastSetRir: null });
    expect(M.parseRest('2-3 min')).toEqual({ restSec: 120, restSecMax: 180 });
    expect(M.parseRest('90s')).toEqual({ restSec: 90, restSecMax: null });
    expect(M.parseDayLabel('Thu - Lower B (hamstrings and hips)')).toEqual({ weekday: 4, label: 'Lower B', focus: 'hamstrings and hips' });
  });

  test('quick entry: "Squat 4x6-8" is still the shortcut, now with RIR and rest', () => {
    expect(M.parseQuickEntry('Squat 4x6-8')).toMatchObject({ name: 'Squat', sets: 4, repsMin: 6, repsMax: 8 });
    expect(M.parseQuickEntry('Cable lateral raise 4x10-20 @2/1 1-2min'))
      .toMatchObject({ name: 'Cable lateral raise', sets: 4, repsMin: 10, repsMax: 20, rir: 2, lastSetRir: 1, restSec: 60, restSecMax: 120 });
    expect(M.parseQuickEntry('Face pull')).toMatchObject({ name: 'Face pull', sets: 3, repsMin: 10 });
  });

  test('old single-week programs read as one repeating week', () => {
    const p = M.readProgram({ name: 'PPL', days: { Mon: ['Bench Press', { name: 'Row', sets: 4, reps: 8, repsMax: 12 }], Thu: [{ name: 'Squat', sets: 3, reps: 5 }] } });
    expect(p.weeks).toHaveLength(1);
    expect(p.weeks[0].days.map(d => [d.weekday, d.label])).toEqual([[1, 'Mon'], [4, 'Thu']]);
    expect(p.weeks[0].days[0].exercises[0]).toMatchObject({ name: 'Bench Press', sets: 3, repsMin: 10 });
  });

  test('days sort by weekday; a clean program has no warnings', () => {
    const p = M.readProgram(block());
    expect(p.weeks[0].days.map(d => d.label)).toEqual(['Lower A', 'Upper A', 'Lower B', 'Upper B']);
    expect(M.validate(p)).toEqual([]);
  });

  test('copy week → next keeps week 1 intact; RIR can differ per week', () => {
    const p = M.copyWeek(M.readProgram(block()), 1);
    p.weeks[1].days[1].exercises[0].lastSetRir = 2;
    const again = M.readProgram(p);
    expect(M.weekDays(again, 1)[1].exercises[0].lastSetRir).toBeNull();
    expect(M.weekDays(again, 2)[1].exercises[0].lastSetRir).toBe(2);
  });

  test('toLibrary sends per-set RIR (last set too) and keeps old-app fields', () => {
    const p = M.copyWeek(M.readProgram(block()), 1);
    p.weeks[1].days[1].exercises[0].lastSetRir = 2;
    const lib = M.toLibrary(M.readProgram(p));
    expect(lib.frequency).toEqual(['Mon', 'Tue', 'Thu', 'Fri']);
    expect(lib.days[0]).toMatchObject({ name: 'Lower A', weekday: 1 });
    expect(lib.weeks[1].days[1].exercises[0].sets.map(s => s.rir)).toEqual([3, 3, 3, 2]);
    expect(M.toLibrary(M.readProgram(block())).weeks).toBeUndefined();
  });

  test('guessType', () => {
    expect(M.guessType('Hack squat (or Smith squat), deep')).toBe('compound');
    expect(M.guessType('Cable lateral raise')).toBe('isolation');
    expect(M.guessType('Triceps rope pressdown')).toBe('isolation');
    expect(M.guessType('Ab-wheel roll-out')).toBe('core');
  });
});

describe('mesocycles, deloads and loads', () => {
  const base = {
    schema: M.SCHEMA, name: 'Hypertrophy year',
    blocks: [{ id: 'acc', name: 'Accumulation', goal: 'Volume up' }, { id: 'gone', name: 'Unused' }],
    weeks: [
      { block: 'acc', days: [{ dayId: 'd1', weekday: 1, label: 'Lower', exercises: [
        { name: 'Squat', sets: 3, repsMin: 6, repsMax: 8, rir: 3, lastSetRir: 2, loadPct: 72.4 },
        { name: 'Leg curl', sets: 2, repsMin: 10, rir: 3, loadKg: 40 },
        { name: 'Plank', type: 'core', sets: 2, repsMin: 30, rir: null },
      ] }] },
      { block: 'acc', sameAs: 1 }, { block: 'acc', sameAs: 1 }, { block: 'acc', sameAs: 1 }, { block: 'nope', sameAs: 1 },
    ],
  };

  test('blocks, week block/deload and row loads survive readProgram; unknown or unused blocks are dropped', () => {
    const p = M.readProgram(base);
    expect(p.blocks).toEqual([{ id: 'acc', name: 'Accumulation', goal: 'Volume up' }]);
    expect(p.weeks.map(w => w.block || null)).toEqual(['acc', 'acc', 'acc', 'acc', null]);
    expect(p.weeks[0].days[0].exercises[0].loadPct).toBe(72.5);
    expect(p.weeks[0].days[0].exercises[1].loadKg).toBe(40);
    expect('loadPct' in p.weeks[0].days[0].exercises[2]).toBe(false);
    expect(M.blockRuns(p).map(r => [r.block && r.block.name, r.from, r.to])).toEqual([['Accumulation', 1, 4], [null, 5, 5]]);
    // A program without blocks reads exactly as before.
    expect('blocks' in M.readProgram({ name: 'x', weeks: [{ days: [] }] })).toBe(false);
  });

  test('progressWeeks ramps RIR and load across a block, holds its sets and ends with a deload', () => {
    const p = M.progressWeeks(M.readProgram(base), 1, 4, { rirStart: 3, rirEnd: 1, setsPerWeek: 1, setsMax: 5, pctPerWeek: 2.5, kgPerWeek: 2.5, deloadLast: true });
    const squat = w => p.weeks[w - 1].days[0].exercises[0];
    expect([1, 2, 3].map(w => squat(w).rir)).toEqual([3, 2, 1]);
    expect([1, 2, 3].map(w => squat(w).lastSetRir)).toEqual([2, 1, 0]);
    expect([1, 2, 3].map(w => squat(w).sets)).toEqual([3, 3, 3]); // no sets added within a block
    expect([1, 2, 3].map(w => squat(w).loadPct)).toEqual([72.5, 75, 77.5]);
    expect(p.weeks[2].days[0].exercises[1].loadKg).toBe(45);
    expect(p.weeks[3].deload).toBe(true);
    expect(squat(4)).toMatchObject({ sets: 2, rir: 5, lastSetRir: null, loadPct: 65 });
    expect(p.weeks[1].days[0].exercises[2].rir).toBeNull(); // core keeps no RIR
    expect(p.weeks.map(w => w.block || null)).toEqual(['acc', 'acc', 'acc', 'acc', null]);
    expect(p.weeks[4].sameAs).toBe(1); // outside the range: untouched
  });

  test('toLibrary: phase carries block and deload; loads become set weight / % note', () => {
    const p = M.progressWeeks(M.readProgram(base), 1, 4, { rirStart: 3, rirEnd: 1, deloadLast: true });
    const lib = M.toLibrary(p, { id: 'x' });
    expect(lib.weeks.map(w => w.phase)).toEqual(['Accumulation', 'Accumulation', 'Accumulation', 'Accumulation · Deload', undefined]);
    expect(lib.blocks).toEqual([{ name: 'Accumulation', goal: 'Volume up', fromWeek: 1, toWeek: 4 }]);
    const ex = lib.weeks[0].days[0].exercises;
    expect(ex[0].notes).toBe('72.5% of 1RM');
    expect(ex[0].sets[0].percent1RM).toBe(72.5);
    expect(ex[1].sets[0].weight).toBe(40);
    // …and the library shape reads back with the same loads.
    const back = M.readProgram(lib);
    expect(back.weeks[0].days[0].exercises[1].loadKg).toBe(40);
  });

  test('cells and quick entry understand loads', () => {
    expect(M.parseCell('4x6-8 @2/1 75%')).toEqual({ sets: 4, repsMin: 6, repsMax: 8, rir: 2, lastSetRir: 1, loadPct: 75, loadKg: null });
    expect(M.parseCell('@1')).toEqual({ rir: 1, lastSetRir: null });
    expect(M.parseCell('100kg')).toEqual({ loadPct: null, loadKg: 100 });
    expect(M.parseCell('')).toBeNull();
    expect(M.parseCell('-')).toBeNull();
    expect(M.formatCell({ sets: 4, repsMin: 6, repsMax: 8, rir: 2, lastSetRir: 1, loadPct: 75 })).toBe('4×6-8 @2/1 75%');
    expect(M.parseQuickEntry('Squat 4x6-8 @2 80% 3min')).toMatchObject({ name: 'Squat', sets: 4, rir: 2, loadPct: 80, restSec: 180 });
    expect(M.parseLoad('102.5 kg')).toEqual({ loadPct: null, loadKg: 102.5 });
  });

  test('validate flags a block split in two', () => {
    const p = M.readProgram({ name: 'x', blocks: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], weeks: [
      { block: 'a', days: [] }, { block: 'b', days: [] }, { block: 'a', days: [] }] });
    expect(M.validate(p).some(w => /A is split/.test(w.message))).toBe(true);
  });
});

describe('volume landmarks (MEV / MAV / MRV) and rep-range progression', () => {
  const muscleOf = e => ({ Squat: 'quads', 'Leg extension': 'quads', 'Leg curl': 'hamstrings' })[e.name] || 'other';
  const prog = extra => M.readProgram(Object.assign({
    name: 'Volume',
    weeks: [{ days: [
      { dayId: 'd1', weekday: 1, exercises: [
        { name: 'Squat', sets: 3, repsMin: 6, repsMax: 8, rir: 3 },
        { name: 'Leg extension', sets: 2, repsMin: 10, repsMax: 15, rir: 3 },
        { name: 'Leg curl', sets: 3, repsMin: 10, repsMax: 12, rir: 3 },
        { name: 'Farmer walk', sets: 2, repsMin: 1, rir: null, type: 'core' },
      ] },
      { dayId: 'd2', weekday: 4, exercises: [{ name: 'Squat', sets: 3, repsMin: 6, repsMax: 8, rir: 3 }] },
    ] }, { sameAs: 1 }, { sameAs: 1 }, { sameAs: 1 }, { sameAs: 1 }],
  }, extra));

  test('volume is kept per known muscle, sorted so mev ≤ mav ≤ mrv; row muscle overrides', () => {
    const p = prog({ volume: { quads: { mev: 10, mav: 16, mrv: 20 }, glutes: { mev: 12, mav: 4, mrv: 8 }, aliens: { mev: 1, mav: 2, mrv: 3 }, calves: { mev: 'x' } } });
    expect(p.volume).toEqual({ quads: { mev: 10, mav: 16, mrv: 20 }, glutes: { mev: 4, mav: 8, mrv: 12 } });
    expect(M.landmarks(p, 'quads')).toEqual({ mev: 10, mav: 16, mrv: 20 });
    expect(M.landmarks(p, 'chest')).toEqual(M.DEFAULT_LANDMARKS.chest);
    expect(M.landmarks(p, 'other')).toBeNull();
    expect('volume' in prog()).toBe(false);
    const withMuscle = M.readProgram({ name: 'm', weeks: [{ days: [{ dayId: 'd1', weekday: 1, exercises: [{ name: 'Farmer walk', muscle: 'traps' }, { name: 'X', muscle: 'wings' }] }] }] });
    expect(withMuscle.weeks[0].days[0].exercises.map(e => e.muscle)).toEqual(['traps', undefined]);
    expect(M.muscleSets(withMuscle, 1, muscleOf)).toEqual({ traps: 3, other: 3 });
  });

  test('muscleSets and volumeZone', () => {
    expect(M.muscleSets(prog(), 1, muscleOf)).toEqual({ quads: 8, hamstrings: 3, other: 2 });
    const lm = { mev: 10, mav: 16, mrv: 20 };
    expect([9, 10, 16, 17, 20, 21].map(n => M.volumeZone(n, lm))).toEqual(['below', 'productive', 'productive', 'high', 'high', 'over']);
    expect(M.volumeZone(5, null)).toBeNull();
  });

  test('progressWeeks holds each muscle at its block volume every week, shared over its rows, capped per row', () => {
    const p = prog({ volume: { quads: { mev: 10, mav: 16, mrv: 20 }, hamstrings: { mev: 6, mav: 10, mrv: 14 } } });
    const q = M.progressWeeks(p, 1, 5, { holdSets: { quads: 10, hamstrings: 8 }, setsMax: 6, repsPerWeek: 1, deloadLast: true, muscleOf });
    expect([1, 2, 3, 4].map(w => M.muscleSets(q, w, muscleOf).quads)).toEqual([10, 10, 10, 10]);
    expect([1, 2, 3, 4].map(w => M.muscleSets(q, w, muscleOf).hamstrings)).toEqual([6, 6, 6, 6]); // one row, capped at 6
    expect(M.weekDays(q, 1)[0].exercises.map(e => e.sets)).toEqual([4, 2, 6, 2]); // 10 quad sets as 4 + 2 + 4 by template share
    expect(M.weekDays(q, 1)[1].exercises[0].sets).toBe(4);
    expect(M.weekDays(q, 2)[0].exercises[3].sets).toBe(2); // "other" keeps its sets
    expect([1, 2, 3, 4].map(w => M.weekDays(q, w)[0].exercises[0].repsMin)).toEqual([6, 7, 8, 9]); // reps carry the progression
    expect(q.weeks[4].deload).toBe(true);
    expect(M.weekDays(q, 5)[0].exercises[0].sets).toBe(2); // deload: half the block's sets
  });

  test('mesocycleSets: the first block at MEV, each later block the one before + step, never past MRV', () => {
    const p = prog({ volume: { quads: { mev: 10, mav: 12, mrv: 13 }, hamstrings: { mev: 6, mav: 10, mrv: 14 } } });
    p.blocks = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
    p.weeks.forEach((w, i) => { w.block = i < 3 ? 'a' : 'b'; });
    p.weeks[2].deload = true;
    expect(M.mesocycleSets(p, 1, { muscleOf })).toEqual({ sets: { quads: 10, hamstrings: 6 }, atMrv: [] });
    const first = M.progressWeeks(p, 1, 3, { holdSets: { quads: 10, hamstrings: 6 }, deloadLast: true, muscleOf });
    // Block B starts from block A's held sets (not its deload): 10 + 3 capped at MRV 13, 6 + 3 = 9.
    expect(M.mesocycleSets(first, 4, { muscleOf, step: 3 })).toEqual({ sets: { quads: 13, hamstrings: 9 }, atMrv: ['quads'] });
    expect(M.mesocycleSets(first, 4, { muscleOf }).sets).toEqual({ quads: 12, hamstrings: 8 }); // default step 2
  });

  test('repLimits: reps rise until the top of the range meets the coach\'s barrier, then hold', () => {
    // Squat (compound) 6-8, leg extension and leg curl (isolation) 10-15 and 10-12, farmer walk (core) 1.
    const q = M.progressWeeks(prog(), 1, 5, { repsPerWeek: 1, repLimits: { compound: '4-8', isolation: { min: 8, max: 14 } } });
    const day = w => M.weekDays(q, w)[0].exercises;
    const range = (w, i) => [day(w)[i].repsMin, day(w)[i].repsMax];
    expect([1, 2, 3].map(w => range(w, 0))).toEqual([[6, 8], [6, 8], [6, 8]]); // already at the top: holds
    expect([1, 2, 3, 4].map(w => range(w, 2))).toEqual([[10, 12], [11, 13], [12, 14], [12, 14]]);
    expect(range(1, 1)).toEqual([9, 14]); // 10-15 slides back under the 14 top
    expect(day(4)[3]).toMatchObject({ repsMin: 4, repsMax: null }); // core: no barrier
    const low = M.progressWeeks(M.readProgram({ name: 'x', weeks: [{ days: [{ dayId: 'd1', weekday: 1, exercises: [
      { name: 'Bench press', sets: 3, repsMin: 4, repsMax: 6, rir: 2 }] }] }, { sameAs: 1 }, { sameAs: 1 }, { sameAs: 1 }] }),
    1, 4, { repsPerWeek: 1, repLimits: { compound: '4-8' } });
    expect([1, 2, 3, 4].map(w => { const e = M.weekDays(low, w)[0].exercises[0]; return e.repsMin + '-' + e.repsMax; }))
      .toEqual(['4-6', '5-7', '6-8', '6-8']);
    expect(M.repLimit('4-8')).toEqual({ min: 4, max: 8 });
    expect(M.repLimit('8')).toBeNull();
    expect(M.repLimit('')).toBeNull();
  });

  test('repsPerWeek moves each rep range on its own', () => {
    const q = M.progressWeeks(prog(), 1, 3, { repsPerWeek: -2 });
    const day = w => M.weekDays(q, w)[0].exercises;
    expect([1, 2, 3].map(w => [day(w)[0].repsMin, day(w)[0].repsMax])).toEqual([[6, 8], [4, 6], [2, 4]]);
    expect([1, 2, 3].map(w => [day(w)[1].repsMin, day(w)[1].repsMax])).toEqual([[10, 15], [8, 13], [6, 11]]);
    expect(day(3)[3]).toMatchObject({ repsMin: 1, repsMax: null }); // never below 1
  });
});

describe('repRangePreview', () => {
  const M = require('../src/js/program-model');
  const p = { name: 'T', weeks: [{ days: [{ dayId: 'a', label: 'A', exercises: [
    { name: 'Bench Press', sets: 3, repsMin: 8, repsMax: 10 },
    { name: 'Lateral Raise', sets: 3, repsMin: 12, repsMax: 15 },
  ] }] }, 2, 3, 4, 5, 6].map(w => (typeof w === 'number' ? { sameAs: 1 } : w)) };

  test('no limit: the range keeps rising', () => {
    const pv = M.repRangePreview(p, 1, 6, { repsPerWeek: 1, deloadLast: true });
    expect(pv.endWeek).toBe(5);
    expect(pv.compound).toMatchObject({ name: 'Bench Press', start: [8, 10], end: [12, 14], limit: null, rising: true });
    expect(pv.isolation).toMatchObject({ start: [12, 15], end: [16, 19], rising: true });
  });

  test('a limit caps the range where progressWeeks does', () => {
    const pv = M.repRangePreview(p, 1, 6, { repsPerWeek: 1, deloadLast: true, repLimits: { compound: '6-12', isolation: '10-15' } });
    expect(pv.compound).toMatchObject({ end: [10, 12], limit: { min: 6, max: 12 }, rising: false });
    expect(pv.isolation).toMatchObject({ end: [12, 15], rising: false });
  });
});
