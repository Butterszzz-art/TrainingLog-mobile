const M = require('../src/js/nutrition-plan-model');

// The worked example mirrors a coach's spreadsheet: 80 kg, maintenance 2408,
// recomp −300 kcal at 2.1 g/kg protein, maintenance and surplus (+250) at
// 1.8 g/kg. The numbers below are the spreadsheet's own results.
function sheetPlan() {
  const p = M.example();
  p.settings.maintenanceKcal = 2408;
  return p;
}

describe('NutritionPlanModel.computeWeeks', () => {
  const rows = M.computeWeeks(sheetPlan());

  test('one row per week, numbered from 1', () => {
    expect(rows).toHaveLength(17);
    expect(rows.map(r => r.week).slice(0, 3)).toEqual([1, 2, 3]);
  });

  test('baseline weeks are log-only with a protein target', () => {
    expect(rows[0]).toMatchObject({ phase: 'Baseline log', logOnly: true, kcal: null, carbs: null, fat: null, protein: 168, goal: 'Measure the trend' });
  });

  test('recomp = maintenance − 300, 2.1 g/kg, −0.3 to −0.5 %/wk', () => {
    expect(rows[2]).toMatchObject({ phase: 'Recomp', kcal: 2108, protein: 168, goal: '−0.24 to −0.40 kg/wk' });
  });

  test('travel and maintenance weeks sit at maintenance; protein follows the phase', () => {
    expect(rows[7]).toMatchObject({ kcal: 2408, protein: 168, goal: 'Stable (within 0.2 kg/wk)' });
    expect(rows[8]).toMatchObject({ kcal: 2408, protein: 144 });
  });

  test('surplus = maintenance + 250, +0.25 %/wk', () => {
    expect(rows[12]).toMatchObject({ kcal: 2658, protein: 144, goal: '+0.20 kg/wk' });
  });

  test('carbs fill the kcal left after protein and fat', () => {
    const r = rows[2]; // 2108 kcal, 168 P, 64 F (0.8 g/kg)
    expect(r.fat).toBe(64);
    expect(r.carbs).toBe(Math.round((2108 - 168 * 4 - 64 * 9) / 4));
  });

  test('week overrides win, and a body-weight change carries forward', () => {
    const p = sheetPlan();
    p.weeks[3].kcal = 2000;
    p.weeks[3].protein = 180;
    p.weeks[12].bodyweightKg = 78;
    const r = M.computeWeeks(p);
    expect(r[3]).toMatchObject({ kcal: 2000, protein: 180, overridden: { kcal: true, protein: true, fat: false, bodyweightKg: false } });
    expect(r[12]).toMatchObject({ bodyweightKg: 78, protein: Math.round(78 * 1.8), goal: '+0.20 kg/wk' });
    expect(r[16].bodyweightKg).toBe(78);
    expect(r[11].bodyweightKg).toBe(80);
  });

  test('fat is trimmed when protein and fat would pass the kcal', () => {
    const p = M.normalize({ settings: { bodyweightKg: 100, maintenanceKcal: 1200, fatPerKg: 1 }, phases: [{ id: 'a', name: 'A', kcalMode: 'offset', kcalValue: 0, proteinPerKg: 2 }], weeks: [{ phaseId: 'a' }] });
    const [r] = M.computeWeeks(p);
    expect(r.protein * 4 + r.fat * 9).toBeLessThanOrEqual(1200);
    expect(r.carbs).toBeGreaterThanOrEqual(0);
  });

  test('fixed kcal and free-text goals', () => {
    const p = M.normalize({ phases: [{ id: 'f', name: 'Peak', kcalMode: 'fixed', kcalValue: 3000, proteinPerKg: 2, goalMode: 'text', goalText: 'Hold stage weight' }], weeks: [{ phaseId: 'f' }] });
    expect(M.computeWeeks(p)[0]).toMatchObject({ kcal: 3000, goal: 'Hold stage weight' });
  });
});

describe('NutritionPlanModel.normalize', () => {
  test('a blank plan has default phases and 8 weeks', () => {
    const p = M.blank('X');
    expect(p.name).toBe('X');
    expect(p.phases.length).toBeGreaterThan(1);
    expect(p.weeks).toHaveLength(8);
  });

  test('unknown phase ids fall back to the first phase; duplicate phase ids are renamed', () => {
    const p = M.normalize({ phases: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], weeks: [{ phaseId: 'nope' }] });
    expect(p.phases[0].id).not.toBe(p.phases[1].id);
    expect(p.weeks[0].phaseId).toBe('a');
  });

  test('caps weeks and drops empty rules', () => {
    const p = M.normalize({ weeks: Array.from({ length: 200 }, () => ({})), rules: [{}, { when: 'x' }] });
    expect(p.weeks).toHaveLength(M.MAX_WEEKS);
    expect(p.rules).toEqual([{ when: 'x', situation: '', action: '' }]);
  });
});

describe('NutritionPlanModel snapshots', () => {
  const snap = M.toSnapshot({ ...sheetPlan(), id: 'np1' }, '2027-01-04');

  test('dated weeks, Monday to Sunday', () => {
    expect(snap.weeks[0]).toMatchObject({ week: 1, from: '2027-01-04', to: '2027-01-10' });
    expect(snap.weeks[16]).toMatchObject({ week: 17, from: '2027-04-26', to: '2027-05-02' });
  });

  test('rules only when shared', () => {
    expect(snap.rules).toEqual([]);
    expect(M.toSnapshot({ ...sheetPlan(), shareRules: true }, '2027-01-04').rules.length).toBeGreaterThan(0);
  });

  test('weekFor finds the week holding a date', () => {
    expect(M.weekFor(snap, '2027-01-12').week).toBe(2);
    expect(M.weekFor(snap, '2026-12-31')).toBeNull();
  });

  test('macro phases skip log-only weeks and carry the note', () => {
    const phases = M.toMacroPhases(snap);
    expect(phases).toHaveLength(15);
    expect(phases[0]).toMatchObject({ from: '2027-01-18', to: '2027-01-24', week: 3, days: { training: { calories: 2108, protein: 168 } } });
    expect(phases[1].note).toBe('Heaviest week of the block.');
  });
});

describe('NutritionPlanModel helpers', () => {
  test('nextMonday', () => {
    expect(M.nextMonday('2026-12-07')).toBe('2026-12-07'); // a Monday
    expect(M.nextMonday('2026-12-08')).toBe('2026-12-14');
  });

  test('phaseRuns groups consecutive weeks', () => {
    const runs = M.phaseRuns(sheetPlan());
    expect(runs.map(r => [r.phase, r.weeks])).toEqual([['Baseline log', 2], ['Recomp', 5], ['Recomp: travel', 1], ['Maintenance', 4], ['Surplus', 5]]);
  });

  test('problems flags very low kcal', () => {
    const p = sheetPlan();
    p.settings.maintenanceKcal = 900;
    expect(M.problems(p).length).toBeGreaterThan(0);
    expect(M.problems(sheetPlan())).toEqual([]);
  });
});

describe('training / rest day split', () => {
  // 80 kg, maintenance 2408, recomp −300 → 2108 average; rest days 400 less,
  // 4 training days (Mon, Tue, Thu, Fri).
  function splitPlan() {
    const p = sheetPlan();
    p.phases.find(ph => ph.id === 'ph_rec').restKcalLess = 400;
    return p;
  }

  test('training days go up and rest days down, the weekly average holds', () => {
    const r = M.computeWeeks(splitPlan())[2];
    expect(r.kcal).toBe(2108);
    expect(r.training.kcal).toBe(Math.round(2108 + 400 * 3 / 7)); // 2279
    expect(r.rest.kcal).toBe(r.training.kcal - 400);
    const avg = (r.training.kcal * 4 + r.rest.kcal * 3) / 7;
    expect(Math.abs(avg - 2108)).toBeLessThan(1);
  });

  test('protein and fat stay the same; only carbs move', () => {
    const r = M.computeWeeks(splitPlan())[2];
    expect(r.rest.protein).toBe(r.training.protein);
    expect(r.rest.fat).toBe(r.training.fat);
    expect(r.training.carbs - r.rest.carbs).toBe(100);
  });

  test('phases without a split and log weeks have no rest day', () => {
    const rows = M.computeWeeks(splitPlan());
    expect(rows[0].rest).toBeNull();
    expect(rows[8].rest).toBeNull();
    expect(rows[8].training.kcal).toBe(2408);
  });

  test('a week can set its own split, including none', () => {
    const p = splitPlan();
    p.weeks[3].restKcalLess = 0;
    p.weeks[9].restKcalLess = 200;
    const rows = M.computeWeeks(p);
    expect(rows[3].rest).toBeNull();
    expect(rows[9].rest.kcal).toBe(rows[9].training.kcal - 200);
    expect(rows[9].overridden.restKcalLess).toBe(true);
  });

  test('the number of training weekdays changes the shift', () => {
    const p = splitPlan();
    p.settings.trainingWeekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const r = M.computeWeeks(p)[2];
    expect(r.training.kcal).toBe(Math.round(2108 + 400 / 7));
  });

  test('snapshot: training numbers stay in kcal/carbs/fat, rest and average next to them, weekday pattern', () => {
    const snap = M.toSnapshot(splitPlan(), '2027-01-04');
    const w = snap.weeks[2];
    expect(w).toMatchObject({ kcal: 2279, avgKcal: 2108, rest: { kcal: 1879, protein: 168 } });
    expect(snap.schedule).toEqual({ mon: 'training', tue: 'training', wed: 'rest', thu: 'training', fri: 'training', sat: 'rest', sun: 'rest' });
    expect(M.toSnapshot(sheetPlan(), '2027-01-04').schedule).toBeNull();
  });

  test('macro phases carry the rest day and the pattern only in split weeks', () => {
    const phases = M.toMacroPhases(M.toSnapshot(splitPlan(), '2027-01-04'));
    expect(phases[0].days.rest).toMatchObject({ calories: 1879 });
    expect(phases[0].schedule.wed).toBe('rest');
    const maint = phases.find(ph => ph.week === 9);
    expect(maint.days.rest).toBeUndefined();
    expect(maint.schedule).toBeNull();
  });

  test('when the client picks the days there is no pattern', () => {
    const p = splitPlan();
    p.settings.clientPicksDays = true;
    expect(M.toSnapshot(p, '2027-01-04').schedule).toBeNull();
  });

  test('problems check the rest day', () => {
    const p = splitPlan();
    p.phases.find(ph => ph.id === 'ph_rec').restKcalLess = 2000;
    expect(M.problems(p).some(x => /rest days/.test(x))).toBe(true);
  });
});
