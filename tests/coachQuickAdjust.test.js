// coach/quick-adjust.js — the coach's quick adjust after a check-in.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const M = require('../src/js/program-model');
global.ProgramModel = M;
global.ProgramQuickAdjustCore = require('../src/js/program-quick-adjust-core');
const QA = require('../coach/quick-adjust');

const muscleOf = n => ({ 'bench press': 'chest', 'cable fly': 'chest', 'barbell row': 'back', 'squat': 'quads' }[n.toLowerCase()] || 'other');
const row = (name, sets, rir) => ({ name, sets, repsMin: 8, repsMax: 10, rir });
const program = () => ({
  schema: M.SCHEMA, name: 'UL', blocks: [{ id: 'b1', name: 'Acc', goal: '' }],
  weeks: [1, 2, 3, 4].map(n => ({ block: 'b1', deload: n === 4, days: [
    { dayId: 'd1', weekday: 1, label: 'Upper', exercises: [row('Bench Press', 3, 3), row('Cable Fly', 2, 2), row('Barbell Row', 3, 2)] },
    { dayId: 'd2', weekday: 4, label: 'Lower', exercises: [row('Squat', 3, 3)] },
  ] })),
});
const setsOf = (p, w, name) => p.weeks[w - 1].days.flatMap(d => d.exercises).filter(e => e.name === name).map(e => e.sets);

test('add sets from the current week on; earlier weeks and the deload stay', () => {
  const r = QA.plan(program(), { mode: 'add', exercise: 'Bench Press', n: 2, from: 2 }, { muscleOf });
  expect(setsOf(r.program, 1, 'Bench Press')).toEqual([3]);
  expect(setsOf(r.program, 2, 'Bench Press')).toEqual([5]);
  expect(setsOf(r.program, 3, 'Bench Press')).toEqual([5]);
  expect(setsOf(r.program, 4, 'Bench Press')).toEqual([3]);
  expect(r.lines.join('\n')).toMatch(/Bench Press · Mon Upper 3→5/);
  expect(r.lines.join('\n')).toMatch(/W2–W3/);
});

test('weekly volume for a muscle spreads over its exercises', () => {
  const r = QA.plan(program(), { mode: 'volume', muscle: 'chest', n: -2, from: 1 }, { muscleOf });
  expect(setsOf(r.program, 1, 'Bench Press')[0] + setsOf(r.program, 1, 'Cable Fly')[0]).toBe(3);
});

test('effort: easier on every row, last-set RIR kept apart; harder stops at 0', () => {
  const p = program();
  p.weeks[0].days[0].exercises[0].lastSetRir = 2;
  const r = QA.plan(p, { mode: 'effort', n: 1, from: 1 }, { muscleOf });
  expect(r.program.weeks[0].days[0].exercises[0]).toMatchObject({ rir: 4, lastSetRir: 3 });
  expect(r.program.weeks[3].days[0].exercises[0].rir).toBe(3); // deload untouched
  const hard = QA.plan(program(), { mode: 'effort', exercise: 'Cable Fly', n: -3, from: 1 }, { muscleOf });
  expect(hard.program.weeks[0].days[0].exercises[1].rir).toBe(0);
  expect(hard.program.weeks[0].days[0].exercises[0].rir).toBe(3);
});

test('swap, deload and week off', () => {
  const s = QA.plan(program(), { mode: 'swap', exercise: 'Squat', to: 'Leg Press', from: 3 }, { muscleOf });
  expect(s.program.weeks[1].days[1].exercises[0].name).toBe('Squat');
  expect(s.program.weeks[2].days[1].exercises[0].name).toBe('Leg Press');
  expect(s.program.weeks[3].days[1].exercises[0].name).toBe('Leg Press');

  const d = QA.plan(program(), { mode: 'deload', from: 2 }, { muscleOf });
  expect(d.program.weeks[1]).toMatchObject({ deload: true });
  expect(setsOf(d.program, 2, 'Bench Press')).toEqual([2]);
  expect(d.program.weeks[1].days[0].exercises[0].rir).toBe(5);

  const b = QA.plan(program(), { mode: 'break', reason: 'illness', note: 'Flu', from: 3 }, { muscleOf });
  expect(b.program.weeks).toHaveLength(5);
  expect(b.program.weeks[2]).toMatchObject({ break: 'illness', note: 'Flu', block: 'b1', days: [] });
  expect(b.program.weeks[3].days).toHaveLength(2);
});

test('suggestions from a check-in: still sore → less, never sore → more, too much → easier', () => {
  const detail = { training: { recovery: { chest: 'stillSore', back: 'none', calves: 'stillSore' }, workload: [{ day: 'Upper', rating: 'tooMuch' }, { day: 'Lower', rating: 'good' }] } };
  const s = QA.suggest(detail, program(), { muscleOf });
  expect(s.map(x => x.action)).toEqual([
    { mode: 'volume', muscle: 'chest', n: -2 },
    { mode: 'volume', muscle: 'back', n: 2 },
    { mode: 'effort', n: 1 },
  ]); // calves are not in the program
});

test('the panel: a suggestion fills it in, Apply saves, Undo puts it back', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="h"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(fs.readFileSync(path.join(__dirname, '../src/js/program-model.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '../src/js/program-quick-adjust-core.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '../coach/quick-adjust.js'), 'utf8'));
  w.getMuscleGroup = muscleOf;
  const host = w.document.getElementById('h');
  const saved = [];
  const save = async v => { saved.push(v); };
  w.CoachQuickAdjust.mount(host, {
    program: program(), currentWeek: 2, sharedWith: ['Ben'],
    suggestions: [{ label: 'Less chest', why: 'Chest: still sore', action: { mode: 'volume', muscle: 'chest', n: -2 } }],
    onApply: save, onUndo: save,
  });
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  expect(host.querySelector('[data-q="from"]').value).toBe('2');
  expect(host.querySelector('.qa-shared').textContent).toMatch(/Ben/);
  click(host.querySelector('[data-sug="0"]'));
  expect(host.querySelector('.qa-mode.is-on').dataset.mode).toBe('volume');
  expect(host.querySelector('.qa-preview').textContent).toMatch(/-2 sets a week/);
  click(host.querySelector('[data-qa="apply"]'));
  await new Promise(r => setTimeout(r, 0));
  expect(saved).toHaveLength(1);
  expect(setsOf(saved[0], 1, 'Bench Press')[0] + setsOf(saved[0], 1, 'Cable Fly')[0]).toBe(5);
  expect(setsOf(saved[0], 2, 'Bench Press')[0] + setsOf(saved[0], 2, 'Cable Fly')[0]).toBe(3);
  click(host.querySelector('[data-qa="undo"]'));
  await new Promise(r => setTimeout(r, 0));
  expect(setsOf(saved[1], 2, 'Bench Press')[0] + setsOf(saved[1], 2, 'Cable Fly')[0]).toBe(5);
  expect(host.querySelector('.qa-msg').textContent).toBe('Undone.');
});
