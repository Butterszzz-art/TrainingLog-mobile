// A client connecting to the file their coach made before they had an
// account: the link (src/js/app-links.js, invite/index.html), the question
// in the app (src/js/coach-connect.js) and the coach's side of it
// (coach/managed-clients.js, src/js/client-pro-seats.js).
const fs = require('fs');
const vm = require('vm');
const { parseLink, readPending, CLIENT_KEY } = require('../src/js/app-links.js');
const { offer } = require('../src/js/coach-connect.js');

describe('connect link', () => {
  test('is read from every link form and opens sign-up', () => {
    const want = { ref: '', signup: true, client: 'ABCDEFGH' };
    expect(parseLink('https://pocketcoachcoms.org/invite/?client=ABCDEFGH')).toEqual(want);
    expect(parseLink('https://pocketcoachcoms.org/#signup?client=ABCDEFGH')).toEqual(want);
    expect(parseLink('https://pocketcoachcoms.org/invite/?client=<b>')).toEqual({ ref: '', signup: true });
  });

  test('the invite page keeps both codes', () => {
    const script = fs.readFileSync('invite/index.html', 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
    const go = search => {
      let to;
      vm.runInNewContext(script, { URLSearchParams, encodeURIComponent, location: { search, replace: u => { to = u; } } });
      return to;
    };
    expect(go('?client=ABCDEFGH')).toBe('/#signup?client=ABCDEFGH');
    expect(go('?ref=X1')).toBe('/#signup?ref=X1');
    expect(go('?ref=X1&client=ABCDEFGH')).toBe('/#signup?ref=X1&client=ABCDEFGH');
    expect(go('?client=<b>')).toBe('/#signup');
  });

  test('is stored apart from a referral code', () => {
    const data = { [CLIENT_KEY]: JSON.stringify({ code: 'ABCDEFGH', at: 1000 }) };
    const store = { getItem: k => data[k] ?? null, removeItem: k => { delete data[k]; } };
    expect(readPending(store, 2000, CLIENT_KEY)).toBe('ABCDEFGH');
    expect(readPending(store, 2000)).toBe('');
  });
});

const stored = {};
global.localStorage = { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; }, removeItem: k => { delete stored[k]; } };
global.document = { dispatchEvent() {}, querySelector: () => null };

describe('asking to connect', () => {
  let pending, calls, replies;
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  beforeEach(() => {
    pending = 'ABCDEFGH'; calls = [];
    replies = { GET: reply(200, { success: true, coachUsername: 'coachy', name: 'Sam', own: false }), POST: reply(200, { success: true, connected: true }) };
    global.localStorage.setItem('token', 't');
    global.AppLinks = { pendingClient: () => pending, clearClient: () => { pending = ''; } };
    global.fetch = jest.fn(async (url, o) => { calls.push(o.method + ' ' + url); const r = replies[o.method]; if (r instanceof Error) throw r; return r; });
    global.showConfirm = jest.fn(async () => true);
    global.nativeToast = jest.fn();
    global.refreshYourCoachAfterLink = jest.fn(async () => {});
    global.openYourCoach = jest.fn();
  });

  test('yes connects, refreshes and uses up the code', async () => {
    await offer();
    expect(global.showConfirm.mock.calls[0][0]).toContain('@coachy');
    expect(calls).toEqual(['GET /api/client/connect/ABCDEFGH', 'POST /api/client/connect']);
    expect(global.refreshYourCoachAfterLink).toHaveBeenCalled();
    expect(pending).toBe('');
  });

  test('no links nothing', async () => {
    global.showConfirm = jest.fn(async () => false);
    await offer();
    expect(calls).toEqual(['GET /api/client/connect/ABCDEFGH']);
    expect(pending).toBe('');
  });

  test('a used code is dropped; offline or a server error keeps it', async () => {
    replies.GET = reply(404, { success: false, error: { message: 'gone' } });
    await offer();
    expect(pending).toBe('');
    pending = 'ABCDEFGH';
    replies.GET = new Error('Failed to fetch');
    await offer();
    expect(pending).toBe('ABCDEFGH');
    replies.GET = reply(200, { success: true, coachUsername: 'coachy', name: '' });
    replies.POST = reply(500, { success: false, error: { message: 'x' } });
    await offer();
    expect(pending).toBe('ABCDEFGH');
  });

  test('the coach opening their own link is told so', async () => {
    replies.GET = reply(200, { success: true, coachUsername: 'coachy', own: true });
    await offer();
    expect(global.showConfirm).not.toHaveBeenCalled();
    expect(pending).toBe('');
  });

  test('waits until someone is signed in', async () => {
    global.localStorage.removeItem('token');
    await offer();
    expect(calls).toEqual([]);
    expect(pending).toBe('ABCDEFGH');
  });
});

describe('coach dashboard', () => {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const ctx = vm.createContext({ escapeHtml: esc });
  vm.runInContext(fs.readFileSync('coach/managed-clients.js', 'utf8') + ';Object.assign(globalThis, { isManaged });', ctx);
  const sam = { id: 'mc_1', status: 'managed', clientName: 'Sam <Smith>', connectCode: 'ABCD-EFGH', connectUrl: 'https://pocketcoachcoms.org/invite/?client=ABCDEFGH' };

  test('the typed name is never used as a username', () => {
    expect(ctx.avatarAttr(sam)).toBe('');
    expect(ctx.avatarAttr({ status: 'active', clientName: 'sam' })).toBe(' data-avatar-user="sam"');
  });

  test('the card shows the code and link only until they connect', () => {
    expect(ctx.connectCard(sam)).toContain('ABCD-EFGH');
    expect(ctx.connectCard(sam)).toContain(sam.connectUrl);
    expect(ctx.connectCard({ ...sam, status: 'active' })).toBe('');
    expect(ctx.connectMessage(sam)).toContain(sam.connectUrl);
  });

  test('no Client Pro seat or badge without an account', () => {
    const { badgeLabel, toggleState } = require('../src/js/client-pro-seats.js');
    expect(badgeLabel(sam)).toBe('');
    expect(toggleState(sam, { used: 0, limit: 10 })).toEqual({ show: false });
  });

  test('an open client file follows them to their real account', () => {
    const src = fs.readFileSync('coach/coach.js', 'utf8');
    const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
    const c = vm.createContext({});
    vm.runInContext('let _clients, _selectedClientId, _msgClientId = null, _bulkSelected = new Set(["mc_1"]);'
      + cut('function followConnected()', '// What makes an open client file')
      + ';globalThis.run = (cur, next) => { _clients = cur; _selectedClientId = "mc_1"; _clients = mergeClients(_clients, next); followConnected(); return { c: _clients[0], id: _selectedClientId, bulk: [..._bulkSelected] }; };', c);
    const open = { ...sam };
    const out = c.run([open], [{ id: 'u9', status: 'active', clientName: 'sammy', connectedFrom: 'mc_1' }]);
    expect(out.c).toBe(open);
    expect(out.id).toBe('u9');
    expect(out.bulk).toEqual(['u9']);
    expect(open.connectCode).toBeUndefined();
  });
});
