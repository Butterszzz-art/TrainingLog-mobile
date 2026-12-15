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
