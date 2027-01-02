const core = require('../src/js/lift-history-core.js');

const { sessionsFor, summary, allLifts, tagsFor, targetFor, parseRange } = core;

function entry(exercise, sets, extra = {}) {
  return Object.assign({
    exercise,
    unit: 'kg',
    repsArray: sets.map(s => s[1]),
    weightsArray: sets.map(s => s[0]),
    setTypeArray: sets.map(s => s[2] || 'standard'),
  }, extra);
}
const w = (date, log, extra = {}) => Object.assign({ date, log }, extra);

describe('tags', () => {
  test('load up, reps up, both, same, down', () => {
    expect(tagsFor({ weight: 82.5, reps: 8 }, { weight: 80, reps: 8 })).toEqual(['load_up']);
    expect(tagsFor({ weight: 80, reps: 10 }, { weight: 80, reps: 8 })).toEqual(['reps_up']);
    expect(tagsFor({ weight: 82.5, reps: 9 }, { weight: 80, reps: 8 })).toEqual(['load_up', 'reps_up']);
    expect(tagsFor({ weight: 80, reps: 8 }, { weight: 80, reps: 8 })).toEqual(['same']);
    expect(tagsFor({ weight: 75, reps: 8 }, { weight: 80, reps: 8 })).toEqual(['down']);
    expect(tagsFor({ weight: 75, reps: 12 }, { weight: 80, reps: 8 })).toEqual(['down']);
  });

  test('sessionsFor: newest first, one row per day, tagged against the session before', () => {
    const ws = [
      w('2026-12-01', [entry('Bench', [[80, 8], [80, 7]])]),
      w('2026-12-04', [entry('Bench', [[80, 9]]), entry('Bench', [[80, 8]])]), // quick log: two entries, one day
      w('2026-12-08', [entry('Bench', [[82.5, 8]])]),
      w('2026-12-11', [entry('Bench', [[82.5, 8]])]),
    ];
    const rows = sessionsFor('bench', ws);
    expect(rows.map(r => r.date)).toEqual(['2026-12-11', '2026-12-08', '2026-12-04', '2026-12-01']);
    expect(rows.map(r => r.tags)).toEqual([['same'], ['load_up'], ['reps_up'], []]);
    expect(rows[2].topSet).toEqual({ weight: 80, reps: 9 });
  });
});

describe('comparable sessions only', () => {
  const hotel = { altGym: true, gymName: 'Hotel', altMachine: false };
  const ws = [
    w('2026-12-01', [entry('Bench', [[80, 8]])]),
    w('2026-12-04', [entry('Bench', [[60, 10]], { sessionCtx: hotel })]),
    w('2026-12-06', [entry('Bench', [[62.5, 10]], { sessionCtx: hotel })]),
    w('2026-12-08', [entry('Bench', [[82.5, 8]])]),
    w('2026-12-10', [entry('Bench', [[100, 8]], { sessionCtx: { altGym: true, gymName: '' } })]),
  ];

  test('alt gym compares with that gym; unnamed alt gym gets no tags', () => {
    const rows = sessionsFor('Bench', ws);
    const by = Object.fromEntries(rows.map(r => [r.date, r.tags]));
    expect(by['2026-12-08']).toEqual(['load_up']); // vs 12-01, not the hotel
    expect(by['2026-12-06']).toEqual(['load_up']); // hotel vs hotel
    expect(by['2026-12-04']).toEqual([]);
    expect(by['2026-12-10']).toEqual([]);
  });

  test('summary: best set and since first from the usual gym', () => {
    const s = summary('Bench', ws);
    expect(s.bestSet).toEqual({ weight: 82.5, reps: 8 });
    expect(s.sinceFirstKg).toBe(2.5);
    expect(s.sessionCount).toBe(5);
    expect(s.firstDate).toBe('2026-12-01');
  });
});

describe('planned sessions', () => {
  test('only ticked sets count', () => {
    const ws = [
      w('2026-12-01', [entry('Squat', [[100, 5]])]),
      w('2026-12-04', [entry('Squat', [[140, 5], [100, 6]], { completedArray: [false, true] })], { metadata: { planned: true, source: 'program' } }),
      w('2026-12-08', [entry('Squat', [[150, 5]], { completedArray: [false] })], { metadata: { planned: true } }),
    ];
    const rows = sessionsFor('Squat', ws);
    expect(rows.map(r => r.date)).toEqual(['2026-12-04', '2026-12-01']);
    expect(rows[0].topSet).toEqual({ weight: 100, reps: 6 });
    expect(rows[0].tags).toEqual(['reps_up']);
  });
});

describe('targets', () => {
  test('parseRange', () => {
    expect(parseRange('8-10')).toEqual({ repsMin: 8, repsMax: 10 });
    expect(parseRange('8–12')).toEqual({ repsMin: 8, repsMax: 12 });
    expect(parseRange('6')).toEqual({ repsMin: 6, repsMax: 6 });
    expect(parseRange('heavy')).toBeNull();
    expect(parseRange(null)).toBeNull();
  });

  test('program range and planned weight (back-offs ignored)', () => {
    expect(targetFor([entry('Bench', [[80, 8], [70, 10, 'backoff']], { repRange: '8-10', plannedWeightsArray: [80, 70] })]))
      .toEqual({ weight: 80, repsMin: 8, repsMax: 10 });
  });

  test('log form target (goal / repGoal), else none', () => {
    expect(targetFor([entry('Bench', [[80, 8]], { goal: 85, repGoal: 6 })])).toEqual({ weight: 85, repsMin: 6, repsMax: 6 });
    expect(targetFor([entry('Bench', [[80, 8]], { repRange: '8-12' })])).toEqual({ weight: null, repsMin: 8, repsMax: 12 });
    expect(targetFor([entry('Bench', [[80, 8]])])).toBeNull();
  });

  test('carried on session rows', () => {
    const rows = sessionsFor('Bench', [w('2026-12-01', [entry('Bench', [[80, 9]], { repRange: '8-10', plannedWeightsArray: [80] })])]);
    expect(rows[0].target).toEqual({ weight: 80, repsMin: 8, repsMax: 10 });
  });
});

describe('since first', () => {
  test('one session → null ("—")', () => {
    expect(summary('Row', [w('2026-12-01', [entry('Row', [[60, 10]])])]).sinceFirstKg).toBeNull();
  });

  test('latest top set minus the first, converting units', () => {
    const ws = [
      w('2026-10-01', [entry('Row', [[60, 10]])]),
      w('2026-12-01', [entry('Row', [[70, 10]])]),
      w('2026-12-08', [entry('Row', [[155, 10]], { unit: 'lb' })]),
    ];
    const s = summary('Row', ws);
    expect(s.unit).toBe('lb');
    expect(s.sinceFirstKg).toBeCloseTo(155 - 60 * 2.20462, 1);
  });

  test('no sessions', () => {
    expect(summary('Nope', [])).toMatchObject({ sessionCount: 0, sinceFirstKg: null, bestSet: null });
  });
});

describe('allLifts', () => {
  test('every lift, biggest gain first', () => {
    const ws = [
      w('2026-12-01', [entry('Bench', [[80, 8]]), entry('Squat', [[100, 5]]), entry('Curl', [[30, 10]])]),
      w('2026-12-08', [entry('Bench', [[85, 8]]), entry('Squat', [[110, 5]])]),
    ];
    const lifts = allLifts(ws);
    expect(lifts.map(l => [l.name, l.sinceFirstKg])).toEqual([['Squat', 10], ['Bench', 5], ['Curl', null]]);
    expect(lifts[0].bestSet).toEqual({ weight: 110, reps: 5 });
  });
});

describe('panel HTML', () => {
  beforeAll(() => { globalThis.LiftHistoryCore = core; });
  afterAll(() => { delete globalThis.LiftHistoryCore; });
  const UI = require('../src/js/lift-history.js');

  test('tiles, tagged rows with targets, show all after 10', () => {
    const ws = [];
    for (let i = 1; i <= 12; i++) {
      ws.push(w(`2026-11-${String(i).padStart(2, '0')}`, [entry('Bench', [[70 + i * 0.5, 8]], i === 12 ? { repRange: '8-10', plannedWeightsArray: [76] } : {})]));
    }
    const html = UI.renderHTML('Bench', ws, { now: new Date(2026, 11, 21) });
    expect(html).toContain('Best set');
    expect(html).toContain('+5.5 kg');
    expect(html).toContain('76 × 8');
    expect(html).toContain('target 76 × 8–10');
    expect(html).toContain('Load ↑');
    expect((html.match(/class="lh-row"/g) || []).length).toBe(10);
    expect(html).toContain('Show all 12');
    expect(html).toContain('All lifts · progress since first session');
    const all = UI.renderHTML('Bench', ws, { all: true });
    expect((all.match(/class="lh-row"/g) || []).length).toBe(12);
  });

  test('no red chip on a deload week', () => {
    const ws = [
      w('2026-12-01', [entry('Bench', [[80, 8]])]),
      w('2026-12-08', [entry('Bench', [[60, 8]])], { metadata: { deload: true } }),
    ];
    const html = UI.renderHTML('Bench', ws, {});
    expect(html).not.toContain('↓');
  });

  test('coach target line only where there were targets', () => {
    const ws = [
      w('2026-12-01', [entry('Bench', [[80, 8]])]),
      w('2026-12-08', [entry('Bench', [[82.5, 8]], { plannedWeightsArray: [82.5] })]),
    ];
    expect(UI.targetSeries('Bench', [{ date: '2026-12-01' }, { date: '2026-12-08' }], ws)).toEqual([null, 82.5]);
    expect(UI.targetSeries('Bench', [{ date: '2026-12-01' }], ws)).toBeNull();
    expect(UI.targetDataset('Bench', [{ date: '2026-12-08' }], ws)).toMatchObject({ label: 'Coach target', borderColor: '#c6944f', borderDash: [5, 4] });
  });
});

describe('Libraries rows open the history', () => {
  const { JSDOM } = require('jsdom');
  test('rows are buttons; clicking one opens that exercise', () => {
    const dom = new JSDOM('<!DOCTYPE html><div id="librariesContent"></div>', { url: 'https://app.test/' });
    const store = { fitnessAppUser: 'u1', workouts_u1: JSON.stringify([w('2026-12-01', [entry('Bench Press', [[80, 8]])])]) };
    globalThis.document = dom.window.document;
    globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
    globalThis.currentUser = 'u1';
    const opened = [];
    globalThis.openExerciseHistory = name => opened.push(name);
    jest.isolateModules(() => {
      const lib = require('../src/js/libraries.js');
      lib.renderLibraries();
    });
    const row = dom.window.document.querySelector('button.sq-row[data-history-exercise]');
    expect(row).not.toBeNull();
    expect(row.type).toBe('button');
    row.click();
    expect(opened).toEqual(['Bench Press']);
    delete globalThis.openExerciseHistory;
    delete globalThis.currentUser;
  });
});
