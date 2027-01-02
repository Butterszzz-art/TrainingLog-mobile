// Check-in history: the badge turns to Reviewed for the check-ins the coach
// reviewed (src/js/coach-photos.js hydrateThreads).
const fs = require('fs');
const { JSDOM } = require('jsdom');

const card = date => `<article class="ci-tc" data-status="pending"><span class="ci-tc-status-badge pending">Pending</span><div data-ci-thread="${date}" hidden></div></article>`;

async function render(response) {
  const dom = new JSDOM(`<div id="checkInTimeline">${card('2026-09-20')}${card('2026-09-13')}</div>`, { runScripts: 'outside-only', url: 'https://app.test/' });
  const w = dom.window;
  w.localStorage.setItem('token', 't');
  w.localStorage.setItem('username', 'ana');
  w.localStorage.setItem('coachLinked_ana', 'true');
  w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, comments: [], coaches: [{ uid: 'c1', username: 'kim' }], photoDates: [], ...response }) });
  w.eval(fs.readFileSync('src/js/coach-photos.js', 'utf8'));
  await w.CoachPhotos.hydrateThreads(w.document.getElementById('checkInTimeline'), { force: true });
  return Array.from(w.document.querySelectorAll('.ci-tc'), c => [c.dataset.status, c.querySelector('.ci-tc-status-badge').textContent.trim(), c.querySelector('[data-ci-thread]').hidden]);
}

test('only the reviewed check-in changes', async () => {
  expect(await render({ reviewedDates: ['2026-09-20'] })).toEqual([['reviewed', 'Reviewed', false], ['pending', 'Pending', false]]);
});

test('a server without reviewedDates leaves them as they were', async () => {
  expect(await render({})).toEqual([['pending', 'Pending', false], ['pending', 'Pending', false]]);
});
