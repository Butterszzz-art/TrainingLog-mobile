// "What to raise" on the coach's Training tab (coach/review-points.js).
const TR = require('../coach/training-review.js');
const RP = require('../coach/review-points.js');

const set = (weight, reps, rir = null) => ({ weight, reps, rir });
const lift = (name, ...sets) => ({ name, unit: 'kg', placeKey: '', place: '', laidOut: sets.length, sets });
const session = (date, day, exercises, over) => ({ id: date, date, title: day, day, planned: true, exercises, ...over });
const TODAY = '2026-12-22';
const review = (sessions, plan) => TR.build({ sessions, end: TODAY, today: TODAY, plan: plan || null, muscleOf: () => 'quads' });
const points = o => Object.fromEntries(RP.build(o).map(p => [p.id, p]));
// Two planned days: Lower on the 21st, Upper on the 18th.
const plan = {
  name: 'P', muscles: { squat: 'quads', bench: 'chest', row: 'back' }, blockStart: () => null, at: () => null,
  dayOn: d => ({ '2026-12-21': { label: 'Lower', exercises: [{ name: 'Squat', sets: 4 }] }, '2026-12-18': { label: 'Upper', exercises: [{ name: 'Bench', sets: 4 }, { name: 'Row', sets: 4 }] } }[d] || null),
};
const s4 = Array.from({ length: 4 }, () => set(100, 8));

test('a drop is raised with its numbers, a second one in a row says so', () => {
  const log = [session('2026-12-21', 'Lower', [lift('Squat', set(90, 8))]), session('2026-12-14', 'Lower', [lift('Squat', set(95, 8))]), session('2026-12-07', 'Lower', [lift('Squat', set(100, 8))])];
  const p = points({ review: review(log), checkIn: { date: '2026-12-20', sleep: 3, stress: 5 } });
  expect(p.down.why).toBe('Squat −5.3% on 21 Dec, second drop in a row. Their check-in on 20 Dec had sleep 3/10.');
  expect(points({ review: review(log), checkIn: { date: '2026-12-01', sleep: 3 } }).down.why).not.toContain('check-in');
  expect(points({ review: { ...review(log), position: { deload: true } } }).down).toBeUndefined();
});

test('a drop covered by stopping further from failure is an effort point', () => {
  const log = (now, then) => review([session('2026-12-21', 'Lower', [lift('Squat', now)]), session('2026-12-14', 'Lower', [lift('Squat', then)])]);
  const eased = points({ review: log(set(100, 6, 3), set(100, 8, 1)) });
  expect(eased.down).toBeUndefined();
  expect(eased.effort.why).toContain('Squat 3 RIR, last time 1');
  expect(points({ review: log(set(80, 6, 2), set(100, 8, 1)) }).down).toBeDefined(); // far too big to be effort
  expect(points({ review: log(set(100, 6), set(100, 8, 1)) }).down).toBeDefined();   // effort not logged
});

test('a missed day is one point, not also a point per muscle on it', () => {
  const p = points({ review: review([session('2026-12-21', 'Lower', [lift('Squat', ...s4)])], plan) });
  expect(p.missed.title).toBe('Upper not logged');
  expect(p.sets).toBeUndefined();
  const both = points({ review: review([session('2026-12-21', 'Lower', [lift('Squat', ...s4)]), session('2026-12-18', 'Upper', [lift('Bench', ...s4), lift('Row', set(60, 8))])], plan) });
  expect(both.sets.why).toBe('Back 1 of 4 sets.');
  expect(both.done.good).toBe(true);
  expect(points({ review: review([], plan) }).missed.title).toBe('No sessions logged');
});

test('fatigue needs two high ratings', () => {
  const rated = (...f) => points({ review: review(f.map((fatigue, i) => session('2026-12-' + (18 + i), 'D' + i, [lift('Squat', set(100, 8))], { rating: { fatigue } }))) });
  expect(rated(4, 3).fatigue).toBeUndefined();
  expect(rated(4, 5, 2).fatigue.why).toContain('2 of 3');
});

test('cardio and steps against their usual week', () => {
  const a = { minutes: 20, usualMinutes: 90, usualWeeks: 4, average: 6000, countedDays: 5, usualSteps: 9000, goal: 8000, goalDays: 0 };
  expect(Object.keys(points({ review: null, activity: a }))).toEqual(['cardio', 'steps']);
  expect(points({ activity: { ...a, countedDays: 2, minutes: 60 } })).toEqual({});
  expect(points({ activity: { ...a, minutes: 90, average: 9000, goalDays: 5 } }).stepGoal.good).toBe(true);
  expect(points({ activity: { ...a, usualSteps: null } }).steps.title).toBe('Steps under their goal');
});

test('draft: good news first; the card escapes client text and remembers what is unticked', () => {
  const pts = [{ id: 'down', title: '<img>', why: 'w', say: 'Q?' }, { id: 'done', good: true, title: 'Done', why: 'w', say: 'Nice.' }];
  expect(RP.message(pts, { first: 'Sam', from: '2026-12-16', to: TODAY })).toBe('Hi Sam, I went through your log for 16 Dec to 22 Dec.\n\n• Nice.\n• Q?');
  const out = RP.html({ points: pts, off: ['down'], helpers: { cardHead: () => '' } });
  expect(out).not.toContain('<img>');
  expect(out).toContain('data-tr-point="down">');
  expect(out).toContain('data-tr-point="done" checked>');
  expect(RP.html({ points: [], helpers: { cardHead: () => '' } })).toContain('Nothing stands out');
});
