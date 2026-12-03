const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '../src/js/workout-intelligence.js'), 'utf8');

function load() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://app.test/' });
  dom.window.eval(SRC);
  return dom.window.compareLastSessionSet;
}

describe('"Last time" card set comparison', () => {
  const compare = load();
  const set = (weight, reps) => ({ weight, reps });

  test('more weight for one rep fewer is progress, not a regression', () => {
    // 105 × 5 after 102.5 × 6: e1RM 122.5 vs 123, but the load went up.
    expect(compare(set(105, 5), set(102.5, 6))).toBe('up');
  });

  test('more weight that costs several reps is still a step back', () => {
    expect(compare(set(105, 3), set(102.5, 6))).toBe('down');
  });

  test('same weight compares reps; lighter weight is down', () => {
    expect(compare(set(100, 8), set(100, 7))).toBe('up');
    expect(compare(set(100, 7), set(100, 7))).toBe('same');
    expect(compare(set(100, 6), set(100, 7))).toBe('down');
    expect(compare(set(95, 9), set(100, 7))).toBe('down');
  });

  test('heavier with the same reps is up; nothing to compare is null', () => {
    expect(compare(set(105, 6), set(102.5, 6))).toBe('up');
    expect(compare(null, set(100, 5))).toBeNull();
  });
});
