/**
 * session-queue.js
 * Renders the "today's plan" list at the top of the Train tab's Log
 * sub-view. Which day is today comes from program-schedule.js (shared with
 * the Home card). The plan can be loaded into today's log like a template
 * (loadTodayProgramIntoLog), and its rows tick off as sets are logged.
 */
(function (global) {
  'use strict';

  // Local calendar day — workouts are keyed by it (index.html localDateKey()).
  function _localDateKey(d = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function _user() {
    return global.currentUser || (typeof localStorage !== 'undefined' && localStorage.getItem('fitnessAppUser'));
  }

  function _schedule() {
    if (global.programSchedule) return global.programSchedule;
    try { return typeof require === 'function' ? require('./program-schedule') : null; } catch { return null; }
  }

  function _session() {
    if (global.todaySession) return global.todaySession;
    try { return typeof require === 'function' ? require('./today-session') : null; } catch { return null; }
  }

  /** Today's session ({ name, exercises: [...], source }), or null: the
   * active program's day, else a template picked for today (today-session.js).
   * Follows program-schedule.js, so a "Do it today" swap on Home applies here. */
  function getTodaysPlannedDay() {
    const ts = _session();
    return ts ? ts.getTodaysSession(_user()) : null;
  }

  /** Where a non-program session came from: '' for a program day. */
  function sessionSourceLabel(day) {
    if (!day) return '';
    if (day.source === 'template') return 'Your template';
    if (day.source === 'rotation') return `Your usual next${day.lastDoneLabel ? ` · last done ${day.lastDoneLabel}` : ''}`;
    if (day.source === 'match') return `Compared with ${_whenLabel(day.lastDoneLabel)}`;
    return '';
  }

  /** "last Thu" / "yesterday" / "12 days ago" for a past session. */
  function _whenLabel(label) {
    if (!label) return 'last time';
    return /^(yesterday|\d)/.test(label) ? label : `last ${label}`;
  }

  // ── Save today as a routine ─────────────────────────────────────

  function _usual() {
    if (global.usualSession) return global.usualSession;
    try { return typeof require === 'function' ? require('./usual-session') : null; } catch { return null; }
  }

  function _muscleOf() { return typeof global.getMuscleGroup === 'function' ? global.getMuscleGroup : null; }

  function _templates() {
    return Array.isArray(global.resistanceTemplatesCache) ? global.resistanceTemplatesCache : [];
  }

  /** Today's lifted sets merged into one session (quick log saves a row per set), or null. */
  function todaysLiftedSession(u) {
    const usual = _usual();
    const user = u || _user();
    if (!usual || !user) return null;
    return usual.sessionsByDay(_readWorkouts(user), { on: _localDateKey() })[0] || null;
  }

  /** The saved template with exactly today's lifts, or null. */
  function _templateWithLifts(session) {
    const usual = _usual();
    const ts = _session();
    if (!usual || !ts || !session) return null;
    const names = session.lifts.map(l => l.name);
    return _templates().find(t => {
      const day = ts.templateToDay(t.data, { name: t.name, templateId: t.id });
      return day && usual.sameLifts(names, day.exercises.map(e => e.name));
    }) || null;
  }

  /** Offered once something's lifted today that isn't already a saved routine
   * (program days and templates are routines already). */
  function canSaveTodayAsRoutine(day) {
    if (day && (day.source === 'program' || day.source === 'template')) return false;
    const session = todaysLiftedSession();
    return !!(session && typeof global.persistTemplateRecord === 'function' && !_templateWithLifts(session));
  }

  function _saveRoutineButton(day) {
    if (!canSaveTodayAsRoutine(day)) return '';
    return `<button type="button" class="cta-capsule-outline train-hero-pm-btn" onclick="saveTodayAsRoutine()"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 2h12a1 1 0 0 1 1 1v19l-7-4-7 4V3a1 1 0 0 1 1-1z"/></svg>Save as routine</button>`;
  }

  /** Save today's lifts as a template in one tap, named after the session.
   * Returns the template name, or null when nothing was saved. */
  function saveTodayAsRoutine() {
    const usual = _usual();
    const session = todaysLiftedSession();
    if (!usual || !session) {
      if (global.showToast) global.showToast('Log a set first, then save it as a routine.', 'warn');
      return null;
    }
    const existing = _templateWithLifts(session);
    if (existing) {
      if (global.showToast) global.showToast(`Already saved as “${existing.name}”.`, 'success');
      return existing.name;
    }
    const day = getTodaysPlannedDay();
    const base = day && (day.source === 'match' || day.source === 'rotation') ? day.name : usual.nameForSession(session, _muscleOf());
    const taken = new Set(_templates().map(t => String(t.name || '').toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    const data = usual.sessionToTemplate(session, name);
    if (typeof global.persistTemplateRecord !== 'function') return null;
    const saving = global.persistTemplateRecord(name, data);
    if (saving && typeof saving.catch === 'function') saving.catch(() => { /* kept locally; sync retries */ });
    // persistTemplateRecord shows its own saved / saved-locally toast.
    renderTrainHero();
    return name;
  }

  /** Plan-list kicker for a session. */
  function _planKicker(day) {
    if (day.source === 'rotation') return `Your usual next · ${_escHTML(day.name)}`;
    if (day.source === 'match') return `Last time · ${_escHTML(day.name)}`;
    return `Today's plan · ${_escHTML(day.name)}`;
  }

  function _setSummary(ex) {
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    if (!sets.length) return '';
    const first = sets[0];
    const reps = first.reps != null
      ? (first.repsMax > first.reps ? `${first.reps}-${first.repsMax}` : first.reps)
      : '?';
    const weight = first.weight != null ? `${first.weight}` : null;
    // The coach's target effort: RIR, and the last set's when it differs.
    const last = sets[sets.length - 1].rir;
    const rir = first.rir != null ? ` · RIR ${first.rir}${sets.length > 1 && last != null && last !== first.rir ? `/${last}` : ''}` : '';
    return (weight ? `${sets.length}×${reps} · ${weight}` : `${sets.length}×${reps}`) + rir;
  }

  /** Sum of reps*weight across every planned set, in kg. */
  function _tonnageTarget(exercises) {
    return exercises.reduce((sum, ex) => {
      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      return sum + sets.reduce((s, set) => s + (Number(set.reps) || 0) * (Number(set.weight) || 0), 0);
    }, 0);
  }

  function _totalSets(exercises) {
    return exercises.reduce((n, ex) => n + (Array.isArray(ex.sets) ? ex.sets.length : 0), 0);
  }

  /** Average of any explicit per-set RPE targets in the plan, or null. */
  function _avgTargetRpe(exercises) {
    const rpes = [];
    exercises.forEach(ex => (ex.sets || []).forEach(s => { if (s.rpe != null) rpes.push(Number(s.rpe)); }));
    if (!rpes.length) return null;
    return (rpes.reduce((a, b) => a + b, 0) / rpes.length).toFixed(1);
  }

  function _muscleSummary(exercises) {
    if (typeof global.getMuscleGroup !== 'function') return '';
    const groups = [];
    exercises.forEach(ex => {
      const g = global.getMuscleGroup(ex.name);
      if (g && !groups.includes(g)) groups.push(g);
    });
    return groups.slice(0, 3).join(' · ');
  }

  /** Train tab hero pod: today's session name/muscles/set-target, tonnage-
   * target progress bar, and a start-session CTA. Real data throughout —
   * "vs last"/"fatigue"/"PR shots" have no computed source yet, so those
   * three stat cells are left out rather than fabricated (see the plan's
   * metrics decision — visual-only stats must be clearly non-real, and an
   * unlabeled fake number is worse than a shorter, honest stat row).
   */
  function renderTrainHero() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('trainHeroCard');
    if (!el) return;

    const day = getTodaysPlannedDay();
    if (!day) {
      const ts = _session();
      const declined = ts && ts.readDecline ? ts.readDecline(_user()) : null;
      el.innerHTML = `
        <div class="pod pod--hero train-hero-card">
          <div class="pod-kicker">${declined ? `${_escHTML(declined.name)} skipped today` : 'No session planned today'}</div>
          <p class="ws-empty-note" style="margin-top:8px;">${declined ? 'Log whatever you like, or load a template below. Your plan carries on tomorrow.' : "Load a saved template below to plan today's session, or just log as you go."}</p>${declined ? '<button type="button" class="cta-capsule-outline train-hero-pm-btn" onclick="undoDeclineFromLog()">Undo · bring it back</button>' : ''}
          <button type="button" class="cta-capsule-outline train-hero-pm-btn" onclick="_askGymThen(function(){ if(typeof startPerformanceMode==='function') startPerformanceMode(); })"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>Start in performance mode</button>${_saveRoutineButton(day)}
        </div>`;
      return;
    }

    const exercises = Array.isArray(day.exercises) ? day.exercises : [];
    const tonnageTargetKg = _tonnageTarget(exercises);
    const totalSets = _totalSets(exercises);
    const rpeTarget = _avgTargetRpe(exercises);
    const muscles = _muscleSummary(exercises);
    const ps = _schedule();
    const progress = ps ? ps.dayProgress(day, ps.workoutsOn(_localDateKey(), _user())) : null;
    const doneSets = progress ? progress.doneSets : 0;
    const doneKg = progress ? progress.doneKg : 0;
    const pct = tonnageTargetKg > 0
      ? Math.min(100, Math.round((doneKg / tonnageTargetKg) * 100))
      : (totalSets ? Math.round((doneSets / totalSets) * 100) : 0);

    el.innerHTML = `
      <div class="pod pod--hero train-hero-card">
        <div class="train-hero-top">
          <div>
            <div class="train-hero-name">${_escHTML(day.name)}</div>
            <div class="train-hero-meta">${muscles ? muscles + ' &middot; ' : ''}${exercises.length} lift${exercises.length === 1 ? '' : 's'} &middot; ${totalSets} set${totalSets === 1 ? '' : 's'}</div>
            ${sessionSourceLabel(day) ? `<div class="train-hero-meta train-hero-from">${_escHTML(sessionSourceLabel(day))}</div>` : ''}
          </div>
          ${rpeTarget ? `<div class="train-hero-rpe"><div class="home-hero-stat-lbl">Target RPE</div><div class="train-hero-rpe-val">${rpeTarget}</div></div>` : ''}
        </div>
        <div class="train-hero-tonnage-row">
          <span>TONNAGE ${(doneKg / 1000).toFixed(1)}t / ${(tonnageTargetKg / 1000).toFixed(1)}t</span>
          <span>${pct}% &middot; ${doneSets} of ${totalSets} sets</span>
        </div>
        <div class="train-hero-tonnage-track"><div class="train-hero-tonnage-fill" style="width:${pct}%"></div></div>
        <button class="cta-capsule train-hero-cta" onclick="_askGymThen(function(){ if(typeof loadTodayProgramIntoLog==='function') loadTodayProgramIntoLog(); else goToQuickLog(); })">${doneSets ? 'Continue session' : 'Start session'}</button>
        <button type="button" class="cta-capsule-outline train-hero-pm-btn" onclick="_askGymThen(function(){ if(typeof startPerformanceMode==='function') startPerformanceMode(); })"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>Start in performance mode</button>${_saveRoutineButton(day)}
      </div>`;
  }

  /** Sleep/Energy/Sore/Ready strip — all four values come straight from
   * the daily readiness check-in (src/js/readiness-checkin.js) when the
   * lifter has filled it in today; otherwise each cell shows "—". */
  function renderTrainReadinessStrip() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('trainReadinessStrip');
    if (!el) return;
    const entry = typeof global.getTodayReadinessEntry === 'function' ? global.getTodayReadinessEntry() : null;
    const cell = (label, val) => `<div class="train-strip-cell"><div class="home-hero-stat-lbl">${label}</div><div class="train-strip-val">${val != null ? val : '—'}</div></div>`;
    el.innerHTML = entry
      ? cell('Sleep', entry.sleep + '/5') + cell('Motivation', entry.motivation + '/5') + cell('Soreness', entry.soreness + '/5') + cell('Ready', entry.score)
      : cell('Sleep', null) + cell('Motivation', null) + cell('Soreness', null) + cell('Ready', null);
  }

  /** "Session so far" pod: exercises already logged today, from the same
   * workouts_<user> store renderWorkouts() reads (real data — every
   * exercise/set count shown here is something the user actually logged). */
  function renderSessionSoFar() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('sessionSoFarCard');
    if (!el) return;

    const u = global.currentUser || (typeof localStorage !== 'undefined' && localStorage.getItem('fitnessAppUser'));
    const todayStr = _localDateKey();
    let workouts = [];
    try { workouts = u ? JSON.parse(localStorage.getItem('workouts_' + u)) || [] : []; } catch { workouts = []; }
    // Every workout of today (a freeform one and a loaded plan can both
    // exist); a loaded plan's sets count once ticked, like everywhere else.
    const todays = workouts.filter(w => w && w.date === todayStr);
    const sc = global.SetComplete;
    const view = w => (sc && sc.isPlannedWorkout(w) ? sc.completedView(w) : w);
    const log = [].concat(...todays.map(w => { const v = view(w); return Array.isArray(v && v.log) ? v.log : []; }));
    // Warm-ups (warmup-sets.js) sit beside the log so no stat counts them.
    const warmups = [].concat(...todays.map(w => (Array.isArray(w.warmups) ? w.warmups : [])));

    if (!log.length && !warmups.length) { el.innerHTML = ''; return; }

    let totalSets = 0, totalVolumeKg = 0;
    log.forEach(entry => {
      const reps = Array.isArray(entry.repsArray) ? entry.repsArray : [];
      const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
      totalSets += entry.sets || reps.length;
      reps.forEach((r, i) => { totalVolumeKg += (Number(r) || 0) * (Number(weights[i]) || 0); });
    });

    // Group by exercise name — quick-log calls addLogEntry() once per
    // single set, so the same exercise can appear as several separate
    // log[] entries; show one row per exercise with the combined count.
    const byExercise = new Map();
    if (global.sessionGrouping) {
      // Same grouping as the log cards (by exercise id, else name, any case).
      global.sessionGrouping.groupSessionLog(log).forEach(block => {
        const last = block.sets[block.sets.length - 1];
        byExercise.set(block.name, { setCount: block.sets.length, lastReps: last ? last.reps : null, lastWeight: last ? last.weight : null });
      });
    } else {
      log.forEach(entry => {
        const reps = Array.isArray(entry.repsArray) ? entry.repsArray : [];
        const weights = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
        const existing = byExercise.get(entry.exercise) || { setCount: 0, lastReps: null, lastWeight: null };
        existing.setCount += reps.length;
        if (reps.length) { existing.lastReps = reps[reps.length - 1]; existing.lastWeight = weights[weights.length - 1]; }
        byExercise.set(entry.exercise, existing);
      });
    }

    const rows = Array.from(byExercise.entries()).map(([name, e]) => {
      const summary = e.setCount ? `${e.setCount}×${e.lastReps ?? '?'}${e.lastWeight != null ? ' · ' + e.lastWeight + ' kg' : ''}` : '';
      return `<div class="sq-row"><span class="sq-name">${_escHTML(name)}</span><span class="sq-summary">${summary}</span></div>`;
    }).join('') + (warmups.length
      ? `<div class="sq-row sq-row--warmup"><span class="sq-name">Warm-ups</span><span class="sq-summary">${warmups.length} set${warmups.length === 1 ? '' : 's'} · not counted</span></div>`
      : '');

    el.innerHTML = `
      <div class="pod sq-card">
        <div class="pod-row">
          <span class="pod-kicker">Session so far</span>
          <span class="sq-count">${totalSets} set${totalSets === 1 ? '' : 's'} &middot; ${(totalVolumeKg).toLocaleString()} kg</span>
        </div>
        ${rows}
      </div>`;
  }

  // ── Weekly sets per muscle ──────────────────────────────────────
  // The same numbers as Insights → Recovery: trailing 7-day sets per muscle
  // from recoveryMap.js computeMuscleRecoverySummary, against the lifter's
  // own weekly targets (Insights → Weekly targets, else the defaults). This
  // card used to keep its own coarse MEV/MAV/MRV ballparks and its own
  // counting (UTC dates, live log + a second archive), so the two screens
  // never agreed.

  function _readWorkoutHistory(u) {
    if (typeof global.getFullWorkoutHistory === 'function') {
      try { return global.getFullWorkoutHistory(u) || []; } catch { /* fall back */ }
    }
    try { return JSON.parse(localStorage.getItem('workouts_' + u)) || []; } catch { return []; }
  }

  /** First day of the running program's current week, or null (no program). */
  function _programWeekStart(u, now) {
    const sched = _schedule();
    if (!sched || typeof sched.programWeekStart !== 'function') return null;
    try { return sched.programWeekStart(u, now) || null; } catch { return null; }
  }

  /** Muscles trained this week: [{ muscle, sets, target, ratio }], most worked
   * first. "This week" is the program's week (from its first session) when a
   * program is running, else the last 7 days. opts.weekStart overrides it. */
  function weeklyMuscleVolume(user, opts) {
    const u = user || _user();
    const compute = global.computeMuscleRecoverySummary;
    if (!u || typeof compute !== 'function') return [];
    const options = opts || {};
    const workouts = options.workouts || _readWorkoutHistory(u);
    const readTargets = global.readMuscleWeeklyTargets;
    const weeklyTargets = (typeof readTargets === 'function' && readTargets(u)) || undefined;
    const weekStart = options.weekStart !== undefined ? options.weekStart : _programWeekStart(u, options.now);
    return compute(workouts, { weeklyTargets, now: options.now, weekStart: weekStart || undefined })
      .filter(r => r.sets > 0)
      .sort((a, b) => b.sets - a.sets);
  }

  /** The card's window label: "program week · since Mon" or "last 7 days". */
  function weeklyVolumeWindowLabel(user, now) {
    const start = _programWeekStart(user || _user(), now);
    if (!start) return 'last 7 days';
    const today = new Date(now || Date.now());
    if (_localDateKey(start) === _localDateKey(today)) return 'program week · from today';
    const abbr = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][start.getDay()];
    return `program week · since ${abbr}`;
  }

  function renderVolumeLandmarks() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('volumeLandmarksCard');
    if (!el) return;

    const rows = weeklyMuscleVolume();
    if (!rows.length) { el.innerHTML = ''; return; }
    const fmt = typeof global.formatSetCount === 'function' ? global.formatSetCount : n => String(n);

    el.innerHTML = `
      <div class="pod vl-card">
        <div class="pod-row">
          <span class="pod-kicker">Weekly sets per muscle</span>
          <span class="sq-count">${_escHTML(weeklyVolumeWindowLabel())} &middot; your targets</span>
        </div>
        ${rows.map(r => {
          const over = r.sets > r.target;
          const fillPct = r.target > 0 ? Math.min(100, Math.round((r.sets / r.target) * 100)) : 100;
          const label = r.muscle.charAt(0).toUpperCase() + r.muscle.slice(1);
          return `
        <div class="vl-row">
          <span class="vl-muscle">${_escHTML(label)}</span>
          <div class="vl-track">
            <div class="vl-fill" style="width:${fillPct}%;background:${over ? 'var(--fill-meter-brass)' : 'var(--fill-meter-b)'}"></div>
          </div>
          <span class="vl-count${over ? ' is-high' : ''}">${fmt(r.sets)}/${r.target}</span>
        </div>`;
        }).join('')}
      </div>`;
  }

  // ── Today's session in the log ──────────────────────────────────
  // Today's session (program day or template) loads into today's log as one
  // workout whose sets carry the planned reps/weights and get ticked Done as
  // they're lifted. metadata.source ('program' | 'template') marks it so it's
  // loaded only once, and metadata.planned makes program-schedule.js
  // dayProgress() count only its ticked sets.

  function _readWorkouts(u) {
    try { return JSON.parse(localStorage.getItem('workouts_' + u)) || []; } catch { return []; }
  }

  /** Index of today's workout loaded from this session, or -1. */
  function _loadedProgramWorkoutIndex(day, workouts) {
    const todayStr = _localDateKey();
    const ts = _session();
    if (ts) return workouts.findIndex(w => ts.isLoadedFrom(w, day, todayStr));
    return workouts.findIndex(w => w && w.date === todayStr && w.metadata && w.metadata.source === 'program'
      && w.metadata.programDay === day.name);
  }

  function _lastWeightFor(name) {
    if (typeof global.getExerciseStats !== 'function') return null;
    try {
      const stats = global.getExerciseStats(name);
      return stats && stats.lastTopSet && Number(stats.lastTopSet.weight) > 0 ? Number(stats.lastTopSet.weight) : null;
    } catch { return null; }
  }

  /** Next session's advice for a lift (progressiveOverload.js), judged
   * against the coach's range for this session. */
  function _suggestFor(name, repRange) {
    if (typeof global.suggestNextSession !== 'function' || typeof global.getOverloadWorkouts !== 'function') return null;
    try {
      const sc = global.SetComplete;
      const all = global.getOverloadWorkouts();
      const history = sc && typeof sc.completedWorkouts === 'function' ? sc.completedWorkouts(all) : all;
      return global.suggestNextSession(name, history, repRange ? { repRange } : {});
    } catch { return null; }
  }

  /** The coach's rep range for an exercise: '8-12', '8', or null. */
  function _plannedRange(first) {
    const lo = Number(first && first.reps) || 0;
    const hi = Number(first && first.repsMax) || 0;
    if (!(lo > 0)) return null;
    return hi > lo ? `${lo}-${hi}` : String(lo);
  }

  /** Build the template-style log entries for a program day. Planned weight
   * wins; otherwise next session's progression advice (double progression in
   * the coach's rep range: a rep more while there's room, else more weight);
   * otherwise last time's top-set weight; otherwise blank (0). */
  function buildProgramDayLog(day, dateKey, lastWeightFor, suggestFor) {
    const lookup = typeof lastWeightFor === 'function' ? lastWeightFor : () => null;
    const advise = typeof suggestFor === 'function' ? suggestFor : () => null;
    return (Array.isArray(day.exercises) ? day.exercises : []).map((ex, exerciseIndex) => {
      const sets = Array.isArray(ex.sets) && ex.sets.length ? ex.sets : [{ reps: 0 }];
      const fallback = lookup(ex.name);
      const rest = Number(sets[0].restSec);
      const repRange = _plannedRange(sets[0]);
      const hi = Number(sets[0].repsMax) > Number(sets[0].reps) ? Number(sets[0].repsMax) : Number(sets[0].reps) || 0;
      const advice = advise(ex.name, repRange);
      const top = advice && advice.topSet && Number(advice.topSet.weight) > 0 ? advice.topSet : null;
      const adviceBackoff = advice && Array.isArray(advice.sets) ? advice.sets.find(s => s.setType === 'backoff') : null;
      const weightFor = (set) => {
        if (Number(set.weight) > 0) return Number(set.weight);
        if (top) return set.setType === 'backoff' && adviceBackoff ? adviceBackoff.weight : top.weight;
        return fallback || 0;
      };
      // Reps: the coach's target, raised to the advised reps (never past the
      // top of the coach's range) when the load came from the advice.
      const repsFor = (set) => {
        const planned = Number(set.reps) || 0;
        if (!top || Number(set.weight) > 0 || set.setType === 'backoff' || advice.strategy === 'deload') return planned;
        const want = hi > 0 ? Math.min(hi, Number(top.reps) || 0) : Number(top.reps) || 0;
        return Math.max(planned, want);
      };
      return {
        exercise: ex.name,
        sets: sets.length,
        repsArray: sets.map(repsFor),
        weightsArray: sets.map(weightFor),
        // What the plan asked for, kept when the lifter changes the weight:
        // a set lighter than last time on purpose gets no "below last" chip
        // (set-compare-core.js).
        plannedWeightsArray: sets.map(weightFor),
        ...(advice && advice.strategy === 'deload' ? { plannedLighter: true } : {}),
        // The coach's range rides along so the progression engine judges
        // this lift against it (not a guessed one) next time.
        ...(repRange ? { repRange } : {}),
        dropsetArray: sets.map(() => false),
        restPauseArray: sets.map(() => false),
        skippedArray: sets.map(() => false),
        completedArray: sets.map(() => false),
        setTypeArray: sets.map(set => set.setType || 'standard'),
        groupType: ex.supersetGroup ? 'superset' : 'straight',
        groupId: ex.supersetGroup ? `program_${ex.supersetGroup}` : null,
        templateExerciseId: `program_${exerciseIndex}`,
        // Rest the plan prescribes (set-complete.js starts it on each tick),
        // and whether it sets the back-off weight itself — otherwise it's
        // worked out from the top set's reps left once that's ticked.
        restSec: rest > 0 ? rest : null,
        // The coach's target effort: advice reads it until reps left is logged.
        targetRIR: Number.isFinite(Number(sets[0].rir)) && sets[0].rir !== null && sets[0].rir !== '' ? Number(sets[0].rir) : null,
        plannedBackoffWeight: sets.some(set => set.setType === 'backoff' && Number(set.weight) > 0),
        unit: 'kg',
        date: dateKey,
      };
    });
  }

  function _openAndScrollTo(workoutIndex, entryIndex) {
    if (typeof document === 'undefined') return;
    const details = document.getElementById(`workoutDetails${workoutIndex}`);
    if (details) details.style.display = 'block';
    const strip = entryIndex != null ? document.getElementById(`exProgress_${workoutIndex}_${entryIndex}`) : null;
    const target = (strip && strip.parentElement) || details;
    if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /** Workout metadata for a session loaded into the log. */
  function sessionMetadata(day) {
    if (day && day.source === 'rotation') {
      return { source: 'rotation', planned: true, rotationKey: day.rotationKey || null, sessionName: day.name };
    }
    if (day && day.source === 'template') {
      return { source: 'template', planned: true, templateId: day.templateId || null, templateName: day.name };
    }
    return { source: 'program', planned: true, programId: day.programId || null, programDay: day.name, programName: day.programName || '' };
  }

  /**
   * Turn a freeform workout into today's planned session. Sets already
   * logged by hand count as done: they're ticked, and each takes the place of
   * one of that exercise's planned sets. Entries follow the plan's order; lifts
   * that aren't in the plan stay first (they were done first). Mutates `workout`.
   */
  function mergePlannedIntoWorkout(workout, plannedLog, metadata, name) {
    const grouping = global.sessionGrouping;
    const PER = (grouping && grouping.PER_SET_ARRAYS) || ['repsArray', 'weightsArray', 'rpeArray', 'rirArray', 'dropsetArray',
      'restPauseArray', 'unilateralArray', 'sideRepsArray', 'skippedArray', 'completedArray', 'setTypeArray', 'advancedArray',
      'setCompare', 'plannedWeightsArray'];
    const keyOf = e => {
      const n = String((e && e.exercise) || '').trim().toLowerCase();
      return grouping && typeof grouping.exerciseIdFor === 'function' ? grouping.exerciseIdFor(n) || n : n;
    };
    const logged = (Array.isArray(workout.log) ? workout.log : []).map(e => {
      const reps = Array.isArray(e.repsArray) ? e.repsArray : [];
      return Object.assign({}, e, { completedArray: reps.map(() => true) });
    });
    const doneBy = new Map();
    logged.forEach(e => doneBy.set(keyOf(e), (doneBy.get(keyOf(e)) || 0) + (e.repsArray || []).length));
    const used = new Set();
    const ordered = [];
    (plannedLog || []).forEach(p => {
      const k = keyOf(p);
      logged.forEach((e, i) => { if (!used.has(i) && keyOf(e) === k) { used.add(i); ordered.push(e); } });
      let skip = Math.min(doneBy.get(k) || 0, (p.repsArray || []).length);
      doneBy.set(k, (doneBy.get(k) || 0) - skip);
      if (skip >= (p.repsArray || []).length) return;
      const rest = Object.assign({}, p);
      PER.forEach(key => { if (Array.isArray(p[key])) rest[key] = p[key].slice(skip); });
      rest.sets = rest.repsArray.length;
      ordered.push(rest);
    });
    const extras = logged.filter((_, i) => !used.has(i));
    workout.log = extras.concat(ordered);
    workout.metadata = Object.assign({}, workout.metadata || {}, metadata);
    if (!workout.title || /^Workout on /.test(workout.title)) workout.title = name || workout.title;
    return workout;
  }

  /** Load today's session into today's log (once), then open it. A template
   * goes through the template loader (index.html loadResistanceTemplateById)
   * so it keeps its set definitions. Returns the workout index, or -1 when
   * there's nothing to load. */
  function loadTodayProgramIntoLog(opts) {
    const options = opts || {};
    const day = getTodaysPlannedDay();
    const u = _user();
    if (!day || !u || !Array.isArray(day.exercises) || !day.exercises.length) {
      if (global.showToast) global.showToast('No session planned today.', 'warn');
      return -1;
    }
    const ts = _session();
    // Matched to a past session while lifting freeform: nothing to load, so
    // carry on with the next lift from last time.
    if (day.source === 'match') {
      _continueMatched(day, u);
      return -1;
    }
    // "Usual next" is stored as today's pick, so it stays put once started.
    if (day.source === 'rotation' && ts) ts.pickSessionForToday(day, { user: u });
    let workouts = _readWorkouts(u);
    let index = _loadedProgramWorkoutIndex(day, workouts);
    if (index === -1 && day.source === 'template' && typeof global.loadResistanceTemplateById === 'function') {
      if (global.loadResistanceTemplateById(day.templateId, { quiet: true })) {
        workouts = _readWorkouts(u);
        index = _loadedProgramWorkoutIndex(day, workouts);
        if (index !== -1 && global.showToast) global.showToast(`${day.name} loaded`, 'success');
      }
    }
    if (index === -1) {
      const dateKey = _localDateKey();
      const plannedLog = buildProgramDayLog(day, dateKey, _lastWeightFor, _suggestFor);
      // Already lifting freeform today: load the plan into that workout, so
      // the log and the program are one session, not two.
      const freeform = workouts.findIndex(w => w && w.date === dateKey && !(w.metadata && w.metadata.planned) && Array.isArray(w.log));
      if (freeform !== -1) {
        mergePlannedIntoWorkout(workouts[freeform], plannedLog, sessionMetadata(day), day.name);
        index = freeform;
      } else {
        workouts.push({
          title: day.name,
          date: dateKey,
          metadata: sessionMetadata(day),
          log: plannedLog,
          restBreaks: [],
        });
        index = workouts.length - 1;
      }
      localStorage.setItem('workouts_' + u, JSON.stringify(workouts));
      if (typeof global.renderWorkouts === 'function') global.renderWorkouts();
      if (global.showToast) global.showToast(day.source === 'program' ? `${day.name} loaded from your program` : `${day.name} loaded`, 'success');
    }
    renderSessionQueue();
    if (options.scroll !== false) setTimeout(() => _openAndScrollTo(index, null), 60);
    return index;
  }

  /** After "Not today": take today's workout loaded from `day` back out of
   * the log when no set in it has been ticked yet. Returns true if removed. */
  function unloadUntouchedSession(day) {
    const u = _user();
    if (!day || !u) return false;
    const workouts = _readWorkouts(u);
    const index = _loadedProgramWorkoutIndex(day, workouts);
    if (index === -1) return false;
    const touched = (workouts[index].log || []).some(entry => (entry.completedArray || []).some(Boolean));
    if (touched) return false;
    workouts.splice(index, 1);
    localStorage.setItem('workouts_' + u, JSON.stringify(workouts));
    if (typeof global.syncLocalHistoryFromWorkouts === 'function') global.syncLocalHistoryFromWorkouts();
    if (typeof global.renderWorkouts === 'function') global.renderWorkouts();
    return true;
  }

  /** Log tab "Not today": same as the Home card's (today-program.js). */
  function declineTodayFromLog() {
    if (typeof global.declineTodaySession === 'function') return global.declineTodaySession();
    const ts = _session();
    const day = getTodaysPlannedDay();
    if (!ts || !ts.declineToday || !ts.declineToday({ user: _user(), day })) return false;
    unloadUntouchedSession(day);
    renderSessionQueue();
    renderTrainHero();
    return true;
  }

  /** Undo "Not today" from the Log tab. */
  function undoDeclineFromLog() {
    const ts = _session();
    if (ts && ts.undoDecline) ts.undoDecline(_user());
    renderSessionQueue();
    renderTrainHero();
    if (typeof global.renderTodayProgramCard === 'function') global.renderTodayProgramCard();
  }

  /** The lift being worked on (program-schedule.js currentLiftIndex). */
  function _currentIdx(progress) {
    if (!progress) return -1;
    if (Number.isInteger(progress.current)) return progress.current;
    return progress.lifts.findIndex(l => !l.complete);
  }

  /** Open quick log on the first lift from last time not yet matched today. */
  function _continueMatched(day, u) {
    const ps = _schedule();
    const progress = ps ? ps.dayProgress(day, ps.workoutsOn(_localDateKey(), u)) : null;
    const i = progress ? _currentIdx(progress) : -1;
    const ex = i === -1 ? null : day.exercises[i];
    if (ex && typeof global.startQuickLogFor === 'function') {
      const first = (ex.sets && ex.sets[0]) || {};
      global.startQuickLogFor(ex.name, {
        weight: first.weight != null ? Number(first.weight) : null,
        reps: first.reps != null ? Number(first.reps) : null,
      });
    } else if (typeof global.goToQuickLog === 'function') {
      global.goToQuickLog();
    }
  }

  function _escHTML(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** The "Today's program" row above the template picker in the log form. */
  function renderProgramTemplateRow() {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('programTemplateRow');
    if (!el) return;
    const day = getTodaysPlannedDay();
    const exercises = day && Array.isArray(day.exercises) ? day.exercises : [];
    const ts = _session();
    const declined = !day && ts && ts.readDecline ? ts.readDecline(_user()) : null;
    if (declined) {
      el.hidden = false;
      el.innerHTML = `
      <button type="button" class="sq-program-load is-loaded" onclick="undoDeclineFromLog()">
        <span class="sq-program-load-text">
          <span class="sq-program-load-name">${_escHTML(declined.name)} skipped today</span>
          <span class="sq-program-load-sub">Not preloaded · your plan carries on tomorrow</span>
        </span>
        <span class="sq-program-load-cta">Undo</span>
      </button>`;
      return;
    }
    if (!day || !exercises.length || day.source === 'match') { el.innerHTML = ''; el.hidden = true; return; }
    const loaded = _loadedProgramWorkoutIndex(day, _readWorkouts(_user())) !== -1;
    const ps = _schedule();
    const started = !!(ps && ps.dayProgress(day, ps.workoutsOn(_localDateKey(), _user())).started);
    const week = day.weekCount > 1 ? ` · week ${day.weekNum}` : '';
    const source = day.source === 'program'
      ? `${_escHTML(day.programName || 'Your program')}${week}`
      : _escHTML(day.source === 'rotation' ? `Last done ${day.lastDoneLabel || 'recently'}` : 'Your template');
    const label = day.source === 'program' ? "Today's program" : day.source === 'rotation' ? 'Your usual next' : "Today's session";
    el.hidden = false;
    el.innerHTML = `
      <button type="button" class="sq-program-load${loaded ? ' is-loaded' : ''}" onclick="loadTodayProgramIntoLog()">
        <span class="sq-program-load-text">
          <span class="sq-program-load-name">${loaded ? `${_escHTML(day.name)} is in today's log` : `${label}: ${_escHTML(day.name)}`}</span>
          <span class="sq-program-load-sub">${source} · ${exercises.length} lift${exercises.length === 1 ? '' : 's'}</span>
        </span>
        <span class="sq-program-load-cta">${loaded ? 'Show' : 'Load'}</span>
      </button>${started ? '' : `
      <button type="button" class="sq-program-decline" onclick="declineTodayFromLog()">Not today</button>`}`;
  }

  function renderSessionQueue() {
    if (typeof document === 'undefined') return;
    renderProgramTemplateRow();
    const el = document.getElementById('sessionQueueCard');
    if (!el) return;

    const day = getTodaysPlannedDay();
    const exercises = day && Array.isArray(day.exercises) ? day.exercises : [];
    if (!day || !exercises.length) { el.innerHTML = ''; return; }

    const ps = _schedule();
    const progress = ps ? ps.dayProgress(day, ps.workoutsOn(_localDateKey(), _user())) : null;
    const tracking = !!(progress && progress.started);
    const currentIdx = tracking ? _currentIdx(progress) : -1;

    const _esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const hasStats = typeof global.getExerciseStats === 'function';
    const rows = exercises.map((ex, i) => {
      const first = (ex.sets && ex.sets[0]) || {};
      const lift = progress ? progress.lifts[i] : null;
      const done = !!(lift && lift.complete);
      let tail;
      if (tracking) {
        tail = `<span class="sq-setcount">${lift ? lift.done : 0}/${lift ? lift.planned : 0}</span>`;
      } else {
        const stats = hasStats ? global.getExerciseStats(ex.name) : null;
        const pctHTML = stats && stats.pctOf1rm != null
          ? `<span class="sq-e1rm">${stats.pctOf1rm}%</span>` : '<span class="sq-e1rm">—</span>';
        const deltaHTML = stats && stats.deltaWeight != null
          ? `<span class="sq-delta ${stats.deltaWeight > 0 ? 'is-up' : stats.deltaWeight < 0 ? 'is-down' : 'is-flat'}">${stats.deltaWeight > 0 ? '+' : ''}${stats.deltaWeight}</span>`
          : '<span class="sq-delta is-flat">=</span>';
        tail = pctHTML + deltaHTML;
      }
      return `
      <div class="sq-row sq-row--tap${done ? ' is-done' : ''}${i === currentIdx ? ' is-current' : ''}" data-ex-name="${_esc(ex.name)}" data-ex-weight="${first.weight ?? ''}" data-ex-reps="${first.reps ?? ''}">
        <span class="sq-index">${done ? '✓' : i + 1}</span>
        <span class="sq-name">${_escHTML(ex.name)}${global.ExerciseVideos ? global.ExerciseVideos.button(ex.name) : ''}</span>
        <span class="sq-summary">${_setSummary(ex)}</span>
        ${tail}
      </div>`;
    }).join('');

    const head = tracking
      ? `<span class="sq-count">${progress.doneLifts} of ${progress.totalLifts} &middot; ${progress.doneSets}/${progress.totalSets} sets</span>`
      : '<span class="sq-count">load &middot; %1RM &middot; &Delta; last</span>';
    const pct = tracking && progress.totalSets ? Math.round((progress.doneSets / progress.totalSets) * 100) : 0;
    const bar = tracking
      ? `<div class="sq-progress" role="progressbar" aria-label="Sets done today" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`
      : '';

    el.innerHTML = `
      <div class="pod sq-card">
        <div class="pod-row">
          <span class="pod-kicker">${_planKicker(day)}</span>
          ${head}
        </div>
        ${bar}
        ${rows}
      </div>`;

    if (!el._tapWired) {
      el._tapWired = true;
      el.addEventListener('click', (e) => {
        const row = e.target.closest('.sq-row--tap');
        if (!row) return;
        // Day loaded like a template: jump to that lift's card to tick sets.
        const planned = getTodaysPlannedDay();
        const workouts = _readWorkouts(_user());
        const loadedIdx = planned ? _loadedProgramWorkoutIndex(planned, workouts) : -1;
        if (loadedIdx !== -1) {
          const name = String(row.dataset.exName || '').trim().toLowerCase();
          const log = workouts[loadedIdx].log || [];
          const entryIndex = log.findIndex(entry => String(entry.exercise || '').trim().toLowerCase() === name);
          _openAndScrollTo(loadedIdx, entryIndex === -1 ? null : entryIndex);
          return;
        }
        if (typeof global.startQuickLogFor !== 'function') return;
        global.startQuickLogFor(row.dataset.exName, {
          weight: row.dataset.exWeight ? Number(row.dataset.exWeight) : null,
          reps: row.dataset.exReps ? Number(row.dataset.exReps) : null,
        });
      });
    }
  }

  // ── Quick log — one-tap single-set logging ──────────────────────
  // Drives the existing #exercise/#sets/#reps_0/#weight_0 fields and
  // calls the existing addLogEntry() — no parallel save path, no new
  // data shape. This is purely a faster front door onto the same
  // workouts_<user> store the manual form already writes to.

  let _qlExerciseName = null;
  let _qlWeight = null;
  let _qlReps = null;
  // Left/right reps for an L/R set with "Same reps both sides" switched off.
  let _qlRepsLeft = null;
  let _qlRepsRight = null;
  // Last exercise a set was quick-logged for. Once the lifter moves on to a
  // different exercise, the previous one's weight/reps stop being sticky.
  let _qlLoggedName = null;
  const _sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

  function _round1(n) { return Math.round(n * 10) / 10; }

  function _syncQuickLogDisplay() {
    if (typeof document === 'undefined') return;
    const w = document.getElementById('qlWeightVal');
    const r = document.getElementById('qlRepsVal');
    const rl = document.getElementById('qlRepsLeftVal');
    const rr = document.getElementById('qlRepsRightVal');
    _showQuickLogVal(w, _qlWeight);
    _showQuickLogVal(r, _qlReps);
    _showQuickLogVal(rl, _qlRepsLeft);
    _showQuickLogVal(rr, _qlRepsRight);
  }

  // Stepper values are inputs (tap to type on the number keyboard) — the
  // one being typed in is left alone so the caret doesn't jump.
  function _showQuickLogVal(el, v) {
    if (!el) return;
    if (el.tagName === 'INPUT') {
      if (document.activeElement !== el) el.value = v != null ? v : '';
    } else {
      el.textContent = v != null ? v : '—';
    }
  }

  /** Typed straight into a stepper value. Empty/invalid input leaves the
   * last good value in place (restored on blur by quickLogTypedDone). */
  function quickLogTyped(field, raw) {
    const n = parseFloat(String(raw).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) return;
    if (field === 'weight') _qlWeight = _round1(n);
    else if (field === 'repsLeft') _qlRepsLeft = Math.round(n);
    else if (field === 'repsRight') _qlRepsRight = Math.round(n);
    else _qlReps = Math.round(n);
    _writeQuickLogToForm();
  }

  function quickLogTypedDone() {
    // Runs on blur, after focus has left — repaints every value cleanly.
    setTimeout(_syncQuickLogDisplay, 0);
  }

  function _qlSidesUneven() {
    if (typeof document === 'undefined') return false;
    const uni = document.getElementById('qlUnilateral');
    const same = document.getElementById('qlSameSides');
    return !!(uni && uni.checked && same && !same.checked);
  }

  /** Show/hide the L/R panel and swap the single Reps stepper for the
   * Left/Right steppers while the sides differ. */
  function _syncQuickLogSidesUI() {
    if (typeof document === 'undefined') return;
    const uni = document.getElementById('qlUnilateral');
    const panel = document.getElementById('qlSidesPanel');
    const row = document.getElementById('qlSidesRow');
    const repsField = document.getElementById('qlRepsField');
    const uneven = _qlSidesUneven();
    if (panel) panel.hidden = !(uni && uni.checked);
    if (row) row.hidden = !uneven;
    if (repsField) repsField.hidden = uneven;
  }

  function toggleQuickLogUnilateral() {
    _syncQuickLogSidesUI();
    _writeQuickLogToForm();
  }

  function toggleQuickLogSameSides() {
    // Splitting sides: start both from the current reps.
    if (_qlSidesUneven()) {
      _qlRepsLeft = _qlReps;
      _qlRepsRight = _qlReps;
    }
    _syncQuickLogSidesUI();
    _syncQuickLogDisplay();
    _writeQuickLogToForm();
  }

  function _writeQuickLogToForm() {
    if (typeof document === 'undefined') return;
    const weightEl = document.getElementById('weight_0');
    const repsEl = document.getElementById('reps_0');
    if (weightEl && _qlWeight != null) weightEl.value = _qlWeight;
    if (repsEl && _qlReps != null) repsEl.value = _qlReps;

    // Copy the quick-log-native Top/BO/Drop/RP/L-R pills onto the real
    // set-0 checkboxes addLogEntry() reads. Those checkboxes live inside
    // #setInputsContainer and get wiped back to unchecked every time
    // generateSetInputs(1) reruns (every #exercise keystroke while only
    // one row exists, and again inside quickLogSet() right before this
    // runs) — so this has to happen after every regeneration, not just once.
    const topPill = document.getElementById('qlTopSet');
    const boPill = document.getElementById('qlBackoff');
    const dsPill = document.getElementById('qlDropset');
    const rpPill = document.getElementById('qlRestPause');
    const uniPill = document.getElementById('qlUnilateral');
    const topEl = document.getElementById('topSet_0');
    const boEl = document.getElementById('backoff_0');
    const dsEl = document.getElementById('dropset_0');
    const rpEl = document.getElementById('restPause_0');
    const uniEl = document.getElementById('unilateral_0');
    if (topEl) topEl.checked = !!(topPill && topPill.checked);
    if (boEl) boEl.checked = !!(boPill && boPill.checked);
    if (dsEl) dsEl.checked = !!(dsPill && dsPill.checked);
    if (rpEl) rpEl.checked = !!(rpPill && rpPill.checked);
    if (uniEl) uniEl.checked = !!(uniPill && uniPill.checked);

    // Left/right split → row 0's sides fields (updateRepsLabel opens them
    // and syncSideReps sets reps_0 to the count the set is logged as).
    const samePill = document.getElementById('qlSameSides');
    const sameEl = document.getElementById('sameSides_0');
    if (sameEl) sameEl.checked = !(samePill && !samePill.checked);
    if (_qlSidesUneven()) {
      const leftEl = document.getElementById('repsLeft_0');
      const rightEl = document.getElementById('repsRight_0');
      if (leftEl) leftEl.value = _qlRepsLeft != null ? _qlRepsLeft : '';
      if (rightEl) rightEl.value = _qlRepsRight != null ? _qlRepsRight : '';
      if (typeof global.syncSideReps === 'function') global.syncSideReps(0);
    }
    if (typeof global.updateRepsLabel === 'function') global.updateRepsLabel(0);

    if (typeof global.updateAddButtonState === 'function') global.updateAddButtonState();
  }

  /** A set can be the Top Set OR a Back-off Set, never both — checking one
   * clears the other, mirroring the per-row toggleSetRole() behavior for
   * rows added via "+ Add another set". */
  function toggleQuickLogSetRole(role) {
    if (typeof document === 'undefined') return;
    const topEl = document.getElementById('qlTopSet');
    const boEl = document.getElementById('qlBackoff');
    if (!topEl || !boEl) return;
    if (role === 'top' && topEl.checked) {
      boEl.checked = false;
    } else if (role === 'backoff' && boEl.checked) {
      topEl.checked = false;
    }
    _writeQuickLogToForm();
  }

  /** Reps-left chips: one choice at most (tap again to clear). */
  function setQuickLogRIR(el) {
    if (typeof document === 'undefined' || !el) return;
    if (el.checked) {
      document.querySelectorAll('input[name="qlRir"]').forEach((other) => { if (other !== el) other.checked = false; });
    }
  }

  /** Top/BO/Drop/RP/L-R are per-set flags, not sticky like weight/reps —
   * clear them back to unchecked (new exercise, or after a set was just
   * logged). */
  function _resetQuickLogSetOpts() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('input[name="qlRir"]').forEach((el) => { el.checked = false; });
    ['qlTopSet', 'qlBackoff', 'qlDropset', 'qlRestPause', 'qlUnilateral'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    const same = document.getElementById('qlSameSides');
    if (same) same.checked = true;
    _qlRepsLeft = null;
    _qlRepsRight = null;
    _syncQuickLogSidesUI();
  }

  /**
   * Follow last time's set structure for the set about to be logged: if
   * that set was the Top Set or a Back-off, pre-select the same pill (the
   * lifter can untick it), and right after today's Top Set put the back-off
   * weight worked out from it (workout-intelligence.js getBackoffTarget) on
   * the stepper. Without this, sets quick-logged outside a loaded plan went
   * in untagged, so the back-offs never followed a heavier top set.
   */
  function _presetFromLastTime(name) {
    if (typeof document === 'undefined' || !name) return;
    const u = _user();
    if (!u || typeof global.getLastSessionComparison !== 'function') return;
    let cmp = null;
    try { cmp = global.getLastSessionComparison(name, u); } catch { cmp = null; }
    const next = cmp && cmp.last[cmp.today.length];
    if (!next) return;
    const topEl = document.getElementById('qlTopSet');
    const boEl = document.getElementById('qlBackoff');
    const picked = !!((topEl && topEl.checked) || (boEl && boEl.checked));
    if (!picked && next.type === 'top-set' && topEl) topEl.checked = true;
    if (!picked && next.type === 'backoff' && boEl) boEl.checked = true;
    const prev = cmp.today[cmp.today.length - 1];
    if (next.type === 'backoff' && prev && prev.type === 'top-set' && typeof global.getBackoffTarget === 'function') {
      let bo = null;
      try { bo = global.getBackoffTarget(name, u, cmp); } catch { bo = null; }
      if (bo) {
        _qlWeight = bo.weight;
        if (bo.reps > 0) _qlReps = bo.reps;
        _syncQuickLogDisplay();
      }
    }
  }

  /** Sets already logged today for this exercise (its whole block, matched
   * by id or case-insensitive name) — from the store renderSessionSoFar() reads. */
  /**
   * Today's lifted sets as one workout: every workout of the day, with a
   * loaded program/template day narrowed to its ticked sets (its unticked
   * sets are still to do). Null when nothing is logged today.
   */
  function _todaysLifted(workouts) {
    const day = (Array.isArray(workouts) ? workouts : []).filter(w => w && w.date === _localDateKey());
    if (!day.length) return null;
    const sc = global.SetComplete;
    const view = sc && typeof sc.completedWorkouts === 'function' ? sc.completedWorkouts(day) : day;
    return { date: _localDateKey(), log: view.reduce((all, w) => all.concat(Array.isArray(w.log) ? w.log : []), []) };
  }

  function _todaysSetCount(name) {
    const u = _user();
    if (!u || typeof localStorage === 'undefined') return 0;
    try {
      const workouts = JSON.parse(localStorage.getItem('workouts_' + u)) || [];
      const block = _todaysBlock(_todaysLifted(workouts), name);
      return block ? block.sets.length : 0;
    } catch { return 0; }
  }

  /** Today's exercise block for `name` (matched by id, else name), or null. */
  function _todaysBlock(today, name) {
    const g = global.sessionGrouping;
    if (!today || !name) return null;
    if (g) return g.findBlockFor(today.log || [], name);
    const sets = [];
    (today.log || []).forEach((e, entryIndex) => {
      if (String(e.exercise || '').trim().toLowerCase() !== String(name).trim().toLowerCase()) return;
      (e.repsArray || []).forEach((r, setIndex) => sets.push({ entryIndex, setIndex, reps: r, weight: (e.weightsArray || [])[setIndex] }));
    });
    return sets.length ? { sets } : null;
  }

  /** The last set already logged today for `name`: { weight, reps } or null. */
  function _todaysLastSet(name) {
    const u = _user();
    if (!u || typeof localStorage === 'undefined') return null;
    try {
      const workouts = JSON.parse(localStorage.getItem('workouts_' + u)) || [];
      const block = _todaysBlock(_todaysLifted(workouts), name);
      const last = block && block.sets[block.sets.length - 1];
      return last && last.reps != null ? { weight: last.weight, reps: last.reps } : null;
    } catch { return null; }
  }

  /** "Log set N" for the common single-row case; "Log N sets" once more
   * than one row exists (via "+ Add another set", or a multi-set
   * suggestion applied on exercise blur) — same button, label reflects
   * what it's actually about to submit. Also flips #quickLogPanel into
   * "multi" mode: the weight/reps steppers only ever represent row 0, so
   * once other rows exist they're swapped for row 0 itself (shown like
   * every other row) rather than leaving a stepper on screen that doesn't
   * reflect what row 0 will actually submit. */
  function _updateQuickLogButtonLabel(name) {
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('quickLogPanel');
    const labelEl = document.getElementById('qlLogBtnLabel');
    const container = document.getElementById('setInputsContainer');
    const rowCount = container ? container.querySelectorAll('.set-input-row').length : 1;
    if (panel) panel.classList.toggle('ql-multi-mode', rowCount > 1);
    if (!labelEl) return;
    if (rowCount > 1) {
      labelEl.textContent = 'Log ' + rowCount + ' sets';
      return;
    }
    const exerciseName = name != null ? name : (document.getElementById('exercise')?.value.trim() || '');
    labelEl.textContent = 'Log set ' + (_todaysSetCount(exerciseName) + 1);
  }

  /** "e1RM 122 kg · 78% of 1RM" meta line under the exercise title —
   * real numbers from getExerciseStats() (libraries.js), hidden entirely
   * when there's no logged history for the exercise yet rather than
   * showing a zero/placeholder. */
  function _updateExerciseStatsLine(name) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('exerciseStatsLine');
    if (!el) return;
    const stats = typeof global.getExerciseStats === 'function' ? global.getExerciseStats(name) : null;
    if (!stats || !stats.bestE1rm) { el.hidden = true; return; }
    const parts = [`e1RM ${stats.bestE1rm} kg`];
    if (stats.pctOf1rm != null) parts.push(`${stats.pctOf1rm}% of 1RM`);
    el.hidden = false;
    el.textContent = parts.join(' · ');
  }

  function syncQuickLogUnit(unit) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('qlUnitLabel');
    if (el) el.textContent = unit || 'kg';
    const sheetLabel = document.getElementById('qlSheetUnitLabel');
    if (sheetLabel) sheetLabel.textContent = unit || 'kg';
  }

  function _currentQuickLogUnit() {
    if (typeof document === 'undefined') return 'kg';
    const sel = document.getElementById('weightUnit');
    return sel && sel.value === 'lbs' ? 'lbs' : 'kg';
  }

  /** Flips the shared #weightUnit select (same field the manual-entry form
   * and addLogEntry() already read) between kg/lbs, converts the sticky
   * quick-log weight to match, and re-renders — the unit toggle used to
   * only be reachable by expanding manual entry. */
  function toggleQuickLogUnit() {
    if (typeof document === 'undefined') return;
    const unitSel = document.getElementById('weightUnit');
    const currentUnit = _currentQuickLogUnit();
    const currentNorm = currentUnit === 'lbs' ? 'lb' : 'kg';
    const nextNorm = currentNorm === 'kg' ? 'lb' : 'kg';
    const nextUnit = nextNorm === 'lb' ? 'lbs' : 'kg';

    if (_qlWeight != null && typeof global.convertWeightValue === 'function') {
      _qlWeight = global.convertWeightValue(_qlWeight, currentNorm, nextNorm, 2);
    }

    if (unitSel) {
      unitSel.value = nextUnit;
      unitSel.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      syncQuickLogUnit(nextUnit);
    }
    _syncQuickLogDisplay();
    _writeQuickLogToForm();
  }

  // ── Quick-log weight sheet — plate quick-add chips + direct numeric
  // entry, opened by tapping the weight value. Standard plate sets per
  // unit (kg set matches plateCalculator.js's defaults). ─────────────
  const QL_PLATES_LB = [45, 35, 25, 10, 5, 2.5, 1.25];
  const QL_PLATES_KG = [25, 20, 15, 10, 5, 2.5, 1.25];

  function _renderQuickLogPlateGrid() {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('qlPlateGrid');
    if (!grid) return;
    const unit = _currentQuickLogUnit();
    const plates = unit === 'lbs' ? QL_PLATES_LB : QL_PLATES_KG;
    grid.innerHTML = plates
      .map((p) => `<button type="button" class="ql-plate-chip" onclick="if(typeof qlPlateAdd==='function') qlPlateAdd(${p});">+${p}</button>`)
      .join('');
  }

  function openQuickLogWeightSheet() {
    if (typeof document === 'undefined') return;
    const sheet = document.getElementById('qlWeightSheet');
    const input = document.getElementById('qlWeightSheetInput');
    if (!sheet) return;
    syncQuickLogUnit(_currentQuickLogUnit());
    if (input) input.value = _qlWeight != null ? _qlWeight : '';
    _renderQuickLogPlateGrid();
    sheet.hidden = false;
    if (input) {
      input.focus();
      input.select();
    }
  }

  function closeQuickLogWeightSheet() {
    if (typeof document === 'undefined') return;
    const sheet = document.getElementById('qlWeightSheet');
    if (sheet) sheet.hidden = true;
  }

  /** Tapping a plate chip adds its face value to whatever is currently in
   * the sheet's number field, so a heavy weight can be built up in a few
   * taps (e.g. +45, +45, +10) instead of dozens of +2.5 steps. */
  function qlPlateAdd(amount) {
    if (typeof document === 'undefined') return;
    const input = document.getElementById('qlWeightSheetInput');
    if (!input) return;
    const current = parseFloat(input.value) || 0;
    input.value = _round1(current + amount);
  }

  function qlWeightSheetClear() {
    if (typeof document === 'undefined') return;
    const input = document.getElementById('qlWeightSheetInput');
    if (input) input.value = '0';
  }

  function confirmQuickLogWeightSheet() {
    if (typeof document === 'undefined') return;
    const input = document.getElementById('qlWeightSheetInput');
    const value = input ? parseFloat(input.value) : NaN;
    if (Number.isFinite(value) && value >= 0) {
      _qlWeight = _round1(value);
      _syncQuickLogDisplay();
      _writeQuickLogToForm();
    }
    closeQuickLogWeightSheet();
  }

  /** Called on every #exercise input. Shows the quick-log panel, ensures
   * #reps_0/#weight_0 exist (via the app's own generateSetInputs(1), so
   * its suggestion engine seeds sensible defaults), and keeps the last
   * tapped weight/reps sticky across sets of the SAME exercise. */
  function initQuickLog(exerciseName) {
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('quickLogPanel');
    if (!panel) return;
    const name = (exerciseName || '').trim();
    if (!name) { panel.hidden = true; return; }
    panel.hidden = false;

    // Only (re)seed a single fresh row here while no extra rows exist yet.
    // Once "+ Add another set" has added rows beyond the first, further
    // #exercise edits (e.g. fixing a typo) must not silently wipe them —
    // generateSetInputs(1) tears the whole container down.
    const container = document.getElementById('setInputsContainer');
    const existingRows = container ? container.querySelectorAll('.set-input-row').length : 0;
    if (existingRows <= 1) {
      const setsInput = document.getElementById('sets');
      if (setsInput && setsInput.value !== '1') setsInput.value = '1';
      if (typeof global.generateSetInputs === 'function') global.generateSetInputs(1);
    }

    const isNewExercise = name !== _qlExerciseName;
    if (isNewExercise) _qlExerciseName = name;

    // The steppers/pills above only ever represent row 0 — while more than
    // one row exists (multi mode, CSS-driven off the row count same as
    // _updateQuickLogButtonLabel below), row 0 shows its own real fields
    // instead, so writing the sticky stepper state back over them here
    // would clobber a suggested/typed value with a stale default.
    if (existingRows <= 1) {
      if (isNewExercise || _qlWeight == null || _qlReps == null) {
        const weightEl = document.getElementById('weight_0');
        const repsEl = document.getElementById('reps_0');

        // Default to this exercise's own last logged top set, not a
        // hardcoded 20kg/8reps guess — getExerciseStats() already computes
        // lastTopSet for the stats line below, it just wasn't being used
        // to seed the stepper too.
        // Sticky values belong to the exercise they were set for: starting
        // a different one after logging used to carry e.g. Bench's reps
        // over to Squat when Squat had no history of its own.
        const movedOn = isNewExercise && _qlLoggedName && !_sameName(name, _qlLoggedName);
        let fallbackWeight = movedOn ? 20 : (_qlWeight ?? 20);
        let fallbackReps = movedOn ? 8 : (_qlReps ?? 8);
        if (isNewExercise && typeof global.getExerciseStats === 'function') {
          const stats = global.getExerciseStats(name);
          if (stats && stats.lastTopSet) {
            if (stats.lastTopSet.weight != null) fallbackWeight = stats.lastTopSet.weight;
            if (stats.lastTopSet.reps != null) fallbackReps = stats.lastTopSet.reps;
          }
        }

        _qlWeight = weightEl && weightEl.value !== '' ? Number(weightEl.value) : fallbackWeight;
        _qlReps = repsEl && repsEl.value !== '' ? Number(repsEl.value) : fallbackReps;

        // Picked an exercise already in today's session (e.g. back to it
        // after another lift): the next set continues that block, so start
        // from its previous set rather than last session's suggestion.
        const todaysLast = isNewExercise ? _todaysLastSet(name) : null;
        if (todaysLast) {
          if (todaysLast.weight != null) _qlWeight = Number(todaysLast.weight);
          _qlReps = Number(todaysLast.reps);
        }
      }
      if (isNewExercise) { _resetQuickLogSetOpts(); _presetFromLastTime(name); }
      _syncQuickLogDisplay();
      _writeQuickLogToForm();
    }

    const unitSel = document.getElementById('weightUnit');
    if (unitSel) syncQuickLogUnit(unitSel.value);
    _updateQuickLogButtonLabel(name);
    _updateExerciseStatsLine(name);
  }

  /** Tapped a session-queue row: jump straight into quick-log for that
   * exercise, pre-filled from the plan's first set (real planned values,
   * falling back to the sticky-default logic above when absent). */
  function startQuickLogFor(name, plannedFirstSet, opts) {
    if (typeof document === 'undefined' || !name) return;
    const exerciseEl = document.getElementById('exercise');
    if (!exerciseEl) return;
    exerciseEl.value = name;
    initQuickLog(name);
    if (typeof global.renderOverloadHint === 'function') global.renderOverloadHint();
    if (typeof global.renderWarmupHint === 'function') global.renderWarmupHint();
    // Setting .value doesn't fire the input's oninput, which is what used to show this.
    if (typeof global.renderExerciseVideoHint === 'function') global.renderExerciseVideoHint(name);
    if (typeof global.renderExerciseCues === 'function') global.renderExerciseCues(name);
    if (plannedFirstSet) {
      if (plannedFirstSet.weight != null) _qlWeight = plannedFirstSet.weight;
      if (plannedFirstSet.reps != null) _qlReps = plannedFirstSet.reps;
      _syncQuickLogDisplay();
      _writeQuickLogToForm();
    }
    if (!(opts && opts.scroll === false)) document.getElementById('quickLogPanel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /**
   * Quick log just finished the planned sets of `name` in today's session
   * (program day, template, or the usual session matched from last time):
   * move the card on to the lift to do next, so quick log and the rest
   * timer's "Next" follow the plan instead of staying on the lift just
   * finished. Tapping a row in the plan still goes back for an extra set.
   * Returns the next lift's name, or null when nothing moved.
   */
  function advanceQuickLogIfLiftDone(name) {
    const ps = _schedule();
    const day = getTodaysPlannedDay();
    const exercises = day && Array.isArray(day.exercises) ? day.exercises : [];
    if (!ps || !exercises.length || !name) return null;
    const progress = ps.dayProgress(day, ps.workoutsOn(_localDateKey(), _user()));
    const at = progress.lifts.findIndex(l => _sameName(l.name, name));
    if (at === -1 || !progress.lifts[at].complete) return null;
    const nextIdx = typeof ps.currentLiftIndex === 'function'
      ? ps.currentLiftIndex(progress.lifts, at)
      : progress.lifts.findIndex(l => !l.complete);
    if (nextIdx === -1 || nextIdx === at) return null;
    const ex = exercises[nextIdx];
    const lift = progress.lifts[nextIdx];
    const sets = Array.isArray(ex.sets) ? ex.sets : [];
    const planned = sets[Math.min(lift.done || 0, Math.max(0, sets.length - 1))] || {};
    startQuickLogFor(ex.name, {
      weight: planned.weight != null && Number(planned.weight) > 0 ? Number(planned.weight) : null,
      reps: planned.reps != null && Number(planned.reps) > 0 ? Number(planned.reps) : null,
    }, { scroll: false });
    const liveTitle = document.getElementById('exerciseLiveTitle');
    if (liveTitle) { liveTitle.hidden = false; liveTitle.textContent = ex.name; }
    if (global.showToast) global.showToast(`${name} done — next: ${ex.name}`, 'success');
    return ex.name;
  }

  /** Removing rows back down to one hands row 0 back to the steppers; adopt
   * what was typed there, or the next tap on Log would overwrite it with
   * the steppers' older values (quickLogSet() rewrites row 0 from them). */
  function syncQuickLogFromRow0() {
    if (typeof document === 'undefined') return;
    const weightEl = document.getElementById('weight_0');
    const repsEl = document.getElementById('reps_0');
    if (weightEl && weightEl.value !== '' && Number.isFinite(Number(weightEl.value))) _qlWeight = Number(weightEl.value);
    if (repsEl && repsEl.value !== '' && Number.isFinite(Number(repsEl.value))) _qlReps = Number(repsEl.value);
    _syncQuickLogDisplay();
  }

  function quickLogStep(field, delta) {
    if (field === 'weight') {
      const step = (_qlWeight || 0) >= 100 ? 5 : 2.5;
      _qlWeight = Math.max(0, _round1((_qlWeight ?? 20) + delta * step));
    } else if (field === 'repsLeft') {
      _qlRepsLeft = Math.max(0, (_qlRepsLeft ?? _qlReps ?? 8) + delta);
    } else if (field === 'repsRight') {
      _qlRepsRight = Math.max(0, (_qlRepsRight ?? _qlReps ?? 8) + delta);
    } else {
      _qlReps = Math.max(0, (_qlReps ?? 8) + delta);
    }
    _syncQuickLogDisplay();
    _writeQuickLogToForm();
  }

  /** The one-tap action: log exactly one set for the current exercise/
   * weight/reps via the existing addLogEntry() (same validation, same
   * PR/streak/milestone side effects, same storage shape), then re-arms
   * for the next set of the same exercise. */
  function quickLogSet() {
    if (typeof document === 'undefined') return;
    const exerciseEl = document.getElementById('exercise');
    const name = exerciseEl ? exerciseEl.value.trim() : '';
    if (!name) return;
    if (_qlSidesUneven()) {
      // Each side needs a count, and at least one side some reps.
      if (_qlRepsLeft == null || _qlRepsRight == null || (_qlRepsLeft <= 0 && _qlRepsRight <= 0)) return;
    } else if (_qlReps == null || _qlReps <= 0) return;

    const setsInput = document.getElementById('sets');
    if (setsInput) setsInput.value = '1';
    if (typeof global.generateSetInputs === 'function') global.generateSetInputs(1);
    _writeQuickLogToForm();

    if (typeof global.addLogEntry !== 'function') return;
    global.addLogEntry();

    // addLogEntry() clears #exercise on success and leaves it untouched
    // on a validation failure — used here as a success signal rather
    // than duplicating its validation logic.
    const succeeded = exerciseEl && exerciseEl.value === '';
    if (succeeded) {
      _qlLoggedName = name;
      exerciseEl.value = name;
      const liveTitle = document.getElementById('exerciseLiveTitle');
      if (liveTitle) { liveTitle.hidden = false; liveTitle.textContent = name; }
      const setsInput2 = document.getElementById('sets');
      if (setsInput2) setsInput2.value = '1';
      if (typeof global.generateSetInputs === 'function') global.generateSetInputs(1);
      _resetQuickLogSetOpts(); // Drop/RP/L-R applied to the set just logged, not the next one
      // Planned sets of this lift all done: move on to the next lift.
      let movedTo = null;
      try { movedTo = advanceQuickLogIfLiftDone(name); } catch { movedTo = null; }
      if (movedTo) {
        if (typeof global.renderSessionQueue === 'function') global.renderSessionQueue();
        return;
      }
      _presetFromLastTime(name); // Top/BO like last time; back-off weight follows today's top set
      _writeQuickLogToForm(); // keep the same weight/reps for the next set
      _updateQuickLogButtonLabel(name);
      _updateExerciseStatsLine(name);
      if (typeof global.renderSessionQueue === 'function') global.renderSessionQueue(); // refresh %1RM/Δ vs the set just logged
      if (typeof global.renderWarmupHint === 'function') global.renderWarmupHint(); // work sets started: warm-up card goes
      if (typeof global.renderOverloadHint === 'function') global.renderOverloadHint(); // tip switches to next-set advice
    }
  }

  /** "New exercise" button: done with this exercise, clear the form so
   * the next one can be typed straight in. Nothing is logged or lost —
   * sets already logged stay in today's session. */
  function startNewExercise() {
    if (typeof document === 'undefined') return;
    const exerciseEl = document.getElementById('exercise');
    if (exerciseEl) exerciseEl.value = '';
    ['exerciseLiveTitle', 'exerciseStatsLine'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) { el.hidden = true; el.textContent = ''; }
    });
    const hint = document.getElementById('exerciseNameHint');
    if (hint) hint.style.display = 'none';
    // Empty name clears the progression tip and its silver bubble.
    if (typeof global.renderOverloadHint === 'function') global.renderOverloadHint();
    if (typeof global.renderWarmupHint === 'function') global.renderWarmupHint();
    // Drop any extra set rows so the next exercise starts from one set.
    const setsInput = document.getElementById('sets');
    if (setsInput) setsInput.value = '1';
    if (typeof global.generateSetInputs === 'function') global.generateSetInputs(1);
    ['maxedOutToggle', 'altMachineToggle'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    _resetQuickLogSetOpts();
    _qlExerciseName = '';
    if (typeof global.renderInjuryWarning === 'function') global.renderInjuryWarning('');
    if (typeof global.renderExerciseVideoHint === 'function') global.renderExerciseVideoHint('');
    if (typeof global.renderExerciseCues === 'function') global.renderExerciseCues('');
    initQuickLog(''); // hides the stepper panel until a name is typed
    if (typeof global.updateAddButtonState === 'function') global.updateAddButtonState();
    if (exerciseEl) {
      exerciseEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      exerciseEl.focus?.();
    }
  }

  const api = { unloadUntouchedSession, declineTodayFromLog, undoDeclineFromLog, getTodaysPlannedDay, sessionMetadata, sessionSourceLabel, todaysLiftedSession, canSaveTodayAsRoutine, saveTodayAsRoutine, buildProgramDayLog, loadTodayProgramIntoLog, renderProgramTemplateRow, renderSessionQueue, renderTrainHero, renderTrainReadinessStrip, renderSessionSoFar,
    advanceQuickLogIfLiftDone, initQuickLog, quickLogStep, quickLogTyped, quickLogTypedDone, quickLogSet, startNewExercise, syncQuickLogFromRow0, startQuickLogFor, syncQuickLogUnit, renderVolumeLandmarks, weeklyMuscleVolume, weeklyVolumeWindowLabel, mergePlannedIntoWorkout,
    toggleQuickLogUnit, openQuickLogWeightSheet, closeQuickLogWeightSheet, qlPlateAdd, qlWeightSheetClear,
    confirmQuickLogWeightSheet, toggleQuickLogSetRole, toggleQuickLogUnilateral, toggleQuickLogSameSides,
    refreshLogButtonLabel: _updateQuickLogButtonLabel };
  global.renderVolumeLandmarks = renderVolumeLandmarks;
  global.initQuickLog = initQuickLog;
  global.quickLogStep = quickLogStep;
  global.quickLogTyped = quickLogTyped;
  global.quickLogTypedDone = quickLogTypedDone;
  global.toggleQuickLogUnilateral = toggleQuickLogUnilateral;
  global.toggleQuickLogSameSides = toggleQuickLogSameSides;
  global.quickLogSet = quickLogSet;
  // Start buttons ask "Where are you training?" first (session-context.js).
  global._askGymThen = fn => (typeof global.askGymThen === 'function' ? global.askGymThen(fn) : fn());
  global.startNewExercise = startNewExercise;
  global.syncQuickLogFromRow0 = syncQuickLogFromRow0;
  global.startQuickLogFor = startQuickLogFor;
  global.syncQuickLogUnit = syncQuickLogUnit;
  global.toggleQuickLogUnit = toggleQuickLogUnit;
  global.openQuickLogWeightSheet = openQuickLogWeightSheet;
  global.closeQuickLogWeightSheet = closeQuickLogWeightSheet;
  global.qlPlateAdd = qlPlateAdd;
  global.qlWeightSheetClear = qlWeightSheetClear;
  global.confirmQuickLogWeightSheet = confirmQuickLogWeightSheet;
  global.toggleQuickLogSetRole = toggleQuickLogSetRole;
  global.setQuickLogRIR = setQuickLogRIR;
  // addNewSet()/removeSet() (index.html) call this after changing row
  // count so the button label ("Log set N" vs "Log N sets") stays current.
  global.refreshLogButtonLabel = _updateQuickLogButtonLabel;
  global.getTodaysPlannedDay = getTodaysPlannedDay;
  global.renderSessionQueue = renderSessionQueue;
  global.loadTodayProgramIntoLog = loadTodayProgramIntoLog;
  global.unloadUntouchedSession = unloadUntouchedSession;
  global.declineTodayFromLog = declineTodayFromLog;
  global.undoDeclineFromLog = undoDeclineFromLog;
  global.saveTodayAsRoutine = saveTodayAsRoutine;
  global.renderProgramTemplateRow = renderProgramTemplateRow;
  global.renderTrainHero = renderTrainHero;
  global.renderTrainReadinessStrip = renderTrainReadinessStrip;
  global.renderSessionSoFar = renderSessionSoFar;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
