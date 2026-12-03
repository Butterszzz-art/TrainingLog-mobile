// AI data-sharing consent — Apple App Store Guideline 5.1.2(i): an app must
// say clearly when it shares personal data with a third-party AI service and
// get the user's explicit permission before doing so.
//
// Every AI feature talks to our server's /api/ai/* (and legacy /ai/*)
// routes, which forward the user's data to Anthropic's Claude API
// (see privacy.html#ai). Rather than gate each
// of the ~15 call sites, this wraps window.fetch once: the first AI request
// on a device shows a consent sheet and waits for the answer. Agree → the
// request goes ahead. Decline → it resolves to a 403 JSON error, which every
// caller already handles as "AI unavailable" (deterministic fallbacks keep
// working). The choice can be changed in Settings → Account → Allow AI features.
//
// The same wrapper shows the upgrade sheet when the server refuses an AI
// request the user tapped for (see "Plan gate").
//
// Must load before any script that calls an AI route.
(function () {
  'use strict';

  // v3: the providers changed from Ollama + Groq + OpenRouter back to
  // Anthropic (2026-11), so consent given to the old wording is asked for
  // again. Bump this whenever the consent sheet's description of who gets
  // the data changes.
  var STORAGE_KEY = 'pc.aiConsent.v3'; // 'granted' | 'declined'
  var AI_ROUTE = /\/(api\/)?ai\//;
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  var pendingPrompt = null;
  var lastDeclinedToast = 0;
  // The coach portal lives one level down (coach/index.html).
  var PRIVACY_URL = (/\/coach\//.test(location.pathname) ? '../' : '') + 'privacy.html#ai';

  function getConsent() {
    try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; }
  }

  function setConsent(value) {
    try {
      if (value) localStorage.setItem(STORAGE_KEY, value);
      else localStorage.removeItem(STORAGE_KEY);
    } catch (e) { /* storage unavailable — consent lasts for this session only */ }
    sessionConsent = value;
  }

  var sessionConsent = getConsent();

  function currentConsent() {
    return getConsent() || sessionConsent;
  }

  function isAiRequest(input) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
    return AI_ROUTE.test(url);
  }

  function injectStyles() {
    if (document.getElementById('aiConsentStyles')) return;
    var style = document.createElement('style');
    style.id = 'aiConsentStyles';
    style.textContent = [
      '.ai-consent-overlay{position:fixed;inset:0;z-index:100000;display:flex;align-items:flex-end;justify-content:center;',
      'background:rgba(0,0,0,.55);padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));}',
      '.ai-consent-sheet{width:100%;max-width:440px;max-height:85vh;overflow:auto;border-radius:22px;padding:22px 20px 18px;',
      'background:var(--pod-bg,#131d16);color:var(--text-primary,#eef3ef);border:1px solid var(--pod-border,rgba(255,255,255,.08));',
      'font-family:var(--font-body,system-ui,sans-serif);box-shadow:0 20px 60px rgba(0,0,0,.5);}',
      '.ai-consent-sheet h3{margin:0 0 10px;font-size:19px;line-height:1.25;}',
      '.ai-consent-sheet p,.ai-consent-sheet li{margin:0 0 8px;font-size:14px;line-height:1.5;color:var(--text-secondary,#b9c6bd);}',
      '.ai-consent-sheet ul{margin:0 0 10px;padding-left:18px;}',
      '.ai-consent-sheet a{color:var(--green-90,#7fdc9b);}',
      '.ai-consent-actions{display:flex;flex-direction:column;gap:8px;margin-top:14px;}',
      '.ai-consent-actions button{min-height:46px;border-radius:14px;font:inherit;font-weight:700;font-size:15px;cursor:pointer;margin:0;}',
      '.ai-consent-agree{border:0;background:var(--fill-btn-primary-mobile,#2f8f4e);color:var(--label-on-green,#fff);}',
      '.ai-consent-decline{background:transparent;color:var(--text-primary,#eef3ef);border:1px solid var(--pod-border,rgba(255,255,255,.18));}'
    ].join('');
    document.head.appendChild(style);
  }

  // Resolves true (agreed) or false (declined). Only one sheet at a time —
  // concurrent AI requests on first launch all wait on the same answer.
  function prompt() {
    if (pendingPrompt) return pendingPrompt;
    pendingPrompt = new Promise(function (resolve) {
      function show() {
        injectStyles();
        var overlay = document.createElement('div');
        overlay.className = 'ai-consent-overlay';
        overlay.innerHTML =
          '<div class="ai-consent-sheet" role="dialog" aria-modal="true" aria-labelledby="aiConsentTitle">'
          + '<h3 id="aiConsentTitle">Share your data with our AI providers?</h3>'
          + '<p>Pocket Coach\'s AI features — the AI coach, weekly briefs and reviews, program generator and import, macro, sleep and plateau insights, and rehab plans — run on <strong>Claude</strong>, made by <strong>Anthropic</strong>. Anthropic processes requests for us, keeps them only for a limited time and doesn\'t train its models on them.</p>'
          + '<p>To use them, the app sends the relevant parts of your data to Anthropic:</p>'
          + '<ul><li>workouts, exercises and weights</li><li>bodyweight, nutrition, sleep and readiness scores</li><li>your goals, anything you type to the coach, meal photos you ask it to log, and program files you import</li></ul>'
          + '<p>Your password and payment details are never sent. '
          + 'See the <a href="' + PRIVACY_URL + '">Privacy Policy</a>.</p>'
          + '<p>You can change this any time in Settings → Account → Allow AI features.</p>'
          + '<div class="ai-consent-actions">'
          +   '<button type="button" class="ai-consent-agree">Allow AI features</button>'
          +   '<button type="button" class="ai-consent-decline">Not now</button>'
          + '</div></div>';
        function finish(agreed) {
          setConsent(agreed ? 'granted' : 'declined');
          overlay.remove();
          pendingPrompt = null;
          document.dispatchEvent(new CustomEvent('pc:ai-consent-changed', { detail: { granted: agreed } }));
          resolve(agreed);
        }
        overlay.querySelector('.ai-consent-agree').addEventListener('click', function () { finish(true); });
        overlay.querySelector('.ai-consent-decline').addEventListener('click', function () { finish(false); });
        document.body.appendChild(overlay);
        overlay.querySelector('.ai-consent-agree').focus();
      }
      if (document.body) show();
      else document.addEventListener('DOMContentLoaded', show, { once: true });
    });
    return pendingPrompt;
  }

  function declinedResponse() {
    var now = Date.now();
    if (now - lastDeclinedToast > 10000) {
      lastDeclinedToast = now;
      var msg = 'AI features are off. Turn them on in Settings → Account → Allow AI features.';
      if (typeof window.showToast === 'function') window.showToast(msg);
    }
    return new Response(JSON.stringify({
      success: false,
      error: { code: 'ai.consent_required', message: 'AI data sharing is turned off.' }
    }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }

  /* ── Plan gate ──────────────────────────────────────────── */
  // The server decides who may use AI (plan + monthly AI credits) and answers
  // 403 plan.upgrade_required or ai.quota_exceeded. The app never blocks a
  // request on its own guess of the plan.
  //
  // The upgrade sheet only opens when the request came from a tap on an AI
  // control — that control calls markAiUserAction() right before its request.
  // AI that loads on its own (Home brief, Body takeaways, …) gets the 403 back
  // and quietly shows its non-AI fallback. Taps on anything else (switching
  // tabs, saving a log) never count.
  var USER_ACTION_WINDOW_MS = 4000;
  var lastUpgradePrompt = 0;

  // Call from AI buttons right before the AI request.
  window.markAiUserAction = function (feature) {
    window.__pcAiAction = { feature: feature || '', at: Date.now() };
  };

  function isUserInitiatedAi() {
    var a = window.__pcAiAction;
    return !!a && (Date.now() - a.at) < USER_ACTION_WINDOW_MS;
  }

  function hasPaid() {
    return typeof window.hasPaidAccess === 'function' && window.hasPaidAccess();
  }

  function formatResetDate(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch (e) { return ''; }
  }

  // A short message where showToast doesn't exist (the coach dashboard).
  function notice(msg) {
    if (typeof window.showToast === 'function') { window.showToast(msg); return; }
    var doc = window.document;
    if (!doc || !doc.body) return;
    var el = doc.createElement('div');
    el.className = 'ai-allowance-banner';
    el.setAttribute('role', 'status');
    el.textContent = msg;
    doc.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 6000);
  }

  // Coach allowance used up (PAY2-10 B): the server's own wording, which
  // carries the reset date and the Coach Business line. Shown for any coach
  // AI action; non-AI coach functions never get here.
  function coachQuotaMessage(error) {
    if (!error || error.code !== 'ai.quota_exceeded') return null;
    if (error.tier !== 'coach' && error.tier !== 'coachBusiness') return null;
    if (error.message) return error.message;
    var when = formatResetDate(error.resetsAt);
    return 'Monthly AI allowance reached.' + (when ? ' Resets on ' + when + '.' : '') + ' Unlimited AI comes with Coach Business.';
  }

  function promptForPlanError(error) {
    var coachMsg = coachQuotaMessage(error);
    if (coachMsg) {
      var t = Date.now();
      if (t - lastUpgradePrompt < 3000) return;
      lastUpgradePrompt = t;
      window.__pcAiAction = null;
      notice(coachMsg);
      return;
    }
    if (!isUserInitiatedAi()) return; // auto-loading AI: stay quiet
    var now = Date.now();
    if (now - lastUpgradePrompt < 3000) return;
    lastUpgradePrompt = now;
    window.__pcAiAction = null; // one tap, one prompt
    if (error.code === 'ai.quota_exceeded' && hasPaid()) {
      var when = formatResetDate(error.resetsAt);
      if (typeof window.showToast === 'function') {
        window.showToast('Monthly AI limit reached' + (when ? ', resets on ' + when : '') + '.');
      }
      return;
    }
    if (typeof window.openUpgradeModal === 'function') {
      var usage = window.PocketCoachAiUsage && window.PocketCoachAiUsage.get();
      var limit = (usage && usage.limit) || 5;
      if (error.code === 'ai.quota_exceeded') {
        window.openUpgradeModal('pro', { heading: 'You’ve used your ' + limit + ' free AI uses this month' });
      } else {
        window.openUpgradeModal('pro');
      }
    }
  }

  // The server sends the AI uses left after each metered call.
  function forwardRemaining(res) {
    var left = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('X-AI-Remaining') : null;
    if (left == null || left === '') return;
    try {
      document.dispatchEvent(new CustomEvent('pc:ai-remaining', { detail: { remaining: Number(left) } }));
    } catch (e) { /* old WebView without CustomEvent — counter refreshes with the plan */ }
  }

  function sendAi(input, init) {
    return nativeFetch(input, init).then(function (res) {
      forwardRemaining(res);
      if (res.status !== 403) return res;
      return res.clone().json().then(function (body) {
        var error = body && body.error;
        if (error && (error.code === 'plan.upgrade_required' || error.code === 'ai.quota_exceeded')) {
          promptForPlanError(error);
        }
        return res;
      }, function () { return res; });
    });
  }

  if (nativeFetch) {
    window.fetch = function (input, init) {
      if (!isAiRequest(input)) return nativeFetch(input, init);
      var consent = currentConsent();
      if (consent === 'granted') return sendAi(input, init);
      if (consent === 'declined') return Promise.resolve(declinedResponse());
      return prompt().then(function (agreed) {
        return agreed ? sendAi(input, init) : declinedResponse();
      });
    };
  }

  // Settings → Account → Allow AI features toggle. Called each time the settings
  // markup is (re)rendered; binds once per element.
  function bindSettings(container) {
    var toggle = (container || document).querySelector('#aiConsentToggle');
    if (!toggle) return;
    toggle.checked = currentConsent() === 'granted';
    if (toggle.dataset.bound === 'true') return;
    toggle.dataset.bound = 'true';
    toggle.addEventListener('change', function () {
      setConsent(toggle.checked ? 'granted' : 'declined');
      var msg = toggle.checked ? 'AI features turned on.' : 'AI features turned off. No data will be sent to AI providers.';
      if (typeof window.showToast === 'function') window.showToast(msg);
    });
  }

  window.pocketCoachAIConsent = {
    get: currentConsent,
    set: setConsent,
    prompt: prompt,
    bindSettings: bindSettings,
    isUserInitiatedAi: isUserInitiatedAi
  };
})();
