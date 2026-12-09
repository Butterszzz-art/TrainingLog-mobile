// A coach's week-by-week nutrition plan on the phone: the Macros tab's coach
// entry (client-coaching.js coachMacroEntry), the macro day lookup in
// index.html (getAssignedNutritionPlan) and the "New from your coach" sheet.
const fs = require('fs');
const vm = require('vm');
const NP = require('../src/js/nutrition-plan-model');
const T = require('../src/js/plan-today');
const CA = require('../src/js/coach-announce.js');

global.window = global;
const { coachMacroEntry } = require('../src/js/client-coaching.js');

const snapshot = NP.toSnapshot({ ...NP.example(), id: 'np1' }, '2027-01-04');
const active = new Set(['c1']);
const macroPlan = { days: { training: { protein: 150, carbs: 300, fat: 70 } }, schedule: { mon: 'training' } };
const asn = (extra = {}) => [{ coachUid: 'c1', coachUsername: 'arman', macroPlan, nutritionPlan: snapshot, updatedAt: '2027-01-01T00:00:00Z', ...extra }];

describe('coachMacroEntry with a nutrition plan', () => {
  test('one phase per week with a kcal target; the day-type plan is the fallback', () => {
    const e = coachMacroEntry({ assignments: asn(), plan: null, planLoaded: true, activeUids: active, current: null, PlanToday: T, NutritionPlan: NP, now: 1 });
    expect(e.nutritionPlanId).toBe('np1');
    expect(e.phases).toHaveLength(15); // 17 weeks minus 2 log-only weeks
    expect(e.phases[0]).toMatchObject({ from: '2027-01-18', week: 3, phaseName: 'Recomp' });
    expect(e.fallback.days).toBe(macroPlan.days);
  });

  test('wins over a published master plan', () => {
    const plan = require('./fixtures/plan-v2-published.json');
    const e = coachMacroEntry({ assignments: asn(), plan, planLoaded: true, activeUids: active, current: null, PlanToday: T, NutritionPlan: NP, now: 1 });
    expect(e.nutritionPlanId).toBe('np1');
    expect(e.planId).toBeUndefined();
  });

  test('ignored from a coach who is no longer active, or without the model loaded', () => {
    expect(coachMacroEntry({ assignments: asn(), plan: null, planLoaded: true, activeUids: new Set(), current: null, PlanToday: T, NutritionPlan: NP })).toBeUndefined();
    const e = coachMacroEntry({ assignments: asn(), plan: null, planLoaded: true, activeUids: active, current: null, PlanToday: T, now: 1 });
    expect(e.phases).toBeUndefined();
    expect(e.days).toBe(macroPlan.days);
  });
});

describe('getAssignedNutritionPlan (index.html) on plan weeks', () => {
  const html = fs.readFileSync('js/app-main.js', 'utf8');
  const start = html.indexOf('function getAssignedNutritionPlan(');
  const end = html.indexOf('function getAssignedNutritionTargetsForCurrentDay(', start);
  const entry = coachMacroEntry({ assignments: asn(), plan: null, planLoaded: true, activeUids: active, current: null, PlanToday: T, NutritionPlan: NP, now: 1 });
  const ctx = { getCoachNutritionPlanStore: () => ({ ana: entry }) };
  vm.createContext(ctx);
  vm.runInContext(html.slice(start, end), ctx);

  test("a plan week gives that week's targets, number, phase and note", () => {
    const a = ctx.getAssignedNutritionPlan('ana', '2027-01-26'); // week 4
    expect(a).toMatchObject({ planWeek: 4, phaseName: 'Recomp', note: 'Heaviest week of the block.', fromPlan: true });
    expect(a.days.training.calories).toBe(2100);
  });

  test('a log-only week falls back to the day-type plan', () => {
    const a = ctx.getAssignedNutritionPlan('ana', '2027-01-05'); // week 1
    expect(a.fromPlan).toBe(false);
    expect(a.days).toBe(macroPlan.days);
  });
});

describe('New from your coach: nutrition plan', () => {
  const announced = asn({ nutritionAnnouncement: { planId: 'np1', name: snapshot.name, message: 'Log everything first.', at: '2027-01-02T10:00:00Z', key: 'nutrition:np1:a' } });

  test('latest() picks it up with the note', () => {
    expect(CA.latest({ plan: null, assignments: announced, activeUids: active })).toMatchObject({ kind: 'nutrition', key: 'nutrition:np1:a', message: 'Log everything first.', coach: 'arman' });
  });

  test('not once the coach took the plan off', () => {
    const off = announced.map(a => ({ ...a, nutritionPlan: null }));
    expect(CA.latest({ plan: null, assignments: off, activeUids: active })).toBeNull();
  });

  test('sheet and card say what it is', () => {
    const a = CA.latest({ plan: null, assignments: announced, activeUids: active });
    expect(CA.sheetHtml(a, {})).toContain('week by week');
    expect(CA.cardHtml(a)).toContain('Nutrition plan:');
  });
});

describe('Your Coach: nutrition plan card', () => {
  const { nutritionPlanHtml } = require('../src/js/client-coaching.js');
  const shared = NP.toSnapshot({ ...NP.example(), id: 'np1', shareRules: true }, '2027-01-04');

  test("this week's numbers, goal, block and note; next week; every week and the rules", () => {
    const html = nutritionPlanHtml({ nutritionPlan: shared }, { NP, today: '2027-01-26' });
    expect(html).toContain('Week 4 of 17 · Recomp');
    expect(html).toContain('2100 kcal · 168P');
    expect(html).toContain('Goal: −0.24 to −0.40 kg/wk');
    expect(html).toContain('Heaviest week of the block.');
    expect(html).toContain('Next week: Recomp');
    expect(html).toContain('All 17 weeks and your coach’s rules');
    expect((html.match(/<tr class/g) || []).length).toBe(17);
  });

  test('log weeks say so; before the start and after the end', () => {
    expect(nutritionPlanHtml({ nutritionPlan: shared }, { NP, today: '2027-01-05' })).toContain('Log your normal intake · 168 g protein');
    expect(nutritionPlanHtml({ nutritionPlan: shared }, { NP, today: '2026-12-30' })).toContain('Starts 2027-01-04');
    expect(nutritionPlanHtml({ nutritionPlan: shared }, { NP, today: '2027-06-01' })).toContain('Your plan has ended');
    expect(nutritionPlanHtml({}, { NP })).toBe('');
  });

  test('coach text is escaped', () => {
    const evil = { ...shared, name: '<img src=x onerror=alert(1)>' };
    expect(nutritionPlanHtml({ nutritionPlan: evil }, { NP, today: '2027-01-26' })).not.toContain('<img');
  });
});

describe('training / rest split on the phone', () => {
  const plan = NP.example();
  plan.phases.find(ph => ph.id === 'ph_rec').restKcalLess = 400;
  const split = NP.toSnapshot({ ...plan, id: 'np2' }, '2027-01-04');
  const assignments = [{ coachUid: 'c1', coachUsername: 'arman', nutritionPlan: split, updatedAt: '2027-01-01T00:00:00Z' }];
  const entry = coachMacroEntry({ assignments, plan: null, planLoaded: true, activeUids: active, current: null, PlanToday: T, NutritionPlan: NP, now: 1 });

  const html = fs.readFileSync('js/app-main.js', 'utf8');
  const start = html.indexOf('function getAssignedNutritionPlan(');
  const end = html.indexOf('const COACH_MACRO_DAY_LABELS', start);
  const settings = { dayType: 'training' };
  const ctx = { getCoachNutritionPlanStore: () => ({ ana: entry }), getMacroCyclingSettings: () => settings, roundMacroNumber: v => Math.max(0, Math.round(Number(v) || 0)), Date };
  vm.createContext(ctx);
  vm.runInContext(html.slice(start, end), ctx);
  vm.runInContext(html.slice(html.indexOf('function normalizePlanDayTargets('), html.indexOf('// A coach entry may carry `phases`')), ctx);

  test('a split week carries the rest day and the weekday pattern', () => {
    const a = ctx.getAssignedNutritionPlan('ana', '2027-01-20'); // week 3, a Wednesday
    expect(a.days.rest.calories).toBe(a.days.training.calories - 400);
    expect(a.schedule.wed).toBe('rest');
  });

  test('the Training day switch picks the target', () => {
    // Pin "today" to week 3 (a split week).
    vm.runInContext("const realGet = getAssignedNutritionPlan; getAssignedNutritionPlan = (u, d) => realGet(u, d || '2027-01-20');", ctx);
    settings.dayType = 'training';
    const train = vm.runInContext("getAssignedNutritionTargetsForCurrentDay('ana')", ctx);
    settings.dayType = 'rest';
    const rest = vm.runInContext("getAssignedNutritionTargetsForCurrentDay('ana')", ctx);
    expect(train.calories - rest.calories).toBe(400);
    expect(train.protein).toBe(rest.protein);
    expect(train.carbs - rest.carbs).toBe(100);
  });

  test('Your Coach shows both days and the training days', () => {
    const { nutritionPlanHtml } = require('../src/js/client-coaching.js');
    const out = nutritionPlanHtml({ nutritionPlan: split }, { NP, today: '2027-01-20' });
    expect(out).toContain('Training days 2271 kcal');
    expect(out).toContain('rest days 1871 kcal');
    expect(out).toContain('Training days: Mon, Tue, Thu, Fri.');
    expect(out).toContain('kcal (train / rest)');
  });
});
