// coach/program-builder.js "Find gaps" panel on real rows and linked weeks.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SOURCES = ['src/js/program-model.js', 'exerciseMuscleMap.js', 'regionalVolume.js', 'src/js/exercise-swaps.js', 'src/js/region-map-shapes.js', 'src/js/region-map.js',
  'src/js/program-audit-core.js', 'coach/program-builder.js'].map(read);

const row = (id, name, sets, extra) => ({ id, name, sets, repsMin: 8, repsMax: 10, ...extra });
const program = () => ({
  schema: 'pocketcoach.program/2', name: 'Block', blocks: [{ id: 'b1', name: 'One', goal: '' }],
  weeks: [1, 2, 3].map(n => ({ block: 'b1', deload: n === 3, days: [
    { dayId: 'd1', weekday: 1, label: 'Upper', exercises: [row(`w${n}-d1-e1`, 'Bench Press', n === 3 ? 2 : 4 + n), row(`w${n}-d1-e2`, 'Barbell Row', 4)] },
    { dayId: 'd2', weekday: 3, label: 'Lower', exercises: [row(`w${n}-d2-e1`, 'Back Squat', 4), row(`w${n}-d2-e2`, 'Seated Leg Curl', 2)] },
  ] })),
});

function setup() {
  const dom = new JSDOM('<!doctype html><body><div id="area"></div></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  // One eval: top-level consts are shared like <script> tags share them.
  w.eval(SOURCES.join('\n;\n'));
  const area = w.document.getElementById('area');
  const saved = [];
  w.ProgramBuilder.mount(area, program(), { onSave: async v => { saved.push(JSON.parse(JSON.stringify(v))); } });
  const $ = s => area.querySelector(s);
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const change = (el, v) => { el.value = v; ['input', 'change'].forEach(t => el.dispatchEvent(new w.Event(t, { bubbles: true }))); };
  const fix = re => [...area.querySelectorAll('[data-act="gaps-fix"]')].find(b => re.test(b.textContent));
  const save = async () => { click($('[data-act="save"]')); await new Promise(r => setTimeout(r, 0)); return saved.pop(); };
  const rows = (p, week, day) => p.weeks[week - 1].days[day].exercises.map(e => [e.name, e.sets]);
  click($('[data-act="gaps-open"]'));
  return { w, area, $, click, change, fix, save, rows };
}

test('lists gaps for the open week with a map', () => {
  const t = setup();
  expect(t.$('[data-panel="gaps"]').textContent).toMatch(/Gaps in W1/);
  expect(t.area.querySelectorAll('[data-panel="gaps"] li').length).toBeGreaterThan(0);
  expect(t.$('[data-panel="gaps"] .rm')).toBeTruthy();
});

test('an added exercise goes to every linked week', async () => {
  const t = setup();
  const b = t.fix(/^Add .* of /);
  const name = b.textContent.match(/^Add .*? of (.*?)(Upper|Lower) · /)[1];
  t.click(b);
  const p = await t.save();
  [1, 2, 3].forEach(n => expect([0, 1].flatMap(d => t.rows(p, n, d)).map(r => r[0])).toContain(name));
});

test('more sets go to later weeks but not the deload', async () => {
  const t = setup();
  const b = t.fix(/^Add .* to Seated Leg Curl/);
  expect(b).toBeTruthy();
  const added = Number(b.textContent.match(/^Add (\d+)/)[1]);
  t.click(b);
  const p = await t.save();
  const sets = n => t.rows(p, n, 1).find(r => r[0] === 'Seated Leg Curl')[1];
  expect([sets(1), sets(2), sets(3)]).toEqual([2 + added, 2 + added, 2]);
});

test('undo restores the program, and disappears after another edit', async () => {
  const t = setup();
  const before = await t.save();
  t.click(t.fix(/^Add/));
  t.click(t.$('[data-act="gaps-undo"]'));
  expect((await t.save()).weeks).toEqual(before.weeks);
  t.click(t.fix(/^Add/));
  expect(t.$('[data-act="gaps-undo"]')).toBeTruthy();
  t.change(t.$('[data-f="sets"]'), '7');
  expect(t.$('[data-act="gaps-undo"]')).toBeFalsy();
});

test('equipment changes the suggestions', () => {
  const t = setup();
  t.change(t.$('[data-gear]'), 'body');
  const names = [...t.area.querySelectorAll('[data-act="gaps-fix"]')].map(b => b.textContent).filter(x => / of /.test(x));
  expect(names.length).toBeGreaterThan(0);
  expect(names.join()).not.toMatch(/Seated Leg Curl|Pulldown \(|Machine/);
});
