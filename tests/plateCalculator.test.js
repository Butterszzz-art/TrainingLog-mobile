const { calculatePlateCombination } = require('../plateCalculator.js');

describe('calculatePlateCombination', () => {
  test('returns exact combination when achievable', () => {
    const result = calculatePlateCombination(100, 20, [
      { size: 20, count: 4 },
      { size: 10, count: 2 }
    ]);

    expect(result.success).toBe(true);
    expect(result.achievedWeight).toBe(100);
    expect(result.combination).toEqual([
      { size: 20, pairs: 2 }
    ]);
  });

  test('falls back to closest lower weight when exact is unavailable', () => {
    const result = calculatePlateCombination(103, 20, [
      { size: 20, count: 4 },
      { size: 1.25, count: 2 }
    ]);

    expect(result.success).toBe(false);
    expect(result.achievedWeight).toBe(102.5);
    expect(result.remainingWeight).toBeCloseTo(0.5, 5);
  });
});

const PC = require('../plateCalculator.js');

describe('pairs in the form ↔ single plates in storage', () => {
  test('count is single plates; the form shows whole pairs', () => {
    expect(PC.pairsFromCount(2)).toBe(1);
    expect(PC.pairsFromCount(5)).toBe(2);
    expect(PC.pairsFromCount(0)).toBe(0);
    expect(PC.countFromPairs(3)).toBe(6);
    expect(PC.countFromPairs('2')).toBe(4);
    expect(PC.countFromPairs(-1)).toBe(0);
  });

  test('3 pairs typed → all 3 pairs usable', () => {
    const plates = [{ size: 25, count: PC.countFromPairs(3) }];
    expect(PC.calculatePlateCombination(170, 20, plates).combination).toEqual([{ size: 25, pairs: 3 }]);
  });
});

describe('bestLoad and the readout', () => {
  const gym = [{ size: 25, count: 4 }, { size: 20, count: 2 }, { size: 15, count: 2 }, { size: 10, count: 2 }, { size: 5, count: 2 }];

  test('140 on a 20 kg bar → biggest plates first', () => {
    const r = PC.bestLoad(140, 20, gym);
    expect(r.success).toBe(true);
    expect(PC.describeResult(r, 20)).toEqual({ perSide: 'Per side: 2 × 25 + 10', summary: '20 kg bar + 60 kg per side', closest: '' });
  });

  test('no exact match → closest, and how far short', () => {
    const r = PC.bestLoad(140, 20, [{ size: 25, count: 4 }, { size: 5, count: 2 }, { size: 1.25, count: 2 }]);
    expect(r.success).toBe(false);
    expect(PC.describeResult(r, 20).closest).toBe('Closest: 132.5 kg (7.5 kg short)');
    const r2 = PC.bestLoad(140, 20, [{ size: 25, count: 4 }, { size: 5, count: 2 }, { size: 2.5, count: 2 }, { size: 1.25, count: 2 }]);
    expect(PC.describeResult(r2, 20).closest).toBe('Closest: 137.5 kg (2.5 kg short)');
  });

  test('invalid input → just the message', () => {
    expect(PC.describeResult(PC.bestLoad(10, 20, gym), 20)).toEqual({ perSide: '', summary: 'Target weight must be at least the barbell weight.', closest: '' });
  });

  test('formatPerSide', () => {
    expect(PC.formatPerSide([{ size: 10, pairs: 1 }, { size: 25, pairs: 2 }, { size: 1.25, pairs: 1 }])).toBe('2 × 25 + 10 + 1.25');
  });
});

describe('lb plates', () => {
  test('45 lb bar and 45/35/25/10/5/2.5 plates', () => {
    const d = PC.defaultsFor('lb');
    expect(d.barWeight).toBe(45);
    expect(d.plates.map(p => p.size)).toEqual([45, 35, 25, 10, 5, 2.5]);
    expect(PC.describeResult(PC.bestLoad(225, 45, [{ size: 45, count: 4 }]), 45, 'lb'))
      .toMatchObject({ perSide: 'Per side: 2 × 45', summary: '45 lb bar + 90 lb per side' });
  });

  test('colours from the nearest kg plate', () => {
    expect(PC.colorFor(45, 'lb')).toBe(PC.PLATE_COLORS_KG[20]);
    expect(PC.colorFor(25, 'lb')).toBe(PC.PLATE_COLORS_KG[10]);
    expect(PC.colorFor(25, 'kg')).toBe(PC.PLATE_COLORS_KG[25]);
  });

  test('kept apart from the kg prefs', () => {
    const store = {};
    globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
    PC.savePrefs({ barWeight: 35, plates: [{ size: 45, count: 6 }] }, 'lb');
    expect(PC.loadPrefs('kg').barWeight).toBe(20);
    expect(PC.loadPrefs('lb').barWeight).toBe(35);
    expect(PC.loadPrefs('lb').plates.find(p => p.size === 45).count).toBe(6);
    delete globalThis.localStorage;
  });
});

describe('reverse mode totals', () => {
  test('25, 10, 5 on a 20 kg bar → 100 kg', () => {
    expect(PC.reverseTotal(20, [25, 10, 5])).toBe(100);
    expect(PC.stackToCombination([25, 10, 25])).toEqual([{ size: 25, pairs: 2 }, { size: 10, pairs: 1 }]);
    expect(PC.reverseTotal(45, [])).toBe(45);
  });
});

describe('plate size drawing', () => {
  test('25/20 tallest, 1.25 smallest', () => {
    expect(PC.heightFor(25)).toBe(PC.heightFor(20));
    expect(PC.heightFor(1.25)).toBeLessThan(PC.heightFor(2.5));
    expect(PC.heightFor(45, 'lb')).toBe(100);
  });
});

describe('dialog', () => {
  const { JSDOM } = require('jsdom');
  let D;
  let win;
  beforeEach(() => {
    jest.useFakeTimers();
    const dom = new JSDOM('<!DOCTYPE html><body><select id="weightUnit"><option value="kg" selected>kg</option><option value="lb">lb</option></select><input id="weight_0" value="140"><input id="rowWeight" value=""></body>', { url: 'https://app.test/' });
    win = dom.window;
    win.localStorage.setItem('plateCalculatorPrefs_v1', JSON.stringify({ barWeight: 20, plates: [{ size: 25, count: 2 }, { size: 10, count: 2 }] }));
    globalThis.window = win;
    jest.isolateModules(() => { D = require('../plateCalculator.js'); });
    delete globalThis.window;
  });
  afterEach(() => jest.useRealTimers());

  const $ = id => win.document.getElementById(id);
  const pairsInput = size => win.document.querySelector(`#plateCalcPlates input[data-plate-size="${size}"]`);

  test('saved count 2 shows as 1 pair; typing 3 pairs saves 6 plates and all 3 are used', () => {
    D.openPlateCalculator(0);
    expect(pairsInput(25).value).toBe('1');
    expect(win.document.querySelector('.plate-calc-row-label').textContent).toBe('25 kg · pairs');
    pairsInput(25).value = '3';
    pairsInput(25).dispatchEvent(new win.Event('input', { bubbles: true }));
    const saved = JSON.parse(win.localStorage.getItem('plateCalculatorPrefs_v1'));
    expect(saved.plates.find(p => p.size === 25).count).toBe(6);
    $('plateCalcTarget').value = '170';
    $('plateCalcTarget').dispatchEvent(new win.Event('input', { bubbles: true }));
    jest.advanceTimersByTime(80);
    expect($('plateCalcResult').textContent).toContain('Per side: 3 × 25');
  });

  test('live result with no Calculate button, and the barbell drawn', () => {
    D.openPlateCalculator(0);
    pairsInput(25).value = '2';
    pairsInput(25).dispatchEvent(new win.Event('input', { bubbles: true }));
    jest.advanceTimersByTime(80);
    expect($('plateCalcRun')).toBeNull();
    expect($('plateCalcResult').textContent).toContain('Per side: 2 × 25 + 10');
    expect($('plateCalcResult').textContent).toContain('20 kg bar + 60 kg per side');
    expect(win.document.querySelectorAll('#plateCalcBar .pc-sleeve--right .pc-plate').length).toBe(3);
    expect($('plateCalcBar').getAttribute('aria-hidden')).toBe('true');
    $('plateCalcPlus').click();
    expect($('plateCalcTarget').value).toBe('142.5');
    // The default 1.25 kg pair is merged into saved prefs.
    expect($('plateCalcResult').textContent).toContain('Per side: 2 × 25 + 10 + 1.25');
    pairsInput(1.25).value = '0';
    pairsInput(1.25).dispatchEvent(new win.Event('input', { bubbles: true }));
    jest.advanceTimersByTime(80);
    expect($('plateCalcResult').textContent).toContain('Closest: 140 kg (2.5 kg short)');
  });

  test('Apply writes to the given box and fires input and change', () => {
    const box = $('rowWeight');
    const seen = [];
    box.addEventListener('input', () => seen.push('input'));
    box.addEventListener('change', () => seen.push('change'));
    box.value = '70';
    D.openPlateCalculator(2, box, { setNumber: 3 });
    expect($('plateCalcApply').textContent).toBe('Use 70 kg for Set 3');
    $('plateCalcApply').click();
    expect(box.value).toBe('70');
    expect(seen).toEqual(['input', 'change']);
  });

  test('quick-log rows: Set n from the index, #weight_{i}', () => {
    D.openPlateCalculator(0);
    expect($('plateCalcApply').textContent).toMatch(/for Set 1$/);
  });

  test('reverse mode: 25, 10, 5 → 100 kg; undo and clear; mode remembered', () => {
    win.localStorage.setItem('plateCalculatorPrefs_v1', JSON.stringify({ barWeight: 20, plates: [{ size: 25, count: 2 }, { size: 10, count: 2 }, { size: 5, count: 2 }] }));
    D.openPlateCalculator(0);
    win.document.querySelector('[data-plate-mode="reverse"]').click();
    const tap = size => win.document.querySelector(`[data-pick-size="${size}"]`).click();
    tap(25); tap(10); tap(5);
    expect($('plateCalcResult').textContent).toContain('Total: 100 kg');
    tap(5);
    expect(win.document.querySelector('[data-pick-size="5"] .plate-calc-pick-badge').textContent).toBe('×2');
    $('plateCalcUndo').click();
    expect($('plateCalcResult').textContent).toContain('Total: 100 kg');
    $('plateCalcClear').click();
    expect($('plateCalcResult').textContent).toContain('Total: 20 kg');
    expect(JSON.parse(win.localStorage.getItem('plateCalculatorPrefs_v1')).mode).toBe('reverse');
    D.openPlateCalculator(0);
    expect(win.document.querySelector('[data-plate-mode="reverse"]').getAttribute('aria-pressed')).toBe('true');
  });

  test('lb unit: 45 lb bar, lb plates, own prefs', () => {
    $('weightUnit').value = 'lb';
    D.openPlateCalculator(0);
    expect($('plateCalcBarWeight').value).toBe('45');
    expect(pairsInput(45)).not.toBeNull();
    expect(pairsInput(1.25)).toBeNull();
    $('plateCalcMinus').click();
    expect($('plateCalcTarget').value).toBe('135');
  });
});
