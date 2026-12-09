const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

// Settings › Reminders › Emails (src/js/email-prefs.js): loads the
// switches from GET /api/email-preferences and saves each change with PUT.

const settingsHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'html', 'settings.html'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', 'email-prefs.js'), 'utf8');

function setup(fetchImpl, { token = 'tok' } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${settingsHtml}</body>`, { runScripts: 'outside-only', url: 'https://app.test/' });
  const w = dom.window;
  w.SERVER_URL = 'https://api.test';
  if (token) w.localStorage.setItem('token', token);
  w.fetch = fetchImpl;
  w.eval(script);
  return w;
}

const ok = prefs => ({ ok: true, status: 200, json: async () => ({ success: true, data: { prefs } }) });
const flush = () => new Promise(r => setTimeout(r, 0));

test('settings page has the four email switches, kept out of autosave', () => {
  const w = setup(async () => ok({}));
  const inputs = [...w.document.querySelectorAll('#stEmailPrefs input[data-email-pref]')];
  expect(inputs.map(i => i.getAttribute('data-email-pref'))).toEqual(['weeklyRecap', 'monthlySummary', 'reminders', 'coachAlerts']);
  inputs.forEach(i => {
    expect(i.hasAttribute('data-no-autosave')).toBe(true);
    expect(i.disabled).toBe(true); // until the server answers
  });
});

test('renderEmailPrefs loads prefs and a toggle PUTs only that field', async () => {
  const calls = [];
  const w = setup(async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), auth: init.headers.Authorization });
    return init.method === 'PUT'
      ? ok({ weeklyRecap: true, monthlySummary: false, reminders: false, coachAlerts: true })
      : ok({ weeklyRecap: false, monthlySummary: false, reminders: false, coachAlerts: true });
  });
  await w.renderEmailPrefs();
  const weekly = w.document.getElementById('stEmailWeekly');
  expect(calls[0]).toMatchObject({ url: 'https://api.test/api/email-preferences', method: 'GET', auth: 'Bearer tok' });
  expect(weekly.checked).toBe(false);
  expect(weekly.disabled).toBe(false);
  expect(w.document.getElementById('stEmailCoach').checked).toBe(true);

  weekly.checked = true;
  weekly.dispatchEvent(new w.Event('change', { bubbles: true }));
  await flush(); await flush();
  expect(calls[1]).toMatchObject({ method: 'PUT', body: { weeklyRecap: true } });
  expect(weekly.checked).toBe(true);
});

test('a failed save puts the switch back and says so', async () => {
  const w = setup(async (url, init) => (init.method === 'PUT'
    ? { ok: false, status: 500, json: async () => ({ success: false, error: { message: 'boom' } }) }
    : ok({ weeklyRecap: false, monthlySummary: true, reminders: false, coachAlerts: true })));
  await w.renderEmailPrefs();
  const monthly = w.document.getElementById('stEmailMonthly');
  monthly.checked = false;
  monthly.dispatchEvent(new w.Event('change', { bubbles: true }));
  await flush(); await flush();
  expect(monthly.checked).toBe(true);
  const note = w.document.getElementById('stEmailPrefsNote');
  expect(note.hidden).toBe(false);
  expect(note.textContent).toMatch(/Couldn’t save/);
});

test('signed out: no request, a hint instead', async () => {
  const fetchImpl = jest.fn();
  const w = setup(fetchImpl, { token: null });
  await w.renderEmailPrefs();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(w.document.getElementById('stEmailPrefsNote').textContent).toMatch(/Sign in/);
});

test('signup sends the optional marketing consent (unticked by default)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const appMain = fs.readFileSync(path.join(__dirname, '..', 'js', 'app-main.js'), 'utf8');
  for (const id of ['signupMarketingConsent', 'appleMarketingConsent']) {
    const tag = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
    expect(tag).not.toBeNull();
    expect(tag[0]).not.toMatch(/checked/);
    expect(appMain).toContain(`marketingEmails: !!document.getElementById('${id}')?.checked`);
  }
});
