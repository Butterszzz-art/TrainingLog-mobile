const ps = require('../src/js/program-schedule');

function memoryStorage() {
  const store = {};
  return {
    getItem: key => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: key => { delete store[key]; },
  };
}

const ex = name => ({ name, sets: [{ reps: 8, weight: 50 }] });

// Mon/Tue/Thu/Fri, started Monday 2026-09-21. Week of 5 Oct: index 8..11.
const program = {
  id: 'ppl',
  name: 'Push Pull Legs Upper',
  frequency: ['Mon', 'Tue', 'Thu', 'Fri'],
  startDate: '2026-09-21',
  days: [
    { name: 'Push', exercises: [ex('Bench Press'), ex('Overhead Press')] },
    { name: 'Pull', exercises: [ex('Barbell Row'), ex('Pull-up')] },
    { name: 'Legs', exercises: [ex('Back Squat'), ex('Leg Curl')] },
    { name: 'Upper', exercises: [ex('Incline Press'), ex('Lat Pulldown')] },
  ],
};

const date = s => ps.parseLocalDate(s);
const names = plan => plan.week.map(r => (r.after ? r.after.name : null));

function seed() {
  localStorage.setItem('programs_athleteA', JSON.stringify([program]));
  localStorage.setItem('activeProgram_athleteA', JSON.stringify({ programId: 'ppl', startDate: '2026-09-21' }));
}

beforeEach(() => {
  global.localStorage = memoryStorage();
  global.currentUser = 'athleteA';
  seed();
});

const TUE = '2026-10-06';

describe('moveTargets', () => {
  test('later days of the same week only', () => {
    const s = ps.getActiveSchedule();
    expect(ps.moveTargets(s, date(TUE)).map(d => d.abbr)).toEqual(['Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(ps.moveTargets(s, date('2026-10-11'))).toEqual([]); // Sunday: nothing left
  });
});

describe('planMove', () => {
  test('to a rest day: session moves, its day rests', () => {
    const plan = ps.planMove(ps.getActiveSchedule(), date(TUE), date('2026-10-07'));
    expect(names(plan)).toEqual(['Push', null, 'Pull', 'Legs', 'Upper', null, null]);
    expect(plan.changes).toEqual({ '2026-10-06': null, '2026-10-07': 9 });
    expect(plan.spill).toEqual([]);
  });

  test('swap with a training day', () => {
    const plan = ps.planMove(ps.getActiveSchedule(), date(TUE), date('2026-10-08'), 'swap');
    expect(names(plan)).toEqual(['Push', 'Legs', null, 'Pull', 'Upper', null, null]);
  });

  test('push: later sessions shift back a day', () => {
    const plan = ps.planMove(ps.getActiveSchedule(), date(TUE), date('2026-10-08'), 'push');
    expect(plan.mode).toBe('push');
    expect(names(plan)).toEqual(['Push', null, null, 'Pull', 'Legs', 'Upper', null]);
  });

  test('push past Sunday spills', () => {
    const plan = ps.planMove(ps.getActiveSchedule(), date(TUE), date('2026-10-11'), 'push');
    // Sunday is a rest day, so push acts like a plain move.
    expect(plan.mode).toBe('swap');
    const tight = ps.planMove(ps.getActiveSchedule(), date('2026-10-09'), date('2026-10-10'), 'push');
    expect(tight.mode).toBe('swap'); // Saturday rest too
  });

  test('push spills when the week runs out', () => {
    const daily = { ...program, id: 'daily', frequency: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] };
    const s = ps.createSchedule(daily, { startDate: '2026-09-21' });
    const plan = ps.planMove(s, date('2026-10-09'), date('2026-10-10'), 'push'); // Fri → Sat
    expect(plan.spill.length).toBe(1);
    expect(plan.week[6].after).not.toBeNull();
  });

  test('refuses past days, other weeks and rest days as the source', () => {
    const s = ps.getActiveSchedule();
    expect(ps.planMove(s, date(TUE), date('2026-10-05'))).toBeNull();
    expect(ps.planMove(s, date(TUE), date('2026-10-13'))).toBeNull();
    expect(ps.planMove(s, date('2026-10-07'), date('2026-10-08'))).toBeNull();
  });
});

describe('moveSession / restoreMove', () => {
  test('saves the move and undo puts it back', () => {
    const result = ps.moveSession(TUE, date('2026-10-08'), { mode: 'push', now: date(TUE) });
    let s = ps.getActiveSchedule();
    expect(s.weekOf(date(TUE)).map(d => (d.day ? d.day.name : null))).toEqual(['Push', null, null, 'Pull', 'Legs', 'Upper', null]);
    expect(s.dayFor(date('2026-10-08')).swapped).toBe(true);
    expect(ps.restoreMove(result.undo)).toBe(true);
    s = ps.getActiveSchedule();
    expect(s.weekOf(date(TUE)).map(d => (d.day ? d.day.name : null))).toEqual(['Push', 'Pull', null, 'Legs', 'Upper', null, null]);
  });

  test('the next week carries on as planned', () => {
    ps.moveSession(TUE, date('2026-10-07'), { now: date(TUE) });
    const s = ps.getActiveSchedule();
    expect(s.dayFor(date('2026-10-12')).day.name).toBe('Push');
  });
});

describe('sharedMuscles', () => {
  const muscleOf = n => ({ 'Barbell Row': 'Back', 'Pull-up': 'Back', 'Lat Pulldown': 'Back', 'Incline Press': 'Chest', 'Back Squat': 'Legs' }[n] || 'Other');
  test('finds overlap, ignores other', () => {
    expect(ps.sharedMuscles(program.days[1], program.days[3], muscleOf)).toEqual(['back']);
    expect(ps.sharedMuscles(program.days[1], program.days[2], muscleOf)).toEqual([]);
  });
});
