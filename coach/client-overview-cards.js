/* Client file → Overview: Program and Nutrition at a glance, so a check-in
 * call can be run from one page (this week's training days and the week's
 * nutrition targets next to how the client actually ate).
 *
 * Uses coach.js globals: escapeHtml, ic, cardHead, meter, complianceTone,
 * shortDate, fmt, clientProgramWeek, programWeekPreview, _programs,
 * _foodLogCache, MACRO_DAY_TYPES, macroKcal, stat, ADHERENCE; and from
 * nutrition-plans.js: _nutritionPlans, npToday.
 */
(function () {
  'use strict';

  const todayIso = () => (typeof npToday === 'function' ? npToday() : new Date().toISOString().slice(0, 10));
  const linkBtn = (label, tab) => '<button type="button" class="bulk-action-btn bulk-action-btn--ghost ov-link" onclick="switchDetailTab(\'' + tab + '\')">' + label + '</button>';
  const row = (label, value) => '<div class="ov-kv"><span>' + label + '</span><b>' + value + '</b></div>';

  // ── Program ────────────────────────────────────────────────────────────
  function programCard(c) {
    const M = window.ProgramModel;
    const current = (typeof _programs !== 'undefined' ? _programs : []).find(p => p.id === c.currentProgramId);
    const p = current && M ? M.readProgram(current) : null;
    if (!p) {
      const body = c.currentProgram
        ? '<p class="ws-empty-note">' + escapeHtml(c.currentProgram) + (c.currentProgramId ? ' (loading or no longer in your library)' : '') + '</p>'
        : c.activeProgramName
          ? '<p class="ws-empty-note">Not on one of your programs. Following their own: ' + escapeHtml(c.activeProgramName) + '.</p>'
          : '<p class="ws-empty-note">No program assigned.</p>';
      return '<div class="d-card">' + cardHead('Program') + body + '<div class="ov-actions">' + linkBtn('Assign a program', 'program') + '</div></div>';
    }
    const s = M.stats(p);
    const week = clientProgramWeek(c, current);
    const onBreak = M.isBreak && M.isBreak(p, week);
    const following = !c.activeProgramName || c.activeProgramName === c.currentProgram;
    const chip = '<span class="ca-chip ca-chip--green">Week ' + week + ' of ' + s.weekCount + '</span>';

    const meta = [
      c.activeProgramStartDate ? row('Started', escapeHtml(shortDate(c.activeProgramStartDate))) : '',
      row('Days a week', s.weekdays && s.weekdays.length ? s.weekdays.length : Math.round(s.dayCount / Math.max(1, s.weekCount))),
      c.compliancePercent != null ? row('Compliance', c.compliancePercent + '%' + meter(c.compliancePercent, complianceTone(c.compliancePercent))) : '',
    ].join('');

    const next = week < s.weekCount ? week + 1 : null;
    const nextLine = next
      ? (M.isBreak && M.isBreak(p, next) ? 'Next week: week off.' : 'Next week: week ' + next + '.')
      : 'This is the last week of the program.';

    return '<div class="d-card ov-program">' + cardHead('Program', null, null, chip)
      + '<p class="ov-name"><strong>' + escapeHtml(current.name || 'Program') + '</strong></p>'
      + (following ? '' : '<p class="ws-empty-note">Client is currently following: ' + escapeHtml(c.activeProgramName) + '</p>')
      + '<div class="ov-kvs">' + meta + '</div>'
      + '<div class="ov-sub">This week</div>'
      + (onBreak ? '<p class="ws-empty-note">Planned week off.</p>' : (programWeekPreview(current, week) || '<p class="ws-empty-note">No days in this week.</p>'))
      + '<p class="ws-empty-note">' + nextLine + '</p>'
      + '<div class="ov-actions">' + linkBtn('Open program', 'program') + '</div></div>';
  }

  // ── Nutrition ──────────────────────────────────────────────────────────
  // The client's plan week for today, worked out from the library plan the
  // way the server builds the snapshot it sent them.
  function planWeeks(c) {
    const np = c.nutritionPlan;
    const NPM = window.NutritionPlanModel;
    const lib = typeof _nutritionPlans !== 'undefined' && _nutritionPlans ? _nutritionPlans : null;
    const plan = np && lib ? lib.find(x => x.id === np.planId) : null;
    if (!plan || !NPM) return null;
    try {
      const snap = NPM.toSnapshot(plan, np.startDate);
      const today = todayIso();
      const now = NPM.weekFor(snap, today);
      const idx = now ? snap.weeks.indexOf(now) : -1;
      return { snap, now, next: idx >= 0 ? snap.weeks[idx + 1] || null : null, before: today < snap.startDate };
    } catch {
      return null;
    }
  }

  function targetsLine(w) {
    if (!w || w.logOnly || w.kcal == null) return 'Log only (no targets)';
    return w.kcal + ' kcal · ' + w.protein + 'P / ' + w.carbs + 'C / ' + w.fat + 'F';
  }

  function intakeBlock(c) {
    const cached = typeof _foodLogCache !== 'undefined' ? _foodLogCache[c.id] : null;
    if (!cached) return '<div class="ov-sub">Food log</div><p class="ws-empty-note">Loading…</p>';
    if (cached.code) {
      return '<div class="ov-sub">Food log</div><p class="ws-empty-note">'
        + (cached.code === 'coach.nutrition_not_shared' ? 'Not shared with you (Settings → Your Coach → Food log in their app).' : escapeHtml(cached.message || 'Could not load.')) + '</p>';
    }
    const n = cached.nutrition || {};
    const s7 = n.last7 || {}, s28 = n.last28 || {};
    const avg = s7.average || {};
    const vs = s7.vsTargetPercent || {};
    const pct = k => (vs[k] == null ? '' : ' <small>' + (vs[k] > 0 ? '+' : '') + vs[k] + '%</small>');
    const [adhLabel, adhCls] = (typeof ADHERENCE !== 'undefined' && ADHERENCE[s28.adherence]) || ['No data', ''];
    return '<div class="ov-sub">Food log · last 7 days <span class="fl-adh ' + adhCls + '">' + escapeHtml(adhLabel) + '</span></div>'
      + '<div class="ov-kvs">'
      + row('Days logged', (s7.daysLogged ?? 0) + '/' + (s7.days ?? 7))
      + row('Avg calories', avg.kcal == null ? '—' : fmt(avg.kcal) + pct('kcal'))
      + row('Avg protein', avg.protein == null ? '—' : fmt(avg.protein) + 'g' + pct('protein'))
      + (s28.onTargetDays != null ? row('On target (28d)', s28.onTargetDays + '/' + s28.daysLogged) : '')
      + '</div>';
  }

  function nutritionCard(c) {
    const np = c.nutritionPlan;
    let head = cardHead('Nutrition');
    let body = '';
    if (np) {
      const pw = planWeeks(c);
      const days = Math.floor((Date.parse(todayIso() + 'T00:00:00Z') - Date.parse(np.startDate + 'T00:00:00Z')) / 86400000);
      const weekNo = days < 0 ? null : Math.floor(days / 7) + 1;
      const finished = weekNo != null && weekNo > np.weekCount;
      head = cardHead('Nutrition', null, null, '<span class="ca-chip ca-chip--green">'
        + (weekNo == null ? 'Starts ' + escapeHtml(shortDate(np.startDate)) : finished ? 'Finished' : 'Week ' + weekNo + ' of ' + np.weekCount) + '</span>');
      body = '<p class="ov-name"><strong>' + escapeHtml(np.name || 'Nutrition plan') + '</strong></p>';
      if (pw && pw.now) {
        const w = pw.now;
        body += '<div class="ov-kvs">'
          + row('Phase', '<span class="ov-dot" style="background:' + escapeHtml(w.color || 'var(--text-sec)') + '"></span>' + escapeHtml(w.phase || '—'))
          + row('Targets', escapeHtml(targetsLine(w)))
          + (w.goal ? row('Weight goal', escapeHtml(w.goal)) : '')
          + (w.block ? row('Program block', escapeHtml(w.block)) : '')
          + '</div>'
          + (w.note ? '<p class="checkin-client-quote">' + escapeHtml(w.note) + '</p>' : '');
        if (pw.next) {
          const n = pw.next;
          const changed = n.phase !== w.phase || n.kcal !== w.kcal;
          body += '<p class="ws-empty-note">Next week: ' + (changed ? escapeHtml((n.phase !== w.phase ? n.phase + ' · ' : '') + targetsLine(n)) : 'same targets') + '.</p>';
        } else if (!finished) {
          body += '<p class="ws-empty-note">This is the last week of the plan.</p>';
        }
      } else if (pw && pw.before && pw.snap.weeks[0]) {
        body += '<div class="ov-kvs">' + row('Week 1', escapeHtml(pw.snap.weeks[0].phase + ' · ' + targetsLine(pw.snap.weeks[0]))) + '</div>';
      } else if (!pw && !finished) {
        body += '<p class="ws-empty-note">Loading this week’s targets…</p>';
      }
    } else {
      const m = c.macroTargets || {};
      if (c.macroPlan?.days) {
        body = '<div class="ov-kvs">' + MACRO_DAY_TYPES.filter(t => c.macroPlan.days[t.key]).map(t => {
          const dd = c.macroPlan.days[t.key];
          return row(escapeHtml(t.label), macroKcal(dd.protein, dd.carbs, dd.fat) + ' kcal · ' + dd.protein + 'P / ' + dd.carbs + 'C / ' + dd.fat + 'F');
        }).join('') + '</div>';
      } else if (m.calories) {
        body = '<div class="ov-kvs">' + row('Targets', m.calories + ' kcal · ' + m.protein + 'P / ' + m.carbs + 'C / ' + m.fat + 'F') + '</div>';
      } else {
        body = '<p class="ws-empty-note">No targets or plan sent yet.</p>';
      }
    }
    return '<div class="d-card ov-nutrition">' + head + body + intakeBlock(c)
      + '<div class="ov-actions">' + linkBtn('Open nutrition', 'nutrition') + '</div></div>';
  }

  // One line each for program, nutrition, bodyweight and food log, saved with
  // a check-in record so it shows what the plan was at the time.
  function summary(c) {
    const out = {};
    const M = window.ProgramModel;
    const current = (typeof _programs !== 'undefined' ? _programs : []).find(p => p.id === c.currentProgramId);
    const p = current && M ? M.readProgram(current) : null;
    if (p) out.program = (current.name || 'Program') + ' · week ' + clientProgramWeek(c, current) + ' of ' + M.stats(p).weekCount;
    else if (c.activeProgramName || c.currentProgram) out.program = c.activeProgramName || c.currentProgram;

    const pw = c.nutritionPlan ? planWeeks(c) : null;
    if (pw && pw.now) {
      const i = pw.snap.weeks.indexOf(pw.now) + 1;
      out.nutrition = (pw.now.phase || 'Plan') + ' · week ' + i + ' of ' + pw.snap.weeks.length + ' · ' + targetsLine(pw.now);
    } else if (c.macroTargets && c.macroTargets.calories) {
      const m = c.macroTargets;
      out.nutrition = m.calories + ' kcal · ' + m.protein + 'P / ' + m.carbs + 'C / ' + m.fat + 'F';
    }
    if (c.currentBodyweight != null) {
      out.bodyweight = c.currentBodyweight + ' kg' + (c.weeklyWeightChangePercent != null ? ' · ' + (c.weeklyWeightChangePercent > 0 ? '+' : '') + c.weeklyWeightChangePercent.toFixed(2) + '%/wk' : '');
    }
    const cached = typeof _foodLogCache !== 'undefined' ? _foodLogCache[c.id] : null;
    const s7 = cached && cached.nutrition && cached.nutrition.last7;
    if (s7) out.food = s7.daysLogged + '/' + s7.days + ' days logged' + (s7.average && s7.average.kcal != null ? ' · avg ' + Math.round(s7.average.kcal) + ' kcal' : '')
      + (s7.average && s7.average.protein != null ? ' · ' + Math.round(s7.average.protein) + 'g protein' : '');
    return out;
  }

  window.ClientOverviewCards = { programCard, nutritionCard, summary };
})();
