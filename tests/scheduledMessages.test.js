/**
 * Scheduled coach messages (FEAT-6): the time maths in
 * coach/scheduled-messages.js, its thread decoration and Send later sheet,
 * and the app's time zone sync (src/js/profiles.js).
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const Core = require('../coach/scheduled-messages.js');

const SRC = fs.readFileSync(path.join(__dirname, '../coach/scheduled-messages.js'), 'utf8');

describe('ScheduledMessagesCore', () => {
  test('local input round-trips through a time zone, across DST', () => {
    expect(Core.fromLocalInput('2026-03-26T07:00', 'Europe/Amsterdam')).toBe('2026-03-26T06:00:00.000Z');
    expect(Core.fromLocalInput('2026-04-02T07:00', 'Europe/Amsterdam')).toBe('2026-04-02T05:00:00.000Z');
    expect(Core.toLocalInput('2026-04-02T05:00:00.000Z', 'Europe/Amsterdam')).toBe('2026-04-02T07:00');
    expect(Core.toLocalInput('2026-04-02T05:00:00.000Z', 'America/New_York')).toBe('2026-04-02T01:00');
    expect(Core.fromLocalInput('nope', 'UTC')).toBe('');
  });

  test('formatWhen, cityOf and the bubble label', () => {
    expect(Core.formatWhen('2026-03-05T06:00:00Z', 'Europe/Amsterdam')).toBe('Thu 07:00');
    expect(Core.cityOf('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    const now = new Date('2026-03-02T10:00:00Z');
    const m = { sendAt: '2026-03-05T06:00:00Z', repeatWeekly: false };
    expect(Core.bubbleLabel(m, { clientTz: 'Europe/Amsterdam', coachTz: 'Europe/London', now })).toBe('Scheduled · Thu 07:00 their time');
    expect(Core.bubbleLabel(m, { clientTz: 'Europe/Amsterdam', coachTz: 'Europe/Amsterdam', now })).toBe('Scheduled · Thu 07:00');
    expect(Core.bubbleLabel({ ...m, repeatWeekly: true }, { clientTz: null, coachTz: 'Europe/London', now })).toBe('Scheduled · Thu 06:00 my time · every week');
    // More than a week out shows the date.
    expect(Core.bubbleLabel({ sendAt: '2026-03-19T06:00:00Z' }, { clientTz: 'Europe/Amsterdam', coachTz: 'Europe/Amsterdam', now })).toBe('Scheduled · Thu 19 Mar 07:00');
  });

  test('beforeCheckIn is 1 hour before the next due check-in', () => {
    const now = new Date('2026-03-02T10:00:00Z');
    expect(Core.beforeCheckIn({ lastCheckIn: '2026-02-27T09:00:00Z', everyDays: 7, now })).toBe('2026-03-06T08:00:00.000Z');
    // Already overdue → the next one after that.
    expect(Core.beforeCheckIn({ lastCheckIn: '2026-02-20T09:00:00Z', everyDays: 7, now })).toBe('2026-03-06T08:00:00.000Z');
    expect(Core.beforeCheckIn({ lastCheckIn: null, everyDays: 7, now })).toBeNull();
  });

  test('beforeSession is 07:00 their time on the next training day', () => {
    // Monday 2 March 2026, 10:00 UTC = 11:00 Amsterdam. Training Mon/Thu.
    const now = new Date('2026-03-02T10:00:00Z');
    expect(Core.beforeSession({ weekdays: [1, 4], tz: 'Europe/Amsterdam', now })).toBe('2026-03-05T06:00:00.000Z');
    // Before 07:00 on a training day → that same morning.
    expect(Core.beforeSession({ weekdays: [1], tz: 'Europe/Amsterdam', now: new Date('2026-03-02T05:00:00Z') })).toBe('2026-03-02T06:00:00.000Z');
    // Today already past 07:00 and the only day → next week.
    expect(Core.beforeSession({ weekdays: [1], tz: 'Europe/Amsterdam', now })).toBe('2026-03-09T06:00:00.000Z');
    // Across the spring DST change it stays 07:00 local.
    expect(Core.beforeSession({ weekdays: [1], tz: 'Europe/Amsterdam', now: new Date('2026-03-27T10:00:00Z') })).toBe('2026-03-30T05:00:00.000Z');
    expect(Core.beforeSession({ weekdays: [], tz: 'UTC', now })).toBeNull();
  });

  test('validate mirrors the server rules', () => {
    const now = new Date('2026-03-02T10:00:00Z');
    expect(Core.validate({ text: 'Hi', sendAt: '2026-03-03T10:00:00Z', now })).toBe('');
    expect(Core.validate({ text: ' ', sendAt: '2026-03-03T10:00:00Z', now })).toMatch(/Write a message/);
    expect(Core.validate({ text: 'x'.repeat(2001), sendAt: '2026-03-03T10:00:00Z', now })).toMatch(/2000/);
    expect(Core.validate({ text: 'Hi', sendAt: '2026-03-01T10:00:00Z', now })).toMatch(/future/);
    expect(Core.validate({ text: 'Hi', sendAt: '2026-05-02T10:00:01Z', now })).toMatch(/60 days/);
    expect(Core.validate({ text: 'Hi', sendAt: '', now })).toMatch(/Pick a date/);
  });
});

// A coach console page with the bits coach.js provides.
function page(routes, { clients } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="msgThread"></div></body>', { url: 'https://coach.test/', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  w.eval(`
    var SERVER_URL = 'https://api.test';
    var _clients = ${JSON.stringify(clients || [{ id: 'u1', clientName: 'Sam Lee', lastCheckIn: '2026-02-27T09:00:00Z', currentProgramId: 'p1' }])};
    var _programs = [];
    var _msgClientId = 'u1';
    function authHeaders() { return { 'Content-Type': 'application/json', Authorization: 'Bearer t' }; }
    function checkInEvery() { return 7; }
  `);
  w.coachFetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method, url: url.replace('https://api.test', ''), body });
    const key = method + ' ' + url.replace('https://api.test', '');
    const hit = routes[key] || routes[method + ' *'];
    const out = typeof hit === 'function' ? hit(body, key) : hit;
    const [status, json] = out || [404, { success: false, error: { code: 'not_found' } }];
    return { ok: status < 300, status, json: async () => json };
  };
  let renders = 0;
  w.renderMessageThread = () => {
    renders += 1;
    const el = w.document.getElementById('msgThread');
    el.innerHTML = '<div class="pod-row"><span>Sam Lee</span></div><div class="ci-msgs msg-scroll"><div class="ci-msg">Hi</div></div>'
      + '<form id="msgCompose"><textarea>Draft</textarea><div class="ci-compose-row"><span class="ci-compose-status"></span><button type="submit">Send</button></div></form>';
    w.ScheduledMessages.decorateThread(el, w._clients[0]);
  };
  w.alert = () => {};
  w.confirm = () => true;
  w.eval(SRC);
  return { w, calls, renders: () => renders };
}

const flush = () => new Promise(r => setTimeout(r, 0));
// "YYYY-MM-DDT08:30" about ten days from now (inside the 60-day window).
const soonLocal = (hhmm = '08:30') => new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10) + 'T' + hhmm;

describe('coach thread: Send later', () => {
  test('shows the clock button, the Scheduled (n) row and dashed bubbles', async () => {
    const { w } = page({
      'GET /api/coach/clients/u1/messages/scheduled': [200, {
        success: true, clientTz: 'Europe/Amsterdam',
        messages: [{ id: 's1', text: 'Big day tomorrow', sendAt: '2099-03-05T06:00:00.000Z', tz: 'Europe/Amsterdam', status: 'scheduled', repeatWeekly: false }],
      }],
    });
    w.renderMessageThread();
    await flush(); await flush();
    const el = w.document.getElementById('msgThread');
    expect(el.querySelector('.sm-later-btn')).not.toBeNull();
    expect(el.querySelector('.sm-later-btn').nextElementSibling.getAttribute('type')).toBe('submit');
    expect(el.querySelector('.sm-summary').textContent).toContain('Scheduled (1)');
    const bubble = el.querySelector('.sm-bubble');
    expect(bubble.textContent).toContain('Big day tomorrow');
    expect(bubble.textContent).toMatch(/Scheduled · .*07:00/);
    expect([...bubble.querySelectorAll('[data-sm]')].map(b => b.textContent)).toEqual(['Edit', 'Send now', 'Cancel']);
  });

  test('hides the clock button when the server has no scheduled endpoints', async () => {
    const { w } = page({ 'GET /api/coach/clients/u1/messages/scheduled': [404, { success: false, error: { code: 'route.not_found' } }] });
    w.renderMessageThread();
    await flush(); await flush();
    expect(w.document.querySelector('.sm-later-btn')).toBeNull();
    expect(w.ScheduledMessages.isAvailable()).toBe(false);
  });

  test('cancel and send now call the server', async () => {
    const { w, calls } = page({
      'GET /api/coach/clients/u1/messages/scheduled': [200, {
        success: true, clientTz: 'Europe/Amsterdam',
        messages: [{ id: 's1', text: 'A', sendAt: '2099-03-05T06:00:00.000Z', status: 'scheduled' }, { id: 's2', text: 'B', sendAt: '2099-03-06T06:00:00.000Z', status: 'scheduled' }],
      }],
      'DELETE /api/coach/messages/scheduled/s1': [200, { success: true, message: { id: 's1', status: 'cancelled' } }],
      'POST /api/coach/messages/scheduled/s2/send-now': [200, { success: true, message: { id: 's2', status: 'sent' } }],
    });
    w.openMessages = () => {};
    w.renderMessageThread();
    await flush(); await flush();
    w.document.querySelector('[data-scheduled-id="s1"] [data-sm="cancel"]').click();
    await flush(); await flush();
    expect(w.document.querySelector('[data-scheduled-id="s1"]')).toBeNull();
    expect(w.document.querySelector('.sm-summary').textContent).toContain('Scheduled (1)');
    w.document.querySelector('[data-scheduled-id="s2"] [data-sm="now"]').click();
    await flush(); await flush();
    expect(calls.map(c => c.method + ' ' + c.url)).toEqual(expect.arrayContaining([
      'DELETE /api/coach/messages/scheduled/s1', 'POST /api/coach/messages/scheduled/s2/send-now',
    ]));
  });

  test('the sheet schedules a picked time in their time zone', async () => {
    const { w, calls } = page({
      'GET /api/coach/clients/u1/messages/scheduled': [200, { success: true, clientTz: 'Asia/Tokyo', messages: [] }],
      'POST /api/coach/clients/u1/messages/scheduled': body => [201, { success: true, message: { id: 'n1', status: 'scheduled', ...body } }],
    });
    await w.ScheduledMessages.openSheet({ clientIds: ['u1'], text: 'Morning!' });
    const sheet = w.document.querySelector('.sm-sheet');
    expect(sheet.textContent).toContain('Before their check-in');
    expect(sheet.textContent).toContain('Before next session');
    expect(sheet.textContent).toContain('in Tokyo now');
    expect(sheet.querySelector('.sm-text').value).toBe('Morning!');
    sheet.querySelector('input[value="custom"]').click();
    sheet.querySelector('input[value="custom"]').dispatchEvent(new w.Event('change', { bubbles: true }));
    const local = soonLocal('08:30');
    sheet.querySelector('.sm-when').value = local;
    sheet.querySelector('.sm-repeat-box').checked = true;
    sheet.querySelector('.sm-repeat-box').dispatchEvent(new w.Event('change', { bubbles: true }));
    sheet.querySelector('[data-sm-act="save"]').click();
    await flush(); await flush();
    const post = calls.find(c => c.method === 'POST');
    expect(post.body).toEqual({ text: 'Morning!', sendAt: Core.fromLocalInput(local, 'Asia/Tokyo'), tz: 'Asia/Tokyo', anchor: 'custom', repeatWeekly: true });
    // 08:30 in Tokyo is 23:30 UTC the day before.
    expect(post.body.sendAt.slice(11, 16)).toBe('23:30');
    expect(w.document.querySelector('.sm-sheet')).toBeNull();
    expect(w.ScheduledMessages._state.u1.messages.map(m => m.id)).toEqual(['n1']);
  });

  test('"Before their check-in" sends the computed time', async () => {
    const { w, calls } = page({
      'GET /api/coach/clients/u1/messages/scheduled': [200, { success: true, clientTz: 'Europe/Amsterdam', messages: [] }],
      'POST /api/coach/clients/u1/messages/scheduled': body => [201, { success: true, message: { id: 'n1', status: 'scheduled', ...body } }],
    }, { clients: [{ id: 'u1', clientName: 'Sam', lastCheckIn: new Date(Date.now() - 2 * 86400000).toISOString() }] });
    await w.ScheduledMessages.openSheet({ clientIds: ['u1'], text: 'Check-in tomorrow' });
    const sheet = w.document.querySelector('.sm-sheet');
    expect(sheet.querySelector('input[value="checkin"]').checked).toBe(true);
    expect(sheet.querySelector('input[value="session"]').disabled).toBe(true); // no program days
    sheet.querySelector('[data-sm-act="save"]').click();
    await flush(); await flush();
    const post = calls.find(c => c.method === 'POST');
    expect(post.body.anchor).toBe('checkin');
    expect(post.body.sendAt).toBe(Core.beforeCheckIn({ lastCheckIn: w._clients[0].lastCheckIn, everyDays: 7, now: new Date() }));
  });

  test('bulk: one message per client at the same local time', async () => {
    const tz = { a: 'Europe/Amsterdam', b: 'America/New_York' };
    const { w, calls } = page({
      'GET /api/coach/clients/a/messages/scheduled': [200, { success: true, clientTz: tz.a, messages: [] }],
      'GET /api/coach/clients/b/messages/scheduled': [200, { success: true, clientTz: tz.b, messages: [] }],
      'POST *': (body, key) => [201, { success: true, message: { id: key, status: 'scheduled', ...body } }],
    }, { clients: [{ id: 'a', clientName: 'Ana' }, { id: 'b', clientName: 'Bo' }] });
    let done = false;
    await w.ScheduledMessages.openSheet({ clientIds: ['a', 'b'], onDone: () => { done = true; } });
    const sheet = w.document.querySelector('.sm-sheet');
    expect(sheet.querySelector('input[value="checkin"]')).toBeNull();
    expect(sheet.textContent).toContain('2 clients');
    sheet.querySelector('.sm-text').value = 'Deload week starts';
    const local = soonLocal('07:00');
    sheet.querySelector('.sm-when').value = local;
    sheet.querySelector('[data-sm-act="save"]').click();
    await flush(); await flush();
    const posts = calls.filter(c => c.method === 'POST');
    expect(posts.map(p => [p.url, p.body.tz, Core.toLocalInput(p.body.sendAt, p.body.tz)])).toEqual([
      ['/api/coach/clients/a/messages/scheduled', tz.a, local],
      ['/api/coach/clients/b/messages/scheduled', tz.b, local],
    ]);
    expect(posts[0].body.sendAt).not.toBe(posts[1].body.sendAt);
    expect(done).toBe(true);
  });

  test('the sheet refuses a time in the past without calling the server', async () => {
    const { w, calls } = page({ 'GET /api/coach/clients/u1/messages/scheduled': [200, { success: true, clientTz: null, messages: [] }] },
      { clients: [{ id: 'u1', clientName: 'Sam' }] });
    await w.ScheduledMessages.openSheet({ clientIds: ['u1'], text: 'Hi' });
    const sheet = w.document.querySelector('.sm-sheet');
    // Their zone isn't known: "Their time" is off and the note says so.
    expect(sheet.querySelector('[data-zone="theirs"]').disabled).toBe(true);
    expect(sheet.querySelector('.sm-zone-note').textContent).toMatch(/isn't known yet/);
    sheet.querySelector('.sm-when').value = '2001-01-01T07:00';
    sheet.querySelector('[data-sm-act="save"]').click();
    await flush();
    expect(sheet.querySelector('.sm-status').textContent).toMatch(/future/);
    expect(calls.filter(c => c.method === 'POST')).toEqual([]);
  });

  test('editing patches text, time and repeat', async () => {
    const at = Core.fromLocalInput(soonLocal('07:00'), 'Europe/Amsterdam');
    const msg = { id: 's1', text: 'Old', sendAt: at, tz: 'Europe/Amsterdam', status: 'scheduled', repeatWeekly: true, anchor: 'session' };
    const { w, calls } = page({
      'GET /api/coach/clients/u1/messages/scheduled': [200, { success: true, clientTz: 'Europe/Amsterdam', messages: [msg] }],
      'PATCH /api/coach/messages/scheduled/s1': body => [200, { success: true, message: { ...msg, ...body } }],
    });
    await w.ScheduledMessages.openSheet({ clientIds: ['u1'], edit: msg });
    const sheet = w.document.querySelector('.sm-sheet');
    expect(sheet.querySelector('.sm-text').value).toBe('Old');
    expect(sheet.querySelector('.sm-when').value).toBe(soonLocal('07:00'));
    expect(sheet.querySelector('.sm-repeat-box').checked).toBe(true);
    sheet.querySelector('.sm-text').value = 'New';
    sheet.querySelector('[data-sm-act="save"]').click();
    await flush(); await flush();
    expect(calls.find(c => c.method === 'PATCH').body).toEqual({ text: 'New', sendAt: at, tz: 'Europe/Amsterdam', repeatWeekly: true });
  });
});

describe('coach.js wiring', () => {
  const coach = fs.readFileSync(path.join(__dirname, '../coach/coach.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../coach/index.html'), 'utf8');
  test('renderMessageThread decorates the thread and the bulk bar has Send later', () => {
    expect(coach).toMatch(/ScheduledMessages\.decorateThread\(el, c\)/);
    expect(coach).toMatch(/function bulkMessageLater\(\)/);
    expect(html).toMatch(/id="bulkLaterBtn"[^>]*onclick="bulkMessageLater\(\)"/);
    expect(html.indexOf('scheduled-messages.js')).toBeGreaterThan(html.indexOf('src="coach.js"'));
  });
});

describe('app: time zone sync', () => {
  test('PUT /api/profiles/me { tz } once per user and zone', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://app.test/' });
    const w = dom.window;
    w.localStorage.setItem('token', 't');
    w.localStorage.setItem('fitnessAppUser', 'sam');
    const sent = [];
    const g = global;
    const saved = { window: g.window, document: g.document, localStorage: g.localStorage, fetch: g.fetch };
    jest.resetModules();
    g.fetch = async (url, opts) => { sent.push({ url, method: opts.method, body: JSON.parse(opts.body) }); return { ok: true, status: 200, json: async () => ({ success: true, profile: {}, tz: 'x' }) }; };
    g.localStorage = w.localStorage;
    try {
      const Profiles = require('../src/js/profiles.js');
      const tz = Profiles._deviceTimeZone();
      expect(await Profiles.syncTimeZone()).toBe(true);
      expect(sent).toEqual([{ url: expect.stringMatching(/\/api\/profiles\/me$/), method: 'PUT', body: { tz } }]);
      expect(await Profiles.syncTimeZone()).toBe(false);
      expect(sent.length).toBe(1);
    } finally {
      Object.assign(g, saved);
    }
  });
});
