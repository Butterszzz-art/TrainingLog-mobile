// coach/program-builder.js — one builder per container, fast entry,
// supersets, linked weeks and break weeks (+ the model and app schedule side).
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const M = require('../src/js/program-model');
const ps = require('../src/js/program-schedule');
const core = require('../src/js/programBuilderV2Core');

const MODEL = fs.readFileSync(path.join(__dirname, '../src/js/program-model.js'), 'utf8');
const BUILDER = fs.readFileSync(path.join(__dirname, '../coach/program-builder.js'), 'utf8');

function setup(program) {
  const dom = new JSDOM('<!doctype html><body><div id="area"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.confirm = () => true;
  w.getAllExerciseNames = () => ['Bench Press', 'Barbell Row', 'Lateral Raise'];
  w.eval(MODEL);
  w.eval(BUILDER);
  const area = w.document.getElementById('area');
  const saved = [];
  const mount = (p, tag) => w.ProgramBuilder.mount(area, p, { onSave: async v => { saved.push([tag, JSON.parse(JSON.stringify(v))]); } });
  const api = mount(program, 'first');
  const $ = sel => area.querySelector(sel);
  const $$ = sel => [...area.querySelectorAll(sel)];
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const type = (el, value) => {
    el.value = value;
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const enter = el => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const names = (di = 0) => [...$$('.pb-day')[di].querySelectorAll('[data-f="name"]')].map(i => i.value);
  const flush = () => new Promise(r => setTimeout(r, 0));
  return { w, area, api, saved, mount, $, $$, click, type, enter, names, flush };
}

const day = (exercises, extra) => Object.assign({ dayId: 'd1', weekday: 1, label: 'Upper', exercises }, extra || {});
const row = (name, sets, extra) => Object.assign({ name, sets, repsMin: 8, repsMax: 10, rir: 2 }, extra || {});
const threeWeeks = () => ({
  schema: M.SCHEMA, name: 'Block', blocks: [{ id: 'b1', name: 'Accumulation', goal: '' }],
  weeks: [1, 2, 3].map(n => ({ block: 'b1', days: [day([row('Bench Press', 2 + n, { id: 'w' + n + '-d1-e1' }), row('Barbell Row', 3, { id: 'w' + n + '-d1-e2' })])] })),
});

describe('one builder per container', () => {
  test('opening another program drops the first one\'s listeners', async () => {
    const t = setup({ schema: M.SCHEMA, name: 'First', weeks: [{ days: [day([row('Squat', 3)])] }] });
    t.mount({ schema: M.SCHEMA, name: 'Second', weeks: [{ days: [day([row('Deadlift', 3)])] }] }, 'second');
    t.click(t.$('[data-act="add-day"]'));
    expect(t.$$('.pb-day')).toHaveLength(2); // one day added, not two
    t.click(t.$('[data-act="save"]'));
    await t.flush();
    expect(t.saved.map(s => s[0])).toEqual(['second']); // the first program is not saved again
    expect(t.$('[data-pf="name"]').value).toBe('Second');
  });

  test('a builder opened inside the area (import) is not driven by the outer one', async () => {
    const t = setup({ schema: M.SCHEMA, name: 'Outer', weeks: [{ days: [day([row('Squat', 3)])] }] });
    t.area.innerHTML = '<div class="pi-banner">Imported</div><div id="inner"></div>';
    const saved = [];
    t.w.ProgramBuilder.mount(t.w.document.getElementById('inner'), { schema: M.SCHEMA, name: 'Imported', weeks: [{ days: [day([row('Row', 3)])] }] },
      { onSave: async v => { saved.push(v.name); } });
    t.click(t.$('#inner [data-act="add-day"]'));
    expect(t.$$('#inner .pb-day')).toHaveLength(2);
    t.click(t.$('#inner [data-act="save"]'));
    await t.flush();
    expect(saved).toEqual(['Imported']);
    expect(t.saved).toEqual([]);
  });
});

describe('fast entry', () => {
  test('a pasted list adds one row per line, with supersets from A1/A2 and "+"', () => {
    const t = setup({ schema: M.SCHEMA, name: 'P', weeks: [{ days: [day([])] }] });
    const quick = t.$('[data-quick="0"]');
    const paste = new t.w.Event('paste', { bubbles: true, cancelable: true });
    paste.clipboardData = { getData: () => '1. bench press 4x6-8 @2\nA1 Incline DB Press 3x10\nA2 Cable Fly 3x12\nlateral raise 3x15 + Face Pull 3x15\n' };
    quick.dispatchEvent(paste);
    expect(t.names()).toEqual(['Bench Press', 'Incline DB Press', 'Cable Fly', 'Lateral Raise', 'Face Pull']);
    const ss = [...t.$$('.pb-row')].map(r => r.querySelector('[data-f="superset"]').value);
    expect(ss).toEqual(['', 'A', 'A', 'B', 'B']);
    expect(t.$$('.pb-ss-badge').map(b => b.textContent)).toEqual(['A1', 'A2', 'B1', 'B2']);
    expect(t.api.getProgram().weeks[0].days[0].exercises[0]).toMatchObject({ sets: 4, repsMin: 6, repsMax: 8, rir: 2 });
    expect(t.w.document.activeElement).toBe(t.$('[data-quick="0"]'));
  });

  test('duplicate a row; exercise names get suggestions', () => {
    const t = setup({ schema: M.SCHEMA, name: 'P', weeks: [{ days: [day([row('Squat', 3)])] }] });
    t.click(t.$('[data-act="dup-row"]'));
    expect(t.names()).toEqual(['Squat', 'Squat']);
    const ids = t.api.getProgram().weeks[0].days[0].exercises.map(e => e.id);
    expect(new Set(ids).size).toBe(2);
    const list = t.$('datalist');
    expect(t.$('[data-f="name"]').getAttribute('list')).toBe(list.id);
    expect([...list.options].map(o => o.value)).toEqual(['Squat', 'Bench Press', 'Barbell Row', 'Lateral Raise']);
  });
});

describe('supersets', () => {
  test('⛓ links a row with the next one, and splits them again', () => {
    const t = setup({ schema: M.SCHEMA, name: 'P', weeks: [{ days: [day([row('Curl', 3), row('Pushdown', 3), row('Raise', 3)])] }] });
    t.click(t.$$('[data-act="ss-next"]')[0]);
    t.click(t.$$('[data-act="ss-next"]')[1]);
    expect(t.api.getProgram().weeks[0].days[0].exercises.map(e => e.superset)).toEqual(['A', 'A', 'A']);
    expect(t.$('.pb-ss-badge').title).toMatch(/Tri-set/);
    t.click(t.$$('[data-act="ss-next"]')[0]); // split Curl | Pushdown + Raise
    expect(t.api.getProgram().weeks[0].days[0].exercises.map(e => e.superset || null)).toEqual([null, 'B', 'B']);
  });

  test('a letter picked for a row far away moves it next to its partner', () => {
    const t = setup({ schema: M.SCHEMA, name: 'P', weeks: [{ days: [day([row('Curl', 3, { superset: 'A' }), row('Squat', 3), row('Pushdown', 3)])] }] });
    t.type(t.$$('[data-f="superset"]')[2], 'A');
    expect(t.names()).toEqual(['Curl', 'Pushdown', 'Squat']);
  });
});

describe('linked weeks', () => {
  test('rows added, renamed and removed in W1 follow into W2–W3; their sets stay', () => {
    const t = setup(threeWeeks());
    expect(t.$('.pb-linkbar').textContent).toMatch(/W2–W3/);
    t.$('[data-quick="0"]').value = 'Lateral Raise 3x15';
    t.enter(t.$('[data-quick="0"]'));
    t.type(t.$$('[data-f="name"]')[1], 'Chest Supported Row');
    t.click(t.$$('[data-act="del-row"]')[0]);
    const p = t.api.getProgram();
    [1, 2, 3].forEach(n => {
      expect(p.weeks[n - 1].days[0].exercises.map(e => e.name)).toEqual(['Chest Supported Row', 'Lateral Raise']);
    });
    expect(p.weeks[2].days[0].exercises[0].sets).toBe(3);
  });

  test('sets edited in W1 stay in W1; with linking off nothing follows', () => {
    const t = setup(threeWeeks());
    t.type(t.$$('[data-f="sets"]')[0], '6');
    expect(t.api.getProgram().weeks[1].days[0].exercises[0].sets).toBe(4);
    t.click(t.$('[data-act="link-toggle"]')); // unticks it
    expect(t.$('.pb-linkbar').textContent).toMatch(/Only this week/);
    t.click(t.$$('[data-act="del-row"]')[1]);
    const p = t.api.getProgram();
    expect(p.weeks[0].days[0].exercises).toHaveLength(1);
    expect(p.weeks[1].days[0].exercises).toHaveLength(2);
  });
});

describe('break weeks', () => {
  test('+ Break puts a week off inside the block; progression steps over it', () => {
    const t = setup(threeWeeks());
    t.click(t.$('[data-act="break-open"]'));
    t.type(t.$('[data-pp="reason"]'), 'illness');
    t.type(t.$('[data-pp="note"]'), 'Rest up');
    t.click(t.$('[data-act="break-create"]'));
    expect(t.$$('.pb-tab').map(x => x.textContent)).toEqual(['W1', 'W2off', 'W3', 'W4']);
    expect(t.$('.pb-break-card').textContent).toMatch(/Illness/);
    const p = t.api.getProgram();
    expect(p.weeks[1]).toMatchObject({ break: 'illness', note: 'Rest up', block: 'b1', days: [] });
    expect(M.validate(p)).toEqual([]);
    expect(M.stats(p).breakCount).toBe(1);
    const prog = M.progressWeeks(p, 1, 4, { rirStart: 3, rirEnd: 1, deloadLast: false });
    expect(prog.weeks[1].break).toBe('illness');
    expect(prog.weeks.map(w => w.break ? null : w.days[0].exercises[0].rir)).toEqual([3, null, 2, 1]);
  });

  test('a break moves with ← →, turns back into a training week', () => {
    const t = setup(threeWeeks());
    t.click(t.$('[data-act="break-open"]'));
    t.type(t.$('[data-pp="after"]'), '3');
    t.click(t.$('[data-act="break-create"]'));
    expect(t.api.getProgram().weeks[3].block).toBeUndefined(); // after the block: not in it
    t.click(t.$('[data-act="week-left"]'));
    expect(t.api.getProgram().weeks[2]).toMatchObject({ break: 'holiday', block: 'b1' });
    t.click(t.$('[data-act="unbreak"]'));
    const w3 = t.api.getProgram().weeks[2];
    expect(w3.break).toBeUndefined();
    expect(w3.days[0].exercises.map(e => e.name)).toEqual(['Bench Press', 'Barbell Row']);
  });

  test('toLibrary / readProgram keep the break; the app treats it as a week off', () => {
    const p = M.readProgram(Object.assign(threeWeeks(), {}));
    p.weeks.splice(1, 0, { break: 'holiday', note: 'Beach', block: 'b1', days: [] });
    const v2 = M.readProgram(p);
    const lib = M.toLibrary(v2, { id: 'x' });
    expect(lib.weeks[1]).toMatchObject({ break: 'holiday', breakNote: 'Beach', days: [] });
    expect(lib.weeks[1].phase).toMatch(/Break: Holiday/);
    expect(M.readProgram(lib).weeks[1]).toMatchObject({ break: 'holiday', note: 'Beach' });

    // Mon start 2026-11-02, one training day (Mon) per week.
    const s = ps.createSchedule(Object.assign({}, lib, { startDate: '2026-11-02' }), { startDate: '2026-11-02' }, { core });
    expect(s.dayFor(ps.parseLocalDate('2026-11-02')).isTraining).toBe(true);
    const off = s.dayFor(ps.parseLocalDate('2026-11-09'));
    expect(off).toMatchObject({ isTraining: false, pause: true, pauseNote: 'Beach', breakReason: 'holiday' });
    expect(off.phase).toMatch(/Holiday/);
    const back = s.dayFor(ps.parseLocalDate('2026-11-16'));
    expect(back.isTraining).toBe(true);
    expect(back.weekNum).toBe(3);
  });

  test('a program that starts with a break takes its weekdays from the first training week', () => {
    const p = M.readProgram({ schema: M.SCHEMA, name: 'P', weeks: [{ break: 'travel', days: [] }, { days: [day([row('Squat', 3)], { weekday: 3 })] }] });
    expect(M.stats(p).weekdays).toEqual([3]);
    expect(M.validate(p)).toEqual([]);
    expect(M.toLibrary(p).days[0].weekday).toBe(3);
  });
});
