/* Coach dashboard program builder (pocketcoach.program/2).
 *
 * Week tabs, day cards with a weekday and label, and one row per exercise
 * with real fields: type, sets, rep range, target RIR, last-set RIR, rest,
 * notes. "Copy week → next" carries a week forward so the RIR can be
 * changed per week. The quick-entry line under each day ("Squat 4x6-8 @2
 * 2-3min") fills a new row's fields; it uses the same parser as the file
 * import (src/js/program-model.js).
 *
 *   ProgramBuilder.mount(container, program | null, { onSave(v2) → Promise, onCancel,
 *     single?, workouts?() → [workout], onSaveWorkout?(day) → Promise<message> })
 *
 * `single` edits one session (a library workout): no week bar, no weekday,
 * no adding or removing days. `workouts` lists the coach's saved workouts
 * for "Insert workout" under a day; `onSaveWorkout` adds "Save as workout".
 *
 * The program in the builder is always "expanded" (weeks that were sameAs
 * hold their own copy) so any week can be edited; it is saved that way.
 * Text inputs update the state in place; structural changes re-render.
 *
 * Long-term programs: weeks are grouped into mesocycles (blocks) with a
 * name and goal, and any week can be a deload. "+ Mesocycle" appends a block
 * of weeks; "Progression" fills a block from its first week (RIR from → to,
 * reps and load per week, deload last week). Volume is held within a
 * mesocycle and goes up only from one mesocycle to the next: the first block
 * sits at MEV, each new block copies the start of the one before (reps back
 * down, load a step up) and adds sets per muscle. The Sheet view shows a block
 * (or every week) as one grid like a spreadsheet: a row per exercise, a
 * column per week, each cell "4×6-8 @2 75%" editable in place. "Export CSV"
 * writes the Week | Day | Exercise | … sheet the import reads back.
 *
 * Volume: each row counts toward a muscle (exerciseMuscleMap.js's
 * getMuscleGroup, or the row's Muscle column). The Volume view holds the
 * program's MEV / MAV / MRV per muscle and colours each week's sets by zone;
 * Progression holds each muscle at MEV (first block) or at the block before
 * plus a few sets.
 *
 * Gaps: "Find gaps" checks the open week's sets per muscle region
 * (program-audit-core.js) and offers more sets, a new row or a swap. With
 * linked weeks on, a fix also goes to the later weeks of the block; deload
 * weeks keep their set counts.
 *
 * Speed: linked weeks (on by default) carry structural edits in a week —
 * exercises added, removed, reordered or renamed, supersets, rest, notes,
 * days — to the later weeks of its block, each keeping its own sets, reps,
 * RIR and load. Quick add takes many lines at once (paste a list), "A1 …" /
 * "Bench 3x8 + Row 3x10" for supersets, and suggests exercise names.
 *
 * Breaks: "+ Break" puts weeks off (holiday, illness, injury…) anywhere in
 * the program; ← → move a week, "Duplicate block" repeats a mesocycle. */
(function (root) {
  'use strict';

  const M = root.ProgramModel;
  const WEEKDAY_OPTIONS = [['', '—']].concat(M.WEEKDAYS.map((d, i) => [String(i + 1), d]));
  const TYPE_OPTIONS = [['', 'Type'], ['compound', 'Compound'], ['isolation', 'Isolation'], ['core', 'Core']];
  // Rows with the same letter are a superset: the app alternates them and
  // rests ~45 s between them (BU Time-efficient training).
  const SS_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const SUPERSET_OPTIONS = [['', '—']].concat(SS_LETTERS.map(l => [l, l]));
  const BREAK_OPTIONS = Object.keys(M.BREAK_REASONS).map(k => [k, M.BREAK_REASONS[k]]);
  // Fields a linked week takes from the week it follows; the rest
  // (sets, reps, RIR, load) are its own progression.
  const LINKED_FIELDS = ['name', 'type', 'restSec', 'restSecMax', 'notes'];
  const LINKED_OPTIONAL = ['muscle', 'superset'];
  let mountCount = 0;

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  /** Row id without its week prefix: the same row in another week. */
  function rowKey(id) { return String(id || '').replace(/^w\d+-/, ''); }

  /** "bench press#1": a row's name and which of that name it is in its day. */
  function nameKey(list, i) {
    const base = String(list[i].name || '').trim().toLowerCase();
    let n = 0;
    for (let j = 0; j <= i; j++) if (String(list[j].name || '').trim().toLowerCase() === base) n++;
    return base + '#' + n;
  }

  /** Per row of a day: { letter, pos (1-based), size } when it is in a superset. */
  function supersetInfo(day) {
    const size = {};
    day.exercises.forEach(e => { if (e.superset) size[e.superset] = (size[e.superset] || 0) + 1; });
    const seen = {};
    return day.exercises.map((e, i) => {
      if (!e.superset || size[e.superset] < 2) return null;
      seen[e.superset] = (seen[e.superset] || 0) + 1;
      const prev = day.exercises[i - 1];
      const next = day.exercises[i + 1];
      return { letter: e.superset, pos: seen[e.superset], size: size[e.superset],
        first: !prev || prev.superset !== e.superset, last: !next || next.superset !== e.superset };
    });
  }

  function groupName(size) {
    return size >= 4 ? 'Giant set' : size === 3 ? 'Tri-set' : 'Superset';
  }

  function freeLetter(day, taken) {
    const used = new Set(day.exercises.map(e => e.superset).filter(Boolean).concat(taken || []));
    return SS_LETTERS.find(l => !used.has(l)) || null;
  }

  // Exercise names for the suggestions: the app's catalogue (exerciseMuscleMap.js).
  let catalogue = null;
  function catalogueNames() {
    if (!catalogue) {
      const list = typeof root.getAllExerciseNames === 'function' ? root.getAllExerciseNames() : [];
      catalogue = new Map();
      list.forEach(n => { const k = String(n).trim().toLowerCase(); if (k && !catalogue.has(k)) catalogue.set(k, String(n).trim()); });
    }
    return catalogue;
  }

  /** The catalogue's spelling of a name typed in any case ("bench press" → "Bench Press"). */
  function canonicalName(name) {
    return catalogueNames().get(String(name).trim().toLowerCase()) || name;
  }
  const ZONE_TEXT = { below: 'below MEV', productive: 'MEV–MAV', high: 'MAV–MRV', over: 'over MRV' };
  const LANDMARK_LABEL = { mev: 'MEV', mav: 'MAV', mrv: 'MRV' };

  function muscleLabel(m) {
    return m === 'other' ? 'Other' : m.charAt(0).toUpperCase() + m.slice(1);
  }

  /** The muscle a row counts toward: its own pick, else the exercise-name lookup. */
  function muscleOf(e) {
    if (e && M.MUSCLES.includes(e.muscle)) return e.muscle;
    const m = typeof root.getMuscleGroup === 'function' && e && e.name ? root.getMuscleGroup(e.name) : 'other';
    return M.MUSCLES.includes(m) ? m : 'other';
  }

  function autoMuscle(e) {
    return muscleOf(Object.assign({}, e, { muscle: null }));
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function options(list, selected) {
    return list.map(([v, label]) => '<option value="' + esc(v) + '"' + (String(selected == null ? '' : selected) === v ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }

  /** Any program shape → v2 with every week holding its own days. */
  function expand(program) {
    const p = M.readProgram(program) || M.readProgram({ schema: M.SCHEMA, name: 'New program', weeks: [{ days: [] }] });
    p.weeks = p.weeks.map(w => Object.assign({ week: w.week, label: w.label, note: w.note || '' },
      w.block ? { block: w.block } : {}, w.deload ? { deload: true } : {},
      { days: JSON.parse(JSON.stringify(M.weekDays(p, w.week))) }));
    p.blocks = p.blocks || [];
    p.volume = p.volume || {};
    return p;
  }

  function nextBlockId(p) {
    let n = p.blocks.length + 1;
    while (p.blocks.some(b => b.id === 'b' + n)) n++;
    return 'b' + n;
  }

  function loadText(e) {
    return M.formatLoad(e);
  }

  /** Week | Day | Exercise | … rows, the layout the sheet import reads. */
  function toCsv(program) {
    const p = M.readProgram(program);
    if (!p) return '';
    const blockName = id => ((p.blocks || []).find(b => b.id === id) || {}).name || '';
    const cell = v => {
      const t = String(v == null ? '' : v);
      return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const lines = [['Block', 'Week', 'Day', 'Exercise', 'Sets', 'Reps', 'RIR', 'Load', 'Rest', 'Notes']];
    p.weeks.forEach(w => {
      M.weekDays(p, w.week).forEach(d => {
        const day = (d.weekday ? M.WEEKDAYS[d.weekday - 1] + ' - ' : '') + d.label + (d.focus ? ' (' + d.focus + ')' : '');
        d.exercises.forEach(e => {
          lines.push([
            blockName(w.block), 'Week ' + w.week + (w.deload ? ' (deload)' : ''), day, e.name, e.sets,
            e.repsMin === null ? '' : e.repsMin + (e.repsMax ? '-' + e.repsMax : ''),
            e.rir === null ? '' : e.rir + (e.lastSetRir !== null ? ' (last set ' + e.lastSetRir + ')' : ''),
            loadText(e), e.restSec === null ? '' : M.formatRest(e.restSec, e.restSecMax), e.notes,
          ]);
        });
      });
    });
    return lines.map(l => l.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  function renumber(p) {
    p.weeks.forEach((w, i) => {
      const n = i + 1;
      if (/^Week \d+$/.test(w.label) || !w.label) w.label = 'Week ' + n;
      w.week = n;
    });
  }

  function nextDayId(p) {
    let max = 0;
    p.weeks.forEach(w => w.days.forEach(d => { const n = Number(String(d.dayId).replace(/\D/g, '')); if (n > max) max = n; }));
    return 'd' + (max + 1);
  }

  function newRow(week, day, fields) {
    const f = Object.assign({}, fields || {});
    if (!f.id) delete f.id;
    return Object.assign({
      id: 'w' + week + '-' + day.dayId + '-e' + Date.now().toString(36) + Math.floor(Math.random() * 1e4),
      name: '', type: null, sets: 3, repsMin: 10, repsMax: null, rir: null, lastSetRir: null, restSec: null, restSecMax: null, notes: '',
    }, f);
  }

  function restText(e) {
    return e.restSec == null ? '' : M.formatRest(e.restSec, e.restSecMax);
  }

  function mount(container, program, opts) {
    const options_ = opts || {};
    // One builder per container. Opening another (Edit, + New program, an
    // example) used to add a second set of listeners on the same element:
    // every click then ran twice, once against the program opened before,
    // so rows and days doubled and Save also wrote the old program back.
    if (typeof container.__pbUnmount === 'function') container.__pbUnmount();
    const handlers = [];
    // Events from a builder nested inside this container (the import opens
    // one under the banner) are that builder's, not this one's.
    const on = (type, fn) => {
      const own = ev => {
        const pb = ev.target && ev.target.closest ? ev.target.closest('.pb') : null;
        if (pb && pb.parentNode && pb.parentNode !== container) return undefined;
        return fn(ev);
      };
      container.addEventListener(type, own);
      handlers.push([type, own]);
    };
    const unmount = () => {
      handlers.splice(0).forEach(([t, fn]) => container.removeEventListener(t, fn));
      if (container.__pbUnmount === unmount) delete container.__pbUnmount;
    };
    container.__pbUnmount = unmount;
    const single = !!options_.single;
    const state = { program: expand(program), week: 1, saving: false, message: '', view: 'week', sheetAll: false, panel: null, repLimits: {}, linked: !single, touched: false };
    const listId = 'pbNames' + (++mountCount);
    const savedWorkouts = () => (typeof options_.workouts === 'function' ? options_.workouts() || [] : []);

    function week() { return state.program.weeks[state.week - 1]; }
    function warnings() { return M.validate(M.readProgram(state.program) || state.program); }

    function numberCell(field, value, attrs) {
      return '<input class="pb-in pb-in--num" type="number" inputmode="numeric" data-f="' + field + '" value="' + esc(value == null ? '' : value) + '"' + (attrs || '') + '>';
    }

    function rowHtml(e, di, ei, warnedIds, ss, next) {
      const warned = warnedIds.has(e.id);
      const linkedNext = !!(next && e.superset && next.superset === e.superset);
      const ssClass = ss ? ' pb-row--ss pb-ss--' + (SS_LETTERS.indexOf(ss.letter) % 4) + (ss.first ? ' is-ss-first' : '') + (ss.last ? ' is-ss-last' : '') : '';
      return '<tr class="pb-row' + (warned ? ' is-warned' : '') + ssClass + '" data-d="' + di + '" data-e="' + ei + '">'
        + '<td class="pb-name-cell">'
        + (ss ? '<span class="pb-ss-badge" title="' + esc(groupName(ss.size) + ' ' + ss.letter + ': done back to back, short rest between') + '">' + ss.letter + ss.pos + '</span>' : '')
        + '<input class="pb-in pb-in--name" data-f="name" value="' + esc(e.name) + '" placeholder="Exercise" maxlength="80" aria-label="Exercise" list="' + listId + '" autocomplete="off">'
        + (root.ExerciseVideos ? root.ExerciseVideos.button(e.name, root.coachExerciseVideos || []) : '') + '</td>'
        + '<td><select class="pb-in" data-f="type" aria-label="Type">' + options(TYPE_OPTIONS, e.type) + '</select></td>'
        + '<td><select class="pb-in pb-in--muscle" data-f="muscle" aria-label="Muscle the sets count toward">'
        + options([['', 'Auto · ' + muscleLabel(autoMuscle(e))]].concat(M.MUSCLES.map(m => [m, muscleLabel(m)])), e.muscle || '') + '</select></td>'
        + '<td><select class="pb-in pb-in--ss' + (e.superset ? ' is-on' : '') + '" data-f="superset" aria-label="Superset group" title="Same letter = superset">' + options(SUPERSET_OPTIONS, e.superset || '') + '</select></td>'
        + '<td>' + numberCell('sets', e.sets, ' min="1" max="20" aria-label="Sets"') + '</td>'
        + '<td class="pb-range">' + numberCell('repsMin', e.repsMin, ' min="1" max="100" aria-label="Reps from"') + '<span>–</span>' + numberCell('repsMax', e.repsMax, ' min="1" max="100" aria-label="Reps to"') + '</td>'
        + '<td>' + numberCell('rir', e.rir, ' min="0" max="10" step="0.5" aria-label="Target RIR"') + '</td>'
        + '<td>' + numberCell('lastSetRir', e.lastSetRir, ' min="0" max="10" step="0.5" placeholder="=" aria-label="Last-set RIR"') + '</td>'
        + '<td><input class="pb-in pb-in--load" data-f="load" value="' + esc(loadText(e)) + '" placeholder="75% / 100kg" aria-label="Load"></td>'
        + '<td><input class="pb-in pb-in--rest" data-f="rest" value="' + esc(restText(e)) + '" placeholder="2-3 min" aria-label="Rest"></td>'
        + '<td><input class="pb-in pb-in--notes" data-f="notes" value="' + esc(e.notes) + '" placeholder="Notes" maxlength="300" aria-label="Notes"></td>'
        + '<td class="pb-row-act">'
        + '<button type="button" class="pb-icon" data-act="up" title="Move up" aria-label="Move up"' + (ei === 0 ? ' disabled' : '') + '>↑</button>'
        + '<button type="button" class="pb-icon" data-act="down" title="Move down" aria-label="Move down">↓</button>'
        + (next ? '<button type="button" class="pb-icon pb-icon--ss' + (linkedNext ? ' is-on' : '') + '" data-act="ss-next" title="' + (linkedNext ? 'Split from the next exercise' : 'Superset with the next exercise') + '" aria-label="' + (linkedNext ? 'Split superset' : 'Superset with next') + '">⛓</button>' : '')
        + '<button type="button" class="pb-icon" data-act="dup-row" title="Duplicate" aria-label="Duplicate exercise">⧉</button>'
        + '<button type="button" class="pb-icon" data-act="del-row" title="Remove" aria-label="Remove exercise">✕</button>'
        + '</td></tr>';
    }

    /** " · ~48 min" — the day's estimated length (time-budget-core.js). */
    function estimateText(d) {
      const min = root.CoachTimeEfficiency ? root.CoachTimeEfficiency.estimateMinutes(d) : null;
      return min ? ' · ~' + min + ' min' : '';
    }

    function dayHtml(d, di, warnedIds, dayWarned) {
      const ss = supersetInfo(d);
      return '<section class="pb-day' + (dayWarned.has(d.dayId) ? ' is-warned' : '') + '" data-d="' + di + '">'
        + '<header class="pb-day-head">'
        + (single ? '' : '<select class="pb-in pb-in--weekday" data-f="weekday" aria-label="Weekday">' + options(WEEKDAY_OPTIONS, d.weekday) + '</select>'
          + '<input class="pb-in pb-in--label" data-f="label" value="' + esc(d.label) + '" placeholder="Lower A" maxlength="40" aria-label="Day name">')
        + '<input class="pb-in pb-in--focus" data-f="focus" value="' + esc(d.focus) + '" placeholder="Focus (optional)" maxlength="60" aria-label="Focus">'
        + (!single && options_.onSaveWorkout && d.exercises.length ? '<button type="button" class="pb-link" data-act="save-workout">Save as workout</button>' : '')
        + (root.CoachTimeEfficiency && d.exercises.length >= 3 ? '<button type="button" class="pb-link" data-act="compress-day" title="Pair exercises that don’t share muscles into supersets (every week of this day). The first heavy lift keeps its full rest.">Compress' + (estimateText(d)) + '</button>' : '')
        + (single ? '' : '<button type="button" class="pb-link" data-act="del-day">Remove day</button>')
        + '</header>'
        + '<table class="pb-table"><thead><tr><th>Exercise</th><th>Type</th><th title="The muscle these sets count toward for MEV / MAV / MRV">Muscle</th><th title="Same letter = superset">SS</th><th>Sets</th><th>Reps</th><th>RIR</th><th title="RIR on the last set; empty = same">Last set</th><th title="% of 1RM or kg">Load</th><th>Rest</th><th>Notes</th><th></th></tr></thead>'
        + '<tbody>' + d.exercises.map((e, ei) => rowHtml(e, di, ei, warnedIds, ss[ei], d.exercises[ei + 1])).join('') + '</tbody></table>'
        + '<input class="pb-in pb-quick" data-quick="' + di + '" list="' + listId + '" autocomplete="off" placeholder="Quick add: Squat 4x6-8 @2 75% 2-3min · Enter · paste a list · Bench 3x8 + Row 3x10 = superset" aria-label="Quick add exercise">'
        + (!single && savedWorkouts().length ? '<select class="pb-in pb-insert" data-insert="' + di + '" aria-label="Insert a saved workout"><option value="">+ Insert a saved workout…</option>'
          + savedWorkouts().map(w => '<option value="' + esc(w.id) + '">' + esc(w.name) + ' (' + w.exercises.length + ')</option>').join('') + '</select>' : '')
        + '</section>';
    }

    // Suggestions for every exercise name field: this program's names first, then the catalogue.
    function datalistHtml() {
      const own = new Map();
      state.program.weeks.forEach(w => w.days.forEach(d => d.exercises.forEach(e => {
        const k = e.name.trim().toLowerCase();
        if (k && !own.has(k)) own.set(k, e.name.trim());
      })));
      (typeof options_.exerciseNames === 'function' ? options_.exerciseNames() || [] : []).forEach(n => {
        const k = String(n).trim().toLowerCase();
        if (k && !own.has(k)) own.set(k, String(n).trim());
      });
      const rest = [];
      catalogueNames().forEach((name, k) => { if (!own.has(k)) rest.push(name); });
      return '<datalist id="' + listId + '">' + Array.from(own.values()).concat(rest).map(n => '<option value="' + esc(n) + '">').join('') + '</datalist>';
    }

    function warnHtml(here, otherWeeks) {
      if (!here.length && !otherWeeks.length) return '';
      return '<div class="pb-warn"><strong>Check before saving</strong><ul>' + here.map(x => '<li>' + esc(x.message) + '</li>').join('')
        + (otherWeeks.length ? '<li>Also warnings in ' + otherWeeks.map(n => 'W' + n).join(', ') + '.</li>' : '') + '</ul></div>';
    }

    // After a row edit: update warnings, highlights and counts without
    // replacing the inputs (a full render would drop keyboard focus).
    function refresh() {
      syncIfTouched();
      const list = warnings();
      const here = list.filter(x => x.week === state.week);
      const otherWeeks = Array.from(new Set(list.filter(x => x.week !== state.week).map(x => x.week)));
      const slot = container.querySelector('.pb-warn-slot');
      if (slot) slot.innerHTML = warnHtml(here, otherWeeks);
      const ids = new Set(here.map(x => x.exerciseId).filter(Boolean));
      const days = new Set(here.filter(x => x.dayId && !x.exerciseId).map(x => x.dayId));
      container.querySelectorAll('.pb-day').forEach(sec => {
        const day = week().days[Number(sec.dataset.d)];
        if (!day) return;
        sec.classList.toggle('is-warned', days.has(day.dayId));
        sec.querySelectorAll('.pb-row').forEach(tr => {
          const ex = day.exercises[Number(tr.dataset.e)];
          tr.classList.toggle('is-warned', !!ex && ids.has(ex.id));
        });
      });
      container.querySelectorAll('.pb-tab').forEach(tab => tab.classList.toggle('has-warn', list.some(x => x.week === Number(tab.dataset.week))));
      const s = M.stats(M.readProgram(state.program) || state.program);
      const stats = container.querySelector('.pb-stats');
      if (stats) stats.textContent = statsText(s);
    }

    function statsText(s) {
      if (single) return s.exerciseCount + ' rows';
      return (s.blockCount ? s.blockCount + (s.blockCount === 1 ? ' block · ' : ' blocks · ') : '') + s.weekCount + ' wk'
        + (s.breakCount ? ' (' + s.breakCount + ' off)' : '') + ' · ' + s.dayCount + ' days/wk · ' + s.exerciseCount + ' rows';
    }

    // ── Linked weeks ────────────────────────────────────────────────────────
    // The later weeks of the open week's block (breaks skipped).
    function linkedWeeks() {
      const r = currentRun();
      const out = [];
      if (single || !r || week().break) return out;
      for (let n = state.week + 1; n <= r.to; n++) if (!state.program.weeks[n - 1].break) out.push(n);
      return out;
    }

    function touched() { state.touched = true; }

    function syncIfTouched() {
      if (!state.touched) return;
      state.touched = false;
      if (state.linked) syncLater();
    }

    // Later weeks of the block take this week's days and rows (order, names,
    // supersets, rest, notes) and keep their own sets, reps, RIR and load.
    function syncLater() {
      const src = week();
      linkedWeeks().forEach(n => {
        const w = state.program.weeks[n - 1];
        w.days = src.days.map(sd => {
          const old = w.days.find(d => d.dayId === sd.dayId);
          const oldRows = old ? old.exercises : [];
          const used = new Set();
          const sameCount = oldRows.length === sd.exercises.length;
          const exercises = sd.exercises.map((se, i) => {
            let m = oldRows.find(o => !used.has(o) && rowKey(o.id) === rowKey(se.id));
            if (!m) { const k = nameKey(sd.exercises, i); m = oldRows.find((o, j) => !used.has(o) && nameKey(oldRows, j) === k); }
            if (!m && sameCount && !used.has(oldRows[i])) m = oldRows[i];
            if (!m) return Object.assign(clone(se), { id: 'w' + n + '-' + rowKey(se.id) });
            used.add(m);
            const row = Object.assign({}, m);
            LINKED_FIELDS.forEach(f => { row[f] = se[f]; });
            LINKED_OPTIONAL.forEach(f => { if (se[f]) row[f] = se[f]; else delete row[f]; });
            return row;
          });
          return Object.assign({}, old || {}, { dayId: sd.dayId, weekday: sd.weekday, label: sd.label, focus: sd.focus, notes: sd.notes, exercises });
        });
      });
    }

    function blockIndex(id) {
      return state.program.blocks.findIndex(b => b.id === id);
    }

    function runs() {
      return M.blockRuns(M.readProgram(state.program) || state.program);
    }

    function currentRun() {
      return runs().find(r => r.from <= state.week && state.week <= r.to);
    }

    // Week tabs grouped by mesocycle.
    function tabsHtml(list) {
      return runs().map(r => {
        const bi = r.block ? blockIndex(r.block.id) : -1;
        const tabs = [];
        for (let n = r.from; n <= r.to; n++) {
          const wk = state.program.weeks[n - 1];
          const title = wk.break ? 'Week off: ' + M.BREAK_REASONS[wk.break] + (wk.note ? ' · ' + wk.note : '') : wk.deload ? 'Deload week' : '';
          tabs.push('<button type="button" role="tab" class="pb-tab' + (n === state.week ? ' is-active' : '') + (list.some(x => x.week === n) ? ' has-warn' : '') + (wk.deload ? ' is-deload' : '') + (wk.break ? ' is-break' : '')
            + '" aria-selected="' + (n === state.week) + '" data-week="' + n + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>W' + n + (wk.break ? '<small>off</small>' : wk.deload ? '<small>D</small>' : '') + '</button>');
        }
        return '<div class="pb-run' + (r.block ? ' pb-run--b' + (bi % 6) : '') + '">'
          + (r.block ? '<div class="pb-run-head" title="' + esc(r.block.goal) + '">' + esc(r.block.name) + ' <span>W' + r.from + (r.to > r.from ? '–' + r.to : '') + '</span></div>' : (state.program.blocks.length ? '<div class="pb-run-head pb-run-head--none">No block</div>' : ''))
          + '<div class="pb-run-tabs">' + tabs.join('') + '</div></div>';
      }).join('');
    }

    // Label, block, deload and note of the open week; name and goal of its block.
    function weekMetaHtml() {
      const w = week();
      const blk = w.block ? state.program.blocks.find(b => b.id === w.block) : null;
      return '<div class="pb-weekmeta">'
        + '<label class="pb-meta"><span>Week name</span><input class="pb-in" data-wf="label" value="' + esc(w.label) + '" maxlength="40"></label>'
        + '<label class="pb-meta"><span>Mesocycle</span><select class="pb-in" data-wf="block"><option value="">No block</option>'
        + state.program.blocks.map(b => '<option value="' + esc(b.id) + '"' + (b.id === w.block ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('') + '</select></label>'
        + (w.break
          ? '<label class="pb-meta"><span>Week off for</span><select class="pb-in" data-wf="break">' + options(BREAK_OPTIONS, w.break) + '</select></label>'
          : '<label class="pb-meta pb-meta--check"><input type="checkbox" data-wf="deload"' + (w.deload ? ' checked' : '') + '><span>Deload week</span></label>')
        + '<label class="pb-meta pb-meta--grow"><span>Week note (the client sees it)</span><input class="pb-in" data-wf="note" value="' + esc(w.note) + '" maxlength="300" placeholder="' + (w.break ? 'e.g. Walk 8k steps a day, back on Monday the 12th' : 'e.g. Push the last set of each lift') + '"></label>'
        + (blk ? '<label class="pb-meta"><span>Block name</span><input class="pb-in" data-bf="name" value="' + esc(blk.name) + '" maxlength="40"></label>'
          + '<label class="pb-meta pb-meta--grow"><span>Block goal</span><input class="pb-in" data-bf="goal" value="' + esc(blk.goal) + '" maxlength="200" placeholder="e.g. Volume: 10 → 16 sets for quads"></label>'
          + '<button type="button" class="pb-link pb-link--danger" data-act="del-block" title="The weeks stay; they just leave the block">Remove block</button>' : '')
        + '</div>';
    }

    function numField(key, label, value, attrs) {
      return '<label class="pb-meta"><span>' + label + '</span><input class="pb-in pb-in--num" type="number" data-pp="' + key + '" value="' + esc(value == null ? '' : value) + '"' + (attrs || '') + '></label>';
    }

    function panelHtml() {
      const pn = state.panel;
      if (!pn) return '';
      if (pn.kind === 'gaps') return state.view === 'week' ? gapsPanelHtml() : '';
      if (pn.kind === 'break') {
        return '<div class="pb-panel" data-panel="break"><div class="pb-panel-title">Week off</div>'
          + '<div class="pb-panel-grid">'
          + '<label class="pb-meta"><span>Reason</span><select class="pb-in" data-pp="reason">' + options(BREAK_OPTIONS, pn.reason) + '</select></label>'
          + numField('weeks', 'Weeks', pn.weeks, ' min="1" max="8"')
          + numField('after', 'After week', pn.after, ' min="0" max="' + state.program.weeks.length + '" title="0 = before week 1"')
          + '<label class="pb-meta pb-meta--wide"><span>Note for the client</span><input class="pb-in" data-pp="note" value="' + esc(pn.note) + '" maxlength="300" placeholder="e.g. Holiday: stay active, walk daily"></label>'
          + '</div>'
          + '<p class="pb-panel-note">The weeks after it move back. A break has no sessions; the client sees it as a week off with your note. Progression, Copy week and the Sheet step over it, and a break inside a mesocycle stays part of it.</p>'
          + '<div class="pb-panel-acts"><button type="button" class="mp-btn" data-act="break-create">Add break</button><button type="button" class="pb-link" data-act="panel-close">Cancel</button></div></div>';
      }
      if (pn.kind === 'meso') {
        return '<div class="pb-panel" data-panel="meso"><div class="pb-panel-title">New mesocycle</div>'
          + '<div class="pb-panel-grid">'
          + '<label class="pb-meta pb-meta--grow"><span>Name</span><input class="pb-in" data-pp="name" value="' + esc(pn.name) + '" maxlength="40" placeholder="Accumulation"></label>'
          + numField('weeks', 'Weeks', pn.weeks, ' min="1" max="16"')
          + '<label class="pb-meta"><span>Start from</span><select class="pb-in" data-pp="from"><option value="copy"' + (pn.from === 'copy' ? ' selected' : '') + '>Copy of W' + mesoSourceWeek(pn) + '</option><option value="empty"' + (pn.from === 'empty' ? ' selected' : '') + '>Empty weeks</option></select></label>'
          + (mesoStepsUp(pn) ? numField('pctUp', '+ %1RM', pn.pctUp, ' min="-20" max="20" step="0.5" title="Load step on rows with a % load"')
            + numField('kgUp', '+ kg', pn.kgUp, ' min="-50" max="50" step="0.25" title="Load step on rows with a kg load"') : '')
          + '<label class="pb-meta pb-meta--check"><input type="checkbox" data-pp="deloadLast"' + (pn.deloadLast ? ' checked' : '') + '><span>Last week is a deload</span></label>'
          + '<label class="pb-meta pb-meta--wide"><span>Goal</span><input class="pb-in" data-pp="goal" value="' + esc(pn.goal) + '" maxlength="200" placeholder="' + (mesoStepsUp(pn) ? 'e.g. +2 sets / muscle, reps 8 → 11' : 'e.g. MEV, reps 8 → 11, RIR 3 → 1') + '"></label>'
          + '</div>'
          + '<p class="pb-panel-note">' + (mesoReusesFirst(pn)
            ? 'W1' + ((pn.weeks || 0) > 1 ? '–W' + Math.min(16, pn.weeks) : '') + ' become this block'
            : 'Adds ' + (pn.weeks || 0) + ' weeks after W' + state.program.weeks.length + (state.program.weeks.length + (pn.weeks || 0) > M.LIMITS.weeks ? ' (only up to ' + M.LIMITS.weeks + ' weeks fit)' : ''))
          + '. Set the progression across them next.</p>'
          + '<p class="pb-panel-note">' + (mesoStepsUp(pn)
            ? 'Starts from the first week of the block before (reps back at its start, load up by the step above); Progression then adds sets per muscle over that block and holds them for every week.'
            : 'The first mesocycle sits at MEV: the same sets every week while the reps go up. Volume rises only in the next mesocycle.') + '</p>'
          + '<div class="pb-panel-acts"><button type="button" class="mp-btn" data-act="meso-create">Add mesocycle</button><button type="button" class="pb-link" data-act="panel-close">Cancel</button></div></div>';
      }
      const deloadOk = pn.to > pn.from;
      return '<div class="pb-panel" data-panel="progress"><div class="pb-panel-title">Progression · W' + pn.from + ' → W' + pn.to + '</div>'
        + '<p class="pb-panel-note">Rebuilds W' + pn.from + '–W' + pn.to + ' from W' + pn.from + ' (exercises, rest and notes as in W' + pn.from + '). Sets stay the same every week of the block; reps, RIR and load progress. Edit single weeks afterwards as you like.</p>'
        + '<div class="pb-panel-grid">'
        + numField('from', 'From week', pn.from, ' min="1" max="' + state.program.weeks.length + '"')
        + numField('to', 'To week', pn.to, ' min="1" max="' + state.program.weeks.length + '"')
        + numField('rirStart', 'RIR first wk', pn.rirStart, ' min="0" max="10" step="0.5" placeholder="keep"')
        + numField('rirEnd', 'RIR last wk', pn.rirEnd, ' min="0" max="10" step="0.5" placeholder="keep"')
        + '<label class="pb-meta"><span>Block volume</span><select class="pb-in" data-pp="volume">'
        + options([['mev', 'MEV (baseline)']].concat(prevRunOf(pn.from) ? [['step', 'Block before + sets']] : []).concat([['keep', 'Keep W' + pn.from + ' sets']]), pn.volume) + '</select></label>'
        + (pn.volume === 'step' ? numField('setsStep', '+ sets / muscle', pn.setsStep, ' min="0" max="10"') : '')
        + numField('setsMax', 'Max sets / exercise', pn.setsMax, ' min="1" max="20"')
        + numField('repsPerWeek', '+ reps / wk', pn.repsPerWeek, ' min="-10" max="10" title="Moves each rep range, e.g. +1: 8-10 → 9-11 → 10-12"')
        + repLimitField('limitCompound', 'Rep range limit · compound', pn.limitCompound, '6-10')
        + repLimitField('limitIsolation', 'Rep range limit · isolation', pn.limitIsolation, '10-15')
        + numField('pctPerWeek', '+ %1RM / wk', pn.pctPerWeek, ' min="-20" max="20" step="0.5"')
        + numField('kgPerWeek', '+ kg / wk', pn.kgPerWeek, ' min="-50" max="50" step="0.25"')
        + '<label class="pb-meta pb-meta--check"><input type="checkbox" data-pp="deloadLast"' + (pn.deloadLast && deloadOk ? ' checked' : '') + (deloadOk ? '' : ' disabled') + '><span>Last week is a deload (½ sets, RIR +2, load −10%)</span></label>'
        + '</div>'
        + (pn.volume === 'keep' ? '' : '<p class="pb-panel-note">' + (pn.volume === 'step'
          ? 'Each muscle holds the sets of the block before plus ' + (Number(pn.setsStep) || 0) + ' (never past its MRV)'
          : 'Each muscle holds its MEV') + ' every training week, shared over its exercises (see Volume for the numbers). Rows counted as Other keep their sets.</p>')
        + '<div class="pb-rep-preview" data-rep-preview>' + repPreviewHtml(pn) + '</div>'
        + '<div class="pb-panel-acts"><button type="button" class="mp-btn" data-act="progress-apply"' + (pn.to > pn.from ? '' : ' disabled') + '>Fill W' + pn.from + '–W' + pn.to + '</button><button type="button" class="pb-link" data-act="panel-close">Cancel</button></div></div>';
    }

    // A rep-range barrier: reps rise each week until the top of the range meets it.
    function repLimitField(key, label, value, example) {
      return '<label class="pb-meta"><span>' + label + '</span><input class="pb-in" data-pp="' + key + '" value="' + esc(value || '') + '" maxlength="9" placeholder="none · e.g. ' + example + '" title="The highest the rep range may go. Reps go up each week until the top of the range reaches this limit, then hold, and the athlete\'s app adds weight instead (empty = no limit)"></label>';
    }

    const rangeTxt = r => (r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1]);

    // Where each type's rep range ends up, so the ceiling is plain before
    // the weeks are filled: athletes never go past the top of the week's
    // range (their app adds weight there), so this is the most reps asked.
    function repPreviewHtml(pn) {
      const from = Math.max(1, Math.round(Number(pn.from) || 1));
      const to = Math.round(Number(pn.to) || 1);
      let pv = null;
      try {
        pv = M.repRangePreview(state.program, from, to, {
          repsPerWeek: pn.repsPerWeek, deloadLast: pn.deloadLast && to > from,
          repLimits: { compound: pn.limitCompound, isolation: pn.limitIsolation },
        });
      } catch { pv = null; }
      if (!pv || (!pv.compound && !pv.isolation)) return '';
      const line = (label, r) => {
        if (!r) return '';
        const moved = r.end[0] !== r.start[0] || r.end[1] !== r.start[1];
        const cap = r.limit
          ? 'limit ' + rangeTxt([r.limit.min, r.limit.max]) + (moved || r.end[1] >= r.limit.max ? ', then reps hold and load goes up' : '')
          : (r.rising ? 'no limit' : 'reps stay put');
        return '<li' + (r.rising ? ' class="is-rising"' : '') + '><b>' + label + '</b> · ' + esc(r.name) + ': '
          + rangeTxt(r.start) + ' reps (W' + from + ') → <b>' + rangeTxt(r.end) + '</b> (W' + pv.endWeek + ') · ' + cap + '</li>';
      };
      const rising = [pv.compound, pv.isolation].filter(r => r && r.rising);
      return '<div class="pb-rep-preview-title">Rep range by W' + pv.endWeek + '</div>'
        + '<ul>' + line('Compound', pv.compound) + line('Isolation', pv.isolation) + '</ul>'
        + (rising.length
          ? '<p class="pb-warn">No rep range limit for ' + rising.map(r => (r === pv.compound ? 'compound' : 'isolation')).join(' or ')
            + ' lifts: reps go up +' + (Number(pn.repsPerWeek) || 0) + ' every week and never stop. Set a limit (e.g. '
            + (rising[0] === pv.compound ? '6-10' : '10-15') + ') so reps hold at its top and the load goes up instead.</p>'
          : '<p class="pb-panel-note">The top of each week\'s range is a ceiling for the athlete: once they reach it, their app adds weight and starts again at the bottom of the range.</p>');
    }

    function progressPanelFor(run) {
      const r = run || currentRun() || { from: state.week, to: state.program.weeks.length, deloads: [] };
      const rows = (week() && M.weekDays(M.readProgram(state.program) || state.program, r.from)) || [];
      const firstRir = rows.reduce((v, d) => (v !== null ? v : (d.exercises.find(e => e.rir !== null) || {}).rir ?? null), null);
      return {
        kind: 'progress', from: r.from, to: r.to,
        rirStart: firstRir !== null ? firstRir : 3, rirEnd: firstRir !== null ? Math.max(0, firstRir - 2) : 1,
        volume: prevRunOf(r.from) ? 'step' : 'mev', setsStep: 2, setsMax: 8, repsPerWeek: 1, pctPerWeek: 0, kgPerWeek: 0,
        limitCompound: state.repLimits.compound || '', limitIsolation: state.repLimits.isolation || '',
        deloadLast: r.deloads.includes(r.to) || r.to - r.from >= 3,
      };
    }

    // Titles and button labels that follow the panel's numbers.
    function updatePanelText() {
      const el = container.querySelector('.pb-panel');
      if (!el) return;
      const fresh = container.ownerDocument.createElement('div');
      fresh.innerHTML = panelHtml();
      ['.pb-panel-title', '.pb-panel-note', '[data-rep-preview]', '.pb-panel-acts .mp-btn'].forEach(sel => {
        const a = el.querySelector(sel);
        const b = fresh.querySelector(sel);
        if (a && b) { a.innerHTML = b.innerHTML; if ('disabled' in a) a.disabled = b.disabled; }
      });
    }

    // ── Volume (MEV / MAV / MRV) ────────────────────────────────────────────
    function lmFor(m) {
      return M.landmarks(state.program, m);
    }

    function setsCell(n, lm) {
      const zone = M.volumeZone(n, lm);
      return '<span class="pb-vz pb-vz--' + (zone || 'none') + '" title="' + esc(zone ? n + ' sets: ' + ZONE_TEXT[zone] : n + ' sets') + '">' + n + '</span>';
    }

    // One line under the week bar: this week's sets per muscle, coloured by zone.
    function weekVolumeHtml() {
      const sets = M.muscleSets(state.program, state.week, muscleOf);
      const list = Object.keys(sets).filter(m => sets[m] > 0).sort((a, b) => (a === 'other') - (b === 'other') || sets[b] - sets[a]);
      if (!list.length) return '';
      return '<div class="pb-volline" data-volline><span class="pb-volline-label">Sets this week</span>'
        + list.map(m => {
          const lm = lmFor(m);
          return '<span class="pb-volchip pb-vz--' + (M.volumeZone(sets[m], lm) || 'none') + '" title="' + esc(lm ? 'MEV ' + lm.mev + ' · MAV ' + lm.mav + ' · MRV ' + lm.mrv : 'No landmarks') + '">'
            + esc(muscleLabel(m)) + ' <strong>' + sets[m] + '</strong>' + (lm ? '<small>/' + lm.mrv + '</small>' : '') + '</span>';
        }).join('')
        + '<button type="button" class="pb-link" data-act="view-volume">Volume…</button>'
        + (root.ProgramAuditCore ? '<button type="button" class="pb-link" data-act="gaps-open">Find gaps…</button>' : '') + '</div>';
    }

    // ── Gaps (program-audit-core.js) ────────────────────────────────────────
    function gapReport() {
      const days = week().days.map(d => ({ name: d.label, exercises: d.exercises.map(e => ({ name: e.name, sets: e.sets, muscle: e.muscle })) }));
      return root.ProgramAuditCore.auditDays(days, { gear: state.gear || 'gym' });
    }

    function gapsPanelHtml() {
      const A = root.ProgramAuditCore;
      const r = week().break ? null : gapReport();
      state.panel.report = r;
      // Undo puts the whole program back, so it goes once anything else changes.
      const u = state.panel.undo;
      if (u && !u.after) u.after = JSON.stringify(state.program);
      else if (u && u.after !== JSON.stringify(state.program)) state.panel.undo = null;
      const later = state.linked ? linkedWeeks() : [];
      const total = r ? r.gaps.length + r.moreGaps : 0;
      return '<div class="pb-panel" data-panel="gaps"><div class="pb-panel-title">Gaps in W' + state.week + '</div>'
        + (!r ? '<p class="pb-panel-note">No sets to check in this week yet.</p>'
          : '<div class="pb-gaps"><div class="pb-gaps-main">'
            + '<label class="pb-meta"><span>Client’s equipment</span><select class="pb-in" data-gear>' + options(root.ExerciseSwaps.GEAR.map(g => [g.id, g.label]), state.gear || 'gym') + '</select></label>'
            + (state.panel.undo ? '<p class="pb-panel-note" role="status">' + esc(state.panel.undo.text) + ' <button type="button" class="pb-link" data-act="gaps-undo">Undo</button></p>' : '')
            + (total ? '<ul>' + r.gaps.map((g, gi) => '<li><strong>' + esc(g.label) + '</strong> <span>' + esc(A.gapText(g)) + '</span>'
              + '<div class="pb-gap-fixes">' + (g.fixes.map((f, fi) => '<button type="button" class="mp-btn mp-btn--ghost" data-act="gaps-fix" data-g="' + gi + '" data-x="' + fi + '">' + esc(A.fixText(f))
                + '<small>' + esc(f.day) + ' · ' + f.before + ' → ' + f.after + ' sets a week</small></button>').join('') || '<span class="pb-panel-note">No good fix with this equipment.</span>') + '</div></li>').join('') + '</ul>'
              : '<p class="pb-panel-note">No gaps found. Every main muscle and region gets work this week.</p>')
            + (r.moreGaps ? '<p class="pb-panel-note">' + r.moreGaps + ' more after these.</p>' : '')
            + (total && later.length ? '<p class="pb-panel-note">Fixes also go to W' + later[0] + (later.length > 1 ? '–W' + later[later.length - 1] : '') + '. Deload weeks keep their set counts.</p>' : '')
            + '</div>' + root.RegionMap.render(root.RegionMap.fromMuscles(r.muscles)) + '</div>')
        + '<div class="pb-panel-acts"><button type="button" class="pb-link" data-act="panel-close">Close</button></div></div>';
    }

    // A fix goes on this week's rows; with linked weeks on, syncLater() then
    // carries the new or renamed row on. Set counts and loads belong to each
    // week, so those are changed here.
    function applyGapFix(f) {
      const before = clone(state.program);
      const day = week().days[f.dayIndex];
      const row = day.exercises.find(e => e.name.trim().toLowerCase() === f.name.toLowerCase());
      const weeks = state.linked ? linkedWeeks() : [];
      const twins = row ? weeks.map(n => {
        const w = state.program.weeks[n - 1];
        const d = w.days.find(x => x.dayId === day.dayId);
        const e = d && d.exercises.find(x => x.name.trim().toLowerCase() === row.name.trim().toLowerCase());
        return e ? { e, deload: !!w.deload } : null;
      }).filter(Boolean) : [];
      if (f.type === 'add') {
        day.exercises.push(newRow(state.week, day, { name: f.name, type: M.guessType(f.name), sets: f.sets, repsMin: 10, repsMax: 12, rir: 2, restSec: 90 }));
      } else if (f.type === 'more') {
        row.sets = Math.min(20, row.sets + f.sets);
        twins.forEach(t => { if (!t.deload) t.e.sets = Math.min(20, t.e.sets + f.sets); });
      } else {
        // The old lift's kilos, notes and muscle pick don't fit the new one.
        [row].concat(twins.map(t => t.e)).forEach(e => { delete e.loadKg; delete e.loadPct; delete e.muscle; e.notes = ''; });
        row.name = f.to;
        row.type = M.guessType(f.to);
      }
      touched();
      state.panel.undo = { program: before, text: (f.type === 'swap' ? 'Swapped ' + f.name + ' for ' + f.to : 'Added ' + f.sets + ' sets of ' + f.name) + '.' };
    }

    // The panel follows edits to the rows without redrawing the inputs.
    function refreshGaps() {
      const el = container.querySelector('[data-panel="gaps"]');
      if (!el) return;
      const fresh = container.ownerDocument.createElement('div');
      fresh.innerHTML = gapsPanelHtml();
      el.replaceWith(fresh.firstChild);
    }

    function refreshWeekVolume() {
      refreshGaps();
      const el = container.querySelector('[data-volline]');
      if (!el) return;
      const fresh = container.ownerDocument.createElement('div');
      fresh.innerHTML = weekVolumeHtml();
      if (fresh.firstChild) el.replaceWith(fresh.firstChild);
    }

    // Volume view: landmarks per muscle (editable) and each week's sets.
    function volumeHtml() {
      const { from, to } = sheetRange();
      const cols = [];
      for (let n = from; n <= to; n++) cols.push(n);
      const perWeek = cols.map(n => M.muscleSets(state.program, n, muscleOf));
      const used = M.MUSCLES.filter(m => perWeek.some(w => w[m] > 0));
      const other = perWeek.some(w => w.other > 0);
      const custom = Object.keys(state.program.volume || {}).length;
      const head = '<tr><th class="pb-sheet-ex">Muscle</th><th title="Minimum effective volume">MEV</th><th title="Maximum adaptive volume">MAV</th><th title="Maximum recoverable volume">MRV</th>'
        + cols.map(n => colHead(n)).join('') + '</tr>';
      const rows = used.map(m => {
        const lm = lmFor(m);
        const own = !!(state.program.volume && state.program.volume[m]);
        return '<tr><td class="pb-sheet-ex">' + esc(muscleLabel(m)) + (own ? ' <small class="pb-own" title="Set for this program">●</small>' : '') + '</td>'
          + ['mev', 'mav', 'mrv'].map(k => '<td><input class="pb-in pb-in--num pb-lm" type="number" min="0" max="60" data-lm="' + m + '" data-lk="' + k + '" value="' + esc(lm ? lm[k] : '') + '" aria-label="' + esc(muscleLabel(m) + ' ' + LANDMARK_LABEL[k]) + '"></td>').join('')
          + perWeek.map((w, i) => '<td data-vcell="' + m + '|' + cols[i] + '">' + setsCell(w[m] || 0, lm) + '</td>').join('') + '</tr>';
      }).join('');
      const otherRow = other ? '<tr><td class="pb-sheet-ex">Other</td><td colspan="3" class="pb-sheet-off">Pick a muscle in the Week view</td>'
        + perWeek.map(w => '<td>' + setsCell(w.other || 0, null) + '</td>').join('') + '</tr>' : '';
      return '<div class="pb-sheet-wrap">'
        + '<p class="pb-panel-note">Hard sets per muscle per week. <strong>MEV</strong> is the least that still grows, <strong>MAV</strong> where most growth happens, <strong>MRV</strong> the most that can be recovered from. '
        + 'The numbers start from common ballparks; change them for this client (the program keeps them).</p>'
        + '<div class="pb-legend"><span class="pb-vz pb-vz--below">below MEV</span><span class="pb-vz pb-vz--productive">MEV–MAV</span><span class="pb-vz pb-vz--high">MAV–MRV</span><span class="pb-vz pb-vz--over">over MRV</span>'
        + (custom ? '<button type="button" class="pb-link" data-act="lm-reset">Reset landmarks to defaults</button>' : '') + '</div>'
        + '<table class="pb-sheet pb-vol"><thead>' + head + '</thead><tbody>'
        + (rows + otherRow || '<tr><td colspan="' + (cols.length + 4) + '">No exercises yet.</td></tr>') + '</tbody></table></div>';
    }

    function refreshVolumeCells() {
      const fresh = container.ownerDocument.createElement('div');
      fresh.innerHTML = volumeHtml();
      container.querySelectorAll('[data-vcell]').forEach(td => {
        const twin = fresh.querySelector('[data-vcell="' + td.dataset.vcell + '"]');
        if (twin) td.innerHTML = twin.innerHTML;
      });
    }

    // The mesocycle before the one that starts at (or holds) week `from`.
    function prevRunOf(from) {
      const list = runs();
      const i = list.findIndex(r => r.from <= from && from <= r.to);
      return i > 0 ? list[i - 1] : null;
    }

    // A new mesocycle copies the first training week of the last one: reps
    // start over there, the volume steps up in its progression.
    function mesoSourceWeek(pn) {
      if (mesoReusesFirst(pn)) return 1;
      const last = runs().slice(-1)[0];
      if (!last) return 1;
      let w = last.from;
      while (w < last.to && (last.deloads.includes(w) || last.breaks.includes(w))) w++;
      return w;
    }

    // Whether the new mesocycle follows another (copies it, load and sets up).
    function mesoStepsUp(pn) {
      return pn.from === 'copy' && !mesoReusesFirst(pn) && state.program.weeks.some(w => w.days.some(d => d.exercises.length));
    }

    // A one-week program without a block becomes the block's first week.
    function mesoReusesFirst(pn) {
      const p = state.program;
      return p.weeks.length === 1 && !p.weeks[0].block && (pn.from === 'copy' || !p.weeks[0].days.some(d => d.exercises.length));
    }

    // ── Sheet: the open block (or every week) as one grid ──────────────────
    function sheetRange() {
      const r = currentRun();
      return state.sheetAll || !r ? { from: 1, to: state.program.weeks.length } : r;
    }

    // Rows of one day across weeks, matched by exercise name (the 2nd squat
    // in a day is its own row).
    function sheetRows(dayId, from, to) {
      const keys = [];
      const cells = new Map();
      for (let n = from; n <= to; n++) {
        const d = state.program.weeks[n - 1].days.find(x => x.dayId === dayId);
        if (!d) continue;
        const seen = {};
        d.exercises.forEach((e, i) => {
          const base = e.name.trim().toLowerCase();
          seen[base] = (seen[base] || 0) + 1;
          const key = base + '#' + seen[base];
          if (!cells.has(key)) { cells.set(key, { key, name: e.name, weeks: {} }); keys.push(key); }
          cells.get(key).weeks[n] = i;
        });
      }
      return keys.map(k => cells.get(k));
    }

    function sheetDays(from, to) {
      const out = [];
      for (let n = from; n <= to; n++) {
        state.program.weeks[n - 1].days.forEach(d => { if (!out.some(x => x.dayId === d.dayId)) out.push({ dayId: d.dayId, label: d.label, weekday: d.weekday }); });
      }
      return out.sort((a, b) => (a.weekday || 99) - (b.weekday || 99));
    }

    function colHead(n) {
      const w = state.program.weeks[n - 1];
      return '<th class="' + (w.break ? 'is-break' : w.deload ? 'is-deload' : '') + '"' + (w.break ? ' title="' + esc(M.BREAK_REASONS[w.break]) + '"' : '') + '>W' + n + (w.break ? ' · off' : w.deload ? ' · D' : '') + '</th>';
    }

    function sheetHtml() {
      const { from, to } = sheetRange();
      const cols = [];
      for (let n = from; n <= to; n++) cols.push(n);
      const p = state.program;
      const head = '<tr><th class="pb-sheet-ex">Exercise</th>' + cols.map(n => colHead(n)).join('') + '</tr>';
      const days = sheetDays(from, to);
      const totals = cols.map(n => p.weeks[n - 1].days.reduce((t, d) => t + d.exercises.reduce((m, e) => m + (Number(e.sets) || 0), 0), 0));
      const body = days.map(d => {
        const rows = sheetRows(d.dayId, from, to);
        const dayHead = '<tr class="pb-sheet-day"><th colspan="' + (cols.length + 1) + '">' + esc((d.weekday ? M.WEEKDAYS[d.weekday - 1] + ' · ' : '') + d.label) + '</th></tr>';
        const lines = rows.map(r => '<tr><td class="pb-sheet-ex"><input class="pb-in pb-in--name" data-sn="' + esc(d.dayId) + '" data-key="' + esc(r.key) + '" value="' + esc(r.name) + '" aria-label="Exercise name"></td>'
          + cols.map(n => {
            const wd = p.weeks[n - 1].days.find(x => x.dayId === d.dayId);
            if (!wd) return '<td class="pb-sheet-off">—</td>';
            const i = r.weeks[n];
            const e = i !== undefined ? wd.exercises[i] : null;
            return '<td><input class="pb-in pb-cell" data-sw="' + n + '" data-sd="' + esc(d.dayId) + '" data-key="' + esc(r.key) + '" value="' + esc(e ? M.formatCell(e) : '') + '" placeholder="—" aria-label="' + esc(r.name) + ' week ' + n + '"></td>';
          }).join('') + '</tr>').join('');
        const setRow = '<tr class="pb-sheet-sum"><td>Sets</td>' + cols.map(n => {
          const wd = p.weeks[n - 1].days.find(x => x.dayId === d.dayId);
          return '<td>' + (wd ? wd.exercises.reduce((m, e) => m + (Number(e.sets) || 0), 0) : '') + '</td>';
        }).join('') + '</tr>';
        const add = '<tr><td colspan="' + (cols.length + 1) + '"><input class="pb-in pb-quick" data-sadd="' + esc(d.dayId) + '" placeholder="+ Exercise in every week shown: Squat 3x8 @3 — Enter" aria-label="Add exercise to every week"></td></tr>';
        return dayHead + lines + setRow + add;
      }).join('');
      const foot = '<tr class="pb-sheet-total"><td>Total sets</td>' + totals.map(t => '<td>' + t + '</td>').join('') + '</tr>';
      return '<div class="pb-sheet-wrap"><p class="pb-panel-note">Each cell is sets×reps @RIR/last-set RIR and an optional load (75% or 100kg), e.g. <code>4×6-8 @2/1 75%</code>. Clear a cell to drop the exercise from that week. Rest and notes are edited in the Week view.</p>'
        + '<table class="pb-sheet"><thead>' + head + '</thead><tbody>' + (days.length ? body : '<tr><td>No training days yet.</td></tr>') + foot + '</tbody></table></div>';
    }

    function findCell(n, dayId, key) {
      const d = state.program.weeks[n - 1] && state.program.weeks[n - 1].days.find(x => x.dayId === dayId);
      if (!d) return { day: null, index: -1 };
      const seen = {};
      const index = d.exercises.findIndex(e => {
        const base = e.name.trim().toLowerCase();
        seen[base] = (seen[base] || 0) + 1;
        return base + '#' + seen[base] === key;
      });
      return { day: d, index };
    }

    function render() {
      syncIfTouched();
      const p = state.program;
      const w = week();
      const list = warnings();
      const here = list.filter(x => x.week === state.week);
      const warnedIds = new Set(here.map(x => x.exerciseId).filter(Boolean));
      const dayWarned = new Set(here.filter(x => x.dayId && !x.exerciseId).map(x => x.dayId));
      const otherWeeks = Array.from(new Set(list.filter(x => x.week !== state.week).map(x => x.week)));
      const tabs = single ? '' : tabsHtml(list);
      const s = M.stats(M.readProgram(p) || p);
      const sheet = !single && (state.view === 'sheet' || state.view === 'volume');
      const vol = !single && state.view === 'volume';

      container.innerHTML = '<div class="pb">'
        + '<div class="pb-top">'
        + '<label class="mp-field pb-name"><span class="mp-field-label">' + (single ? 'Workout name' : 'Program name') + '</span><input class="mp-input mp-input--text" data-pf="name" value="' + esc(p.name) + '" maxlength="80"></label>'
        + '<div class="pb-stats">' + statsText(s) + '</div>'
        + (single ? '' : '<div class="pb-view" role="radiogroup" aria-label="View"><button type="button" role="radio" class="pb-view-btn' + (sheet ? '' : ' is-on') + '" aria-checked="' + !sheet + '" data-act="view-week">Week</button>'
          + '<button type="button" role="radio" class="pb-view-btn' + (sheet && !vol ? ' is-on' : '') + '" aria-checked="' + (sheet && !vol) + '" data-act="view-sheet">Sheet</button>'
          + '<button type="button" role="radio" class="pb-view-btn' + (vol ? ' is-on' : '') + '" aria-checked="' + vol + '" data-act="view-volume">Volume</button></div>')
        + '</div>'
        + '<details class="pb-notes"' + (single ? ' hidden' : '') + '><summary>Notes, progression &amp; rules</summary>'
        + '<label class="mp-field"><span class="mp-field-label">Notes (block)</span><textarea class="coach-input" data-pf="notes" rows="2" maxlength="4000">' + esc(p.notes) + '</textarea></label>'
        + '<label class="mp-field"><span class="mp-field-label">Progression</span><textarea class="coach-input" data-pf="progressionNotes" rows="2" maxlength="4000">' + esc(p.progressionNotes) + '</textarea></label>'
        + '<label class="mp-field"><span class="mp-field-label">Rules (one per line)</span><textarea class="coach-input" data-pf="rules" rows="3">' + esc((p.rules || []).join('\n')) + '</textarea></label>'
        + '</details>'
        + '<div class="pb-weekbar"' + (single ? ' hidden' : '') + '><div class="pb-tabs" role="tablist" aria-label="Program week">' + tabs + '</div>'
        + '<div class="pb-weekacts">'
        + '<button type="button" class="pb-link" data-act="meso-open">+ Mesocycle</button>'
        + '<button type="button" class="pb-link" data-act="progress-open"' + (p.weeks.length > 1 ? '' : ' disabled') + '>Progression…</button>'
        + '<button type="button" class="pb-link" data-act="copy-week">Copy W' + state.week + ' → W' + (state.week + 1) + '</button>'
        + '<button type="button" class="pb-link" data-act="add-week" title="Inserts an empty week after W' + state.week + '">+ Empty week</button>'
        + '<button type="button" class="pb-link" data-act="break-open" title="Weeks off: holiday, illness, injury, travel…">+ Break</button>'
        + (w.block ? '<button type="button" class="pb-link" data-act="dup-block" title="Adds a copy of this mesocycle after the last week">Duplicate block</button>' : '')
        + (p.weeks.length > 1 ? '<span class="pb-move"><button type="button" class="pb-icon" data-act="week-left" title="Move W' + state.week + ' earlier" aria-label="Move week earlier"' + (state.week === 1 ? ' disabled' : '') + '>←</button>'
          + '<button type="button" class="pb-icon" data-act="week-right" title="Move W' + state.week + ' later" aria-label="Move week later"' + (state.week === p.weeks.length ? ' disabled' : '') + '>→</button></span>' : '')
        + (p.weeks.length > 1 ? '<button type="button" class="pb-link pb-link--danger" data-act="del-week">Delete W' + state.week + '</button>' : '')
        + '</div></div>'
        + (single || sheet ? '' : linkHtml())
        + (single ? '' : panelHtml())
        + (single || sheet ? '' : weekMetaHtml() + weekVolumeHtml())
        + '<div class="pb-warn-slot">' + warnHtml(here, otherWeeks) + '</div>'
        + (sheet
          ? '<div class="pb-sheet-bar"><span>' + (state.sheetAll || !currentRun() ? 'All weeks' : (currentRun().block ? esc(currentRun().block.name) : 'Weeks') + ' · W' + sheetRange().from + '–W' + sheetRange().to) + '</span>'
            + '<label class="pb-meta--check"><input type="checkbox" data-act="sheet-all"' + (state.sheetAll ? ' checked' : '') + '> Show every week</label></div>' + (vol ? volumeHtml() : sheetHtml())
          : w.break
            ? '<div class="pb-break-card"><strong>Week off · ' + esc(M.BREAK_REASONS[w.break]) + '</strong>'
              + '<p>No sessions this week. The client sees it as a week off' + (w.note ? ' with your note' : '') + ', then carries on with W' + (state.week + 1 <= p.weeks.length ? state.week + 1 : 1) + '.</p>'
              + '<button type="button" class="pb-link" data-act="unbreak">Make it a training week</button></div>'
            : '<div class="pb-days">' + w.days.map((d, di) => dayHtml(d, di, warnedIds, dayWarned)).join('') + '</div>'
            + (single ? '' : '<button type="button" class="pb-link" data-act="add-day">+ Add training day</button>'))
        + datalistHtml()
        + '<div class="pb-foot">'
        + '<button type="button" class="mp-btn" data-act="save"' + (state.saving ? ' disabled' : '') + '>' + (state.saving ? 'Saving…' : single ? 'Save workout' : 'Save to library') + '</button>'
        + '<button type="button" class="pb-link" data-act="cancel">Cancel</button>'
        + (single ? '' : '<button type="button" class="pb-link" data-act="export-csv" title="Opens in Excel or Google Sheets; Import file reads it back">Export CSV</button>')
        + '<span class="pb-msg" role="status">' + esc(state.message) + '</span>'
        + '</div></div>';
    }

    // "Changes flow to W2–W5": whether week edits carry on through the block.
    function linkHtml() {
      const later = linkedWeeks();
      if (!later.length) return '';
      const span = 'W' + later[0] + (later.length > 1 ? '–W' + later[later.length - 1] : '');
      return '<label class="pb-linkbar" title="Adding, removing, reordering or renaming exercises, supersets, rest, notes and days in W' + state.week
        + ' also change ' + span + '. Sets, reps, RIR and load stay per week (use Progression).">'
        + '<input type="checkbox" data-act="link-toggle"' + (state.linked ? ' checked' : '') + '> '
        + (state.linked ? 'Changes here also go to ' + span : 'Only this week changes (' + span + ' stay as they are)') + '</label>';
    }

    function rowAt(el) {
      const tr = el.closest('[data-e]');
      const sec = el.closest('[data-d]');
      const day = sec ? week().days[Number(sec.dataset.d)] : null;
      const ex = tr && day ? day.exercises[Number(tr.dataset.e)] : null;
      return { day, ex, di: sec ? Number(sec.dataset.d) : -1, ei: tr ? Number(tr.dataset.e) : -1 };
    }

    function numOrNull(v) {
      return v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
    }

    // Typing: update the state, no re-render (keeps focus).
    on('input', ev => {
      const t = ev.target;
      if (t.dataset.wf === 'label' || t.dataset.wf === 'note') { week()[t.dataset.wf] = t.value; return; }
      if (t.dataset.bf) {
        const blk = state.program.blocks.find(b => b.id === week().block);
        if (blk) blk[t.dataset.bf] = t.value;
        return;
      }
      if (t.dataset.lm) {
        const n = numOrNull(t.value);
        if (n === null) return;
        const m = t.dataset.lm;
        const cur = Object.assign({}, lmFor(m) || { mev: 0, mav: 0, mrv: 0 });
        cur[t.dataset.lk] = Math.max(0, Math.min(60, Math.round(n)));
        state.program.volume[m] = cur;
        refreshVolumeCells();
        return;
      }
      if (t.dataset.pp && state.panel && t.type !== 'checkbox') {
        state.panel[t.dataset.pp] = t.type === 'number' ? numOrNull(t.value) : t.value;
        // The rep range preview follows as the coach types (limits, + reps / wk, weeks).
        const live = container.querySelector('[data-rep-preview]');
        if (live && state.panel.kind === 'progress') live.innerHTML = repPreviewHtml(state.panel);
        return;
      }
      if (t.dataset.pf) {
        if (t.dataset.pf === 'rules') state.program.rules = t.value.split('\n').map(s => s.trim()).filter(Boolean);
        else state.program[t.dataset.pf] = t.value;
        if (single && t.dataset.pf === 'name' && week().days[0]) week().days[0].label = t.value;
        return;
      }
      const f = t.dataset.f;
      if (!f) return;
      const { day, ex } = rowAt(t);
      if (ex) {
        if (f === 'name' || f === 'notes') ex[f] = t.value;
        else if (f !== 'rest' && f !== 'type' && f !== 'load' && f !== 'superset' && f !== 'muscle') ex[f] = numOrNull(t.value);
      } else if (day && (f === 'label' || f === 'focus')) day[f] = t.value;
    });

    // Committed changes (selects, rest text, number fields): re-render for warnings.
    on('change', ev => {
      const t = ev.target;
      if (t.dataset.gear !== undefined) { state.gear = t.value; refreshGaps(); return; }
      if (t.dataset.wf === 'block') {
        if (t.value) week().block = t.value; else delete week().block;
        render();
        return;
      }
      if (t.dataset.wf === 'break') {
        if (M.BREAK_REASONS[t.value]) week().break = t.value;
        render();
        return;
      }
      if (t.dataset.wf === 'deload') {
        if (t.checked) week().deload = true; else delete week().deload;
        render();
        return;
      }
      if (t.dataset.bf === 'name') {
        const blk = state.program.blocks.find(b => b.id === week().block);
        if (blk && !t.value.trim()) blk.name = 'Block';
        render();
        return;
      }
      if (t.dataset.pp && state.panel) {
        // No re-render for typed values: the change fires as the coach clicks
        // the panel's button, and a re-render would swallow that click.
        if (t.type === 'checkbox') { state.panel[t.dataset.pp] = t.checked; render(); }
        else if (t.tagName === 'SELECT') { state.panel[t.dataset.pp] = t.value; render(); }
        else updatePanelText();
        return;
      }
      if (t.dataset.sw) { sheetCellChanged(t); return; }
      if (t.dataset.sn !== undefined) { sheetRename(t); return; }
      if (t.dataset.insert !== undefined && t.value) {
        const w = savedWorkouts().find(x => x.id === t.value);
        const target = week().days[Number(t.dataset.insert)];
        if (w && target) {
          w.exercises.forEach(e => { if (target.exercises.length < M.LIMITS.exercises) target.exercises.push(newRow(state.week, target, Object.assign({}, e, { id: '' }))); });
          if (!target.label) target.label = w.name;
          if (!target.focus && w.focus) target.focus = w.focus;
          state.message = 'Inserted ' + w.name + '.';
          touched();
        }
        render();
        return;
      }
      const f = t.dataset.f;
      if (!f) return;
      const { day, ex } = rowAt(t);
      if (!ex && day && (f === 'label' || f === 'focus')) { touched(); refresh(); return; }
      if (!ex && day && f === 'weekday') {
        touched();
        day.weekday = numOrNull(t.value);
        week().days.sort((a, b) => (a.weekday || 99) - (b.weekday || 99));
        render();
        return;
      }
      if (ex && f === 'muscle') { if (t.value) ex.muscle = t.value; else delete ex.muscle; touched(); refresh(); refreshWeekVolume(); return; }
      if (ex && f === 'superset') {
        if (t.value) { ex.superset = t.value; keepTogether(day, ex); } else delete ex.superset;
        touched();
        render();
        return;
      }
      if (ex && (f === 'name' || f === 'type' || f === 'rest' || f === 'notes')) touched();
      if (ex && f === 'name' && ex.name.trim()) {
        const canon = canonicalName(ex.name.trim());
        if (canon !== ex.name) { ex.name = canon; t.value = canon; }
      }
      if (ex && f === 'type') ex.type = t.value || null;
      else if (ex && f === 'rest') { Object.assign(ex, M.parseRest(t.value)); t.value = restText(ex); }
      else if (ex && f === 'load') { Object.assign(ex, M.parseLoad(t.value)); t.value = loadText(ex); }
      if (ex && f === 'name' && !ex.type && ex.name) {
        ex.type = M.guessType(ex.name);
        const sel = t.closest('tr').querySelector('[data-f="type"]');
        if (sel) sel.value = ex.type;
      }
      refresh();
      refreshWeekVolume();
    });

    // ── Sheet edits ─────────────────────────────────────────────────────────
    function sheetNameOf(t) {
      const input = t.closest('tr') && t.closest('tr').querySelector('[data-sn]');
      return input ? input.value.trim() : '';
    }

    function updateSheetSums() {
      const table = container.querySelector('.pb-sheet');
      if (!table) return;
      const wrap = table.closest('.pb-sheet-wrap');
      const fresh = container.ownerDocument.createElement('div');
      fresh.innerHTML = sheetHtml();
      const sums = [...fresh.querySelectorAll('.pb-sheet-sum td, .pb-sheet-total td')];
      [...table.querySelectorAll('.pb-sheet-sum td, .pb-sheet-total td')].forEach((td, i) => { if (sums[i]) td.textContent = sums[i].textContent; });
      const stats = container.querySelector('.pb-stats');
      if (stats) stats.textContent = statsText(M.stats(M.readProgram(state.program) || state.program));
      return wrap;
    }

    function sheetCellChanged(t) {
      const n = Number(t.dataset.sw);
      const { day, index } = findCell(n, t.dataset.sd, t.dataset.key);
      if (!day) return;
      const parsed = M.parseCell(t.value);
      if (!parsed) {
        if (index !== -1) day.exercises.splice(index, 1);
        t.value = '';
      } else if (index !== -1) {
        const ex = day.exercises[index];
        if ('loadPct' in parsed || 'loadKg' in parsed) { ex.loadPct = null; ex.loadKg = null; }
        Object.assign(ex, parsed);
        if (ex.repsMax !== null && ex.repsMin !== null && ex.repsMax <= ex.repsMin) ex.repsMax = null;
        t.value = M.formatCell(ex);
      } else {
        const name = sheetNameOf(t);
        if (!name || day.exercises.length >= M.LIMITS.exercises) { t.value = ''; return; }
        const row = newRow(n, day, Object.assign({ name, type: M.guessType(name) }, parsed));
        day.exercises.push(row);
        t.value = M.formatCell(row);
      }
      updateSheetSums();
    }

    function sheetRename(t) {
      const name = t.value.trim();
      const { from, to } = sheetRange();
      if (!name) { render(); return; }
      const hits = [];
      for (let n = from; n <= to; n++) {
        const { day, index } = findCell(n, t.dataset.sn, t.dataset.key);
        if (day && index !== -1) hits.push(day.exercises[index]);
      }
      hits.forEach(e => { e.name = name; e.type = e.type || M.guessType(name); });
      // Re-key the row in place when the new name is unique in the day (no
      // re-render: keeps focus and the next click); otherwise redraw.
      const base = name.toLowerCase() + '#';
      const same = sheetRows(t.dataset.sn, from, to).filter(r => r.key.startsWith(base));
      if (same.length === 1 && same[0].key === base + '1') {
        t.closest('tr').querySelectorAll('[data-key]').forEach(el => { el.dataset.key = base + '1'; });
      } else {
        render();
      }
    }

    function download(name, text) {
      const URL_ = root.URL;
      if (!URL_ || typeof URL_.createObjectURL !== 'function' || typeof root.Blob !== 'function') return false;
      const url = URL_.createObjectURL(new root.Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
      const doc = container.ownerDocument;
      const a = doc.createElement('a');
      a.href = url;
      a.download = name;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL_.revokeObjectURL(url), 1000);
      return true;
    }

    on('keydown', ev => {
      const t = ev.target;
      if (ev.key === 'Enter' && t.dataset.sadd !== undefined) {
        ev.preventDefault();
        const row = M.parseQuickEntry(t.value.trim());
        if (!row.name) return;
        const { from, to } = sheetRange();
        for (let n = from; n <= to; n++) {
          const day = state.program.weeks[n - 1].days.find(d => d.dayId === t.dataset.sadd);
          if (day && day.exercises.length < M.LIMITS.exercises) day.exercises.push(newRow(n, day, Object.assign({}, row, { type: M.guessType(row.name) })));
        }
        const dayId = t.dataset.sadd;
        render();
        const again = [...container.querySelectorAll('[data-sadd]')].find(x => x.dataset.sadd === dayId);
        if (again) again.focus();
        return;
      }
      if (ev.key === 'Enter' && t.dataset.sw) { ev.preventDefault(); t.blur(); return; }
      // Enter in a row's text field: done with it, on to the next exercise.
      if (ev.key === 'Enter' && t.dataset.f && t.tagName === 'INPUT' && t.closest('.pb-row')) {
        ev.preventDefault();
        const di = t.closest('[data-d]').dataset.d;
        t.blur();
        const q = container.querySelector('[data-quick="' + di + '"]');
        if (q) q.focus();
        return;
      }
      if (ev.key !== 'Enter' || t.dataset.quick === undefined) return;
      ev.preventDefault();
      quickAdd(t, t.value);
    });

    // A pasted list in quick add: one row per line.
    on('paste', ev => {
      const t = ev.target;
      if (t.dataset.quick === undefined) return;
      const text = ev.clipboardData && ev.clipboardData.getData('text');
      if (!text || !/[\r\n]/.test(text.trim())) return;
      ev.preventDefault();
      quickAdd(t, (t.value ? t.value + '\n' : '') + text);
    });

    /**
     * Quick-add text → rows. One exercise per line; "A1 Bench 3x8" or
     * "A: Bench 3x8" puts a row in superset A; "Bench 3x8 + Row 3x10" makes
     * the parts of a line one superset.
     */
    function quickRows(text, day) {
      const taken = [];
      const out = [];
      String(text || '').split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean).forEach(line => {
        let letter = null;
        const m = line.match(/^([A-Ha-h])\d{0,2}\s*[:.)]\s*|^([A-Ha-h])\d{1,2}\s+/);
        if (m) { letter = (m[1] || m[2]).toUpperCase(); line = line.slice(m[0].length).trim(); }
        const parts = line.split(/\s+\+\s+/).map(x => x.trim()).filter(Boolean);
        if (parts.length > 1 && !letter) letter = freeLetter(day, taken);
        if (letter) taken.push(letter);
        parts.forEach(part => {
          const row = M.parseQuickEntry(part);
          if (!row.name) return;
          row.name = canonicalName(row.name);
          row.type = M.guessType(row.name);
          if (letter) row.superset = letter;
          out.push(row);
        });
      });
      return out;
    }

    function quickAdd(input, text) {
      const di = input.dataset.quick;
      const day = week().days[Number(di)];
      if (!day) return;
      const rows = quickRows(text, day);
      if (!rows.length) return;
      const room = M.LIMITS.exercises - day.exercises.length;
      rows.slice(0, Math.max(0, room)).forEach(r => day.exercises.push(newRow(state.week, day, r)));
      state.message = rows.length > room ? 'A day holds up to ' + M.LIMITS.exercises + ' exercises; ' + (rows.length - Math.max(0, room)) + ' left out.' : rows.length > 1 ? 'Added ' + rows.length + ' exercises.' : '';
      touched();
      render();
      const again = container.querySelector('[data-quick="' + di + '"]');
      if (again) again.focus();
    }

    // A row given a superset letter moves next to the others with that letter.
    function keepTogether(day, ex) {
      const idx = day.exercises.indexOf(ex);
      const others = day.exercises.map((e, i) => (e !== ex && e.superset === ex.superset ? i : -1)).filter(i => i !== -1);
      if (!others.length || others.includes(idx - 1) || others.includes(idx + 1)) return;
      const last = Math.max.apply(null, others);
      day.exercises.splice(idx, 1);
      day.exercises.splice(last > idx ? last : last + 1, 0, ex);
    }

    on('click', async ev => {
      const tab = ev.target.closest('[data-week]');
      if (tab && container.contains(tab)) { state.week = Number(tab.dataset.week); render(); return; }
      const btn = ev.target.closest('[data-act]');
      if (!btn || !container.contains(btn)) return;
      const act = btn.dataset.act;
      const p = state.program;
      const { day, di, ei } = rowAt(btn);
      if (act === 'view-week' || act === 'view-sheet' || act === 'view-volume') { state.view = act.slice(5); render(); return; }
      if (act === 'lm-reset') {
        if (!root.confirm('Use the default MEV / MAV / MRV for every muscle in this program?')) return;
        state.program.volume = {};
        render();
        return;
      }
      if (act === 'sheet-all') { state.sheetAll = !!btn.checked; render(); return; }
      if (act === 'link-toggle') { state.linked = !!btn.checked; render(); return; }
      if (act === 'break-open') {
        state.panel = { kind: 'break', reason: 'holiday', weeks: 1, after: state.week, note: '' };
        render();
        return;
      }
      if (act === 'break-create') {
        const pn = state.panel;
        const room = M.LIMITS.weeks - p.weeks.length;
        if (room <= 0) { state.message = 'A program holds up to ' + M.LIMITS.weeks + ' weeks.'; render(); return; }
        const count = Math.min(Math.max(1, Math.round(Number(pn.weeks) || 1)), 8, room);
        const after = Math.min(Math.max(0, Math.round(Number(pn.after) || 0)), p.weeks.length);
        const reason = M.BREAK_REASONS[pn.reason] ? pn.reason : 'other';
        // Inside a mesocycle the break belongs to it (the block stays in one piece).
        const before = p.weeks[after - 1];
        const next = p.weeks[after];
        const block = before && next && before.block && before.block === next.block ? before.block : null;
        const add = [];
        for (let i = 0; i < count; i++) add.push(Object.assign({ week: 0, label: '', note: String(pn.note || '').trim().slice(0, 300) }, block ? { block } : {}, { break: reason, days: [] }));
        p.weeks.splice(after, 0, ...add);
        renumber(p);
        state.week = after + 1;
        state.panel = null;
        state.message = M.BREAK_REASONS[reason] + ': ' + (count > 1 ? 'W' + (after + 1) + '–W' + (after + count) : 'W' + (after + 1)) + ' off' + (next ? ', later weeks moved back' : '') + '.';
        render();
        return;
      }
      if (act === 'unbreak') {
        const w = week();
        let src = state.week - 1;
        while (src >= 1 && p.weeks[src - 1].break) src--;
        if (src < 1) { src = state.week + 1; while (src <= p.weeks.length && p.weeks[src - 1].break) src++; }
        const from = src >= 1 && src <= p.weeks.length ? p.weeks[src - 1] : null;
        delete w.break;
        w.days = from ? clone(from.days).map(d => Object.assign(d, { exercises: d.exercises.map(e => Object.assign(e, { id: 'w' + state.week + '-' + rowKey(e.id) })) })) : [];
        state.message = from ? 'W' + state.week + ' is a training week again (a copy of W' + src + ').' : '';
        render();
        return;
      }
      if (act === 'dup-block') {
        const r = currentRun();
        if (!r || !r.block) return;
        const len = r.to - r.from + 1;
        if (p.weeks.length + len > M.LIMITS.weeks) { state.message = 'A program holds up to ' + M.LIMITS.weeks + ' weeks.'; render(); return; }
        if (p.blocks.length >= M.LIMITS.blocks) { state.message = 'A program holds up to ' + M.LIMITS.blocks + ' mesocycles.'; render(); return; }
        const id = nextBlockId(p);
        p.blocks.push({ id, name: (r.block.name + ' 2').slice(0, 40), goal: r.block.goal });
        const first = p.weeks.length + 1;
        for (let n = r.from; n <= r.to; n++) {
          const copy = clone(p.weeks[n - 1]);
          const at = p.weeks.length + 1;
          copy.block = id;
          copy.label = '';
          copy.days.forEach(d => d.exercises.forEach(e => { e.id = 'w' + at + '-' + rowKey(e.id); }));
          p.weeks.push(copy);
        }
        renumber(p);
        state.week = first;
        state.message = 'Added ' + p.blocks[p.blocks.length - 1].name + ' (W' + first + '–W' + (first + len - 1) + '). Rename it and set its progression.';
        render();
        return;
      }
      if (act === 'week-left' || act === 'week-right') {
        const i = state.week - 1;
        const j = act === 'week-left' ? i - 1 : i + 1;
        if (j < 0 || j >= p.weeks.length) return;
        const [w] = p.weeks.splice(i, 1);
        p.weeks.splice(j, 0, w);
        // A moved break joins the block around its new place (or none).
        if (w.break) {
          const a = p.weeks[j - 1];
          const b = p.weeks[j + 1];
          if (a && b && a.block && a.block === b.block) w.block = a.block;
          else if (!(a && a.block === w.block) && !(b && b.block === w.block)) delete w.block;
        }
        renumber(p);
        state.week = j + 1;
        render();
        return;
      }
      if (act === 'gaps-open') { state.panel = { kind: 'gaps' }; render(); return; }
      if (act === 'gaps-fix') {
        const gap = state.panel && state.panel.report && state.panel.report.gaps[Number(btn.dataset.g)];
        const fix = gap && gap.fixes[Number(btn.dataset.x)];
        if (fix) { applyGapFix(fix); render(); }
        return;
      }
      if (act === 'gaps-undo') {
        const u = state.panel && state.panel.undo;
        if (u && u.after === JSON.stringify(state.program)) { state.program = state.panel.undo.program; state.panel.undo = null; state.touched = false; render(); }
        return;
      }
      if (act === 'panel-close') { state.panel = null; render(); return; }
      if (act === 'meso-open') {
        state.panel = { kind: 'meso', name: 'Mesocycle ' + (p.blocks.length + 1), goal: '', weeks: 5, from: 'copy', deloadLast: true, pctUp: 2.5, kgUp: 2.5 };
        render();
        const input = container.querySelector('[data-pp="name"]');
        if (input) { input.focus(); input.select(); }
        return;
      }
      if (act === 'progress-open') { state.panel = progressPanelFor(); render(); return; }
      if (act === 'meso-create') {
        const pn = state.panel;
        const name = String(pn.name || '').trim();
        const reuseFirst = mesoReusesFirst(pn);
        const room = M.LIMITS.weeks - p.weeks.length + (reuseFirst ? 1 : 0);
        const count = Math.min(Math.max(1, Math.round(Number(pn.weeks) || 0)), 16, room);
        if (!name) { state.message = 'Give the mesocycle a name.'; render(); return; }
        if (room <= 0) { state.message = 'A program holds up to ' + M.LIMITS.weeks + ' weeks.'; render(); return; }
        if (p.blocks.length >= M.LIMITS.blocks) { state.message = 'A program holds up to ' + M.LIMITS.blocks + ' mesocycles.'; render(); return; }
        const stepUp = mesoStepsUp(pn);
        const source = mesoSourceWeek(pn);
        const id = nextBlockId(p);
        p.blocks.push({ id, name: name.slice(0, 40), goal: String(pn.goal || '').trim().slice(0, 200) });
        const pctUp = stepUp ? Number(pn.pctUp) || 0 : 0;
        const kgUp = stepUp ? Number(pn.kgUp) || 0 : 0;
        const template = pn.from === 'copy' ? p.weeks[source - 1].days.map(d => Object.assign({}, d, {
          exercises: d.exercises.map(e => Object.assign({}, e,
            e.loadPct != null && pctUp ? { loadPct: Math.max(1, Math.min(120, Math.round((e.loadPct + pctUp) * 2) / 2)) } : {},
            e.loadKg != null && kgUp ? { loadKg: Math.max(0, Math.round((e.loadKg + kgUp) * 4) / 4) } : {})),
        })) : [];
        const first = reuseFirst ? 1 : p.weeks.length + 1;
        if (reuseFirst) p.weeks[0].block = id;
        for (let i = reuseFirst ? 1 : 0; i < count; i++) {
          const n = p.weeks.length + 1;
          const days = JSON.parse(JSON.stringify(template)).map(d => Object.assign(d, {
            exercises: d.exercises.map((e, j) => Object.assign(e, { id: 'w' + n + '-' + d.dayId + '-e' + (j + 1) })),
          }));
          p.weeks.push({ week: n, label: '', note: '', block: id, days });
        }
        const last = first + count - 1;
        if (pn.deloadLast && count > 1) p.weeks[last - 1].deload = true;
        renumber(p);
        state.week = first;
        state.panel = pn.from === 'copy' && count > 1 ? progressPanelFor() : null;
        state.message = 'Added ' + name + ' (W' + first + '–W' + last + ').' + (state.panel ? ' Set its progression below.' : '');
        render();
        return;
      }
      if (act === 'progress-apply') {
        const pn = state.panel;
        const from = Math.max(1, Math.round(Number(pn.from) || 1));
        const to = Math.min(p.weeks.length, Math.round(Number(pn.to) || 1));
        if (to <= from) return;
        if (!root.confirm('Rebuild W' + from + '–W' + to + ' from W' + from + '? Changes made by hand in those weeks are replaced.')) return;
        const clean = M.readProgram(p);
        if (!clean) { state.message = 'Give the program a name first.'; render(); return; }
        const mode = pn.volume === 'step' && !prevRunOf(from) ? 'mev' : pn.volume;
        const held = mode === 'keep' ? { sets: {}, atMrv: [] } : M.mesocycleSets(clean, from, { muscleOf, step: mode === 'step' ? pn.setsStep : 0 });
        if (mode === 'mev') {
          // MEV whatever came before: the baseline block.
          Object.keys(held.sets).forEach(m => { held.sets[m] = lmFor(m).mev; });
          held.atMrv = [];
        }
        const badLimit = [['limitCompound', 'compound'], ['limitIsolation', 'isolation']]
          .find(([k]) => String(pn[k] || '').trim() && !M.repLimit(pn[k]));
        if (badLimit) { state.message = 'Write the ' + badLimit[1] + ' rep limit as low-high, e.g. 4-8.'; render(); return; }
        // Remembered for the next block's progression.
        state.repLimits = { compound: String(pn.limitCompound || '').trim(), isolation: String(pn.limitIsolation || '').trim() };
        state.program = expand(M.progressWeeks(clean, from, to, Object.assign({}, pn, {
          deloadLast: pn.deloadLast && to > from, holdSets: held.sets, muscleOf,
          repLimits: { compound: pn.limitCompound, isolation: pn.limitIsolation },
        })));
        const pv = M.repRangePreview(clean, from, to, {
          repsPerWeek: pn.repsPerWeek, deloadLast: pn.deloadLast && to > from,
          repLimits: { compound: pn.limitCompound, isolation: pn.limitIsolation },
        });
        state.panel = null;
        state.message = 'Filled W' + from + '–W' + to + '.';
        const rising = pv ? ['compound', 'isolation'].filter(t => pv[t] && pv[t].rising) : [];
        if (rising.length) {
          state.message += ' No rep range limit for ' + rising.join(' or ') + ': reps reach '
            + rising.map(t => rangeTxt(pv[t].end) + ' (' + pv[t].name + ')').join(', ') + ' by W' + pv.endWeek + '. Set a limit under Progression to cap them.';
        }
        // Muscles the rows could not carry to their target (one exercise at
        // the per-exercise cap): say so, the coach adds an exercise or raises the cap.
        const got = M.muscleSets(state.program, from, muscleOf);
        const short = Object.keys(held.sets).filter(m => (got[m] || 0) < held.sets[m]);
        if (short.length) {
          state.message += ' ' + short.map(m => muscleLabel(m) + ' ' + (got[m] || 0) + '/' + held.sets[m]).join(', ')
            + ' stop short of ' + (mode === 'mev' ? 'MEV' : 'the block\'s sets') + ': add an exercise or raise Max sets / exercise.';
        }
        if (held.atMrv.length) {
          state.message += ' ' + held.atMrv.map(muscleLabel).join(', ') + ' reached MRV: time for a deload or a lower-volume phase.';
        }
        render();
        return;
      }
      if (act === 'del-block') {
        const id = week().block;
        const blk = p.blocks.find(b => b.id === id);
        if (!blk || !root.confirm('Remove the block "' + blk.name + '"? Its weeks stay in the program.')) return;
        p.blocks = p.blocks.filter(b => b.id !== id);
        p.weeks.forEach(w => { if (w.block === id) delete w.block; });
        render();
        return;
      }
      if (act === 'export-csv') {
        const clean = M.readProgram(p);
        if (!clean) { state.message = 'Give the program a name first.'; render(); return; }
        const file = (clean.name.replace(/[^\w\- ]+/g, '').trim() || 'program') + '.csv';
        state.message = download(file, toCsv(clean)) ? 'Exported ' + file + '.' : 'Export is not available in this browser.';
        render();
        return;
      }
      if (['up', 'down', 'del-row', 'dup-row', 'ss-next', 'del-day', 'add-day', 'compress-day'].includes(act)) touched();
      if (act === 'up' && ei > 0) { const [r] = day.exercises.splice(ei, 1); day.exercises.splice(ei - 1, 0, r); }
      else if (act === 'down' && ei < day.exercises.length - 1) { const [r] = day.exercises.splice(ei, 1); day.exercises.splice(ei + 1, 0, r); }
      else if (act === 'del-row') day.exercises.splice(ei, 1);
      else if (act === 'dup-row') {
        if (day.exercises.length >= M.LIMITS.exercises) { state.message = 'A day holds up to ' + M.LIMITS.exercises + ' exercises.'; render(); return; }
        const copy = clone(day.exercises[ei]);
        delete copy.id;
        day.exercises.splice(ei + 1, 0, newRow(state.week, day, copy));
      } else if (act === 'ss-next') {
        const a = day.exercises[ei];
        const b = day.exercises[ei + 1];
        if (!a || !b) return;
        if (a.superset && a.superset === b.superset) {
          // Split the group between a and b: the rows from b on get their own letter.
          const old = a.superset;
          const tail = day.exercises.slice(ei + 1).filter(e => e.superset === old);
          const head = day.exercises.slice(0, ei + 1).filter(e => e.superset === old);
          const letter = tail.length > 1 ? freeLetter(day) : null;
          tail.forEach(e => { if (letter) e.superset = letter; else delete e.superset; });
          if (head.length < 2) head.forEach(e => { delete e.superset; });
        } else {
          const letter = a.superset || b.superset || freeLetter(day);
          if (!letter) { state.message = 'Every superset letter (A–H) is in use in this day.'; render(); return; }
          if (b.superset && b.superset !== letter) { const old = b.superset; day.exercises.forEach(e => { if (e.superset === old) e.superset = letter; }); }
          a.superset = letter;
          b.superset = letter;
        }
      } else if (act === 'del-day') {
        if (day.exercises.length && !root.confirm('Remove ' + (day.label || 'this day') + ' from week ' + state.week + '?')) return;
        week().days.splice(di, 1);
      } else if (act === 'add-day') {
        const used = new Set(week().days.map(d => d.weekday));
        const weekday = [1, 2, 3, 4, 5, 6, 7].find(n => !used.has(n)) || null;
        week().days.push({ dayId: nextDayId(p), weekday, label: '', focus: '', notes: '', exercises: [] });
        week().days.sort((a, b) => (a.weekday || 99) - (b.weekday || 99));
      } else if (act === 'copy-week') {
        const next = p.weeks[state.week];
        if (next && next.days.some(d => d.exercises.length) && !root.confirm('Replace week ' + (state.week + 1) + ' with a copy of week ' + state.week + '?')) return;
        if (!next && p.weeks.length >= M.LIMITS.weeks) return;
        state.program = expand(M.copyWeek(M.readProgram(p), state.week));
        state.week += 1;
      } else if (act === 'add-week') {
        // An empty week after the open one, in its block.
        if (p.weeks.length >= M.LIMITS.weeks) return;
        const here = week();
        p.weeks.splice(state.week, 0, Object.assign({ week: 0, label: '', note: '' }, here && here.block ? { block: here.block } : {}, { days: [] }));
        renumber(p);
        state.week += 1;
      } else if (act === 'del-week') {
        if (!root.confirm('Delete week ' + state.week + '? Later weeks move up one.')) return;
        p.weeks.splice(state.week - 1, 1);
        renumber(p);
        state.week = Math.min(state.week, p.weeks.length);
      } else if (act === 'compress-day') {
        const r = root.CoachTimeEfficiency.compressProgramDay(p, day.dayId);
        state.message = r.pairs.length
          ? 'Supersets: ' + r.pairs.map(x => x.join(' + ')).join(', ') + '. ' + (day.label || 'This day') + ' ~' + r.beforeMin + ' → ~' + r.afterMin + ' min, every week. Save to keep it.'
          : 'Nothing to pair: the remaining exercises share muscles, or are already supersets.';
      } else if (act === 'save-workout') {
        try {
          state.message = (await options_.onSaveWorkout(JSON.parse(JSON.stringify(day)))) || '';
        } catch (err) {
          state.message = (err && err.message) || 'Could not save the workout.';
        }
      } else if (act === 'cancel') {
        unmount();
        if (options_.onCancel) options_.onCancel();
        return;
      } else if (act === 'save') {
        const clean = M.readProgram(p);
        if (!clean) { state.message = single ? 'Give the workout a name.' : 'Give the program a name.'; render(); return; }
        if (!M.stats(clean).exerciseCount) { state.message = 'Add at least one exercise.'; render(); return; }
        state.saving = true; state.message = ''; render();
        try {
          await options_.onSave(clean);
          state.message = 'Saved.';
        } catch (err) {
          state.message = (err && err.message) || 'Could not save.';
        }
        state.saving = false;
      }
      render();
    });

    render();
    return {
      getProgram: () => M.readProgram(state.program),
      unmount,
      refresh: render,
      setWeek: n => { state.week = Math.max(1, Math.min(n, state.program.weeks.length)); render(); },
    };
  }

  root.ProgramBuilder = { mount, expand, toCsv };
})(typeof window !== 'undefined' ? window : globalThis);
