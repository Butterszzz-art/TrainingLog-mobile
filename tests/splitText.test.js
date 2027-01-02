const { parse } = require('../src/js/split-text');
const rows = t => parse(t).days.flatMap(d => d.exercises.map(e => [e.name, e.sets]));

test.each([
  ['Bench Press 4x8', 'Bench Press', 4],
  ['4 x 8-10 Bench Press', 'Bench Press', 4],
  ['- Bench Press: 4 sets of 8', 'Bench Press', 4],
  ['1. Bench Press – 4 × 6–8 @2 80kg', 'Bench Press', 4],
  ['3 sets of dips', 'dips', 3],
  ['3 sets of 10 reps Leg Press', 'Leg Press', 3],
  ['Pull Up 3xAMRAP', 'Pull Up', 3],
  ['Squat 100kg 5x5', 'Squat', 5],
  ['**Lateral Raise** (cable) 3-4 sets', 'Lateral Raise', 3],
  ['Bench Press\t4x8\t2 min', 'Bench Press', 4],
])('%s', (line, name, sets) => expect(rows(line)).toEqual([[name, sets]]));

test('days, blank lines, rest days and warm-ups', () => {
  const r = parse('Day 1: Push\nWarm-up 2x10\nBench 4x8\n\nLeg day:\nLeg Press 3x10\nRest\nUpper B (heavy)\nRow 3x8\nDay 4\nCurl 2x12');
  expect(r.days.map(d => [d.name, d.exercises.length])).toEqual([['Day 1: Push', 1], ['Leg day', 1], ['Upper B (heavy)', 1], ['Day 4', 1]]);
});

test('a whole day on one line', () => {
  expect(parse('Push: Bench 3x8, Dips 3x10 + Fly 2x15').days).toEqual([{ name: 'Push', exercises: [{ name: 'Bench', sets: 3 }, { name: 'Dips', sets: 3 }, { name: 'Fly', sets: 2 }] }]);
});

test('no set count: 3 sets, and says so', () => {
  const r = parse('Pull\nChin Up\nLeg Press');
  expect(r.days[0].exercises).toEqual([{ name: 'Chin Up', sets: 3 }, { name: 'Leg Press', sets: 3 }]);
  expect(r.assumed).toEqual(['Chin Up', 'Leg Press']);
});

test('nothing usable', () => {
  ['', null, '   \n', '12 34', 'Push\nPull'].forEach(t => expect(parse(t).days).toEqual([]));
});
