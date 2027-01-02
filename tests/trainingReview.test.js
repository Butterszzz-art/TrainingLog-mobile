// Coach dashboard → client file → Training (coach/training-review.js).
const TR = require('../coach/training-review');
const M = require('../src/js/program-model');
const PT = require('../src/js/program-timeline');

const TODAY = '2026-12-22'; // a Tuesday
const set = (weight, reps, rir = null, type) => ({ weight, reps, rir, ...(type ? { type } : {}) });
const lift = (name, sets, extra) => ({ name, unit: 'kg', placeKey: '', place: '', laidOut: sets.length, sets, ...extra });
let n = 0;
const session = (date, day, exercises, extra) => ({ id: 's' + (++n), date, title: '', planned: false, programId: null, programName: '', day, durationMin: null, rating: null, exercises, ...extra });
const newestFirst = list => list.slice().sort((a, b) => b.date.localeCompare(a.date));
const build = (sessions, extra) => TR.build({ sessions: newestFirst(sessions), end: TODAY, today: TODAY, plan: null, muscleOf: () => 'quads', ...extra });
const helpers = {
  cardHead: (k, _v, _u, chip) => '<h3>' + k + '</h3>' + (chip || ''),
  bigTile: o => '<div class="ca-tile">' + o.label + '|' + o.value + (o.unit || '') + '|' + (o.sub || '') + '</div>',
  meter: () => '',
};
const html = (sessions, extra) => TR.html({ log: { from: '2026-09-02', sessions: newestFirst(sessions) }, client: {}, plan: null, end: TODAY, today: TODAY, muscleOf: () => 'quads', helpers, ...extra });

describe('judging a lift', () => {
  test('estimated 1RM of the best set; 1% either way is held', () => {
    const pct = (a, b) => TR.change(lift('Squat', a), lift('Squat', b));
    expect(pct([set(100, 9)], [set(100, 8)])).toBeCloseTo(2.63, 1);
    expect(pct([set(60, 5), set(100, 8), set(90, 8)], [set(100, 8)])).toBe(0);
    const r = build([session('2026-12-14', 'Lower', [lift('A', [set(100, 8)]), lift('B', [set(100, 8)]), lift('C', [set(200, 8)])]),
      session('2026-12-21', 'Lower', [lift('A', [set(102.5, 8)]), lift('B', [set(95, 8)]), lift('C', [set(201, 8)])])]);
    expect(r.lifts.map(l => [l.kind, l.look])).toEqual([['up', false], ['down', true], ['held', false]]);
  });

  test('kg and lb go on one scale; bodyweight compares on reps; drop sets do not set the best', () => {
    expect(TR.change(lift('A', [set(220.46, 8)], { unit: 'lb' }), lift('A', [set(100, 8)]))).toBeCloseTo(0, 1);
    expect(TR.change(lift('Pull Up', [set(0, 11)]), lift('Pull Up', [set(0, 10)]))).toBeCloseTo(10);
    expect(TR.change(lift('Pull Up', [set(10, 8)]), lift('Pull Up', [set(0, 10)]))).toBeNull();
    expect(TR.bestSet(lift('A', [set(50, 8), set(40, 30, null, 'dropset')])).weight).toBe(50);
  });
});

test('compares only the same training day, gym and machine', () => {
  const r = build([
    session('2026-12-10', 'Lower A', [lift('Hack Squat', [set(100, 8)]), lift('Leg Curl', [set(50, 8)])]),
    session('2026-12-13', 'Lower B', [lift('Hack Squat', [set(140, 8)])]),
    session('2026-12-14', 'Lower A', [lift('Leg Curl', [set(80, 8)], { placeKey: 'city gym', place: 'City Gym' })]),
    session('2026-12-17', 'lower a', [lift('hack squat', [set(105, 8)]), lift('Leg Curl', [set(50, 9)]), lift('Leg Press', [set(200, 8)]), lift('Row', [set(50, 8)], { placeKey: null, place: 'Another gym' })]),
  ]);
  expect(r.lifts.map(l => [l.lift.name, l.kind, l.last && l.last.session.date])).toEqual([
    ['hack squat', 'up', '2026-12-10'], ['Leg Curl', 'up', '2026-12-10'], ['Leg Press', 'new', null], ['Row', 'none', null]]);
  expect(r.places).toEqual(['Another gym']);
});

test('sessions with only a default title compare with the last time the lift was done', () => {
  const r = build([session('2026-12-13', 'Push', [lift('Bench', [set(80, 8)])]), session('2026-12-20', '', [lift('Bench', [set(82.5, 8)])], { title: 'Workout on 2026-12-20' })]);
  expect(r.lifts[0].last.session.date).toBe('2026-12-13');
  expect(r.sessions[0].name).toBe('Workout');
});

test('without a program, sets per muscle sit next to the weeks before', () => {
  const r = build([session('2026-12-20', 'A', [lift('Squat', [set(1, 1), set(1, 1), set(1, 1)])]),
    session('2026-12-13', 'A', [lift('Squat', [set(1, 1), set(1, 1)])]), session('2026-12-06', 'A', [lift('Squat', [set(1, 1)])])]);
  expect(r.muscles).toEqual([{ muscle: 'quads', sets: 3, planned: 0, average: 1.5, short: false }]);
  expect(r.averageWeeks).toBe(2);
  expect(r.totals.plannedSets).toBeNull();
});

describe('next to the program', () => {
  const ex = (name, sets, muscle, rir = 2) => ({ name, sets, repsMin: 6, repsMax: 10, rir, muscle });
  const days = () => [
    { weekday: 1, label: 'Lower A', exercises: [ex('Hack Squat', 4, 'quads'), ex('Leg Curl', 3, 'hamstrings', 1)] },
    { weekday: 4, label: 'Upper A', exercises: [ex('Bench', 4, 'chest')] },
  ];
  const v2 = M.readProgram({ schema: M.SCHEMA, name: 'Off-season', blocks: [{ id: 'b1', name: 'Base', goal: '' }, { id: 'b2', name: 'Build', goal: '' }],
    weeks: [1, 2, 3, 4].map(w => ({ week: w, block: w < 3 ? 'b1' : 'b2', days: days() })) });
  const planFor = (startDate, changes) => {
    const weekdays = M.stats(v2).weekdays;
    const library = M.toLibrary(v2);
    return TR.makePlan({ program: v2, name: 'Off-season', startDate, weekdays,
      locate: today => PT.locate({ program: library, weekCount: 4, schedule: changes ? { changes } : null, startDate, weekdays, today }) }, { M, PT });
  };

  test('planned sessions and sets for the 7 days, missed days by name, short muscles', () => {
    const plan = planFor('2026-12-07');
    const r = build([session('2026-12-21', 'Lower A', [lift('Hack Squat', [set(100, 8), set(100, 8)]), lift('Leg Curl', [set(50, 8), set(50, 8), set(50, 8)])], { planned: true })], { plan, muscleOf: () => 'other' });
    expect(r.totals).toMatchObject({ sessions: 1, plannedSessions: 2, sets: 5, plannedSets: 11 });
    expect(r.missed).toEqual(['Upper A']);
    expect(r.targetRir).toEqual([1, 2]);
    expect(Object.fromEntries(r.muscles.map(m => [m.muscle, [m.sets, m.planned, m.short]]))).toEqual({ quads: [2, 4, true], chest: [0, 4, true], hamstrings: [3, 3, false] });
    expect(r.position).toMatchObject({ programWeek: 3, block: { name: 'Build' } });
    expect(r.blockFrom).toBe('2026-12-21');
  });

  test('today counts as planned only once it is logged; nothing is planned before the start or in a week off', () => {
    const plan = planFor('2026-12-07');
    const monday = { plan, end: '2026-12-21', today: '2026-12-21' };
    expect(build([], monday).totals.plannedSessions).toBe(1);
    expect(build([], monday).dueToday).toBe('Lower A');
    expect(build([session('2026-12-21', 'Lower A', [lift('Hack Squat', [set(100, 8)])])], monday).totals.plannedSessions).toBe(2);
    expect(plan.dayOn('2026-12-03')).toBeNull();
    expect(plan.dayOn('2026-12-08')).toBeNull();
    const paused = planFor('2026-12-07', [{ id: 'p', kind: 'pause', afterWeek: 1, note: '' }]);
    expect(paused.dayOn('2026-12-14')).toBeNull();
    expect(paused.dayOn('2026-12-21').label).toBe('Lower A');
    const busy = planFor('2026-12-07', [{ id: 'q', kind: 'busy', afterWeek: 1, note: '' }]);
    expect(busy.dayOn('2026-12-14').exercises.map(e => e.sets)).toEqual([1, 1]);
  });

  test('change since the block started, once there is more than one step in it', () => {
    const s = (date, w) => session(date, 'Lower A', [lift('Hack Squat', [set(w, 8)])]);
    const r = build([s('2026-11-02', 50), s('2026-12-07', 100), s('2026-12-14', 105), s('2026-12-21', 110)], { plan: planFor('2026-11-30', []), end: '2026-12-21', today: TODAY });
    // Blocks change on 14 Dec here: only one earlier session in the block.
    expect(r.blockFrom).toBe('2026-12-14');
    expect(r.lifts[0].blockPct).toBeNull();
    const r2 = build([s('2026-12-07', 100), s('2026-12-14', 105), s('2026-12-17', 110)], { plan: planFor('2026-12-07', []), end: '2026-12-18', today: TODAY });
    expect(r2.lifts.map(l => l.blockPct && Math.round(l.blockPct))).toEqual([null, 10]);
    expect(r2.top.lift.sets[0].weight).toBe(110);
  });

  test('no plan when the client is not following the program', () => {
    expect(TR.makePlan(null, { M, PT })).toBeNull();
    expect(TR.makePlan({ program: v2, startDate: null }, { M, PT })).toBeNull();
  });
});

describe('the page', () => {
  test('client text is escaped, and lifts are listed with their change', () => {
    const out = html([session('2026-12-14', '<i>Leg</i>', [lift('<img src=x>', [set(100, 8)])]),
      session('2026-12-21', '<i>Leg</i>', [lift('<img src=x>', [set(105, 8, 2)], { place: '<b>gym</b>' })], { rating: { fatigue: 4, missedRepGoal: 4 }, durationMin: 61 })]);
    expect(out).not.toMatch(/<img|<i>|<b>gym/);
    expect(out).toContain('+5%');
    expect(out).toContain('105×8 @2');
    expect(out).toContain('fatigue 4/5 · missed rep goal');
    expect(out).toContain('61 min');
  });

  test('filters the progression table; an empty week says when they last trained', () => {
    const data = [session('2026-12-14', 'A', [lift('Up lift', [set(100, 8)]), lift('Down lift', [set(100, 8)])]), session('2026-12-21', 'A', [lift('Up lift', [set(110, 8)]), lift('Down lift', [set(90, 8)])])];
    const table = html(data, { filter: 'down' }).split('Progression')[1].split('<h3>Sessions')[0];
    expect(table).toContain('Down lift');
    expect(table).not.toContain('Up lift');
    const empty = html(data, { end: '2026-12-10' });
    expect(empty).toContain('No workouts logged in these 7 days.');
    expect(html([data[0]])).toContain('The last one before that was on 14 Dec');
  });
});

test('cardio and steps stay on the page without workouts', () => {
  const TR = require('../coach/training-review.js');
  const out = TR.html({ log: null, logNote: '<p>none</p>', activity: '<i>steps</i>', end: '2026-12-22', today: '2026-12-22', earliest: '2026-09-02' });
  expect(out).toContain('7-day training review');
  expect(out).toContain('<p>none</p><i>steps</i>');
});

test('sessions show swaps, skip reasons, notes and the comments under them', () => {
  const out = html([
    session('2026-12-20', 'Pull', [lift('Row', [set(60, 8)])], { id: 'old' }),
    session('2026-12-21', 'Push', [
      lift('Machine Press', [set(60, 8)], { swappedFrom: 'Bench <Press>', note: 'Felt <i>fine' }),
      { ...lift('Dips', []), laidOut: 3, skipReason: 'pain', note: 'Elbow' },
      { ...lift('Fly', []), laidOut: 3 },
    ], { id: 'new', planned: true }),
  ], { helpers: { ...helpers, openId: 'old', thread: s => '[thread ' + s.id + ']' } });
  expect(out).toContain('1 of 3 exercises');
  expect(out).toContain('2 skipped');
  expect(out).toContain('1 swapped');
  expect(out).toContain('Swapped from Bench &lt;Press&gt;');
  expect(out).toContain('“Felt &lt;i&gt;fine”');
  expect(out).toContain('<b>Dips</b> not done: pain<small class="tr-note">“Elbow”</small>');
  expect(out).toContain('<b>Fly</b> not done</li>');
  expect(out).toContain('[thread new]');
  expect(out).toMatch(/data-tr-session="old" open/);
  expect(out).not.toMatch(/data-tr-session="new" open/);
});
