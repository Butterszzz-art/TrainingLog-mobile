// Sharing full workouts with a coach (src/js/client-coaching.js): asked once
// on the Home card, changed in Settings → Your Coach.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const script = fs.readFileSync(path.join(__dirname, '..', 'src/js/client-coaching.js'), 'utf8');

const DEFAULTS = { checkIns: true, bodyweight: true, workouts: true, workoutLogs: false, nutrition: false, photos: false };
const UNDECIDED = { checkIns: false, bodyweight: false, workouts: false, workoutLogs: false, nutrition: false, photos: false };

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
  expect(t.ask().textContent).toContain('Share your full workouts with coach<y?');
  t.$('[data-yc-log-share="yes"]').click();
  await t.settle();
  expect(t.puts).toEqual([{ workoutLogs: true }]);
  expect(t.ask()).toBeNull();
  expect(t.$('[data-yc-share="workoutLogs"]').getAttribute('aria-checked')).toBe('true');
});

test('no is remembered too', async () => {
  const t = await setup();
  t.$('[data-yc-log-share="no"]').click();
  await t.settle();
  expect(t.puts).toEqual([{ workoutLogs: false }]);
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
  expect((await setup({ decided: { ...UNDECIDED, workoutLogs: true } })).ask()).toBeNull();
  expect((await setup({ status: 'pending' })).ask()).toBeNull();
  const { workoutLogs, ...older } = UNDECIDED;
  expect((await setup({ decided: older })).ask()).toBeNull();
  const off = await setup({ sharing: { ...DEFAULTS, workouts: false, workoutLogs: true } });
  expect(off.ask()).toBeNull();
  const sw = off.$('[data-yc-share="workoutLogs"]');
  expect(sw.disabled).toBe(true);
  expect(sw.getAttribute('aria-checked')).toBe('false');
});
