(function () {
  function getAiMacroData() {
    const u = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');

    // Current targets
    const saved = JSON.parse(localStorage.getItem('macroTargets_' + u) || 'null') || {};
    const currentTargets = {
      protein:  Number(saved.protein  || saved.proteinTarget  || 0),
      carbs:    Number(saved.carbs    || saved.carbTarget      || 0),
      fats:     Number(saved.fat      || saved.fatTarget       || 0),
      calories: Number(saved.calories || saved.calorieTarget   || 0),
    };

    // Goal + rate from preset select
    const presetVal = document.getElementById('macroPreset')?.value || 'maintain';
    const preset = (window.presetMap || {})[presetVal] || { goal: 'maintain', rate: 'moderate' };

    // Bodyweight history — last 4 entries
    const bwLog = JSON.parse(localStorage.getItem('bodyweightLog_' + u) || '[]');
    const bodyweightHistory = bwLog
      .filter(e => e.date && (e.weight || e.weightKg || e.value))
      .map(e => ({ date: e.date, weight: Number(e.weight || e.weightKg || e.value) }))
      .slice(-4);

    // Average hunger from last 2 check-ins
    const checkIns = window.checkinEngine?.loadCheckIns?.(u) || [];
    const recentHunger = checkIns
      .slice(-2)
      .map(c => Number(c.hunger || c.archetypeMetrics?.hunger))
      .filter(n => n > 0);
    const averageHunger = recentHunger.length
      ? Math.round(recentHunger.reduce((a, b) => a + b, 0) / recentHunger.length * 10) / 10
      : null;

    // Sex + archetype
    const personal = JSON.parse(localStorage.getItem('personalDetails') || '{}');
    const sex = personal.sex || 'male';
    const archetype = (function() {
      try {
        const s = JSON.parse(localStorage.getItem('settings_' + u) || '{}');
        return s.profile?.archetype || s.archetype || 'bodybuilder';
      } catch { return 'bodybuilder'; }
    })();

    return { currentTargets, goal: preset.goal, ratePreference: preset.rate, bodyweightHistory, averageHunger, sex, archetype };
  }

  function renderMacroAiLoading(body, status) {
    status.textContent = 'Analysing your trends…';
    body.innerHTML = '<div class="ai-loading"><div class="ai-spinner"></div>Analysing your trends…</div>';
  }

  function renderMacroAiResult(body, status, data) {
    status.textContent = 'Powered by Claude';
    const { advice, suggestedTargets, currentTargets } = data;
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    function change(cur, sug, unit) {
      const diff = sug - cur;
      if (Math.abs(diff) < 1) return '<span class="ai-same">' + sug + unit + '</span>';
      return '<span class="' + (diff > 0 ? 'ai-up' : 'ai-down') + '">' + (diff > 0 ? '▲ ' : '▼ ') + sug + unit + '</span>';
    }

    const rows = [
      { label: 'Protein', cur: currentTargets.protein,  sug: suggestedTargets.protein,  unit: 'g' },
      { label: 'Carbs',   cur: currentTargets.carbs,    sug: suggestedTargets.carbs,    unit: 'g' },
      { label: 'Fats',    cur: currentTargets.fats,     sug: suggestedTargets.fats,     unit: 'g' },
      { label: 'Calories',cur: currentTargets.calories, sug: suggestedTargets.calories, unit: ' kcal' },
    ];

    // JSON contains double quotes, so it must be entity-escaped inside the attribute.
    const payloadAttr = JSON.stringify(suggestedTargets).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

    body.innerHTML =
      '<section class="pod pod--hero mx-pod ai-advice">' +
        '<div class="mx-kicker"><span class="ui-icon">' + ICONS.sparkles + '</span> AI Advice</div>' +
        '<p class="mx-para">' + esc(advice) + '</p>' +
      '</section>' +
      '<section class="pod mx-pod">' +
        '<div class="mx-kicker">Suggested vs current</div>' +
        '<div>' +
        rows.map(r =>
          '<div class="mx-row ai-row">' +
            '<div class="mx-row-main"><span class="mx-row-title">' + r.label + '</span></div>' +
            '<div class="ai-row-vals"><span class="ai-cur">' + r.cur + r.unit + '</span><span class="ai-arrow" aria-hidden="true">→</span>' + change(r.cur, r.sug, r.unit) + '</div>' +
          '</div>'
        ).join('') +
        '</div>' +
      '</section>' +
      '<button type="button" class="mx-cta" onclick="applyMacroAiTargets(' + payloadAttr + ')">' +
        '<span>Apply suggested targets</span><span class="mx-cta-icon"><span class="ui-icon">' + ICONS.check + '</span></span>' +
      '</button>';
  }

  function renderMacroAiError(body, status, msg) {
    status.textContent = 'Powered by Claude';
    const safe = String(msg == null ? '' : msg).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    body.innerHTML = '<div class="ai-error"><span class="ui-icon">' + ICONS.alertTriangle + '</span><span>' + safe + '</span></div>';
  }

  window.openMacroAiAdvisor = async function () {
    if (typeof window.markAiUserAction === 'function') window.markAiUserAction('macro-advisor');

    const backdrop = document.getElementById('macroAiBackdrop');
    const panel    = document.getElementById('macroAiPanel');
    const body     = document.getElementById('macroAiBody');
    const status   = document.getElementById('macroAiStatus');
    if (!panel || !body) return;

    backdrop.style.display = '';
    panel.style.display = 'flex';
    requestAnimationFrame(() => panel.style.transform = 'translateY(0)');
    renderMacroAiLoading(body, status);

    const payload = getAiMacroData();

    try {
      const serverUrl = (typeof window.getServerUrl === 'function' ? window.getServerUrl() : null)
        || window.SERVER_URL || 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';
      const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      const res = await fetch(serverUrl + '/api/ai/macro-advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (res.status === 404) throw new Error('AI advisor not yet enabled on this server.');
        throw new Error(err.error || 'Server error ' + res.status);
      }
      const result = await res.json();
      renderMacroAiResult(body, status, { ...result, currentTargets: payload.currentTargets });
    } catch (err) {
      const msg = err.name === 'AbortError' ? 'Request timed out — try again.' : (err.message || 'Something went wrong.');
      renderMacroAiError(body, status, msg);
    }
  };

  window.closeMacroAiAdvisor = function () {
    const panel   = document.getElementById('macroAiPanel');
    const backdrop = document.getElementById('macroAiBackdrop');
    if (!panel) return;
    panel.style.transform = 'translateY(100%)';
    setTimeout(() => { panel.style.display = 'none'; backdrop.style.display = 'none'; }, 320);
  };

  window.applyMacroAiTargets = function (suggested) {
    // Populate the Adjust Macros sliders, then switch to that subtab
    const ps = document.getElementById('proteinSlider');
    const fs = document.getElementById('fatSlider');
    const cs = document.getElementById('carbSlider');
    if (ps) ps.value = suggested.protein  || 0;
    if (fs) fs.value = suggested.fats     || 0;
    if (cs) cs.value = suggested.carbs    || 0;
    if (typeof updateSliderMacros === 'function') updateSliderMacros();
    closeMacroAiAdvisor();
    if (typeof showMacroSubTab === 'function') showMacroSubTab('adjust');
    window.showToast?.('Targets pre-filled — review and click Save Macros to confirm.', 'info', 4000);
  };
})();
