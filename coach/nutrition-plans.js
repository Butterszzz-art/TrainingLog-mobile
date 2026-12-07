/* Coach dashboard: Nutrition plans (Nutrition → Plans).
 *
 * Week-by-week nutrition plans, built like a coach's spreadsheet
 * (src/js/nutrition-plan-model.js): inputs (body weight, maintenance, fat per
 * kg), phase types that turn those into kcal, protein, fat, carbs and a
 * weight-change goal, one row per week (phase, overrides, program block,
 * note) and the adjustment rules to follow along the way.
 *
 * Plans live in the coach's library (/api/coach/nutrition-plans) with or
 * without a client: start one for someone who hasn't got the app yet, label
 * who it's for (or link a prospect), and send it once they're on your roster.
 * Sending gives the client a dated copy; their Macros tab follows it week by
 * week. Saving an assigned plan updates the client's copy too.
 *
 * Uses coach.js globals: coachJson, escapeHtml, _clients, _leads, railNavGo,
 * selectClient. */

const NPM = () => window.NutritionPlanModel;
let _nutritionPlans = null;     // library list
let _np = null;                 // { plan, id, dirty, message, push, assign: { clientUid, startDate, note } }
let _npFilter = 'all';

const npError = err => (err && err.message === 'Failed to fetch' ? 'Connection error. Try again.' : (err && err.message) || 'Something went wrong. Try again.');
const npNewId = name => 'np_' + (String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'plan') + '-' + Math.random().toString(36).slice(2, 6);
const npDay = (iso, opts) => (iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, Object.assign({ day: 'numeric', month: 'short', timeZone: 'UTC' }, opts || {})) : '');
const npToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const npVal = v => (v == null ? '' : String(v));

function npCount() {
  const el = document.getElementById('railCountNutritionPlans');
  if (el) el.textContent = (_nutritionPlans || []).length;
}

async function loadNutritionPlans(force) {
  if (!_nutritionPlans || force) {
    try { _nutritionPlans = (await coachJson('/api/coach/nutrition-plans')).plans || []; } catch (err) { if (!_nutritionPlans) throw err; }
  }
  npCount();
  return _nutritionPlans;
}

function npClientName(uid) {
  const c = (typeof _clients !== 'undefined' ? _clients : []).find(x => x.id === uid);
  return c ? (c.clientName || 'Client') : '';
}

function npForLabel(p) {
  if (p.clientUid) return 'Assigned to ' + (npClientName(p.clientUid) || p.clientName || 'a client');
  const lead = p.leadId && typeof _leads !== 'undefined' ? _leads.find(l => l.id === p.leadId) : null;
  const who = p.forName || (lead && lead.naam) || '';
  return who ? 'For ' + who + ' · not assigned' : 'Not assigned';
}

// ── List ────────────────────────────────────────────────────────────────
async function renderNutritionPlansPage(message) {
  const el = document.getElementById('npList');
  if (!el) return;
  try { await loadNutritionPlans(); } catch (err) { el.innerHTML = '<p class="ws-empty-note">' + escapeHtml(npError(err)) + '</p>'; return; }
  const list = _nutritionPlans.filter(p => _npFilter === 'all' || (_npFilter === 'assigned' ? !!p.clientUid : !p.clientUid));
  document.querySelectorAll('[data-np-filter]').forEach(b => b.classList.toggle('is-active', b.dataset.npFilter === _npFilter));
  el.innerHTML = (message ? '<p class="ws-empty-note">' + escapeHtml(message) + '</p>' : '')
    + (list.length ? list.map(p => {
      const weeks = (p.weeks || []).length;
      const stale = p.clientUid && p.pushedAt && p.updatedAt && p.updatedAt > p.pushedAt;
      return '<div role="button" tabindex="0" class="client-row' + (_np && _np.id === p.id ? ' active' : '') + '" onclick="openNutritionPlan(\'' + escapeHtml(p.id) + '\')">'
        + '<div class="np-dot" style="background:' + escapeHtml(((p.phases || [])[0] || {}).color || '#7c8a99') + '"></div>'
        + '<div class="client-info"><div class="client-name">' + escapeHtml(p.name) + '</div>'
        + '<div class="msg-preview">' + escapeHtml(npForLabel(p) + ' · ' + weeks + ' wk' + (stale ? ' · changes not sent' : '')) + '</div></div></div>';
    }).join('')
      : '<p class="ws-empty-note">' + (_nutritionPlans.length ? 'No plans here.' : 'No nutrition plans yet. Start a new one, or from the example (recomp → maintenance → surplus) and change it.') + '</p>');
}

function filterNutritionPlans(f) {
  _npFilter = f;
  renderNutritionPlansPage();
}

function npConfirmLeave() {
  return !(_np && _np.dirty) || confirm('You have unsaved changes to "' + _np.plan.name + '". Discard them?');
}

function newNutritionPlan(fromExample) {
  if (!npConfirmLeave()) return;
  const plan = fromExample ? NPM().example() : NPM().blank('New nutrition plan');
  _np = { plan, id: null, dirty: true, message: fromExample ? 'Example loaded. Change the inputs, phases and weeks, then save.' : 'New plan. Set the inputs, then fill in the weeks.', push: true, assign: null };
  renderNutritionPlansPage();
  renderNutritionPlanEditor();
  document.querySelector('#npEditor [data-np="name"]')?.select();
}

function openNutritionPlan(id) {
  if (_np && _np.id === id) return;
  if (!npConfirmLeave()) return;
  const stored = (_nutritionPlans || []).find(p => p.id === id);
  if (!stored) return;
  _np = { plan: NPM().normalize(JSON.parse(JSON.stringify(stored))), id, dirty: false, message: '', push: true, assign: null };
  _np.plan.id = id;
  renderNutritionPlansPage();
  renderNutritionPlanEditor();
}

/** Opens the plan a client follows (from the client's Nutrition tab). */
async function openClientNutritionPlan(planId) {
  railNavGo('nutritionplans');
  await loadNutritionPlans(true).catch(() => {});
  openNutritionPlan(planId);
}

// ── Editor ──────────────────────────────────────────────────────────────
function npTimeline(plan) {
  const runs = NPM().phaseRuns(plan);
  const total = plan.weeks.length || 1;
  const start = plan.clientUid ? plan.startDate : '';
  let todayWeek = 0;
  if (start) {
    const days = Math.floor((Date.parse(npToday() + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);
    if (days >= 0 && days < total * 7) todayWeek = Math.floor(days / 7) + 1;
  }
  return '<div class="np-bar" aria-hidden="true">' + runs.map(r =>
    '<span class="np-seg" style="flex:' + r.weeks + ';background:' + escapeHtml(r.color) + '" title="' + escapeHtml(r.phase + ': week ' + r.from + (r.to > r.from ? '–' + r.to : '')) + '">'
    + escapeHtml(r.weeks >= 2 || total <= 8 ? r.phase : '') + '</span>').join('')
    + (todayWeek ? '<span class="np-today" style="left:' + (((todayWeek - 0.5) / total) * 100) + '%" title="This week"></span>' : '') + '</div>'
    + '<div class="np-bar-ends"><span>Week 1' + (start ? ' · ' + escapeHtml(npDay(start)) : '') + '</span><span>Week ' + total + (start ? ' · ' + escapeHtml(npDay(NPM().addDays(start, total * 7 - 1))) : '') + '</span></div>';
}

function npPhaseRow(ph, i, count) {
  const sel = (name, value, options) => '<select class="pb-in" data-np-ph="' + name + '">' + options.map(([v, l]) => '<option value="' + v + '"' + (v === value ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  const kcalValue = ph.kcalMode === 'log' ? '' : '<input class="pb-in pb-in--num np-in--kcal" type="number" step="10" data-np-ph="kcalValue" value="' + npVal(ph.kcalValue) + '" aria-label="kcal">';
  let goal = '';
  if (ph.goalMode === 'range') {
    goal = '<span class="pb-range"><input class="pb-in pb-in--num" type="number" step="0.05" data-np-ph="goalMin" value="' + npVal(ph.goalMin) + '" aria-label="From % per week"><span>to</span>'
      + '<input class="pb-in pb-in--num" type="number" step="0.05" data-np-ph="goalMax" value="' + npVal(ph.goalMax) + '" aria-label="To % per week"><span>% BW/wk</span></span>';
  } else if (ph.goalMode === 'stable') {
    goal = '<span class="pb-range"><span>±</span><input class="pb-in pb-in--num" type="number" step="0.05" min="0" data-np-ph="goalTolerance" value="' + npVal(ph.goalTolerance) + '" aria-label="Tolerance kg"><span>kg/wk</span></span>';
  } else if (ph.goalMode === 'text') {
    goal = '<input class="pb-in" data-np-ph="goalText" maxlength="80" value="' + escapeHtml(ph.goalText) + '" placeholder="e.g. Hold stage weight" aria-label="Goal">';
  }
  return '<tr data-np-phase="' + i + '">'
    + '<td><input class="np-color" type="color" data-np-ph="color" value="' + escapeHtml(ph.color) + '" aria-label="Colour"></td>'
    + '<td><input class="pb-in np-in--phase" data-np-ph="name" maxlength="40" value="' + escapeHtml(ph.name) + '" aria-label="Phase name"></td>'
    + '<td class="np-nowrap">' + sel('kcalMode', ph.kcalMode, [['log', 'Log only'], ['offset', 'Maintenance ±'], ['fixed', 'Fixed kcal']]) + ' ' + kcalValue + '</td>'
    + '<td><input class="pb-in pb-in--num" type="number" step="0.1" min="0" data-np-ph="proteinPerKg" value="' + npVal(ph.proteinPerKg) + '" aria-label="Protein g per kg"></td>'
    + '<td><input class="pb-in pb-in--num" type="number" step="0.1" min="0" data-np-ph="fatPerKg" value="' + npVal(ph.fatPerKg) + '" placeholder="' + npVal(_np.plan.settings.fatPerKg) + '" aria-label="Fat g per kg"></td>'
    + '<td class="np-nowrap">' + (ph.kcalMode === 'log' ? '<span class="np-derived">—</span>'
      : '<input class="pb-in pb-in--num" type="number" step="25" min="0" data-np-ph="restKcalLess" value="' + npVal(ph.restKcalLess || '') + '" placeholder="0" aria-label="Rest days kcal less"> <span class="np-derived">kcal less</span>') + '</td>'
    + '<td class="np-nowrap">' + sel('goalMode', ph.goalMode, [['measure', 'Measure trend'], ['stable', 'Stable'], ['range', 'Change'], ['text', 'Own text']]) + ' ' + goal + '</td>'
    + '<td><button type="button" class="pb-icon" data-np-act="del-phase" aria-label="Remove phase"' + (count <= 1 ? ' disabled' : '') + '>✕</button></td></tr>';
}

// "2279 / 1879" kcal and "245 / 145" carbs for a split week; one number otherwise.
function npDayPair(r, key) {
  if (!r.training) return '—';
  return r.rest ? r.training[key] + ' / ' + r.rest[key] : String(r.training[key]);
}

function npWeekRow(w, r, i, count, start) {
  const phases = _np.plan.phases;
  const override = (key, computed, placeholder) => '<input class="pb-in pb-in--num' + (w[key] != null ? ' is-override' : '') + '" type="number" min="0" data-np-wk="' + key + '" value="' + npVal(w[key]) + '" placeholder="' + escapeHtml(placeholder != null ? placeholder : npVal(computed)) + '"'
    + ' title="' + (w[key] != null ? 'Typed for this week. Clear it to use the phase.' : 'From the phase. Type to change this week only.') + '" aria-label="' + key + ' week ' + (i + 1) + '">';
  return '<tr data-np-week="' + i + '" style="--np-c:' + escapeHtml(r.color) + '">'
    + '<td class="np-wk">' + (i + 1) + (start ? '<small>' + escapeHtml(npDay(NPM().addDays(start, i * 7))) + '</small>' : '') + '</td>'
    + '<td><select class="pb-in np-in--phase" data-np-wk="phaseId" aria-label="Phase week ' + (i + 1) + '">' + phases.map(ph => '<option value="' + escapeHtml(ph.id) + '"' + (ph.id === w.phaseId ? ' selected' : '') + '>' + escapeHtml(ph.name) + '</option>').join('') + '</select></td>'
    + '<td>' + override('bodyweightKg', r.bodyweightKg) + '</td>'
    + '<td>' + override('kcal', r.kcal, r.logOnly ? 'log' : null) + '</td>'
    + '<td>' + override('restKcalLess', r.restKcalLess, r.logOnly ? '—' : null) + '</td>'
    + '<td class="np-derived" data-np-out="days">' + npDayPair(r, 'kcal') + '</td>'
    + '<td>' + override('protein', r.protein) + '</td>'
    + '<td>' + override('fat', r.fat, r.logOnly ? '—' : null) + '</td>'
    + '<td class="np-derived" data-np-out="carbs">' + npDayPair(r, 'carbs') + '</td>'
    + '<td class="np-derived np-goal" data-np-out="goal">' + escapeHtml(r.goal) + '</td>'
    + '<td><input class="pb-in np-in--block" list="npBlocks" data-np-wk="block" maxlength="60" value="' + escapeHtml(w.block) + '" placeholder="Program block" aria-label="Program block week ' + (i + 1) + '"></td>'
    + '<td><input class="pb-in pb-in--notes" data-np-wk="note" maxlength="300" value="' + escapeHtml(w.note) + '" placeholder="Note for this week" aria-label="Note week ' + (i + 1) + '"></td>'
    + '<td class="pb-row-act"><button type="button" class="pb-icon" data-np-act="dup-week" title="Copy this week below" aria-label="Copy week">⧉</button>'
    + '<button type="button" class="pb-icon" data-np-act="del-week" aria-label="Remove week"' + (count <= 1 ? ' disabled' : '') + '>✕</button></td></tr>';
}

function npAssignBlock() {
  const p = _np.plan;
  const a = _np.assign || { clientUid: p.clientUid || '', startDate: p.startDate || NPM().nextMonday(npToday()), note: '' };
  _np.assign = a;
  const clients = (typeof _clients !== 'undefined' ? _clients : []).slice().sort((x, y) => String(x.clientName || '').localeCompare(String(y.clientName || '')));
  const options = '<option value="">Choose a client…</option>' + clients.map(c => '<option value="' + escapeHtml(c.id) + '"' + (c.id === a.clientUid ? ' selected' : '') + '>'
    + escapeHtml((c.clientName || 'Client') + (c.status === 'pending' ? ' (invite pending)' : '') + (c.nutritionPlan && c.nutritionPlan.planId !== _np.id ? ' · has a plan' : '')) + '</option>').join('');
  const assigned = !!p.clientUid;
  const stale = assigned && (_np.dirty || (p.pushedAt && p.updatedAt && p.updatedAt > p.pushedAt));
  return '<div class="np-assign">'
    + '<div class="ci-settings-label">' + (assigned ? 'Client' : 'Send to a client') + '</div>'
    + (assigned
      ? '<p class="np-assigned">Following this plan: <b>' + escapeHtml(npClientName(p.clientUid) || p.clientName || 'client') + '</b> since ' + escapeHtml(npDay(p.startDate, { year: 'numeric' }))
        + (p.pushedAt ? ' · last sent ' + escapeHtml(npDay(p.pushedAt.slice(0, 10))) : '') + (stale ? ' · <span class="np-stale">changes not sent yet</span>' : '') + '</p>'
      : '<p class="ws-empty-note">Not assigned. Keep building it before your client has the app; once they are on your roster (an accepted or pending invite), send it here.</p>')
    + '<div class="pb-weekmeta">'
    + '<label class="pb-meta pb-meta--grow">Client<select class="pb-in" data-np-as="clientUid">' + options + '</select></label>'
    + '<label class="pb-meta">Week 1 starts<input class="pb-in" type="date" data-np-as="startDate" value="' + escapeHtml(a.startDate) + '"></label>'
    + '<label class="pb-meta pb-meta--grow">Message (optional)<input class="pb-in" data-np-as="note" maxlength="500" value="' + escapeHtml(a.note) + '" placeholder="e.g. Log everything the first two weeks, no changes yet."></label>'
    + '</div>'
    + '<div class="ci-compose-row">'
    + (assigned ? '<button class="bulk-action-btn bulk-action-btn--ghost" data-np-act="unassign">Take off client</button>' : '')
    + '<button class="bulk-action-btn bulk-action-btn--brass" data-np-act="assign">' + (assigned && a.clientUid === p.clientUid ? 'Send again' : 'Save & send') + '</button>'
    + '</div>'
    + '<p class="ws-empty-note">Their Macros tab switches to each week’s kcal, protein, carbs and fat on its own. Log-only weeks keep their own targets while they log. They see the weekly goal and notes under Your Coach' + (p.shareRules ? ', and your rules' : '') + '.</p>'
    + '</div>';
}

function renderNutritionPlanEditor() {
  const el = document.getElementById('npEditor');
  if (!el) return;
  if (!_np) { el.innerHTML = '<p class="ws-empty-note">Pick a plan, or start a new one.</p>'; return; }
  const p = _np.plan;
  const rows = NPM().computeWeeks(p);
  const start = p.clientUid ? p.startDate : (_np.assign && _np.assign.startDate) || '';
  const blocks = [...new Set(p.weeks.map(w => w.block).filter(Boolean))];
  const leads = (typeof _leads !== 'undefined' ? _leads : []).filter(l => l.status !== 'dismissed');
  const problems = NPM().problems(p);
  el.innerHTML = '<div class="pod-row np-head">'
    + '<input class="pb-in pb-in--name" data-np="name" maxlength="80" value="' + escapeHtml(p.name) + '" aria-label="Plan name">'
    + '<span class="ws-panel-actions">'
    + (_np.id ? '<button class="bulk-action-btn bulk-action-btn--ghost" data-np-act="duplicate" title="A copy to use for another client">Duplicate</button>'
      + '<button class="bulk-action-btn bulk-action-btn--ghost" data-np-act="delete">Delete</button>' : '')
    + '<button class="bulk-action-btn bulk-action-btn--ghost" data-np-act="csv" title="Download the weeks as a spreadsheet (CSV)">Export</button>'
    + '</span></div>'
    + '<div class="pb-weekmeta">'
    + '<label class="pb-meta pb-meta--grow">For (before they have the app)<input class="pb-in" data-np="forName" maxlength="80" value="' + escapeHtml(p.forName) + '" placeholder="Name, or leave empty for a template"></label>'
    + (leads.length ? '<label class="pb-meta pb-meta--grow">Prospect<select class="pb-in" data-np="leadId"><option value="">None</option>'
      + leads.map(l => '<option value="' + escapeHtml(l.id) + '"' + (l.id === p.leadId ? ' selected' : '') + '>' + escapeHtml(l.naam || l.email || 'Unnamed') + '</option>').join('') + '</select></label>' : '')
    + '</div>'
    + '<div id="npBarSlot">' + npTimeline(p) + '</div>'

    + '<div class="ci-settings-label">Inputs</div>'
    + '<div class="pb-weekmeta">'
    + '<label class="pb-meta">Body weight (kg)<input class="pb-in pb-in--rest" type="number" step="0.1" data-np-set="bodyweightKg" value="' + npVal(p.settings.bodyweightKg) + '"></label>'
    + '<label class="pb-meta">Maintenance (kcal/day)<input class="pb-in pb-in--rest" type="number" step="10" data-np-set="maintenanceKcal" value="' + npVal(p.settings.maintenanceKcal) + '"></label>'
    + '<label class="pb-meta">Fat (g/kg)<input class="pb-in pb-in--rest" type="number" step="0.1" data-np-set="fatPerKg" value="' + npVal(p.settings.fatPerKg) + '"></label>'
    + '<label class="pb-meta pb-meta--grow">Plan notes (only you see these)<input class="pb-in" data-np="notes" maxlength="1000" value="' + escapeHtml(p.notes) + '" placeholder="e.g. Replace maintenance with the 2-week logged average at the end of week 2."></label>'
    + '</div>'
    + '<p class="ws-empty-note">Change body weight or maintenance here and every week follows. To change it from one week on, type a body weight in that week’s row.</p>'
    + '<div class="np-days"><span class="pb-meta">Training days</span>'
    + NPM().WEEKDAYS.map(d => '<button type="button" class="pb-tab' + (p.settings.trainingWeekdays.includes(d) ? ' is-active' : '') + '" data-np-act="day" data-day="' + d + '" aria-pressed="' + p.settings.trainingWeekdays.includes(d) + '">' + d.charAt(0).toUpperCase() + d.slice(1) + '</button>').join('')
    + '<label class="np-check"><input type="checkbox" data-np="clientPicksDays"' + (p.settings.clientPicksDays ? ' checked' : '') + '> The client picks their own training days</label></div>'
    + '<p class="ws-empty-note">Used when a phase or week gives rest days less: the week’s kcal is the daily average, training days get more and rest days less so the average holds (only carbs move). '
    + (p.settings.clientPicksDays ? 'The client marks training days in their Macros tab; ' + NPM().trainingDayCount(p.settings) + ' a week is assumed for the averages.' : 'The client’s Macros tab follows these days.') + '</p>'

    + '<div class="ci-settings-label">Phases</div>'
    + '<div class="np-scroll"><table class="pb-table np-table np-table--phases"><thead><tr><th></th><th>Phase</th><th>kcal</th><th>Protein g/kg</th><th>Fat g/kg</th><th title="Rest days get this much less than training days; the weekly average stays the same">Rest days</th><th>Weight-change goal</th><th></th></tr></thead><tbody>'
    + p.phases.map((ph, i) => npPhaseRow(ph, i, p.phases.length)).join('') + '</tbody></table></div>'
    + '<button type="button" class="pb-link" data-np-act="add-phase"' + (p.phases.length >= NPM().MAX_PHASES ? ' disabled' : '') + '>+ Add phase</button>'

    + '<div class="ci-settings-label">Weeks</div>'
    + '<div class="np-scroll"><table class="pb-table np-table np-table--weeks"><thead><tr><th>Wk</th><th>Phase</th><th>BW kg</th><th title="Daily average over the week">kcal avg</th><th title="Rest days this much less than training days">Rest −</th><th>Train / rest kcal</th><th>Protein</th><th>Fat</th><th>Carbs</th><th>Weight goal</th><th>Program block</th><th>Note</th><th></th></tr></thead><tbody>'
    + p.weeks.map((w, i) => npWeekRow(w, rows[i], i, p.weeks.length, start)).join('') + '</tbody></table></div>'
    + '<datalist id="npBlocks">' + blocks.map(b => '<option value="' + escapeHtml(b) + '">').join('') + '</datalist>'
    + '<div class="np-addweeks"><span>Add</span><input class="pb-in pb-in--num" type="number" min="1" max="52" value="1" id="npAddCount" aria-label="Weeks to add"><span>week(s) of</span>'
    + '<select class="pb-in np-in--phase" id="npAddPhase" aria-label="Phase">' + p.phases.map(ph => '<option value="' + escapeHtml(ph.id) + '"' + (p.weeks.length && ph.id === p.weeks[p.weeks.length - 1].phaseId ? ' selected' : '') + '>' + escapeHtml(ph.name) + '</option>').join('') + '</select>'
    + '<button type="button" class="pb-link" data-np-act="add-weeks"' + (p.weeks.length >= NPM().MAX_WEEKS ? ' disabled' : '') + '>Add</button></div>'

    + '<div class="ci-settings-label">Rules</div>'
    + (p.rules.length ? '<div class="np-scroll"><table class="pb-table np-table np-table--rules"><thead><tr><th>When</th><th>Situation</th><th>Action</th><th></th></tr></thead><tbody>'
      + p.rules.map((r, i) => '<tr data-np-rule="' + i + '">'
        + '<td><input class="pb-in" data-np-ru="when" maxlength="60" value="' + escapeHtml(r.when) + '" placeholder="e.g. End of week 2" aria-label="When"></td>'
        + '<td><input class="pb-in pb-in--notes" data-np-ru="situation" maxlength="200" value="' + escapeHtml(r.situation) + '" placeholder="e.g. Losing faster than 0.5%/wk" aria-label="Situation"></td>'
        + '<td><input class="pb-in pb-in--notes" data-np-ru="action" maxlength="300" value="' + escapeHtml(r.action) + '" placeholder="e.g. Add 100-150 kcal/day" aria-label="Action"></td>'
        + '<td><button type="button" class="pb-icon" data-np-act="del-rule" aria-label="Remove rule">✕</button></td></tr>').join('') + '</tbody></table></div>'
      : '<p class="ws-empty-note">No rules yet. Rules are your if-this-then-that for the plan, e.g. "Surplus · No gain after 2 weeks · Add 100-150 kcal/day".</p>')
    + '<button type="button" class="pb-link" data-np-act="add-rule"' + (p.rules.length >= NPM().MAX_RULES ? ' disabled' : '') + '>+ Add rule</button>'
    + '<label class="np-check"><input type="checkbox" data-np="shareRules"' + (p.shareRules ? ' checked' : '') + '> Show the rules to the client</label>'

    + '<div class="ci-compose-row rm-foot"><span class="ci-compose-status" id="npStatus">' + escapeHtml(problems[0] || _np.message || (_np.dirty ? 'Unsaved changes.' : '')) + '</span>'
    + (p.clientUid ? '<label class="np-check"><input type="checkbox" data-np-push' + (_np.push ? ' checked' : '') + '> Also update ' + escapeHtml(npClientName(p.clientUid) || p.clientName || 'the client') + '’s app</label>' : '')
    + '<button class="bulk-action-btn" data-np-act="save">Save plan</button></div>'
    + npAssignBlock();
}

// Updates the derived cells and placeholders without a re-render, so typing keeps focus.
function npRefreshComputed() {
  const el = document.getElementById('npEditor');
  if (!el || !_np) return;
  const rows = NPM().computeWeeks(_np.plan);
  el.querySelectorAll('[data-np-week]').forEach(tr => {
    const r = rows[Number(tr.dataset.npWeek)];
    if (!r) return;
    tr.style.setProperty('--np-c', r.color);
    tr.querySelector('[data-np-out="carbs"]').textContent = npDayPair(r, 'carbs');
    tr.querySelector('[data-np-out="days"]').textContent = npDayPair(r, 'kcal');
    tr.querySelector('[data-np-out="goal"]').textContent = r.goal;
    const ph = { bodyweightKg: npVal(r.bodyweightKg), kcal: r.logOnly ? 'log' : npVal(r.kcal), protein: npVal(r.protein), fat: r.logOnly ? '—' : npVal(r.fat), restKcalLess: r.logOnly ? '—' : npVal(r.restKcalLess) };
    Object.keys(ph).forEach(k => { const i = tr.querySelector('[data-np-wk="' + k + '"]'); if (i) { i.placeholder = ph[k]; i.classList.toggle('is-override', i.value !== ''); } });
  });
  el.querySelectorAll('[data-np-ph="fatPerKg"]').forEach(i => { i.placeholder = npVal(_np.plan.settings.fatPerKg); });
  const bar = document.getElementById('npBarSlot');
  if (bar) bar.innerHTML = npTimeline(_np.plan);
  const status = document.getElementById('npStatus');
  if (status) status.textContent = NPM().problems(_np.plan)[0] || 'Unsaved changes.';
}

function npNumber(v) {
  return v === '' || v == null ? null : Number(v);
}

function npDirty() {
  _np.dirty = true;
  _np.message = '';
}

async function npSave() {
  const p = _np.plan;
  if (!p.name.trim()) throw new Error('Give the plan a name.');
  const id = _np.id || npNewId(p.name);
  const body = Object.assign({}, p, { id, push: !!(p.clientUid && _np.push) });
  const res = await coachJson('/api/coach/nutrition-plans/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(body) });
  const saved = res.plan;
  _nutritionPlans = (_nutritionPlans || []).filter(x => x.id !== id).concat(saved)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  _np.id = id;
  _np.plan = NPM().normalize(JSON.parse(JSON.stringify(saved)));
  _np.plan.id = id;
  _np.dirty = false;
  npCount();
  return res;
}

function npCsv(plan) {
  const rows = NPM().computeWeeks(plan);
  const start = plan.clientUid ? plan.startDate : '';
  const q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [['Week', 'Starts', 'Phase', 'Body weight (kg)', 'Kcal/day (average)', 'Training day kcal', 'Rest day kcal', 'Protein (g)', 'Carbs training (g)', 'Carbs rest (g)', 'Fat (g)', 'Weight-change goal', 'Program block', 'Note']]
    .concat(rows.map(r => [r.week, start ? NPM().addDays(start, (r.week - 1) * 7) : '', r.phase, r.bodyweightKg, r.logOnly ? 'Log normal intake' : r.kcal,
      r.training ? r.training.kcal : '', r.rest ? r.rest.kcal : '', r.protein, r.training ? r.training.carbs : '', r.rest ? r.rest.carbs : '', r.fat, r.goal, r.block, r.note]));
  if (plan.rules.length) lines.push([], ['When', 'Situation', 'Action']), plan.rules.forEach(r => lines.push([r.when, r.situation, r.action]));
  return lines.map(l => l.map(q).join(',')).join('\r\n');
}

document.addEventListener('DOMContentLoaded', () => {
  const el = document.getElementById('npEditor');
  if (!el) return;

  el.addEventListener('input', ev => {
    const t = ev.target;
    if (!_np) return;
    const p = _np.plan;
    if (t.dataset.np && t.type !== 'checkbox' && t.tagName !== 'SELECT') { p[t.dataset.np] = t.value; npDirty(); return; }
    if (t.dataset.npSet) { const n = npNumber(t.value); if (n != null) p.settings[t.dataset.npSet] = n; npDirty(); npRefreshComputed(); return; }
    if (t.dataset.npAs && t.tagName !== 'SELECT') { _np.assign[t.dataset.npAs] = t.value; return; }
    const ph = t.closest('[data-np-phase]');
    if (ph && t.dataset.npPh && t.tagName !== 'SELECT') {
      const phase = p.phases[Number(ph.dataset.npPhase)];
      const k = t.dataset.npPh;
      phase[k] = ['name', 'color', 'goalText'].includes(k) ? t.value : npNumber(t.value);
      if (k === 'name') el.querySelectorAll('option[value="' + CSS.escape(phase.id) + '"]').forEach(o => { o.textContent = t.value || 'Phase'; });
      npDirty(); npRefreshComputed(); return;
    }
    const wk = t.closest('[data-np-week]');
    if (wk && t.dataset.npWk && t.tagName !== 'SELECT') {
      const w = p.weeks[Number(wk.dataset.npWeek)];
      const k = t.dataset.npWk;
      w[k] = ['block', 'note'].includes(k) ? t.value : npNumber(t.value);
      npDirty();
      if (!['block', 'note'].includes(k)) npRefreshComputed();
      return;
    }
    const ru = t.closest('[data-np-rule]');
    if (ru && t.dataset.npRu) { p.rules[Number(ru.dataset.npRule)][t.dataset.npRu] = t.value; npDirty(); }
  });

  el.addEventListener('change', ev => {
    const t = ev.target;
    if (!_np) return;
    const p = _np.plan;
    if (t.matches('[data-np-push]')) { _np.push = t.checked; return; }
    if (t.dataset.np === 'shareRules') { p.shareRules = t.checked; npDirty(); renderNutritionPlanEditor(); return; }
    if (t.dataset.np === 'clientPicksDays') { p.settings.clientPicksDays = t.checked; npDirty(); renderNutritionPlanEditor(); return; }
    if (t.dataset.np === 'leadId') { p.leadId = t.value; const l = (_leads || []).find(x => x.id === t.value); if (l && !p.forName) p.forName = l.naam || ''; npDirty(); renderNutritionPlanEditor(); return; }
    if (t.dataset.npAs === 'clientUid') { _np.assign.clientUid = t.value; renderNutritionPlanEditor(); return; }
    if (t.dataset.npAs === 'startDate') { _np.assign.startDate = t.value; if (!p.clientUid) renderNutritionPlanEditor(); return; }
    const ph = t.closest('[data-np-phase]');
    if (ph && t.tagName === 'SELECT') {
      const phase = p.phases[Number(ph.dataset.npPhase)];
      phase[t.dataset.npPh] = t.value;
      if (t.dataset.npPh === 'goalMode' && t.value === 'range' && phase.goalMin == null) { phase.goalMin = -0.5; phase.goalMax = -0.3; }
      npDirty(); renderNutritionPlanEditor(); return;
    }
    const wk = t.closest('[data-np-week]');
    if (wk && t.dataset.npWk === 'phaseId') { p.weeks[Number(wk.dataset.npWeek)].phaseId = t.value; npDirty(); renderNutritionPlanEditor(); }
  });

  el.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-np-act]');
    if (!b || !_np || b.disabled) return;
    const p = _np.plan;
    const act = b.dataset.npAct;
    const rowIndex = sel => Number(b.closest(sel).getAttribute(sel.slice(1, -1)));
    if (act === 'day') {
      const d = b.dataset.day;
      const days = p.settings.trainingWeekdays;
      p.settings.trainingWeekdays = NPM().WEEKDAYS.filter(x => (x === d ? !days.includes(d) : days.includes(x)));
      npDirty(); renderNutritionPlanEditor(); return;
    }
    if (act === 'add-phase') {
      p.phases.push(NPM().phase({ name: 'New phase', kcalMode: 'offset', kcalValue: 0, proteinPerKg: 1.8, goalMode: 'stable' }, p.phases.length));
      npDirty(); renderNutritionPlanEditor(); return;
    }
    if (act === 'del-phase') {
      const i = rowIndex('[data-np-phase]');
      const phase = p.phases[i];
      const used = p.weeks.filter(w => w.phaseId === phase.id).length;
      if (used && !confirm(used + ' week' + (used === 1 ? ' uses' : 's use') + ' "' + phase.name + '". They will move to "' + p.phases[i === 0 ? 1 : 0].name + '". Remove it?')) return;
      p.phases.splice(i, 1);
      p.weeks.forEach(w => { if (w.phaseId === phase.id) w.phaseId = p.phases[Math.max(0, i - 1)].id; });
      npDirty(); renderNutritionPlanEditor(); return;
    }
    if (act === 'add-weeks') {
      const n = Math.max(1, Math.min(52, Number(document.getElementById('npAddCount').value) || 1));
      const phaseId = document.getElementById('npAddPhase').value;
      const last = p.weeks[p.weeks.length - 1];
      for (let k = 0; k < n && p.weeks.length < NPM().MAX_WEEKS; k++) {
        p.weeks.push({ phaseId, bodyweightKg: null, kcal: null, protein: null, fat: null, block: last && last.phaseId === phaseId ? last.block : '', note: '' });
      }
      npDirty(); renderNutritionPlanEditor(); return;
    }
    if (act === 'dup-week') {
      if (p.weeks.length >= NPM().MAX_WEEKS) return;
      const i = rowIndex('[data-np-week]');
      p.weeks.splice(i + 1, 0, Object.assign({}, p.weeks[i], { bodyweightKg: null, note: '' }));
      npDirty(); renderNutritionPlanEditor(); return;
    }
    if (act === 'del-week') { p.weeks.splice(rowIndex('[data-np-week]'), 1); npDirty(); renderNutritionPlanEditor(); return; }
    if (act === 'add-rule') { p.rules.push({ when: '', situation: '', action: '' }); npDirty(); renderNutritionPlanEditor(); el.querySelector('[data-np-rule]:last-of-type [data-np-ru="when"]')?.focus(); return; }
    if (act === 'del-rule') { p.rules.splice(rowIndex('[data-np-rule]'), 1); npDirty(); renderNutritionPlanEditor(); return; }

    if (act === 'csv') {
      const blob = new Blob([npCsv(p)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (p.name || 'nutrition-plan').replace(/[^\w\- ]+/g, '').trim() + '.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return;
    }

    const status = document.getElementById('npStatus');
    const say = msg => { _np.message = msg; if (status) status.textContent = msg; };
    b.disabled = true;
    try {
      if (act === 'save') {
        say('Saving…');
        const res = await npSave();
        _np.message = res.pushed ? 'Saved and sent to ' + (npClientName(_np.plan.clientUid) || 'the client') + '.' : 'Saved.';
        renderNutritionPlansPage();
        renderNutritionPlanEditor();
      } else if (act === 'assign') {
        const a = _np.assign;
        if (!a.clientUid) { say('Choose a client first.'); return; }
        const problems = NPM().problems(p);
        if (problems.length) { say(problems[0]); return; }
        const c = (_clients || []).find(x => x.id === a.clientUid);
        if (c && c.nutritionPlan && c.nutritionPlan.planId !== _np.id && !confirm((c.clientName || 'This client') + ' already follows "' + c.nutritionPlan.name + '". Replace it with this plan?')) return;
        if (_np.dirty || !_np.id) { say('Saving…'); _np.push = false; await npSave(); _np.push = true; }
        say('Sending…');
        const res = await coachJson('/api/coach/nutrition-plans/' + encodeURIComponent(_np.id) + '/assign', {
          method: 'POST', body: JSON.stringify({ clientUid: a.clientUid, startDate: a.startDate, message: a.note }),
        });
        const saved = res.plan;
        _nutritionPlans = (_nutritionPlans || []).map(x => (x.id === saved.id ? saved : x.clientUid === a.clientUid ? Object.assign({}, x, { clientUid: '', clientName: '' }) : x));
        _np.plan = Object.assign(NPM().normalize(JSON.parse(JSON.stringify(saved))), { id: _np.id });
        _np.assign = null;
        if (c) c.nutritionPlan = { planId: _np.id, name: saved.name, startDate: saved.startDate, weekCount: saved.weeks.length };
        const who = c ? c.clientName || 'the client' : 'the client';
        _np.message = res.delivery === 'notified' ? 'Sent. ' + who + ' got a notification.'
          : res.delivery === 'not_linked' ? 'Saved on ' + who + '. Their invite is still pending; they get it when they accept.'
            : 'Sent to ' + who + '.';
        renderNutritionPlansPage();
        renderNutritionPlanEditor();
      } else if (act === 'unassign') {
        const who = npClientName(p.clientUid) || p.clientName || 'the client';
        if (!confirm('Take "' + p.name + '" off ' + who + '? Their Macros tab goes back to the targets they had before.')) return;
        const res = await coachJson('/api/coach/nutrition-plans/' + encodeURIComponent(_np.id) + '/unassign', { method: 'POST' });
        const c = (_clients || []).find(x => x.id === p.clientUid);
        if (c) c.nutritionPlan = null;
        _nutritionPlans = (_nutritionPlans || []).map(x => (x.id === res.plan.id ? res.plan : x));
        _np.plan.clientUid = ''; _np.plan.clientName = ''; _np.plan.pushedAt = ''; _np.plan.assignedAt = '';
        _np.assign = null;
        _np.message = 'Taken off ' + who + '. The plan stays in your library.';
        renderNutritionPlansPage();
        renderNutritionPlanEditor();
      } else if (act === 'duplicate') {
        if (!npConfirmLeave()) return;
        const copy = NPM().normalize(JSON.parse(JSON.stringify(p)));
        Object.assign(copy, { id: '', name: (p.name + ' (copy)').slice(0, 80), forName: '', leadId: '', clientUid: '', clientName: '', assignedAt: '', pushedAt: '', startDate: '' });
        _np = { plan: copy, id: null, dirty: true, message: 'A copy, not saved yet. Rename it, then save.', push: true, assign: null };
        renderNutritionPlansPage();
        renderNutritionPlanEditor();
        el.querySelector('[data-np="name"]')?.select();
      } else if (act === 'delete') {
        if (!confirm('Delete "' + p.name + '"?' + (p.clientUid ? ' It is also taken off ' + (npClientName(p.clientUid) || 'the client') + '.' : ''))) return;
        await coachJson('/api/coach/nutrition-plans/' + encodeURIComponent(_np.id), { method: 'DELETE' });
        const c = p.clientUid && (_clients || []).find(x => x.id === p.clientUid);
        if (c) c.nutritionPlan = null;
        _nutritionPlans = (_nutritionPlans || []).filter(x => x.id !== _np.id);
        _np = null;
        npCount();
        renderNutritionPlansPage('Deleted.');
        renderNutritionPlanEditor();
      }
    } catch (err) {
      say(npError(err));
    } finally {
      b.disabled = false;
    }
  });
});

// ── Client file: Nutrition tab card ─────────────────────────────────────
function nutritionPlanCard(c) {
  const np = c.nutritionPlan;
  if (!np) {
    return '<div class="d-card"><div class="d-card-title">Nutrition plan</div>'
      + '<p class="ws-empty-note">No week-by-week plan. Build one (phases, weekly targets, weight goals, rules) and their Macros tab follows it.</p>'
      + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="newNutritionPlanFor(\'' + escapeHtml(c.id) + '\')">New plan for ' + escapeHtml(c.clientName || 'this client') + '</button></div>';
  }
  const days = Math.floor((Date.parse(npToday() + 'T00:00:00Z') - Date.parse(np.startDate + 'T00:00:00Z')) / 86400000);
  const where = days < 0 ? 'starts ' + npDay(np.startDate) : days >= np.weekCount * 7 ? 'finished ' + npDay(NPM().addDays(np.startDate, np.weekCount * 7 - 1)) : 'week ' + (Math.floor(days / 7) + 1) + ' of ' + np.weekCount;
  return '<div class="d-card"><div class="d-card-title">Nutrition plan</div>'
    + '<p style="margin:0 0 8px;"><strong>' + escapeHtml(np.name) + '</strong> · ' + escapeHtml(where) + '</p>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="openClientNutritionPlan(\'' + escapeHtml(np.planId) + '\')">Open plan</button></div>';
}

/** A new plan already pointed at this client (sent when the coach presses Save & send). */
function newNutritionPlanFor(clientId) {
  const c = (_clients || []).find(x => x.id === clientId);
  railNavGo('nutritionplans');
  if (_np && _np.dirty && !npConfirmLeave()) return;
  if (_np) _np.dirty = false;
  newNutritionPlan(false);
  if (!_np || !c) return;
  _np.plan.forName = c.clientName || '';
  _np.plan.name = 'Nutrition plan · ' + (c.clientName || 'client');
  _np.assign = { clientUid: c.id, startDate: NPM().nextMonday(npToday()), note: '' };
  renderNutritionPlanEditor();
}
