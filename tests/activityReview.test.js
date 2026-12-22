// The coach's cardio and steps cards (coach/activity-review.js).
const AR = require('../coach/activity-review.js');

const helpers = { cardHead: (k, v, u) => `<h4>${k} ${v == null ? '' : v}${u || ''}</h4>` };
const ACT = {
  from: '2026-09-02', stepsGoal: 8000, stepsAsOf: '2026-12-22',
  cardio: [
    { date: '2026-12-21', type: 'run', duration: 30, distance: 6, calories: 320, heartRate: 151, intensity: 'hard', fromTracker: false },
    { date: '2026-12-17', type: '<b>x', duration: 45, distance: null, fromTracker: true },
    { date: '2026-12-14', type: 'walk', duration: 60 },
    { date: '2026-12-03', type: 'cycle', duration: 30 },
  ],
  steps: { '2026-12-16': 9000, '2026-12-17': 7000, '2026-12-22': 1200 },
};
const run = (over, end = '2026-12-22') => ({ activity: { ...ACT, ...over }, end, today: '2026-12-22' });

test('cardio in the 7 days against the weeks before, from the first entry on', () => {
  const r = AR.build(run());
  expect([r.from, r.cardio.length, r.minutes]).toEqual(['2026-12-16', 2, 75]);
  // 9–15 Dec: 60, 2–8 Dec: 30; earlier weeks are before the first entry.
  expect([r.usualMinutes, r.usualWeeks]).toEqual([45, 2]);
});

test('missing days are not zeros and an unfinished day stays out of the average', () => {
  const r = AR.build(run());
  expect([r.average, r.countedDays, r.goalDays]).toEqual([8000, 2, 1]);
  expect(r.days[6]).toEqual({ date: '2026-12-22', steps: 1200, soFar: true });
  // The client last shared on the 17th, so that count was sent mid-day.
  expect(AR.build(run({ stepsAsOf: '2026-12-17' })).average).toBe(9000);
  expect(r.usualSteps).toBeNull();
});

test('html: escaped, with pace, and plain empty states', () => {
  const out = AR.html({ ...run(), helpers });
  expect(out).toContain('5:00 /km');
  expect(out).toContain('&lt;b&gt;x');
  expect(out).toContain('reached on 1 of 2 full days');
  expect(out).toContain('4 days without a count');
  const none = AR.html({ ...run({ cardio: [], steps: {}, stepsGoal: null }), helpers });
  expect(none).toContain('No cardio logged in these 7 days.');
  expect(none).toContain('No step counts for these 7 days.');
  expect(AR.paceText({ type: 'cycle', duration: 60, distance: 24 })).toBe('24.0 km/h');
});
