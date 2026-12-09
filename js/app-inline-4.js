(function () {
  var _lastGenerated = null;

  function _u() {
    return (typeof currentUser !== 'undefined' && currentUser)
      || localStorage.getItem('currentUser')
      || localStorage.getItem('username')
      || 'anonymous';
  }

  function _settings() {
    try { return JSON.parse(localStorage.getItem('settings_' + _u()) || '{}'); } catch { return {}; }
  }

  function _currentMaxes() {
    try {
      var prs = JSON.parse(localStorage.getItem('prs_' + _u()) || '{}');
      var maxes = {};
      var squat = prs['back squat'] || prs['squat'] || prs['barbell squat'] || prs['Squat'] || prs['Back Squat'];
      var bench = prs['bench press'] || prs['barbell bench press'] || prs['Bench Press'];
      var dead  = prs['deadlift'] || prs['conventional deadlift'] || prs['Deadlift'];
      if (squat && squat.weight) maxes.squat = squat.weight;
      if (bench && bench.weight) maxes.bench = bench.weight;
      if (dead  && dead.weight)  maxes.deadlift = dead.weight;
      return Object.keys(maxes).length ? maxes : null;
    } catch { return null; }
  }

  function _cachedProgram() {
    if (_lastGenerated) return _lastGenerated;
    try {
      var raw = localStorage.getItem('aiGeneratedProgram_' + _u());
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function _saveCache(prog) {
    _lastGenerated = prog;
    try { localStorage.setItem('aiGeneratedProgram_' + _u(), JSON.stringify(prog)); } catch {}
  }

  function _parseRepsMin(repsStr) {
    var nums = String(repsStr).match(/\d+/g);
    return nums ? Number(nums[0]) : 8;
  }

  function _convertToBuilderFormat(aiProg) {
    var now = new Date().toISOString();
    return {
      name: aiProg.name,
      title: aiProg.name,
      progressionType: 'linear',
      splitMode: 'custom',
      archetype: (_settings().profile && _settings().profile.athleteArchetype) || 'general',
      progressionNotes: aiProg.progressionNotes || '',
      deloadRecommendation: aiProg.deloadRecommendation || '',
      aiGenerated: true,
      createdAt: now,
      updatedAt: now,
      split: { type: 'custom', name: '', daysPerWeek: aiProg.daysPerWeek || (aiProg.days || []).length },
      days: (aiProg.days || []).map(function (day) {
        return {
          name: day.name,
          focus: day.focus || '',
          exercises: (day.exercises || []).map(function (ex) {
            return {
              name: ex.name,
              notes: ex.notes || '',
              sets: Array.from({ length: ex.sets || 3 }, function () {
                return { setType: 'straight', reps: _parseRepsMin(ex.reps), restSec: ex.restSeconds || 120, weight: null, rpe: null, rir: null };
              }),
            };
          }),
        };
      }),
    };
  }

  function _renderForm(cached) {
    var s = _settings();
    var profile = s.profile || {};
    var mode = profile.athleteArchetype || profile.archetype || 'bodybuilding';
    var expLevel = profile.experienceLevel || 'intermediate';

    var modeOptions = ['bodybuilding','powerlifting','athlete','recreational'].map(function (m) {
      return '<option value="' + m + '"' + (m === mode ? ' selected' : '') + '>' + (m.charAt(0).toUpperCase() + m.slice(1)) + '</option>';
    }).join('');

    var expOptions = ['beginner','intermediate','advanced'].map(function (e) {
      return '<option value="' + e + '"' + (e === expLevel ? ' selected' : '') + '>' + (e.charAt(0).toUpperCase() + e.slice(1)) + '</option>';
    }).join('');

    return '<div class="ai-form">'
      + '<div class="mx-field"><label class="mx-lbl" for="pagGoal">Goal</label><div class="mx-well mx-well--text"><input id="pagGoal" type="text" placeholder="e.g. build muscle and improve my bench"></div></div>'
      + '<div class="mx-grid2">'
      + '<div class="mx-field"><label class="mx-lbl" for="pagDays">Days / week</label><div class="mx-well mx-well--text mx-well--sel"><select id="pagDays"><option value="3">3 days</option><option value="4" selected>4 days</option><option value="5">5 days</option><option value="6">6 days</option></select></div></div>'
      + '<div class="mx-field"><label class="mx-lbl" for="pagLength">Session length</label><div class="mx-well mx-well--text mx-well--sel"><select id="pagLength"><option value="45">45 min</option><option value="60" selected>60 min</option><option value="75">75 min</option><option value="90">90 min</option></select></div></div>'
      + '</div>'
      + '<div class="mx-field"><span class="mx-lbl">Equipment available</span>'
      + '<div class="ai-eq" role="group" aria-label="Equipment available">'
      + '<button type="button" id="pagEqBarbell" class="pag-eq-pill active" aria-pressed="true" onclick="this.classList.toggle(\'active\');this.setAttribute(\'aria-pressed\',this.classList.contains(\'active\'))"><span class="ui-icon">' + ICONS.dumbbell + '</span> Barbell</button>'
      + '<button type="button" id="pagEqDumbbells" class="pag-eq-pill active" aria-pressed="true" onclick="this.classList.toggle(\'active\');this.setAttribute(\'aria-pressed\',this.classList.contains(\'active\'))"><span class="ui-icon">' + ICONS.dumbbell + '</span> Dumbbells</button>'
      + '<button type="button" id="pagEqCables" class="pag-eq-pill active" aria-pressed="true" onclick="this.classList.toggle(\'active\');this.setAttribute(\'aria-pressed\',this.classList.contains(\'active\'))"><span class="ui-icon">' + ICONS.link + '</span> Cables / Machine</button>'
      + '<button type="button" id="pagEqBodyweight" class="pag-eq-pill" aria-pressed="false" onclick="this.classList.toggle(\'active\');this.setAttribute(\'aria-pressed\',this.classList.contains(\'active\'))"><span class="ui-icon">' + ICONS.activity + '</span> Bodyweight</button>'
      + '</div></div>'
      + '<div class="mx-grid2">'
      + '<div class="mx-field"><label class="mx-lbl" for="pagMode">Training mode</label><div class="mx-well mx-well--text mx-well--sel"><select id="pagMode">' + modeOptions + '</select></div></div>'
      + '<div class="mx-field"><label class="mx-lbl" for="pagExp">Experience</label><div class="mx-well mx-well--text mx-well--sel"><select id="pagExp">' + expOptions + '</select></div></div>'
      + '</div>'
      + '<div class="mx-field"><label class="mx-lbl" for="pagFocus">Focus areas <em>optional</em></label><div class="mx-well mx-well--text"><input id="pagFocus" type="text" placeholder="e.g. need more back volume, lagging quads"></div></div>'
      + '<button type="button" id="pagSubmitBtn" class="mx-cta ai-submit" onclick="submitProgAiGen()"><span>Generate Program</span><span class="mx-cta-icon"><span class="ui-icon">' + ICONS.sparkles + '</span></span></button>'
      + (cached ? '<button type="button" class="mx-outline mx-outline--block" onclick="showProgAiPreview()">View last generated program</button>' : '')
      + '</div>';
  }

  function _renderPreview(prog) {
    var rows = (prog.days || []).map(function (day, i) {
      var exCount = (day.exercises || []).length;
      return '<div class="mx-row ai-day">'
        + '<div class="mx-row-main"><span class="mx-row-title">' + escapeCoachText(day.name) + '</span>'
        + (day.focus ? '<span class="mx-row-sub">' + escapeCoachText(day.focus) + '</span>' : '')
        + '</div>'
        + '<span class="mx-tag">' + exCount + ' exercise' + (exCount !== 1 ? 's' : '') + '</span>'
        + '</div>';
    }).join('');

    return '<section class="pod pod--hero mx-pod">'
      + '<div class="mx-kicker">Generated program</div>'
      + '<h4 class="pod-title mx-h3">' + escapeCoachText(prog.name) + '</h4>'
      + '<div>' + rows + '</div>'
      + (prog.progressionNotes ? '<p class="mx-note"><strong>Progression:</strong> ' + escapeCoachText(prog.progressionNotes) + '</p>' : '')
      + (prog.deloadRecommendation ? '<p class="mx-note ai-note-flat"><strong>Deload:</strong> ' + escapeCoachText(prog.deloadRecommendation) + '</p>' : '')
      + '</section>'
      + '<button type="button" class="mx-cta" onclick="saveGeneratedProgram()"><span>Save to Programs</span><span class="mx-cta-icon"><span class="ui-icon">' + ICONS.check + '</span></span></button>'
      + '<button type="button" class="mx-outline mx-outline--block" onclick="progAiGenShowForm()">Regenerate</button>';
  }

  window.openProgAiGen = function () {
    if (typeof isProUser === 'function' && !isProUser()) {
      var wrap = document.getElementById('progAiGenBtnWrap');
      if (wrap) {
        var btn = wrap.querySelector('button');
        var lock = document.getElementById('progAiGenLocked');
        if (btn) btn.style.display = 'none';
        if (lock) lock.style.display = 'block';
      }
      return;
    }
    var backdrop = document.getElementById('progAiGenBackdrop');
    var panel    = document.getElementById('progAiGenPanel');
    if (!backdrop || !panel) return;
    backdrop.style.display = 'block';
    panel.style.display = 'flex';
    requestAnimationFrame(function () { panel.style.transform = 'translateY(0)'; });
    // Render form (with cached-program hint if available)
    var body = document.getElementById('progAiGenBody');
    if (body) body.innerHTML = _renderForm(_cachedProgram());
  };

  window.closeProgAiGen = function () {
    var panel    = document.getElementById('progAiGenPanel');
    var backdrop = document.getElementById('progAiGenBackdrop');
    if (!panel) return;
    panel.style.transform = 'translateY(100%)';
    setTimeout(function () {
      if (panel) panel.style.display = 'none';
      if (backdrop) backdrop.style.display = 'none';
    }, 340);
  };

  window.progAiGenShowForm = function () {
    var body = document.getElementById('progAiGenBody');
    var status = document.getElementById('progAiGenStatus');
    if (body) body.innerHTML = _renderForm(_cachedProgram());
    if (status) status.textContent = 'Powered by Claude';
  };

  window.showProgAiPreview = function () {
    var cached = _cachedProgram();
    if (!cached) return;
    var body = document.getElementById('progAiGenBody');
    if (body) body.innerHTML = _renderPreview(cached);
  };

  window.submitProgAiGen = function () {
    if (typeof window.markAiUserAction === 'function') window.markAiUserAction('program-generator');
    var goal   = (document.getElementById('pagGoal')?.value || '').trim();
    var days   = Number(document.getElementById('pagDays')?.value || 4);
    var length = Number(document.getElementById('pagLength')?.value || 60);
    var mode   = document.getElementById('pagMode')?.value || 'bodybuilding';
    var exp    = document.getElementById('pagExp')?.value || 'intermediate';
    var focus  = (document.getElementById('pagFocus')?.value || '').trim();

    if (!goal) {
      var goalEl = document.getElementById('pagGoal');
      if (goalEl) { goalEl.focus(); var well = goalEl.closest('.mx-well'); if (well) { well.classList.add('is-invalid'); setTimeout(function () { well.classList.remove('is-invalid'); }, 2000); } }
      return;
    }

    var equipment = [];
    if (document.getElementById('pagEqBarbell')?.classList.contains('active'))    equipment.push('barbell');
    if (document.getElementById('pagEqDumbbells')?.classList.contains('active'))  equipment.push('dumbbells');
    if (document.getElementById('pagEqCables')?.classList.contains('active'))     equipment.push('cables');
    if (document.getElementById('pagEqBodyweight')?.classList.contains('active')) equipment.push('bodyweight');
    if (!equipment.length) equipment.push('bodyweight');

    // Loading state
    var btn = document.getElementById('pagSubmitBtn');
    var body = document.getElementById('progAiGenBody');
    var status = document.getElementById('progAiGenStatus');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Building your program…';
      btn.classList.add('is-busy');
    }
    if (status) status.textContent = 'Building your program…';

    var serverUrl = (typeof window.SERVER_URL !== 'undefined' ? window.SERVER_URL : '')
      || 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';

    var payload = { goal: goal, daysPerWeek: days, sessionLengthMinutes: length, equipment: equipment, trainingMode: mode, experienceLevel: exp };
    if (focus) payload.focusAreas = focus;
    var maxes = _currentMaxes();
    if (maxes) payload.currentMaxes = maxes;

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 45000);

    fetch(serverUrl + '/api/ai/generate-program', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
      signal: controller.signal,
    }).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) return res.json().then(function (e) { throw new Error(e.error || 'Failed'); });
      return res.json();
    }).then(function (prog) {
      _saveCache(prog);
      if (status) status.textContent = 'Program ready';
      if (body) body.innerHTML = _renderPreview(prog);
    }).catch(function (err) {
      if (status) status.textContent = 'Powered by Claude';
      var msg = err.name === 'AbortError'
        ? 'Request timed out — please try again.'
        : (!navigator.onLine ? 'You are offline.' : "Couldn't generate a program — please try again.");
      if (body) body.innerHTML = '<div class="ai-error"><span class="ui-icon">' + ICONS.alertTriangle + '</span><span>' + msg + '</span></div>'
        + '<button type="button" class="mx-outline mx-outline--block" onclick="progAiGenShowForm()">Back to form</button>';
    });
  };

  window.saveGeneratedProgram = function () {
    var prog = _cachedProgram();
    if (!prog) return;
    var core = window.programBuilderV2Core;
    if (!core) { alert('Program core not loaded.'); return; }
    var converted = _convertToBuilderFormat(prog);
    core.upsertProgram(window, converted);
    closeProgAiGen();
    // Switch to list view and refresh
    if (typeof window.showProgramView === 'function') {
      window.showProgramView('list');
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Program saved!', 'success', 3000);
    }
  };

  // Show/hide the button based on Pro status after DOM ready
  document.addEventListener('DOMContentLoaded', function () {
    if (typeof isProUser === 'function' && !isProUser()) {
      var btn = document.getElementById('progAiGenBtn');
      var lock = document.getElementById('progAiGenLocked');
      if (btn) btn.style.display = 'none';
      if (lock) lock.style.display = 'block';
    }
  });

})();
