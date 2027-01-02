/* Client file → Training: a 7-day review of what the client actually lifted,
 * next to their program and to the last time they did the same training day.
 *
 * Data: GET /api/coach/workout-log/:clientId (traininglog-backend
 * src/routes/coachWorkouts.js), only while the client shares "Full workouts"
 * (Settings → Your Coach). coach.js loads it and shows html().
 *
 * How a lift is judged:
 *   - its best set as an estimated 1RM (Epley: weight × (1 + reps / 30)),
 *     drop sets left out
 *   - against the last time the same training day held the same lift, at the
 *     same gym and on the same machine. Anything else isn't compared.
 *   - 1% or more either way is up / down, less is held
 *   - bodyweight sets (no weight logged) are compared on reps
 *
 * No network and no DOM: coach.js puts html() on the page. */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.TrainingReview = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function (root) {
  'use strict';

  const WINDOW = 7;
  const HELD = 1;          // % either way that still counts as held
  const LOOK = -3;         // % drop worth a look
  const LOW_VOLUME = 0.8;  // share of planned sets below which a muscle is short
  const AVG_WEEKS = 4;
  const LB = 0.45359237;
  const DAY_MS = 86400000;

  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
  const norm = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const round1 = n => Math.round(n * 10) / 10;

  // ── Dates (YYYY-MM-DD, no time zones) ─────────────────────────────────
  const toMs = iso => Date.parse(iso + 'T00:00:00Z');
  const addDays = (iso, n) => new Date(toMs(iso) + n * DAY_MS).toISOString().slice(0, 10);
  const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const localDate = iso => { const p = iso.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const fmtDay = (iso, opts) => new Date(toMs(iso)).toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short', timeZone: 'UTC' }, opts));

  // ── The program the client follows ────────────────────────────────────
  /**
   * What the coach's program had planned, day by day. `ctx` comes from
   * coach.js clientProgramContext(): { program (v2), startDate, weekdays,
   * locate(Date) }; null when the client isn't following it. Training days
   * run through the program in order, the way the app hands them out
   * (src/js/program-schedule.js).
   */
  function makePlan(ctx, deps) {
    const M = (deps && deps.M) || (root && root.ProgramModel);
    const PT = (deps && deps.PT) || (root && root.ProgramTimeline);
    if (!ctx || !ctx.program || !ctx.startDate || !M || !PT) return null;
    const nums = PT.trainingNumsOf(ctx.weekdays);
    const start = String(ctx.startDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;

    const at = iso => { try { return ctx.locate(localDate(iso)); } catch (_e) { return null; } };
    const setsOf = (row, busy) => {
      const n = Number(row.sets) || 0;
      if (!busy || !n) return n;
      const cut = PT.maintenanceDay({ exercises: [{ sets: Array.from({ length: n }, () => ({})) }] });
      return cut.exercises[0].sets.length;
    };

    /** The training day planned on a date, or null (rest, break, not started, finished). */
    function dayOn(iso) {
      if (!nums.length || iso < start || !nums.includes(localDate(iso).getDay())) return null;
      const pos = at(iso);
      if (!pos || pos.before || pos.finished || !pos.programWeek) return null;
      const days = M.weekDays(ctx.program, pos.programWeek);
      if (!days.length) return null;
      let index = 0;
      for (let d = start; d < iso; d = addDays(d, 1)) if (nums.includes(localDate(d).getDay())) index++;
      const day = days[(index % nums.length) % days.length];
      return {
        date: iso,
        label: day.label,
        exercises: day.exercises.map(e => ({ name: e.name, sets: setsOf(e, pos.busy), rir: e.rir, lastSetRir: e.lastSetRir, row: e })),
      };
    }

    /** First day of the training block a date falls in (the program's start without blocks). */
    function blockStart(iso) {
      const pos = at(iso);
      if (!pos || pos.before) return null;
      if (!pos.block) return start;
      const first = pos.slots.findIndex(s => s.week !== null && s.week >= pos.block.fromWeek);
      const monday = first >= 0 ? localIso(pos.monday(first)) : start;
      return monday > start ? monday : start;
    }

    const muscles = {};
    ctx.program.weeks.forEach((w, i) => M.weekDays(ctx.program, i + 1).forEach(d => d.exercises.forEach(e => {
      if (M.MUSCLES.includes(e.muscle)) muscles[norm(e.name)] = e.muscle;
    })));
    return { name: ctx.name || ctx.program.name || '', at, dayOn, blockStart, muscles };
  }

  // ── Judging a lift ────────────────────────────────────────────────────
  const kilos = (weight, unit) => (unit === 'lb' ? weight * LB : weight);
  const e1rm = (set, unit) => kilos(set.weight, unit) * (1 + set.reps / 30);

  /** The best set of a lift: highest estimated 1RM, or most reps at bodyweight. */
  function bestSet(lift) {
    const sets = (lift && lift.sets) || [];
    const straight = sets.filter(s => s.type !== 'dropset');
    return (straight.length ? straight : sets).reduce((best, s) => {
      if (!best) return s;
      const a = e1rm(s, lift.unit);
      const b = e1rm(best, lift.unit);
      return a > b || (a === b && s.reps > best.reps) ? s : best;
    }, null);
  }

  /** % change of the best set, or null when the two can't be put on one scale. */
  function change(now, then) {
    const a = bestSet(now);
    const b = bestSet(then);
    if (!a || !b) return null;
    if (!a.weight && !b.weight) return ((a.reps - b.reps) / b.reps) * 100;
    if (!a.weight || !b.weight) return null;
    const was = e1rm(b, then.unit);
    return ((e1rm(a, now.unit) - was) / was) * 100;
  }

  /**
   * True when a drop is covered by effort: both best sets have an RIR, this
   * one was stopped further from failure, and counting the reps left in
   * reserve the lift isn't down by LOOK any more.
   */
  function easier(now, then) {
    const a = bestSet(now);
    const b = bestSet(then);
    const has = s => s && s.rir !== null && s.rir !== undefined;
    if (!has(a) || !has(b) || a.rir <= b.rir) return false;
    const full = (s, unit) => ({ unit, sets: [{ ...s, reps: s.reps + s.rir }] });
    const pct = change(full(a, now.unit), full(b, then.unit));
    return pct !== null && pct > LOOK;
  }

  const kindOf = pct => (pct === null ? 'none' : pct >= HELD ? 'up' : pct <= -HELD ? 'down' : 'held');

  /** The training day a session belongs to. Default titles say nothing. */
  function dayName(session) {
    if (session.day) return session.day;
    const t = String(session.title || '').trim();
    return !t || /^workout$/i.test(t) || /^(workout on|template workout|template)\s+\d{4}-\d{2}-\d{2}/i.test(t) ? '' : t;
  }

  const sameLift = (a, b) => a.placeKey !== null && a.placeKey === b.placeKey && norm(a.name) === norm(b.name);

  /**
   * Earlier times this lift was done on the same training day, oldest first:
   * [{ session, lift }]. `all` is oldest first. A session without a name is
   * matched with any earlier session.
   */
  function earlier(all, session, lift) {
    const day = norm(dayName(session));
    const out = [];
    for (const s of all) {
      if (s === session) break;
      if (s.date >= session.date || (day && norm(dayName(s)) !== day)) continue;
      const match = s.exercises.find(e => e.sets.length && sameLift(e, lift));
      if (match) out.push({ session: s, lift: match });
    }
    return out;
  }

  // ── The review ────────────────────────────────────────────────────────
  /**
   * opts: { sessions (any order, as the API returns them), end, today
   * (YYYY-MM-DD), plan (makePlan() or null), muscleOf(name) }.
   */
  function build(opts) {
    const { end, today, plan } = opts;
    const from = addDays(end, 1 - WINDOW);
    const all = (opts.sessions || []).slice().reverse().sort((a, b) => a.date.localeCompare(b.date));
    const inWindow = all.filter(s => s.date >= from && s.date <= end);
    const blockFrom = plan ? plan.blockStart(end) : null;
    const muscleOf = name => (plan && plan.muscles[norm(name)]) || (opts.muscleOf && opts.muscleOf(name)) || 'other';
    const setCount = s => s.exercises.reduce((n, e) => n + e.sets.length, 0);

    // Planned days in the window. Today only counts once something is logged.
    let planned = null;
    let dueToday = '';
    if (plan) {
      planned = [];
      for (let d = from; d <= end; d = addDays(d, 1)) {
        const day = d > today ? null : plan.dayOn(d);
        if (!day) continue;
        if (d === today && !inWindow.some(s => s.date === today)) dueToday = day.label;
        else planned.push(day);
      }
      if (!planned.length) planned = null;
    }

    const lifts = [];
    const sessions = inWindow.map(session => {
      const rows = session.exercises.filter(e => e.sets.length).map(lift => {
        const before = lift.placeKey === null ? [] : earlier(all, session, lift);
        const last = before[before.length - 1] || null;
        const first = blockFrom ? before.find(b => b.session.date >= blockFrom) || null : null;
        const pct = last ? change(lift, last.lift) : null;
        const row = {
          lift, session, last, pct,
          kind: lift.placeKey === null ? 'none' : last ? kindOf(pct) : 'new',
          best: bestSet(lift),
          lastBest: last ? bestSet(last.lift) : null,
          // One comparison isn't a trend: only when the block goes back further.
          blockPct: first && first !== last ? change(lift, first.lift) : null,
          look: pct !== null && pct <= LOOK,
          easier: pct !== null && pct <= LOOK && easier(lift, last.lift),
          // The time before that was a drop as well.
          again: pct !== null && pct <= LOOK && before.length > 1 && (p => p !== null && p <= LOOK)(change(last.lift, before[before.length - 2].lift)),
        };
        lifts.push(row);
        return row;
      });
      return { session, name: dayName(session) || 'Workout', rows, sets: setCount(session), laidOut: session.exercises.reduce((n, e) => n + e.laidOut, 0) };
    });

    const count = kind => lifts.filter(l => l.kind === kind).length;
    const muscles = {};
    const muscle = m => (muscles[m] = muscles[m] || { muscle: m, sets: 0, planned: 0, average: null });
    inWindow.forEach(s => s.exercises.forEach(e => { if (e.sets.length) muscle(muscleOf(e.name)).sets += e.sets.length; }));
    if (planned) planned.forEach(d => d.exercises.forEach(e => { muscle(muscleOf(e.name)).planned += e.sets; }));

    // Without a plan the client's own last weeks are the yardstick.
    let averageWeeks = 0;
    if (!planned) {
      const totals = {};
      for (let i = 1; i <= AVG_WEEKS; i++) {
        const wEnd = addDays(end, -WINDOW * i);
        const week = all.filter(s => s.date > addDays(wEnd, -WINDOW) && s.date <= wEnd);
        if (!week.length) continue;
        averageWeeks++;
        week.forEach(s => s.exercises.forEach(e => { if (e.sets.length) { const m = muscleOf(e.name); totals[m] = (totals[m] || 0) + e.sets.length; } }));
      }
      if (averageWeeks) {
        Object.keys(totals).forEach(muscle);
        Object.values(muscles).forEach(m => { m.average = round1((totals[m.muscle] || 0) / averageWeeks); });
      }
    }
    // Planned days nobody logged. Skipped when a session has no name: it
    // could be any of them.
    let missedDays = [];
    if (planned && sessions.length < planned.length && inWindow.every(s => dayName(s))) {
      const done = inWindow.map(s => norm(dayName(s)));
      missedDays = planned.filter(d => { const i = done.indexOf(norm(d.label)); if (i >= 0) done.splice(i, 1); return i < 0; });
      if (missedDays.length > planned.length - sessions.length) missedDays = [];
    }
    const missed = missedDays.map(d => d.label);
    // Is a muscle only short because of days that weren't logged? Also yes
    // when a day is missing and there's no telling which.
    const unknownDay = !!planned && sessions.length < planned.length && !missedDays.length;
    const onMissed = {};
    missedDays.forEach(d => d.exercises.forEach(e => { const m = muscleOf(e.name); onMissed[m] = (onMissed[m] || 0) + e.sets; }));
    const fromMissedDays = m => unknownDay || (!!onMissed[m.muscle] && m.sets >= (m.planned - onMissed[m.muscle]) * LOW_VOLUME);

    const muscleList = Object.values(muscles)
      .map(m => ({ ...m, short: !!planned && m.planned > 0 && m.sets < m.planned * LOW_VOLUME, ...(planned ? { missedDays: fromMissedDays(m) } : {}) }))
      .sort((a, b) => (a.muscle === 'other') - (b.muscle === 'other') || (b.planned || b.sets) - (a.planned || a.sets) || a.muscle.localeCompare(b.muscle));

    const position = plan ? plan.at(end) : null;
    const rirs = planned ? planned.flatMap(d => d.exercises.flatMap(e => [e.rir, e.lastSetRir])).filter(r => r !== null && r !== undefined && r !== '').map(Number).filter(Number.isFinite) : [];
    return {
      from, to: end, sessions, lifts, muscles: muscleList, averageWeeks, missed, dueToday, blockFrom,
      hasPlan: !!planned,
      programName: plan ? plan.name : ([...inWindow].reverse().find(s => s.programName) || {}).programName || '',
      position: position && !position.before && !position.finished ? position : null,
      targetRir: rirs.length ? [Math.min(...rirs), Math.max(...rirs)] : null,
      places: [...new Set(inWindow.flatMap(s => s.exercises.map(e => e.place)).filter(Boolean))],
      totals: {
        sessions: sessions.length,
        plannedSessions: planned ? planned.length : null,
        sets: sessions.reduce((n, s) => n + s.sets, 0),
        plannedSets: planned ? planned.reduce((n, d) => n + d.exercises.reduce((m, e) => m + e.sets, 0), 0) : null,
        up: count('up'), held: count('held'), down: count('down'), fresh: count('new'), uncompared: count('none'),
        look: lifts.filter(l => l.look).length,
      },
      top: lifts.filter(l => l.blockPct !== null && l.blockPct >= HELD).sort((a, b) => b.blockPct - a.blockPct)[0] || null,
    };
  }

  // ── Text ──────────────────────────────────────────────────────────────
  const pctText = p => { const v = round1(p); return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%'; };
  const setText = (s, unit) => (s ? (s.weight ? s.weight + ' ' + unit + ' × ' + s.reps : s.reps + ' reps') : '');
  const setsText = lift => lift.sets.map(s => (s.weight ? s.weight + '×' + s.reps : s.reps + ' reps') + (s.rir === null || s.rir === undefined ? '' : ' @' + s.rir)
    + (s.type === 'dropset' ? ' drop' : '')).join(' · ');
  const LABEL = { up: 'Up', held: 'Held', down: 'Down', new: 'First time', none: 'Not compared' };
  const TONE = { up: ' ca-chip--green', down: ' ca-chip--brass', held: '', new: '', none: '' };
  const ARROW = { up: '▲ ', down: '▼ ', held: '= ' };

  function changeChip(row) {
    if (row.pct === null) {
      const why = row.lift.placeKey === null ? 'Done at a gym or machine without a name, so there is nothing to compare it with'
        : row.kind === 'new' ? 'No earlier session of this training day with this lift at this gym in the loaded log' : 'One of the two was logged without weight';
      return '<span class="ca-chip" title="' + why + '">' + LABEL[row.kind] + '</span>';
    }
    const tone = row.look ? ' ca-chip--red' : TONE[row.kind];
    return '<span class="ca-chip' + tone + '" title="' + LABEL[row.kind] + ' against ' + esc(fmtDay(row.last.session.date)) + '">' + ARROW[row.kind] + pctText(row.pct) + '</span>';
  }

  // ── Render ────────────────────────────────────────────────────────────
  // h: { cardHead, bigTile, meter } from coach.js.

  function barHtml(r, today, earliest) {
    const atEnd = r.to >= today;
    return '<div class="tr-bar"><div><div class="ca-kicker">7-day training review</div><div class="tr-range">' + esc(fmtDay(r.from)) + ' – ' + esc(fmtDay(r.to, { year: 'numeric' })) + '</div></div>'
      + '<div class="tr-nav">'
      + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-tr="prev"' + (addDays(r.from, -1) < earliest ? ' disabled' : '') + '>‹ Earlier</button>'
      + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-tr="next"' + (atEnd ? ' disabled' : '') + '>Later ›</button>'
      + (atEnd ? '' : '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-tr="today">Last 7 days</button>')
      + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-tr="refresh">Refresh</button>'
      + '<button type="button" class="bulk-action-btn" data-tr="report">PDF report</button></div></div>';
  }

  /** [[label, value]] for the line under the dates. */
  function context(r, client) {
    const items = [];
    const add = (label, value) => { if (value) items.push([label, value]); };
    const p = r.position;
    add('Phase', client.trainingMode);
    add('Program', r.programName || client.activeProgramName);
    if (p) {
      const week = p.programWeek ? 'Week ' + p.programWeek + ' of ' + p.weekCount : 'Week off';
      add(p.block ? 'Block' : 'Week', (p.block ? p.block.name + ' · ' : '') + week + (p.deload ? ' · deload' : p.busy ? ' · busy week' : ''));
    }
    if (r.targetRir) add('Target effort', (r.targetRir[0] === r.targetRir[1] ? r.targetRir[0] : r.targetRir[0] + '–' + r.targetRir[1]) + ' RIR');
    add('Other gyms / machines', r.places.slice(0, 3).join(', ') + (r.places.length > 3 ? ' +' + (r.places.length - 3) : ''));
    return items;
  }

  function contextHtml(r, client) {
    const items = context(r, client).map(([label, value]) => '<div><span>' + label + '</span><b>' + esc(value) + '</b></div>');
    return items.length ? '<div class="tr-context">' + items.join('') + '</div>' : '';
  }

  function tilesHtml(r, h) {
    const t = r.totals;
    const of = (n, m) => (m ? ' of ' + m + ' planned' : '');
    const share = (n, m) => (m ? (n / m) * 100 : null);
    const tone = p => (p === null ? '' : p >= 100 * LOW_VOLUME ? 'green' : 'brass');
    const sPct = share(t.sessions, t.plannedSessions);
    const vPct = share(t.sets, t.plannedSets);
    const compared = t.up + t.held + t.down;
    return '<div class="ca-tiles">'
      + h.bigTile({ label: 'Sessions', icon: 'calendar', value: t.sessions, unit: of(t.sessions, t.plannedSessions), meterPct: sPct, meterTone: tone(sPct),
        sub: [r.missed.length ? 'Not logged: ' + esc(r.missed.join(', ')) : '', r.dueToday ? esc(r.dueToday) + ' is due today, not counted' : '',
          r.hasPlan || r.dueToday ? '' : 'No program plan to compare with'].filter(Boolean).join(' · ') })
      + h.bigTile({ label: 'Working sets', icon: 'dumbbell', value: t.sets, unit: of(t.sets, t.plannedSets), meterPct: vPct, meterTone: tone(vPct), sub: 'Warm-ups and skipped sets left out' })
      + h.bigTile({ label: 'Lifts up', icon: 'trendUp', value: compared ? t.up : '—', unit: compared ? ' of ' + compared : '', tone: t.look ? 'brass' : '',
        sub: compared ? t.held + ' held · ' + t.down + ' down' + (t.look ? ' (' + t.look + ' by 3% or more)' : '') : 'Nothing to compare with yet' })
      + h.bigTile({ label: 'Best this block', icon: 'activity', value: r.top ? pctText(r.top.blockPct) : '—',
        sub: r.top ? esc(r.top.lift.name) : (r.blockFrom ? 'No lift up since ' + esc(fmtDay(r.blockFrom)) + ' yet' : 'Needs one of your programs') })
      + '</div>';
  }

  function musclesHtml(r, h) {
    if (!r.muscles.length) return '';
    const max = Math.max(1, ...r.muscles.map(m => Math.max(m.sets, m.average || 0)));
    const rows = r.muscles.map(m => {
      const pct = r.hasPlan ? (m.planned ? (m.sets / m.planned) * 100 : 100) : (m.sets / max) * 100;
      const target = r.hasPlan ? (m.planned ? '/' + m.planned : ' · not planned') : (m.average !== null ? ' · avg ' + m.average : '');
      return '<div class="checkin-score-row tr-muscle"><span class="checkin-score-label">' + esc(cap(m.muscle)) + '</span>' + h.meter(pct, m.short ? 'brass' : 'green')
        + '<span class="checkin-score-val"><b>' + m.sets + '</b>' + target + '</span></div>';
    }).join('');
    const short = r.muscles.filter(m => m.short).length;
    return '<div class="d-card">' + h.cardHead('Sets per muscle', null, null, short ? '<span class="ca-chip ca-chip--brass">' + short + ' under 80%</span>' : '')
      + '<div class="tr-muscles">' + rows + '</div>'
      + '<p class="ws-empty-note">' + (r.hasPlan ? 'Sets done out of sets planned.' : r.averageWeeks ? 'Next to the average of the ' + plural(r.averageWeeks, 'week') + ' before.' : 'Sets done.')
      + ' Each set counts once, for the lift’s main muscle.</p></div>';
  }

  const FILTERS = [['all', 'All'], ['down', 'Down'], ['held', 'Held'], ['up', 'Up']];

  function progressionHtml(r, filter, h) {
    if (!r.lifts.length) return '';
    const n = { all: r.lifts.length, down: r.totals.down, held: r.totals.held, up: r.totals.up };
    const rows = r.lifts.filter(l => filter === 'all' || l.kind === filter);
    const body = rows.map(l => '<tr><td><b>' + esc(l.lift.name) + '</b><small>' + esc(dayName(l.session) || 'Workout') + ' · ' + esc(fmtDay(l.session.date)) + (l.lift.place ? ' · ' + esc(l.lift.place) : '') + '</small></td>'
      + '<td>' + esc(setText(l.lastBest, l.last ? l.last.lift.unit : '') || '—') + (l.last ? '<small>' + esc(fmtDay(l.last.session.date)) + '</small>' : '') + '</td>'
      + '<td>' + esc(setText(l.best, l.lift.unit)) + (l.best && l.best.rir !== null && l.best.rir !== undefined ? '<small>' + l.best.rir + ' RIR</small>' : '') + '</td>'
      + '<td>' + changeChip(l) + '</td>'
      + (r.blockFrom ? '<td>' + (l.blockPct === null ? '—' : pctText(l.blockPct)) + '</td>' : '') + '</tr>').join('');
    return '<div class="d-card">' + h.cardHead('Progression', null, null, '<div class="tr-filters" role="group" aria-label="Show lifts">' + FILTERS.map(([k, label]) =>
      '<button type="button" class="filter-tab' + (filter === k ? ' active' : '') + '" data-tr-filter="' + k + '" aria-pressed="' + (filter === k) + '">' + label + ' ' + n[k] + '</button>').join('') + '</div>')
      + (rows.length ? '<div class="tr-scroll"><table class="tr-table"><thead><tr><th>Lift</th><th>Last time</th><th>This week</th><th>Change</th>' + (r.blockFrom ? '<th>Since ' + esc(fmtDay(r.blockFrom)) + '</th>' : '') + '</tr></thead><tbody>' + body + '</tbody></table></div>'
        : '<p class="ws-empty-note">No lifts here this week.</p>')
      + '<p class="ws-empty-note">Best set as an estimated 1RM, against the last time the same training day had this lift at the same gym and machine. Effort isn’t counted: a set taken closer to failure also reads as up. Red is a drop of 3% or more.</p></div>';
  }

  function ratingText(rating) {
    if (!rating) return '';
    const bits = [];
    if (rating.progressive) bits.push('progress ' + rating.progressive + '/5');
    if (rating.fatigue) bits.push('fatigue ' + rating.fatigue + '/5');
    if (rating.missedWeightGoal >= 3) bits.push('missed weight goal');
    if (rating.missedRepGoal >= 3) bits.push('missed rep goal');
    return bits.length ? 'They rated it: ' + bits.join(' · ') : '';
  }

  // Keys from the app (src/js/workout-coach.js); sent only while the client
  // shares "Workout notes".
  const SKIP_LABEL = { pain: 'pain', time: 'no time', equipment: 'machine taken', tired: 'too tired', other: 'other reason' };
  const liftExtra = e => (e.swappedFrom ? '<small>Swapped from ' + esc(e.swappedFrom) + '</small>' : '') + (e.note ? '<small class="tr-note">“' + esc(e.note) + '”</small>' : '');

  // h.thread(session) (coach.js) returns the comments under a workout;
  // h.openId is the workout to show open instead of the newest.
  function sessionsHtml(r, h) {
    if (!r.sessions.length) return '';
    const items = r.sessions.slice().reverse().map((s, i) => {
      const up = s.rows.filter(x => x.kind === 'up').length;
      const down = s.rows.filter(x => x.kind === 'down').length;
      const meta = [s.session.planned && s.laidOut > s.sets ? s.sets + ' of ' + s.laidOut + ' sets' : plural(s.sets, 'set'),
        s.session.durationMin ? Math.round(s.session.durationMin) + ' min' : '', up ? up + ' up' : '', down ? down + ' down' : ''].filter(Boolean).join(' · ');
      const notDone = s.session.exercises.filter(e => !e.sets.length);
      const swapped = s.session.exercises.filter(e => e.swappedFrom).length;
      const chips = [
        s.session.planned && notDone.length ? (s.session.exercises.length - notDone.length) + ' of ' + plural(s.session.exercises.length, 'exercise') : '',
        notDone.length ? notDone.length + ' skipped' : '', swapped ? swapped + ' swapped' : '',
      ].filter(Boolean).map(t => '<span class="ca-chip">' + t + '</span>').join('');
      const isOpen = r.sessions.some(x => x.session.id === h.openId) ? s.session.id === h.openId : i === 0;
      const rating = ratingText(s.session.rating);
      return '<details class="fl-day" data-tr-session="' + esc(s.session.id) + '"' + (isOpen ? ' open' : '') + '><summary><span class="fl-date">' + esc(fmtDay(s.session.date, { weekday: 'short' })) + '</span><b>' + esc(s.name) + '</b><span class="fl-total">' + esc(meta) + '</span></summary>'
        + (chips ? '<div class="tr-chips">' + chips + '</div>' : '')
        + (rating ? '<p class="fl-note">' + esc(rating) + '</p>' : '')
        + '<div class="tr-scroll"><table class="tr-table"><thead><tr><th>Lift</th><th>This session</th><th>Last time</th><th>Change</th></tr></thead><tbody>'
        + s.rows.map(x => '<tr><td><b>' + esc(x.lift.name) + '</b>' + (x.lift.place ? '<small>' + esc(x.lift.place) + '</small>' : '') + liftExtra(x.lift) + '</td>'
          + '<td>' + esc(setsText(x.lift)) + '<small>' + x.lift.unit + '</small></td>'
          + '<td>' + (x.last ? esc(setsText(x.last.lift)) + '<small>' + x.last.lift.unit + ' · ' + esc(fmtDay(x.last.session.date)) + '</small>' : '—') + '</td>'
          + '<td>' + changeChip(x) + '</td></tr>').join('')
        + '</tbody></table></div>'
        + (notDone.length ? '<ul class="tr-skipped">' + notDone.map(e => '<li><b>' + esc(e.name) + '</b> not done' + (SKIP_LABEL[e.skipReason] ? ': ' + SKIP_LABEL[e.skipReason] : '') + liftExtra(e) + '</li>').join('') + '</ul>' : '')
        + (h.thread ? h.thread(s.session) : '') + '</details>';
    }).join('');
    return '<div class="d-card">' + h.cardHead('Sessions') + items + '<p class="ws-empty-note">Weight × reps, set by set. @2 = 2 reps in reserve, where they logged it.</p></div>';
  }

  /** The whole tab. o: { log, client, plan, end, today, filter, muscleOf, helpers } */
  // o.log is null when there are no workouts to show; o.logNote (HTML) then
  // says why. o.activity (HTML, activity-review.js) goes above the sessions.
  // o.points(review or null) returns the "What to raise" card (review-points.js).
  function html(o) {
    const activity = o.activity || '';
    const points = r => (o.points ? o.points(r) : '');
    if (!o.log) {
      const from = addDays(o.end, 1 - WINDOW);
      return barHtml({ from, to: o.end }, o.today, o.earliest || from) + points(null) + (o.logNote || '') + activity;
    }
    const r = build({ sessions: o.log.sessions, end: o.end, today: o.today, plan: o.plan, muscleOf: o.muscleOf });
    const bar = barHtml(r, o.today, o.log.from);
    if (!r.sessions.length) {
      const last = o.log.sessions.find(s => s.date <= o.end);
      return bar + points(r) + '<div class="d-card"><p class="ws-empty-note">No workouts logged in these 7 days.' + (last ? ' The last one before that was on ' + esc(fmtDay(last.date)) + '.' : '')
        + (r.totals.plannedSessions ? ' ' + plural(r.totals.plannedSessions, 'session') + ' planned.' : '') + '</p></div>' + activity;
    }
    return bar + contextHtml(r, o.client || {}) + tilesHtml(r, o.helpers) + points(r) + musclesHtml(r, o.helpers) + progressionHtml(r, o.filter || 'all', o.helpers) + activity + sessionsHtml(r, o.helpers)
      + (o.log.truncated ? '<p class="ws-empty-note">Only the newest workouts are loaded, so older comparisons can be missing.</p>' : '');
  }

  // Shared wording for review-report.js.
  const text = { pct: pctText, set: setText, sets: setsText, dayName, label: row => LABEL[row.kind] };

  return { WINDOW, addDays, localIso, makePlan, build, bestSet, change, context, text, html };
});
