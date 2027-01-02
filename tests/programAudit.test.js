const { audit, applyFix, weeklyFactor, SUGGESTIONS } = require('../src/js/program-audit-core');
const { getExerciseRegions, MUSCLE_REGIONS } = require('../regionalVolume');
const { getMuscleGroup } = require('../exerciseMuscleMap');

const sets = n => Array.from({ length: n }, () => ({ setType: 'straight', reps: 8, weight: 60, restSec: 120 }));
const day = (name, list) => ({ name, exercises: list.map(([n, s]) => ({ exerciseId: n, name: n, notes: 'old note', sets: sets(s) })) });
const find = (r, muscle, regionId = null) => r.gaps.find(g => g.muscle === muscle && g.regionId === regionId);

const upperLower = () => ({
  programId: 'p1',
  days: [
    day('Upper', [['Bench Press', 4], ['Flat Dumbbell Press', 4], ['Barbell Row', 4], ['Lat Pulldown', 4], ['Dumbbell Curl', 4], ['Triceps Pushdown', 4], ['Dumbbell Lateral Raise', 4]]),
    day('Lower', [['Back Squat', 4], ['Romanian Deadlift', 5], ['Hip Thrust', 3], ['Leg Extension', 3]]),
  ],
});

describe('suggestions', () => {
  test.each(Object.entries(SUGGESTIONS).flatMap(([id, names]) => names.map(n => [n, id])))('%s fully trains %s and is a known exercise', (name, id) => {
    const m = getExerciseRegions(name);
    expect(m.source).toBe('rule');
    expect(m.regions[id]).toBeGreaterThanOrEqual(0.9);
    expect(getMuscleGroup(name)).not.toBe('other');
  });

  test('every region that can be flagged has one', () => {
    MUSCLE_REGIONS.filter(m => m.regions.length > 1).forEach(m => m.regions.filter(r => !r.supporting)
      .forEach(r => expect(SUGGESTIONS[r.id]).toBeTruthy()));
  });
});

describe('weeklyFactor', () => {
  test('counts how often each day comes round', () => {
    expect(weeklyFactor({}, 3)).toBe(1);
    expect(weeklyFactor({ frequency: ['Mon', 'Tue', 'Thu', 'Fri'] }, 2)).toBe(2);
    expect(weeklyFactor({ schedule: { weekdays: [1, 3, 5] } }, 3)).toBe(1);
    expect(weeklyFactor({ frequency: [], schedule: { mode: 'async', onDays: 3, offDays: 1 } }, 3)).toBeCloseTo(1.75);
  });
});

describe('audit', () => {
  test('nothing to check without sets', () => {
    expect(audit({ days: [] })).toBeNull();
    expect(audit({ days: [{ name: 'A', exercises: [] }] })).toBeNull();
    expect(audit({})).toBeNull();
  });

  test('flags calves nobody programmed and adds them to the leg day', () => {
    const g = find(audit(upperLower()), 'calves');
    expect(g.sets).toBe(0);
    expect(g.fixes[0]).toMatchObject({ type: 'add', name: 'Standing Calf Raise', day: 'Lower', clears: true });
  });

  test('hinges alone leave the hamstring short head out', () => {
    const g = find(audit(upperLower()), 'hamstrings', 'hams_short');
    expect(g.sets).toBe(0);
    expect(g.fixes[0]).toMatchObject({ type: 'add', name: 'Seated Leg Curl', day: 'Lower' });
    expect(g.fixes[0].after).toBeGreaterThan(0);
  });

  test('warm-up sets do not count', () => {
    const p = { days: [{ name: 'A', exercises: [{ name: 'Bench Press', sets: [{ setType: 'warmup', reps: 10 }, ...sets(3)] }] }] };
    expect(audit(p).weeklySets).toBe(3);
  });

  test('a fix shows the numbers the program really ends up with', () => {
    const p = upperLower();
    audit(p).gaps.forEach(g => {
      expect(g.fixes.length).toBeGreaterThan(0);
      g.fixes.forEach(f => {
        const m = audit(applyFix(p, f)).muscles.find(x => x.muscle === g.muscle);
        expect(g.regionId ? m.regions.find(r => r.id === g.regionId).sets : m.sets).toBe(f.after);
        expect(f.after).toBeGreaterThan(f.before);
      });
    });
  });

  test('applying the first fix over and over ends with no gaps', () => {
    let p = upperLower();
    for (let i = 0; i < 15; i++) {
      const r = audit(p);
      if (!r.gaps.length) break;
      p = applyFix(p, r.gaps[0].fixes[0]);
    }
    expect(audit(p).gaps).toEqual([]);
  });

  test('offers a swap only when it closes the gap and opens none', () => {
    const p = { days: [
      day('Push', [['Triceps Pushdown', 4], ['Bench Press', 4]]),
      day('Arms', [['Preacher Curl', 5], ['Spider Curl', 5], ['Concentration Curl', 5]]),
    ] };
    const swaps = audit(p).gaps.flatMap(g => g.fixes).filter(f => f.type === 'swap');
    swaps.forEach(s => expect(s).toMatchObject({ clears: true, opens: 0 }));
    const rear = { days: [
      day('Shoulders', [['Overhead Press', 4], ['Dumbbell Lateral Raise', 5], ['Cable Lateral Raise', 5]]),
      day('Rest of it', [['Bench Press', 5], ['Lat Pulldown', 5], ['Dumbbell Curl', 4], ['Overhead Triceps Extension', 4], ['Leg Press', 4], ['Seated Leg Curl', 4], ['Hip Thrust', 4], ['Standing Calf Raise', 4]]),
    ] };
    const g = find(audit(rear), 'delts', 'delt_rear');
    expect(g.fixes.find(f => f.type === 'swap')).toMatchObject({ name: 'Cable Lateral Raise', to: 'Reverse Pec Deck' });
  });
});

test('never swaps out the only squat or hinge', () => {
  const p = { days: [
    day('Lower', [['Back Squat', 4], ['Romanian Deadlift', 5], ['Hip Thrust', 4], ['Standing Calf Raise', 4]]),
    day('Upper', [['Bench Press', 5], ['Lat Pulldown', 5], ['Barbell Row', 4], ['Dumbbell Curl', 4], ['Overhead Triceps Extension', 4], ['Dumbbell Lateral Raise', 4], ['Face Pull', 4]]),
  ] };
  const gaps = audit(p).gaps;
  expect(gaps.map(g => g.regionId)).toEqual(expect.arrayContaining(['hams_short', 'rectus_femoris']));
  expect(gaps.flatMap(g => g.fixes).filter(f => f.type === 'swap' && f.dayIndex === 0)).toEqual([]);
});

describe('applyFix', () => {
  const swap = { type: 'swap', dayIndex: 0, name: 'Flat Dumbbell Press', to: 'Incline Dumbbell Press' };

  test('a swap keeps sets and reps but not loads or notes, and leaves the original alone', () => {
    const p = upperLower();
    const ex = applyFix(p, swap).days[0].exercises[1];
    expect(ex).toMatchObject({ name: 'Incline Dumbbell Press', notes: '' });
    expect(ex.sets).toHaveLength(4);
    expect(ex.sets[0]).toMatchObject({ reps: 8, weight: null });
    expect(p.days[0].exercises[1].name).toBe('Flat Dumbbell Press');
  });

  test('covers every week except deloads and breaks', () => {
    const p = upperLower();
    const week = extra => ({ days: upperLower().days, ...extra });
    p.weeks = [week({ week: 1 }), week({ week: 2 }), { week: 3, sameAs: 2 }, week({ week: 4, deload: true }), week({ week: 5, break: 'holiday' })];
    const out = applyFix(p, swap);
    const names = out.weeks.map(w => w.days && w.days[0].exercises[1].name);
    expect(names).toEqual(['Incline Dumbbell Press', 'Incline Dumbbell Press', undefined, 'Flat Dumbbell Press', 'Flat Dumbbell Press']);
    expect(out.days).toEqual(out.weeks[0].days);
  });
});

describe('equipment and set counts', () => {
  const { auditDays } = require('../src/js/program-audit-core');
  const { fits } = require('../src/js/exercise-swaps');

  test('suggests only what the equipment allows', () => {
    ['home', 'body'].forEach(gear => {
      const added = audit(upperLower(), { gear }).gaps.flatMap(g => g.fixes).map(f => (f.type === 'swap' ? f.to : f.type === 'add' ? f.name : null)).filter(Boolean);
      expect(added.length).toBeGreaterThan(0);
      added.forEach(n => expect(fits(n, gear)).toBe(true));
    });
  });

  test('reads sets given as a count, like the coach builder', () => {
    const asCounts = upperLower().days.map(d => ({ name: d.name, exercises: d.exercises.map(e => ({ name: e.name, sets: e.sets.length })) }));
    const strip = r => r.gaps.map(g => [g.muscle, g.regionId, g.sets, g.fixes.map(f => [f.type, f.name, f.sets, f.after])]);
    expect(strip(auditDays(asCounts))).toEqual(strip(audit(upperLower())));
  });
});
