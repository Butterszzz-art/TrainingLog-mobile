/* Region map: a front and back body with weekly sets per muscle region.
 *
 *   RegionMap.render({ chest_upper: 6, lats: 12, … }) → HTML string
 *   RegionMap.fromMuscles(muscles) → that object, from RegionalVolume.muscleBreakdown()
 *
 * The shapes follow the Recovery Map's figure (index.html), split into the
 * regions of regionalVolume.js. The colour is only "how many sets", from
 * none to 10+; it doesn't judge what is enough. Tapping a region names it
 * and its sets under the figure. Styles: css/region-map.css. Used in
 * Insights, the program audits and the free audit page.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const api = factory(() => (node ? require('../../regionalVolume.js') : root.RegionalVolume));
  if (node) module.exports = api;
  if (root) {
    root.RegionMap = api;
    if (root.document) root.document.addEventListener('click', api.onClick);
  }
})(typeof window !== 'undefined' ? window : null, function (regional) {
  'use strict';

  // [x, y, width, height, corner radius]; `both` is mirrored to the other side.
  const FRONT = {
    both: {
      delt_side: [[38, 58, 14, 32, 7]],
      delt_front: [[53, 58, 18, 30, 8]],
      chest_upper: [[74, 66, 35, 17, 7]],
      chest_mid: [[74, 85, 35, 20, 5]],
      chest_lower: [[76, 107, 33, 14, 7]],
      biceps_long: [[29, 92, 11, 32, 5]],
      biceps_short: [[41, 92, 11, 32, 5]],
      brachialis: [[30, 126, 21, 15, 6]],
      forearms: [[24, 144, 22, 64, 11]],
      obliques: [[74, 126, 12, 54, 6]],
      vasti: [[60, 206, 11, 106, 5], [87, 236, 10, 76, 5]],
      rectus_femoris: [[73, 206, 12, 106, 6]],
      adductors: [[98, 212, 11, 66, 5]],
    },
    mid: { abs_rectus: [[88, 126, 44, 54, 10]] },
  };
  const BACK = {
    both: {
      delt_side: [[38, 58, 14, 32, 7]],
      delt_rear: [[53, 58, 18, 30, 8]],
      triceps_lateral: [[29, 92, 11, 48, 5]],
      triceps_long: [[41, 92, 11, 48, 5]],
      forearms: [[24, 144, 22, 64, 11]],
      lats: [[72, 100, 24, 60, 11]],
      glute_upper: [[72, 184, 37, 18, 8]],
      glute_lower: [[72, 204, 37, 26, 10]],
      hams_bf: [[64, 234, 15, 50, 7]],
      hams_short: [[64, 286, 15, 28, 7]],
      hams_semis: [[82, 234, 18, 80, 8]],
      gastrocs: [[66, 328, 28, 44, 11]],
      soleus: [[69, 375, 22, 35, 8]],
    },
    mid: {
      traps_upper: [[84, 56, 52, 18, 8]],
      upper_back: [[74, 76, 72, 22, 8]],
      erectors: [[99, 100, 22, 78, 8]],
    },
  };
  const NEUTRAL = '<circle class="rm-body" cx="110" cy="30" r="20"/>'
    + [[35, 216, 11], [185, 216, 11]].map(c => `<circle class="rm-body" cx="${c[0]}" cy="${c[1]}" r="${c[2]}"/>`).join('')
    + [[64, 412, 32, 14, 6], [124, 412, 32, 14, 6]].map(r => rect(r, 'class="rm-body"')).join('');
  const FRONT_NEUTRAL = [[100, 48, 20, 14, 4], [78, 183, 64, 20, 9], [68, 326, 24, 84, 10], [128, 326, 24, 84, 10]].map(r => rect(r, 'class="rm-body"')).join('');

  const LEVELS = [
    { id: 'none', min: 0, label: '0' }, { id: 'low', min: 1, label: '1–3' },
    { id: 'mid', min: 4, label: '4–9' }, { id: 'high', min: 10, label: '10+' },
  ];

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => String(Math.round((n || 0) * 10) / 10);
  function rect([x, y, w, h, r], attrs) { return `<rect ${attrs} x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`; }
  const mirror = ([x, y, w, h, r]) => [220 - x - w, y, w, h, r];

  function levelOf(sets) {
    const n = Math.round((Number(sets) || 0) * 10) / 10;
    return LEVELS.filter(l => n >= l.min).pop().id;
  }

  function labels() {
    const out = {};
    regional().MUSCLE_REGIONS.forEach(m => m.regions.forEach(r => { out[r.id] = m.regions.length > 1 && r.label.toLowerCase().includes('head') ? m.label + ': ' + r.label.toLowerCase() : r.label; }));
    return out;
  }

  function figure(side, neutral, sets, names, title) {
    const zone = (id, shapes) => {
      const text = `${names[id]}: ${num(sets[id])} set${num(sets[id]) === '1' ? '' : 's'}`;
      return `<g class="rm-zone rm-zone--${levelOf(sets[id])}" data-rm="${esc(id)}" data-rm-text="${esc(text)}"><title>${esc(text)}</title>${shapes.map(s => rect(s, '')).join('')}</g>`;
    };
    return `<figure class="rm-fig"><svg viewBox="16 6 188 424" aria-hidden="true" focusable="false">${NEUTRAL}${neutral}`
      + Object.keys(side.both).map(id => zone(id, side.both[id].concat(side.both[id].map(mirror)))).join('')
      + Object.keys(side.mid).map(id => zone(id, side.mid[id])).join('')
      + `</svg><figcaption>${title}</figcaption></figure>`;
  }

  /** `sets`: { regionId: weekly sets }. The same numbers should be listed as text nearby. */
  function render(sets) {
    const s = sets || {};
    const names = labels();
    return `<div class="rm"><div class="rm-figs">${figure(FRONT, FRONT_NEUTRAL, s, names, 'Front')}${figure(BACK, '', s, names, 'Back')}</div>`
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

  const REGION_IDS = [FRONT, BACK].flatMap(s => Object.keys(s.both).concat(Object.keys(s.mid)));
  return { render, fromMuscles, levelOf, onClick, REGION_IDS };
});
