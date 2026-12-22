// The PDF report of the coach's Training tab (coach/review-report.js).
const TR = require('../coach/training-review.js');
const AR = require('../coach/activity-review.js');
const RR = require('../coach/review-report.js');

const TODAY = '2026-12-22';
const lift = (name, ...sets) => ({ name, unit: 'kg', placeKey: '', place: '', laidOut: sets.length, sets });
const session = (date, exercises) => ({ id: date, date, title: 'Leg', day: 'Leg', planned: true, exercises, durationMin: 60 });
const review = sessions => TR.build({ sessions, end: TODAY, today: TODAY, plan: null, muscleOf: () => 'quads' });
const activity = AR.build({ end: TODAY, today: TODAY, activity: { from: '2026-09-02', cardio: [{ date: '2026-12-20', type: '<u>x', duration: 30, distance: 5 }], steps: { '2026-12-20': 9000 }, stepsGoal: 8000 } });
const make = o => RR.html({ name: 'Sam <b>', points: [], ...o }, { TR, AR });

test('same numbers as the tab, everything from the client escaped', () => {
  const out = make({ review: review([session('2026-12-21', [lift('<img src=x>', { weight: 105, reps: 8, rir: 2 })]), session('2026-12-14', [lift('<img src=x>', { weight: 100, reps: 8, rir: 2 })])]), activity, context: [['Program', '<i>P']] });
  expect(out).not.toMatch(/<img|<i>P|<u>x|Sam <b>/);
  expect(out).toContain('+5%');
  expect(out).toContain('105×8 @2');
  expect(out).toContain('9,000');
  expect(out).toContain('<title>Training review - Sam &lt;b&gt; - 2026-12-22</title>');
});

test('notes hold the lines, good news first, never the reasons', () => {
  const out = make({ activity, points: [{ id: 'down', say: 'How did it feel?', why: 'sleep 3/10' }, { id: 'done', good: true, say: 'Nice.', why: 'w' }] });
  expect(out).toContain('• Nice.\n• How did it feel?</div>');
  expect(out).not.toContain('sleep 3/10');
});

test('works with only cardio and steps, and with an empty week', () => {
  expect(make({ review: null, activity })).toContain('<h2>Cardio</h2>');
  expect(make({ review: review([]), activity: null })).toContain('Nothing logged in these 7 days.');
});
