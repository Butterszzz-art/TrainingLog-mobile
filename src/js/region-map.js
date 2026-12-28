/* Region map: a front and back body with weekly sets per muscle region.
 *
 *   RegionMap.render({ chest_upper: 6, lats: 12, … }) → HTML string
 *   RegionMap.fromMuscles(muscles) → that object, from RegionalVolume.muscleBreakdown()
 *
 * The drawing is region-map-shapes.js, one path per region of
 * regionalVolume.js; borders inside a muscle are approximate. The colour is only "how many sets", from
 * none to 10+; it doesn't judge what is enough. Tapping a region names it
 * and its sets under the figure. Styles: css/region-map.css. Used in
 * Insights, the program audits and the free audit page.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const api = factory(
    () => (node ? require('../../regionalVolume.js') : root.RegionalVolume),
    () => (node ? require('./region-map-shapes.js') : root.RegionMapShapes)
  );
  if (node) module.exports = api;
  if (root) {
    root.RegionMap = api;
    if (root.document) root.document.addEventListener('click', api.onClick);
  }
})(typeof window !== 'undefined' ? window : null, function (regional, shapes) {
  'use strict';

  const LEVELS = [
    { id: 'none', min: 0, label: '0' }, { id: 'low', min: 1, label: '1–3' },
    { id: 'mid', min: 4, label: '4–9' }, { id: 'high', min: 10, label: '10+' },
  ];

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => String(Math.round((n || 0) * 10) / 10);
  function levelOf(sets) {
    const n = Math.round((Number(sets) || 0) * 10) / 10;
    return LEVELS.filter(l => n >= l.min).pop().id;
  }

  function labels() {
    const out = {};
    regional().MUSCLE_REGIONS.forEach(m => m.regions.forEach(r => { out[r.id] = m.regions.length > 1 && r.label.toLowerCase().includes('head') ? m.label + ': ' + r.label.toLowerCase() : r.label; }));
    return out;
  }

  function figure(side, sets, names, title) {
    const zone = id => {
      const text = `${names[id]}: ${num(sets[id])} set${num(sets[id]) === '1' ? '' : 's'}`;
      return `<path class="rm-zone rm-zone--${levelOf(sets[id])}" data-rm="${esc(id)}" data-rm-text="${esc(text)}" d="${side.zones[id]}"><title>${esc(text)}</title></path>`;
    };
    return `<figure class="rm-fig"><svg viewBox="${side.viewBox}" aria-hidden="true" focusable="false"><path class="rm-body" d="${side.body}"/>`
      + Object.keys(side.zones).map(zone).join('')
      + `</svg><figcaption>${title}</figcaption></figure>`;
  }

  /** `sets`: { regionId: weekly sets }. The same numbers should be listed as text nearby. */
  function render(sets) {
    const s = sets || {};
    const names = labels();
    return `<div class="rm"><div class="rm-figs">${figure(shapes().front, s, names, 'Front')}${figure(shapes().back, s, names, 'Back')}</div>`
      + '<p class="rm-readout" aria-live="polite">Tap a region for its sets.</p>'
      + `<div class="rm-legend"><span>Sets a week</span>${LEVELS.map(l => `<span class="rm-key"><i class="rm-swatch rm-swatch--${l.id}"></i>${l.label}</span>`).join('')}</div></div>`;
  }

  function fromMuscles(muscles) {
    const out = {};
    (muscles || []).forEach(m => m.regions.forEach(r => { out[r.id] = r.sets; }));
    return out;
  }

  function onClick(e) {
    const zone = e.target && e.target.closest ? e.target.closest('[data-rm]') : null;
    const map = zone && zone.closest('.rm');
    if (!map) return;
    map.querySelectorAll('[data-rm]').forEach(z => z.classList.toggle('is-active', z.dataset.rm === zone.dataset.rm));
    map.querySelector('.rm-readout').textContent = zone.dataset.rmText;
  }

  return { render, fromMuscles, levelOf, onClick };
});
