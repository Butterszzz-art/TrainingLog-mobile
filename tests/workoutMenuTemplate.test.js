// A finished workout can be saved as a template from the ⋮ menu on its header:
// the Log list and session cards (js/app-main.js) and the History detail
// page (history.js), including sessions archived after 7 days.
const fs = require('fs');
const { JSDOM } = require('jsdom');

const { window } = new JSDOM('<body></body>', { url: 'http://localhost/' });
Object.assign(global, { window, document: window.document, localStorage: window.localStorage });

const appMain = fs.readFileSync('js/app-main.js', 'utf8').replace(/\r\n/g, '\n');

function extract(start, end) {
  const i = appMain.indexOf(start);
  const j = appMain.indexOf(end, i + start.length);
  if (i < 0 || j < 0) throw new Error(`markers not found: ${start}`);
  return appMain.slice(i, j);
}

const DAY = 86400000;
const isoDay = ago => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
const entry = (exercise, reps, weights, extra = {}) => ({
  exercise, sets: reps.length, repsArray: reps, weightsArray: weights, unit: 'kg', ...extra,
});

let app;
let saved;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="sessionHistoryList"></div><div id="logHistoryContainer"></div>';
  saved = [];
  window.sessionGrouping = require('../src/js/session-grouping.js');
  window.showToast = jest.fn();
  window.currentUser = 'sam';
  delete window.coachLoggingClient;
  app = new Function('persistTemplateRecord', 'syncHistPillLocks', `
    let currentUser = 'sam';
    let activeContextMenu = null;
    const localDateKey = () => new Date().toISOString().slice(0, 10);
    ${extract('function closeContextMenu()', '/* ── Session rating')}
    ${extract('function _findWorkoutIndexForRating', 'function _sessionRatingKeydown')}
    ${extract('function buildTemplateFromWorkout', '// Persist a template record')}
    ${extract('let _saveTemplateModalWorkout = null;', '// Save last-ended workout as template')}
    ${extract('function renderSessionHistory()', '\n}\n')}
}
    return { renderSessionHistory, openSaveTemplateModal };
  `)((name, data) => saved.push({ name, data }), () => {});
});

const menuItems = () => [...document.querySelectorAll('#workoutMenu.open button')];
const saveFromMenu = () => {
  menuItems().find(b => b.textContent === 'Save as template').click();
  window.confirmSaveTemplateModal();
};

test('a session card saves that session, not another one', () => {
  const list = [
    { title: 'Push', date: isoDay(1), log: [entry('Bench', [8, 7], [80, 80])] },
    { title: 'Pull', date: isoDay(2), log: [entry('Row', [10], [60])] },
  ];
  window.getFullWorkoutHistory = () => list;
  app.renderSessionHistory();
  const cards = document.querySelectorAll('.session-card');
  cards[1].querySelector('.workout-menu-btn').click();
  expect(cards[1].classList.contains('open')).toBe(false);
  saveFromMenu();
  expect(saved).toHaveLength(1);
  expect(saved[0].name).toBe('Pull');
  expect(saved[0].data.exercises.map(e => e.name)).toEqual(['Row']);
});

test('the menu closes on a second tap and on a tap elsewhere', () => {
  window.getFullWorkoutHistory = () => [{ title: 'Push', date: isoDay(1), log: [entry('Bench', [8], [80])] }];
  app.renderSessionHistory();
  const btn = document.querySelector('.workout-menu-btn');
  btn.click();
  expect(menuItems()).toHaveLength(1);
  btn.click();
  expect(menuItems()).toHaveLength(0);
  btn.click();
  document.body.click();
  expect(menuItems()).toHaveLength(0);
});

test('a program workout keeps the reps that were done, not its rep range', () => {
  app.openSaveTemplateModal({ title: 'Legs', date: isoDay(1), log: [entry('Squat', [9, 8], [100, 100], { repRange: '8-12' })] });
  window.confirmSaveTemplateModal();
  expect(saved[0].data.exercises[0].sets.map(s => [s.targetReps, s.targetWeight])).toEqual([[9, 100], [8, 100]]);
});

test("while a coach logs for a client, the client's workout is the one saved", () => {
  localStorage.setItem('workouts_sam', JSON.stringify([{ title: 'Mine', date: isoDay(0), log: [entry('Bench', [5], [90])] }]));
  localStorage.setItem('workouts_client', JSON.stringify([{ title: 'Theirs', date: isoDay(0), log: [entry('Row', [5], [40])] }]));
  window.coachLoggingClient = 'client';
  app.openSaveTemplateModal(0);
  window.confirmSaveTemplateModal();
  expect(saved[0].name).toBe('Theirs');
});

describe('History detail', () => {
  async function openDetail(historyItem) {
    localStorage.setItem('tl_workout_history_v1', JSON.stringify([historyItem]));
    require('../history.js');
    const el = document.getElementById('logHistoryContainer');
    await window.historyApi.renderWorkoutHistory(el);
    el.querySelector('.hist-open').click();
    el.querySelector('.hist-detail-head .workout-menu-btn').click();
    saveFromMenu();
  }
  const oldItem = {
    id: 'w1', date: `${isoDay(40)}T00:00:00.000Z`, title: 'Old legs',
    workout: { exercises: [{ name: 'Squat', sets: [{ reps: 5, weight: 140 }, { reps: 4, weight: 140 }] }] },
  };

  test('an old session with no full record saves what is shown', async () => {
    await openDetail(oldItem);
    expect(saved[0].name).toBe('Old legs');
    const [squat] = saved[0].data.exercises;
    expect(squat.sets.map(s => [s.targetReps, s.targetWeight])).toEqual([[5, 140], [4, 140]]);
  });

  test('the full record is used when it matches, keeping set types', async () => {
    localStorage.setItem('workoutHistory_sam', JSON.stringify([{
      id: 'w1', date: isoDay(40), title: 'Old legs',
      log: [entry('Squat', [5, 4], [140, 140], { setTypeArray: ['top-set', 'backoff'] })],
    }]));
    await openDetail(oldItem);
    expect(saved[0].data.exercises[0].sets.map(s => s.setType)).toEqual(['top-set', 'backoff']);
  });

  test('a different workout from the same day is not used instead', async () => {
    localStorage.setItem('workoutHistory_sam', JSON.stringify([{
      id: 'other', date: isoDay(40), title: 'Arms', log: [entry('Curl', [12], [15])],
    }]));
    await openDetail(oldItem);
    expect(saved[0].data.exercises.map(e => e.name)).toEqual(['Squat']);
  });
});
