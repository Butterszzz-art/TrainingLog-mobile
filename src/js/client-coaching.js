/* =============================================================
   CLIENT SIDE OF COACHING
   - Your Coach (Settings): pending invites (accept / decline), the
     linked coach, their assigned program (import), macro targets
     (apply), training focus and published plan (Program › My Plan),
     their messages, their videos (played by src/js/coach-videos.js)
     and what you share with them.
   - Home card (#yourCoachHomeCard): the same, condensed — a pending
     invite with Accept, or the coach, their newest message and what's
     new since you last looked. Hidden when there's no coach at all.
   - Share: pushes a small snapshot (recent check-ins, bodyweight,
     weekly workout counts, compliance) to POST /api/client/coach-share
     when you have a coach. The server filters it by your sharing
     switches, so switching something off here stops it reaching them.
   - Check-in photos: the front/side/back progress photos on a check-in
     and the posing photo sets ticked on it (or picked with "Send to
     coach" in the Posing tab) are shrunk and sent with
     PUT /api/client/checkin-photos/:date after a share
     (pushCheckInPhotos), only once the client said yes to photo sharing
     (asked once, src/js/coach-photos.js). Each device remembers what it
     sent, so anything that failed offline is retried on the next share.
   Pure helpers are exported for tests (tests/clientCoaching.test.js).
   ============================================================= */

(function (root) {
  'use strict';

  const SHARE_THROTTLE_MS = 15 * 60 * 1000;
  const SHARE_DAYS_BODYWEIGHT = 120;
  const SHARE_DAYS_STEPS = 112;
  const SHARE_WEEKS = 8;
  const CHECKIN_PREFIX = 'tl_checkins_v1_';

  // ── pure helpers ─────────────────────────────────────────────────

  function readJSON(store, key, fallback) {
    try {
      const raw = store.getItem(key);
      if (raw == null) return fallback;
      const v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch { return fallback; }
  }

  const arr = v => (Array.isArray(v) ? v : []);
  const numOrNull = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

  function isoDay(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  // Monday of the (local) week containing `date`.
  function weekStart(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  function allWorkouts(store, username) {
    const seen = new Set();
    const out = [];
    [readJSON(store, `workoutHistory_${username}`, []), readJSON(store, `workouts_${username}`, [])].forEach(list => {
      arr(list).forEach(w => {
        if (!w || !w.date) return;
        const key = w.id || `${String(w.date).slice(0, 10)}|${w.title || w.name || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(w);
      });
    });
    return out;
  }

  // Sessions = distinct training days, so one workout split into several
  // entries on the same day still counts once.
  function weeklySessionCounts(store, username, now, weeks) {
    const start = weekStart(now);
    const buckets = [];
    for (let i = weeks - 1; i >= 0; i--) {
      const ws = new Date(start);
      ws.setDate(ws.getDate() - i * 7);
      buckets.push({ weekStart: isoDay(ws), days: new Set() });
    }
    const first = buckets[0].weekStart;
    allWorkouts(store, username).forEach(w => {
      const day = String(w.date).slice(0, 10);
      if (day < first) return;
      for (let i = buckets.length - 1; i >= 0; i--) {
        if (day >= buckets[i].weekStart) { buckets[i].days.add(day); break; }
      }
    });
    return buckets.map(b => ({ weekStart: b.weekStart, count: b.days.size }));
  }

  function activeProgram(store, username) {
    const active = readJSON(store, `activeProgram_${username}`, null) || readJSON(store, 'activeProgram', null);
    if (!active) return null;
    const id = active.programId || active.id;
    const programs = arr(readJSON(store, `programs_${username}`, null) || readJSON(store, 'programs', []));
    const program = programs.find(p => p && (p.id === id || p.programId === id)) || null;
    const perWeek = program
      ? (arr(program.frequency).length || arr(program.days).length || null)
      : null;
    const startDate = String(active.startDate || (program && program.startDate) || '').slice(0, 10);
    // A coach's program is shared as the coach's own program id, so the
    // dashboard can match it to what it assigned.
    const src = program && program.source;
    const shareId = src && src.type === 'coach-program' && src.programId ? src.programId : (src && src.id) || id || '';
    return { name: active.programName || (program && (program.name || program.title)) || '', perWeek, startDate, id: String(shareId) };
  }

  // Average of sessions / planned over the last completed weeks (up to 4)
  // since the program started. Null without an active program, or before a
  // full week on it: nothing to measure against, and a coach must never see
  // a made-up 0%.
  function compliancePercent(weekly, perWeek, startDate) {
    if (!perWeek) return null;
    const start = startDate ? isoDay(weekStart(new Date(startDate + 'T12:00:00'))) : '';
    const done = weekly.slice(0, -1).filter(w => !start || w.weekStart >= start).slice(-4);
    if (!done.length) return null;
    const pct = done.reduce((s, w) => s + Math.min(1, w.count / perWeek), 0) / done.length;
    return Math.round(pct * 100);
  }

  const SESSION_TIME_DAYS = 28;
  const MAX_SESSION_TIMES = 12;
  const MUSCLE_SET_DAYS = 14;

  /** Recent sessions' timing (src/js/session-efficiency.js), newest first:
   * [{ date, durationMin, sets, minPerSet, otherMin, targetMin? }]. */
  function sessionTimes(store, username, now) {
    const from = new Date(now);
    from.setDate(from.getDate() - SESSION_TIME_DAYS);
    const fromIso = isoDay(from);
    return allWorkouts(store, username)
      .filter(w => w.efficiency && String(w.date).slice(0, 10) >= fromIso)
      .map((w) => {
        const e = w.efficiency;
        const out = {
          date: String(w.date).slice(0, 10),
          durationMin: numOrNull(e.durationMin),
          sets: numOrNull(e.workingSets),
          minPerSet: numOrNull(e.minPerSet),
          otherMin: numOrNull(e.otherMin),
        };
        const target = numOrNull(e.budgetMin) || numOrNull(e.plannedMin);
        if (target) out.targetMin = target;
        return out;
      })
      .filter(x => x.durationMin && x.sets)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, MAX_SESSION_TIMES);
  }

  function muscleLookup() {
    if (root && typeof root.getMuscleGroup === 'function') return root.getMuscleGroup;
    try { return typeof require === 'function' ? require('../../exerciseMuscleMap.js').getMuscleGroup : null; } catch (_e) { return null; }
  }

  /** Working sets per muscle per week, averaged over the last two weeks
   * ({ chest: 9, quads: 12, … }). Warm-ups don't count. */
  function weeklyMuscleSets(store, username, now) {
    const muscleOf = muscleLookup();
    if (!muscleOf) return {};
    const from = new Date(now);
    from.setDate(from.getDate() - MUSCLE_SET_DAYS);
    const fromIso = isoDay(from);
    const totals = {};
    allWorkouts(store, username).forEach((w) => {
      if (String(w.date).slice(0, 10) < fromIso) return;
      arr(w.log).forEach((e) => {
        if (!e || !e.exercise) return;
        const muscle = muscleOf(e.exercise);
        if (!muscle || muscle === 'other') return;
        const reps = Array.isArray(e.repsArray) ? e.repsArray : null;
        const types = arr(e.setTypeArray);
        const n = reps ? reps.length : (Number(e.sets) || 0);
        let sets = 0;
        for (let i = 0; i < n; i++) if (types[i] !== 'warmup') sets++;
        totals[muscle] = (totals[muscle] || 0) + sets;
      });
    });
    const out = {};
    Object.keys(totals).forEach((m) => { if (totals[m] > 0) out[m] = Math.round((totals[m] / (MUSCLE_SET_DAYS / 7)) * 10) / 10; });
    return out;
  }

  function checkInDetailApi() {
    if (root && root.checkInDetail) return root.checkInDetail;
    try { return typeof require === 'function' ? require('./checkin-detail.js') : null; } catch (_e) { return null; }
  }

  /** { 'YYYY-MM-DD': steps }. The step ring's own count (dailySteps), or the
   * tracker's history (activitySync_<user>) where that is higher: the ring
   * keeps whatever it showed when the app was last open that day. */
  function dailySteps(store, username, now) {
    const from = new Date(now);
    from.setDate(from.getDate() - SHARE_DAYS_STEPS);
    const fromIso = isoDay(from);
    const out = {};
    const add = (day, value) => {
      const n = Math.round(Number(value));
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= fromIso && day <= isoDay(now) && n > 0) out[day] = Math.max(out[day] || 0, n);
    };
    Object.entries(readJSON(store, 'dailySteps', {}) || {}).forEach(([day, n]) => add(day, n));
    Object.entries(readJSON(store, `activitySync_${username}`, {}) || {}).forEach(([day, a]) => add(day, a && a.steps));
    return out;
  }

  // Only a goal the client set; the app's 10,000 default isn't one.
  function stepsGoal(store, username) {
    const s = readJSON(store, `settings_${username}`, {});
    return numOrNull(s && s.profile && s.profile.goals && s.profile.goals.stepsTarget);
  }

  function buildShareSnapshot(store, username, nowInput) {
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const checkIns = arr(readJSON(store, CHECKIN_PREFIX + username, []))
      .filter(c => c && c.date)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, 12)
      .map(c => {
        const out = { date: String(c.date).slice(0, 10) };
        ['sleep', 'energy', 'stress', 'hunger', 'digestion', 'trainingPerformance', 'cardioAdherence', 'mood', 'motivation', 'soreness']
          .forEach(k => { const v = numOrNull(c[k]); if (v !== null) out[k] = v; });
        const bw = numOrNull(c.bodyweight);
        if (bw !== null) out.bodyweight = bw;
        if (typeof c.notes === 'string' && c.notes.trim()) out.notes = c.notes.trim().slice(0, 1000);
        const summary = c.insights && c.insights.summaryShort;
        if (typeof summary === 'string' && summary) out.summary = summary.slice(0, 400);
        const answers = arr(c.coachAnswers).filter(x => x && x.q && x.a).slice(0, 8);
        if (answers.length) out.answers = answers.map(x => ({ q: String(x.q).slice(0, 140), a: String(x.a).slice(0, 500) }));
        // Recovery per muscle, workload per session, nutrition and
        // lifestyle answers (src/js/checkin-detail.js).
        const detailApi = checkInDetailApi();
        const detail = detailApi ? detailApi.cleanDetail(c.detail) : null;
        if (detail) out.detail = detail;
        return out;
      });

    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - SHARE_DAYS_BODYWEIGHT);
    const cutoffIso = isoDay(cutoff);
    const bodyweight = arr(readJSON(store, `bodyweightLog_${username}`, []))
      .map(e => ({ date: String((e && e.date) || '').slice(0, 10), weight: numOrNull(e && (e.weightKg != null ? e.weightKg : e.weight)) }))
      .filter(e => e.date && e.date >= cutoffIso && e.weight !== null);

    const weekly = weeklySessionCounts(store, username, now, SHARE_WEEKS);
    const program = activeProgram(store, username);
    return {
      checkIns,
      bodyweight,
      workouts: {
        thisWeek: weekly[weekly.length - 1].count,
        weekStart: weekly[weekly.length - 1].weekStart,
        weekly,
        // Time-efficient training (BU): how long sessions take vs. their
        // target, and weekly sets per muscle, for the coach's Session time card.
        sessions: sessionTimes(store, username, now),
        muscleSets: weeklyMuscleSets(store, username, now),
      },
      compliancePercent: compliancePercent(weekly, program && program.perWeek, program && program.startDate),
      activeProgramName: (program && program.name) || '',
      activeProgramId: (program && program.id) || '',
      activeProgramStartDate: (program && program.startDate) || '',
      activity: { steps: dailySteps(store, username, now), stepsGoal: stepsGoal(store, username) }
    };
  }

  // Coaches tag a message as a heads-up or praise; the coach app sends that
  // as a text prefix (coaching-enhanced.js sendCoachMessage).
  function parseNote(text) {
    const raw = String(text == null ? '' : text);
    const m = raw.match(/^\[(HEADS-UP|PRAISE)\]\s*/);
    if (!m) return { kind: 'note', text: raw };
    return { kind: m[1] === 'PRAISE' ? 'praise' : 'alert', text: raw.slice(m[0].length) };
  }

  function tsMs(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number') return ts;
    if (ts._seconds) return ts._seconds * 1000;
    if (ts.seconds) return ts.seconds * 1000;
    const n = Date.parse(ts);
    return Number.isNaN(n) ? 0 : n;
  }

  // Messages, videos and plan changes newer than the last time the athlete
  // opened Your Coach.
  function unseenCounts(st, seenAt) {
    const since = Number(seenAt) || 0;
    const newer = list => arr(list).filter(x => tsMs(x && x.createdAt) > since).length;
    return {
      notes: newer(st.notes),
      videos: newer(st.videos),
      plans: arr(st.assignments).filter(a => a && tsMs(a.updatedAt) > since && (a.currentProgram || a.macroTargets || a.nutritionSummary)).length
    };
  }

  // Numbers for the coach overview (Home card + Settings): how the athlete
  // is tracking against what the coach set. All from data on the device.
  function buildCoachOverview(store, username, nowInput, opts) {
    const o = opts || {};
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const weekly = weeklySessionCounts(store, username, now, SHARE_WEEKS);
    const program = activeProgram(store, username);
    const perWeek = (program && program.perWeek) || null;
    const thisWeek = weekly[weekly.length - 1].count;

    let programWeek = null;
    if (program && program.startDate) {
      const start = weekStart(new Date(program.startDate + 'T12:00:00'));
      const diff = Math.floor((weekStart(now) - start) / (7 * 864e5));
      if (diff >= 0) programWeek = diff + 1;
    }

    // Bodyweight: last 8 weeks, in the athlete's unit.
    const unit = o.unit === 'lb' ? 'lb' : 'kg';
    const cutoff = new Date(now); cutoff.setDate(cutoff.getDate() - 56);
    const cutIso = isoDay(cutoff);
    const bw = arr(readJSON(store, `bodyweightLog_${username}`, []))
      .map(e => {
        const day = String((e && e.date) || '').slice(0, 10);
        let w = numOrNull(e && e.weightKg);
        if (w !== null && unit === 'lb') w *= 2.20462;
        if (w === null) w = numOrNull(e && e.weight);
        return { date: day, weight: w };
      })
      .filter(e => e.date && e.date >= cutIso && e.weight !== null)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const bwLatest = bw.length ? bw[bw.length - 1].weight : null;
    const bwChange = bw.length > 1 ? bwLatest - bw[0].weight : null;

    const checkIns = arr(readJSON(store, CHECKIN_PREFIX + username, [])).filter(c => c && c.date)
      .map(c => String(c.date).slice(0, 10)).sort();
    const lastCheckIn = checkIns.length ? checkIns[checkIns.length - 1] : null;
    const daysSinceCheckIn = lastCheckIn
      ? Math.max(0, Math.round((new Date(isoDay(now) + 'T12:00:00') - new Date(lastCheckIn + 'T12:00:00')) / 864e5))
      : null;

    const t = o.targets;
    const m = o.macros || {};
    const macros = t ? [
      { key: 'kcal', label: 'Kcal', value: Math.round(Number(m.calories) || 0), target: Number(t.calories) || 0, unit: '' },
      { key: 'protein', label: 'Protein', value: Math.round(Number(m.protein) || 0), target: Number(t.protein) || 0, unit: 'g' },
      { key: 'carbs', label: 'Carbs', value: Math.round(Number(m.carbs) || 0), target: Number(t.carbs) || 0, unit: 'g' },
      { key: 'fat', label: 'Fat', value: Math.round(Number(m.fats != null ? m.fats : m.fat) || 0), target: Number(t.fat) || 0, unit: 'g' }
    ].map(x => ({ ...x, pct: x.target ? Math.round((x.value / x.target) * 100) : 0 })) : null;

    return {
      weekly,
      perWeek,
      thisWeek,
      programWeek,
      compliance: compliancePercent(weekly, perWeek, program && program.startDate),
      bodyweight: { points: bw, latest: bwLatest, change: bwChange, unit },
      lastCheckIn,
      daysSinceCheckIn,
      checkInsLast4Weeks: checkIns.filter(d => d >= isoDay(new Date(now.getTime() - 28 * 864e5))).length,
      macros
    };
  }

  /**
   * The Macros tab's coach entry (coachNutritionAssignments_v1[user]) for this
   * refresh. Returns undefined to leave the stored entry alone, null to clear
   * it, or the entry to store.
   *  - A published master plan from an active coach adds `phases` (date
   *    ranges with their own training/rest days and weekly pattern,
   *    PlanToday.macroPhases); the stand-alone macroPlan stays as `fallback`
   *    for dates outside the plan.
   *  - A plan that didn't load this time (offline) keeps the stored phases.
   *  - A week-by-week nutrition plan (assignment.nutritionPlan, from the coach
   *    dashboard's Nutrition → Plans) comes first: one phase per week with a
   *    kcal target (NutritionPlanModel.toMacroPhases). Log-only weeks have no
   *    phase, so the athlete's own targets (or the macroPlan fallback) apply.
   */
  function coachMacroEntry({ assignments, plan, planLoaded, activeUids, current, PlanToday, NutritionPlan, now = Date.now() }) {
    const withPlan = (assignments || [])
      .filter(a => a && activeUids.has(a.coachUid) && a.macroPlan && a.macroPlan.days && a.macroPlan.days.training)
      .sort((a, b) => tsMs(b.updatedAt) - tsMs(a.updatedAt));
    const withWeeks = NutritionPlan ? (assignments || [])
      .filter(a => a && activeUids.has(a.coachUid) && a.nutritionPlan && Array.isArray(a.nutritionPlan.weeks) && a.nutritionPlan.weeks.length)
      .sort((a, b) => tsMs(b.updatedAt) - tsMs(a.updatedAt)) : [];
    if (withWeeks.length) {
      const a = withWeeks[0];
      const weekly = NutritionPlan.toMacroPhases(a.nutritionPlan);
      const m = withPlan.find(x => x.coachUid === a.coachUid);
      if (weekly.length) {
        return {
          source: 'coach',
          coachUid: a.coachUid,
          coachUsername: a.coachUsername || '',
          nutritionPlanId: a.nutritionPlan.planId || '',
          days: weekly[0].days,
          schedule: {},
          phases: weekly,
          fallback: m ? { days: m.macroPlan.days, schedule: m.macroPlan.schedule || {}, note: m.macroPlan.note || '' } : null,
          note: '',
          assignedAt: tsMs(a.updatedAt) || now,
        };
      }
    }
    const planCoach = plan && plan.client && plan.client.coachUid;
    const phases = plan && activeUids.has(planCoach) && PlanToday ? PlanToday.macroPhases(plan) : [];
    if (phases.length) {
      const a = (assignments || []).find(x => x && x.coachUid === planCoach) || {};
      const m = withPlan.find(x => x.coachUid === planCoach) || withPlan[0];
      return {
        source: 'coach',
        coachUid: planCoach,
        coachUsername: a.coachUsername || '',
        planId: plan.planId,
        days: phases[0].days,
        schedule: phases[0].schedule || {},
        phases,
        fallback: m ? { days: m.macroPlan.days, schedule: m.macroPlan.schedule || {}, note: m.macroPlan.note || '' } : null,
        note: '',
        assignedAt: tsMs(a.updatedAt) || now,
      };
    }
    if (!planLoaded && current && current.source === 'coach' && Array.isArray(current.phases) && activeUids.has(current.coachUid)) return undefined;
    if (withPlan.length) {
      const a = withPlan[0];
      return {
        source: 'coach',
        coachUid: a.coachUid,
        coachUsername: a.coachUsername || '',
        days: a.macroPlan.days,
        schedule: a.macroPlan.schedule || {},
        note: a.macroPlan.note || '',
        assignedAt: tsMs(a.updatedAt) || now,
      };
    }
    return current && current.source === 'coach' ? null : undefined;
  }

  // What to send or remove for check-in photos. checkIns: stored check-ins;
  // sent: { date: signature } of what this device uploaded. Only the newest
  // 12 check-ins (what the coach sees) are considered. A check-in with
  // neither progress photos nor ticked sets has its photos removed, but only
  // when this device sent them: check-ins sync between devices and the
  // photos don't. Steps carry `views` (progress photos on the check-in) and
  // `picks` ({ sessionId: [photoId] }) only when there are any.
  const PHOTO_CHECKINS = 12;
  const PHOTO_VIEWS = ['front', 'side', 'back'];

  // A cheap, stable fingerprint of a (possibly large) data URL, so a changed
  // progress photo is sent again.
  function fingerprint(value) {
    const s = String(value || '');
    const step = Math.max(1, Math.floor(s.length / 512));
    let h = 5381;
    for (let i = 0; i < s.length; i += step) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s.length.toString(36) + '.' + h.toString(36);
  }

  function checkInPhotoPlan(checkIns, sent) {
    const done = sent && typeof sent === 'object' ? sent : {};
    const recent = arr(checkIns).filter(c => c && /^\d{4}-\d{2}-\d{2}$/.test(String(c.date || '').slice(0, 10)))
      .map(c => {
        const ids = arr(c.posingSessionIds).filter(id => typeof id === 'string' && id);
        const views = PHOTO_VIEWS.filter(v => /^data:image\//.test(String(c[v + 'Photo'] || '')));
        const rawPicks = c.posingPhotoPicks && typeof c.posingPhotoPicks === 'object' ? c.posingPhotoPicks : {};
        const picks = {};
        ids.forEach(id => { if (arr(rawPicks[id]).length) picks[id] = arr(rawPicks[id]).filter(x => typeof x === 'string'); });
        let sig = ids.join(',');
        if (views.length) sig += '|' + views.map(v => `${v}:${fingerprint(c[v + 'Photo'])}`).join(',');
        const pickSig = Object.keys(picks).map(id => `${id}=${picks[id].join('+')}`).join(',');
        if (pickSig) sig += '|p:' + pickSig;
        return { date: String(c.date).slice(0, 10), ids, views, picks, sig };
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, PHOTO_CHECKINS);
    const steps = [];
    const seen = new Set();
    recent.forEach(c => {
      if (seen.has(c.date)) return;
      seen.add(c.date);
      const has = c.ids.length || c.views.length;
      if (has && done[c.date] !== c.sig) {
        const step = { action: 'put', date: c.date, ids: c.ids, sig: c.sig };
        if (c.views.length) step.views = c.views;
        if (Object.keys(c.picks).length) step.picks = c.picks;
        steps.push(step);
      } else if (!has && done[c.date]) steps.push({ action: 'delete', date: c.date });
    });
    Object.keys(done).forEach(date => {
      if (!seen.has(date) && !arr(checkIns).some(c => c && String(c.date || '').slice(0, 10) === date)) steps.push({ action: 'delete', date });
    });
    return steps;
  }

  // The revision a coach-assigned program is at: Start remembers it, so a
  // newer version shows as Updated (Your Coach) and comes back to My Programs.
  function programRevOf(program) {
    if (!program) return '';
    return String(program.rev && program.rev._seconds ? program.rev._seconds : (program.rev || program.programId || program.title));
  }

  // Programs active coaches assigned that the client hasn't started (or a
  // newer version of one they started). My Programs shows these as cards.
  //   invites, assignments: from the server; started: { coachUid: rev }.
  //   skipUids: coaches whose published plan supplies the program instead.
  function pendingCoachPrograms({ invites, assignments, started, skipUids }) {
    const out = [];
    const skip = skipUids || new Set();
    (invites || []).filter(i => i && i.status === 'active' && !skip.has(i.coachUid)).forEach(inv => {
      const asn = (assignments || []).find(a => a && (a.coachUid === inv.coachUid || a.coachUsername === inv.coachUsername));
      const program = asn && asn.program;
      if (!program || !Array.isArray(program.days)) return;
      const rev = programRevOf(program);
      const startedRev = (started || {})[inv.coachUid];
      if (startedRev === rev) return;
      out.push({
        kind: 'program',
        coachUid: inv.coachUid,
        coachUsername: inv.coachUsername || asn.coachUsername || '',
        title: program.title || asn.currentProgram || 'Program',
        days: program.days.length,
        frequency: Array.isArray(program.frequency) ? program.frequency : [],
        rev,
        updated: !!startedRev,
      });
    });
    return out;
  }

  // ── Week-by-week nutrition plan (coach dashboard Nutrition → Plans) ──
  // This week's targets, weight goal and note, next week, every week and the
  // coach's rules (when shared). The Macros tab follows it on its own
  // (coachMacroEntry); this is where the athlete reads the plan.
  // Pure (exported for tests); the browser side calls it from renderYourCoach.
  function nutritionWeekLine(w) {
    if (!w) return '';
    if (w.logOnly || w.kcal == null) return `Log your normal intake · ${w.protein} g protein`;
    if (w.rest) return `Training days ${w.kcal} kcal (${w.carbs}C) · rest days ${w.rest.kcal} kcal (${w.rest.carbs}C) · ${w.protein}P / ${w.fat}F`;
    return `${w.kcal} kcal · ${w.protein}P / ${w.carbs}C / ${w.fat}F`;
  }

  const WEEKDAY_SHORT = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
  /** "Training days: Mon, Tue, Thu, Fri" from the plan's pattern, or how to mark them. */
  function nutritionDaysLine(np) {
    if (!arr(np.weeks).some(w => w.rest)) return '';
    const days = np.schedule ? Object.keys(WEEKDAY_SHORT).filter(d => np.schedule[d] === 'training') : [];
    return days.length
      ? `Training days: ${days.map(d => WEEKDAY_SHORT[d]).join(', ')}. Your Macros tab switches on those days.`
      : 'Tick “Training day” in your Macros tab on the days you train.';
  }

  function nutritionPlanHtml(asn, { NP = root && root.NutritionPlanModel, today = isoDay(new Date()) } = {}) {
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const np = asn && asn.nutritionPlan;
    if (!np || !Array.isArray(np.weeks) || !np.weeks.length || !NP) return '';
    const now = NP.weekFor(np, today);
    const first = np.weeks[0];
    const last = np.weeks[np.weeks.length - 1];
    const next = now ? np.weeks[now.week] : today < first.from ? first : null;
    const head = now ? `Week ${now.week} of ${np.weeks.length} · ${esc(now.phase)}`
      : today < first.from ? `Starts ${esc(first.from)}` : 'Finished';
    const weekRows = np.weeks.map(w => `<tr class="${now && w.week === now.week ? 'is-now' : ''}">
        <td><span class="yc-np-dot" style="background:${esc(w.color || '#7c8a99')}"></span>${w.week}</td><td>${esc(w.phase)}</td>
        <td>${w.logOnly || w.kcal == null ? 'Log' : w.rest ? `${w.kcal} / ${w.rest.kcal}` : w.kcal}</td><td>${w.protein}</td><td>${w.carbs == null ? '—' : w.rest ? `${w.carbs} / ${w.rest.carbs}` : w.carbs}</td><td>${w.fat == null ? '—' : w.fat}</td><td>${esc(w.goal || '')}</td></tr>`).join('');
    const daysLine = nutritionDaysLine(np);
    const rules = arr(np.rules).map(r => `<li><b>${esc(r.when)}</b>${r.situation ? ` · ${esc(r.situation)}` : ''}<span>${esc(r.action)}</span></li>`).join('');
    return `
      <div class="mx-row yc-np">
        <div class="mx-row-main"><span class="mx-lbl">Nutrition plan · ${head}</span>
          <span class="mx-row-title">${esc(np.name)}</span>
          ${now ? `<span class="mx-row-sub"><b>${esc(nutritionWeekLine(now))}</b>${now.goal ? ` · Goal: ${esc(now.goal)}` : ''}${now.block ? ` · ${esc(now.block)}` : ''}</span>
          ${now.note ? `<span class="mx-row-sub">“${esc(now.note)}”</span>` : ''}` : ''}
          ${next ? `<span class="mx-row-sub">${now ? 'Next week' : 'Week 1'}: ${esc(next.phase)} · ${esc(nutritionWeekLine(next))}</span>` : ''}
          ${!now && today > last.to ? '<span class="mx-row-sub">Your plan has ended. Your coach will set what comes next.</span>' : ''}
          ${daysLine && !(today > last.to) ? `<span class="mx-row-sub">${esc(daysLine)}</span>` : ''}
        </div>
        <button type="button" class="mx-outline" data-yc-open-macros="1">Macros</button>
      </div>
      <details class="yc-np-all"><summary>All ${np.weeks.length} weeks${rules ? ' and your coach’s rules' : ''}</summary>
        <div class="yc-np-scroll"><table class="yc-np-table"><thead><tr><th>Wk</th><th>Phase</th><th>kcal${arr(np.weeks).some(w => w.rest) ? ' (train / rest)' : ''}</th><th>P</th><th>C</th><th>F</th><th>Goal</th></tr></thead><tbody>${weekRows}</tbody></table></div>
        ${rules ? `<ul class="yc-np-rules">${rules}</ul>` : ''}
      </details>`;
  }

  const api = { programRevOf, pendingCoachPrograms, checkInPhotoPlan, fingerprint, buildShareSnapshot, weeklySessionCounts, sessionTimes, weeklyMuscleSets, compliancePercent, weekStart, isoDay, parseNote, unseenCounts, tsMs, buildCoachOverview, coachMacroEntry, nutritionPlanHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.ClientCoaching = api;

  // ── browser side ─────────────────────────────────────────────────

  const doc = root.document;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // ICONS is a top-level const in index.html, so it isn't a window property.
  // eslint-disable-next-line no-undef
  const icon = name => (typeof ICONS !== 'undefined' && ICONS[name]) || '';
  const toast = (msg, kind) => { if (root.showToast) root.showToast(msg, kind); };
  const user = () => root.currentUser || root.localStorage.getItem('fitnessAppUser') || root.localStorage.getItem('username') || '';
  const base = () => String(root.SERVER_URL || '').replace(/\/$/, '');
  const headers = () => (typeof root.getAuthHeaders === 'function' ? root.getAuthHeaders() : {});
  const linkKey = () => `coachLinked_${user()}`;
  const shareKey = () => `coachSharedAt_${user()}`;
  const seenKey = () => `coachSeenAt_${user()}`;
  const startedKey = () => `coachProgramStarted_${user()}`;
  const seenAt = () => Number(root.localStorage.getItem(seenKey())) || 0;

  async function api$(method, path, body) {
    const res = await fetch(base() + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers() },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.success) {
      const err = new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const state = { invites: [], assignments: [], notes: [], replies: [], formChecks: [], vault: [], videos: [], sharing: null, decided: null, plan: null, loadedAt: 0 };

  // ── sharing push ─────────────────────────────────────────────────

  async function pushShare(options) {
    const opts = options || {};
    if (!root.localStorage.getItem('token') || !user()) return;
    if (root.localStorage.getItem(linkKey()) !== 'true') return;
    const last = Number(root.localStorage.getItem(shareKey())) || 0;
    if (!opts.force && Date.now() - last < SHARE_THROTTLE_MS) return;
    try {
      const snapshot = buildShareSnapshot(root.localStorage, user(), new Date());
      // Steps only leave the phone once the client said yes.
      const sharing = await sharingNow();
      if (!sharing || sharing.activity !== true) delete snapshot.activity;
      const data = await api$('POST', '/api/client/coach-share', snapshot);
      root.localStorage.setItem(shareKey(), String(Date.now()));
      if (data.coaches === 0) root.localStorage.setItem(linkKey(), 'false');
      else await pushCheckInPhotos();
    } catch (err) {
      console.info('[CoachShare] skipped:', err.message);
    }
  }

  const MAX_CHECKIN_PHOTOS = 10;
  let photoPushRunning = false;

  const VIEW_LABEL = { front: 'Front', side: 'Side', back: 'Back' };
  const photoSentKey = () => `coachCheckInPhotosSent_${user()}`;

  // The client's sharing switches, loading them if Your Coach hasn't yet.
  async function sharingNow() {
    if (state.sharing) return state.sharing;
    const data = await api$('GET', '/api/client/coach-sharing').catch(() => null);
    if (data && data.sharing) { state.sharing = data.sharing; state.decided = data.decided || state.decided; }
    return state.sharing;
  }

  async function pushCheckInPhotos() {
    const media = root.posingMediaStore;
    const shrink = root.CoachPhotos && root.CoachPhotos.shrinkDataUrl;
    if (photoPushRunning || !shrink) return;
    const u = user();
    if (!u || root.localStorage.getItem(linkKey()) !== 'true') return;
    // Photos go only after the client said yes (asked once, coach-photos.js).
    const sharing = await sharingNow();
    if (!sharing || sharing.checkIns === false || sharing.photos !== true) return;
    const hasMedia = !!(media && media.isAvailable && media.isAvailable() && media.exportPhotoDataUrl);
    photoPushRunning = true;
    const sentKey = photoSentKey();
    const sent = readJSON(root.localStorage, sentKey, {}) || {};
    const checkIns = readJSON(root.localStorage, CHECKIN_PREFIX + u, []);
    // The Posing tab files photos under the same name the rest of index.html
    // uses; try both spellings of the current user.
    const owners = [...new Set([u, root.localStorage.getItem('currentUser')].filter(Boolean))];
    try {
      for (const step of checkInPhotoPlan(checkIns, sent)) {
        if (step.action === 'delete') {
          await api$('DELETE', `/api/client/checkin-photos/${step.date}`);
          delete sent[step.date];
        } else {
          const photos = [];
          // Front, side and back from the check-in itself come first.
          const record = arr(checkIns).find(c => c && String(c.date || '').slice(0, 10) === step.date) || {};
          for (const view of step.views || []) {
            const image = await shrink(record[view + 'Photo']).catch(() => null);
            if (image) photos.push({ image, pose: VIEW_LABEL[view] });
          }
          for (const id of hasMedia ? step.ids : []) {
            let rows = [];
            for (const owner of owners) {
              rows = await media.listSessionPhotos(owner, id).catch(() => []);
              if (rows.length) break;
            }
            const picked = step.picks && step.picks[id];
            if (picked) rows = rows.filter(r => picked.includes(r.id));
            for (const row of rows) {
              if (photos.length >= MAX_CHECKIN_PHOTOS) break;
              const image = await media.exportPhotoDataUrl(row).catch(() => null);
              if (image) photos.push({ image, pose: row.pose || '' });
            }
          }
          // Sets saved on another device have no photos here: leave them.
          if (!photos.length) continue;
          await api$('PUT', `/api/client/checkin-photos/${step.date}`, { photos });
          sent[step.date] = step.sig;
        }
        root.localStorage.setItem(sentKey, JSON.stringify(sent));
      }
    } catch (err) {
      console.info('[CoachShare] check-in photos skipped:', err.message);
    } finally {
      photoPushRunning = false;
    }
  }

  function hookCheckInSaves() {
    const engine = root.checkinEngine;
    if (!engine || engine.__coachShareHooked || typeof engine.saveCheckIn !== 'function') return;
    const original = engine.saveCheckIn;
    engine.saveCheckIn = function (_userId, checkIn) {
      const out = original.apply(this, arguments);
      const c = checkIn || {};
      const hasPhotos = PHOTO_VIEWS.some(v => /^data:image\//.test(String(c[v + 'Photo'] || ''))) || arr(c.posingSessionIds).length > 0;
      setTimeout(async () => {
        // First photos while undecided: ask once, then send (or don't).
        if (hasPhotos) await askPhotoSharingOnce();
        pushShare({ force: true });
      }, 0);
      return out;
    };
    engine.__coachShareHooked = true;
  }

  // ── Photo sharing: asked once ────────────────────────────────────
  // While a linked client hasn't answered, the first time they save photos
  // they get one yes/no sheet (src/js/coach-photos.js). The answer is stored
  // server-side (coachSharing.photos) and can be changed in Your Coach.
  function photoSharingStatus() {
    const active = state.invites.filter(i => i.status === 'active');
    const linked = active.length > 0 || root.localStorage.getItem(linkKey()) === 'true';
    const decided = !!(state.decided && state.decided.photos);
    return {
      linked,
      decided,
      on: !!(state.sharing && state.sharing.photos === true && state.sharing.checkIns !== false),
      coachName: active.map(i => i.coachUsername).filter(Boolean).join(' & ') || 'your coach',
    };
  }

  let asking = null;
  async function askPhotoSharingOnce() {
    if (!root.localStorage.getItem('token')) return null;
    if (!state.decided || !state.invites.length) await load().catch(() => false);
    const st = photoSharingStatus();
    if (!st.linked || st.decided) return st.on;
    if (!root.CoachPhotos || !root.CoachPhotos.askSharing) return null;
    if (!asking) {
      asking = root.CoachPhotos.askSharing({ coachName: st.coachName })
        .then(answer => (answer === null ? null : answerPhotoSharing(answer)))
        .finally(() => { asking = null; });
    }
    return asking;
  }

  async function answerPhotoSharing(yes) {
    try {
      const data = await api$('PUT', '/api/client/coach-sharing', { photos: !!yes });
      state.sharing = data.sharing;
      state.decided = data.decided || { ...(state.decided || {}), photos: true };
      // Turning photos off deletes them on the server: forget what was sent.
      if (!yes) root.localStorage.removeItem(photoSentKey());
      doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
      if (doc.getElementById('yourCoachSection')) render();
      toast(yes ? 'Your progress photos will go to your coach with your check-ins.' : 'Your photos stay on this phone. You can change this in Your Coach.', yes ? 'success' : undefined);
      if (yes) pushShare({ force: true });
      return !!yes;
    } catch (err) {
      toast(err.message || 'Could not update sharing.', 'error');
      return null;
    }
  }

  // ── Your Coach section ───────────────────────────────────────────

  async function load() {
    const get = path => api$('GET', path).catch(() => null);
    const plan = root.MyPlan && typeof root.MyPlan.fetchPlan === 'function'
      ? root.MyPlan.fetchPlan().catch(() => null) : Promise.resolve(null);
    const [inv, asn, notes, replies, forms, vault, sharing, videos, planRes] = await Promise.all([
      get('/api/client/coach-invites'),
      get('/api/client/coach-assignment'),
      get('/api/client/coach-notes'),
      get('/api/client/messages'),
      get('/api/client/form-checks'),
      get('/api/client/coach-vault'),
      get('/api/client/coach-sharing'),
      get('/api/client/coach-videos'),
      plan
    ]);
    if (!inv) return false;
    state.invites = (inv && inv.invites) || [];
    state.assignments = (asn && asn.assignments) || [];
    state.notes = (notes && notes.notes) || [];
    state.replies = (replies && replies.messages) || [];
    state.formChecks = (forms && forms.formChecks) || [];
    state.vault = (vault && vault.items) || [];
    // The coach's check-in questions, kept for the Check-in tab (also offline).
    const activeNow = new Set(state.invites.filter(i => i.status === 'active').map(i => i.coachUid));
    const questions = [];
    state.assignments.filter(a => activeNow.has(a.coachUid)).forEach(a => {
      arr(a.checkInSettings && a.checkInSettings.questions).forEach(q => { if (typeof q === 'string' && q.trim() && !questions.includes(q.trim())) questions.push(q.trim()); });
    });
    root.localStorage.setItem(questionsKey(), JSON.stringify(questions.slice(0, 8)));
    // How often the active coach expects a check-in (days), for the calendar
    // feed (calendar-sync.js). The most frequent coach wins.
    const everyDays = state.assignments.filter(a => activeNow.has(a.coachUid))
      .map(a => Number(a.checkInSettings && a.checkInSettings.everyDays))
      .filter(n => Number.isInteger(n) && n >= 1 && n <= 28);
    if (everyDays.length) root.localStorage.setItem(checkInEveryKey(), String(Math.min(...everyDays)));
    else if (activeNow.size) root.localStorage.setItem(checkInEveryKey(), '7');
    else root.localStorage.removeItem(checkInEveryKey());
    state.videos = (videos && videos.videos) || [];
    state.sharing = (sharing && sharing.sharing) || state.sharing || { checkIns: true, bodyweight: true, workouts: true, workoutLogs: false, activity: false, nutrition: false };
    state.decided = (sharing && sharing.decided) || state.decided;
    if (planRes && planRes.ok) { state.plan = planRes.plan || null; state.planLoaded = true; }
    state.loadedAt = Date.now();
    doc.dispatchEvent(new CustomEvent('pc:coach-programs-changed'));
    const linked = state.invites.some(i => i.status === 'active');
    root.localStorage.setItem(linkKey(), linked ? 'true' : 'false');
    doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
    // "Log only": a coach can hide calorie/macro numbers from this client.
    const activeUids = new Set(state.invites.filter(i => i.status === 'active').map(i => i.coachUid));
    const logOnly = state.assignments.some(a => a.hideNutritionNumbers === true && activeUids.has(a.coachUid));
    if (typeof root.setNutritionLogOnly === 'function') root.setNutritionLogOnly(logOnly);
    syncCoachMacroPlan(activeUids);
    syncPlanProgram(activeUids);
    syncCoachSchedule(activeUids);
    // The active coach's meal plan fills the food log each day (src/js/coach-meals.js).
    if (root.CoachMeals && root.CoachMeals.sync) {
      const withMeals = state.assignments
        .filter(a => a && activeUids.has(a.coachUid) && a.mealPlan && a.mealPlan.days)
        .sort((a, b) => tsMs(b.updatedAt) - tsMs(a.updatedAt))[0];
      root.CoachMeals.sync(withMeals ? withMeals.mealPlan : null);
    }
    // "New from your coach": opens once per new plan version / program (src/js/coach-announce.js).
    if (root.CoachAnnounce) {
      const planCoach = state.plan && state.plan.client && state.plan.client.coachUid;
      const composed = planCoach ? planProgramFor(planCoach) : null;
      root.CoachAnnounce.sync({ plan: state.plan, assignments: state.assignments, activeUids }, {
        composed,
        following: !!state.plan && (activePlanSource() || {}).planId === state.plan.planId,
        startPlanProgram: () => {
          const ok = startPlanProgram(composed);
          if (ok && doc.getElementById('yourCoachSection')) render();
          return ok;
        },
      });
    }
    return true;
  }

  // ── Coach macro plan by day type → Macros tab ────────────────────
  // The Macros tab reads a per-day plan from coachNutritionAssignments_v1
  // (index.html getAssignedNutritionPlan). Keep it in step with the active
  // coach's macroPlan: store it when there is one, drop it when the coach
  // cleared it or the athlete left. Plans that didn't come from a coach
  // (source !== 'coach') are left alone.
  const MACRO_PLAN_STORE = 'coachNutritionAssignments_v1';
  const MACRO_DAY_NAMES = { training: 'Training', rest: 'Rest', high: 'High', low: 'Low' };

  function macroPlanLine(plan) {
    return Object.keys(MACRO_DAY_NAMES).filter(k => plan.days[k])
      .map(k => `${MACRO_DAY_NAMES[k]} ${plan.days[k].calories}`).join(' · ') + ' kcal';
  }

  // Keeps the Macros tab's coach entry in step (coachMacroEntry above): a
  // published master plan's phases, else the stand-alone macroPlan.
  function syncCoachMacroPlan(activeUids) {
    const username = user();
    if (!username) return;
    const store = readJSON(root.localStorage, MACRO_PLAN_STORE, {}) || {};
    const current = store[username];
    const next = coachMacroEntry({
      assignments: state.assignments, plan: state.plan, planLoaded: !!state.planLoaded,
      activeUids, current, PlanToday: root.PlanToday, NutritionPlan: root.NutritionPlanModel,
    });
    if (next === undefined) return;
    if (JSON.stringify(current || null) === JSON.stringify(next)) return;
    if (next) store[username] = next;
    else delete store[username];
    root.localStorage.setItem(MACRO_PLAN_STORE, JSON.stringify(store));
    if (typeof root.onCoachMacroPlanChanged === 'function') root.onCoachMacroPlanChanged();
  }

  // ── The coach's repeat / pause weeks (src/js/program-timeline.js) ─────
  // A coach can repeat a week or add a week off for this client without
  // changing the program (assignment.programSchedule). The program the
  // client follows carries it as `timeline`, which program-schedule.js
  // follows day by day; Your Coach shows where the client is.
  const weekCountOf = p => (p && Array.isArray(p.weeks) && p.weeks.length ? p.weeks.length : 1);

  /** The coach's schedule for the program it assigned, or null. */
  function scheduleFor(asn) {
    const PT = root.ProgramTimeline;
    const s = asn && asn.programSchedule;
    if (!PT || !s) return null;
    if (s.programId && asn.currentProgramId && s.programId !== asn.currentProgramId) return null;
    return PT.normalize(s, weekCountOf(asn.program));
  }

  /** The client's active program when it is this coach's assigned program: { active, programs, program }. */
  function coachProgramRecord(asn) {
    const u = user();
    if (!u || !asn || !asn.program) return null;
    const active = readJSON(root.localStorage, `activeProgram_${u}`, null);
    if (!active || !active.programId) return null;
    const programs = arr(readJSON(root.localStorage, `programs_${u}`, []));
    const program = programs.find(p => p && p.id === active.programId);
    const src = program && program.source;
    if (!src) return null;
    const mine = (src.type === 'coach-program' && src.coachUid === asn.coachUid) || (asn.program.id && src.id === asn.program.id);
    return mine ? { active, programs, program } : null;
  }

  function timelineOf(schedule) {
    return schedule && schedule.changes.length ? { startDate: schedule.startDate, changes: schedule.changes } : null;
  }

  // Keeps the followed program in step with the coach's latest schedule:
  // the changes, and the start date when the coach set one.
  function syncCoachSchedule(activeUids) {
    const u = user();
    if (!u) return;
    state.assignments.filter(a => a && a.program && activeUids.has(a.coachUid)).forEach(asn => {
      const rec = coachProgramRecord(asn);
      if (!rec) return;
      const schedule = scheduleFor(asn);
      const next = timelineOf(schedule);
      const timelineChanged = JSON.stringify(rec.program.timeline || null) !== JSON.stringify(next);
      const startDate = schedule && schedule.startDate;
      const startChanged = !!startDate && startDate !== rec.active.startDate;
      if (!timelineChanged && !startChanged) return;
      if (next) rec.program.timeline = next; else delete rec.program.timeline;
      if (startChanged) {
        rec.program.startDate = startDate;
        rec.active.startDate = startDate;
        root.localStorage.setItem(`activeProgram_${u}`, JSON.stringify(rec.active));
      }
      root.localStorage.setItem(`programs_${u}`, JSON.stringify(rec.programs));
      if (typeof root.renderTodayProgramCard === 'function') root.renderTodayProgramCard();
      toast(`${asn.coachUsername || 'Your coach'} updated the weeks of ${rec.program.name || 'your program'}.`);
    });
  }

  function shortDay(d) {
    return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  // Where the client is in a multi-week coach program: mesocycle, week, a
  // strip of every week (blocks coloured, deloads and pauses marked) and the
  // next change the coach planned.
  function programPositionHtml(asn) {
    const PT = root.ProgramTimeline;
    const p = asn.program;
    const n = weekCountOf(p);
    if (!PT || !p || n < 2) return '';
    const schedule = scheduleFor(asn);
    const rec = coachProgramRecord(asn);
    const startDate = (rec && rec.active.startDate) || (schedule && schedule.startDate) || '';
    const pos = startDate ? PT.locate({ program: p, schedule, startDate, today: new Date(), weekdays: p.frequency, sessionsPerWeek: arr(p.days).length || undefined }) : null;
    const slots = pos ? pos.slots : PT.slots(n, schedule);
    const meta = PT.weekMeta(p);
    const blocks = [];
    meta.forEach(m => { if (m.block && !blocks.some(b => b.fromWeek === m.block.fromWeek)) blocks.push(m.block); });
    const blockIdx = week => {
      const b = week ? (meta[week - 1] || {}).block : null;
      return b ? blocks.findIndex(x => x.fromWeek === b.fromWeek) : -1;
    };
    const pauses = slots.filter(s => s.kind === 'pause').length;

    let title;
    let sub;
    if (!pos) {
      title = `${slots.length} weeks${blocks.length ? ` · ${blocks.length} mesocycle${blocks.length === 1 ? '' : 's'}` : ''}`;
      sub = 'Your weeks start counting when you start the program.';
    } else if (pos.before) {
      title = `Starts ${shortDay(new Date(startDate + 'T00:00:00'))}`;
      sub = `${slots.length} weeks${pauses ? ` (${pauses} week${pauses === 1 ? '' : 's'} off)` : ''}`;
    } else if (pos.finished) {
      title = 'Program finished';
      sub = 'Your coach will set what comes next.';
    } else if (pos.pause) {
      title = `Week off${pos.note ? ` · ${pos.note}` : ''}`;
      sub = `Week ${pos.slotNumber} of ${pos.totalSlots} · ${pos.weeksLeft} to go`;
    } else {
      title = [pos.block ? `${pos.block.name} · week ${pos.weekInBlock} of ${pos.blockSlots}` : `Week ${pos.slotNumber} of ${pos.totalSlots}`,
        pos.deload ? 'Deload' : '', pos.repeat ? 'Repeat week' : ''].filter(Boolean).join(' · ');
      sub = `${pos.block ? `Week ${pos.slotNumber} of ${pos.totalSlots} · ` : ''}${pos.weeksLeft} week${pos.weeksLeft === 1 ? '' : 's'} to go`;
    }
    // The next repeat or pause from here on.
    const from = pos && !pos.before ? pos.slotIndex + 1 : 0;
    const upcoming = slots.slice(from).find(s => s.kind !== 'week');
    const when = upcoming && pos ? ` from ${shortDay(pos.monday(upcoming.slot - 1))}` : ` (week ${upcoming ? upcoming.slot : ''})`;
    const upcomingHtml = upcoming
      ? `<span class="mx-row-sub yc-next-change">Coming up: ${upcoming.kind === 'pause' ? 'a week off' : `week ${upcoming.week} again`}${when}${upcoming.note ? ` · ${esc(upcoming.note)}` : ''}</span>` : '';
    const now = pos && !pos.before && !pos.finished ? pos.slotIndex : -1;
    const strip = slots.map((s, i) => {
      const cls = ['yc-seg'];
      const bi = blockIdx(s.week);
      if (bi >= 0) cls.push('yc-seg--b' + (bi % 6));
      if (s.kind === 'pause') cls.push('is-pause');
      if (s.kind === 'repeat') cls.push('is-repeat');
      if (s.week && (meta[s.week - 1] || {}).deload) cls.push('is-deload');
      if (i === now) cls.push('is-now');
      if (now >= 0 && i < now) cls.push('is-done');
      const label = s.kind === 'pause' ? 'Week off' : `Week ${s.week}${s.kind === 'repeat' ? ' again' : ''}${(meta[s.week - 1] || {}).deload ? ' (deload)' : ''}`;
      return `<span class="${cls.join(' ')}" title="${esc(label + (s.note ? ' · ' + s.note : ''))}"></span>`;
    }).join('');
    const legend = blocks.length ? `<span class="yc-legend">${blocks.map((b, i) => `<span class="yc-legend-item yc-seg--b${i % 6}">${esc(b.name)}</span>`).join('')}</span>` : '';
    return `
      <div class="mx-row yc-position"><div class="mx-row-main">
        <span class="mx-lbl">Where you are</span>
        <span class="mx-row-title">${esc(title)}</span>
        <span class="mx-row-sub">${esc(sub)}</span>
        <span class="yc-strip" role="img" aria-label="${esc(slots.length + ' weeks' + (now >= 0 ? ', you are in week ' + (now + 1) : ''))}">${strip}</span>
        ${legend}
        ${pos && pos.block && pos.block.goal && !pos.pause ? `<span class="mx-row-sub">Goal: ${esc(pos.block.goal)}</span>` : ''}
        ${upcomingHtml}
      </div></div>`;
  }

  // ── Program from the published master plan ───────────────────────
  // A published plan carries a snapshot of each phase's program. Composed
  // into one program over every plan week (PlanToday.composeProgram) and
  // started on the plan's start date, Today's session and the Log follow
  // the plan through every phase. Once the athlete follows it, a newly
  // published version replaces it without another tap.
  function planProgramFor(coachUid) {
    const plan = state.plan;
    if (!plan || !plan.client || plan.client.coachUid !== coachUid || !root.PlanToday) return null;
    return root.PlanToday.composeProgram(plan);
  }

  function activePlanSource() {
    const u = user();
    if (!u) return null;
    const active = readJSON(root.localStorage, `activeProgram_${u}`, null);
    if (!active || !active.programId) return null;
    const prog = arr(readJSON(root.localStorage, `programs_${u}`, [])).find(p => p && p.id === active.programId);
    return prog && prog.source && prog.source.type === 'coach-plan' ? prog.source : null;
  }

  function startPlanProgram(composed) {
    const core = root.programBuilderV2Core;
    if (!core || !composed) return false;
    const imported = core.importLibraryProgram(root, composed, { userId: user(), source: { type: 'coach-plan', planId: composed.planId, version: composed.planVersion } });
    if (!imported) return false;
    core.startProgram(root, imported.id, { userId: user(), startDate: composed.schedule.startDate });
    if (typeof root.renderTodayProgramCard === 'function') root.renderTodayProgramCard();
    return true;
  }

  // Start the program a coach assigned: copy it into My Programs and make it
  // the active program. Used by Your Coach and the My Programs card.
  async function startCoachProgram(coachUid) {
    const asn = state.assignments.find(a => a.coachUid === coachUid);
    const core = root.programBuilderV2Core;
    if (!asn || !asn.program || !core) return false;
    const schedule = scheduleFor(asn);
    const startDate = schedule && schedule.startDate ? schedule.startDate : '';
    const ok = await root.showConfirm(`Start "${asn.program.title}"? It becomes your active program and Today's session follows it${startDate ? ` from ${shortDay(new Date(startDate + 'T00:00:00'))}, the date your coach set` : ''}.`, { confirmText: 'Start program' });
    if (!ok) return false;
    const timeline = timelineOf(schedule);
    const imported = core.importLibraryProgram(root, timeline ? { ...asn.program, timeline } : asn.program, {
      userId: user(),
      source: { type: 'coach-program', coachUid: asn.coachUid, programId: asn.currentProgramId || '', id: asn.program.id || '' },
    });
    if (!imported) return false;
    core.startProgram(root, imported.id, { userId: user(), ...(startDate ? { startDate } : {}) });
    const started = readJSON(root.localStorage, startedKey(), {});
    started[asn.coachUid] = programRevOf(asn.program);
    root.localStorage.setItem(startedKey(), JSON.stringify(started));
    if (doc.getElementById('yourCoachSection')) render();
    toast(`${asn.program.title} is now your active program.`);
    if (typeof root.renderTodayProgramCard === 'function') root.renderTodayProgramCard();
    doc.dispatchEvent(new CustomEvent('pc:coach-programs-changed'));
    pushShare({ force: true });
    return true;
  }

  // What My Programs shows under "From your coach": assigned programs not yet
  // started, plus the published plan's program while it isn't followed.
  function coachProgramsToStart() {
    const activeUids = new Set(state.invites.filter(i => i.status === 'active').map(i => i.coachUid));
    const planUid = state.plan && state.plan.status === 'published' && state.plan.client && activeUids.has(state.plan.client.coachUid) ? state.plan.client.coachUid : '';
    const composed = planUid ? planProgramFor(planUid) : null;
    const out = pendingCoachPrograms({
      invites: state.invites,
      assignments: state.assignments,
      started: readJSON(root.localStorage, startedKey(), {}),
      skipUids: composed ? new Set([planUid]) : new Set(),
    });
    if (composed && (activePlanSource() || {}).planId !== state.plan.planId) {
      const inv = state.invites.find(i => i.coachUid === planUid) || {};
      out.unshift({
        kind: 'plan', coachUid: planUid, coachUsername: inv.coachUsername || '',
        title: composed.title || 'Program', days: arr(composed.days).length,
        frequency: arr(composed.frequency), rev: String(state.plan.planId), updated: false,
      });
    }
    return out;
  }

  async function startCoachPlanProgram(coachUid) {
    const composed = planProgramFor(coachUid);
    if (!composed) return false;
    const ok = await root.showConfirm(`Follow "${composed.title}" from your coach's plan? It becomes your active program and Today's session follows the plan's weeks and phases.`, { confirmText: 'Start program' });
    if (!ok || !startPlanProgram(composed)) return false;
    if (doc.getElementById('yourCoachSection')) render();
    toast(`${composed.title} is now your active program.`);
    doc.dispatchEvent(new CustomEvent('pc:coach-programs-changed'));
    pushShare({ force: true });
    return true;
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Your Coach row for the plan's program: where the plan is today, and Start
  // (dated to the plan's start) until the athlete follows it.
  function planProgramRow(coachUid) {
    const composed = planProgramFor(coachUid);
    const now = root.PlanToday.resolve(state.plan, todayIso());
    const where = now && now.phase
      ? `Week ${now.planWeek} of ${now.totalWeeks} · ${({ cut: 'Cut', maintain: 'Maintain', build: 'Build', deload: 'Deload' })[now.phase.type] || now.phase.type}`
      : now && now.before ? `Starts ${new Date(`${state.plan.startDate}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}` : 'Plan finished';
    const following = (activePlanSource() || {}).planId === state.plan.planId;
    return `
      <div class="mx-row">
        <div class="mx-row-main"><span class="mx-lbl">Program ${following ? '<span class="mx-chip mx-chip--sm">Following</span>' : NEW_CHIP}</span>
          <span class="mx-row-title">${esc(composed.title)}</span>
          <span class="mx-row-sub">${esc(where)} · ${esc(arr(composed.frequency).join(', '))}</span></div>
        ${following ? '' : `<button type="button" class="mx-outline" data-yc-plan-start="${esc(coachUid)}">Start</button>`}
      </div>`;
  }

  function syncPlanProgram(activeUids) {
    const plan = state.plan;
    if (!plan || !plan.client || !activeUids.has(plan.client.coachUid)) return;
    const src = activePlanSource();
    if (!src || src.planId === plan.planId) return;
    if (startPlanProgram(root.PlanToday && root.PlanToday.composeProgram(plan))) {
      toast('Your coach published a new version of your plan. Today follows it now.');
    }
  }

  // ── Food log sharing (asked once) ────────────────────────────────
  // The food log is opt-in. While the client hasn't answered yet and has an
  // active coach, the food log screen asks (food-database.js).
  function coachFoodLogAsk() {
    const active = state.invites.filter(i => i.status === 'active');
    if (!active.length || !state.decided || state.decided.nutrition !== false) return null;
    return { coachName: active.map(i => i.coachUsername).filter(Boolean).join(' & ') };
  }

  // Who coaches this user right now ('' when no one, null before the
  // coaching state has loaded), for reminders.js.
  function activeCoachName() {
    if (!state.loadedAt) return null;
    return state.invites.filter(i => i.status === 'active').map(i => i.coachUsername).filter(Boolean).join(' & ');
  }

  async function answerCoachFoodLogShare(yes) {
    try {
      const data = await api$('PUT', '/api/client/coach-sharing', { nutrition: !!yes });
      state.sharing = data.sharing;
      state.decided = data.decided || { ...(state.decided || {}), nutrition: true };
      doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
      if (doc.getElementById('yourCoachSection')) render();
      return true;
    } catch (err) {
      toast(err.message || 'Could not update sharing.', 'error');
      return false;
    }
  }

  // ── Full workouts, cardio and steps (asked once) ─────────────────
  // Also opt-in. The Home card asks while a client with an active coach
  // hasn't answered: one question for both switches, or for the one still
  // open. A key missing from `decided` is a server without that switch, so
  // it isn't asked about there.
  function coachWorkoutLogAsk() {
    const active = state.invites.filter(i => i.status === 'active');
    if (!active.length || !state.decided) return null;
    if (state.sharing && state.sharing.workouts === false) return null; // said no to workouts already
    const keys = ['workoutLogs', 'activity'].filter(k => state.decided[k] === false);
    return keys.length ? { keys, coachName: active.map(i => i.coachUsername).filter(Boolean).join(' & ') || 'your coach' } : null;
  }

  const askName = keys => (keys.length > 1 ? 'full workouts, cardio and steps' : keys[0] === 'activity' ? 'cardio and steps' : 'full workouts');

  async function answerCoachWorkoutLogShare(yes) {
    const ask = coachWorkoutLogAsk();
    if (!ask) return true;
    try {
      const data = await api$('PUT', '/api/client/coach-sharing', Object.fromEntries(ask.keys.map(k => [k, !!yes])));
      state.sharing = data.sharing;
      state.decided = data.decided || { ...(state.decided || {}), ...Object.fromEntries(ask.keys.map(k => [k, true])) };
      doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
      if (doc.getElementById('yourCoachSection')) render();
      renderHome();
      toast(yes ? `Your coach can now see your ${askName(ask.keys)}.` : 'These stay private. You can change this in Your Coach.', yes ? 'success' : undefined);
      if (yes && ask.keys.includes('activity')) pushShare({ force: true }); // steps are sent from the phone
      return true;
    } catch (err) {
      toast(err.message || 'Could not update sharing.', 'error');
      return false;
    }
  }

  // For workout-coach.js. `known` is false until the switches have loaded,
  // and with a server that doesn't have "Workout notes" yet.
  function coachWorkoutSharing() {
    const s = state.sharing;
    const names = state.invites.filter(i => i.status === 'active').map(i => i.coachUsername).filter(Boolean).join(' & ');
    const logs = !!s && s.workouts !== false && s.workoutLogs === true;
    return { known: !!(s && state.decided && 'workoutNotes' in state.decided), logs, notes: logs && s.workoutNotes === true, coachName: names };
  }

  async function setCoachWorkoutNotes(on) {
    const data = await api$('PUT', '/api/client/coach-sharing', { workoutNotes: !!on });
    state.sharing = data.sharing;
    if (data.decided) state.decided = data.decided;
    if (doc.getElementById('yourCoachSection')) render();
    doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
  }

  function workoutLogAskHtml() {
    const ask = coachWorkoutLogAsk();
    if (!ask) return '';
    const sub = [
      ask.keys.includes('workoutLogs') ? 'They\'d see every exercise, set, weight, rep and effort score you log, session length and ratings, and the names of other gyms or machines.' : '',
      ask.keys.includes('activity') ? 'They\'d see each cardio session (time, distance, calories, heart rate, effort) and your steps per day, including from a tracker or Apple Health you connected.' : '',
      `Not your workout notes (a separate switch). ${ask.keys.length > 1 ? 'You can switch each one on or off' : 'You can change this'} any time in Your Coach.`,
    ].filter(Boolean).join(' ');
    return `
        <div class="food-share-ask yc-log-ask" role="group" aria-label="Share ${askName(ask.keys)}">
          <p class="food-share-q">Share your ${askName(ask.keys)} with ${esc(ask.coachName)}?</p>
          <p class="food-share-sub">${sub}</p>
          <div class="food-share-actions">
            <button type="button" class="food-add-btn" data-yc-log-share="yes">Share</button>
            <button type="button" class="food-share-no" data-yc-log-share="no">No thanks</button>
          </div>
        </div>`;
  }

  function fmtDate(ts) {
    const ms = ts && ts._seconds ? ts._seconds * 1000 : ts;
    if (!ms) return '';
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  const KIND_CHIP = {
    alert: '<span class="mx-chip mx-chip--brass mx-chip--sm">Heads-up</span>',
    praise: '<span class="mx-chip mx-chip--green mx-chip--sm">Praise</span>'
  };
  const NEW_CHIP = '<span class="mx-chip mx-chip--green mx-chip--sm">New</span>';

  function noteRow(n, since) {
    const p = parseNote(n.text);
    const isNew = tsMs(n.createdAt) > since;
    return `
        <div class="mx-row yc-msg${isNew ? ' is-new' : ''}"><div class="mx-row-main">
          <span class="mx-row-sub yc-msg-meta">${esc(fmtDate(n.createdAt))}${n.coachUsername ? ' · ' + esc(n.coachUsername) : ''}${KIND_CHIP[p.kind] || ''}${isNew ? NEW_CHIP : ''}</span>
          <span class="yc-note">${esc(p.text)}</span>
        </div></div>`;
  }

  const questionsKey = () => `coachCheckInQuestions_${user()}`;
  const checkInEveryKey = () => `coachCheckInEvery_${user()}`;
  function coachCheckInQuestions() {
    return arr(readJSON(root.localStorage, questionsKey(), [])).filter(q => typeof q === 'string' && q);
  }

  const fcTime = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  // One form check you sent, with your coach's comments under it.
  function formCheckRow(f) {
    return `
        <div class="mx-row yc-fc"><div class="mx-row-main">
          <span class="mx-row-sub yc-msg-meta">${esc(fmtDate(f.createdAt))}${f.coachUsername ? ' · ' + esc(f.coachUsername) : ''}
            <span class="mx-chip ${f.status === 'reviewed' ? 'mx-chip--green' : 'mx-chip--brass'} mx-chip--sm">${f.status === 'reviewed' ? 'Reviewed' : 'Waiting'}</span></span>
          <span class="mx-row-title">${esc(f.exercise)}</span>
          ${arr(f.comments).map(m => `<span class="yc-note yc-fc-comment${m.author === 'client' ? ' yc-msg--mine' : ''}">${Number.isInteger(m.atSeconds) ? `<b>${fcTime(m.atSeconds)}</b> ` : ''}${esc(m.text)}</span>`).join('')}
          <span class="yc-fc-actions">
            <a class="mx-outline" href="${esc(/^https?:\/\//i.test(f.videoUrl || '') ? f.videoUrl : '#')}" target="_blank" rel="noopener noreferrer">Open video</a>
            <button type="button" class="mx-outline" data-yc-fc-remove="${esc(f.id)}">Remove</button>
          </span>
        </div></div>`;
  }

  // Your own reply in the thread (POST /api/client/messages).
  function replyRow(m) {
    return `
        <div class="mx-row yc-msg yc-msg--mine"><div class="mx-row-main">
          <span class="mx-row-sub yc-msg-meta">${esc(fmtDate(m.createdAt))} · You${m.coachUsername && state.invites.filter(i => i.status === 'active').length > 1 ? ' to ' + esc(m.coachUsername) : ''}</span>
          <span class="yc-note">${esc(m.text)}</span>
        </div></div>`;
  }

  // Coach notes and your replies as one list, newest first.
  function thread() {
    return state.notes.map(n => ({ at: tsMs(n.createdAt), note: n }))
      .concat(state.replies.map(m => ({ at: tsMs(m.createdAt), reply: m })))
      .sort((a, b) => b.at - a.at);
  }

  function planTitle(plan) {
    return (plan && plan.package && plan.package.name) || 'Your plan';
  }

  // `needs`: a switch that has to be on for this one to do anything.
  // `needs`: switches (space separated) this one depends on.
  function switchRow(key, title, sub, needs) {
    const blocked = !!(needs && state.sharing && needs.split(' ').some(n => state.sharing[n] === false));
    const on = !blocked && !!(state.sharing && state.sharing[key]);
    return `
      <div class="mx-row">
        <div class="mx-row-main"><span class="mx-row-title">${title}</span><span class="mx-row-sub">${sub}</span></div>
        <button type="button" class="mx-switch" role="switch" aria-checked="${on}" aria-label="Share ${title.toLowerCase()} with your coach" data-yc-share="${key}"${blocked ? ' disabled' : ''}></button>
      </div>`;
  }

  // Shown when there's no coach yet, so athletes always have a place to look
  // for an invite instead of a section that only appears once one exists.
  function emptyHtml(failed) {
    return `
      <div class="mx-row">
        <span class="mx-row-ico"><span class="ui-icon">${icon('users')}</span></span>
        <div class="mx-row-main">
          <span class="mx-row-title">${failed ? 'Couldn\u2019t check for invites' : 'No coach yet'}</span>
          <span class="mx-row-sub">${failed
            ? 'Check your connection and try again.'
            : 'When a coach invites you, their invite shows up here and in your notifications. Share your username with them to get started.'}</span>
        </div>
        <button type="button" class="mx-outline" data-yc-refresh="1">${failed ? 'Try again' : 'Check'}</button>
      </div>`;
  }

  function renderFailed() {
    const section = doc.getElementById('yourCoachSection');
    if (!section) return;
    section.hidden = false;
    section.innerHTML = `
      <section class="pod mx-pod yc-pod" aria-label="Your coach">
        <div class="pod-row"><h3 class="pod-title mx-h3">Your Coach</h3></div>
        ${emptyHtml(true)}
      </section>`;
  }

  function render() {
    const section = doc.getElementById('yourCoachSection');
    if (!section) return;
    const pending = state.invites.filter(i => i.status === 'pending');
    const active = state.invites.filter(i => i.status === 'active');
    section.hidden = false;

    const pendingHtml = pending.map(inv => `
      <div class="mx-row yc-invite">
        <span class="mx-row-ico"><span class="ui-icon">${icon('users')}</span></span>
        <div class="mx-row-main">
          <span class="mx-row-title">${esc(inv.coachUsername)} wants to coach you</span>
          <span class="mx-row-sub">Accepting shares your check-ins, bodyweight and workout counts with them. You can change this any time.</span>
        </div>
      </div>
      <div class="yc-actions">
        <button type="button" class="mx-cta" data-yc-accept="${esc(inv.coachUsername)}"><span>Accept</span><span class="mx-cta-icon"><span class="ui-icon">${icon('check')}</span></span></button>
        <button type="button" class="mx-outline" data-yc-leave="${esc(inv.coachUid)}" data-yc-name="${esc(inv.coachUsername)}" data-yc-pending="1">Decline</button>
      </div>`).join('');

    const activeHtml = active.map(inv => {
      const asn = state.assignments.find(a => a.coachUid === inv.coachUid || a.coachUsername === inv.coachUsername) || {};
      const m = asn.macroTargets;
      const program = asn.program;
      const started = readJSON(root.localStorage, startedKey(), {});
      const startedRev = started[inv.coachUid];
      const programRev = programRevOf(program);
      const programState = !program ? ''
        : startedRev === programRev ? '<span class="mx-chip mx-chip--sm">Started</span>'
          : startedRev ? '<span class="mx-chip mx-chip--brass mx-chip--sm">Updated</span>' : NEW_CHIP;
      return `
        <div class="mx-row">
          <span class="mx-row-ico"><span class="ui-icon">${icon('users')}</span></span>
          <div class="mx-row-main"><span class="mx-kicker">Coached by</span><span class="mx-row-title">${esc(inv.coachUsername)}</span></div>
          <button type="button" class="mx-outline mx-outline--danger" data-yc-leave="${esc(inv.coachUid)}" data-yc-name="${esc(inv.coachUsername)}">Leave</button>
        </div>
        ${planProgramFor(inv.coachUid) ? planProgramRow(inv.coachUid) : asn.currentProgram ? `
          <div class="mx-row">
            <div class="mx-row-main"><span class="mx-lbl">Program ${programState}</span><span class="mx-row-title">${esc(asn.currentProgram)}</span>
              ${program ? `<span class="mx-row-sub">${program.days.length} day${program.days.length === 1 ? '' : 's'} a week · ${esc(arr(program.frequency).join(', '))}</span>` : ''}</div>
            ${program ? `<button type="button" class="mx-outline" data-yc-import="${esc(inv.coachUid)}" data-yc-rev="${esc(programRev)}">${startedRev === programRev ? 'Restart' : 'Start'}</button>` : ''}
          </div>${program ? programPositionHtml(asn) : ''}` : ''}
        ${nutritionPlanHtml(asn)}
        ${asn.nutritionPlan && asn.nutritionPlan.weeks ? '' : asn.macroPlan && asn.macroPlan.days ? `
          <div class="mx-row">
            <div class="mx-row-main"><span class="mx-lbl">Macro targets</span><span class="mx-row-title">${esc(macroPlanLine(asn.macroPlan))}</span>
              <span class="mx-row-sub">Your Macros tab follows these, picking today's day type from your coach's weekly pattern.</span></div>
            <button type="button" class="mx-outline" data-yc-open-macros="1">View</button>
          </div>` : m ? `
          <div class="mx-row">
            <div class="mx-row-main"><span class="mx-lbl">Macro targets</span><span class="mx-row-title">${m.calories} kcal · ${m.protein}P / ${m.carbs}C / ${m.fat}F</span></div>
            <button type="button" class="mx-outline" data-yc-macros="${esc(inv.coachUid)}">Apply</button>
          </div>` : (asn.nutritionSummary ? `
          <div class="mx-row"><div class="mx-row-main"><span class="mx-lbl">Nutrition</span><span class="mx-row-title">${esc(asn.nutritionSummary)}</span></div></div>` : '')}
        ${asn.trainingMode ? `
          <div class="mx-row"><div class="mx-row-main"><span class="mx-lbl">Training focus</span><span class="mx-row-title">${esc(asn.trainingMode)}</span></div></div>` : ''}`;
    }).join('');

    const planHtml = active.length && state.plan ? `
        <div class="mx-row">
          <div class="mx-row-main"><span class="mx-lbl">Coaching plan</span><span class="mx-row-title">${esc(planTitle(state.plan))}</span>
            <span class="mx-row-sub">Phases, nutrition targets and weekly volume</span></div>
          <button type="button" class="mx-outline" data-yc-plan="1">View</button>
        </div>` : '';

    const sharingHtml = active.length ? `
      <div class="pod-row"><h4 class="pod-title mx-h3">What your coach sees</h4></div>
      ${switchRow('checkIns', 'Check-ins', 'Scores, notes and the date of your latest check-in')}
      ${switchRow('bodyweight', 'Bodyweight', 'Your weigh-ins from the last 4 months')}
      ${switchRow('workouts', 'Workouts', 'Sessions per week, sets per muscle and how closely you follow your program')}
      ${switchRow('workoutLogs', 'Full workouts', 'Every exercise, set, weight, rep and effort score you log (off until you turn it on; needs Workouts on)', 'workouts')}
      ${state.decided && 'workoutNotes' in state.decided ? switchRow('workoutNotes', 'Workout notes', 'Notes you write on an exercise and why you skipped one (off until you turn it on; needs Full workouts on)', 'workouts workoutLogs') : ''}
      ${switchRow('activity', 'Cardio and steps', 'Each cardio session you log or your tracker adds (time, distance, calories, heart rate, effort) and your steps per day (off until you turn it on)')}
      ${switchRow('nutrition', 'Food log', 'Foods, amounts and macros you log, day by day (off until you turn it on)')}
      ${switchRow('photos', 'Progress photos', 'Front, side and back photos and posing photos on your check-ins. Kept for your last 12 check-ins; turning this off deletes them from your coach')}` : '';

    const cv = root.CoachVideos;
    const videosHtml = state.videos.length && cv ? `
      <div class="pod-row"><h4 class="pod-title mx-h3">Videos from your coach</h4><span class="mx-meta">${state.videos.length}</span></div>
      ${state.videos.map(v => `
        <button type="button" class="mx-row yc-video" data-yc-video="${esc(v.id)}" aria-label="Play ${esc(v.title)}">
          <span class="cv-thumb" aria-hidden="true"><span class="ui-icon">${icon('video')}</span></span>
          <span class="mx-row-main">
            <span class="mx-row-title">${esc(v.title)}</span>
            <span class="mx-row-sub">${esc(cv.categoryLabel(v.category))} · ${esc(v.coachUsername)}${v.createdAt ? ' · ' + esc(fmtDate(Date.parse(v.createdAt))) : ''}</span>
          </span>
        </button>`).join('')}` : '';

    const since = seenAt();
    // The coach's long-term plan: phases (the one running now is marked) and milestones.
    const todayIso = isoDay(new Date());
    const dayLabel = iso => fmtDate(Date.parse(iso + 'T00:00:00'));
    const roadmapHtml = state.assignments.filter(a => a.roadmap && active.some(x => x.coachUid === a.coachUid)).map(a => {
      const phases = arr(a.roadmap.phases);
      const stones = arr(a.roadmap.milestones).filter(m => m.date >= todayIso);
      return `
      <div class="pod-row"><h4 class="pod-title mx-h3">Your roadmap</h4>${active.length > 1 ? `<span class="mx-meta">${esc(a.coachUsername || '')}</span>` : ''}</div>
      ${phases.map(ph => {
        const now = ph.start <= todayIso && todayIso <= ph.end;
        const done = ph.end < todayIso;
        return `
        <div class="mx-row yc-phase${now ? ' is-now' : ''}${done ? ' is-done' : ''}"><div class="mx-row-main">
          <span class="mx-row-sub yc-msg-meta">${esc(dayLabel(ph.start))} – ${esc(dayLabel(ph.end))}${now ? '<span class="mx-chip mx-chip--green mx-chip--sm">Now</span>' : ''}</span>
          <span class="mx-row-title">${esc(ph.name)}</span>
          ${ph.goal ? `<span class="mx-row-sub">${esc(ph.goal)}</span>` : ''}
        </div></div>`;
      }).join('')}
      ${stones.length ? `<div class="mx-row"><div class="mx-row-main"><span class="mx-lbl">Coming up</span>
        ${stones.slice(0, 5).map(m => `<span class="mx-row-sub">${esc(dayLabel(m.date))} · ${esc(m.title)}</span>`).join('')}</div></div>` : ''}`;
    }).join('');

    // Guides and links from the coach's vault, grouped by folder name in the sub line.
    const vaultHtml = state.vault.length ? `
      <div class="pod-row"><h4 class="pod-title mx-h3">Resources from your coach</h4><span class="mx-meta">${state.vault.length}</span></div>
      ${state.vault.map(x => `
        <a class="mx-row yc-resource" href="${esc(/^https?:\/\//i.test(x.url || '') ? x.url : '#')}" target="_blank" rel="noopener noreferrer">
          <span class="mx-row-ico"><span class="ui-icon">${icon('fileText')}</span></span>
          <span class="mx-row-main">
            <span class="mx-row-title">${esc(x.title)}</span>
            <span class="mx-row-sub">${esc([x.folder, x.coachUsername, x.createdAt ? fmtDate(Date.parse(x.createdAt)) : ''].filter(Boolean).join(' · '))}</span>
            ${x.description ? `<span class="mx-row-sub">${esc(x.description)}</span>` : ''}
          </span>
        </a>`).join('')}` : '';

    const fcDraft = id => (doc.getElementById(id) || {}).value || '';
    const formChecksHtml = active.length ? `
      <div class="pod-row"><h4 class="pod-title mx-h3">Form checks</h4>${state.formChecks.length ? `<span class="mx-meta">${state.formChecks.length}</span>` : ''}</div>
      <p class="mx-row-sub">Film a lift, upload it somewhere you can share a link (YouTube unlisted, Google Drive, Loom) and send the link. Your coach comments on it.</p>
      <div class="yc-reply">
        ${active.length > 1 ? `<select id="ycFcCoach" class="yc-reply-coach" aria-label="Which coach">${active.map(a => `<option value="${esc(a.coachUid)}">${esc(a.coachUsername)}</option>`).join('')}</select>` : ''}
        <input id="ycFcExercise" class="yc-reply-input" maxlength="80" placeholder="Exercise, e.g. Back squat" aria-label="Exercise" value="${esc(fcDraft('ycFcExercise'))}">
        <input id="ycFcUrl" class="yc-reply-input" type="url" maxlength="2000" placeholder="Video link (https://…)" aria-label="Video link" value="${esc(fcDraft('ycFcUrl'))}">
        <textarea id="ycFcNote" class="yc-reply-input" rows="2" maxlength="500" placeholder="Anything your coach should look at? (optional)" aria-label="Note">${esc(fcDraft('ycFcNote'))}</textarea>
        <button type="button" class="mx-cta" data-yc-fc-send="1"><span>Send form check</span><span class="mx-cta-icon"><span class="ui-icon">${icon('video')}</span></span></button>
      </div>
      ${state.formChecks.map(formCheckRow).join('')}` : '';

    const all = thread();
    const shown = all.slice(0, showAllNotes ? 200 : 10);
    const draft = (doc.getElementById('ycReplyText') || {}).value || '';
    const notesHtml = all.length || active.length ? `
      <div class="pod-row"><h4 class="pod-title mx-h3">Messages with your coach</h4>${all.length ? `<span class="mx-meta">${all.length}</span>` : ''}</div>
      ${active.length ? `
      <div class="yc-reply">
        ${active.length > 1 ? `<select id="ycReplyCoach" class="yc-reply-coach" aria-label="Which coach">${active.map(a => `<option value="${esc(a.coachUid)}">${esc(a.coachUsername)}</option>`).join('')}</select>` : ''}
        <textarea id="ycReplyText" class="yc-reply-input" rows="2" maxlength="1000" placeholder="Write to ${esc(active.length === 1 ? active[0].coachUsername : 'your coach')}…" aria-label="Message to your coach">${esc(draft)}</textarea>
        <button type="button" class="mx-cta" data-yc-send="1"><span>Send</span><span class="mx-cta-icon"><span class="ui-icon">${icon('message')}</span></span></button>
      </div>` : ''}
      ${shown.map(x => (x.note ? noteRow(x.note, since) : replyRow(x.reply))).join('')}
      ${all.length ? '' : '<p class="mx-row-sub">No messages yet.</p>'}
      ${all.length > shown.length ? `<button type="button" class="mx-outline mx-outline--block" data-yc-more="1">Show all ${all.length}</button>` : ''}` : '';

    section.innerHTML = `
      <section class="pod mx-pod yc-pod" aria-label="Your coach">
        <div class="pod-row"><h3 class="pod-title mx-h3">Your Coach</h3></div>
        ${pendingHtml}${activeHtml}${planHtml}${pending.length || active.length ? '' : emptyHtml()}
      </section>
      ${active.length ? `<section class="pod mx-pod yc-pod" aria-label="How you're tracking">
        <div class="pod-row"><h4 class="pod-title mx-h3">How you're tracking</h4></div>
        ${overviewHtml(state.assignments.find(a => a.coachUid === active[0].coachUid) || {}, false)}
      </section>` : ''}
      ${roadmapHtml ? `<section class="pod mx-pod yc-pod" id="ycRoadmap">${roadmapHtml}</section>` : ''}
      ${notesHtml ? `<section class="pod mx-pod yc-pod" id="ycNotes">${notesHtml}</section>` : ''}
      ${formChecksHtml ? `<section class="pod mx-pod yc-pod" id="ycFormChecks">${formChecksHtml}</section>` : ''}
      ${vaultHtml ? `<section class="pod mx-pod yc-pod" id="ycVault">${vaultHtml}</section>` : ''}
      ${videosHtml ? `<section class="pod mx-pod yc-pod" id="ycVideos">${videosHtml}</section>` : ''}
      ${sharingHtml ? `<section class="pod mx-pod yc-pod">${sharingHtml}</section>` : ''}`;
  }

  let showAllNotes = false;

  // ── Coach overview (stats) ───────────────────────────────────────

  const fmt1 = n => (Math.round(n * 10) / 10).toFixed(1);

  function overviewFor(asn) {
    const macros = typeof root.loadDailyMacroProgress === 'function' ? (() => { try { return root.loadDailyMacroProgress(); } catch { return null; } })() : null;
    return buildCoachOverview(root.localStorage, user(), new Date(), {
      unit: root.localStorage.getItem('defaultWeightUnit') || 'kg',
      targets: asn && asn.macroTargets,
      macros
    });
  }

  // 8 weekly bars, the coach's sessions-per-week as a dashed line.
  function weeksChart(ov) {
    const W = 300, H = 64, gap = 6, n = ov.weekly.length;
    const max = Math.max(ov.perWeek || 0, ...ov.weekly.map(w => w.count), 1);
    const bw = (W - gap * (n - 1)) / n;
    const y = v => H - 12 - (v / max) * (H - 20);
    const bars = ov.weekly.map((w, i) => {
      const x = i * (bw + gap);
      const h = Math.max(2, (H - 12) - y(w.count));
      const hit = ov.perWeek && w.count >= ov.perWeek;
      const cur = i === n - 1;
      return `<rect x="${x.toFixed(1)}" y="${(H - 12 - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" class="ycv-bar${hit ? ' is-hit' : ''}${cur ? ' is-now' : ''}"/>`
        + `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 1}" class="ycv-axis${cur ? ' is-now' : ''}">${w.count}</text>`;
    }).join('');
    const line = ov.perWeek ? `<line x1="0" x2="${W}" y1="${y(ov.perWeek).toFixed(1)}" y2="${y(ov.perWeek).toFixed(1)}" class="ycv-target"/>` : '';
    return `<svg class="ycv-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sessions per week, last 8 weeks${ov.perWeek ? `, target ${ov.perWeek}` : ''}">${bars}${line}</svg>`;
  }

  function weightChart(ov) {
    const pts = ov.bodyweight.points;
    if (pts.length < 2) return '';
    const W = 300, H = 56;
    const t0 = Date.parse(pts[0].date), t1 = Date.parse(pts[pts.length - 1].date) || t0 + 1;
    const ws = pts.map(p => p.weight);
    const lo = Math.min(...ws), hi = Math.max(...ws), span = hi - lo || 1;
    const xy = pts.map(p => [((Date.parse(p.date) - t0) / ((t1 - t0) || 1)) * (W - 8) + 4, H - 6 - ((p.weight - lo) / span) * (H - 14)]);
    const d = xy.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('');
    const last = xy[xy.length - 1];
    return `<svg class="ycv-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bodyweight, last 8 weeks">
      <path d="${d}L${last[0].toFixed(1)},${H}L${xy[0][0].toFixed(1)},${H}Z" class="ycv-area"/>
      <path d="${d}" class="ycv-line" vector-effect="non-scaling-stroke"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" class="ycv-dot"/></svg>`;
  }

  function overviewHtml(asn, compact) {
    const ov = overviewFor(asn);
    const bwv = ov.bodyweight;
    const tile = (label, value, sub, tone) => `
      <div class="mx-stat ycv-stat"><span class="mx-stat-l">${label}</span>
        <span class="mx-stat-v">${value}</span>${sub ? `<span class="ycv-sub${tone ? ' ycv-sub--' + tone : ''}">${sub}</span>` : ''}</div>`;
    const comp = ov.compliance;
    const compTone = comp == null ? '' : comp >= 85 ? 'good' : comp >= 60 ? 'warn' : 'bad';
    const ci = ov.daysSinceCheckIn;
    const tiles = `
      <div class="mx-tiles ycv-tiles">
        ${tile('Adherence', comp == null ? '—' : `${comp}<small>%</small>`, comp == null ? 'After week 1' : 'Last 4 weeks', compTone)}
        ${tile('This week', `${ov.thisWeek}<small>${ov.perWeek ? '/' + ov.perWeek : ''}</small>`, ov.programWeek ? `Program wk ${ov.programWeek}` : 'Sessions', ov.perWeek && ov.thisWeek >= ov.perWeek ? 'good' : '')}
        ${tile('Check-in', ci == null ? '—' : ci === 0 ? 'Today' : `${ci}<small>d ago</small>`, `${ov.checkInsLast4Weeks} in 4 wks`, ci != null && ci > 8 ? 'warn' : '')}
      </div>`;

    const macros = ov.macros ? `
      <div class="ycv-block">
        <div class="ycv-head"><span class="mx-lbl">Today vs coach targets</span></div>
        ${ov.macros.map(x => `
          <div class="ycv-macro">
            <span class="ycv-macro-l">${x.label}</span>
            <span class="mx-meter mx-meter--thin${x.pct > 110 ? ' mx-meter--brass' : ''}"><i style="width:${Math.min(100, x.pct)}%"></i></span>
            <span class="ycv-macro-v">${x.value.toLocaleString()}<small>/${x.target.toLocaleString()}${x.unit}</small></span>
          </div>`).join('')}
      </div>` : '';

    const weeks = `
      <div class="ycv-block">
        <div class="ycv-head"><span class="mx-lbl">Sessions · 8 weeks</span>${ov.perWeek ? `<span class="ycv-legend"><i class="ycv-key"></i>Target ${ov.perWeek}/wk</span>` : ''}</div>
        ${weeksChart(ov)}
      </div>`;

    const wchart = weightChart(ov);
    const weight = bwv.latest != null ? `
      <div class="ycv-block">
        <div class="ycv-head"><span class="mx-lbl">Bodyweight · 8 weeks</span>
          <span class="ycv-figure">${fmt1(bwv.latest)} ${bwv.unit}${bwv.change != null ? ` <span class="ycv-sub">${bwv.change > 0 ? '+' : ''}${fmt1(bwv.change)}</span>` : ''}</span></div>
        ${wchart}
      </div>` : '';

    return `<div class="ycv${compact ? ' ycv--compact' : ''}">${tiles}${macros}${weeks}${compact ? '' : weight}${compact && !ov.macros ? weight : ''}</div>`;
  }

  // ── Home card ────────────────────────────────────────────────────

  function renderHome() {
    const el = doc.getElementById('yourCoachHomeCard');
    if (!el) return;
    const pending = state.invites.filter(i => i.status === 'pending');
    const active = state.invites.filter(i => i.status === 'active');
    if (!root.localStorage.getItem('token') || (!pending.length && !active.length)) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const since = seenAt();
    const u = unseenCounts(state, since);
    const total = u.notes + u.videos + u.plans;
    const head = chip => `<div class="pod-row"><h3 class="pod-title mx-h3">Your Coach</h3>${chip || ''}</div>`;

    if (pending.length && !active.length) {
      const inv = pending[0];
      el.innerHTML = `
        <section class="pod mx-pod yc-pod yc-home yc-home--invite" aria-label="Coach invite">
          ${head('<span class="mx-chip mx-chip--green mx-chip--sm">New invite</span>')}
          <div class="mx-row">
            <span class="mx-row-ico"><span class="ui-icon">${icon('users')}</span></span>
            <div class="mx-row-main"><span class="mx-row-title">${esc(inv.coachUsername)} wants to coach you</span>
              <span class="mx-row-sub">They'll see your check-ins, bodyweight and workout counts. You can change this any time.</span></div>
          </div>
          <div class="yc-actions">
            <button type="button" class="mx-cta" data-yc-accept="${esc(inv.coachUsername)}"><span>Accept</span><span class="mx-cta-icon"><span class="ui-icon">${icon('check')}</span></span></button>
            <button type="button" class="mx-outline" data-yc-open="1">Details</button>
          </div>
        </section>`;
      return;
    }

    const coach = active[0];
    const asn = state.assignments.find(a => a.coachUid === coach.coachUid || a.coachUsername === coach.coachUsername) || {};
    const latest = state.notes[0];
    const p = latest ? parseNote(latest.text) : null;
    el.innerHTML = `
      <section class="pod mx-pod yc-pod yc-home" aria-label="Your coach">
        ${head(total ? `<span class="mx-chip mx-chip--brass mx-chip--sm">${total} new</span>` : '')}
        <div class="mx-row">
          <span class="mx-row-ico"><span class="ui-icon">${icon('users')}</span></span>
          <div class="mx-row-main"><span class="mx-kicker">Coached by</span><span class="mx-row-title">${esc(active.map(a => a.coachUsername).join(', '))}</span></div>
        </div>
        ${workoutLogAskHtml()}
        ${overviewHtml(asn, true)}
        ${latest ? `
        <button type="button" class="mx-row yc-home-msg" data-yc-open="ycNotes">
          <span class="mx-row-main">
            <span class="mx-row-sub yc-msg-meta">${esc(fmtDate(latest.createdAt))} · Message${KIND_CHIP[p.kind] || ''}${tsMs(latest.createdAt) > since ? NEW_CHIP : ''}</span>
            <span class="yc-note yc-note--clamp">${esc(p.text)}</span>
          </span>
        </button>` : ''}
        ${asn.currentProgram || u.videos ? `
        <div class="ycv-foot">
          ${asn.currentProgram ? `<span class="mx-tag"><span class="ui-icon">${icon('clipboard')}</span>${esc(asn.currentProgram)}</span>` : ''}
          ${u.videos ? `<span class="mx-tag mx-tag--hi"><span class="ui-icon">${icon('video')}</span>${u.videos} new video${u.videos === 1 ? '' : 's'}</span>` : ''}
        </div>` : ''}
        <button type="button" class="mx-outline mx-outline--block yc-home-open" data-yc-open="1">Open Your Coach</button>
      </section>`;
  }

  // Settings › Your Coach, scrolled to a part of it (ycNotes, ycVideos).
  function openYourCoach(anchorId) {
    if (typeof root.showTab === 'function') root.showTab('settingsTab');
    const go = () => {
      const section = doc.getElementById('yourCoachSection');
      if (!section || section.hidden) return;
      const target = (anchorId && doc.getElementById(anchorId)) || section;
      target.scrollIntoView({ block: 'start' });
    };
    // Opening Settings starts a refresh; scroll once it has drawn.
    Promise.resolve(inflight).catch(() => {}).then(() => setTimeout(go, 120));
  }

  // Opening Settings counts as having seen what's in Your Coach. Wait a
  // moment so the "New" markers are visible before Home's count clears.
  let seenTimer = null;
  function markSeenSoon() {
    clearTimeout(seenTimer);
    seenTimer = setTimeout(() => {
      const tab = doc.getElementById('settingsTab');
      const visible = tab && (tab.classList.contains('active') || tab.style.display === 'block' || tab.offsetParent !== null);
      if (!visible || !state.loadedAt) return;
      root.localStorage.setItem(seenKey(), String(Date.now()));
      renderHome();
    }, 4000);
  }

  // Cheap enough to call from Home renders: only fetches when the last load
  // is older than maxAgeMs.
  function refreshYourCoach(maxAgeMs) {
    if (state.loadedAt && Date.now() - state.loadedAt < (maxAgeMs == null ? 60000 : maxAgeMs)) { renderHome(); return Promise.resolve(); }
    return renderYourCoachSection();
  }

  async function renderYourCoachSection() {
    const section = doc.getElementById('yourCoachSection');
    if (!section) return;
    if (!root.localStorage.getItem('token')) { section.hidden = true; section.innerHTML = ''; renderHome(); return; }
    // One fetch at a time; a call made mid-fetch (say, right after Accept)
    // waits for it and then fetches again so it sees the latest state.
    if (inflight) return inflight.then(() => renderYourCoachSection());
    inflight = (async () => {
      const ok = await load();
      // Keep showing what we already have if a refresh fails.
      if (!ok) { if (!loadedOnce) renderFailed(); return; }
      loadedOnce = true;
      render();
      renderHome();
      pushShare();
    })().finally(() => { inflight = null; });
    return inflight;
  }
  let inflight = null;
  let loadedOnce = false;

  // A new pending invite in the bell that Settings doesn't know about yet:
  // re-fetch so Your Coach shows it without a restart.
  function onNotificationsChanged(e) {
    const items = (e && e.detail && e.detail.items) || [];
    const known = new Set(state.invites.map(i => String(i.coachUsername).toLowerCase()));
    const fresh = items.some(n => n && n.type === 'coach_invite' && n.data && n.data.status === 'pending'
      && !known.has(String(n.data.coach || n.actor || '').toLowerCase()));
    if (fresh) renderYourCoachSection();
  }

  // Accept a coach's invite. Shared by the Accept button here and the one in
  // the notifications sheet (src/js/notifications.js).
  async function acceptCoachInvite(coachUsername) {
    await api$('POST', '/api/coach/clients/accept', { coachUsername });
    await refreshAfterLink();
  }

  // Just linked, by accepting an invite or a connect link (coach-connect.js).
  async function refreshAfterLink() {
    root.localStorage.setItem(linkKey(), 'true');
    await renderYourCoachSection();
    pushShare({ force: true });
    if (root.Notifications) root.Notifications.refresh().catch(() => {});
  }

  async function sendFormCheck(btn) {
    const val = id => ((doc.getElementById(id) || {}).value || '').trim();
    const body = { exercise: val('ycFcExercise'), videoUrl: val('ycFcUrl'), note: val('ycFcNote') };
    if (!body.exercise) { toast('Say which exercise this is.', 'error'); return; }
    if (!/^https?:\/\//i.test(body.videoUrl)) { toast('Paste the full video link (starting with https://).', 'error'); return; }
    const pick = doc.getElementById('ycFcCoach');
    if (pick) body.coachUid = pick.value;
    btn.disabled = true;
    try {
      const data = await api$('POST', '/api/client/form-checks', body);
      state.formChecks.unshift(data.formCheck);
      ['ycFcExercise', 'ycFcUrl', 'ycFcNote'].forEach(id => { const el = doc.getElementById(id); if (el) el.value = ''; });
      render();
      toast('Sent to your coach.', 'success');
    } catch (err) {
      btn.disabled = false;
      toast(err.status ? err.message : 'Could not send. Check your connection and try again.', 'error');
    }
  }

  async function removeFormCheck(id) {
    try {
      await api$('DELETE', `/api/client/form-checks/${encodeURIComponent(id)}`);
      state.formChecks = state.formChecks.filter(f => f.id !== id);
      render();
    } catch (err) {
      toast(err.status ? err.message : 'Could not remove it. Try again.', 'error');
    }
  }

  async function sendReply(btn) {
    const input = doc.getElementById('ycReplyText');
    const text = input ? input.value.trim() : '';
    if (!text) { if (input) input.focus(); return; }
    const pick = doc.getElementById('ycReplyCoach');
    btn.disabled = true;
    try {
      const data = await api$('POST', '/api/client/messages', pick ? { text, coachUid: pick.value } : { text });
      state.replies.push(data.message);
      input.value = '';
      render();
      toast('Sent to your coach.', 'success');
    } catch (err) {
      btn.disabled = false;
      toast(err.status ? err.message : 'Could not send. Check your connection and try again.', 'error');
    }
  }

  async function onClick(e) {
    const t = e.target.closest('[data-yc-accept],[data-yc-leave],[data-yc-import],[data-yc-plan-start],[data-yc-macros],[data-yc-open-macros],[data-yc-share],[data-yc-log-share],[data-yc-video],[data-yc-refresh],[data-yc-open],[data-yc-plan],[data-yc-more],[data-yc-send],[data-yc-fc-send],[data-yc-fc-remove]');
    if (!t) return;

    if (t.dataset.ycSend) { sendReply(t); return; }
    if (t.dataset.ycFcSend) { sendFormCheck(t); return; }
    if (t.dataset.ycFcRemove) { removeFormCheck(t.dataset.ycFcRemove); return; }

    if (t.dataset.ycOpen) { openYourCoach(t.dataset.ycOpen === '1' ? '' : t.dataset.ycOpen); return; }

    if (t.dataset.ycMore) { showAllNotes = true; render(); return; }

    if (t.dataset.ycPlan) {
      if (typeof root.showTab === 'function') root.showTab('programTab');
      if (typeof root.showProgramView === 'function') root.showProgramView('plan');
      return;
    }

    if (t.dataset.ycRefresh) {
      t.disabled = true;
      await renderYourCoachSection();
      t.disabled = false;
      return;
    }

    if (t.dataset.ycVideo) {
      const v = state.videos.find(x => x.id === t.dataset.ycVideo);
      if (v && root.CoachVideos) root.CoachVideos.openPlayer(v);
      return;
    }

    if (t.dataset.ycAccept) {
      t.disabled = true;
      try {
        await acceptCoachInvite(t.dataset.ycAccept);
        toast(`You're now coached by ${t.dataset.ycAccept}.`);
      } catch (err) { toast(err.message || 'Could not accept the invite.', 'error'); t.disabled = false; }
      return;
    }

    if (t.dataset.ycLeave) {
      const name = t.dataset.ycName || 'this coach';
      const pending = t.dataset.ycPending === '1';
      const ok = await root.showConfirm(pending
        ? `Decline ${name}'s invite?`
        : `Stop being coached by ${name}? They'll lose access to everything you've shared, and their program and notes stay with you.`,
        { danger: !pending, confirmText: pending ? 'Decline' : 'Leave' });
      if (!ok) return;
      try {
        await api$('DELETE', `/api/client/coaches/${encodeURIComponent(t.dataset.ycLeave)}`);
        toast(pending ? 'Invite declined.' : `You've left ${name}.`);
        renderYourCoachSection();
        if (root.Notifications) root.Notifications.refresh().catch(() => {});
      } catch (err) { toast(err.message || 'Something went wrong. Try again.', 'error'); }
      return;
    }

    if (t.dataset.ycPlanStart) {
      await startCoachPlanProgram(t.dataset.ycPlanStart);
      return;
    }

    if (t.dataset.ycImport) {
      await startCoachProgram(t.dataset.ycImport);
      return;
    }

    if (t.dataset.ycOpenMacros) {
      if (typeof root.showTab === 'function') root.showTab('macroTab');
      return;
    }

    if (t.dataset.ycMacros) {
      const asn = state.assignments.find(a => a.coachUid === t.dataset.ycMacros);
      const m = asn && asn.macroTargets;
      if (!m) return;
      const ok = await root.showConfirm(`Replace your macro targets with ${m.calories} kcal · ${m.protein}P / ${m.carbs}C / ${m.fat}F?`, { confirmText: 'Apply' });
      if (!ok) return;
      const target = { calories: m.calories, protein: m.protein, fat: m.fat, carbs: m.carbs };
      // Same path as saving targets in the Macros tab: server first, then
      // local storage + on-screen refresh.
      if (typeof root.saveMacroTargetsToBackend === 'function') await root.saveMacroTargetsToBackend(user(), target);
      if (typeof root.saveMacroTargetsToTop === 'function') root.saveMacroTargetsToTop(target);
      else root.localStorage.setItem(`macroTargets_${user()}`, JSON.stringify(target));
      toast('Macro targets updated.');
      return;
    }

    if (t.dataset.ycLogShare) {
      const buttons = [...t.parentElement.querySelectorAll('button')];
      buttons.forEach(b => { b.disabled = true; });
      if (!await answerCoachWorkoutLogShare(t.dataset.ycLogShare === 'yes')) buttons.forEach(b => { b.disabled = false; });
      return;
    }

    if (t.dataset.ycShare) {
      const key = t.dataset.ycShare;
      const next = !(state.sharing && state.sharing[key]);
      t.setAttribute('aria-checked', String(next));
      try {
        const data = await api$('PUT', '/api/client/coach-sharing', { [key]: next });
        state.sharing = data.sharing;
        if (data.decided) state.decided = data.decided;
        // Full workouts depends on Workouts and Workout notes on both, and Home may still be asking.
        if (key === 'workouts' || key === 'workoutLogs') render();
        if (key === 'workouts' || key === 'workoutLogs' || key === 'activity') renderHome();
        // Photos (or check-ins) off deletes the photos on the server, so the
        // next yes sends them all again.
        if (!next && (key === 'photos' || key === 'checkIns')) root.localStorage.removeItem(photoSentKey());
        doc.dispatchEvent(new CustomEvent('pc:coach-sharing-changed'));
        if (next) pushShare({ force: true });
      } catch (err) {
        t.setAttribute('aria-checked', String(!next));
        toast(err.message || 'Could not update sharing.', 'error');
      }
    }
  }

  function init() {
    doc.getElementById('yourCoachSection')?.addEventListener('click', onClick);
    doc.getElementById('yourCoachHomeCard')?.addEventListener('click', onClick);
    hookCheckInSaves();
    renderYourCoachSection();
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'hidden') pushShare();
      else renderYourCoachSection();
    });
    doc.addEventListener('pc:notifications-changed', onNotificationsChanged);
    // Photos that failed to send offline go on the next share; nudge one
    // when the connection comes back.
    root.addEventListener('online', () => pushShare({ force: true }));
  }

  root.renderYourCoachSection = renderYourCoachSection;
  root.refreshYourCoach = refreshYourCoach;
  root.coachProgramsToStart = coachProgramsToStart;
  root.startCoachProgram = startCoachProgram;
  root.startCoachPlanProgram = startCoachPlanProgram;
  root.openYourCoach = openYourCoach;
  root.markYourCoachSeen = markSeenSoon;
  root.acceptCoachInvite = acceptCoachInvite;
  root.refreshYourCoachAfterLink = refreshAfterLink;
  root.pushCoachShare = pushShare;
  root.coachCheckInQuestions = coachCheckInQuestions;
  root.coachWorkoutSharing = coachWorkoutSharing;
  root.setCoachWorkoutNotes = setCoachWorkoutNotes;
  root.coachFoodLogAsk = coachFoodLogAsk;
  root.activeCoachName = activeCoachName;
  root.coachPhotoSharing = photoSharingStatus;
  root.askCoachPhotoSharing = askPhotoSharingOnce;
  root.answerCoachPhotoSharing = answerPhotoSharing;
  root.pushCoachCheckInPhotos = pushCheckInPhotos;
  root.answerCoachFoodLogShare = answerCoachFoodLogShare;
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : null);
