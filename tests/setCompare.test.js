const core = require('../src/js/set-compare-core.js');

const { compareSet, lastSetFor, stampExercise, chipsFor, isUp } = core;

function entry(exercise, sets, extra = {}) {
  return Object.assign({
    exercise,
    unit: 'kg',
    repsArray: sets.map(s => s[1]),
    weightsArray: sets.map(s => s[0]),
    setTypeArray: sets.map(s => s[2] || 'standard'),
  }, extra);
}

function workout(date, log, extra = {}) {
  return Object.assign({ date, title: 'Push', log }, extra);
}

describe('compareSet', () => {
  test('more weight → load_up with the delta rounded to 0.25', () => {
    expect(compareSet({ weight: 82.6, reps: 8 }, { weight: 80, reps: 8 })).toEqual({ kind: 'load_up', delta: 2.5 });
  });

  test('same weight, more reps → reps_up', () => {
    expect(compareSet({ weight: 80, reps: 10 }, { weight: 80.005, reps: 8 })).toEqual({ kind: 'reps_up', delta: 2 });
  });

  test('both up → load_reps_up', () => {
    expect(compareSet({ weight: 82.5, reps: 9 }, { weight: 80, reps: 8 }))
      .toEqual({ kind: 'load_reps_up', loadDelta: 2.5, repsDelta: 1 });
  });

  test('same numbers → same', () => {
    expect(compareSet({ weight: 80, reps: 8 }, { weight: 80, reps: 8 })).toEqual({ kind: 'same' });
  });

  test('same weight, fewer reps → down', () => {
    expect(compareSet({ weight: 80, reps: 7 }, { weight: 80, reps: 8 })).toEqual({ kind: 'down' });
  });

  test('less weight and not more reps → down', () => {
    expect(compareSet({ weight: 75, reps: 8 }, { weight: 80, reps: 8 })).toEqual({ kind: 'down' });
  });

  test('e1RM tie-break: heavier with fewer reps is load_up only when e1RM holds', () => {
    // 85×7 = 104.83 vs 80×8 = 101.33 → holds
    expect(compareSet({ weight: 85, reps: 7 }, { weight: 80, reps: 8 })).toEqual({ kind: 'load_up', delta: 5 });
    // 82.5×5 = 96.25 vs 80×8 = 101.33 → lower
    expect(compareSet({ weight: 82.5, reps: 5 }, { weight: 80, reps: 8 })).toEqual({ kind: 'down' });
    // exact tie counts as holding: 90×0... use 60×10 (80) vs 75×2 (80)
    expect(compareSet({ weight: 75, reps: 2 }, { weight: 60, reps: 10 })).toEqual({ kind: 'load_up', delta: 15 });
  });

  test('nothing to compare → null', () => {
    expect(compareSet({ weight: 80, reps: 8 }, null)).toBeNull();
    expect(compareSet(null, { weight: 80, reps: 8 })).toBeNull();
    expect(compareSet({ weight: 80, reps: 0 }, { weight: 80, reps: 8 })).toBeNull();
  });
});

describe('lastSetFor', () => {
  const history = [
    workout('2026-12-10', [entry('Bench', [[77.5, 9], [70, 10, 'backoff']])]),
    workout('2026-12-14', [entry('Bench', [[80, 8, 'top-set'], [72.5, 10, 'backoff'], [72.5, 9, 'backoff']])]),
    workout('2026-12-21', [entry('Bench', [[82.5, 8, 'top-set']])]),
  ];

  test('same set index from the last session before today', () => {
    expect(lastSetFor('Bench', 0, history, 2, { type: 'top-set' })).toMatchObject({ weight: 80, reps: 8 });
    expect(lastSetFor('bench', 2, history, 2, { type: 'backoff', roleIndex: 1 })).toMatchObject({ weight: 72.5, reps: 9 });
  });

  test('set index past the end falls back to the last working set', () => {
    expect(lastSetFor('Bench', 5, history, 2, { type: 'backoff' })).toMatchObject({ weight: 72.5, reps: 9 });
  });

  test('back-off never compares with a top set', () => {
    // Today's 1st set is a back-off; last session's 1st set is a top set → its 1st back-off.
    expect(lastSetFor('Bench', 0, history, 2, { type: 'backoff', roleIndex: 0 })).toMatchObject({ weight: 72.5, reps: 10 });
    const noBackoff = [workout('2026-12-14', [entry('Row', [[60, 8, 'top-set']])]), workout('2026-12-21', [entry('Row', [[50, 10, 'backoff']])])];
    expect(lastSetFor('Row', 0, noBackoff, 1, { type: 'backoff' })).toBeNull();
  });

  test('missing last session → null', () => {
    expect(lastSetFor('Squat', 0, history, 2)).toBeNull();
  });

  test('planned sessions only count ticked sets', () => {
    const ws = [
      workout('2026-12-14', [entry('Bench', [[100, 8], [80, 8]], { completedArray: [false, true] })], { metadata: { planned: true } }),
      workout('2026-12-21', [entry('Bench', [[80, 9]])]),
    ];
    expect(lastSetFor('Bench', 0, ws, 1)).toMatchObject({ weight: 80, reps: 8 });
  });

  test('alt gym / machine: only like for like', () => {
    const altGym = { altGym: true, gymName: 'Hotel Gym', altMachine: false };
    const ws = [
      workout('2026-12-10', [entry('Bench', [[60, 8]], { sessionCtx: altGym })]),
      workout('2026-12-14', [entry('Bench', [[80, 8]])]),
      workout('2026-12-21', [entry('Bench', [[62.5, 8]], { sessionCtx: altGym })]),
    ];
    expect(lastSetFor('Bench', 0, ws, 2)).toMatchObject({ weight: 60 }); // hotel gym vs hotel gym
    expect(lastSetFor('Bench', 0, ws, 2, { gymKey: '' })).toMatchObject({ weight: 80 });
    // An unsaved alt machine (no machineId) compares with nothing.
    expect(lastSetFor('Bench', 0, ws, 2, { gymKey: null })).toBeNull();
  });
});

describe('stampExercise', () => {
  test('stamps every set of the lift, one compare per set', () => {
    const ws = [
      workout('2026-12-14', [entry('Bench', [[80, 8], [80, 8], [80, 7]])]),
      workout('2026-12-21', [entry('Bench', [[82.5, 8], [80, 10], [80, 6]])]),
    ];
    stampExercise(ws, 1, 'Bench');
    expect(ws[1].log[0].setCompare).toEqual([
      { unit: 'kg', kind: 'load_up', delta: 2.5 },
      { unit: 'kg', kind: 'reps_up', delta: 2 },
      { unit: 'kg', kind: 'down' },
    ]);
  });

  test('first session of a lift → no chips', () => {
    const ws = [workout('2026-12-21', [entry('Bench', [[80, 8]])])];
    stampExercise(ws, 0, 'Bench');
    expect(ws[0].log[0].setCompare).toEqual([null]);
  });

  test('quick log: sets split across entries count in order', () => {
    const ws = [
      workout('2026-12-14', [entry('Bench', [[80, 8], [80, 8]])]),
      workout('2026-12-21', [entry('Bench', [[80, 8]]), entry('Bench', [[80, 9]])]),
    ];
    stampExercise(ws, 1, 'Bench');
    expect(ws[1].log[0].setCompare[0]).toMatchObject({ kind: 'same' });
    expect(ws[1].log[1].setCompare[0]).toMatchObject({ kind: 'reps_up', delta: 1 });
  });

  test('planned: unticked sets get no chip; unticking clears it', () => {
    const ws = [
      workout('2026-12-14', [entry('Bench', [[80, 8], [80, 8]])]),
      workout('2026-12-21', [entry('Bench', [[82.5, 8], [80, 8]], { completedArray: [true, false] })], { metadata: { planned: true } }),
    ];
    stampExercise(ws, 1, 'Bench');
    expect(ws[1].log[0].setCompare).toEqual([{ unit: 'kg', kind: 'load_up', delta: 2.5 }, null]);
    ws[1].log[0].completedArray[0] = false;
    stampExercise(ws, 1, 'Bench');
    expect(ws[1].log[0].setCompare).toEqual([null, null]);
  });

  test('no down chip on a back-off, a deload, or a set planned lighter', () => {
    const last = workout('2026-12-14', [entry('Bench', [[80, 8], [80, 8]])]);
    const backoff = [last, workout('2026-12-21', [entry('Bench', [[80, 8], [70, 8, 'backoff']])])];
    stampExercise(backoff, 1, 'Bench');
    expect(backoff[1].log[0].setCompare[1]).toBeNull();

    const deload = [last, workout('2026-12-21', [entry('Bench', [[70, 8]])], { metadata: { deload: true } })];
    stampExercise(deload, 1, 'Bench');
    expect(deload[1].log[0].setCompare[0]).toBeNull();

    const plannedLow = [last, workout('2026-12-21', [entry('Bench', [[70, 8]], { plannedWeightsArray: [70], completedArray: [true] })], { metadata: { planned: true } })];
    stampExercise(plannedLow, 1, 'Bench');
    expect(plannedLow[1].log[0].setCompare[0]).toBeNull();

    // Up chips still show on a deload.
    const deloadUp = [last, workout('2026-12-21', [entry('Bench', [[80, 9]])], { metadata: { deload: true } })];
    stampExercise(deloadUp, 1, 'Bench');
    expect(deloadUp[1].log[0].setCompare[0]).toMatchObject({ kind: 'reps_up' });
  });

  test('alt gym today compares with that gym only; unnamed alt gym gets nothing', () => {
    const hotel = { altGym: true, gymName: 'Hotel', altMachine: false };
    const ws = [
      workout('2026-12-14', [entry('Bench', [[80, 8]])]),
      workout('2026-12-21', [entry('Bench', [[60, 8]], { sessionCtx: hotel })]),
    ];
    stampExercise(ws, 1, 'Bench');
    expect(ws[1].log[0].setCompare).toEqual([null]);
    const unnamed = [
      workout('2026-12-14', [entry('Bench', [[80, 8]], { sessionCtx: { altGym: true, gymName: '' } })]),
      workout('2026-12-21', [entry('Bench', [[85, 8]], { sessionCtx: { altGym: true, gymName: '' } })]),
    ];
    stampExercise(unnamed, 1, 'Bench');
    expect(unnamed[1].log[0].setCompare).toEqual([null]);
  });

  test('units follow the entry: last time in kg, today in lb', () => {
    const ws = [
      workout('2026-12-14', [entry('Bench', [[100, 5]])]),
      workout('2026-12-21', [entry('Bench', [[225, 5]], { unit: 'lb' })]),
    ];
    stampExercise(ws, 1, 'Bench');
    const cmp = ws[1].log[0].setCompare[0];
    expect(cmp.kind).toBe('load_up');
    expect(cmp.unit).toBe('lb');
    expect(chipsFor(cmp)[0].text).toBe('↑ Load +4.5 lb');
  });

  test('never throws on junk', () => {
    expect(() => stampExercise(null, 0, 'Bench')).not.toThrow();
    expect(() => stampExercise([{ date: 'x', log: [null, { exercise: 'Bench' }] }], 0, 'Bench')).not.toThrow();
  });
});

describe('chipsFor', () => {
  test('chip text per kind', () => {
    expect(chipsFor({ kind: 'load_up', delta: 2.5 }, 'kg')).toEqual([{ tone: 'up', text: '↑ Load +2.5 kg' }]);
    expect(chipsFor({ kind: 'reps_up', delta: 2 })).toEqual([{ tone: 'up', text: '↑ Reps +2' }]);
    expect(chipsFor({ kind: 'load_reps_up', loadDelta: 5, repsDelta: 1 }, 'lb').map(c => c.text)).toEqual(['↑ Load +5 lb', '↑ Reps +1']);
    expect(chipsFor({ kind: 'same' })).toEqual([{ tone: 'same', text: '= Same as last' }]);
    expect(chipsFor({ kind: 'down' })).toEqual([{ tone: 'down', text: '↓ Below last' }]);
    expect(chipsFor(null)).toEqual([]);
  });

  test('isUp', () => {
    expect(isUp({ kind: 'load_up' })).toBe(true);
    expect(isUp({ kind: 'same' })).toBe(false);
    expect(isUp(null)).toBe(false);
  });
});

describe('set-complete wiring', () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  const store = {};
  beforeAll(() => {
    globalThis.document = dom.window.document;
    globalThis.CustomEvent = dom.window.CustomEvent;
    globalThis.localStorage = {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    };
    globalThis.currentUser = 'u1';
    globalThis.SetCompareCore = core;
    jest.useFakeTimers();
  });
  afterAll(() => {
    jest.useRealTimers();
    delete globalThis.SetCompareCore;
    delete globalThis.currentUser;
  });

  test('ticking a planned set stamps its chip; unticking removes it', () => {
    jest.isolateModules(() => {
      const sc = require('../src/js/set-complete');
      store.workouts_u1 = JSON.stringify([
        workout('2026-12-14', [entry('Bench', [[80, 8], [80, 8]])]),
        workout('2026-12-21', [entry('Bench', [[82.5, 8], [80, 8]], { completedArray: [false, false], skippedArray: [false, false] })],
          { metadata: { source: 'program', planned: true } }),
      ]);
      sc.completeSet(1, 0, 0, true);
      let saved = JSON.parse(store.workouts_u1)[1].log[0];
      expect(saved.setCompare).toEqual([{ unit: 'kg', kind: 'load_up', delta: 2.5 }, null]);
      sc.completeSet(1, 0, 0, false);
      saved = JSON.parse(store.workouts_u1)[1].log[0];
      expect(saved.setCompare).toEqual([null, null]);
    });
  });
});
