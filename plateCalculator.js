(function (global, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(global || globalThis);
  } else {
    const api = factory(global || globalThis);
    if (global) {
      global.PlateCalculator = api;
      global.calculatePlateCombination = api.calculatePlateCombination;
      global.openPlateCalculator = api.openPlateCalculator;
    }
  }
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this, function (global) {
  const PREFS_KEY = 'plateCalculatorPrefs_v1';
  // lb plates are kept apart so switching units never overwrites the kg set.
  const PREFS_KEY_LB = 'plateCalculatorPrefs_lb_v1';
  const DEFAULT_BAR_WEIGHT = 20;
  const DEFAULT_BAR_WEIGHT_LB = 45;
  // `count` is SINGLE plates (calculatePlateCombination uses floor(count / 2)
  // pairs). The form shows and edits pairs.
  const DEFAULT_PLATES = [
    { size: 25, count: 2 },
    { size: 20, count: 2 },
    { size: 15, count: 2 },
    { size: 10, count: 2 },
    { size: 5, count: 2 },
    { size: 2.5, count: 2 },
    { size: 1.25, count: 2 }
  ];
  const DEFAULT_PLATES_LB = [
    { size: 45, count: 2 },
    { size: 35, count: 2 },
    { size: 25, count: 2 },
    { size: 10, count: 2 },
    { size: 5, count: 2 },
    { size: 2.5, count: 2 }
  ];
  const MODES = ['forward', 'reverse'];

  // Standard Eleiko / IPF competition-disc colors (kg). Shared with the
  // Powerlifting tab's plate visualizer (index.html) so both calculators
  // render the exact same color for a given plate size.
  const PLATE_COLORS_KG = {
    25:   { bg: '#d32f2f', fg: '#fff' },     // red
    20:   { bg: '#1565c0', fg: '#fff' },     // blue
    15:   { bg: '#fbc02d', fg: '#2b2200' },  // yellow
    10:   { bg: '#2e7d32', fg: '#fff' },     // green
    5:    { bg: '#f5f5f5', fg: '#333' },     // white
    2.5:  { bg: '#1a1a1a', fg: '#fff' },     // black
    1.25: { bg: '#c7ccd1', fg: '#2a2a2a' }   // chrome/silver
  };
  // lb plates take the colour of the nearest kg plate.
  const LB_TO_KG_COLOR = { 45: 20, 35: 15, 25: 10, 10: 5, 5: 2.5, 2.5: 1.25 };
  // Drawn plate height, % of the tallest (25 / 20 kg, 45 lb).
  const HEIGHT_KG = { 25: 100, 20: 100, 15: 88, 10: 76, 5: 58, 2.5: 46, 1.25: 38 };

  let activeSetIndex = null;
  let activeInput = null;
  let activeSetNumber = null;
  let activeUnit = 'kg';
  let activeMode = 'forward';
  let lastResult = null;
  let reverseStack = [];
  let debounceTimer = null;

  function parseNumber(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function _unit(u) {
    return u === 'lb' ? 'lb' : 'kg';
  }

  function defaultsFor(unit) {
    const lb = _unit(unit) === 'lb';
    return {
      barWeight: lb ? DEFAULT_BAR_WEIGHT_LB : DEFAULT_BAR_WEIGHT,
      plates: (lb ? DEFAULT_PLATES_LB : DEFAULT_PLATES).map((p) => ({ ...p })),
      mode: 'forward'
    };
  }

  /** Saved plates and bar for a unit ('kg' default, 'lb' kept separately). */
  function loadPrefs(unit = 'kg') {
    const u = _unit(unit);
    const defaults = defaultsFor(u);
    try {
      const raw = global.localStorage?.getItem(u === 'lb' ? PREFS_KEY_LB : PREFS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const plateMap = new Map();
      defaults.plates.forEach((p) => plateMap.set(p.size, { ...p }));
      if (Array.isArray(parsed?.plates)) {
        parsed.plates.forEach((p) => {
          const size = parseNumber(p?.size, NaN);
          if (!Number.isFinite(size) || size <= 0) return;
          plateMap.set(size, {
            size,
            count: Math.max(0, Math.floor(parseNumber(p?.count, 0)))
          });
        });
      }
      return {
        barWeight: parseNumber(parsed?.barWeight, defaults.barWeight),
        plates: Array.from(plateMap.values()).sort((a, b) => b.size - a.size),
        mode: MODES.includes(parsed?.mode) ? parsed.mode : 'forward'
      };
    } catch (error) {
      console.warn('Unable to load plate calculator preferences', error);
      return defaults;
    }
  }

  function savePrefs(prefs, unit = 'kg') {
    try {
      global.localStorage?.setItem(_unit(unit) === 'lb' ? PREFS_KEY_LB : PREFS_KEY, JSON.stringify(prefs));
    } catch (error) {
      console.warn('Unable to save plate calculator preferences', error);
    }
  }

  // ── Pairs in the form ↔ single plates in storage ─────────────────

  /** What the form shows for a stored count: whole pairs. */
  function pairsFromCount(count) {
    return Math.max(0, Math.floor(parseNumber(count, 0) / 2));
  }

  /** What's stored for pairs typed in the form: single plates. */
  function countFromPairs(pairs) {
    return Math.max(0, Math.floor(parseNumber(pairs, 0))) * 2;
  }

  function calculatePlateCombination(targetWeight, barWeight, plates) {
    const target = parseNumber(targetWeight, NaN);
    const bar = parseNumber(barWeight, NaN);
    const normalizedPlates = Array.isArray(plates)
      ? plates
          .map((p) => ({
            size: parseNumber(p?.size, 0),
            count: Math.max(0, Math.floor(parseNumber(p?.count, 0)))
          }))
          .filter((p) => p.size > 0 && p.count > 0)
          .sort((a, b) => b.size - a.size)
      : [];

    if (!Number.isFinite(target) || !Number.isFinite(bar) || target <= 0 || bar < 0) {
      return {
        success: false,
        message: 'Please provide valid target and barbell weights.',
        combination: [],
        achievedWeight: bar
      };
    }

    const perSide = (target - bar) / 2;
    if (perSide < 0) {
      return {
        success: false,
        message: 'Target weight must be at least the barbell weight.',
        combination: [],
        achievedWeight: bar
      };
    }

    const scale = 100;
    const targetUnits = Math.round(perSide * scale);
    let states = new Map([[0, new Array(normalizedPlates.length).fill(0)]]);

    normalizedPlates.forEach((plate, idx) => {
      const pairsAvailable = Math.floor(plate.count / 2);
      if (pairsAvailable <= 0) return;
      const plateUnits = Math.round(plate.size * scale);
      const nextStates = new Map(states);

      states.forEach((combo, sum) => {
        for (let pairCount = 1; pairCount <= pairsAvailable; pairCount += 1) {
          const nextSum = sum + pairCount * plateUnits;
          if (nextSum > targetUnits) break;
          if (!nextStates.has(nextSum)) {
            const nextCombo = combo.slice();
            nextCombo[idx] += pairCount;
            nextStates.set(nextSum, nextCombo);
          }
        }
      });

      states = nextStates;
    });

    const possibleSums = Array.from(states.keys()).sort((a, b) => b - a);
    const bestSum = possibleSums.find((sum) => sum <= targetUnits) ?? 0;
    const bestCombo = states.get(bestSum) || new Array(normalizedPlates.length).fill(0);
    const combination = normalizedPlates
      .map((plate, idx) => ({ size: plate.size, pairs: bestCombo[idx] || 0 }))
      .filter((item) => item.pairs > 0);

    const achievedPerSide = bestSum / scale;
    const achievedWeight = bar + achievedPerSide * 2;
    const diff = Math.abs(target - achievedWeight);

    return {
      success: diff < 0.001,
      message:
        diff < 0.001
          ? 'Exact match found.'
          : `Exact match unavailable. Closest achievable weight is ${achievedWeight.toFixed(2)}.`,
      combination,
      achievedWeight,
      remainingWeight: Math.max(0, target - achievedWeight)
    };
  }

  function _round2(n) {
    return Math.round(n * 100) / 100;
  }

  /**
   * The load to put on the bar: biggest plates first (what lifters load and
   * fewest plates to change) when that hits the target exactly, else the
   * closest from calculatePlateCombination.
   */
  function bestLoad(targetWeight, barWeight, plates) {
    const result = calculatePlateCombination(targetWeight, barWeight, plates);
    const target = parseNumber(targetWeight, NaN);
    const bar = parseNumber(barWeight, NaN);
    if (!Number.isFinite(target) || !Number.isFinite(bar) || target < bar) return result;
    let left = Math.round(((target - bar) / 2) * 100);
    const combination = [];
    (Array.isArray(plates) ? plates : [])
      .map((p) => ({ size: parseNumber(p?.size, 0), pairs: pairsFromCount(p?.count) }))
      .filter((p) => p.size > 0 && p.pairs > 0)
      .sort((a, b) => b.size - a.size)
      .forEach((p) => {
        const units = Math.round(p.size * 100);
        const use = Math.min(p.pairs, Math.floor(left / units));
        if (use > 0) { combination.push({ size: p.size, pairs: use }); left -= use * units; }
      });
    if (left !== 0) return result;
    return Object.assign({}, result, {
      success: true,
      message: 'Exact match found.',
      combination,
      achievedWeight: target,
      remainingWeight: 0
    });
  }

  /** "2 × 25 + 10" — plates on one side, biggest first. */
  function formatPerSide(combination) {
    return (combination || [])
      .slice()
      .sort((a, b) => b.size - a.size)
      .map((c) => (c.pairs > 1 ? `${c.pairs} × ${_fmt(c.size)}` : _fmt(c.size)))
      .join(' + ');
  }

  function _fmt(n) {
    return String(_round2(parseNumber(n, 0)));
  }

  /**
   * The readout for a result: { perSide, summary, closest } where closest is
   * "Closest: 137.5 kg (2.5 kg short)" when there's no exact match.
   */
  function describeResult(result, barWeight, unit = 'kg') {
    const u = _unit(unit);
    // Invalid input (no target, below the bar) carries no remainingWeight.
    if (!result || result.remainingWeight === undefined) {
      return { perSide: '', summary: result ? result.message : '', closest: '' };
    }
    const bar = parseNumber(barWeight, 0);
    const perSideKg = _round2((result.achievedWeight - bar) / 2);
    const perSide = result.combination.length ? `Per side: ${formatPerSide(result.combination)}` : 'Per side: nothing — just the bar';
    const summary = `${_fmt(bar)} ${u} bar + ${_fmt(perSideKg)} ${u} per side`;
    const short = _round2(parseNumber(result.remainingWeight, 0));
    const closest = result.success ? '' : `Closest: ${_fmt(result.achievedWeight)} ${u} (${_fmt(short)} ${u} short)`;
    return { perSide, summary, closest };
  }

  /** Reverse mode: the bar plus one of each tapped plate on both sides. */
  function reverseTotal(barWeight, stack) {
    const perSide = (stack || []).reduce((sum, size) => sum + parseNumber(size, 0), 0);
    return _round2(parseNumber(barWeight, 0) + perSide * 2);
  }

  /** Tapped plates → [{ size, pairs }] (biggest first). */
  function stackToCombination(stack) {
    const counts = new Map();
    (stack || []).forEach((size) => counts.set(size, (counts.get(size) || 0) + 1));
    return Array.from(counts, ([size, pairs]) => ({ size, pairs })).sort((a, b) => b.size - a.size);
  }

  function colorFor(size, unit = 'kg') {
    const key = _unit(unit) === 'lb' ? LB_TO_KG_COLOR[size] : size;
    return PLATE_COLORS_KG[key] || { bg: '#5f6b65', fg: '#fff' };
  }

  function heightFor(size, unit = 'kg') {
    const key = _unit(unit) === 'lb' ? LB_TO_KG_COLOR[size] : size;
    if (HEIGHT_KG[key]) return HEIGHT_KG[key];
    return Math.max(34, Math.min(100, 30 + parseNumber(size, 0) * 2.8));
  }

  // ── Dialog ───────────────────────────────────────────────────────

  function _doc() {
    return global.document || null;
  }

  function _el(id) {
    return _doc()?.getElementById(id) || null;
  }

  function ensureModal() {
    const doc = _doc();
    if (!doc) return null;
    let modal = doc.getElementById('plateCalcModal');
    if (modal) return modal;

    modal = doc.createElement('dialog');
    modal.id = 'plateCalcModal';
    modal.className = 'plate-calc-modal';
    modal.innerHTML = `
      <form method="dialog" id="plateCalcForm">
        <div class="plate-calc-header">
          <span class="pod-kicker">Plate Calculator</span>
        </div>
        <div class="plate-calc-mode" role="group" aria-label="Mode">
          <button type="button" class="plate-calc-mode-btn" data-plate-mode="forward" aria-pressed="true">Weight → plates</button>
          <button type="button" class="plate-calc-mode-btn" data-plate-mode="reverse" aria-pressed="false">Plates → weight</button>
        </div>
        <div class="plate-calc-inputs">
          <div class="plate-calc-field plate-calc-field--target" data-forward-only>
            <span id="plateCalcTargetLabel">Target weight</span>
            <div class="plate-calc-stepper">
              <button type="button" class="plate-calc-step" id="plateCalcMinus" aria-label="Less weight">−</button>
              <input type="number" step="0.25" inputmode="decimal" id="plateCalcTarget" aria-labelledby="plateCalcTargetLabel" />
              <button type="button" class="plate-calc-step" id="plateCalcPlus" aria-label="More weight">+</button>
            </div>
          </div>
          <label class="plate-calc-field">
            <span>Barbell weight</span>
            <input type="number" step="0.25" inputmode="decimal" id="plateCalcBarWeight" />
          </label>
        </div>
        <div id="plateCalcPlates" class="plate-calc-plates" data-forward-only></div>
        <div id="plateCalcPicker" class="plate-calc-picker" data-reverse-only hidden></div>
        <div class="plate-calc-reverse-actions" data-reverse-only hidden>
          <button type="button" id="plateCalcUndo" class="plate-calc-btn-secondary">Undo</button>
          <button type="button" id="plateCalcClear" class="plate-calc-btn-secondary">Clear</button>
        </div>
        <div id="plateCalcResult" class="plate-calc-result" aria-live="polite"></div>
        <div id="plateCalcBar" class="plate-calc-bar" aria-hidden="true"></div>
        <div class="plate-calc-actions">
          <button type="button" id="plateCalcClose" class="plate-calc-btn-secondary">Close</button>
          <button type="button" id="plateCalcApply">Apply</button>
        </div>
      </form>
    `;

    doc.body.appendChild(modal);

    modal.querySelector('#plateCalcClose')?.addEventListener('click', () => modal.close());
    modal.querySelector('#plateCalcApply')?.addEventListener('click', () => applyCalculationToSet());
    modal.querySelector('#plateCalcMinus')?.addEventListener('click', () => stepTarget(-1));
    modal.querySelector('#plateCalcPlus')?.addEventListener('click', () => stepTarget(1));
    modal.querySelector('#plateCalcUndo')?.addEventListener('click', () => { reverseStack.pop(); refresh(); });
    modal.querySelector('#plateCalcClear')?.addEventListener('click', () => { reverseStack = []; refresh(); });
    modal.querySelectorAll('[data-plate-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.getAttribute('data-plate-mode')));
    });
    modal.addEventListener('click', (event) => {
      const plate = event.target && event.target.closest ? event.target.closest('[data-pick-size]') : null;
      if (!plate) return;
      reverseStack.push(parseNumber(plate.getAttribute('data-pick-size'), 0));
      refresh();
    });
    // Live: every change recalculates (debounced) — no Calculate button.
    modal.addEventListener('input', (event) => {
      const t = event.target;
      if (!t) return;
      if (t.matches('[data-plate-size]') || t.id === 'plateCalcBarWeight') persistFormPreferences();
      if (t.matches('[data-plate-size]') || t.id === 'plateCalcBarWeight' || t.id === 'plateCalcTarget') scheduleRefresh();
    });

    return modal;
  }

  function renderPlates(plates) {
    const container = _el('plateCalcPlates');
    if (!container) return;
    container.innerHTML = '';

    plates.forEach((plate) => {
      const row = _doc().createElement('div');
      row.className = 'plate-calc-row';

      const swatch = _doc().createElement('span');
      swatch.className = 'plate-calc-swatch';
      const colorDef = colorFor(plate.size, activeUnit);
      swatch.style.background = colorDef.bg;
      swatch.style.color = colorDef.fg;
      swatch.textContent = String(plate.size);

      const label = _doc().createElement('span');
      label.className = 'plate-calc-row-label';
      label.textContent = `${plate.size} ${activeUnit} · pairs`;

      const input = _doc().createElement('input');
      input.type = 'number';
      input.min = '0';
      input.step = '1';
      input.inputMode = 'numeric';
      input.value = String(pairsFromCount(plate.count));
      input.setAttribute('data-plate-size', String(plate.size));
      input.setAttribute('aria-label', `${plate.size} ${activeUnit} plates, pairs`);
      input.className = 'plate-calc-count-input';

      row.appendChild(swatch);
      row.appendChild(label);
      row.appendChild(input);
      container.appendChild(row);
    });
  }

  function renderPicker(plates) {
    const container = _el('plateCalcPicker');
    if (!container) return;
    const counts = new Map();
    reverseStack.forEach((s) => counts.set(s, (counts.get(s) || 0) + 1));
    container.innerHTML = plates.map((p) => {
      const c = colorFor(p.size, activeUnit);
      const n = counts.get(p.size) || 0;
      return `<button type="button" class="plate-calc-pick" data-pick-size="${p.size}" aria-label="Add ${p.size} ${activeUnit} each side${n ? `, ${n} on` : ''}">
          <span class="plate-calc-pick-bar" style="background:${c.bg}"></span>
          <span class="plate-calc-pick-size">${p.size}</span>
          ${n ? `<span class="plate-calc-pick-badge">×${n}</span>` : ''}
        </button>`;
    }).join('');
  }

  /** The barbell with `combination` on both sleeves, biggest plate at the collar. */
  function renderBar(combination) {
    const el = _el('plateCalcBar');
    if (!el) return;
    const plates = [];
    (combination || []).slice().sort((a, b) => b.size - a.size).forEach((c) => {
      for (let i = 0; i < c.pairs; i++) plates.push(c.size);
    });
    const plate = (size) => {
      const c = colorFor(size, activeUnit);
      return `<span class="pc-plate" style="height:${heightFor(size, activeUnit)}%;background:${c.bg};color:${c.fg}"></span>`;
    };
    // Left sleeve reads outward → collar, so it's the right sleeve reversed.
    el.innerHTML = `
      <span class="pc-sleeve pc-sleeve--left">${plates.slice().reverse().map(plate).join('')}</span>
      <span class="pc-collar"></span><span class="pc-shaft"></span><span class="pc-collar"></span>
      <span class="pc-sleeve pc-sleeve--right">${plates.map(plate).join('')}</span>`;
  }

  function readPlatesFromForm() {
    const inputs = Array.from(_doc()?.querySelectorAll('#plateCalcPlates input[data-plate-size]') || []);
    return inputs
      .map((input) => ({
        size: parseNumber(input.getAttribute('data-plate-size'), 0),
        count: countFromPairs(input.value)
      }))
      .filter((p) => p.size > 0)
      .sort((a, b) => b.size - a.size);
  }

  function _barWeight() {
    return parseNumber(_el('plateCalcBarWeight')?.value, defaultsFor(activeUnit).barWeight);
  }

  function persistFormPreferences() {
    savePrefs({ barWeight: _barWeight(), plates: readPlatesFromForm(), mode: activeMode }, activeUnit);
  }

  function scheduleRefresh() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(refresh, 80);
  }

  function stepTarget(direction) {
    const input = _el('plateCalcTarget');
    if (!input) return;
    const step = activeUnit === 'lb' ? 5 : 2.5;
    const now = parseNumber(input.value, _barWeight());
    input.value = String(Math.max(0, _round2(now + direction * step)));
    refresh();
  }

  function setMode(mode) {
    activeMode = MODES.includes(mode) ? mode : 'forward';
    const modal = _el('plateCalcModal');
    if (modal) {
      modal.querySelectorAll('[data-plate-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-plate-mode') === activeMode)));
      modal.querySelectorAll('[data-forward-only]').forEach((n) => { n.hidden = activeMode !== 'forward'; });
      modal.querySelectorAll('[data-reverse-only]').forEach((n) => { n.hidden = activeMode !== 'reverse'; });
    }
    if (_el('plateCalcPlates')) persistFormPreferences();
    refresh();
  }

  function _applyLabel() {
    const btn = _el('plateCalcApply');
    if (!btn) return;
    const total = lastResult ? _fmt(lastResult.achievedWeight) : '';
    const target = activeInput || (activeSetIndex != null ? _el(`weight_${activeSetIndex}`) : null);
    const n = activeSetNumber || (activeSetIndex != null ? activeSetIndex + 1 : null);
    btn.textContent = total && n ? `Use ${total} ${activeUnit} for Set ${n}` : total ? `Use ${total} ${activeUnit}` : 'Apply';
    btn.disabled = !lastResult || !target;
  }

  function _paintResult(desc) {
    const resultEl = _el('plateCalcResult');
    if (!resultEl) return;
    resultEl.innerHTML = '';
    [['perSide', 'plate-calc-result-line plate-calc-perside'], ['summary', 'plate-calc-result-line plate-calc-summary'], ['closest', 'plate-calc-result-line plate-calc-closest']]
      .forEach(([key, cls]) => {
        if (!desc[key]) return;
        const div = _doc().createElement('div');
        div.className = cls;
        div.textContent = desc[key];
        resultEl.appendChild(div);
      });
  }

  /** Recalculate and redraw for the current mode. Returns the result. */
  function refresh() {
    clearTimeout(debounceTimer);
    const bar = _barWeight();
    if (activeMode === 'reverse') {
      const plates = readPlatesFromForm().length ? readPlatesFromForm() : loadPrefs(activeUnit).plates;
      renderPicker(plates);
      const combination = stackToCombination(reverseStack);
      const total = reverseTotal(bar, reverseStack);
      lastResult = { success: true, combination, achievedWeight: total, remainingWeight: 0, message: '' };
      const perSide = _round2((total - bar) / 2);
      _paintResult({
        perSide: `Total: ${_fmt(total)} ${activeUnit}`,
        summary: combination.length ? `${_fmt(bar)} ${activeUnit} bar + ${_fmt(perSide)} ${activeUnit} per side (${formatPerSide(combination)})` : 'Tap plates to load each side',
        closest: ''
      });
      renderBar(combination);
      _applyLabel();
      return lastResult;
    }
    const target = parseNumber(_el('plateCalcTarget')?.value, NaN);
    if (!Number.isFinite(target) || target <= 0) {
      lastResult = null;
      _paintResult({ perSide: '', summary: 'Type a weight to see the plates.', closest: '' });
      renderBar([]);
      _applyLabel();
      return null;
    }
    const result = bestLoad(target, bar, readPlatesFromForm());
    const valid = result.remainingWeight !== undefined;
    lastResult = valid ? result : null;
    _paintResult(valid ? describeResult(result, bar, activeUnit) : { perSide: '', summary: result.message, closest: '' });
    renderBar(valid ? result.combination : []);
    _applyLabel();
    return result;
  }

  function runCalculation() {
    return refresh();
  }

  function applyCalculationToSet() {
    if (!lastResult) return;
    const targetInput = activeInput || (activeSetIndex != null ? _el(`weight_${activeSetIndex}`) : null);
    if (!targetInput) return;
    targetInput.value = String(Number(lastResult.achievedWeight.toFixed(2)));
    const Ev = global.Event || (_doc() && _doc().defaultView && _doc().defaultView.Event);
    if (Ev) {
      targetInput.dispatchEvent(new Ev('input', { bubbles: true }));
      // Set rows in a loaded session save on change (createSetRow).
      targetInput.dispatchEvent(new Ev('change', { bubbles: true }));
    }
    _el('plateCalcModal')?.close?.();
  }

  function _currentUnit(opts) {
    if (opts && opts.unit) return _unit(opts.unit);
    return _unit(_el('weightUnit')?.value);
  }

  /**
   * Open for set `setIndex`. `inputEl` is the weight box Apply writes to
   * (default #weight_{setIndex}); opts: { setNumber, unit }.
   */
  function openPlateCalculator(setIndex, inputEl, opts) {
    const o = opts || {};
    activeSetIndex = setIndex;
    activeInput = inputEl && typeof inputEl === 'object' ? inputEl : null;
    activeSetNumber = Number.isFinite(Number(o.setNumber)) && o.setNumber ? Number(o.setNumber) : null;
    activeUnit = _currentUnit(o);
    reverseStack = [];
    const modal = ensureModal();
    if (!modal) return;

    const prefs = loadPrefs(activeUnit);
    renderPlates(prefs.plates);

    const weightInput = activeInput || _el(`weight_${setIndex}`);
    const targetInput = _el('plateCalcTarget');
    const barInput = _el('plateCalcBarWeight');
    if (targetInput) targetInput.value = weightInput?.value || '';
    if (barInput) barInput.value = String(prefs.barWeight);
    lastResult = null;
    setMode(prefs.mode);

    if (typeof modal.showModal === 'function') {
      modal.showModal();
    } else {
      modal.setAttribute('open', 'open');
    }
  }

  if (global && global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', ensureModal);
    } else {
      ensureModal();
    }
  }

  return {
    calculatePlateCombination,
    openPlateCalculator,
    loadPrefs,
    savePrefs,
    PLATE_COLORS_KG,
    // Pure helpers (tests/plateCalculator.test.js)
    pairsFromCount,
    countFromPairs,
    bestLoad,
    formatPerSide,
    describeResult,
    reverseTotal,
    stackToCombination,
    colorFor,
    heightFor,
    defaultsFor,
    // Dialog internals, for tests
    refresh: runCalculation,
    setMode
  };
});
