// Coach dashboard: what puts a client on Today, and the in-place roster merge
// behind the background refresh (coach/coach.js).
const fs = require('fs');
const vm = require('vm');

const src = fs.readFileSync('coach/coach.js', 'utf8');
const cut = (from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`coach.js changed: ${from}`);
  return src.slice(a, b);
};

function setup(formChecks = []) {
  const calls = [];
  const log = name => (...args) => calls.push([name, ...args]);
  const ctx = {
    _formChecks: formChecks, _clients: [], shortDate: d => d,
    selectClient: log('selectClient'), openMessages: log('openMessages'), openClientTab: log('openClientTab'),
    railNavGo: log('railNavGo'), openFormCheck: log('openFormCheck'), openWorkoutThread: log('openWorkoutThread'),
  };
  vm.createContext(ctx);
  vm.runInContext(cut('function photoReview(', '// Photos and comments for a card')
    + cut('function isUnreviewed(', '// Clients whose newest check-in')
    + cut('function waitingOnCoach(', '// ── Rail nav')
    + cut('function mergeClients(', '// What makes an open client file')
    + '\nthis.api = { waitingOnCoach, onToday, openTodayRow, mergeClients };', ctx);
  return { ...ctx.api, ctx, calls };
}

const client = extra => ({ id: 'u1', clientName: 'Ana', alertStatus: 'ok', lastCheckIn: '2026-09-20', reviewedCheckInDate: '2026-09-20', ...extra });
const kinds = list => Array.from(list, w => w.kind);

test('a client with nothing waiting stays off Today', () => {
  const t = setup();
  expect(t.onToday(client())).toBe(false);
  expect(t.onToday(client({ lastCheckIn: null, reviewedCheckInDate: null }))).toBe(false);
  expect(t.onToday(client({ reviewedCheckInDate: null, coachCommentDates: ['2026-09-20'] }))).toBe(false); // commented on
});

test.each([
  ['an unread message', { unreadMessages: 2 }, 'message', ['openMessages', 'u1']],
  ['a check-in without photos', { reviewedCheckInDate: '2026-09-13' }, 'checkin', ['openClientTab', 'u1', 'checkin']],
  ['a reply on a check-in', { awaitingReplyDates: ['2026-09-20'] }, 'checkin', ['openClientTab', 'u1', 'checkin']],
  ['a comment on a workout', { awaitingWorkoutReplies: [{ workoutId: 'w1', date: '2026-09-19', title: 'Push' }] }, 'workout', ['openWorkoutThread', 'u1', { workoutId: 'w1', date: '2026-09-19', title: 'Push' }]],
  ['new photos', { photoDates: ['2026-09-20'] }, 'checkin', ['openClientTab', 'u1', 'checkin']],
])('%s puts them on Today and opens the right place', (_label, extra, kind, opens) => {
  const t = setup();
  const c = client(extra);
  t.ctx._clients = [c];
  expect(kinds(t.waitingOnCoach(c))).toEqual([kind]);
  expect(t.onToday(c)).toBe(true);
  t.openTodayRow('u1');
  expect(t.calls).toEqual([opens]);
});

test('a waiting form check counts, a reviewed one or someone else\'s does not', () => {
  const t = setup([
    { id: 'f1', clientUid: 'u1', status: 'reviewed', exercise: 'Squat' },
    { id: 'f2', clientUid: 'u2', status: 'pending', exercise: 'Row' },
    { id: 'f3', clientUid: 'u1', status: 'pending', exercise: 'Bench' },
  ]);
  t.ctx._clients = [client()];
  expect(Array.from(t.waitingOnCoach(client()), w => [w.kind, w.detail, w.id])).toEqual([['form', 'Bench', 'f3']]);
  t.openTodayRow('u1');
  expect(t.calls).toEqual([['railNavGo', 'formchecks'], ['openFormCheck', 'f3']]);
});

test('an unreviewed check-in with new photos is one reason, not two; alerts open the client file', () => {
  const t = setup();
  const c = client({ photoDates: ['2026-09-20'], reviewedCheckInDate: null, alertStatus: 'watch' });
  t.ctx._clients = [c];
  expect(t.waitingOnCoach(c)).toHaveLength(1);
  t.openTodayRow('u1');
  expect(t.calls).toEqual([['selectClient', 'u1']]);
});

test('mergeClients keeps each client object, drops old fields and removed clients', () => {
  const t = setup();
  const ana = client({ old: 1 });
  const out = t.mergeClients([ana, client({ id: 'gone' })], [client({ id: 'new' }), client({ unreadMessages: 3 })]);
  expect(out.map(c => c.id)).toEqual(['new', 'u1']);
  expect(out[1]).toBe(ana);
  expect(ana.unreadMessages).toBe(3);
  expect('old' in ana).toBe(false);
});
