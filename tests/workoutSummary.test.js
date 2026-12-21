const core = require('../src/js/workout-summary-core.js');
const { renderHTML } = require('../src/js/workout-summary.js');

const { buildWorkoutSummary } = core;

function entry(exercise, sets, extra = {}) {
  return Object.assign({
    exercise,
    unit: 'kg',
    repsArray: sets.map(s => s[1]),
    weightsArray: sets.map(s => s[0]),
    setTypeArray: sets.map(s => s[2] || 'standard'),
  }, extra);
}

const lastPush = { date: '2026-12-17', title: 'Push A', log: [
  entry('Bench', [[77.5, 9], [77.5, 8]]),
  entry('Fly', [[15, 12]]),
] };
const otherDay = { date: '2026-12-19', title: 'Pull', log: [entry('Row', [[60, 10]])] };

describe('buildWorkoutSummary', () => {
  test('volume delta vs the last session with the same title', () => {
    const today = { date: '2026-12-21', title: 'Push A', log: [
      entry('Bench', [[80, 10], [80, 8]]),
      entry('Fly', [[15, 12]]),
    ] };
    const s = buildWorkoutSummary(today, [lastPush, otherDay, today], { durationMin: 52 });
    // today 800 + 640 + 180 = 1620; last 697.5 + 620 + 180 = 1497.5 → 1498
    expect(s.volume).toBe(1620);
    expect(s.lastVolume).toBe(1498);
    expect(s.volumeDeltaPct).toBe(8);
    expect(s.lastDate).toBe('2026-12-17');
    expect(s.lastWeekday).toBe('Thursday');
    expect(s.durationMin).toBe(52);
    expect(s.title).toBe('Push A');
  });

  test('no matching title: the session sharing the most exercises', () => {
    const today = { date: '2026-12-21', title: 'Workout on 2026-12-21', log: [entry('Bench', [[80, 8]]), entry('Fly', [[15, 12]])] };
    const s = buildWorkoutSummary(today, [lastPush, otherDay], {});
    expect(s.lastDate).toBe('2026-12-17');
  });

  test('sets beaten come from the set chips', () => {
    const today = { date: '2026-12-21', title: 'Push A', log: [
      entry('Bench', [[80, 10], [77.5, 8]], { setCompare: [{ kind: 'load_reps_up' }, { kind: 'same' }] }),
      entry('Fly', [[15, 13]], { setCompare: [{ kind: 'reps_up' }] }),
    ] };
    const s = buildWorkoutSummary(today, [lastPush], {});
    expect(s.setsBeaten).toBe(2);
    expect(s.setsCompared).toBe(3);
  });

  test('PR list from what pr-tracker recorded today', () => {
    const today = { date: '2026-12-21', title: 'Push A', log: [entry('Bench', [[80, 10]]), entry('Fly', [[15, 12]])] };
    const prBoard = {
      Bench: { weight: 80, weightReps: 10, weightDate: '2026-12-21', e1rm: 106.7, e1rmDate: '2026-12-21' },
      Fly: { weight: 20, weightReps: 8, weightDate: '2026-10-01', e1rm: 25, e1rmDate: '2026-10-01' },
      Squat: { weight: 140, weightReps: 3, weightDate: '2026-12-21' },
    };
    const s = buildWorkoutSummary(today, [lastPush], { prBoard });
    expect(s.prs).toEqual([{ exercise: 'Bench', weight: 80, reps: 10 }]);
    expect(s.exercises.find(e => e.name === 'Bench').tag).toBe('pr');
  });

  test('exercise tags against last time\'s top set', () => {
    const last = { date: '2026-12-17', title: 'Legs', log: [
      entry('Squat', [[100, 5]]), entry('Curl', [[40, 10]]), entry('Press', [[60, 8]]), entry('Lunge', [[30, 10]]),
    ] };
    const today = { date: '2026-12-21', title: 'Legs', log: [
      entry('Squat', [[102.5, 5]]), entry('Curl', [[40, 12]]), entry('Press', [[60, 8]]), entry('Lunge', [[25, 10]]),
      entry('Calf', [[50, 15]]),
    ] };
    const s = buildWorkoutSummary(today, [last], {});
    const tags = Object.fromEntries(s.exercises.map(e => [e.name, e.tag]));
    expect(tags).toEqual({ Squat: 'load_up', Curl: 'reps_up', Press: 'same', Lunge: 'down', Calf: 'first' });
    const squat = s.exercises[0];
    expect(squat.topSet).toEqual({ weight: 102.5, reps: 5 });
    expect(squat.lastTopSet).toEqual({ weight: 100, reps: 5 });
  });

  test('top set uses the tagged Top Set rule', () => {
    const today = { date: '2026-12-21', title: 'X', log: [entry('Bench', [[70, 12], [85, 3, 'top-set'], [90, 1, 'backoff']])] };
    expect(buildWorkoutSummary(today, [], {}).exercises[0].topSet).toEqual({ weight: 85, reps: 3 });
  });

  test('first ever session: no deltas, everything tagged first', () => {
    const today = { date: '2026-12-21', title: 'Push A', log: [entry('Bench', [[80, 8]])] };
    const s = buildWorkoutSummary(today, [today], {});
    expect(s.first).toBe(true);
    expect(s.volumeDeltaPct).toBeNull();
    expect(s.lastWeekday).toBe('');
    expect(s.exercises[0].tag).toBe('first');
  });

  test('planned workouts count ticked sets only, today and last time', () => {
    const lastPlanned = { date: '2026-12-17', title: 'Push A', metadata: { planned: true, source: 'program' }, log: [
      entry('Bench', [[80, 8], [200, 8]], { completedArray: [true, false] }),
    ] };
    const today = { date: '2026-12-21', title: 'Push A', metadata: { planned: true, source: 'program' }, log: [
      entry('Bench', [[82.5, 8], [300, 8]], { completedArray: [true, false], setCompare: [{ kind: 'load_up' }, { kind: 'load_up' }] }),
      entry('Fly', [[15, 12]], { completedArray: [false] }),
    ] };
    const s = buildWorkoutSummary(today, [lastPlanned], {});
    expect(s.volume).toBe(660);
    expect(s.lastVolume).toBe(640);
    expect(s.setsCompared).toBe(1);
    expect(s.exercises.map(e => e.name)).toEqual(['Bench']);
    expect(s.exercises[0].lastTopSet).toEqual({ weight: 80, reps: 8 });
  });

  test('a later session never counts as last time', () => {
    const today = { date: '2026-12-15', title: 'Push A', log: [entry('Bench', [[80, 8]])] };
    expect(buildWorkoutSummary(today, [lastPush], {}).first).toBe(true);
  });
});

describe('renderHTML', () => {
  test('header, tiles and rows', () => {
    const today = { date: '2026-12-21', title: 'Push A', log: [entry('Bench', [[80, 10]], { setCompare: [{ kind: 'reps_up' }] })] };
    const s = buildWorkoutSummary(today, [lastPush], { durationMin: 48, prBoard: { Bench: { weight: 80, weightReps: 10, weightDate: '2026-12-21' } } });
    const html = renderHTML(s);
    expect(html).toContain('Workout complete');
    expect(html).toContain('Push A · 48 min · vs Thursday');
    expect(html).toContain('1 / 1');
    expect(html).toContain('ws-tile--pr');
    expect(html).toContain('80 × 10 · was 77.5 × 9');
    expect(html).toContain('ws-tag--pr');
  });

  test('first session: no "vs", no delta, escapes names', () => {
    const today = { date: '2026-12-21', title: '<b>x</b>', log: [entry('<i>Lift</i>', [[50, 5]])] };
    const html = renderHTML(buildWorkoutSummary(today, [], {}));
    expect(html).not.toContain(' · vs ');
    expect(html).not.toContain('vs last');
    expect(html).toContain('&lt;i&gt;Lift&lt;/i&gt;');
    expect(html).not.toContain('<i>Lift');
  });
});

describe('WorkoutSummary.open', () => {
  const { JSDOM } = require('jsdom');
  const store = {};
  let WS;
  beforeAll(() => {
    const dom = new JSDOM('<!DOCTYPE html><body></body>');
    globalThis.document = dom.window.document;
    globalThis.requestAnimationFrame = cb => cb();
    globalThis.localStorage = {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    };
    globalThis.currentUser = 'u1';
    globalThis.WorkoutSummaryCore = core;
    jest.useFakeTimers();
    jest.isolateModules(() => { WS = require('../src/js/workout-summary.js'); });
  });
  afterAll(() => {
    jest.useRealTimers();
    delete globalThis.WorkoutSummaryCore;
    delete globalThis.currentUser;
  });

  test('shows after the Overload Win card closes; Done runs onClose', () => {
    store.workouts_u1 = JSON.stringify([lastPush, { date: '2026-12-21', title: 'Push A', log: [entry('Bench', [[80, 10]])] }]);
    const win = document.createElement('div');
    win.id = '_overloadWin';
    document.body.appendChild(win);
    const onClose = jest.fn();
    expect(WS.open(1, { durationMin: 40, onClose })).toBe(true);
    expect(document.getElementById('workoutSummaryOverlay')).toBeNull();
    win.remove();
    jest.advanceTimersByTime(300);
    const overlay = document.getElementById('workoutSummaryOverlay');
    expect(overlay).not.toBeNull();
    expect(overlay.textContent).toContain('vs Thursday');
    overlay.querySelector('.ws-done').click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('nothing to show → false, so the caller finishes as before', () => {
    store.workouts_u1 = JSON.stringify([{ date: '2026-12-21', log: [] }]);
    expect(WS.open(0, {})).toBe(false);
    store.workouts_u1 = '{not json';
    expect(WS.open(0, {})).toBe(false);
  });
});
