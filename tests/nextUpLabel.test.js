const sc = require('../src/js/set-complete');
const LA = require('../src/js/live-activity');

function e(exercise, sets, extra = {}) {
  return Object.assign({
    exercise,
    unit: 'kg',
    repsArray: sets.map(s => s[1]),
    weightsArray: sets.map(s => s[0]),
    completedArray: sets.map(s => !!s[2]),
    skippedArray: sets.map(() => false),
  }, extra);
}

describe('nextUpLabel', () => {
  test('same exercise: next set with weight and the plan\'s rep range', () => {
    const w = { log: [e('Bench', [[80, 8, true], [80, 8, true], [80, 8]], { repRange: '8-10' })] };
    expect(sc.nextUpLabel(w, 0, 1)).toBe('Set 3 · 80 kg × 8–10');
  });

  test('without a range: the set\'s reps', () => {
    const w = { log: [e('Bench', [[82.5, 6, true], [82.5, 6]])] };
    expect(sc.nextUpLabel(w, 0, 0)).toBe('Set 2 · 82.5 kg × 6');
  });

  test('next exercise after the last set of a lift', () => {
    const w = { log: [
      e('Bench', [[80, 8, true], [80, 8, true]]),
      e('Cable Fly', [[17.5, 12], [17.5, 12]], { repRange: '12-15' }),
    ] };
    expect(sc.nextUpLabel(w, 0, 1)).toBe('Cable Fly · 17.5 kg × 12–15');
  });

  test('set numbers run across a lift split into several entries', () => {
    const w = { log: [e('Row', [[60, 10, true]]), e('Row', [[60, 10, true], [60, 10]])] };
    expect(sc.nextUpLabel(w, 1, 0)).toBe('Set 3 · 60 kg × 10');
  });

  test('a lift skipped earlier is still next once the rest are done', () => {
    const w = { log: [e('Squat', [[100, 5]]), e('Bench', [[80, 8, true]])] };
    expect(sc.nextUpLabel(w, 1, 0)).toBe('Squat · 100 kg × 5');
  });

  test('no planned weight: last session\'s, else left out', () => {
    const w = { log: [e('Bench', [[80, 8, true]]), e('Dips', [[0, 10]], { unit: 'lb' })] };
    expect(sc.nextUpLabel(w, 0, 0, { lastSetFor: () => ({ weight: 25 }) })).toBe('Dips · 25 lb × 10');
    expect(sc.nextUpLabel(w, 0, 0)).toBe('Dips · 10 reps');
  });

  test('nothing left → tap Finish', () => {
    const w = { log: [e('Bench', [[80, 8, true]]), e('Fly', [[15, 12, true]])] };
    expect(sc.nextUpLabel(w, 1, 0)).toBe('Last set done · tap Finish');
  });

  test('skipped sets are passed over', () => {
    const entry = e('Bench', [[80, 8, true], [80, 8], [80, 8]]);
    entry.skippedArray[1] = true;
    expect(sc.nextUpLabel({ log: [entry] }, 0, 0)).toBe('Set 3 · 80 kg × 8');
  });
});

describe('Live Activity next label', () => {
  const timer = { startTimeMs: 1000 };
  test('included while resting', () => {
    const s = LA.buildActivityState({ timer, rest: { endTimeMs: 5000, totalSeconds: 90 }, workout: null, next: { label: 'Set 3 · 80 kg × 8' } });
    expect(s.next).toBe('Set 3 · 80 kg × 8');
  });
  test('left out when not resting or empty', () => {
    expect(LA.buildActivityState({ timer, rest: null, workout: null, next: { label: 'x' } }).next).toBeUndefined();
    expect(LA.buildActivityState({ timer, rest: { endTimeMs: 5000, totalSeconds: 90 }, workout: null, next: null }).next).toBeUndefined();
  });
});

describe('rest banner', () => {
  const { JSDOM } = require('jsdom');
  const store = {};
  beforeAll(() => {
    const dom = new JSDOM(`<!DOCTYPE html><div id="restBanner">
      <span class="rest-banner-next">Next · <span id="restBannerNext"></span></span>
      <span class="rest-banner-next rest-banner-next--full" hidden>Next · <span id="restBannerNextFull"></span></span>
    </div>`);
    globalThis.document = dom.window.document;
    globalThis.CustomEvent = dom.window.CustomEvent;
    globalThis.localStorage = {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    };
    globalThis.currentUser = 'u1';
    jest.useFakeTimers();
  });
  afterAll(() => { jest.useRealTimers(); delete globalThis.currentUser; });

  test('ticking set 2 of 3 writes "Next · Set 3 · …" and shows the line', () => {
    store.workouts_u1 = JSON.stringify([{
      date: '2026-12-21', title: 'Push', metadata: { source: 'program', planned: true },
      log: [e('Bench', [[80, 8, true], [80, 8], [80, 8]], { repRange: '8-10' })],
    }]);
    sc.completeSet(0, 0, 1, true);
    const full = document.getElementById('restBannerNextFull');
    expect(full.textContent).toBe('Set 3 · 80 kg × 8–10');
    expect(full.closest('.rest-banner-next').hidden).toBe(false);
    expect(document.getElementById('restBannerNext').textContent).toBe('Set 3 · 80 kg × 8–10');
    expect(JSON.parse(store.tl_rest_next_v1).label).toBe('Set 3 · 80 kg × 8–10');
  });

  test('an empty label hides the line', () => {
    sc.setRestNext('');
    const full = document.getElementById('restBannerNextFull');
    expect(full.closest('.rest-banner-next').hidden).toBe(true);
    expect(store.tl_rest_next_v1).toBeUndefined();
  });
});
