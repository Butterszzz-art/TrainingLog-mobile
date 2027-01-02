/* =============================================================
   PROGRAM BUILDER V2 — UI layer (redesigned)
   Data layer: programBuilderV2Core.js (unchanged)
   ============================================================= */

(function () {
  'use strict';

  /* ── Constants ───────────────────────────────────────────────── */

  const STEPS = ['goal', 'split', 'exercises', 'schedule', 'save'];

  const STEP_META = {
    goal:      { icon: 'target', label: 'Goal' },
    split:     { icon: 'calendar', label: 'Split' },
    exercises: { icon: 'dumbbell', label: 'Exercises' },
    schedule:  { icon: 'clock', label: 'Schedule' },
    save:      { icon: 'save', label: 'Save' },
  };

  const GOALS = [
    { value: 'strength',    icon: 'trophy', label: 'Strength',       desc: 'Build your 1-rep max on the big lifts' },
    { value: 'hypertrophy', icon: 'dumbbell', label: 'Muscle Growth',   desc: 'Maximize size with higher-volume training' },
    { value: 'fat-loss',    icon: 'flame', label: 'Fat Loss',        desc: 'Preserve muscle while burning body fat' },
    { value: 'general',     icon: 'zap', label: 'General Fitness', desc: 'Balanced strength, health, and endurance' },
  ];

  const SPLITS = [
    {
      type: 'fullbody', days: 3, icon: 'refresh',
      label: 'Full Body',
      badge: '3 days / week',
      desc: 'Train every muscle group each session. Maximum frequency, great for beginners.',
      rec: 'Best for: Beginners, 3 days/week',
    },
    {
      type: 'upperlower', days: 4, icon: 'activity',
      label: 'Upper / Lower',
      badge: '4 days / week',
      desc: 'Alternate upper-body and lower-body days. Popular intermediate structure.',
      rec: 'Best for: Intermediate, 4 days/week',
    },
    {
      type: 'ppl', days: 6, icon: 'gauge',
      label: 'Push / Pull / Legs',
      badge: '5–6 days / week',
      desc: 'Push muscles (chest/shoulders/triceps), Pull (back/biceps), Legs — each twice a week.',
      rec: 'Best for: Advanced, 5–6 days/week',
    },
    {
      type: 'custom', days: 4, icon: 'pencil',
      label: 'Custom',
      badge: 'You choose',
      desc: 'Start from scratch and design your own split with any number of days.',
      rec: 'Best for: Any level',
    },
  ];

  const EXERCISE_LIB = {
    'Chest':     ['Bench Press', 'Incline Bench Press', 'Decline Bench Press', 'Dumbbell Fly', 'Cable Fly', 'Push-Up', 'Chest Dip'],
    'Back':      ['Deadlift', 'Pull-Up', 'Chin-Up', 'Barbell Row', 'Dumbbell Row', 'Lat Pulldown', 'Seated Cable Row', 'Face Pull', 'Shrug'],
    'Shoulders': ['Overhead Press', 'Dumbbell Shoulder Press', 'Lateral Raise', 'Front Raise', 'Arnold Press', 'Rear Delt Fly', 'Upright Row'],
    'Arms':      ['Barbell Curl', 'Dumbbell Curl', 'Hammer Curl', 'Preacher Curl', 'Cable Curl', 'Tricep Pushdown', 'Skull Crusher', 'Overhead Tricep Extension', 'Dip'],
    'Legs':      ['Squat', 'Front Squat', 'Hack Squat', 'Leg Press', 'Romanian Deadlift', 'Bulgarian Split Squat', 'Leg Curl', 'Leg Extension', 'Calf Raise', 'Hip Thrust', 'Glute Bridge'],
    'Core':      ['Plank', 'Ab Wheel', 'Hanging Leg Raise', 'Cable Crunch', 'Russian Twist', 'Sit-Up', 'Pallof Press'],
    'Cardio':    ['Treadmill', 'Rowing Machine', 'Stationary Bike', 'Jump Rope', 'Stair Climber', 'Battle Ropes'],
  };

  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  /* ── Helpers ─────────────────────────────────────────────────── */

  function getUserId() {
    return (
      (window.getActiveUsername && window.getActiveUsername()) ||
      localStorage.getItem('username') ||
      localStorage.getItem('Username') ||
      'anonymous'
    );
  }

  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  // Inline SVG from the shared ICONS map (defined in index.html); empty if unavailable
  function ico(key) {
    const svg = (typeof ICONS !== 'undefined' && ICONS[key]) || '';
    return '<span class="ui-icon" aria-hidden="true">' + svg + '</span>';
  }

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ── Toast ───────────────────────────────────────────────────── */

  // Builder "errors" are all fix-it prompts (missing title, pop-up blocked), so they read as warnings.
  function showToast(msg, isError = false) {
    if (typeof window.showToast === 'function') window.showToast(msg, isError ? 'warn' : 'success', 3200);
  }

  /* ── PDF export ──────────────────────────────────────────────── */

  const SPLIT_LABELS = { fullbody: 'Full Body', upperlower: 'Upper / Lower', ppl: 'Push / Pull / Legs', custom: 'Custom' };
  const GOAL_LABELS  = { strength: 'Strength', hypertrophy: 'Muscle Growth', 'fat-loss': 'Fat Loss', general: 'General Fitness' };

  function buildProgramReportHTML(program) {
    const p = program || {};
    const title = p.title || p.name || 'Untitled Program';
    const days = Array.isArray(p.days) ? p.days : [];
    const wdNames = p.schedule?.mode === 'async' && Number(p.schedule.onDays) >= 1
      ? `${p.schedule.onDays} on / ${p.schedule.offDays} off (rolling)`
      : (p.schedule?.weekdays || []).map(d => WEEKDAYS[d - 1]).filter(Boolean).join(', ');
    const splitLabel = SPLIT_LABELS[p.split?.type] || p.split?.type || '—';
    const goalLabel = GOAL_LABELS[p.archetype] || p.archetype || '—';

    const dayBlocks = days.length
      ? days.map(day => {
          const exercises = Array.isArray(day.exercises) ? day.exercises : [];
          const exBlocks = exercises.length
            ? exercises.map(ex => {
                const sets = Array.isArray(ex.sets) ? ex.sets : [];
                const setRows = sets.length
                  ? sets.map((s, i) => `
                      <tr>
                        <td>${i + 1}</td>
                        <td>${s.reps ?? '—'}</td>
                        <td>${s.weight ?? '—'}</td>
                        <td>${s.rpe ?? '—'}</td>
                      </tr>
                    `).join('')
                  : `<tr><td colspan="4" style="text-align:center;color:#aaa">No sets</td></tr>`;
                return `
                  <div class="ex-block">
                    <div class="ex-name">${esc(ex.name)} <span class="ex-set-count">${sets.length} set${sets.length !== 1 ? 's' : ''}</span></div>
                    ${ex.notes ? `<div class="ex-notes">${esc(ex.notes)}</div>` : ''}
                    <table>
                      <thead><tr><th>Set</th><th>Reps</th><th>Weight</th><th>RPE</th></tr></thead>
                      <tbody>${setRows}</tbody>
                    </table>
                  </div>
                `;
              }).join('')
            : '<p class="empty-note">No exercises added to this day.</p>';
          return `
            <div class="day-section">
              <h2>${esc(day.name)}</h2>
              ${day.notes ? `<p class="day-notes">${esc(day.notes)}</p>` : ''}
              ${exBlocks}
            </div>
          `;
        }).join('')
      : '<p class="empty-note">No training days added yet.</p>';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} — Program</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Segoe UI', Arial, sans-serif;
      background: #fff;
      color: #1a1a1a;
      padding: 32px 40px;
      max-width: 900px;
      margin: 0 auto;
    }
    h1 { font-size: 1.8rem; color: #2e7d55; margin-bottom: 4px; }
    h2 { font-size: 1.15rem; color: #2e7d55; margin: 20px 0 8px; border-bottom: 2px solid #2e7d55; padding-bottom: 4px; }
    .meta { font-size: 0.85rem; color: #666; margin-bottom: 20px; }
    .day-section { margin-bottom: 20px; page-break-inside: avoid; }
    .day-notes { font-size: 0.85rem; color: #666; margin-bottom: 10px; font-style: italic; }
    .ex-block { margin-bottom: 14px; }
    .ex-name { font-weight: 700; font-size: 0.95rem; margin-bottom: 2px; }
    .ex-set-count { font-weight: 400; font-size: 0.78rem; color: #888; }
    .ex-notes { font-size: 0.8rem; color: #666; margin-bottom: 6px; }
    .empty-note { color: #aaa; font-size: 0.9rem; padding: 8px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; margin-bottom: 4px; }
    th { background: #f0faf4; color: #2e7d55; text-align: left; padding: 6px 10px; border-bottom: 2px solid #c8e6c9; }
    td { padding: 6px 10px; border-bottom: 1px solid #eee; }
    tr:last-child td { border-bottom: none; }
    .footer { margin-top: 28px; font-size: 0.75rem; color: #aaa; text-align: center; border-top: 1px solid #eee; padding-top: 12px; }
    @media print {
      body { padding: 16px 20px; }
      .no-print { display: none; }
      @page { margin: 15mm; }
    }
  </style>
</head>
<body>
  <button class="no-print" onclick="window.print()"
    style="float:right;padding:8px 20px;background:#2e7d55;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:0.9rem;">
    Print / Save PDF
  </button>
  <h1>${esc(title)}</h1>
  <p class="meta">
    Goal: <strong>${esc(goalLabel)}</strong> &nbsp;·&nbsp;
    Split: <strong>${esc(splitLabel)}</strong> &nbsp;·&nbsp;
    Schedule: <strong>${esc(wdNames || 'Not set')}</strong>
  </p>
  ${p.progressionNotes ? `<h2>Progression Notes</h2><p style="font-size:0.9rem;">${esc(p.progressionNotes)}</p>` : ''}
  ${dayBlocks}
  <div class="footer">Generated by Pocket Coach &nbsp;·&nbsp; ${new Date().toLocaleString()}</div>
</body>
</html>`;
  }

  function exportProgramPDF(program) {
    const html = buildProgramReportHTML(program);
    const title = (program && (program.title || program.name)) || 'Program';
    const filename = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'program';
    if (typeof window.openReportWindow === 'function') {
      window.openReportWindow(html, { title, filename: `${filename}.html` });
    } else {
      const win = window.open('', '_blank', 'width=960,height=800,scrollbars=yes');
      if (!win) { showToast('Pop-up blocked — allow pop-ups for this site and try again.', true); return; }
      win.document.write(html);
      win.document.close();
      win.focus();
    }
  }

  /* ── initProgramTabV2 ────────────────────────────────────────── */

  function initProgramTabV2(mountEl) {
    if (!mountEl || mountEl.__pbv2Mounted) return;
    mountEl.__pbv2Mounted = true;

    const core = window.programBuilderV2Core;
    if (!core) {
      mountEl.innerHTML = "<div style='padding:16px;color:#eb5757'>programBuilderV2Core not loaded.</div>";
      return;
    }

    /* ── Component state ─ */
    const userId = getUserId();
    let draft = core.normalizeDraft(core.loadDraft(userId));
    let step = 'goal';
    let selectedDayId = draft.days?.[0]?.dayId || null;
    let pickerQuery = '';
    let pickerCategory = 'All';
    const advancedForm = { clientName: '', clientId: '', assignmentNotes: '', archetype: draft.archetype || 'general' };

    /* ── Draft persistence ─ */
    function persistDraft() {
      draft.updatedAt = new Date().toISOString();
      draft.name = draft.title || draft.name || '';
      draft.coachId = draft.coachId || userId;
      draft = core.saveDraft(userId, draft);
    }

    /* ── Step validation ─ */
    function canProceed() {
      switch (step) {
        case 'goal':      return Boolean(draft.archetype);
        case 'split':     return Boolean(draft.split?.type);
        case 'exercises': return Array.isArray(draft.days) && draft.days.length > 0;
        case 'schedule':  return core.isScheduled ? core.isScheduled(draft.schedule) : (draft.schedule?.weekdays || []).length > 0;
        case 'save':      return Boolean((draft.title || draft.name || '').trim());
        default:          return true;
      }
    }

    function stepIndex(s) { return STEPS.indexOf(s); }

    function goToStep(s) {
      step = s;
      render();
    }

    function nextStep() {
      if (!canProceed()) {
        const hints = {
          goal: 'Pick a training goal to continue.',
          split: 'Choose a split to continue.',
          exercises: 'Add at least one day to continue.',
          schedule: 'Select at least one training day.',
          save: 'Enter a program title to save.',
        };
        showToast(hints[step] || 'Complete this step first.', true);
        return;
      }
      const idx = stepIndex(step);
      if (idx < STEPS.length - 1) goToStep(STEPS[idx + 1]);
    }

    function prevStep() {
      const idx = stepIndex(step);
      if (idx > 0) goToStep(STEPS[idx - 1]);
    }

    /* ── Data mutations ─ */

    function setGoal(archetype) {
      draft.archetype = archetype;
      advancedForm.archetype = archetype;
      persistDraft();
      goToStep('split');
    }

    function setSplit(type, daysPerWeek) {
      draft.split = { ...(draft.split || {}), type, daysPerWeek, name: draft.split?.name || '' };
      if (!Array.isArray(draft.days) || draft.days.length === 0) {
        draft.days = Array.from({ length: daysPerWeek }, (_, i) => ({
          dayId: uuid(), name: `Day ${i + 1}`, notes: '', exercises: [],
        }));
        selectedDayId = draft.days[0]?.dayId || null;
      }
      persistDraft();
      goToStep('exercises');
    }

    function addDay() {
      draft.days = Array.isArray(draft.days) ? draft.days : [];
      const newDay = { dayId: uuid(), name: `Day ${draft.days.length + 1}`, notes: '', exercises: [] };
      draft.days.push(newDay);
      draft.split = draft.split || { type: 'custom', daysPerWeek: draft.days.length, name: '' };
      draft.split.daysPerWeek = draft.days.length;
      selectedDayId = newDay.dayId;
      persistDraft();
      render();
    }

    function renameDay(dayId) {
      const day = draft.days.find(d => d.dayId === dayId);
      if (!day) return;
      window.showPrompt('Rename day:', { defaultValue: day.name }).then(name => {
        if (!name || !name.trim()) return;
        day.name = name.trim();
        persistDraft();
        render();
      });
    }

    function deleteDay(dayId) {
      window.showConfirm('Delete this day and all its exercises?', { danger: true }).then(ok => {
        if (!ok) return;
        draft.days = (draft.days || []).filter(d => d.dayId !== dayId);
        if (selectedDayId === dayId) selectedDayId = draft.days[0]?.dayId || null;
        if (draft.split) draft.split.daysPerWeek = draft.days.length;
        persistDraft();
        render();
      });
    }

    function selectDay(dayId) {
      selectedDayId = dayId;
      render();
    }

    function addExercise(name) {
      if (!selectedDayId && draft.days?.length) selectedDayId = draft.days[0].dayId;
      const day = (draft.days || []).find(d => d.dayId === selectedDayId);
      if (!day) return;
      day.exercises = Array.isArray(day.exercises) ? day.exercises : [];
      day.exercises.push({
        exerciseId: uuid(),
        name: name.trim(),
        notes: '',
        rirNote: '', rpeNote: '', progressionNotes: '',
        archetypeTags: [draft.archetype || 'general'],
        sets: [{ setType: 'straight', reps: 8, weight: null, rpe: null, rir: null, restSec: 120 }],
      });
      persistDraft();
      renderExercisesPane(); // partial re-render — keep picker state
    }

    function removeExercise(dayId, exerciseId) {
      const day = (draft.days || []).find(d => d.dayId === dayId);
      if (!day) return;
      day.exercises = (day.exercises || []).filter(e => e.exerciseId !== exerciseId);
      persistDraft();
      renderExercisesPane();
    }

    /** Move an exercise one place up (-1) or down (+1) within its day. */
    function moveExercise(dayId, exerciseId, dir) {
      const day = (draft.days || []).find(d => d.dayId === dayId);
      const list = day && Array.isArray(day.exercises) ? day.exercises : null;
      if (!list) return;
      const at = list.findIndex(e => e.exerciseId === exerciseId);
      const to = at + (dir < 0 ? -1 : 1);
      if (at === -1 || to < 0 || to >= list.length) return;
      [list[at], list[to]] = [list[to], list[at]];
      persistDraft();
      renderExercisesPane();
    }

    function addSet(dayId, exerciseId) {
      const day = (draft.days || []).find(d => d.dayId === dayId);
      const ex = (day?.exercises || []).find(e => e.exerciseId === exerciseId);
      if (!ex) return;
      ex.sets = Array.isArray(ex.sets) ? ex.sets : [];
      ex.sets.push({ setType: 'straight', reps: 8, weight: null, rpe: null, rir: null, restSec: 120 });
      persistDraft();
      renderExercisesPane();
    }

    function removeSet(dayId, exerciseId, idx) {
      const day = (draft.days || []).find(d => d.dayId === dayId);
      const ex = (day?.exercises || []).find(e => e.exerciseId === exerciseId);
      if (!ex || ex.sets.length <= 1) return; // keep at least 1 set
      ex.sets.splice(idx, 1);
      persistDraft();
      renderExercisesPane();
    }

    function updateSetField(dayId, exerciseId, idx, field, raw) {
      const day = (draft.days || []).find(d => d.dayId === dayId);
      const ex = (day?.exercises || []).find(e => e.exerciseId === exerciseId);
      if (!ex || !ex.sets?.[idx]) return;
      const n = parseFloat(String(raw).replace(',', '.'));
      ex.sets[idx][field] = raw === '' || !Number.isFinite(n) ? null : n;
      persistDraft();
    }

    function saveFinal() {
      const title = (draft.title || '').trim();
      if (!title) { showToast('Enter a program title first.', true); return; }
      draft.name = title;
      // Today's Session schedules from `frequency` (weekday names); an
      // asynchronous split runs on its on/off cycle instead.
      draft.frequency = isAsync() ? [] : (draft.schedule?.weekdays || []).map(d => WEEKDAYS[d - 1]).filter(Boolean);
      draft.programId = draft.programId || `prog-${Date.now()}`;
      draft.coachId = draft.coachId || userId;
      const saved = core.loadPrograms(window);
      // Free accounts get one custom program; updating it is always fine.
      const limits = window.PlanLimits;
      if (limits && !limits.canSaveProgram(saved, draft)) {
        persistDraft();
        window.showConfirm(
          'Free includes ' + limits.FREE_CUSTOM_PROGRAMS + ' custom program. Upgrade to Pro to save more — your draft is kept.',
          { confirmText: 'See Pro', cancelText: 'Not now' }
        ).then(ok => { if (ok) limits.upgrade(); });
        return;
      }
      // Re-saving a program loaded from My Programs replaces it instead of
      // adding a copy.
      const idx = saved.findIndex(p => (p.programId || p.id) === draft.programId);
      core.upsertProgram(window, core.normalizeDraft(draft), idx);
      persistDraft();
      showToast('Program saved');
    }

    function saveTemplate() {
      if (!(draft.title || '').trim()) { showToast('Add a title first.', true); return; }
      core.saveProgramTemplate(window, draft);
      showToast('Template saved');
    }

    function assignToClient() {
      if (!(draft.title || '').trim()) { showToast('Save the program first.', true); return; }
      const clientName = advancedForm.clientName.trim();
      if (!clientName) { showToast('Enter a client name.', true); return; }
      core.assignProgramToClient(window, {
        coachId: userId, clientId: advancedForm.clientId || null,
        clientName, archetype: draft.archetype || 'general',
        notes: advancedForm.assignmentNotes || '',
        program: draft,
      });
      showToast(`Assigned to ${clientName}`);
    }

    function startFresh() {
      window.showConfirm('Clear the current draft and start a new program?').then(ok => {
        if (!ok) return;
        draft = core.normalizeDraft(core.createEmptyDraft(userId));
        selectedDayId = null;
        pickerQuery = '';
        pickerCategory = 'All';
        step = 'goal';
        persistDraft();
        render();
      });
    }

    /* ── Picker helpers ─ */

    function filteredExercises() {
      const q = pickerQuery.toLowerCase().trim();
      const cats = pickerCategory === 'All' ? Object.keys(EXERCISE_LIB) : [pickerCategory];
      const results = [];
      for (const cat of cats) {
        for (const name of (EXERCISE_LIB[cat] || [])) {
          if (!q || name.toLowerCase().includes(q)) results.push(name);
        }
      }
      // Also allow adding exactly what the user typed if no exact match
      if (q && !results.some(r => r.toLowerCase() === q)) {
        results.unshift(pickerQuery.trim()); // custom exercise at top
      }
      return results;
    }

    /* ══════════════════════════════════════════════════════════════
       RENDER FUNCTIONS
    ══════════════════════════════════════════════════════════════ */

    /* ── Main render — full repaint ─ */
    function render() {
      mountEl.innerHTML = '';
      mountEl.appendChild(buildRoot());
    }

    function buildRoot() {
      const root = document.createElement('div');
      root.className = 'pbv2-root';
      root.appendChild(buildStepper());
      const content = document.createElement('div');
      content.className = 'pbv2-content';
      if (step === 'goal')      content.appendChild(buildGoalStep());
      else if (step === 'split') content.appendChild(buildSplitStep());
      else if (step === 'exercises') {
        content.appendChild(buildExercisesStep());
      }
      else if (step === 'schedule') content.appendChild(buildScheduleStep());
      else if (step === 'save')   content.appendChild(buildSaveStep());
      root.appendChild(content);
      root.appendChild(buildNav());
      return root;
    }

    /* ── Step indicator ─ */
    function buildStepper() {
      const nav = document.createElement('div');
      nav.className = 'pbv2-stepper';
      const currentIdx = stepIndex(step);

      STEPS.forEach((s, i) => {
        const meta = STEP_META[s];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pbv2-step' +
          (s === step ? ' active' : '') +
          (i < currentIdx ? ' done' : '');
        btn.innerHTML = `
          <span class="pbv2-step-icon">${ico(i < currentIdx ? 'check' : meta.icon)}</span>
          <span class="pbv2-step-label">${meta.label}</span>
        `;
        // Allow clicking back to completed steps
        if (i <= currentIdx) {
          btn.addEventListener('click', () => goToStep(s));
        }
        nav.appendChild(btn);
      });
      return nav;
    }

    /* ── Nav (Back / Next) ─ */
    function buildNav() {
      const nav = document.createElement('div');
      nav.className = 'pbv2-nav';

      const backBtn = document.createElement('button');
      backBtn.className = 'pbv2-nav-back';
      backBtn.type = 'button';
      backBtn.innerHTML = stepIndex(step) === 0 ? '<span>New</span>' : ico('arrowLeft') + '<span>Back</span>';
      backBtn.addEventListener('click', () => {
        if (stepIndex(step) === 0) startFresh();
        else prevStep();
      });

      const nextBtn = document.createElement('button');
      nextBtn.className = 'pbv2-nav-next';
      nextBtn.type = 'button';
      nextBtn.innerHTML = step === 'save' ? '<span>Save Program</span>' + ico('check') : '<span>Continue</span>' + ico('chevronRight');
      nextBtn.addEventListener('click', () => {
        if (step === 'save') saveFinal();
        else nextStep();
      });

      nav.appendChild(backBtn);
      nav.appendChild(nextBtn);
      return nav;
    }

    /* ── Goal step ─ */
    function buildGoalStep() {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pbv2-step-heading">
          <h2>What's your training goal?</h2>
          <p>This shapes how your program is structured.</p>
        </div>
        <div class="pbv2-goal-grid"></div>
      `;
      const grid = wrap.querySelector('.pbv2-goal-grid');
      GOALS.forEach(g => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'pbv2-goal-card' + (draft.archetype === g.value ? ' selected' : '');
        card.innerHTML = `
          <span class="pbv2-goal-icon">${ico(g.icon)}</span>
          <div class="pbv2-goal-label">${esc(g.label)}</div>
          <div class="pbv2-goal-desc">${esc(g.desc)}</div>
        `;
        card.addEventListener('click', () => setGoal(g.value));
        grid.appendChild(card);
      });
      return wrap;
    }

    /* ── Split step ─ */
    function buildSplitStep() {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pbv2-step-heading">
          <h2>Choose a training split</h2>
          <p>${isAsync() ? 'How many workouts are in your rotation?' : 'How many days per week do you want to train?'}</p>
        </div>
      `;
      wrap.appendChild(buildCadencePicker());
      const list = document.createElement('div');
      list.className = 'pbv2-split-list';
      wrap.appendChild(list);
      SPLITS.forEach(sp => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'pbv2-split-card' + (draft.split?.type === sp.type ? ' selected' : '');
        card.innerHTML = `
          <span class="pbv2-split-icon">${ico(sp.icon)}</span>
          <div class="pbv2-split-info">
            <div class="pbv2-split-label">${esc(sp.label)}</div>
            <span class="pbv2-split-days-badge">${esc(isAsync() && sp.type !== 'custom' ? `${sp.days}-day rotation` : sp.badge)}</span>
            <div class="pbv2-split-desc">${esc(sp.desc)}</div>
            <div class="pbv2-split-rec">${esc(sp.rec)}</div>
          </div>
        `;
        card.addEventListener('click', () => setSplit(sp.type, sp.days));
        list.appendChild(card);
      });
      return wrap;
    }

    /* ── Cadence (synchronous / asynchronous split) ─ */

    function cadence() {
      const c = core.normalizeCadence ? core.normalizeCadence(draft.schedule) : { mode: 'sync', onDays: 3, offDays: 1 };
      return c;
    }

    function isAsync() { return cadence().mode === 'async'; }

    function ensureSchedule() {
      draft.schedule = draft.schedule || { startDate: '', weekdays: [] };
      return draft.schedule;
    }

    function setCadenceMode(mode) {
      const sched = ensureSchedule();
      const c = cadence();
      sched.mode = mode === 'async' ? 'async' : 'sync';
      sched.onDays = c.onDays;
      sched.offDays = c.offDays;
      persistDraft();
      render();
    }

    function stepCadenceDays(field, delta) {
      const sched = ensureSchedule();
      const c = cadence();
      const max = core.CADENCE_MAX_DAYS || 7;
      sched[field] = Math.min(max, Math.max(1, c[field] + delta));
      sched.onDays = field === 'onDays' ? sched.onDays : c.onDays;
      sched.offDays = field === 'offDays' ? sched.offDays : c.offDays;
      persistDraft();
      render();
    }

    function cadenceSummary(c) {
      const len = c.onDays + c.offDays;
      return `${c.onDays} day${c.onDays !== 1 ? 's' : ''} on, ${c.offDays} day${c.offDays !== 1 ? 's' : ''} off — repeats every ${len} days.`;
    }

    /** Two weeks of on/off pills (training days named after the program's days when there are some). */
    function buildCyclePreview(c, startIso) {
      const row = document.createElement('div');
      row.className = 'pbv2-cycle-row';
      const days = Array.isArray(draft.days) ? draft.days : [];
      const len = c.onDays + c.offDays;
      const total = 14; // two rows of seven: enough to see the cycle come round
      const start = startIso ? new Date(startIso + 'T00:00:00') : null;
      let session = 0;
      for (let i = 0; i < total; i++) {
        const on = i % len < c.onDays;
        const pill = document.createElement('div');
        pill.className = 'pbv2-cycle-pill' + (on ? ' on' : '');
        const top = start && !isNaN(start)
          ? WEEKDAYS[(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i).getDay() + 6) % 7]
          : `D${i + 1}`;
        const di = session % Math.max(days.length, 1);
        const full = on ? (days.length ? String(days[di].name || `Day ${di + 1}`) : 'Train') : 'Rest';
        // Long day names don't fit a seventh of a phone: show D1, D2… and keep the name as a tooltip.
        const label = on && days.length && full.length > 4 ? `D${di + 1}` : full;
        if (on) session++;
        pill.title = full;
        pill.innerHTML = `<span class="pbv2-cycle-top">${esc(top)}</span><span class="pbv2-cycle-name">${esc(label)}</span>`;
        row.appendChild(pill);
      }
      return row;
    }

    function buildCadencePicker() {
      const c = cadence();
      const box = document.createElement('div');
      box.className = 'pbv2-cadence';
      box.innerHTML = `
        <p class="pbv2-schedule-label">Split type</p>
        <div class="pbv2-cadence-toggle" role="radiogroup" aria-label="Split type">
          <button type="button" role="radio" class="pbv2-cadence-opt${c.mode === 'sync' ? ' active' : ''}" data-mode="sync" aria-checked="${c.mode === 'sync'}">
            <span class="pbv2-cadence-opt-label">Synchronous</span>
            <span class="pbv2-cadence-opt-desc">Same weekdays every week</span>
          </button>
          <button type="button" role="radio" class="pbv2-cadence-opt${c.mode === 'async' ? ' active' : ''}" data-mode="async" aria-checked="${c.mode === 'async'}">
            <span class="pbv2-cadence-opt-label">Asynchronous</span>
            <span class="pbv2-cadence-opt-desc">Rolling days on / days off</span>
          </button>
        </div>
      `;
      box.querySelectorAll('.pbv2-cadence-opt').forEach(btn => {
        btn.addEventListener('click', () => { if (btn.dataset.mode !== c.mode) setCadenceMode(btn.dataset.mode); });
      });
      if (c.mode === 'async') {
        const max = core.CADENCE_MAX_DAYS || 7;
        const steppers = document.createElement('div');
        steppers.className = 'pbv2-cadence-steppers';
        [['onDays', 'Days on'], ['offDays', 'Days off']].forEach(([field, label]) => {
          const val = c[field];
          const el = document.createElement('div');
          el.className = 'pbv2-cadence-stepper';
          el.innerHTML = `
            <span class="pbv2-cadence-stepper-label">${label}</span>
            <div class="pbv2-cadence-stepper-ctrl">
              <button type="button" class="pbv2-cadence-step" data-delta="-1" aria-label="Fewer ${label.toLowerCase()}" ${val <= 1 ? 'disabled' : ''}>${ico('minus')}</button>
              <span class="pbv2-cadence-val" aria-live="polite">${val}</span>
              <button type="button" class="pbv2-cadence-step" data-delta="1" aria-label="More ${label.toLowerCase()}" ${val >= max ? 'disabled' : ''}>${ico('plus')}</button>
            </div>
          `;
          el.querySelectorAll('.pbv2-cadence-step').forEach(b => {
            b.addEventListener('click', () => stepCadenceDays(field, Number(b.dataset.delta)));
          });
          steppers.appendChild(el);
        });
        box.appendChild(steppers);
        const hint = document.createElement('p');
        hint.className = 'pbv2-wd-hint';
        hint.textContent = cadenceSummary(c);
        box.appendChild(hint);
        box.appendChild(buildCyclePreview(c, ''));
      }
      return box;
    }

    /* ── Exercises step — mobile-first stacked layout ─ */
    function buildExercisesStep() {
      const wrap = document.createElement('div');
      wrap.id = 'pbv2ExWrap';
      wrap.innerHTML = `
        <div class="pbv2-step-heading pbv2-step-heading--tight">
          <h2>Build your days</h2>
          <p>Pick a day, search for exercises, tap to add.</p>
        </div>
        <div class="pbv2-day-tabs-row" id="pbv2DayPane"></div>
        <div class="pbv2-ex-stack" id="pbv2ExPane"></div>
      `;
      _renderDayPane(wrap.querySelector('#pbv2DayPane'));
      _renderExercisePane(wrap.querySelector('#pbv2ExPane'));
      return wrap;
    }

    /* ── Partial re-render for exercises (keeps picker query/category) ─ */
    function renderExercisesPane() {
      const dayPane = document.getElementById('pbv2DayPane');
      const exPane  = document.getElementById('pbv2ExPane');
      if (!dayPane || !exPane) { render(); return; }
      _renderDayPane(dayPane);
      _renderExercisePane(exPane);
      // Scroll newly added exercise card into view
      const cards = exPane.querySelectorAll('.pbv2-ex-card');
      if (cards.length) cards[cards.length - 1].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function _renderDayPane(host) {
      host.innerHTML = '';
      (draft.days || []).forEach(day => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pbv2-day-tab' + (day.dayId === selectedDayId ? ' active' : '');
        const exCount = (day.exercises || []).length;
        btn.innerHTML = `
          <span class="pbv2-day-tab-name">${esc(day.name)}</span>
          ${exCount ? `<span class="pbv2-day-tab-count">${exCount}</span>` : ''}
          <span class="pbv2-day-tab-actions">
            <span data-act="rename" data-id="${day.dayId}" title="Rename" role="button" aria-label="Rename day">${ico('pencil')}</span>
            <span data-act="delete" data-id="${day.dayId}" title="Delete" role="button" aria-label="Delete day">${ico('x')}</span>
          </span>
        `;
        btn.addEventListener('click', e => {
          const act = e.target.closest('[data-act]');
          if (act) {
            e.stopPropagation();
            if (act.dataset.act === 'rename') renameDay(act.dataset.id);
            else if (act.dataset.act === 'delete') deleteDay(act.dataset.id);
            return;
          }
          selectDay(day.dayId);
        });
        host.appendChild(btn);
      });

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'pbv2-day-tab pbv2-day-tab-add';
      addBtn.innerHTML = ico('plus') + '<span>Day</span>';
      addBtn.addEventListener('click', addDay);
      host.appendChild(addBtn);
    }

    /* ── Template helpers ─────────────────────────────────────── */

    /** Pull all workout templates the user has saved. */
    function _getAvailableTemplates() {
      // Prefer the in-memory cache populated when the Logbook Templates tab loads
      if (Array.isArray(window.resistanceTemplatesCache) && window.resistanceTemplatesCache.length) {
        return window.resistanceTemplatesCache;
      }
      // Fallback: read directly from localStorage
      const user = window.currentUser || localStorage.getItem('fitnessAppUser') || '';
      if (!user) return [];
      try {
        const raw = JSON.parse(localStorage.getItem(`managedTemplates_${user}`)) || [];
        return raw
          .map(t => ({
            id:   t.localId || t.id || String(Date.now()),
            name: t.name || 'Untitled',
            data: typeof t.data === 'string' ? JSON.parse(t.data) : t.data
          }))
          .filter(t => t.data && typeof t.data === 'object');
      } catch { return []; }
    }

    /** Load all exercises from a template into the currently selected day. */
    function _loadTemplateIntoDay(dayId, templateId) {
      if (!dayId) return;
      const tpl = _getAvailableTemplates().find(t => t.id === templateId);
      if (!tpl) return;

      const day = (draft.days || []).find(d => d.dayId === dayId);
      if (!day) return;

      const tplExercises = Array.isArray(tpl.data?.exercises) ? tpl.data.exercises : [];
      if (!tplExercises.length) {
        window.showToast('This template has no exercises.', 'warn');
        return;
      }

      // Map template exercise format → program-builder exercise format
      const mapped = tplExercises.map(ex => ({
        exerciseId: uuid(),
        name:       ex.name || 'Exercise',
        notes:      ex.notes || '',
        rirNote: '', rpeNote: '', progressionNotes: '',
        archetypeTags: [draft.archetype || 'general'],
        sets: (Array.isArray(ex.sets) && ex.sets.length
          ? ex.sets.map(s => ({
              setType: s.setType || 'straight',
              reps:    Number(s.targetReps)  || 8,
              weight:  Number(s.targetWeight) || null,
              rpe: null, rir: null, restSec: 120
            }))
          : [{ setType: 'straight', reps: 8, weight: null, rpe: null, rir: null, restSec: 120 }]
        )
      }));

      day.exercises = [...(day.exercises || []), ...mapped];
      persistDraft();
      renderExercisesPane();
      window.showToast(
        `"${tpl.name}" loaded — ${mapped.length} exercise${mapped.length !== 1 ? 's' : ''} added`,
        'success', 4000
      );
    }

    function _renderExercisePane(host) {
      host.innerHTML = '';

      if (!selectedDayId && draft.days?.length) selectedDayId = draft.days[0].dayId;
      const day = (draft.days || []).find(d => d.dayId === selectedDayId);

      if (!day) {
        host.innerHTML = '<div class="pbv2-no-exercises">Tap a day above to get started.</div>';
        return;
      }

      /* ── 1. Already-added exercises — always visible at top ─ */
      const addedSection = document.createElement('div');
      addedSection.className = 'pbv2-added-section';

      if ((day.exercises || []).length === 0) {
        addedSection.innerHTML = '<div class="pbv2-added-empty">No exercises yet — search below to add some.</div>';
      } else {
        const addedHeader = document.createElement('div');
        addedHeader.className = 'pbv2-added-header';
        addedHeader.innerHTML = `<span>${day.exercises.length} exercise${day.exercises.length !== 1 ? 's' : ''} in ${esc(day.name)}</span>`;
        addedSection.appendChild(addedHeader);

        (day.exercises || []).forEach(ex => {
          addedSection.appendChild(_buildExCard(day.dayId, ex));
        });
      }
      host.appendChild(addedSection);

      /* ── 2. Template loader ─ */
      const availableTpls = _getAvailableTemplates();
      if (availableTpls.length) {
        const strip = document.createElement('div');
        strip.className = 'pbv2-template-strip';
        const sel = document.createElement('select');
        sel.className = 'pbv2-template-select';
        sel.innerHTML = '<option value="">Load from template…</option>' +
          availableTpls.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'pbv2-template-load-btn';
        loadBtn.textContent = 'Load';
        loadBtn.addEventListener('click', () => {
          if (!sel.value) { window.showToast('Choose a template first.', 'warn'); return; }
          _loadTemplateIntoDay(selectedDayId, sel.value);
          sel.value = '';
        });
        strip.appendChild(sel);
        strip.appendChild(loadBtn);
        host.appendChild(strip);
      }

      /* ── 3. Exercise picker ─ */
      const picker = document.createElement('div');
      picker.className = 'pbv2-picker';

      const searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'pbv2-picker-search';
      searchInput.placeholder = 'Search or type any exercise…';
      searchInput.value = pickerQuery;
      searchInput.addEventListener('input', e => { pickerQuery = e.target.value; _updatePickerList(pickerList); });

      const catsRow = document.createElement('div');
      catsRow.className = 'pbv2-picker-cats';
      ['All', ...Object.keys(EXERCISE_LIB)].forEach(cat => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'pbv2-cat-pill' + (pickerCategory === cat ? ' active' : '');
        pill.textContent = cat;
        pill.addEventListener('click', () => {
          pickerCategory = cat;
          _updatePickerList(pickerList);
          catsRow.querySelectorAll('.pbv2-cat-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
        });
        catsRow.appendChild(pill);
      });

      picker.appendChild(searchInput);
      picker.appendChild(catsRow);

      const pickerList = document.createElement('div');
      pickerList.className = 'pbv2-picker-list';
      _updatePickerList(pickerList);
      picker.appendChild(pickerList);
      host.appendChild(picker);
    }

    function _updatePickerList(listEl) {
      listEl.innerHTML = '';
      const items = filteredExercises();
      if (!items.length) {
        listEl.innerHTML = '<div class="pbv2-picker-empty">No matches — type a name to add a custom exercise.</div>';
        return;
      }
      items.slice(0, 40).forEach(name => {
        const row = document.createElement('div');
        row.className = 'pbv2-picker-row';
        row.innerHTML = `<span class="pbv2-picker-row-name">${esc(name)}</span><span class="pbv2-picker-row-add">${ico('plus')}</span>`;
        row.addEventListener('click', () => {
          addExercise(name);
          // Clear search after adding
          pickerQuery = '';
          const inp = row.closest('.pbv2-picker')?.querySelector('.pbv2-picker-search');
          if (inp) inp.value = '';
          _updatePickerList(listEl);
        });
        listEl.appendChild(row);
      });
    }

    function _buildExCard(dayId, ex) {
      const card = document.createElement('div');
      card.className = 'pbv2-ex-card';

      const header = document.createElement('div');
      header.className = 'pbv2-ex-card-header';
      const siblings = ((draft.days || []).find(d => d.dayId === dayId) || {}).exercises || [];
      const pos = siblings.findIndex(e => e.exerciseId === ex.exerciseId);
      header.innerHTML = `
        <span class="pbv2-ex-card-name">${esc(ex.name)}</span>
        <span class="pbv2-ex-card-actions">
          <button type="button" class="pbv2-ex-card-move" data-move="-1" title="Move up" aria-label="Move ${esc(ex.name)} up"${pos <= 0 ? ' disabled' : ''}>&#8593;</button>
          <button type="button" class="pbv2-ex-card-move" data-move="1" title="Move down" aria-label="Move ${esc(ex.name)} down"${pos === -1 || pos >= siblings.length - 1 ? ' disabled' : ''}>&#8595;</button>
          <button type="button" class="pbv2-ex-card-remove" title="Remove exercise" aria-label="Remove exercise">${ico('x')}</button>
        </span>
      `;
      header.querySelector('.pbv2-ex-card-remove').addEventListener('click', () => removeExercise(dayId, ex.exerciseId));
      header.querySelectorAll('.pbv2-ex-card-move').forEach(btn => {
        btn.addEventListener('click', () => moveExercise(dayId, ex.exerciseId, Number(btn.dataset.move)));
      });
      card.appendChild(header);

      /* Sets table */
      const table = document.createElement('table');
      table.className = 'pbv2-sets-table';
      table.innerHTML = `
        <thead><tr>
          <th>#</th><th>Reps</th><th>Weight</th><th>RPE</th><th></th>
        </tr></thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector('tbody');
      (ex.sets || []).forEach((s, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="pbv2-set-n">${idx + 1}</td>
          <td><input type="number" min="1" max="100" step="1" value="${s.reps ?? ''}" placeholder="—"></td>
          <td><input type="text" inputmode="decimal" autocomplete="off" value="${s.weight ?? ''}" placeholder="—"></td>
          <td><input type="number" min="1" max="10" step="0.5" value="${s.rpe ?? ''}" placeholder="—"></td>
          <td><button type="button" class="pbv2-del-set-btn" title="Remove set" aria-label="Remove set">${ico('x')}</button></td>
        `;
        const [repsInp, weightInp, rpeInp] = tr.querySelectorAll('input');
        repsInp.addEventListener('change', e => updateSetField(dayId, ex.exerciseId, idx, 'reps', e.target.value));
        weightInp.addEventListener('change', e => updateSetField(dayId, ex.exerciseId, idx, 'weight', e.target.value));
        rpeInp.addEventListener('change', e => updateSetField(dayId, ex.exerciseId, idx, 'rpe', e.target.value));
        tr.querySelector('button').addEventListener('click', () => removeSet(dayId, ex.exerciseId, idx));
        tbody.appendChild(tr);
      });
      card.appendChild(table);

      const addSetBtn = document.createElement('button');
      addSetBtn.type = 'button';
      addSetBtn.className = 'pbv2-add-set-btn';
      addSetBtn.innerHTML = ico('plus') + '<span>Add Set</span>';
      addSetBtn.addEventListener('click', () => addSet(dayId, ex.exerciseId));
      card.appendChild(addSetBtn);

      return card;
    }

    /* ── Schedule step ─ */
    function buildScheduleStep() {
      if (isAsync()) return buildAsyncScheduleStep();
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pbv2-step-heading">
          <h2>When do you train?</h2>
          <p>Pick your training days and an optional start date.</p>
        </div>
        <div class="pbv2-schedule-body">
          <p class="pbv2-schedule-label">Start date (optional)</p>
          <input type="date" id="pbv2StartDate" class="pbv2-date-input" value="${esc(draft.schedule?.startDate || '')}">

          <p class="pbv2-schedule-label">Training days</p>
          <div class="pbv2-weekday-row" id="pbv2WdRow"></div>
          <p class="pbv2-wd-hint" id="pbv2WdHint"></p>
        </div>
      `;

      wrap.querySelector('#pbv2StartDate').addEventListener('change', e => {
        draft.schedule = draft.schedule || { startDate: '', weekdays: [] };
        draft.schedule.startDate = e.target.value;
        persistDraft();
      });

      const wdRow = wrap.querySelector('#pbv2WdRow');
      const hint  = wrap.querySelector('#pbv2WdHint');

      function updateHint() {
        const count = (draft.schedule?.weekdays || []).length;
        hint.textContent = count ? `${count} day${count !== 1 ? 's' : ''} / week selected.` : 'Tap days to select.';
      }

      WEEKDAYS.forEach((label, i) => {
        const wd = i + 1;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pbv2-wd-btn' + ((draft.schedule?.weekdays || []).includes(wd) ? ' active' : '');
        btn.textContent = label;
        btn.addEventListener('click', () => {
          draft.schedule = draft.schedule || { startDate: '', weekdays: [] };
          const set = new Set(draft.schedule.weekdays || []);
          set.has(wd) ? set.delete(wd) : set.add(wd);
          draft.schedule.weekdays = Array.from(set).sort((a, b) => a - b);
          btn.classList.toggle('active', set.has(wd));
          persistDraft();
          updateHint();
        });
        wdRow.appendChild(btn);
      });

      updateHint();
      return wrap;
    }

    function buildAsyncScheduleStep() {
      const c = cadence();
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pbv2-step-heading">
          <h2>When do you train?</h2>
          <p>Your split runs ${c.onDays} on / ${c.offDays} off from the day you start, whatever weekday that is.</p>
        </div>
        <div class="pbv2-schedule-body">
          <p class="pbv2-schedule-label">Start date (optional)</p>
          <input type="date" id="pbv2StartDate" class="pbv2-date-input" value="${esc(draft.schedule?.startDate || '')}">
          <p class="pbv2-schedule-label">Your cycle</p>
          <p class="pbv2-wd-hint">${esc(cadenceSummary(c))}</p>
          <div id="pbv2CycleSlot"></div>
          <button type="button" class="pbv2-advanced-btn" id="pbv2EditCadenceBtn">${ico('pencil')}<span>Change days on / off</span></button>
        </div>
      `;
      const slot = wrap.querySelector('#pbv2CycleSlot');
      slot.appendChild(buildCyclePreview(c, draft.schedule?.startDate || ''));
      wrap.querySelector('#pbv2StartDate').addEventListener('change', e => {
        ensureSchedule().startDate = e.target.value;
        persistDraft();
        slot.innerHTML = '';
        slot.appendChild(buildCyclePreview(c, e.target.value));
      });
      wrap.querySelector('#pbv2EditCadenceBtn').addEventListener('click', () => goToStep('split'));
      return wrap;
    }

    /* ── Save step ─ */
    function buildSaveStep() {
      const summary = core.computeProgramSummary(draft);
      const splitLabels = { fullbody: 'Full Body', upperlower: 'Upper/Lower', ppl: 'Push/Pull/Legs', custom: 'Custom' };
      const goalLabels  = { strength: 'Strength', hypertrophy: 'Muscle Growth', 'fat-loss': 'Fat Loss', general: 'General Fitness' };
      const wdNames = isAsync()
        ? `${cadence().onDays} on / ${cadence().offDays} off`
        : (draft.schedule?.weekdays || []).map(d => WEEKDAYS[d - 1]).join(', ');

      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pbv2-step-heading">
          <h2>Save your program</h2>
          <p>Give it a name, then hit Save.</p>
        </div>
        <div class="pbv2-save-body">
          <input type="text" id="pbv2TitleInput" class="pbv2-title-input"
            placeholder="Program title (e.g., My 4-Day Bulk)" value="${esc(draft.title || draft.name || '')}">

          <div class="pbv2-summary-card">
            <div class="pbv2-summary-row">
              <span class="pbv2-summary-label">Goal</span>
              <span class="pbv2-summary-value">${esc(goalLabels[draft.archetype] || draft.archetype)}</span>
            </div>
            <div class="pbv2-summary-row">
              <span class="pbv2-summary-label">Split</span>
              <span class="pbv2-summary-value">${esc(splitLabels[draft.split?.type] || draft.split?.type || '—')}</span>
            </div>
            <div class="pbv2-summary-row">
              <span class="pbv2-summary-label">Days</span>
              <span class="pbv2-summary-value">${summary.dayCount}</span>
            </div>
            <div class="pbv2-summary-row">
              <span class="pbv2-summary-label">Exercises</span>
              <span class="pbv2-summary-value">${summary.exerciseCount}</span>
            </div>
            <div class="pbv2-summary-row">
              <span class="pbv2-summary-label">Schedule</span>
              <span class="pbv2-summary-value">${esc(wdNames || 'Not set')}</span>
            </div>
          </div>

          <button type="button" class="pbv2-save-btn" id="pbv2SaveFinalBtn"><span>Save Program</span>${ico('check')}</button>
          <button type="button" class="pbv2-advanced-btn pbv2-advanced-btn--block" id="pbv2AuditBtn">${ico('target')}<span>Find gaps</span></button>
          <button type="button" class="pbv2-advanced-btn pbv2-advanced-btn--block" id="pbv2ExportPdfBtn">${ico('fileText')}<span>Export as PDF</span></button>

          <details class="pbv2-save-advanced">
            <summary>Advanced — Templates &amp; Client Assignment</summary>
            <div class="pbv2-save-advanced-body">
              <label>Progression notes
                <textarea id="pbv2ProgNotes" rows="2" placeholder="e.g., Add 2.5 kg each week...">${esc(draft.progressionNotes || '')}</textarea>
              </label>
              <div class="pbv2-advanced-btn-row">
                <button type="button" class="pbv2-advanced-btn" id="pbv2SaveTplBtn">${ico('save')}<span>Save as Template</span></button>
              </div>
              <label>Client name
                <input type="text" id="pbv2ClientName" placeholder="e.g., Alex Smith" value="${esc(advancedForm.clientName)}">
              </label>
              <label>Assignment notes (optional)
                <textarea id="pbv2AssignNotes" rows="2" placeholder="optional">${esc(advancedForm.assignmentNotes)}</textarea>
              </label>
              <div class="pbv2-advanced-btn-row">
                <button type="button" class="pbv2-advanced-btn" id="pbv2AssignBtn">${ico('users')}<span>Assign to Client</span></button>
              </div>
            </div>
          </details>
        </div>
      `;

      wrap.querySelector('#pbv2TitleInput').addEventListener('input', e => {
        draft.title = e.target.value;
        draft.name  = e.target.value;
        persistDraft();
      });
      wrap.querySelector('#pbv2ProgNotes').addEventListener('input', e => {
        draft.progressionNotes = e.target.value;
        persistDraft();
      });
      wrap.querySelector('#pbv2ClientName').addEventListener('input', e => { advancedForm.clientName = e.target.value; });
      wrap.querySelector('#pbv2AssignNotes').addEventListener('input', e => { advancedForm.assignmentNotes = e.target.value; });

      wrap.querySelector('#pbv2SaveFinalBtn').addEventListener('click', saveFinal);
      wrap.querySelector('#pbv2AuditBtn').addEventListener('click', () => {
        if (!window.ProgramAudit) return;
        let before = null;
        window.ProgramAudit.open({
          title: 'Gaps in this program',
          getProgram: () => draft,
          apply: changed => { before = draft; draft = core.normalizeDraft(changed); persistDraft(); },
          undo: () => { if (before) { draft = before; before = null; persistDraft(); } },
          onClose: render,
        });
      });
      wrap.querySelector('#pbv2ExportPdfBtn').addEventListener('click', () => exportProgramPDF(core.normalizeDraft(draft)));
      wrap.querySelector('#pbv2SaveTplBtn').addEventListener('click', saveTemplate);
      wrap.querySelector('#pbv2AssignBtn').addEventListener('click', assignToClient);

      return wrap;
    }

    /* ── Initial render ─ */
    render();
  }

  /* ══════════════════════════════════════════════════════════════
     AI PROGRAM ANALYSER
  ══════════════════════════════════════════════════════════════ */

  function deriveRepsString(sets) {
    if (!Array.isArray(sets) || !sets.length) return '?';
    const vals = sets.map(s => Number(s.reps || 0)).filter(Boolean);
    if (!vals.length) return '?';
    const mn = Math.min(...vals), mx = Math.max(...vals);
    return mn === mx ? String(mn) : `${mn}-${mx}`;
  }

  function normaliseProgramForApi(prog) {
    return {
      name: prog.name || prog.title || 'Untitled',
      days: (prog.days || []).map((day, i) => ({
        name: day.name || `Day ${i + 1}`,
        exercises: (day.exercises || []).map(ex => ({
          name: ex.name || 'Unknown',
          sets: Array.isArray(ex.sets) ? ex.sets.length : (ex.sets || 3),
          reps: Array.isArray(ex.sets) ? deriveRepsString(ex.sets) : (ex.reps || '?'),
          restSeconds: Array.isArray(ex.sets)
            ? (ex.sets[0]?.restSec || 120)
            : (ex.restSeconds || ex.restSec || 120),
        })),
      })),
    };
  }

  async function analyseProgram(prog, panelEl) {
    if (typeof window.markAiUserAction === 'function') window.markAiUserAction('program-analyser');
    const cacheKey = prog.programId || prog.id || (prog.name || 'prog').replace(/\s+/g, '_');
    const storageKey = `aiProgramAnalysis_${cacheKey}`;

    function renderResult(data, fromCache) {
      const issuesHtml = (data.issues || []).map(s =>
        `<li class="prog-ai-item"><span class="prog-ai-item-icon prog-ai-item-icon--warn">${ico('alertTriangle')}</span>${s}</li>`
      ).join('') || '<li class="prog-ai-item">None identified.</li>';

      const suggestionsHtml = (data.suggestions || []).map(s =>
        `<li class="prog-ai-item"><span class="prog-ai-item-icon">${ico('lightbulb')}</span>${s}</li>`
      ).join('') || '<li class="prog-ai-item">No suggestions.</li>';

      panelEl.innerHTML = `
        <div class="prog-ai-verdict">
          <div class="prog-ai-verdict-label">Verdict</div>
          <div>${data.verdict || '—'}</div>
        </div>
        <div class="prog-ai-section">
          <div class="prog-ai-section-title">Issues</div>
          <ul class="prog-ai-list">${issuesHtml}</ul>
        </div>
        <div class="prog-ai-section">
          <div class="prog-ai-section-title">Suggestions</div>
          <ul class="prog-ai-list">${suggestionsHtml}</ul>
        </div>
        <div class="prog-ai-footer">
          ${fromCache ? '<span class="prog-ai-cached">Cached result</span>' : ''}
          <button type="button" class="prog-ai-reanalyse">${ico('refresh')}<span>Re-analyse</span></button>
        </div>
      `;

      panelEl.querySelector('.prog-ai-reanalyse').addEventListener('click', () => {
        localStorage.removeItem(storageKey);
        panelEl.innerHTML = '';
        analyseProgram(prog, panelEl);
      });
    }

    // Check cache first
    const cached = localStorage.getItem(storageKey);
    if (cached) {
      try {
        renderResult(JSON.parse(cached), true);
        return;
      } catch {}
    }

    // Loading state
    panelEl.innerHTML = `
      <div class="prog-ai-loading">
        <div class="prog-ai-spinner"></div>
        <span>Analysing program…</span>
      </div>
    `;

    // Gather settings context
    const u = (typeof getActiveUsername === 'function' ? getActiveUsername() : null)
      || (typeof window.getActiveUsername === 'function' ? window.getActiveUsername() : null)
      || localStorage.getItem('currentUser') || localStorage.getItem('username') || 'anonymous';
    let trainingMode = 'general', experienceLevel = 'intermediate';
    try {
      const settings = JSON.parse(localStorage.getItem(`settings_${u}`) || '{}');
      trainingMode = settings.profile?.athleteArchetype || trainingMode;
      experienceLevel = settings.profile?.experienceLevel || experienceLevel;
    } catch {}

    const serverUrl = (typeof window.SERVER_URL !== 'undefined' ? window.SERVER_URL : '')
      || 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);

      const res = await fetch(`${serverUrl}/api/ai/program-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(typeof getAuthHeaders === 'function' ? getAuthHeaders() : {}) },
        body: JSON.stringify({
          program: normaliseProgramForApi(prog),
          trainingMode,
          experienceLevel,
          goal: prog.archetype || 'general',
          daysPerWeek: (prog.days || []).length,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (err.error === 'AI_NOT_CONFIGURED') {
          panelEl.innerHTML = '<div class="prog-ai-loading">AI analysis is not enabled on this server.</div>';
        } else {
          panelEl.innerHTML = '<div class="prog-ai-loading prog-ai-loading--err">Analysis failed. Please try again.</div>';
        }
        return;
      }

      const data = await res.json();
      localStorage.setItem(storageKey, JSON.stringify(data));
      renderResult(data, false);
    } catch (err) {
      if (err.name === 'AbortError') {
        panelEl.innerHTML = '<div class="prog-ai-loading prog-ai-loading--err">Request timed out. Please try again.</div>';
      } else if (!navigator.onLine) {
        panelEl.innerHTML = '<div class="prog-ai-loading">You are offline. Connect to the internet to analyse programs.</div>';
      } else {
        panelEl.innerHTML = '<div class="prog-ai-loading prog-ai-loading--err">Analysis failed. Please try again.</div>';
      }
    }
  }

  /* ══════════════════════════════════════════════════════════════
     MY PROGRAMS — list view
  ══════════════════════════════════════════════════════════════ */

  // Coach data arrives after the list may already be on screen.
  document.addEventListener('pc:coach-programs-changed', () => {
    const listView = document.getElementById('progListView');
    if (listView && listView.style.display !== 'none' && listView.offsetParent !== null) renderProgramList();
  });

  // Screens that put the active program's sessions in (Today, the Log tab,
  // the calendar) re-read it; the coach sees the change on the next share.
  function activeProgramChanged() {
    if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
    if (typeof window.pushCoachShare === 'function') window.pushCoachShare({ force: true });
    document.dispatchEvent(new CustomEvent('pc:active-program-changed'));
  }

  // Stop following the active program. It stays in My Programs; logged
  // workouts are kept. Start it again from the Library or Builder.
  function stopFollowing(id, name) {
    return window.showConfirm(
      `Stop following "${name}"? Today and your calendar stop showing its sessions. It stays in My Programs and your logged workouts are kept.`,
      { confirmText: 'Stop program', danger: true }
    ).then(ok => {
      if (!ok) return false;
      const core = window.programBuilderV2Core;
      const res = core ? core.stopProgram(window, id, { userId: getUserId() }) : { stopped: false };
      if (!res.stopped) return false;
      activeProgramChanged();
      showToast(`Stopped following ${name}.`);
      renderProgramList();
      return true;
    });
  }

  function renderProgramList() {
    const container = document.getElementById('progListContainer');
    if (!container) return;

    const core = window.programBuilderV2Core;
    if (!core) { container.innerHTML = '<div class="mx-empty">Core not loaded.</div>'; return; }

    const programs = core.loadPrograms(window);

    // Free accounts: one custom program (see plan-limits.js).
    const limits = window.PlanLimits;
    const free = !!limits && !limits.isPaid();
    const used = free ? limits.customProgramCount(programs) : 0;
    const atLimit = free && used >= limits.FREE_CUSTOM_PROGRAMS;

    const header = document.createElement('div');
    header.className = 'prog-list-header';
    header.innerHTML = `
      <h2>My Programs</h2>
      <div class="prog-list-header-actions">
        <button type="button" class="prog-list-cal-btn" data-calendar-sync aria-label="Add your program to your calendar">${ico('calendar')}<span>Calendar</span></button>
        <button type="button" class="prog-list-new-btn" onclick="${atLimit ? 'PlanLimits.upgrade()' : "showProgramView('build')"}">${ico(atLimit ? 'lock' : 'plus')}<span>New Program</span></button>
      </div>
    `;

    container.innerHTML = '';
    container.appendChild(header);

    if (free) {
      const planLine = document.createElement('div');
      planLine.className = 'prog-list-plan';
      planLine.innerHTML = `<span>Free plan · ${Math.min(used, limits.FREE_CUSTOM_PROGRAMS)} of ${limits.FREE_CUSTOM_PROGRAMS} custom program used</span>`
        + `<button type="button" class="plan-history-link" onclick="PlanLimits.upgrade()">Unlimited with Pro</button>`;
      container.appendChild(planLine);
    }

    // Programs the coach sent that aren't started yet (src/js/client-coaching.js).
    // Starting one copies it into this list and makes it the active program.
    const fromCoach = typeof window.coachProgramsToStart === 'function' ? window.coachProgramsToStart() : [];
    fromCoach.forEach(item => {
      const card = document.createElement('div');
      card.className = 'prog-card prog-card--coach';
      const freq = item.frequency.length ? ' · ' + item.frequency.join(', ') : '';
      card.innerHTML = `
        <div class="prog-card-badges">
          <span class="prog-badge prog-badge--coach">${ico('users')}<span>From ${esc(item.coachUsername || 'your coach')}</span></span>
          <span class="prog-badge prog-badge--new">${item.updated ? 'Updated' : 'New'}</span>
        </div>
        <div class="prog-card-title">${esc(item.title)}</div>
        <div class="prog-card-meta">${item.days} day${item.days !== 1 ? 's' : ''} a week${esc(freq)}</div>
        <div class="prog-card-actions">
          <button type="button" class="prog-card-load prog-card-start">${item.updated ? 'Start new version' : 'Start program'}</button>
        </div>
      `;
      const btn = card.querySelector('.prog-card-start');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const start = item.kind === 'plan' ? window.startCoachPlanProgram : window.startCoachProgram;
        const ok = typeof start === 'function' ? await start(item.coachUid) : false;
        if (ok) renderProgramList(); else btn.disabled = false;
      });
      container.appendChild(card);
    });

    // The program Today follows. A started copy can outlive its My Programs
    // entry, so show it on its own when no card below matches it.
    const active = core.activeProgramRecord ? core.activeProgramRecord(window, { userId: getUserId() }) : null;
    const isActive = p => !!active && sameProg(p, active.programId);
    if (active && !programs.some(isActive)) {
      const started = readList(startedKey()).find(isActive);
      const name = (started && (started.name || started.title)) || active.programName || 'Your program';
      const card = document.createElement('div');
      card.className = 'prog-card prog-card--active';
      card.innerHTML = `
        <div class="prog-card-badges"><span class="prog-badge prog-badge--active">Following</span></div>
        <div class="prog-card-title">${esc(name)}</div>
        <div class="prog-card-meta">Today and your calendar follow this program.</div>
        <button type="button" class="prog-card-stop">${ico('x')}<span>Stop following</span></button>
      `;
      card.querySelector('.prog-card-stop').addEventListener('click', () => stopFollowing(active.programId, name));
      container.appendChild(card);
    }

    if (!programs.length) {
      const empty = document.createElement('div');
      empty.className = 'prog-list-empty';
      empty.innerHTML = `
        <span class="prog-list-empty-icon">${ico('dumbbell')}</span>
        <p>No programs saved yet.</p>
        <button type="button" class="prog-list-empty-btn" onclick="showProgramView('build')">Build Your First Program</button>
      `;
      container.appendChild(empty);
      return;
    }

    const splitLabels = { fullbody: 'Full Body', upperlower: 'Upper/Lower', ppl: 'PPL', custom: 'Custom' };
    const goalLabels  = { strength: 'Strength', hypertrophy: 'Hypertrophy', 'fat-loss': 'Fat Loss', general: 'General' };
    const phone = !!(window.ProgramQuickAdjust && window.ProgramQuickAdjust.isPhone());

    programs.slice().reverse().forEach((prog, revIdx) => {
      const origIdx = programs.length - 1 - revIdx;
      const exCount = Array.isArray(prog.days)
        ? prog.days.reduce((n, d) => n + (d.exercises?.length || 0), 0)
        : 0;
      const dayCount = Array.isArray(prog.days) ? prog.days.length : 0;
      const splitLabel = splitLabels[prog.split?.type] || prog.split?.type || '—';
      const goalLabel  = goalLabels[prog.archetype] || prog.archetype || '—';

      const following = isActive(prog);
      const card = document.createElement('div');
      card.className = 'prog-card' + (following ? ' prog-card--active' : '');
      card.innerHTML = `
        <div class="prog-card-title">${esc(prog.name || prog.title || 'Untitled Program')}</div>
        <div class="prog-card-meta">${dayCount} day${dayCount !== 1 ? 's' : ''} · ${exCount} exercise${exCount !== 1 ? 's' : ''}</div>
        <div class="prog-card-badges">
          ${following ? '<span class="prog-badge prog-badge--active">Following</span>' : ''}
          <span class="prog-badge">${esc(splitLabel)}</span>
          <span class="prog-badge">${esc(goalLabel)}</span>
          ${prog.schedule?.mode === 'async' && Number(prog.schedule.onDays) >= 1 ? `<span class="prog-badge">${esc(`${prog.schedule.onDays} on / ${prog.schedule.offDays} off`)}</span>` : ''}
        </div>
        <div class="prog-card-actions">
          <button type="button" class="prog-card-load" data-idx="${origIdx}">Load into Builder</button>
          ${phone && progId(prog) ? `<button type="button" class="prog-card-adjust" data-idx="${origIdx}">${ico('sliders')}<span>Adjust</span></button>` : ''}
          <button type="button" class="prog-card-export" data-idx="${origIdx}" title="Export as PDF">${ico('fileText')}<span>PDF</span></button>
          <button type="button" class="prog-card-del" data-idx="${origIdx}">Delete</button>
        </div>
        ${following ? `<button type="button" class="prog-card-stop">${ico('x')}<span>Stop following</span></button>` : ''}
        ${progId(prog) && window.ProgramAudit ? `<button type="button" class="prog-card-audit">${ico('target')}<span>Find gaps</span></button>` : ''}
        <button type="button" class="prog-card-analyse">${ico('sparkles')}<span>Analyse with AI</span></button>
        <p class="ai-usage-note" data-ai-usage hidden></p>
      `;

      card.querySelector('.prog-card-export').addEventListener('click', () => exportProgramPDF(prog));

      const stopBtn = card.querySelector('.prog-card-stop');
      if (stopBtn) stopBtn.addEventListener('click', () => stopFollowing(progId(prog), prog.name || prog.title || 'this program'));

      const adjustBtn = card.querySelector('.prog-card-adjust');
      if (adjustBtn) adjustBtn.addEventListener('click', () => window.openProgramQuickAdjust(progId(prog)));

      const auditBtn = card.querySelector('.prog-card-audit');
      if (auditBtn) auditBtn.addEventListener('click', () => openSavedAudit(progId(prog), prog.name || prog.title));

      card.querySelector('.prog-card-load').addEventListener('click', () => {
        // Load this program into the draft and switch to builder
        const core = window.programBuilderV2Core;
        if (!core) return;
        const userId = (window.getActiveUsername && window.getActiveUsername()) ||
          localStorage.getItem('username') || localStorage.getItem('Username') || 'anonymous';
        const fresh = core.normalizeDraft(programs[origIdx]);
        core.saveDraft(userId, fresh);
        // Force re-init of builder
        const builderMount = document.getElementById('programBuilderV2Mount');
        if (builderMount) {
          builderMount.__pbv2Mounted = false;
          builderMount.innerHTML = '';
        }
        const builderContainer = document.getElementById('programBuilderContainer');
        if (builderContainer) builderContainer.__programBuilderMounted = false;
        phoneMode = 'build';
        showProgramView('build');
        if (typeof window.initProgramBuilder === 'function') window.initProgramBuilder();
      });

      card.querySelector('.prog-card-del').addEventListener('click', () => {
        const name = prog.name || prog.title || 'this program';
        const msg = following
          ? `Delete "${name}"? You're following it, so Today and your calendar stop showing its sessions. Logged workouts are kept.`
          : `Delete "${name}"?`;
        window.showConfirm(msg, { danger: true }).then(ok => {
          if (!ok) return;
          const core = window.programBuilderV2Core;
          if (!core) return;
          const all = core.loadPrograms(window);
          all.splice(origIdx, 1);
          core.savePrograms(window, all);
          // Deleting a program also stops it feeding Today, the Log tab and the
          // calendar: clear it as the active program and drop its started copy.
          const id = progId(prog);
          if (id && !all.some(p => sameProg(p, id))) {
            const res = core.stopProgram(window, id, { userId: getUserId(), removeCopy: true });
            if (res.stopped || res.removedCopy) activeProgramChanged();
          }
          renderProgramList();
        });
      });

      // Analysis panel lives directly below the card
      const analysisPanel = document.createElement('div');
      analysisPanel.className = 'prog-ai-panel';
      analysisPanel.style.display = 'none';

      card.querySelector('.prog-card-analyse').addEventListener('click', () => {
        if (analysisPanel.style.display !== 'none') {
          analysisPanel.style.display = 'none';
          return;
        }
        analysisPanel.style.display = 'block';
        analyseProgram(prog, analysisPanel);
      });

      container.appendChild(card);
      if (window.PocketCoachAiUsage) window.PocketCoachAiUsage.render();
      container.appendChild(analysisPanel);
    });
  }

  /* ══════════════════════════════════════════════════════════════
     GLOBAL: switch between Build / List views
  ══════════════════════════════════════════════════════════════ */

  window.showProgramView = function showProgramView(view) {
    const builderContainer = document.getElementById('programBuilderContainer');
    const listView         = document.getElementById('progListView');
    const libraryView      = document.getElementById('progLibraryView');
    const planView         = document.getElementById('progPlanView');
    const btns             = document.querySelectorAll('#progTopNav .prog-top-btn');
    const setActive = (n) => btns.forEach((b, i) => b.classList.toggle('active', i === n));

    if (libraryView) libraryView.style.display = view === 'library' ? '' : 'none';
    if (planView) planView.style.display = view === 'plan' ? '' : 'none';

    if (view === 'plan') {
      if (builderContainer) builderContainer.style.display = 'none';
      if (listView) listView.style.display = 'none';
      setActive(3);
      if (window.MyPlan) window.MyPlan.showMyPlan(planView);
    } else if (view === 'library') {
      if (builderContainer) builderContainer.style.display = 'none';
      if (listView) listView.style.display = 'none';
      setActive(2);
      if (window.PremiumLibrary) window.PremiumLibrary.show();
    } else if (view === 'list') {
      if (builderContainer) builderContainer.style.display = 'none';
      if (listView) {
        listView.style.display = '';
        renderProgramList();
        // Fetch what the coach sent if it's stale; the list re-renders when it lands.
        if (typeof window.refreshYourCoach === 'function') window.refreshYourCoach(5 * 60 * 1000);
      }
      setActive(1);
    } else {
      if (builderContainer) builderContainer.style.display = '';
      if (listView) listView.style.display = 'none';
      setActive(0);
      // Init if not already mounted
      if (typeof window.initProgramBuilder === 'function') window.initProgramBuilder();
    }
  };

  window.initProgramTabV2 = initProgramTabV2;

  /* ══════════════════════════════════════════════════════════════
     PHONE: quick adjust next to the full builder
     The Build view keeps the full wizard on phones too. A Builder /
     Quick adjust switch above it opens the small panel for "add 2 sets
     to bench", "less chest this week" on a program you already have
     (program-quick-adjust.js); My Programs → Adjust jumps straight there.
  ══════════════════════════════════════════════════════════════ */

  let phoneMode = 'build';      // 'build' (full wizard) | 'adjust' (quick adjust)
  let phoneProgramId = null;    // the program picked in the Adjust view
  let phoneUndo = null;         // { id, stores: { key: programBefore } }

  const progId = p => (p && (p.programId || p.id)) || null;
  const sameProg = (p, id) => !!p && !!id && (p.programId === id || p.id === id);

  function startedKey() { return 'programs_' + getUserId(); }
  function readList(key) {
    try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (_e) { return []; }
  }
  function activeProgramId() {
    for (const k of ['activeProgram_' + getUserId(), 'activeProgram']) {
      try { const a = JSON.parse(localStorage.getItem(k) || 'null'); if (a && a.programId) return a.programId; } catch (_e) { /* ignore */ }
    }
    return null;
  }

  // Saved programs (My Programs) plus started copies (programs_<user>,
  // what Today follows) that aren't in My Programs, newest first.
  function phonePrograms() {
    const saved = readList('programs');
    const started = readList(startedKey()).filter(p => progId(p) && !saved.some(s => sameProg(s, progId(p))));
    return saved.concat(started).filter(p => progId(p)).reverse();
  }

  // Write a changed program back to every store that holds it, keeping each
  // copy's own fields (a started copy keeps its startDate).
  function writeProgram(id, changed) {
    const before = {};
    ['programs', startedKey()].forEach(key => {
      const list = readList(key);
      const i = list.findIndex(p => sameProg(p, id));
      if (i === -1) return;
      before[key] = list[i];
      list[i] = { ...list[i], days: changed.days, ...(changed.weeks ? { weeks: changed.weeks } : {}), updatedAt: new Date().toISOString() };
      if (!changed.days) delete list[i].days;
      localStorage.setItem(key, JSON.stringify(list));
    });
    if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
    return before;
  }

  // Put back what writeProgram() returned.
  function restoreProgram(id, stores) {
    Object.entries(stores).forEach(([key, prev]) => {
      const list = readList(key);
      const i = list.findIndex(p => sameProg(p, id));
      if (i !== -1) { list[i] = prev; localStorage.setItem(key, JSON.stringify(list)); }
    });
    if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
  }

  // My Programs → Find gaps (program-audit.js).
  function openSavedAudit(id, name) {
    let before = null;
    let touched = false;
    window.ProgramAudit.open({
      title: 'Gaps in ' + (name || 'this program'),
      getProgram: () => phonePrograms().find(p => sameProg(p, id)),
      apply: changed => { before = writeProgram(id, changed); touched = true; },
      undo: () => { if (before) { restoreProgram(id, before); before = null; } },
      onClose: () => { if (touched) renderProgramList(); },
    });
  }

  function renderPhoneAdjust(mount) {
    const Q = window.ProgramQuickAdjustCore;
    const programs = phonePrograms();
    if (!programs.some(p => sameProg(p, phoneProgramId))) {
      const active = activeProgramId();
      phoneProgramId = progId(programs.find(p => sameProg(p, active)) || programs[0]);
    }
    const current = () => phonePrograms().find(p => sameProg(p, phoneProgramId));
    const prog = current();
    const active = activeProgramId();
    const multiWeek = prog && Array.isArray(prog.weeks) && prog.weeks.length > 1;

    mount.innerHTML = `
      <div class="pqa-phone">
        ${programs.length ? `
        <section class="pod mx-pod">
          <div class="mx-field">
            <label class="mx-lbl" for="pqaProgram">Program</label>
            <div class="mx-well"><select id="pqaProgram">
              ${programs.map(p => `<option value="${esc(progId(p))}"${sameProg(p, phoneProgramId) ? ' selected' : ''}>${esc(p.name || p.title || 'Untitled Program')}${sameProg(p, active) ? ' (active)' : ''}</option>`).join('')}
            </select></div>
          </div>
          ${multiWeek ? `<p class="mx-sub">Changes apply to every week of this program except deloads.</p>` : ''}
        </section>
        <div id="pqaHost"></div>` : `
        <section class="pod mx-pod">
          <div class="mx-empty">No programs yet. Build one in the Builder, generate one with AI, or pick one from the Library, then fine-tune it here.</div>
        </section>`}
      </div>`;

    const select = mount.querySelector('#pqaProgram');
    if (select) select.addEventListener('change', () => { phoneProgramId = select.value; phoneUndo = null; renderPhoneAdjust(mount); });

    const host = mount.querySelector('#pqaHost');
    if (!host || !Q || !window.ProgramQuickAdjust) return;
    window.ProgramQuickAdjust.render(host, {
      resetUndo: !phoneUndo,
      getRows: () => Q.rowsFromDays(Q.baseDays(current())),
      apply: async (plan, action) => {
        const p = current();
        if (!p) throw new Error('That program is gone. Pick another.');
        const changed = Q.applyToProgram(p, plan, action, window.ProgramQuickAdjust.muscleOf);
        phoneUndo = { id: progId(p), stores: writeProgram(progId(p), changed) };
      },
      undo: async () => {
        if (!phoneUndo) return;
        restoreProgram(phoneUndo.id, phoneUndo.stores);
        phoneUndo = null;
      },
    });
  }

  // Open the phone Adjust view on one program (My Programs → Adjust).
  window.openProgramQuickAdjust = function (id) {
    phoneProgramId = id || phoneProgramId;
    phoneUndo = null;
    phoneMode = 'adjust';
    window.showProgramView('build');
  };

  // Phone: the Builder / Quick adjust switch above the Build view. The
  // wizard keeps its own mount (and state) while Quick adjust is showing.
  function phoneModeBar(container, mount) {
    let bar = document.getElementById('programPhoneModeBar');
    let adjust = document.getElementById('programQuickAdjustMount');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'programPhoneModeBar';
      bar.className = 'mx-segs pqa-modebar';
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Build or adjust');
      bar.innerHTML = `
        <button type="button" data-pmode="build">${ico('pencil')}<span>Builder</span></button>
        <button type="button" data-pmode="adjust">${ico('sliders')}<span>Quick adjust</span></button>`;
      container.insertBefore(bar, mount);
      bar.addEventListener('click', e => {
        const b = e.target.closest('button[data-pmode]');
        if (!b || b.dataset.pmode === phoneMode) return;
        phoneMode = b.dataset.pmode;
        if (phoneMode === 'adjust') phoneUndo = null;
        window.initProgramBuilder();
      });
    }
    if (!adjust) {
      adjust = document.createElement('div');
      adjust.id = 'programQuickAdjustMount';
      container.insertBefore(adjust, mount.nextSibling);
    }
    bar.querySelectorAll('button[data-pmode]').forEach(b => {
      const on = b.dataset.pmode === phoneMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    return { bar, adjust };
  }

  function hidePhoneModeBar() {
    const bar = document.getElementById('programPhoneModeBar');
    const adjust = document.getElementById('programQuickAdjustMount');
    if (bar) bar.style.display = 'none';
    if (adjust) { adjust.style.display = 'none'; adjust.innerHTML = ''; }
  }

  // Wire up the entry point called by the tab switcher
  window.initProgramBuilder = function () {
    let mount = document.getElementById('programBuilderV2Mount');
    if (!mount) {
      const container = document.getElementById('programBuilderContainer');
      if (!container) return;
      mount = document.createElement('div');
      mount.id = 'programBuilderV2Mount';
      container.appendChild(mount);
    }
    const phone = !!(window.ProgramQuickAdjust && window.ProgramQuickAdjust.isPhone());
    if (!phone) {
      hidePhoneModeBar();
      mount.style.display = '';
      initProgramTabV2(mount);
      return;
    }
    const { bar, adjust } = phoneModeBar(mount.parentNode, mount);
    bar.style.display = '';
    if (phoneMode === 'adjust') {
      mount.style.display = 'none';
      adjust.style.display = '';
      renderPhoneAdjust(adjust);
    } else {
      adjust.style.display = 'none';
      mount.style.display = '';
      initProgramTabV2(mount);
    }
  };

})();
