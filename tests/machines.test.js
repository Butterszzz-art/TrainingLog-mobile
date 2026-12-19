const M = require('../src/js/machines');
const PL = require('../src/js/plan-limits');
const { entryGymKey, isComparableEntry, isAltSessionEntry, machineCompareKey, suggestNextSet } = require('../progressiveOverload');

const mk = (id, extra = {}) => ({ id, exercise: 'chest press', brand: '', model: '', gym: '', settings: [], main: false, createdAt: 1, ...extra });

describe('machine helpers', () => {
  test('label falls back from brand + model to "Machine"', () => {
    expect(M.machineLabel({ brand: 'Life Fitness', model: 'Signature' })).toBe('Life Fitness Signature');
    expect(M.machineLabel({ brand: ' Technogym ' })).toBe('Technogym');
    expect(M.machineLabel({ model: 'by the window' })).toBe('by the window');
    expect(M.machineLabel({})).toBe('Machine');
  });

  test('settings text skips empty rows', () => {
    expect(M.settingsText({ settings: [{ k: 'Seat', v: '4' }, { k: '', v: '' }, { k: 'Handles', v: 'mid' }] }))
      .toBe('Seat 4 · Handles mid');
  });

  test('forExercise matches by normalised name, main first', () => {
    const all = [mk('a', { createdAt: 1 }), mk('b', { main: true, createdAt: 2 }), mk('c', { exercise: 'leg press' })];
    expect(M.forExercise(all, '  Chest   Press ').map(m => m.id)).toEqual(['b', 'a']);
  });

  test('upsert keeps one main machine per exercise', () => {
    let all = [mk('a', { main: true }), mk('x', { exercise: 'leg press', main: true })];
    all = M.upsert(all, mk('b', { main: true, exercise: 'Chest Press' }));
    expect(all.find(m => m.id === 'a').main).toBe(false);
    expect(all.find(m => m.id === 'b').main).toBe(true);
    expect(all.find(m => m.id === 'x').main).toBe(true); // other exercise untouched
  });

  test('tagFor: main and unknown are untagged, saved others carry id + name', () => {
    const list = [mk('a', { main: true }), mk('b', { brand: 'Technogym' })];
    expect(M.tagFor('main', list)).toBeNull();
    expect(M.tagFor('a', list)).toBeNull();
    expect(M.tagFor('gone', list)).toBeNull();
    expect(M.tagFor('other', list)).toEqual({ altMachine: true });
    expect(M.tagFor('b', list)).toEqual({ altMachine: true, machineId: 'b', machineName: 'Technogym' });
  });

  test('defaultPick picks a machine saved at the alt gym, else main', () => {
    const list = [mk('a', { main: true }), mk('b', { gym: 'Hotel Gym' })];
    expect(M.defaultPick(list, 'hotel gym')).toBe('b');
    expect(M.defaultPick(list, 'Elsewhere')).toBe('main');
    expect(M.defaultPick(list, '')).toBe('main');
  });

  test('compareKey matches what entryGymKey gives the logged entry', () => {
    const list = [mk('a', { main: true }), mk('b')];
    for (const gymName of ['', 'Hotel Gym']) {
      const gymKey = gymName ? gymName.toLowerCase() : '';
      for (const pick of ['main', 'a', 'b']) {
        const tag = M.tagFor(pick, list);
        const entry = { exercise: 'Chest Press' };
        if (tag || gymName) entry.sessionCtx = { altMachine: false, altGym: !!gymName, gymName, ...(tag || {}) };
        expect(entryGymKey(entry)).toBe(M.compareKey(gymKey, pick, list));
      }
    }
    expect(M.compareKey('', 'other', list)).toBeNull();
    expect(M.compareKey(null, 'b', list)).toBeNull();
  });
});

describe('comparison tracks', () => {
  const usual = { exercise: 'Chest Press' };
  const saved = { exercise: 'Chest Press', sessionCtx: { altMachine: true, machineId: 'b', machineName: 'Technogym' } };
  const unsaved = { exercise: 'Chest Press', sessionCtx: { altMachine: true } };

  test('a saved machine has its own track, kept out of the usual one and PRs', () => {
    expect(entryGymKey(saved)).toBe('|m:b');
    expect(isComparableEntry(saved, null, '|m:b')).toBe(true);
    expect(isComparableEntry(saved, null, '')).toBe(false);
    expect(isComparableEntry(usual, null, '|m:b')).toBe(false);
    expect(isAltSessionEntry(saved)).toBe(true);
  });

  test('an unsaved different machine still compares with nothing', () => {
    expect(entryGymKey(unsaved)).toBeNull();
    expect(isComparableEntry(unsaved, null, null)).toBe(false);
  });

  test('a saved machine at an unnamed alt gym is not comparable', () => {
    expect(machineCompareKey(null, 'b')).toBeNull();
    expect(entryGymKey({ sessionCtx: { altMachine: true, altGym: true, gymName: '', machineId: 'b' } })).toBeNull();
  });

  test('in-session advice reads only the same machine', () => {
    const day = (ctx, weight) => ({
      exercise: 'Chest Press', unit: 'kg', weightsArray: [weight], repsArray: [10],
      setTypeArray: ['top-set'], rirArray: [2], ...(ctx ? { sessionCtx: ctx } : {}),
    });
    const workouts = [{ date: '2026-12-15', log: [day(null, 80), day(saved.sessionCtx, 50)] }];
    const onSaved = suggestNextSet('Chest Press', workouts, { date: '2026-12-15', gymKey: '|m:b' });
    const onUsual = suggestNextSet('Chest Press', workouts, { date: '2026-12-15', gymKey: '' });
    expect(onSaved && onSaved.weight).toBeLessThan(55);
    expect(onUsual && onUsual.weight).toBeGreaterThan(70);
  });
});

describe('free limit', () => {
  test('free saves the main machine plus one other per exercise', () => {
    expect(PL.canSaveMachine([], mk('a', { main: true }), false)).toBe(true);
    expect(PL.canSaveMachine([], mk('a'), false)).toBe(true);
    const one = [mk('a', { main: true }), mk('b')];
    expect(PL.canSaveMachine(one, mk('c'), false)).toBe(false);
    expect(PL.canSaveMachine(one, mk('c'), true)).toBe(true);
  });

  test('editing is always allowed, making a new main can push the old main over the limit', () => {
    const one = [mk('a', { main: true }), mk('b')];
    expect(PL.canSaveMachine(one, mk('b', { brand: 'Matrix' }), false)).toBe(true);
    expect(PL.canSaveMachine(one, mk('c', { main: true }), false)).toBe(false);
    expect(PL.canSaveMachine(one, mk('b', { main: true }), false)).toBe(true); // swap main
  });

  test('a downgraded account keeps editing machines it already has', () => {
    const many = [mk('a', { main: true }), mk('b'), mk('c')];
    expect(PL.canSaveMachine(many, mk('c', { brand: 'Gym80' }), false)).toBe(true);
    expect(PL.canSaveMachine(many, mk('d'), false)).toBe(false);
  });
});

describe('PRs by machine', () => {
  const e = (sets, ctx, extra = {}) => ({
    exercise: 'Chest Press', unit: 'kg',
    weightsArray: sets.map(s => s[0]), repsArray: sets.map(s => s[1]),
    setTypeArray: sets.map(s => s[2] || 'standard'),
    ...(ctx ? { sessionCtx: ctx } : {}), ...extra,
  });
  const onB = { altMachine: true, machineId: 'b', machineName: 'Technogym' };

  test('splits the best set by track, by estimated 1RM', () => {
    const ws = [
      { date: '2026-12-01', log: [e([[70, 10], [80, 3]])] },        // 93.3 vs 88 → 70×10
      { date: '2026-12-08', log: [e([[60, 10]], onB)] },
      { date: '2026-12-10', log: [e([[55, 12]], { ...onB, altGym: true, gymName: 'Hotel' })] },
    ];
    const best = M.bestByMachine(ws, 'chest press');
    expect(best.main).toMatchObject({ weight: 70, reps: 10, date: '2026-12-01' });
    expect(best.b).toMatchObject({ weight: 60, reps: 10, date: '2026-12-08' });
  });

  test('leaves out warm-ups, skipped sets, unsaved machines and alt-gym main sets', () => {
    const ws = [{ date: '2026-12-01', log: [
      e([[100, 5, 'warmup'], [90, 5]], null, { skippedArray: [false, true] }),
      e([[200, 5]], { altMachine: true }),
      e([[150, 5]], { altMachine: false, altGym: true, gymName: 'Hotel' }),
      e([[50, 5]]),
      { exercise: 'Leg Press', unit: 'kg', weightsArray: [300], repsArray: [5] },
    ] }];
    const best = M.bestByMachine(ws, 'Chest Press');
    expect(Object.keys(best)).toEqual(['main']);
    expect(best.main.weight).toBe(50);
  });

  test('compares lbs and kg sets fairly', () => {
    const ws = [{ date: '2026-12-01', log: [e([[60, 5]]), { ...e([[150, 5]]), unit: 'lbs' }] }];
    expect(M.bestByMachine(ws, 'Chest Press').main).toMatchObject({ weight: 150, unit: 'lbs' });
  });
});

describe('cable ratio', () => {
  test('cleanRatio keeps 1:1 / 2:1, anything else is "not sure"', () => {
    expect(M.cleanRatio('2:1')).toBe('2:1');
    expect(M.cleanRatio(' 1 : 1 ')).toBe('1:1');
    expect(M.cleanRatio('3:1')).toBe('');
    expect(M.cleanRatio(undefined)).toBe('');
  });

  test('ratioFactor halves only 2:1', () => {
    expect(M.ratioFactor('2:1')).toBe(0.5);
    expect(M.ratioFactor('1:1')).toBe(1);
    expect(M.ratioFactor('')).toBe(1);
  });

  test('upsert stores a cleaned ratio', () => {
    const out = M.upsert([], mk('a', { ratio: '2:1' }));
    expect(out[0].ratio).toBe('2:1');
    expect(M.upsert([], mk('b', { ratio: 'x' }))[0].ratio).toBe('');
  });

  describe('entryFactor', () => {
    const all = [
      mk('main1', { main: true, ratio: '2:1' }),
      mk('dbl', { ratio: '2:1' }),
      mk('single', { ratio: '1:1' }),
    ];
    const idx = M.factorIndex(all);
    const entry = ctx => ({ exercise: 'Chest Press', ...(ctx ? { sessionCtx: ctx } : {}) });

    test('untagged sets use the main machine ratio', () => {
      expect(M.entryFactor(idx, entry(null))).toBe(0.5);
    });
    test('a saved machine uses its own ratio', () => {
      expect(M.entryFactor(idx, entry({ altMachine: true, machineId: 'dbl' }))).toBe(0.5);
      expect(M.entryFactor(idx, entry({ altMachine: true, machineId: 'single' }))).toBe(1);
    });
    test('unsaved machine and main machine at another gym count in full', () => {
      expect(M.entryFactor(idx, entry({ altMachine: true }))).toBe(1);
      expect(M.entryFactor(idx, entry({ altGym: true, gymName: 'Hotel' }))).toBe(1);
    });
    test('a workout-level tag applies when the entry has none', () => {
      expect(M.entryFactor(idx, entry(null), { _sessionCtx: { altMachine: true, machineId: 'single' } })).toBe(1);
    });
    test('other exercises are untouched', () => {
      expect(M.entryFactor(idx, { exercise: 'Squat' })).toBe(1);
    });
  });
});

describe('volume with a double-pulley machine', () => {
  afterEach(() => { delete global.entryLoadFactor; });
  test('calculateWorkoutVolume counts half the stack on 2:1', () => {
    const { calculateWorkoutVolume } = require('../calculateWorkoutVolume');
    const idx = M.factorIndex([mk('main1', { main: true, ratio: '2:1' })]);
    global.entryLoadFactor = (e, w) => M.entryFactor(idx, e, w);
    const w = { log: [
      { exercise: 'Chest Press', repsArray: [10], weightsArray: [40] },
      { exercise: 'Squat', repsArray: [5], weightsArray: [100] },
    ] };
    expect(calculateWorkoutVolume(w)).toBe(200 + 500);
    delete global.entryLoadFactor;
    expect(calculateWorkoutVolume(w)).toBe(400 + 500);
  });
});
