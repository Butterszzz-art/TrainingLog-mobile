// Monthly AI uses ("credits") for the signed-in account.
//
// The server meters AI (traininglog-backend-sync src/aiMeter.js). GET
// /api/user/plan returns ai { used, limit, resetsAt }; after each AI call
// the response header X-AI-Remaining says how many are left, so the counter
// updates without refetching the plan (ai-consent.js forwards it here).
//
// Any element with data-ai-usage shows the counter line:
//   free: "3 of 5 free AI uses left this month"
//   paid: nothing until 80% used, then "120 of 150 AI uses this month"
//
// Coaches (PAY2-10 B: 400 credits a month for the coach's own AI) also get a
// one-time quiet notice per month at 80%: "You've used 80% of this month's
// AI credits." Phone app: when the plan is Coach. Coach dashboard: set(usage,
// { coach: true }) from the roster. Never over a logging screen.
(function (root) {
  'use strict';

  var state = null; // { used, limit, resetsAt }
  var coachMode = false;
  var BANNER_KEY = 'pc.aiCoachBanner80';
  var BANNER_TEXT = 'You’ve used 80% of this month’s AI credits.';
  // Phone app tabs where the user logs (PAY2 rule: never interrupt them).
  var LOGGING_TABS = /^(logTab|weightTab|checkInTab|functionalTab|powerliftingTab|cardioTab|posingTab|macroTab)$/;

  // Pure: the month key ('2026-12') when the coach notice is due, else null.
  // seenMonth: the month it was last shown.
  function coachBannerDue(usage, seenMonth) {
    if (!usage || !(usage.limit > 0)) return null;
    if ((Number(usage.used) || 0) / usage.limit < 0.8) return null;
    var reset = usage.resetsAt ? new Date(usage.resetsAt) : null;
    // The month the usage belongs to: the one before the reset.
    var d = reset && !isNaN(reset.getTime()) ? new Date(reset.getTime() - 86400000) : new Date();
    var month = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    return month === seenMonth ? null : month;
  }

  function isCoach() {
    return coachMode || !!(root && root.currentUserPlan === 'coach');
  }

  function onLoggingScreen() {
    var doc = root && root.document;
    if (!doc) return false;
    // Phone app logging tabs, an open workout, or any open sheet.
    var active = doc.querySelector('.tab-content.active');
    if (active && LOGGING_TABS.test(active.id)) return true;
    return !!doc.querySelector('.payment-method-modal, .ai-consent-overlay, .workout-active, .is-logging');
  }

  function maybeShowCoachBanner() {
    if (!root || !root.document || !isCoach() || !state) return;
    var seen = null;
    try { seen = root.localStorage.getItem(BANNER_KEY); } catch (e) { /* storage off */ }
    var month = coachBannerDue(state, seen);
    if (!month || onLoggingScreen()) return;
    try { root.localStorage.setItem(BANNER_KEY, month); } catch (e) { /* may show again */ }
    var doc = root.document;
    var el = doc.createElement('div');
    el.className = 'ai-allowance-banner';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span></span><button type="button" aria-label="Dismiss">×</button>';
    el.firstChild.textContent = BANNER_TEXT;
    el.querySelector('button').addEventListener('click', function () { el.remove(); });
    doc.body.appendChild(el);
    setTimeout(function () { if (el.isConnected) el.remove(); }, 8000);
  }

  function isPaid() {
    return !!(root && typeof root.hasPaidAccess === 'function' && root.hasPaidAccess());
  }

  // Pure: the counter text for a usage snapshot ('' = show nothing).
  function usageLabel(usage, paid) {
    if (!usage || !(usage.limit > 0)) return '';
    var used = Math.max(0, Math.min(usage.limit, Number(usage.used) || 0));
    if (!paid) {
      var left = usage.limit - used;
      return left + ' of ' + usage.limit + ' free AI uses left this month';
    }
    if (used / usage.limit < 0.8) return '';
    return used + ' of ' + usage.limit + ' AI uses this month';
  }

  function remaining() {
    return state ? Math.max(0, state.limit - (state.used || 0)) : null;
  }

  function render() {
    if (!root || !root.document) return;
    var text = usageLabel(state, isPaid());
    var els = root.document.querySelectorAll('[data-ai-usage]');
    for (var i = 0; i < els.length; i++) {
      els[i].textContent = text;
      els[i].hidden = !text;
    }
  }

  // opts.coach: the caller knows this is a coach (coach dashboard).
  function set(usage, opts) {
    if (opts && opts.coach) coachMode = true;
    state = usage && usage.limit > 0
      ? { used: Number(usage.used) || 0, limit: Number(usage.limit), resetsAt: usage.resetsAt || null }
      : null;
    render();
    maybeShowCoachBanner();
  }

  // From the X-AI-Remaining header after an AI call.
  function setRemaining(n) {
    var left = Number(n);
    if (!state || !isFinite(left)) return;
    state.used = Math.max(0, state.limit - left);
    render();
    maybeShowCoachBanner();
  }

  var api = {
    usageLabel: usageLabel, set: set, setRemaining: setRemaining, render: render,
    coachBannerDue: coachBannerDue, onLoggingScreen: onLoggingScreen, COACH_BANNER_TEXT: BANNER_TEXT, LOGGING_TABS: LOGGING_TABS,
    remaining: remaining, get: function () { return state; },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.PocketCoachAiUsage = api;
    if (root.document) {
      root.document.addEventListener('pc:ai-remaining', function (e) { setRemaining(e.detail && e.detail.remaining); });
      root.document.addEventListener('DOMContentLoaded', render);
    }
  }
})(typeof window !== 'undefined' ? window : null);
