// Notes, skip reasons and comments on a workout for a coach
// (src/js/workout-coach.js).
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const WC = require('../src/js/workout-coach');
const script = fs.readFileSync(path.join(__dirname, '..', 'src/js/workout-coach.js'), 'utf8');

const entry = (exercise, done, extra) => ({ exercise, repsArray: done.map(() => 8), completedArray: done, skippedArray: done.map(() => false), ...extra });
const workout = extra => ({
  id: 'w1', date: '2026-12-21', title: 'Push <A>', metadata: { planned: true },
  log: [entry('Bench Press', [true, true]), entry('Dips', [false, false]), entry('Fly', [false])], ...extra,
});

describe('helpers', () => {
  test('what was not done: planned workouts only, one row per exercise', () => {
    expect(WC.notDone(workout()).map(x => x.name)).toEqual(['Dips', 'Fly']);
    expect(WC.notDone(workout({ metadata: {} }))).toEqual([]);
    const split = workout({ log: [entry('Row', [true]), entry('row', [false]), entry('Curl', [false]), entry('Curl', [false])] });
    expect(WC.notDone(split)).toEqual([{ name: 'Curl', indexes: [2, 3], reason: '' }]);
  });

  test('a reason skips the open sets; clearing it opens them again', () => {
    const w = workout({ log: [entry('Dips', [true, false, false])] });
    WC.setReason(w, [0], 'pain', true);
    expect(w.log[0]).toMatchObject({ skipReason: 'pain', skippedArray: [false, true, true] });
    WC.setReason(w, [0], '', true);
    expect(w.log[0].skipReason).toBeUndefined();
    expect(w.log[0].skippedArray).toEqual([false, false, false]);
    WC.setReason(w, [0], 'nonsense', false);
    expect(w.log[0].skipReason).toBeUndefined();
  });

  test('clearing nothing leaves sets skipped one by one alone', () => {
    const w = workout({ log: [entry('Dips', [false, false], { skippedArray: [true, false] })] });
    WC.setReason(w, [0], '', true);
    expect(w.log[0].skippedArray).toEqual([true, false]);
  });

  test('lines under the name; the reason goes once a set is done', () => {
    expect(WC.entryLines(entry('Press', [false], { replacedFrom: 'Bench', skipReason: 'equipment', coachNote: 'Busy' }))).toEqual(['Swapped from Bench', 'Skipped: machine taken', 'Note: Busy']);
    expect(WC.entryLines(entry('Press', [true], { replacedFrom: 'press', skipReason: 'pain' }))).toEqual([]);
  });

  test('notes are trimmed and capped', () => {
    const w = workout();
    WC.setNote(w, 0, ' x'.repeat(400));
    expect(w.log[0].coachNote.length).toBe(300);
    WC.setNote(w, 0, '  ');
    expect('coachNote' in w.log[0]).toBe(false);
  });
});

function setup({ linked = true, sharing = { known: true, logs: true, notes: false, coachName: 'kim' }, comments = [], canStart = true, fail, postFails, coaches = [{ uid: 'c1', username: 'kim' }] } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="list"></div></body>', { runScripts: 'outside-only', url: 'https://app.test/', pretendToBeVisual: true });
  const w = dom.window;
  Object.entries({ fitnessAppUser: 'ana', token: 't', coachLinked_ana: String(linked), workouts_ana: JSON.stringify([workout()]) }).forEach(([k, v]) => w.localStorage.setItem(k, v));
  const posts = []; const toasts = []; let gets = 0; let renders = 0;
  w.showToast = m => toasts.push(m);
  w.renderWorkouts = () => { renders++; };
  const now = { ...sharing };
  w.coachWorkoutSharing = () => now;
  w.setCoachWorkoutNotes = async on => { now.notes = on; };
  w.fetch = async (_url, init = {}) => {
    const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (fail) return ok({ success: false }, 404);
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (postFails) return ok({ success: false, error: { message: 'Nope' } }, 500);
      posts.push(body);
      return ok({ success: true, comment: { id: 'n' + posts.length, workoutId: body.workoutId, author: 'client', text: body.text, createdAt: '2026-12-22T10:00:00Z' } }, 201);
    }
    gets++;
    return ok({ success: true, comments, coaches, canStart });
  };
  w.eval(script);
  const settle = () => new Promise(r => setTimeout(r, 10));
  return { w, W: w.WorkoutCoach, d: w.document, posts, toasts, settle, gets: () => gets, renders: () => renders, stored: () => JSON.parse(w.localStorage.getItem('workouts_ana'))[0] };
}
const fromCoach = { id: 'a', workoutId: 'w1', workoutDate: '2026-12-21', workoutTitle: 'Push', coachUid: 'c1', author: 'coach', authorName: 'kim', text: 'Nice <b>work', createdAt: '2026-12-21T18:00:00Z' };

test('nothing shows without a coach or while logging for a client', () => {
  const t = setup({ linked: false });
  expect([t.W.menuItems(0, [1]).length, t.W.finishHtml(workout()), t.W.slotHtml(workout())]).toEqual([0, '', '']);
  const c = setup();
  c.w.coachLoggingClient = 'bob';
  expect(c.W.menuItems(0, [1])).toEqual([]);
});

test('skip with a reason from the exercise menu', () => {
  const t = setup();
  expect(t.W.menuItems(0, [0]).map(i => i.label)).toEqual(['Note for coach']); // already done
  const items = t.W.menuItems(0, [1]);
  expect(items.map(i => i.label)).toEqual(['Note for coach', 'Skip with a reason']);
  items[1].action();
  t.d.querySelector('[data-wc-reason="pain"]').click();
  t.d.querySelector('textarea').value = ' Elbow ';
  t.d.querySelector('[data-wc-save]').click();
  expect(t.stored().log[1]).toMatchObject({ skipReason: 'pain', coachNote: 'Elbow', skippedArray: [true, true] });
  expect(t.renders()).toBe(1);
});

test('the sheet says who sees a note, and sharing is only turned on by the switch', async () => {
  const t = setup();
  t.W.menuItems(0, [0])[0].action();
  expect(t.d.querySelector('[data-wc-share-slot]').textContent).toContain('Off: only you see');
  t.d.querySelector('textarea').value = 'typed';
  t.d.querySelector('[data-wc-share]').click();
  await t.settle();
  expect(t.w.coachWorkoutSharing().notes).toBe(true);
  expect(t.d.querySelector('[data-wc-share]').getAttribute('aria-checked')).toBe('true');
  expect(t.d.querySelector('textarea').value).toBe('typed');
});

test('a sheet left open while the log changed does not write on another exercise', () => {
  const t = setup();
  t.W.menuItems(0, [1])[0].action();
  t.w.localStorage.setItem('workouts_ana', JSON.stringify([workout({ log: [entry('Squat', [true]), entry('Row', [false])] })]));
  t.d.querySelector('textarea').value = 'x';
  t.d.querySelector('[data-wc-save]').click();
  expect(JSON.stringify(t.stored())).not.toContain('coachNote');
  expect(t.toasts[0]).toContain('changed meanwhile');
});

test('finish sheet: reasons land on the workout, the comment goes to the coach', async () => {
  const t = setup();
  const w = workout();
  const modal = t.d.createElement('div');
  modal.innerHTML = t.W.finishHtml(w);
  t.W.wireFinish(modal, w);
  expect(t.W.readFinish(modal)).toBeNull();
  modal.querySelector('[data-wc-left="0"] [data-wc-reason="time"]').click();
  modal.querySelector('[data-wc-comment]').value = ' Good one ';
  t.W.applyFinish(w, t.W.readFinish(modal));
  await t.settle();
  expect(w.log[1].skipReason).toBe('time');
  expect(w.log[2].skipReason).toBeUndefined();
  expect(t.posts).toEqual([{ workoutId: 'w1', date: '2026-12-21', title: 'Push <A>', text: 'Good one' }]);
});

test('no comment box while full workouts are not shared', () => {
  const t = setup({ sharing: { known: true, logs: false, notes: false, coachName: 'kim' } });
  expect(t.W.finishHtml(workout())).not.toContain('data-wc-comment');
  expect(t.W.finishHtml(workout({ metadata: {} }))).toBe('');
});

test('button under a workout: count, new ones, and the thread', async () => {
  const t = setup({ comments: [fromCoach] });
  t.d.getElementById('list').innerHTML = t.W.slotHtml(workout()) + t.W.slotHtml(workout({ id: 'w2' }));
  await t.W.hydrate();
  const [one, two] = t.d.querySelectorAll('.wc-slot');
  expect(one.textContent).toMatch(/1 comment\s*1 new/);
  expect(two.textContent).toContain('Comment for your coach');
  one.querySelector('.wc-open').click();
  await t.settle();
  expect(t.d.querySelector('.ci-msg-text').innerHTML).toBe('Nice &lt;b&gt;work');
  expect(one.textContent).not.toContain('new'); // seen now
  t.d.querySelector('[data-wc-form] textarea').value = 'Thanks';
  t.d.querySelector('[data-wc-form]').dispatchEvent(new t.w.Event('submit', { bubbles: true, cancelable: true }));
  await t.settle();
  expect(t.posts[0]).toMatchObject({ workoutId: 'w1', text: 'Thanks' });
  expect(t.d.querySelectorAll('.ci-msg').length).toBe(2);
  expect(one.textContent).toContain('2 comments');
});

test('a notification opens the thread of a workout that is no longer on the device', async () => {
  const t = setup({ comments: [fromCoach] });
  await t.W.openThread('w1');
  expect(t.d.getElementById('wcTitle').textContent).toBe('Push');
});

test('with two coaches a reply goes to the one who wrote; a failed one keeps the text', async () => {
  const t = setup({ comments: [{ ...fromCoach, coachUid: 'c2' }], coaches: [{ uid: 'c1', username: 'kim' }, { uid: 'c2', username: 'lee' }] });
  await t.W.openThread('w1');
  t.d.querySelector('[data-wc-form] textarea').value = 'Hi';
  t.d.querySelector('[data-wc-form]').dispatchEvent(new t.w.Event('submit', { bubbles: true, cancelable: true }));
  await t.settle();
  expect(t.posts[0].coachUid).toBe('c2');

  const f = setup({ postFails: true });
  f.W.applyFinish(workout(), { comment: 'Keep me', reasons: {} });
  await f.settle(); await f.settle();
  expect(f.toasts).toContain('Nope');
  expect(f.d.querySelector('[data-wc-form] textarea').value).toBe('Keep me');
});

test('an older server: no button, and not asked again on every redraw', async () => {
  const t = setup({ fail: true });
  t.d.getElementById('list').innerHTML = t.W.slotHtml(workout());
  await t.W.hydrate();
  expect(t.d.querySelector('.wc-slot').hidden).toBe(true);
  let calls = 0;
  t.w.fetch = async () => { calls++; return { ok: false, status: 404, json: async () => null }; };
  await t.W.hydrate();
  expect(calls).toBe(0);
});
