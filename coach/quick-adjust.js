/* Coach dashboard: quick adjust a client's program from a check-in.
 *
 * The phone app's Quick adjust (src/js/program-quick-adjust-core.js plans
 * "add 2 sets to bench", "less chest a week") for the coach's
 * pocketcoach.program/2, plus what coaches change after a check-in:
 *   add / remove sets         one exercise, every session of it
 *   weekly volume             ± sets a week for a muscle, spread over its exercises
 *   effort                    RIR ± (easier / harder), one exercise or all
 *   swap exercise             same sets and reps, another movement
 *   deload week               ½ sets, RIR +2, load −10 % for one week
 *   week off                  a break week (holiday, illness, …) before a week
 * Each applies from a week on (default: the client's current week), skips
 * break weeks, and leaves deload weeks alone (except swap). The panel shows
 * what will change, Apply saves, Undo puts the program back.
 *
 *   CoachQuickAdjust.plan(program, action, { muscleOf }) → { program, lines, count, note }
 *   CoachQuickAdjust.mount(host, { program, currentWeek, sharedWith: [names],
 *     onApply(v2, summary) → Promise, onUndo(v2) → Promise })
 */
(function (root) {
  'use strict';

  const M = () => root.ProgramModel;
  const Q = () => root.ProgramQuickAdjustCore;

  const MODES = [
    ['add', 'Add sets'], ['remove', 'Remove sets'], ['volume', 'Weekly volume'],
    ['effort', 'Effort (RIR)'], ['swap', 'Swap exercise'], ['deload', 'Deload week'], ['break', 'Week off'],
  ];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function key(s) { return String(s || '').trim().toLowerCase(); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function defaultMuscleOf(name) {
    return typeof root.getMuscleGroup === 'function' ? root.getMuscleGroup(name) : 'other';
  }

  /** v2 with every week holding its own days (sameAs resolved). */
  function expand(program) {
    const p = M().readProgram(program);
    if (!p) return null;
    p.weeks = p.weeks.map(w => {
      const out = Object.assign({}, w, { days: clone(M().weekDays(p, w.week)) });
      delete out.sameAs;
      return out;
    });
    return p;
  }

  function dayName(d) {
    return (d.weekday ? M().WEEKDAYS[d.weekday - 1] + ' ' : '') + (d.label || '');
  }

  function rowsOf(week) {
    const rows = [];
    week.days.forEach((d, di) => d.exercises.forEach((e, ei) => rows.push({ id: di + ':' + ei, day: dayName(d).trim(), name: e.name, sets: e.sets })));
    return rows;
  }

  function applySets(week, plan) {
    plan.changes.forEach(c => {
      const [di, ei] = c.id.split(':').map(Number);
      const e = week.days[di] && week.days[di].exercises[ei];
      if (e) e.sets = c.to;
    });
  }

  /** Training weeks from `from` on (no breaks; deloads only when asked). */
  function weeksFrom(p, from, withDeloads) {
    return p.weeks.filter(w => w.week >= from && !w.break && (withDeloads || !w.deload));
  }

  function span(list) {
    if (!list.length) return '';
    const a = list[0].week;
    const b = list[list.length - 1].week;
    return a === b ? 'W' + a : 'W' + a + '–W' + b;
  }

  /** Exercises in the program from week `from` on: [{ name, weeklySets }] (first such week). */
  function exercisesFrom(p, from) {
    const w = weeksFrom(p, from, false)[0] || weeksFrom(p, 1, true)[0];
    return w ? Q().exercises(rowsOf(w)) : [];
  }

  function volumeFrom(p, from, muscleOf) {
    const w = weeksFrom(p, from, false)[0] || weeksFrom(p, 1, true)[0];
    return w ? Q().weeklyVolume(rowsOf(w), muscleOf).filter(v => v.muscle !== 'other') : [];
  }

  /**
   * One adjustment on a copy of the program.
   *   action: { mode, from (week), exercise?, muscle?, n?, to?, reason?, note? }
   * Returns { program (v2) | null, lines: [text], count (rows changed), note (why nothing) }.
   */
  function plan(program, action, opts) {
    const a = action || {};
    const muscleOf = (opts && opts.muscleOf) || defaultMuscleOf;
    const p = expand(program);
    if (!p) return { program: null, lines: [], count: 0, note: 'No program.' };
    const from = Math.max(1, Math.min(p.weeks.length, Math.round(Number(a.from) || 1)));
    const lines = [];
    let count = 0;
    const done = note => ({ program: count ? M().readProgram(p) : null, lines, count, note: count ? '' : note });

    if (a.mode === 'add' || a.mode === 'remove' || a.mode === 'volume') {
      const weeks = weeksFrom(p, from, false);
      const coreAction = a.mode === 'volume'
        ? { mode: 'volume', muscle: a.muscle, n: Number(a.n) || 0 }
        : { mode: a.mode, exercise: a.exercise, n: Number(a.n) || 1 };
      let first = null;
      let note = '';
      const touched = [];
      weeks.forEach(w => {
        const pl = Q().plan(rowsOf(w), coreAction, muscleOf);
        if (!pl.changes.length) { note = note || pl.note; return; }
        if (!first) first = pl;
        applySets(w, pl);
        count += pl.changes.length;
        touched.push(w);
      });
      if (first) {
        lines.push(...Q().describe(first).split('\n'));
        lines.push((first.delta > 0 ? '+' : '') + first.delta + ' sets a week · ' + span(touched) + (touched.length < weeks.length ? ' (others already at the limit)' : ''));
      }
      return done(note || 'Nothing to change from W' + from + ' on.');
    }

    if (a.mode === 'effort') {
      const n = Math.round((Number(a.n) || 0) * 2) / 2;
      if (!n) return done('Pick how much easier or harder.');
      const weeks = weeksFrom(p, from, false);
      const clamp = x => Math.max(0, Math.min(10, x));
      const sample = [];
      weeks.forEach(w => w.days.forEach(d => d.exercises.forEach(e => {
        if (a.exercise && key(e.name) !== key(a.exercise)) return;
        if (e.rir === null) return;
        const before = e.rir;
        e.rir = clamp(e.rir + n);
        if (e.lastSetRir !== null) {
          e.lastSetRir = clamp(e.lastSetRir + n);
          if (e.lastSetRir === e.rir) e.lastSetRir = null;
        }
        if (e.rir !== before) {
          count++;
          if (sample.length < 4 && w === weeks[0]) sample.push(e.name + ' · ' + dayName(d) + ' RIR ' + before + '→' + e.rir);
        }
      })));
      lines.push(...sample);
      if (count) lines.push((n > 0 ? 'Easier: RIR +' + n : 'Harder: RIR ' + n) + ' on ' + plural(count, 'row') + ' · ' + span(weeks));
      return done(a.exercise ? a.exercise + ' has no target RIR from W' + from + ' on.' : 'No rows with a target RIR from W' + from + ' on (or already at 0 / 10).');
    }

    if (a.mode === 'swap') {
      const to = String(a.to || '').trim().slice(0, M().LIMITS.name);
      if (!to) return done('Type the exercise to swap in.');
      if (key(to) === key(a.exercise)) return done('That is the same exercise.');
      const weeks = weeksFrom(p, from, true);
      weeks.forEach(w => w.days.forEach(d => d.exercises.forEach(e => {
        if (key(e.name) !== key(a.exercise)) return;
        e.name = to;
        e.type = M().guessType(to);
        delete e.muscle;
        count++;
      })));
      if (count) lines.push(a.exercise + ' → ' + to + ' · ' + plural(count, 'session') + ' · ' + span(weeks) + ' (sets, reps and RIR kept)');
      return done(a.exercise + ' is not in the program from W' + from + ' on.');
    }

    if (a.mode === 'deload') {
      const w = p.weeks[from - 1];
      if (!w || w.break) return done('W' + from + ' is a week off.');
      if (w.deload) return done('W' + from + ' is already a deload.');
      let sets = 0;
      let after = 0;
      w.days.forEach(d => d.exercises.forEach(e => {
        sets += e.sets;
        e.sets = Math.max(1, Math.round(e.sets / 2));
        after += e.sets;
        if (e.rir !== null) e.rir = Math.min(10, e.rir + 2);
        e.lastSetRir = null;
        if (e.loadPct != null) e.loadPct = Math.max(1, Math.floor(e.loadPct * 0.9 / 2.5) * 2.5);
        if (e.loadKg != null) e.loadKg = Math.floor(e.loadKg * 0.9 / 2.5) * 2.5;
        count++;
      }));
      if (count) {
        w.deload = true;
        lines.push('W' + from + ' becomes a deload: ' + sets + ' → ' + after + ' sets, RIR +2, loads −10 %');
      }
      return done('W' + from + ' has no exercises.');
    }

    if (a.mode === 'break') {
      if (p.weeks.length >= M().LIMITS.weeks) return done('A program holds up to ' + M().LIMITS.weeks + ' weeks.');
      const reason = M().BREAK_REASONS[a.reason] ? a.reason : 'other';
      const before = p.weeks[from - 2];
      const next = p.weeks[from - 1];
      const block = before && next && before.block && before.block === next.block ? before.block : null;
      p.weeks.splice(from - 1, 0, Object.assign({ week: from, label: '', note: String(a.note || '').trim().slice(0, 300) }, block ? { block } : {}, { break: reason, days: [] }));
      p.weeks.forEach((w, i) => { w.week = i + 1; if (!w.label || /^Week \d+$/.test(w.label)) w.label = 'Week ' + (i + 1); });
      count = 1;
      lines.push('Week off (' + M().BREAK_REASONS[reason] + ') as W' + from + '; W' + from + ' onwards move back a week');
      return done('');
    }
    return done('Pick what to change.');
  }

  // Check-in muscle keys (src/js/checkin-detail.js) → program muscles.
  const CHECKIN_MUSCLE = { delts: 'shoulders', hams: 'hamstrings' };

  /**
   * Suggestions from a check-in's training answers (soreness per muscle,
   * how each day's workload felt), for muscles and rows the program has:
   * [{ label, why, action: { mode, muscle?, n } }].
   *   still sore            → 2 fewer sets a week for that muscle
   *   never sore            → 2 more sets a week
   *   a day "too much"      → easier (RIR +1)
   *   every day "too easy"  → harder (RIR −1)
   */
  function suggest(detail, program, opts) {
    const muscleOf = (opts && opts.muscleOf) || defaultMuscleOf;
    const t = detail && detail.training;
    const p = expand(program);
    if (!t || !p) return [];
    const trained = new Set(volumeFrom(p, (opts && opts.from) || 1, muscleOf).map(v => v.muscle));
    const out = [];
    const label = m => Q().muscleLabel(m);
    Object.keys(t.recovery || {}).forEach(k => {
      const m = CHECKIN_MUSCLE[k] || k;
      if (!trained.has(m)) return;
      if (t.recovery[k] === 'stillSore') out.push({ label: 'Less ' + label(m).toLowerCase(), why: label(m) + ': still sore', action: { mode: 'volume', muscle: m, n: -2 } });
      if (t.recovery[k] === 'none') out.push({ label: 'More ' + label(m).toLowerCase(), why: label(m) + ': never sore', action: { mode: 'volume', muscle: m, n: 2 } });
    });
    const load = Array.isArray(t.workload) ? t.workload : [];
    const heavy = load.filter(w => w && w.rating === 'tooMuch').map(w => w.day);
    if (heavy.length) out.push({ label: 'Easier (RIR +1)', why: 'Too much: ' + heavy.join(', '), action: { mode: 'effort', n: 1 } });
    else if (load.length && load.every(w => w && w.rating === 'easy')) out.push({ label: 'Harder (RIR −1)', why: 'Every day too easy', action: { mode: 'effort', n: -1 } });
    return out;
  }

  // ── Panel ─────────────────────────────────────────────────────────────────
  function mount(host, opts) {
    const o = opts || {};
    const muscleOf = o.muscleOf || defaultMuscleOf;
    let program = expand(o.program);
    if (!host) return null;
    if (!program) { host.innerHTML = '<p class="ws-empty-note">No program to adjust.</p>'; return null; }
    const weekCount = () => program.weeks.length;
    const startWeek = Math.max(1, Math.min(weekCount(), Number(o.currentWeek) || 1));
    const state = { mode: 'add', exercise: '', muscle: '', dir: 1, n: 1, from: startWeek, to: '', reason: 'holiday', note: '', busy: false, undo: null, message: '' };

    function action() {
      const signed = (state.mode === 'volume' || state.mode === 'effort') ? state.dir * state.n : state.n;
      return { mode: state.mode, from: state.from, exercise: state.exercise, muscle: state.muscle, n: signed, to: state.to, reason: state.reason, note: state.note };
    }

    function weekOptions() {
      return program.weeks.map(w => '<option value="' + w.week + '"' + (w.week === state.from ? ' selected' : '') + '>W' + w.week
        + (w.week === startWeek && o.currentWeek ? ' (current)' : '') + (w.break ? ' · off' : w.deload ? ' · deload' : '') + '</option>').join('');
    }

    function presets(values, label) {
      return '<span class="qa-lbl">' + label + '</span><span class="qa-presets">' + values.map(n => '<button type="button" class="qa-preset' + (n === state.n ? ' is-on' : '') + '" data-n="' + n + '">' + n + '</button>').join('') + '</span>';
    }

    function draw() {
      const exercises = exercisesFrom(program, state.from);
      const volume = volumeFrom(program, state.from, muscleOf);
      const allowAll = state.mode === 'effort';
      if (state.exercise && !exercises.some(e => key(e.name) === key(state.exercise))) state.exercise = '';
      if (!state.exercise && !allowAll && exercises.length) state.exercise = exercises[0].name;
      if (!volume.some(v => v.muscle === state.muscle)) state.muscle = volume.length ? volume[0].muscle : '';
      const result = plan(program, action(), { muscleOf });
      const exSelect = '<label class="qa-field"><span class="qa-lbl">Exercise</span><select class="coach-input qa-in" data-q="exercise">'
        + (allowAll ? '<option value="">All exercises</option>' : '')
        + exercises.map(e => '<option value="' + esc(e.name) + '"' + (key(e.name) === key(state.exercise) ? ' selected' : '') + '>' + esc(e.name) + ' · ' + e.weeklySets + ' sets/wk</option>').join('') + '</select></label>';
      const dir = (more, less) => '<span class="qa-presets"><button type="button" class="qa-preset' + (state.dir > 0 ? ' is-on' : '') + '" data-dir="1">' + more + '</button><button type="button" class="qa-preset' + (state.dir < 0 ? ' is-on' : '') + '" data-dir="-1">' + less + '</button></span>';
      let fields = '';
      if (state.mode === 'add' || state.mode === 'remove') fields = exSelect + '<div class="qa-field">' + presets([1, 2, 3, 4], 'Sets per session') + '</div>';
      else if (state.mode === 'volume') {
        fields = '<label class="qa-field"><span class="qa-lbl">Muscle</span><select class="coach-input qa-in" data-q="muscle">'
          + volume.map(v => '<option value="' + esc(v.muscle) + '"' + (v.muscle === state.muscle ? ' selected' : '') + '>' + esc(v.label) + ' · ' + v.sets + ' sets/wk</option>').join('') + '</select></label>'
          + '<div class="qa-field"><span class="qa-lbl">Direction</span>' + dir('More', 'Less') + '</div>'
          + '<div class="qa-field">' + presets([1, 2, 3, 4, 6], 'Sets a week') + '</div>';
      } else if (state.mode === 'effort') {
        fields = exSelect + '<div class="qa-field"><span class="qa-lbl">Make it</span>' + dir('Easier (RIR +)', 'Harder (RIR −)') + '</div>'
          + '<div class="qa-field">' + presets([0.5, 1, 2], 'RIR') + '</div>';
      } else if (state.mode === 'swap') {
        fields = exSelect + '<label class="qa-field qa-field--grow"><span class="qa-lbl">Swap in</span><input class="coach-input qa-in" data-q="to" value="' + esc(state.to) + '" maxlength="80" placeholder="e.g. Leg Press" list="qaNames"></label>'
          + '<datalist id="qaNames">' + (typeof root.getAllExerciseNames === 'function' ? root.getAllExerciseNames().slice(0, 2000).map(n => '<option value="' + esc(n) + '">').join('') : '') + '</datalist>';
      } else if (state.mode === 'break') {
        fields = '<label class="qa-field"><span class="qa-lbl">Reason</span><select class="coach-input qa-in" data-q="reason">'
          + Object.keys(M().BREAK_REASONS).map(k => '<option value="' + k + '"' + (k === state.reason ? ' selected' : '') + '>' + esc(M().BREAK_REASONS[k]) + '</option>').join('') + '</select></label>'
          + '<label class="qa-field qa-field--grow"><span class="qa-lbl">Note for the client</span><input class="coach-input qa-in" data-q="note" value="' + esc(state.note) + '" maxlength="300" placeholder="e.g. Rest up, walk daily"></label>';
      }
      const fromLabel = state.mode === 'deload' ? 'Week' : state.mode === 'break' ? 'Before week' : 'From week';
      const shared = (o.sharedWith || []).filter(Boolean);
      const sugs = o.suggestions || [];
      host.innerHTML = '<div class="qa">'
        + (sugs.length ? '<div class="qa-sugs"><span class="qa-lbl">From the check-in</span>' + sugs.map((x, i) => '<button type="button" class="qa-sug" data-sug="' + i + '" title="' + esc(x.why) + '">' + esc(x.label) + '<small>' + esc(x.why) + '</small></button>').join('') + '</div>' : '')
        + '<div class="qa-modes" role="group" aria-label="What to change">' + MODES.map(([id, label]) => '<button type="button" class="qa-mode' + (id === state.mode ? ' is-on' : '') + '" data-mode="' + id + '" aria-pressed="' + (id === state.mode) + '">' + label + '</button>').join('') + '</div>'
        + '<div class="qa-row"><label class="qa-field"><span class="qa-lbl">' + fromLabel + '</span><select class="coach-input qa-in" data-q="from">' + weekOptions() + '</select></label>' + fields + '</div>'
        + '<div class="qa-preview' + (result.count ? '' : ' is-empty') + '" aria-live="polite">' + (result.count ? result.lines.map(l => '<div>' + esc(l) + '</div>').join('') : esc(result.note)) + '</div>'
        + (shared.length ? '<p class="qa-shared">Also on this program: ' + esc(shared.join(', ')) + '. The change reaches them too.</p>' : '')
        + '<div class="qa-acts"><button type="button" class="bulk-action-btn" data-qa="apply"' + (result.count && !state.busy ? '' : ' disabled') + '>' + (state.busy ? 'Saving…' : 'Apply') + '</button>'
        + (state.undo ? '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-qa="undo"' + (state.busy ? ' disabled' : '') + '>Undo: ' + esc(state.undo.label) + '</button>' : '')
        + '<span class="qa-msg" role="status">' + esc(state.message) + '</span></div>'
        + '</div>';
    }

    host.onclick = async ev => {
      const b = ev.target.closest('button');
      if (!b || !host.contains(b) || state.busy) return;
      if (b.dataset.mode) {
        state.mode = b.dataset.mode;
        state.n = state.mode === 'effort' ? 1 : state.mode === 'volume' ? 2 : 1;
        state.dir = 1;
        state.message = '';
        if (state.mode === 'effort') state.exercise = '';
        if (state.mode === 'deload' || state.mode === 'break') state.from = Math.min(weekCount(), startWeek + 1);
        return draw();
      }
      if (b.dataset.sug) {
        const x = (o.suggestions || [])[Number(b.dataset.sug)];
        if (!x) return;
        state.mode = x.action.mode;
        state.dir = x.action.n < 0 ? -1 : 1;
        state.n = Math.abs(x.action.n);
        if (x.action.muscle) state.muscle = x.action.muscle;
        if (x.action.mode === 'effort') state.exercise = '';
        state.message = '';
        return draw();
      }
      if (b.dataset.dir) { state.dir = Number(b.dataset.dir); return draw(); }
      if (b.dataset.n) { state.n = Number(b.dataset.n); return draw(); }
      if (b.dataset.qa === 'apply') {
        const result = plan(program, action(), { muscleOf });
        if (!result.count) return;
        const before = M().readProgram(program);
        state.busy = true; state.message = ''; draw();
        try {
          await o.onApply(result.program, result.lines.join('\n'));
          state.undo = { program: before, label: result.lines[result.lines.length - 1] || 'last change' };
          program = expand(result.program);
          state.message = 'Saved.';
          if (state.mode === 'swap') state.to = '';
        } catch (err) {
          state.message = (err && err.message) || 'Could not save.';
        }
        state.busy = false; draw();
        return;
      }
      if (b.dataset.qa === 'undo' && state.undo) {
        state.busy = true; draw();
        try {
          await (o.onUndo || o.onApply)(state.undo.program, 'Undo');
          program = expand(state.undo.program);
          state.undo = null;
          state.message = 'Undone.';
        } catch (err) {
          state.message = (err && err.message) || 'Could not undo.';
        }
        state.busy = false; draw();
      }
    };
    host.onchange = ev => {
      const t = ev.target;
      const f = t.dataset && t.dataset.q;
      if (!f) return;
      if (f === 'from') state.from = Number(t.value) || 1;
      else state[f] = t.value;
      draw();
    };
    host.oninput = ev => {
      const t = ev.target;
      if (t.dataset && (t.dataset.q === 'to' || t.dataset.q === 'note')) {
        state[t.dataset.q] = t.value;
        // Keep focus while typing: only the preview and Apply follow.
        const result = plan(program, action(), { muscleOf });
        const pv = host.querySelector('.qa-preview');
        if (pv) { pv.classList.toggle('is-empty', !result.count); pv.innerHTML = result.count ? result.lines.map(l => '<div>' + esc(l) + '</div>').join('') : esc(result.note); }
        const ap = host.querySelector('[data-qa="apply"]');
        if (ap) ap.disabled = !result.count;
      }
    };
    draw();
    return { getProgram: () => M().readProgram(program) };
  }

  const api = { plan, mount, expand, suggest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CoachQuickAdjust = api;
})(typeof window !== 'undefined' ? window : globalThis);
