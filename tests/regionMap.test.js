const RegionMap = require('../src/js/region-map');
const shapes = require('../src/js/region-map-shapes');
const { MUSCLE_REGIONS } = require('../regionalVolume');

test('draws every region the engine tracks, and nothing else', () => {
  const ids = MUSCLE_REGIONS.flatMap(m => m.regions.map(r => r.id)).sort();
  expect([...new Set([shapes.front, shapes.back].flatMap(s => Object.keys(s.zones)))].sort()).toEqual(ids);
});

test('the drawing keeps its credits and has no broken paths', () => {
  const src = require('fs').readFileSync(require.resolve('../src/js/region-map-shapes'), 'utf8');
  ['Abdofallah', 'Melih Colpan', 'ELABBASSI Hicham', 'Permission is hereby granted'].forEach(t => expect(src).toContain(t));
  [shapes.front, shapes.back].forEach(s => Object.values(s.zones).concat(s.body).forEach(d => expect(d).toMatch(/^M(?!.*(NaN|undefined)).*z$/)));
});

test('colours by weekly sets', () => {
  expect([0, 0.04, 0.8, 1, 3.9, 4, 9.9, 10, 30].map(RegionMap.levelOf)).toEqual(['none', 'none', 'none', 'low', 'low', 'mid', 'mid', 'high', 'high']);
});

test('names each region and its sets', () => {
  const html = RegionMap.render({ chest_upper: 1, lats: 12.44 });
  expect(html).toMatch(/rm-zone--low" data-rm="chest_upper" data-rm-text="[^"]*: 1 set"/);
  expect(html).toMatch(/rm-zone--high" data-rm="lats" data-rm-text="[^"]*: 12\.4 sets"/);
  expect(html).not.toMatch(/undefined|NaN/);
});
