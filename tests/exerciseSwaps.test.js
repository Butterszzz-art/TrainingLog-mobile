const S = require('../src/js/exercise-swaps');
const { SUGGESTIONS } = require('../src/js/program-audit-core');
const { getExerciseRegions } = require('../regionalVolume');
const { getMuscleGroup } = require('../exerciseMuscleMap');

const names = (n, o) => S.rank(n, o).map(x => x.name);

test('every catalogue lift is known to the region engine and the muscle map, once', () => {
  const bad = S.CATALOGUE.filter(x => getExerciseRegions(x.name).source !== 'rule' || getMuscleGroup(x.name) === 'other').map(x => x.name);
  expect(bad).toEqual([]);
  expect(new Set(S.CATALOGUE.map(x => x.name.toLowerCase())).size).toBe(S.CATALOGUE.length);
});

test('every audit suggestion is in the catalogue', () => {
  const known = new Set(S.CATALOGUE.map(x => x.name));
  expect(Object.values(SUGGESTIONS).flat().filter(n => !known.has(n))).toEqual([]);
});

test('ranks by trained region, not just by muscle', () => {
  expect(names('Incline Barbell Bench Press')[0]).toMatch(/Incline (Dumbbell|Machine) Press/);
  expect(names('Dumbbell Lateral Raise', { limit: 3 })).toEqual(expect.arrayContaining(['Band Lateral Raise', 'Cable Lateral Raise']));
  expect(names('Dumbbell Lateral Raise')).not.toContain('Dumbbell Reverse Fly');
  expect(names('Leg Extension')).not.toContain('Romanian Deadlift');
});

test('prefers the same point of the movement between equal matches', () => {
  expect(S.positionOf('Seated Leg Curl')).toBe('stretch');
  expect(S.positionOf('Lying Leg Curl')).toBe('short');
  const r = S.rank('Romanian Deadlift', { limit: 10 });
  expect(r[0]).toMatchObject({ position: 'stretch', samePosition: true });
});

test('only offers lifts the equipment allows', () => {
  const need = new Map(S.CATALOGUE.map(x => [x.name, x.need]));
  ['Bench Press', 'Lat Pulldown', 'Leg Press', 'Seated Leg Curl', 'Triceps Pushdown'].forEach(n => {
    const home = names(n, { gear: 'home' });
    expect(home.length).toBeGreaterThan(0);
    home.forEach(x => expect(['dumbbell', 'bar', 'band', 'body']).toContain(need.get(x)));
    names(n, { gear: 'body' }).forEach(x => expect(['band', 'body']).toContain(need.get(x)));
  });
});

test('leaves out the lift itself and what is already in the session', () => {
  expect(names('bench press', { exclude: ['Dumbbell Bench Press'], limit: 20 })).not.toEqual(expect.arrayContaining(['Bench Press']));
  expect(names('bench press', { exclude: ['Dumbbell Bench Press'], limit: 20 })).not.toContain('Dumbbell Bench Press');
});

test('nothing for a lift it does not know', () => {
  expect(S.rank('Zorblax Thing')).toEqual([]);
});
