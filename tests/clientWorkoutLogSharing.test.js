// Sharing full workouts with a coach (src/js/client-coaching.js): asked once
// on the Home card, changed in Settings → Your Coach.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const script = fs.readFileSync(path.join(__dirname, '..', 'src/js/client-coaching.js'), 'utf8');

const DEFAULTS = { checkIns: true, bodyweight: true, workouts: true, workoutLogs: false, activity: false, nutrition: false, photos: false };
const UNDECIDED = { checkIns: false, bodyweight: false, workouts: false, workoutLogs: false, activity: false, nutrition: false, photos: false };

async function setup({ sharing = DEFAULTS, decided = UNDECIDED, status = 'active', failPut } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="yourCoachHomeCard"></div><div id="yourCoachSection"></div></body>', { runScripts: 'outside-only', url: 'https://app.test/' });
  const w = dom.window;
  w.localStorage.setItem('fitnessAppUser', 'ana');
  w.localStorage.setItem('token', 't');
  w.showToast = () => {};
  w.SERVER_URL = 'https://api.test';
  const puts = [];
  const now = { sharing: { ...sharing }, decided: decided && { ...decided } };
  w.fetch = async (url, init = {}) => {
    const p = String(url).replace('https://api.test', '').split('?')[0];
    let body = {};
    if (p === '/api/client/coach-invites') body = { invites: [{ coachUid: 'c1', coachUsername: 'coach<y', status }] };
    if (p === '/api/client/coach-assignment') body = { assignments: [] };
    if (p === '/api/client/coach-sharing') {
      if (init.method === 'PUT') {
        const change = JSON.parse(init.body);
        puts.push(change);
        if (failPut) return { ok: false, status: 500, json: async () => ({ success: false, error: { message: 'no' } }) };
        Object.assign(now.sharing, change);
        Object.keys(change).forEach(k => { now.decided[k] = true; });
      }
      body = { sharing: { ...now.sharing }, decided: now.decided && { ...now.decided } };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, ...body }) };
  };
  w.eval(script);
  const settle = () => new Promise(r => setTimeout(r, 5));
  await w.renderYourCoachSection();
  await settle();
  const $ = sel => w.document.querySelector(sel);
  return { w, $, puts, settle, ask: () => $('#yourCoachHomeCard .yc-log-ask') };
}

test('asks once while undecided; yes turns it on and the question goes away', async () => {
  const t = await setup();
  expect(t.ask().textContent).toContain('Share your full workouts, cardio and steps with coach<y?');
  t.$('[data-yc-log-share="yes"]').click();
  await t.settle();
  expect(t.puts).toEqual([{ workoutLogs: true, activity: true }]);
  expect(t.ask()).toBeNull();
  expect(t.$('[data-yc-share="workoutLogs"]').getAttribute('aria-checked')).toBe('true');
});

test('no is remembered too', async () => {
  const t = await setup();
  t.$('[data-yc-log-share="no"]').click();
  await t.settle();
  expect(t.puts).toEqual([{ workoutLogs: false, activity: false }]);
  expect(t.ask()).toBeNull();
  expect(t.$('[data-yc-share="workoutLogs"]').getAttribute('aria-checked')).toBe('false');
});

test('a failed answer keeps the question', async () => {
  const t = await setup({ failPut: true });
  t.$('[data-yc-log-share="yes"]').click();
  await t.settle();
  expect(t.ask()).not.toBeNull();
  expect(t.$('[data-yc-log-share="yes"]').disabled).toBe(false);
});

test('not asked when answered, without a coach, with Workouts off, or on a server without the switch', async () => {
  expect((await setup({ decided: { ...UNDECIDED, workoutLogs: true, activity: true } })).ask()).toBeNull();
  expect((await setup({ status: 'pending' })).ask()).toBeNull();
  const { workoutLogs, activity, ...older } = UNDECIDED;
  expect((await setup({ decided: older })).ask()).toBeNull();
  const off = await setup({ sharing: { ...DEFAULTS, workouts: false, workoutLogs: true } });
  expect(off.ask()).toBeNull();
  const sw = off.$('[data-yc-share="workoutLogs"]');
  expect(sw.disabled).toBe(true);
  expect(sw.getAttribute('aria-checked')).toBe('false');
});

test('only what is still open is asked', async () => {
  const t = await setup({ decided: { ...UNDECIDED, workoutLogs: true } });
  expect(t.ask().textContent).toContain('Share your cardio and steps with coach<y?');
  t.$('[data-yc-log-share="yes"]').click();
  await t.settle();
  expect(t.puts).toEqual([{ activity: true }]);
  const { activity, ...noActivity } = UNDECIDED;
  expect((await setup({ decided: noActivity })).ask().textContent).toContain('Share your full workouts with coach<y?');
});

test('steps leave the phone only after a yes', async () => {
  const run = async activity => {
    const t = await setup({ sharing: { ...DEFAULTS, activity } });
    const sent = [];
    const inner = t.w.fetch;
    t.w.fetch = async (url, init) => {
      if (String(url).endsWith('/coach-share')) { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ success: true, coaches: 1 }) }; }
      return inner(url, init);
    };
    t.w.localStorage.setItem('coachLinked_ana', 'true');
    const d = new Date();
    const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
    t.w.localStorage.setItem('dailySteps', JSON.stringify({ [today]: 4200 }));
    t.$('[data-yc-share="bodyweight"]').click();
    await t.settle();
    t.$('[data-yc-share="bodyweight"]').click();
    await t.settle();
    return { sent, today };
  };
  const off = await run(false);
  expect(off.sent).toHaveLength(1);
  expect(off.sent[0].activity).toBeUndefined();
  const on = await run(true);
  expect(on.sent[0].activity).toEqual({ steps: { [on.today]: 4200 }, stepsGoal: null });
});

test('steps in the share: tracker history fills in days the ring missed the end of', () => {
  const { buildShareSnapshot } = require('../src/js/client-coaching.js');
  const data = {
    dailySteps: { '2026-12-20': 3000, '2026-12-21': 8000, '2026-01-01': 9000, '2026-12-22': 0 },
    activitySync_ana: { '2026-12-20': { steps: 11000 }, '2026-12-19': { steps: 0 }, '2026-12-18': {} },
    settings_ana: { profile: { goals: { stepsTarget: 9000 } } },
  };
  const store = { getItem: k => (data[k] ? JSON.stringify(data[k]) : null), length: 0, key: () => null };
  expect(buildShareSnapshot(store, 'ana', new Date(2026, 11, 22, 12)).activity)
    .toEqual({ steps: { '2026-12-20': 11000, '2026-12-21': 8000 }, stepsGoal: 9000 });
});

test('Workout notes is a separate switch, off until turned on, and needs Full workouts', async () => {
  const withNotes = { ...UNDECIDED, workoutNotes: false };
  let t = await setup({ decided: withNotes, sharing: { ...DEFAULTS, workoutNotes: false } });
  const sw = () => t.$('[data-yc-share="workoutNotes"]');
  expect(sw().disabled).toBe(true);
  expect(t.w.coachWorkoutSharing()).toEqual({ known: true, logs: false, notes: false, coachName: 'coach<y' });
  t.$('[data-yc-share="workoutLogs"]').click(); await t.settle();
  expect(sw().disabled).toBe(false);
  expect(sw().getAttribute('aria-checked')).toBe('false');
  expect(t.puts).toEqual([{ workoutLogs: true }]); // never turned on along with it
  await t.w.setCoachWorkoutNotes(true);
  expect(t.puts[1]).toEqual({ workoutNotes: true });
  expect(sw().getAttribute('aria-checked')).toBe('true');
  expect(t.w.coachWorkoutSharing().notes).toBe(true);
  // A server without it: no switch.
  t = await setup();
  expect(sw()).toBeNull();
  expect(t.w.coachWorkoutSharing().known).toBe(false);
});
