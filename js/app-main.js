let currentUser = localStorage.getItem("fitnessAppUser") || localStorage.getItem("username") || localStorage.getItem("Username") || null;
let savedUser = currentUser;
let activeSection = null;
let activeTab = null;

// ── Remember me ──────────────────────────────────────────────────────────────
// On (default): stay signed in across launches and prefill the username after
// logout. Off: the session lives only until the app/tab is closed —
// sessionStorage is wiped on a cold start, so a missing marker means "new
// launch" and the saved session is dropped.
const REMEMBER_ME_KEY = 'pc_rememberMe';
const REMEMBERED_USER_KEY = 'pc_rememberedUsername';
const SESSION_MARKER_KEY = 'pc_sessionActive';

function _isRememberMeOn() {
  try { return localStorage.getItem(REMEMBER_ME_KEY) !== '0'; } catch { return true; }
}

function _applyRememberMe(username) {
  const remember = document.getElementById('rememberMe')?.checked ?? _isRememberMeOn();
  try {
    localStorage.setItem(REMEMBER_ME_KEY, remember ? '1' : '0');
    if (remember && username) localStorage.setItem(REMEMBERED_USER_KEY, String(username));
    else localStorage.removeItem(REMEMBERED_USER_KEY);
    sessionStorage.setItem(SESSION_MARKER_KEY, '1');
  } catch { /* storage unavailable — keep default behaviour */ }
}

if (savedUser && !_isRememberMeOn()) {
  let sessionActive = false;
  try { sessionActive = sessionStorage.getItem(SESSION_MARKER_KEY) === '1'; } catch { /* treat as new launch */ }
  if (!sessionActive) {
    forceFreshLogin();
    // Firebase keeps its own session in IndexedDB — end it too, or
    // onIdTokenChanged would repopulate the token
    document.addEventListener('DOMContentLoaded', () => { window.firebaseAuth?.logout?.(); });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const box = document.getElementById('rememberMe');
  if (box) box.checked = _isRememberMeOn();
  const input = document.getElementById('username');
  let remembered = null;
  try { remembered = localStorage.getItem(REMEMBERED_USER_KEY); } catch { /* ignore */ }
  if (input && !input.value && remembered && _isRememberMeOn()) {
    input.value = remembered;
  }
});

function forceFreshLogin() {
  if (typeof window.clearAuthState === 'function') {
    window.clearAuthState();
  } else {
    localStorage.removeItem('token');
    localStorage.removeItem('authToken');
  }
  // Do NOT remove fitnessAppUser — data keys depend on it
  savedUser = null;
}

function setCurrentUser(user) {
  currentUser = user && typeof user === 'object' ? user.username : user;
  // `let currentUser` isn't on window, and the login flows write
  // fitnessAppUser only after this call — so modules that look the user up
  // via window.currentUser || fitnessAppUser (logbook-cover.js for the app
  // colour, among others) would otherwise still see "signed out" here.
  window.currentUser = currentUser || null;
  if (typeof window.applyAppAccent === 'function') window.applyAppAccent();
  if (typeof window.renderLogbookCover === 'function') window.renderLogbookCover();
  // Login doesn't reload the page, so anything that loaded user data at
  // startup (while signed out) reloads it from here.
  window.dispatchEvent(new CustomEvent('traininglog:user-changed', { detail: { user: currentUser } }));
  if (typeof window.renderGamificationUI === 'function' && currentUser) {
    window.renderGamificationUI(currentUser);
  }
}

function getActiveUsername() {
  if (typeof window.getActiveUsername === 'function' && window.getActiveUsername !== getActiveUsername) {
    return window.getActiveUsername();
  }
  return currentUser || localStorage.getItem('username') || localStorage.getItem('Username') || null;
}

function persistLoginIdentity(username, token) {
  if (typeof window.persistLoginIdentity === 'function' && window.persistLoginIdentity !== persistLoginIdentity) {
    window.persistLoginIdentity(username, token);
    return;
  }
  if (username) {
    localStorage.setItem('username', String(username));
    localStorage.setItem('Username', String(username));
  }
  if (token) {
    localStorage.setItem('token', String(token));
    localStorage.setItem('authToken', String(token));
  }
}

function getDefaultServerUrl() {
  if (window.TrainingLogConfig && window.TrainingLogConfig.DEFAULT_SERVER_URL) {
    return window.TrainingLogConfig.DEFAULT_SERVER_URL;
  }
  return 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';
}

// Wrapper that aborts slow backend calls rather than hanging forever.
// Render free tier cold-starts can take 30-90 s; we don't want to block the UI.
function fetchWithTimeout(url, options = {}, ms = 10000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(id));
}

function ensureServerUrl() {
  if (typeof window === 'undefined') {
    return getDefaultServerUrl();
  }

  if (!window.SERVER_URL || typeof window.SERVER_URL !== 'string') {
    window.SERVER_URL = getDefaultServerUrl();
  }

  return window.SERVER_URL;
}

ensureServerUrl();

function getAuthHeaders() {
  if (typeof localStorage === 'undefined') {
    return {};
  }
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchServerConfig() {
  ensureServerUrl();

  const applyServerConfig = cfg => {
    if (cfg && typeof cfg.serverUrl === 'string' && cfg.serverUrl.length) {
      window.SERVER_URL = cfg.serverUrl;
    }
  };

  if (window.appConfig) {
    applyServerConfig(window.appConfig);
    return window.appConfig;
  }

  if (typeof window.loadConfig === 'function') {
    try {
      const cfg = await window.loadConfig();
      applyServerConfig(cfg);
      return cfg;
    } catch (err) {
      console.warn('Unable to fetch server config, using defaults', err);
    }
  }

  window.appConfig = {};
  return window.appConfig;
}
let macroMeals = [];

let macroTargetCalories = 0;
let macroTargetProtein = 0;
let macroTargetFat = 0;
let macroTargetCarbs = 0;

let macroRanges = {
  protein: { min: 0, max: 0 },
  fat:     { min: 0, max: 0 },
  carbs:   { min: 0, max: 0 },
  tdee:    0
};


const defaultExercises = [
  'Bench Press', 'Squat', 'Deadlift', 'Overhead Press', 'Barbell Row',
  'Pull Up', 'Dip', 'Curl', 'Lunge', 'Leg Press', 'Leg Curl',
  'Leg Extension', 'Calf Raise'
];
let userExercises = [];
// Firestore-backed exercise library (~870 entries) — fetched once and cached
// in localStorage so the datalist populates instantly on future loads
// without re-fetching every page load.
let exerciseLibraryNames = [];
const EXERCISE_LIBRARY_CACHE_KEY = 'exerciseLibraryCache_v1';
const EXERCISE_LIBRARY_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Every name the exercise-entry field will accept — see isKnownExerciseName()
// below, which updateAddButtonState() uses to constrain entry to this set.
let knownExerciseNameSet = new Set();

function updateExerciseSuggestions() {
  const list = document.getElementById('exerciseSuggestions');
  if (!list) return;
  list.innerHTML = '';
  const canonicalNames = typeof getAllExerciseNames === 'function' ? getAllExerciseNames() : [];
  const customNames = (currentUser && typeof loadCustomExercises === 'function')
    ? loadCustomExercises(currentUser).map(e => e.name)
    : [];
  const all = Array.from(new Set([...defaultExercises, ...canonicalNames, ...exerciseLibraryNames, ...customNames, ...userExercises]));
  knownExerciseNameSet = new Set(all.map(n => n.toLowerCase()));
  // A lift already in the log or a saved program is a real exercise even
  // when its name never reached this device's custom list (logged on
  // another device, or before custom exercises synced): don't block it.
  loggedExerciseNames().forEach(n => knownExerciseNameSet.add(n.toLowerCase()));
  all.forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    list.appendChild(opt);
  });
}

function loggedExerciseNames() {
  const names = new Set();
  if (!currentUser) return names;
  const read = key => { try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; } catch { return []; } };
  const add = n => { const t = String(n || '').trim(); if (t) names.add(t); };
  [...read(`workouts_${currentUser}`), ...read(`workoutHistory_${currentUser}`)]
    .forEach(w => (Array.isArray(w && w.log) ? w.log : []).forEach(e => add(e && e.exercise)));
  read(`programs_${currentUser}`).forEach(p => (Array.isArray(p && p.days) ? p.days : [])
    .forEach(d => (Array.isArray(d && d.exercises) ? d.exercises : []).forEach(ex => add(ex && (ex.name || ex.exercise)))));
  return names;
}

function isKnownExerciseName(name) {
  const trimmed = String(name || '').trim().toLowerCase();
  return Boolean(trimmed) && knownExerciseNameSet.has(trimmed);
}

async function loadExerciseLibrary() {
  try {
    const cached = JSON.parse(localStorage.getItem(EXERCISE_LIBRARY_CACHE_KEY) || 'null');
    if (cached && Array.isArray(cached.names) && (Date.now() - cached.cachedAt) < EXERCISE_LIBRARY_CACHE_MAX_AGE_MS) {
      exerciseLibraryNames = cached.names;
      updateExerciseSuggestions();
      return;
    }
  } catch { /* corrupt cache — fall through to a fresh fetch */ }

  try {
    const serverUrl = ensureServerUrl();
    const res = await fetch(`${serverUrl}/exercises?limit=1000`, { headers: getAuthHeaders() });
    if (!res.ok) return; // keep whatever's cached (possibly nothing) — non-fatal
    const data = await res.json();
    const names = (data.items || []).map(e => e.name).filter(Boolean);
    if (!names.length) return;
    exerciseLibraryNames = names;
    localStorage.setItem(EXERCISE_LIBRARY_CACHE_KEY, JSON.stringify({ names, cachedAt: Date.now() }));
    updateExerciseSuggestions();
  } catch (err) {
    console.warn('[ExerciseLibrary] Fetch failed, using cached/default list only:', err.message);
  }
}

function loadUserExercises() {
  if (!currentUser) return;
  const data = JSON.parse(localStorage.getItem(`exercises_${currentUser}`)) || [];
  userExercises = Array.isArray(data) ? data : [];
  if (typeof getCustomMuscleMapObject === 'function' && typeof setCustomExerciseMuscleMap === 'function') {
    setCustomExerciseMuscleMap(getCustomMuscleMapObject(currentUser));
  }
  // Catch names in older history the AI fallback hasn't seen yet.
  if (typeof window.scheduleExerciseAutoClassify === 'function') window.scheduleExerciseAutoClassify(currentUser);
  updateExerciseSuggestions();
  loadExerciseLibrary(); // fire-and-forget — renders with defaults/cache immediately, upgrades when it resolves
}

function saveUserExercise(name) {
  if (!currentUser || !name) return;
  const key = `exercises_${currentUser}`;
  const data = JSON.parse(localStorage.getItem(key)) || [];
  if (!data.includes(name)) {
    data.push(name);
    localStorage.setItem(key, JSON.stringify(data));
  }
  userExercises = data;
  updateExerciseSuggestions();
}


function setLoading(btn, state) {
  if (!btn) return;
  if (state) {
    btn.classList.add('loading');
    btn.disabled = true;
  } else {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

  
// LOGIN
// ── Local credential cache (SHA-256 hash, stored in localStorage) ──────────
// Lets the app log in offline / when the server is unreachable.
async function _hashCredential(username, password) {
  try {
    const data = new TextEncoder().encode(username.toLowerCase() + ':' + password);
    const buf  = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
  } catch { return null; }
}
async function _saveLocalCredentials(username, password) {
  try {
    const hash  = await _hashCredential(username, password);
    if (!hash) return;
    const store = JSON.parse(localStorage.getItem('_localAuth') || '{}');
    store[username.toLowerCase()] = hash;
    localStorage.setItem('_localAuth', JSON.stringify(store));
  } catch { /* non-critical */ }
}
async function _checkLocalCredentials(username, password) {
  try {
    const hash  = await _hashCredential(username, password);
    const store = JSON.parse(localStorage.getItem('_localAuth') || '{}');
    return !!hash && store[username.toLowerCase()] === hash;
  } catch { return false; }
}
function _doLocalLogin(username) {
  setCurrentUser(username);
  localStorage.setItem('fitnessAppUser', username);
  _applyRememberMe(username);
  _runPostLoginSequence(() => {
    openSection('pocketFit');
    if (typeof window.renderWorkouts === 'function') window.renderWorkouts();
    if (typeof syncLocalHistoryFromWorkouts === 'function') syncLocalHistoryFromWorkouts();
    renderWeights?.();
    renderCardio?.();
    loadTemplateDropdown?.();
    renderDailyMacroProgress?.();
    if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
    if (typeof window.initSessionContext === 'function') window.initSessionContext();
    setTimeout(() => { if (typeof showReadinessIfNeeded === 'function') showReadinessIfNeeded(); }, 1500);
  });
}

// ── Plan helpers ──────────────────────────────────────────────

async function loadUserPlan() {
  try {
    const token = localStorage.getItem('token');
    if (!token) { window.currentUserPlan = 'free'; return; }
    const res = await fetch(`${window.SERVER_URL}/api/user/plan`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    // A failed lookup must never downgrade a cached paid plan.
    if (!res.ok) throw new Error('plan lookup failed: ' + res.status);
    const data = await res.json();
    if (!data || typeof data.plan !== 'string') throw new Error('plan lookup returned no plan');
    window.currentUserPlan = data.plan || 'free';
    window.currentSubStatus = data.status || 'none';
    window.currentSubSource = data.source || ''; // 'stripe' | 'apple'
    window.currentReferralCode = data.referralCode || '';
    window.currentReferralCredits = data.referralCredits || 0;
    window.currentIsAdmin = data.admin === true;
    // Where the plan comes from (subscription, pass, trial, lifetime, …) and
    // when it ends — see src/js/plan-source.js. Old servers omit these.
    window.currentPlanSource = data.planSource || null;
    window.currentPlanExpiresAt = data.planExpiresAt || null;
    window.currentCoachPro = data.coachPro || null; // Pro from a coach's code (src/js/coach-code.js)
    // The coach's brand, when the server sends one (src/js/coach-brand.js).
    try { window.CoachBrand?.fromPlan?.(data); } catch (e) { console.warn('[coach brand]', e); }
    // The user's own running store subscription ({ store, plan, billing }) and
    // trial history: the upgrade sheet offers a switch instead of a second
    // subscription, and the web trial only once (src/js/plan-offer.js).
    window.currentSubscription = data.subscription || null;
    window.currentTrialInfo = data.trial || null;
    // STORE-6: end of all pass time (stacked passes) and Lifetime.
    window.currentPassUntil = data.passUntil || null;
    window.currentFounderLifetime = data.founderLifetime === true;
    try { localStorage.setItem('userPassUntil', window.currentPassUntil || ''); } catch (e) { /* quota */ }
    try {
      localStorage.setItem('userSubscription', data.subscription ? JSON.stringify(data.subscription) : '');
      localStorage.setItem('userTrialInfo', data.trial ? JSON.stringify(data.trial) : '');
    } catch (e) { /* quota */ }
    window.currentUserPlanLoaded = true;
    localStorage.setItem('userPlan', window.currentUserPlan);
    localStorage.setItem('userIsAdmin', window.currentIsAdmin ? '1' : '');
    localStorage.setItem('userPlanSource', window.currentPlanSource || '');
    localStorage.setItem('userPlanExpiresAt', window.currentPlanExpiresAt || '');
    // Monthly AI uses (PAY2-3); null on older servers.
    window.currentAiUsage = data.ai || null;
    try { localStorage.setItem('userAiUsage', data.ai ? JSON.stringify(data.ai) : ''); } catch (e) { /* quota */ }
    if (window.PocketCoachAiUsage) window.PocketCoachAiUsage.set(window.currentAiUsage);
    // Pro included by the user's coach (PAY2-9); null when not coached.
    window.currentClientPro = data.clientPro || null;
    try { localStorage.setItem('userClientPro', data.clientPro ? JSON.stringify(data.clientPro) : ''); } catch (e) { /* quota */ }
    // Per-account offers (PAY2-10 D: off-season after a pass). Never cached:
    // an offer is shown only from a fresh server answer.
    window.currentOffers = data.offers || null;
    if (window.PocketCoachClientPro) setTimeout(window.PocketCoachClientPro.check, 1500);
    // Coach Mode depends on the plan — re-apply now that we know it.
    if (typeof applyAppModeToNavigation === 'function') applyAppModeToNavigation();
    // Coach guide (src/js/coach-guide.js) opens its welcome on the Coach plan.
    window.dispatchEvent(new CustomEvent('pc:plan-loaded', { detail: { plan: window.currentUserPlan } }));
  } catch {
    // Keep the cached plan; never fall back to blocking anything.
    window.currentUserPlan = localStorage.getItem('userPlan') || 'free';
    window.currentPlanSource = localStorage.getItem('userPlanSource') || null;
    window.currentPlanExpiresAt = localStorage.getItem('userPlanExpiresAt') || null;
    try { window.currentAiUsage = JSON.parse(localStorage.getItem('userAiUsage') || 'null'); } catch (e) { window.currentAiUsage = null; }
    if (window.PocketCoachAiUsage) window.PocketCoachAiUsage.set(window.currentAiUsage);
    try { window.currentClientPro = JSON.parse(localStorage.getItem('userClientPro') || 'null'); } catch (e) { window.currentClientPro = null; }
    window.currentOffers = null;
    window.currentPassUntil = localStorage.getItem('userPassUntil') || null;
    try { window.currentSubscription = JSON.parse(localStorage.getItem('userSubscription') || 'null'); } catch (e) { window.currentSubscription = null; }
    try { window.currentTrialInfo = JSON.parse(localStorage.getItem('userTrialInfo') || 'null'); } catch (e) { window.currentTrialInfo = null; }
    window.dispatchEvent(new CustomEvent('pc:plan-loaded', { detail: { plan: window.currentUserPlan, cached: true } }));
  }
}

function isPro() { return window.currentUserPlan === 'pro' || window.currentUserPlan === 'coach'; }
// Paid features (every AI feature, the premium library): subscribers and
// admins. The server enforces the same rule — see src/planAccess.js in the
// backend. isPro() stays "has a subscription" for billing screens.
function hasPaidAccess() {
  return isPro() || window.currentIsAdmin === true || localStorage.getItem('userIsAdmin') === '1';
}
window.hasPaidAccess = hasPaidAccess;

// Coach tools (Coach Mode: client roster, coach ops, logging for clients)
// are the Coach plan — Pro isn't enough. Admins included. The server
// enforces the same rule (requireCoachPlan in the backend).
function hasCoachAccess() {
  return window.currentUserPlan === 'coach' || window.currentIsAdmin === true
    || localStorage.getItem('userIsAdmin') === '1';
}
// True only once we know the account lacks the Coach plan — before the plan
// loads, a real coach isn't locked out of their own dashboard.
function coachPlanKnownMissing() {
  var known = window.currentUserPlanLoaded || localStorage.getItem('userPlan') !== null;
  return known && !hasCoachAccess();
}
window.hasCoachAccess = hasCoachAccess;
function isCoach() { return window.currentUserPlan === 'coach'; }
function isActiveSub() { return ['active', 'trialing'].includes(window.currentSubStatus); }

window.isPro = isPro;
window.isCoach = isCoach;
window.isActiveSub = isActiveSub;

// teaser (optional): one line computed from the user's own data, e.g.
// "2 stalled lifts found this month" — shown above the button.
function renderLockedCard(featureName, requiredPlan, teaser) {
  requiredPlan = requiredPlan || 'pro';
  var planLabel = requiredPlan === 'coach' ? 'Coach' : 'Pro';
  var monthly = planPrice(requiredPlan, 'monthly');
  var teaserHtml = teaser
    ? '<div class="locked-teaser">' + String(teaser).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      }) + '</div>'
    : '';
  return '<div class="locked-feature-card">'
    + '<div class="locked-icon">' + ICONS.lock + '</div>'
    + '<div class="locked-title">' + featureName + '</div>'
    + '<div class="locked-desc">Available on ' + planLabel + (monthly ? ' (from ' + monthly.billed + ')' : '') + '</div>'
    + teaserHtml
    + '<button class="upgrade-cta-btn" onclick="openUpgradeModal(\'' + requiredPlan + '\')">Unlock with ' + planLabel + '</button>'
    + '</div>';
}

function usesAppleIAP() {
  return !!(window.pocketCoachPayments && window.pocketCoachPayments.usesAppleIAP());
}

// Web/Android price of a subscription in minor units + currency: Stripe's own
// price from /api/payments/config (src/js/payments-config.js), else the EUR
// list price in UPGRADE_PLANS.
function webPlanAmount(key, billing) {
  var live = window.PaymentsConfig && window.PaymentsConfig.stripePrice(key + '-' + billing);
  if (live) return { amount: live.amount, currency: live.currency };
  var p = UPGRADE_PLANS[key] || UPGRADE_PLANS.pro;
  return { amount: billing === 'annual' ? p.annualMinor : p.monthlyMinor, currency: 'eur' };
}

function formatPlanMoney(amount, currency) {
  if (window.PaymentsConfig) return window.PaymentsConfig.formatMoney(amount, currency);
  return (amount / 100).toFixed(2) + ' ' + String(currency).toUpperCase();
}

// How much annual billing saves over 12 monthly payments, in whole percent.
function annualSavingPct(key) {
  var m = webPlanAmount(key, 'monthly'), a = webPlanAmount(key, 'annual');
  if (m.currency !== a.currency || !m.amount) return 0;
  return Math.max(0, Math.round((1 - a.amount / (m.amount * 12)) * 100));
}

// Prices for a plan. Web/Android: Stripe's prices (EUR). iOS: the App
// Store's localized price for the user's storefront (EUR in the EU), or null
// until StoreKit has loaded the products — see src/js/payments.js.
function planPrice(key, billing) {
  var offer = planOffer(key, billing);
  // Off-season offer after a pass (src/js/offseason-offer.js): the first-year
  // price on Pro annual, for a new subscription only. null → normal price.
  if (key === 'pro' && billing === 'annual' && offer.state === 'new' && window.PocketCoachOffseason) {
    var off = window.PocketCoachOffseason.price();
    if (off) return off;
  }
  if (usesAppleIAP()) {
    var ap = window.pocketCoachPayments.applePrice(key, billing);
    // applePrice only includes the trial when this Apple ID can still get it;
    // a switch or current plan never shows one.
    return ap && !offer.trial ? Object.assign({}, ap, { trial: '' }) : ap;
  }
  // One web trial per account; the server enforces the same rule.
  var trial = offer.trial ? '7-day free trial' : '';
  var amt = webPlanAmount(key, billing);
  var money = formatPlanMoney(amt.amount, amt.currency);
  if (billing === 'annual') {
    var pct = annualSavingPct(key);
    return { headline: money, per: '/yr', note: pct ? 'Save ' + pct + '% vs monthly' : '', billed: money + ' per year', trial: trial };
  }
  return { headline: money, per: '/mo', note: '', billed: money + ' per month', trial: trial };
}

// What a plan card offers this user: current / switch / other-store / new
// (src/js/plan-offer.js).
function planOffer(key, billing) {
  var apple = usesAppleIAP();
  var trialEligible = apple
    ? !!(window.pocketCoachPayments && window.pocketCoachPayments.appleTrialEligible())
    : !(window.currentTrialInfo && window.currentTrialInfo.stripeTrialUsed);
  if (!window.PlanOffer) return { state: 'new', trial: trialEligible };
  return window.PlanOffer.offerFor({
    plan: key, billing: billing, store: apple ? 'apple' : 'stripe',
    subscription: window.currentSubscription, trialEligible: trialEligible,
  });
}

function planCtaLabel(key, billing) {
  var name = (UPGRADE_PLANS[key] || UPGRADE_PLANS.pro).name;
  var offer = planOffer(key, billing);
  // The Apple ID can get a trial, but this product may have none (Founding
  // Coach): the price decides, so the button never promises a missing trial.
  if (offer.trial) {
    var price = planPrice(key, billing);
    if (price && !price.trial) offer = Object.assign({}, offer, { trial: false });
  }
  return window.PlanOffer ? window.PlanOffer.ctaLabel(offer, name) : (offer.trial ? 'Start Free Trial' : 'Subscribe');
}

// Subscription bought in the other store: it's changed there, not bought again.
function showOtherStoreNotice() {
  if (usesAppleIAP()) { window.pocketCoachPayments.manage(); return; } // explains the web subscription
  var modal = document.createElement('div');
  modal.className = 'payment-method-modal';
  modal.innerHTML = '<div class="payment-method-inner" role="dialog" aria-modal="true" aria-labelledby="otherStoreTitle">'
    + '<h3 id="otherStoreTitle">Subscription</h3>'
    + '<p class="payment-sub">You subscribed in the App Store, so your plan is changed there. '
    + 'On your iPhone or iPad, open Settings → your name → Subscriptions → Pocket Coach.</p>'
    + '<button class="close-payment-modal" aria-label="Close" onclick="this.closest(\'.payment-method-modal\').remove()"><span class="ui-icon">' + ICONS.x + '</span></button>'
    + '</div>';
  document.body.appendChild(modal);
}

// Apple Guideline 3.1.2: before buying an auto-renewing subscription the user
// must see the price, the billing period, that it renews, how to cancel, and
// links to the Terms and Privacy Policy. The iOS wording follows Apple's
// standard subscription disclosure.
function subscriptionTermsHtml(price) {
  var links = '<a href="terms.html">Terms of Use</a> · <a href="privacy.html">Privacy Policy</a>';
  // Off-season: the first year is discounted; renewal is at the standard price.
  if (price.renewal) {
    return (usesAppleIAP()
      ? 'Payment of ' + price.headline + ' for the first year is charged to your Apple ID when you confirm. The subscription renews automatically at the standard price of '
        + price.renewal + ' unless it is cancelled at least 24 hours before the end of the current period. Manage or cancel it in your Apple ID settings. '
      : 'You pay ' + price.headline + ' for the first year. Your subscription then renews automatically at the standard price of ' + price.renewal + ' until you cancel. '
        + 'Manage or cancel any time from Settings → Account → Pocket Coach. ') + links;
  }
  // Founding Coach (iOS, STORE-6): the same disclosure plus what "founding" means.
  var founding = price.founding && window.OneTimeOffers ? window.OneTimeOffers.FOUNDING_LINE + '. ' : '';
  if (usesAppleIAP()) {
    return founding + 'Payment is charged to your Apple ID when you confirm. The subscription renews automatically at '
      + price.billed + ' unless it is cancelled at least 24 hours before the end of the current period'
      + (price.trial ? ' (including the free trial)' : '') + '. Manage or cancel it in your Apple ID settings. ' + links;
  }
  return 'Your subscription renews automatically at ' + price.billed + ' until you cancel. '
    + (price.trial ? 'Cancel any time before the trial ends and you won\'t be charged. ' : '')
    + 'Manage or cancel any time from Settings → Account → Pocket Coach. ' + links;
}

function subscriptionsUnavailable() {
  if (typeof nativeToast === 'function') nativeToast('Subscriptions are temporarily unavailable. Please try again later.', 'error');
}

// Web/Android: Stripe sales switched off, or this product has no price yet.
function upgradesComingSoon() {
  if (typeof nativeToast === 'function') nativeToast('Upgrades coming soon.', 'info');
}

function webOfferState(offerId) {
  return window.PaymentsConfig ? window.PaymentsConfig.offerState(offerId) : 'available';
}

async function openCheckout(plan) {
  var billing = localStorage.getItem('billingCycle') || 'annual';
  var p = UPGRADE_PLANS[plan] || UPGRADE_PLANS.pro;
  if (!usesAppleIAP() && webOfferState(plan + '-' + billing) !== 'available') { upgradesComingSoon(); return; }
  if (usesAppleIAP()) await window.pocketCoachPayments.loadAppleProducts();
  var price = planPrice(plan, billing);
  if (!price) { subscriptionsUnavailable(); return; }
  var offer = planOffer(plan, billing);
  if (offer.state === 'current') {
    if (typeof nativeToast === 'function') nativeToast('You\'re already on this plan.', 'info');
    return;
  }
  if (offer.state === 'other-store') { showOtherStoreNotice(); return; }
  var switching = offer.state === 'switch';
  // Web: Stripe changes the running subscription's price and prorates the
  // difference on the next bill. iOS: the App Store handles the change.
  var switchNote = switching && !usesAppleIAP()
    ? '<p class="payment-sub">Your current subscription changes to ' + p.name + '. The price difference is adjusted on your next bill.</p>'
    : '';

  var modal = document.createElement('div');
  modal.className = 'payment-method-modal';
  modal.innerHTML = '<div class="payment-method-inner">'
    + '<h3>' + (switching ? 'Switch to ' + p.name : p.name + ' plan') + '</h3>'
    + '<p class="payment-sub">' + (price.trial ? price.trial + ', then ' : '') + price.billed + '</p>'
    + switchNote
    // EU/UK 14-day right of withdrawal: Stripe buyers must ask for the paid
    // service to start within the 14 days (unticked, required). The server
    // refuses checkout without it. Apple handles this for App Store purchases.
    + (usesAppleIAP() ? '' :
        '<label class="payment-waiver"><input type="checkbox" id="withdrawalWaiver"> '
      + '<span>I want my subscription to start straight away' + (price.trial ? ' when the free trial ends' : '')
      + '. I understand that if I cancel within 14 days of subscribing, I get a refund minus the days of paid service I\'ve used. '
      + '<a href="terms.html#refunds">Refunds</a></span></label>'
      + '<p class="payment-waiver-error" id="withdrawalWaiverError" role="alert"></p>')
    + '<button class="pay-btn pay-stripe" onclick="continueCheckout(this, \'' + plan + '\', \'' + billing + '\')"><span class="ui-icon">' + ICONS.creditCard + '</span> ' + (switching ? 'Switch plan' : 'Continue') + '</button>'
    + (usesAppleIAP()
      ? '<button type="button" class="payment-restore" onclick="this.closest(\'.payment-method-modal\').remove();pocketCoachPayments.restore()">Restore Purchases</button>'
      : '<p class="payment-note">Secure checkout powered by Stripe</p>')
    + '<p class="payment-note payment-terms">' + subscriptionTermsHtml(price) + '</p>'
    + '<button class="close-payment-modal" aria-label="Close" onclick="this.closest(\'.payment-method-modal\').remove()"><span class="ui-icon">' + ICONS.x + '</span></button>'
    + '</div>';
  document.body.appendChild(modal);
}

function continueCheckout(btn, plan, billing) {
  var waiver = document.getElementById('withdrawalWaiver');
  if (waiver && !waiver.checked) {
    var err = document.getElementById('withdrawalWaiverError');
    if (err) err.textContent = 'Please tick the box to continue.';
    waiver.focus();
    return;
  }
  btn.closest('.payment-method-modal').remove();
  // The server checks the off-season offer again; this only asks for it.
  var price = planPrice(plan, billing);
  var opts = { withdrawalWaiver: !!(waiver && waiver.checked) };
  if (price && price.offer) opts.offer = price.offer;
  pocketCoachPayments.purchase(plan, billing, opts);
}
window.continueCheckout = continueCheckout;

// Web and Android only — iOS buys through the App Store (payments.js).
async function checkoutWithStripe(plan, billing, opts) {
  document.querySelector('.payment-method-modal')?.remove();
  var username = window.currentUser || localStorage.getItem('fitnessAppUser');
  try {
    var res = await fetch(window.SERVER_URL + '/api/stripe/create-checkout-session', {
      method: 'POST',
      // The route requires a signed-in user (authenticateToken) — without the
      // token every web/Android checkout fails with a 401.
      headers: Object.assign({ 'Content-Type': 'application/json' }, typeof getAuthHeaders === 'function' ? getAuthHeaders() : {}),
      body: JSON.stringify(Object.assign(
        { username: username, plan: plan, billing: billing, withdrawalWaiver: !!(opts && opts.withdrawalWaiver) },
        opts && opts.product ? { product: opts.product } : {},
        opts && opts.offer ? { offer: opts.offer } : {}))
    });
    var data = await res.json();
    if (data.code === 'offer_not_eligible') {
      // The offer ended (or was used): show the normal price again.
      window.currentOffers = null;
      if (typeof nativeToast === 'function') nativeToast('That offer isn\'t available any more. Please choose your plan again.', 'error');
      if (typeof loadUserPlan === 'function') loadUserPlan();
      return;
    }
    if (data.code === 'sold_out') {
      if (typeof nativeToast === 'function') nativeToast('Sorry, that\'s sold out.', 'error');
      if (window.PaymentsConfig) window.PaymentsConfig.refresh({ force: true });
      return;
    }
    if (data.code === 'unavailable') { upgradesComingSoon(); return; }
    if (data.url) { window.location.href = data.url; return; }
    if (data.switched) {
      // The running subscription now has the new plan (no second subscription).
      if (typeof loadUserPlan === 'function') await loadUserPlan();
      if (typeof renderSubscriptionPanel === 'function') renderSubscriptionPanel();
      document.dispatchEvent(new CustomEvent('pc:plan-changed', { detail: { plan: window.currentUserPlan } }));
      if (typeof nativeToast === 'function') nativeToast('You\'re now on ' + ((UPGRADE_PLANS[plan] || {}).name || 'your new plan') + '.', 'success');
      return;
    }
    if (typeof nativeToast === 'function') {
      nativeToast(data.code === 'already_subscribed' ? 'You\'re already on this plan.' : (data.error || 'Could not start checkout'), 'error');
    }
  } catch {
    if (typeof nativeToast === 'function') nativeToast('Connection error', 'error');
  }
}

var UPGRADE_PLANS = {
  pro: {
    name: 'Pro', badge: 'AI features', chip: 'mx-chip--green', cardCls: 'pod--hero',
    // EUR list prices in cents, used when /api/payments/config has no live
    // Stripe price. Web/Android only; iOS shows the App Store's prices.
    monthlyMinor: 999, annualMinor: 7900,
    sub: null, // the trial, or "Cancel anytime" when there isn't one
    features: [
      ['sparkles', 'AI coach, daily briefs & weekly reviews'],
      ['sparkles', 'AI program generator & plateau detector'],
      ['sparkles', 'AI macro, sleep & check-in insights'],
      ['sparkles', 'AI rehab plans'],
      ['bookOpen', 'Premium e-books & training programs'],
      ['clipboard', 'Unlimited custom programs'],
      ['barChart', 'Full history & trends beyond 4 weeks'],
      ['sparkles', 'Priority support']
    ]
  },
  coach: {
    name: 'Coach', badge: 'For coaches', chip: 'mx-chip--brass', cardCls: 'pod--warn',
    monthlyMinor: 2400, annualMinor: 19900,
    sub: 'Everything in Pro, plus your coaching dashboard. Unlimited clients, one flat price. Pocket Coach Pro included for up to 10 of your clients.',
    features: [
      ['users', 'Full coaching dashboard'],
      ['sparkles', 'Pro included for 10 clients'],
      ['clipboard', 'Client roster'],
      ['pencil', 'AI draft messages · 400 AI credits a month'],
      ['barChart', 'Compliance tracking'],
      ['creditCard', 'Flat fee — no per-client']
    ]
  }
};

// Set once StoreKit has answered (with or without products), so a missing
// product shows "unavailable" instead of "Loading price…" forever.
var appleProductsSettled = false;

function upgradePriceHtml(key, billing) {
  var price = planPrice(key, billing);
  if (!price) {
    var msg = appleProductsSettled ? 'Subscriptions are temporarily unavailable' : 'Loading price…';
    return { price: '<span class="upg-per">' + msg + '</span>', note: '' };
  }
  return { price: price.headline + '<span class="upg-per">' + price.per + '</span>', note: price.note };
}

function upgradePlanCard(key, isAnnual) {
  var p = UPGRADE_PLANS[key];
  var idBase = key === 'pro' ? 'modalPro' : 'modalCoach';
  var billing = isAnnual ? 'annual' : 'monthly';
  var shown = upgradePriceHtml(key, billing);
  var price = planPrice(key, billing);
  var sub = p.sub || (price && price.trial) || 'Cancel anytime';
  var isCurrent = planOffer(key, billing).state === 'current';
  var comingSoon = !usesAppleIAP() && webOfferState(key + '-' + billing) !== 'available';
  return '<section class="pod ' + p.cardCls + ' mx-pod upg-plan upg-plan--' + key + '" aria-label="' + p.name + ' plan">'
    + '<div class="pod-row"><h4 class="pod-title mx-h3">' + p.name + '</h4><span class="mx-chip mx-chip--sm ' + p.chip + '">' + p.badge + '</span></div>'
    + '<div class="upg-price-block">'
    +   '<div class="upg-price" id="' + idBase + 'Price">' + shown.price + '</div>'
    +   '<div class="upg-note" id="' + idBase + 'Note">' + shown.note + '</div>'
    + '</div>'
    + '<div class="mx-meta" id="' + idBase + 'Sub">' + sub + '</div>'
    + '<ul class="upg-features">'
    + p.features.map(function (f) { return '<li><span class="ui-icon">' + ICONS[f[0]] + '</span>' + f[1] + '</li>'; }).join('')
    + '</ul>'
    + '<button type="button" class="mx-cta upg-cta upg-cta--' + key + '" id="' + idBase + 'CtaBtn"' + (isCurrent || comingSoon ? ' disabled aria-disabled="true"' : '') + ' onclick="this.closest(\'.payment-method-modal\').remove();openCheckout(\'' + key + '\')">'
    +   '<span id="' + idBase + 'Cta">' + (comingSoon && !isCurrent ? 'Upgrades coming soon' : planCtaLabel(key, billing)) + '</span><span class="mx-cta-icon"><span class="ui-icon">' + ICONS.sparkles + '</span></span>'
    + '</button>'
    + '</section>';
}

// opts.heading: replaces the "Upgrade" title, e.g. "You've used your 5 free
// AI uses this month" (ai-consent.js on ai.quota_exceeded).
function openUpgradeModal(defaultPlan, opts) {
  defaultPlan = defaultPlan || 'pro';
  var heading = opts && opts.heading
    ? String(opts.heading).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; })
    : 'Upgrade';
  var billing = localStorage.getItem('billingCycle') || 'annual';
  var isAnnual = (opts && opts.annual) ? true : billing === 'annual';
  var apple = usesAppleIAP();
  appleProductsSettled = false; // a failed load is retried below
  var sub = opts && opts.sub
    ? String(opts.sub).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; })
    : 'Unlock AI features and coaching tools';

  var overlay = document.createElement('div');
  overlay.className = 'payment-method-modal';
  overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
  overlay.innerHTML = '<div class="upg-sheet" role="dialog" aria-modal="true" aria-label="Upgrade Pocket Coach">'
    + '<button type="button" class="close-payment-modal" aria-label="Close" onclick="this.closest(\'.payment-method-modal\').remove()"><span class="ui-icon">' + ICONS.x + '</span></button>'
    + '<div class="upg-head">'
    +   '<span class="mx-kicker">Pocket Coach</span>'
    +   '<h3 class="upg-title">' + heading + '</h3>'
    +   '<p class="mx-sub">' + sub + '</p>'
    + '</div>'
    + '<div class="upg-billing">'
    +   '<span id="modalBillMonthly" class="' + (!isAnnual ? 'is-on' : '') + '">Monthly</span>'
    +   '<label class="upg-switch"><input type="checkbox" id="modalBillingToggle" ' + (isAnnual ? 'checked' : '') + ' onchange="toggleModalBilling()" aria-label="Bill annually"><span></span></label>'
    +   '<span id="modalBillAnnual" class="' + (isAnnual ? 'is-on' : '') + '">Annual</span>'
    // App Store prices vary by country, so the saving isn't a fixed % there.
    +   (apple ? '' : '<span class="mx-chip mx-chip--green mx-chip--sm" id="modalSaveChip">' + saveChipText() + '</span>')
    + '</div>'
    + upgradePlanCard('pro', isAnnual)
    + upgradePlanCard('coach', isAnnual)
    + '<div id="upgExtras">' + upgradeExtrasHtml() + '</div>'
    // opts.continueFree: an equal-weight way out (e.g. Client Pro ended).
    + (opts && opts.continueFree ? '<button type="button" class="mx-outline mx-outline--block upg-continue-free" onclick="this.closest(\'.payment-method-modal\').remove()">Continue with Free</button>' : '')
    + (apple ? '<button type="button" class="payment-restore" onclick="this.closest(\'.payment-method-modal\').remove();pocketCoachPayments.restore()">Restore Purchases</button>' : '')
    // Apple Guideline 3.1.2: the renewal terms sit on the paywall itself,
    // not only on the confirm sheet.
    + '<p class="payment-note payment-terms">'
    +   (apple ? 'Payment is charged to your Apple ID. Subscriptions renew automatically unless cancelled at least 24 hours before the end of the current period. Manage or cancel in your App Store account settings. ' : '')
    +   '<a href="terms.html">Terms of Use</a> · <a href="privacy.html">Privacy Policy</a></p>'
    + '</div>';
  document.body.appendChild(overlay);
  if (apple) Promise.all([
    window.pocketCoachPayments.loadAppleProducts(),
    window.PaymentsConfig ? window.PaymentsConfig.refresh() : null,
  ]).then(function () {
    appleProductsSettled = true;
    if (!overlay.isConnected) return;
    refreshModalPrices();
    // Passes/Lifetime appear once StoreKit and the server both have them.
    var extras = document.getElementById('upgExtras');
    if (extras) extras.innerHTML = upgradeExtrasHtml();
  });
  // Web/Android: what Stripe sells right now (prices, sold out, coming soon).
  if (!apple && window.PaymentsConfig) window.PaymentsConfig.refresh().then(function () {
    if (!overlay.isConnected) return;
    refreshModalPrices();
    var extras = document.getElementById('upgExtras');
    if (extras) extras.innerHTML = upgradeExtrasHtml();
    var chip = document.getElementById('modalSaveChip');
    if (chip) chip.textContent = saveChipText();
  });
}

function saveChipText() {
  var pct = Math.max(annualSavingPct('pro'), annualSavingPct('coach'));
  return pct ? 'Save up to ' + pct + '%' : 'Annual billing';
}

// Web/Android one-off and limited offers (iOS: appleExtrasHtml above).
// Shown only when the backend has a price for them; see isOfferVisible.
var UPGRADE_EXTRAS = {
  'founding-coach': { name: 'Founding Coach', desc: 'The Coach plan at the founding price, kept for as long as you stay subscribed. Limited to 50 coaches.', per: ' per month' },
  'prep-pass': { name: 'Prep Pass', desc: '16 weeks of Pro for one payment. No subscription. Buying another adds 16 more weeks.', per: '' },
  'meet-pass': { name: 'Meet Pass', desc: '8 weeks of Pro for one payment. No subscription.', per: '' },
  // The price comes from Stripe (STRIPE_PRICE_LIFETIME, €199), never from here.
  'lifetime': { name: 'Founder Lifetime', desc: 'Pro forever · Founder edition: limited to 100', per: ' one-time', inlinePrice: true }
};

// iOS (STORE-6): Meet Pass, Prep Pass and Lifetime from the App Store, only
// when the server and StoreKit both have them (PaymentsConfig.isOfferVisible).
// Founding Coach replaces Coach monthly on the Coach card instead.
function appleExtrasHtml() {
  var pay = window.pocketCoachPayments;
  if (!window.PaymentsConfig || !pay || !window.OneTimeOffers) return '';
  var rows = ['meet-pass', 'prep-pass', 'lifetime'].filter(function (id) { return window.PaymentsConfig.isOfferVisible(id); }).map(function (id) {
    var price = pay.appleOneTimePrice(id);
    var copy = price && window.OneTimeOffers.copyFor(id, price.headline, { passUntil: window.currentPassUntil });
    if (!copy) return '';
    return '<li class="upg-extra"><div class="upg-extra-copy"><strong>' + copy.name + '</strong><p class="mx-meta">' + copy.line + '</p>'
      + (copy.note ? '<p class="mx-meta upg-extra-note">' + copy.note + '</p>' : '') + '</div>'
      + '<button type="button" class="mx-outline upg-extra-btn" onclick="this.closest(\'.payment-method-modal\').remove();openAppleOneTimeSheet(\'' + id + '\')">' + price.headline + '</button></li>';
  }).filter(Boolean);
  if (!rows.length) return '';
  return '<section class="pod mx-pod upg-extras" aria-label="More ways to upgrade"><h4 class="pod-title mx-h3">More ways to upgrade</h4><ul class="upg-extras-list">' + rows.join('') + '</ul></section>';
}

// iOS confirm sheet for a pass or Lifetime: what it is, the localized
// price, that it doesn't renew, Restore and the Terms.
function openAppleOneTimeSheet(offerId) {
  var pay = window.pocketCoachPayments;
  var price = pay && pay.appleOneTimePrice(offerId);
  var copy = price && window.OneTimeOffers && window.OneTimeOffers.copyFor(offerId, price.headline, { passUntil: window.currentPassUntil });
  if (!copy) { subscriptionsUnavailable(); return; }
  var modal = document.createElement('div');
  modal.className = 'payment-method-modal';
  modal.innerHTML = '<div class="payment-method-inner" role="dialog" aria-modal="true" aria-labelledby="oneTimeTitle">'
    + '<h3 id="oneTimeTitle">' + copy.name + '</h3>'
    + '<p class="payment-sub">' + copy.line + '</p>'
    + (copy.note ? '<p class="payment-sub">' + copy.note + '</p>' : '')
    + '<button class="pay-btn pay-stripe" onclick="this.closest(\'.payment-method-modal\').remove();pocketCoachPayments.purchaseOneTime(\'' + offerId + '\')"><span class="ui-icon">' + ICONS.creditCard + '</span> Continue</button>'
    + '<button type="button" class="payment-restore" onclick="this.closest(\'.payment-method-modal\').remove();pocketCoachPayments.restore()">Restore Purchases</button>'
    + '<p class="payment-note payment-terms">One payment, charged to your Apple ID when you confirm. It does not renew. <a href="terms.html">Terms of Use</a> · <a href="privacy.html">Privacy Policy</a></p>'
    + '<button class="close-payment-modal" aria-label="Close" onclick="this.closest(\'.payment-method-modal\').remove()"><span class="ui-icon">' + ICONS.x + '</span></button>'
    + '</div>';
  document.body.appendChild(modal);
}
window.openAppleOneTimeSheet = openAppleOneTimeSheet;

function upgradeExtrasHtml() {
  if (usesAppleIAP()) return appleExtrasHtml();
  if (!window.PaymentsConfig) return '';
  var rows = Object.keys(UPGRADE_EXTRAS).filter(function (id) { return window.PaymentsConfig.isOfferVisible(id); }).map(function (id) {
    var x = UPGRADE_EXTRAS[id];
    var state = window.PaymentsConfig.offerState(id);
    var price = window.PaymentsConfig.stripePrice(id);
    var priceText = price ? formatPlanMoney(price.amount, price.currency) + x.per : '';
    var btn = state === 'sold_out'
      ? '<button type="button" class="mx-outline upg-extra-btn" disabled aria-disabled="true">Sold out</button>'
      : '<button type="button" class="mx-outline upg-extra-btn" onclick="this.closest(\'.payment-method-modal\').remove();openOfferCheckout(\'' + id + '\')">' + (priceText || 'Buy') + '</button>';
    var meta = x.inlinePrice && priceText ? priceText + ' · ' + x.desc : x.desc;
    return '<li class="upg-extra"><div class="upg-extra-copy"><strong>' + x.name + '</strong><p class="mx-meta">' + meta + '</p></div>' + btn + '</li>';
  });
  if (!rows.length) return '';
  return '<section class="pod mx-pod upg-extras" aria-label="More ways to upgrade"><h4 class="pod-title mx-h3">More ways to upgrade</h4><ul class="upg-extras-list">' + rows.join('') + '</ul></section>';
}

// Checkout sheet for a web-only offer: price, the EU withdrawal request, Terms.
function openOfferCheckout(offerId) {
  var x = UPGRADE_EXTRAS[offerId];
  if (!x || usesAppleIAP()) return;
  if (webOfferState(offerId) === 'sold_out') { if (typeof nativeToast === 'function') nativeToast('Sorry, that\'s sold out.', 'error'); return; }
  if (webOfferState(offerId) !== 'available') { upgradesComingSoon(); return; }
  var price = window.PaymentsConfig.stripePrice(offerId);
  var priceText = price ? formatPlanMoney(price.amount, price.currency) + x.per : 'Price shown at checkout';
  var oneOff = offerId !== 'founding-coach';
  var modal = document.createElement('div');
  modal.className = 'payment-method-modal';
  modal.innerHTML = '<div class="payment-method-inner">'
    + '<h3>' + x.name + '</h3>'
    + (x.inlinePrice
      ? '<p class="payment-sub">' + priceText + ' · ' + x.desc + '</p>'
      : '<p class="payment-sub">' + priceText + (oneOff ? ' · one payment' : '') + '</p>'
        + '<p class="payment-sub">' + x.desc + '</p>')
    + '<label class="payment-waiver"><input type="checkbox" id="withdrawalWaiver"> '
    + '<span>I want access to start straight away. I understand that ' + (oneOff
        ? 'I lose my 14-day right of withdrawal once access starts.'
        : 'if I cancel within 14 days of subscribing, I get a refund minus the days of paid service I\'ve used.')
    + ' <a href="terms.html#refunds">Refunds</a></span></label>'
    + '<p class="payment-waiver-error" id="withdrawalWaiverError" role="alert"></p>'
    + '<button class="pay-btn pay-stripe" onclick="continueOfferCheckout(this, \'' + offerId + '\')"><span class="ui-icon">' + ICONS.creditCard + '</span> Continue</button>'
    + '<p class="payment-note">Secure checkout powered by Stripe</p>'
    + '<p class="payment-note payment-terms">' + (oneOff ? 'One payment, no subscription. ' : 'Renews monthly until you cancel. ') + '<a href="terms.html">Terms of Use</a> · <a href="privacy.html">Privacy Policy</a></p>'
    + '<button class="close-payment-modal" aria-label="Close" onclick="this.closest(\'.payment-method-modal\').remove()"><span class="ui-icon">' + ICONS.x + '</span></button>'
    + '</div>';
  document.body.appendChild(modal);
}
window.openOfferCheckout = openOfferCheckout;

function continueOfferCheckout(btn, offerId) {
  var waiver = document.getElementById('withdrawalWaiver');
  if (waiver && !waiver.checked) {
    var err = document.getElementById('withdrawalWaiverError');
    if (err) err.textContent = 'Please tick the box to continue.';
    waiver.focus();
    return;
  }
  btn.closest('.payment-method-modal').remove();
  var plan = offerId === 'founding-coach' ? 'coach' : 'pro';
  checkoutWithStripe(plan, offerId === 'founding-coach' ? 'monthly' : null, { withdrawalWaiver: true, product: offerId });
}
window.continueOfferCheckout = continueOfferCheckout;

function refreshModalPrices() {
  var isAnnual = !!document.getElementById('modalBillingToggle')?.checked;
  var billing = isAnnual ? 'annual' : 'monthly';
  [['modalPro', 'pro'], ['modalCoach', 'coach']].forEach(function (pair) {
    var shown = upgradePriceHtml(pair[1], billing);
    var price = planPrice(pair[1], billing);
    var el = function (suffix) { return document.getElementById(pair[0] + suffix); };
    if (el('Price')) el('Price').innerHTML = shown.price;
    if (el('Note')) el('Note').textContent = shown.note;
    if (el('Sub') && !UPGRADE_PLANS[pair[1]].sub) el('Sub').textContent = (price && price.trial) || 'Cancel anytime';
    var isCurrent = planOffer(pair[1], billing).state === 'current';
    var comingSoon = !usesAppleIAP() && webOfferState(pair[1] + '-' + billing) !== 'available';
    if (el('Cta')) el('Cta').textContent = comingSoon && !isCurrent ? 'Upgrades coming soon' : planCtaLabel(pair[1], billing);
    if (el('CtaBtn')) { el('CtaBtn').disabled = isCurrent || comingSoon; el('CtaBtn').setAttribute('aria-disabled', isCurrent || comingSoon ? 'true' : 'false'); }
  });
}

function toggleModalBilling() {
  var isAnnual = document.getElementById('modalBillingToggle')?.checked;
  localStorage.setItem('billingCycle', isAnnual ? 'annual' : 'monthly');
  refreshModalPrices();
  document.getElementById('modalBillMonthly')?.classList.toggle('is-on', !isAnnual);
  document.getElementById('modalBillAnnual')?.classList.toggle('is-on', !!isAnnual);
}

async function openManageBilling() {
  var username = window.currentUser || localStorage.getItem('fitnessAppUser');
  if (!isPro() && !isCoach()) { openUpgradeModal(); return; }
  // iOS: Apple's subscription settings, or a note for web subscribers —
  // the iOS app never links to Stripe (see payments.js).
  if (usesAppleIAP()) { window.pocketCoachPayments.manage(); return; }
  try {
    var res = await fetch(window.SERVER_URL + '/api/stripe/portal?username=' + encodeURIComponent(username), {
      headers: getAuthHeaders()
    });
    var data = await res.json();
    if (data.url) window.location.href = data.url;
    else if (typeof nativeToast === 'function') nativeToast('Could not open billing portal', 'error');
  } catch {
    if (typeof nativeToast === 'function') nativeToast('Connection error', 'error');
  }
}

window.openUpgradeModal = openUpgradeModal;
window.openCheckout = openCheckout;
window.openManageBilling = openManageBilling;
window.renderLockedCard = renderLockedCard;
window.loadUserPlan = loadUserPlan;

function renderSubscriptionPanel() {
  var plan = window.currentUserPlan || 'free';
  var label = document.getElementById('subPlanLabel');
  var status = document.getElementById('subStatusLabel');
  var btn = document.getElementById('subActionBtn');
  if (label) label.textContent = plan === 'coach' ? 'Coach Plan' : plan === 'pro' ? 'Pro Plan' : 'Free Plan';
  var desc = window.PlanSource
    ? window.PlanSource.describePlanSource({
        plan: plan, source: window.currentPlanSource, expiresAt: window.currentPlanExpiresAt,
        subStatus: window.currentSubStatus,
        founding: !!(window.currentSubscription && window.currentSubscription.founding),
        billing: window.currentSubscription && window.currentSubscription.billing,
        passUntil: window.currentPassUntil,
        coachName: window.currentClientPro && window.currentClientPro.coachName,
        coachUsername: window.currentCoachPro && window.currentCoachPro.coachUsername,
      })
    : { status: '', isSubscription: plan !== 'free' };
  if (status) status.textContent = desc.status;
  var restore = document.getElementById('subRestoreBtn');
  if (restore) restore.hidden = !usesAppleIAP();
  if (btn) {
    // Subscriptions are managed in Stripe/App Store. Pass, trial and lifetime
    // holders have nothing to manage, so the button shows the plans instead.
    var manages = plan !== 'free' && desc.isSubscription;
    btn.textContent = manages ? 'Manage Subscription' : plan === 'free' ? 'Upgrade' : 'See plans';
    btn.onclick = manages ? function () { openManageBilling(); } : function () { openUpgradeModal('pro'); };
    btn.style.background = manages ? 'transparent' : '';
    btn.style.border = manages ? '1px solid var(--border-color)' : '';
    btn.style.color = manages ? 'var(--secondary-text)' : '';
  }
}

async function loadReferralPanel() {
  var username = window.currentUser || localStorage.getItem('fitnessAppUser');
  var linkInput = document.getElementById('referralLinkInput');
  var badge = document.getElementById('referralCreditBadge');
  var statsEl = document.getElementById('referralStats');

  if (window.currentReferralCode) {
    var url = window.AppLinks ? window.AppLinks.inviteUrl(window.currentReferralCode) : 'https://pocketcoachcoms.org/#signup?ref=' + window.currentReferralCode;
    if (linkInput) linkInput.value = url;
  }

  try {
    var res = await fetch(window.SERVER_URL + '/api/referral/stats?username=' + encodeURIComponent(username), {
      headers: getAuthHeaders()
    });
    var data = await res.json();
    if (linkInput && data.referralCode) {
      linkInput.value = window.AppLinks ? window.AppLinks.inviteUrl(data.referralCode) : 'https://pocketcoachcoms.org/#signup?ref=' + data.referralCode;
    }
    var iosApp = !!(window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'ios');
    if (badge && data.referralCredits > 0 && !iosApp) {
      badge.style.display = '';
      badge.innerHTML = '<span class="ui-icon">' + ICONS.gift + '</span> You have <strong>' + data.referralCredits + ' free month' + (data.referralCredits > 1 ? 's' : '') + '</strong> — applied on your next upgrade';
    }
    if (statsEl) statsEl.textContent = data.referralCount + ' friend' + (data.referralCount !== 1 ? 's' : '') + ' referred';
  } catch {
    if (statsEl) statsEl.textContent = '';
  }
}

function copyReferralLink() {
  var input = document.getElementById('referralLinkInput');
  if (!input || !input.value) return;
  navigator.clipboard?.writeText(input.value).then(function () {
    if (typeof nativeToast === 'function') nativeToast('Referral link copied!', 'success');
  }).catch(function () {
    input.select();
    document.execCommand('copy');
    if (typeof nativeToast === 'function') nativeToast('Referral link copied!', 'success');
  });
}

window.renderSubscriptionPanel = renderSubscriptionPanel;
window.loadReferralPanel = loadReferralPanel;
window.copyReferralLink = copyReferralLink;

// Restore plan on page load
window.currentUserPlan = localStorage.getItem('userPlan') || 'free';
window.currentSubStatus = 'none';

// ────────────────────────────────────────────────────────────────────────────

// ── Opening sequence: loading screen → logbook opens → home tab ──
// Plays after a sign-in and on every launch while already signed in. The real
// render/init work happens underneath the overlay, so the animation never
// delays the app being ready.
const LOGIN_LOADING_STEPS = [
  "Signing you in",
  "Syncing your log",
  "Loading today's program",
  "Crunching your PRs",
  "Almost there"
];
const LOGIN_LOADING_DURATION_MS = 2200;
// Launch only: the bar holds at this point until startup reports the app is
// rendered, and gives up waiting after LOGIN_LOADING_MAX_WAIT_MS.
const LOGIN_LOADING_HOLD_PCT = 90;
const LOGIN_LOADING_MAX_WAIT_MS = 6000;
// Matches the cover-open + zoom-out timing in css/login.css
const LOGBOOK_OPEN_MS = 1900;

let _loadingTimer = null;
let _loadingAppReady = false;
let _readyTimer = null;

function _escapeLoginHtml(value) {
  const div = document.createElement('div');
  div.textContent = String(value);
  return div.innerHTML;
}

function _startLoadingScreen() {
  const loadingEl = document.getElementById('loadingContainer');
  if (!loadingEl) { _loadingAppReady = true; return; }
  if (_loadingTimer) return; // already running (launch sequence)

  loadingEl.style.display = '';
  const fillEl = document.getElementById('loadingProgressFill');
  const pctEl = document.getElementById('loadingProgressPct');
  const statusEl = document.getElementById('loadingStatusLabel');
  const t0 = Date.now();

  // setInterval, not requestAnimationFrame — this has to keep advancing even if
  // the webview loses foreground/compositing focus mid-login (e.g. an OS
  // permission prompt steals focus right after sign-in).
  _loadingTimer = setInterval(() => {
    const elapsed = Date.now() - t0;
    if (elapsed >= LOGIN_LOADING_MAX_WAIT_MS) _loadingAppReady = true;
    const cap = _loadingAppReady ? 100 : LOGIN_LOADING_HOLD_PCT;
    const pct = Math.min(cap, (elapsed / LOGIN_LOADING_DURATION_MS) * 100);
    if (fillEl) fillEl.style.width = pct + '%';
    if (pctEl) pctEl.textContent = Math.round(pct) + '%';
    if (statusEl) {
      const idx = Math.min(LOGIN_LOADING_STEPS.length - 1, Math.floor((pct / 100) * LOGIN_LOADING_STEPS.length));
      statusEl.textContent = LOGIN_LOADING_STEPS[idx];
    }
    if (pct >= 100) {
      clearInterval(_loadingTimer);
      _loadingTimer = null;
      setTimeout(_showSessionReady, 350);
    }
  }, 60);
}

// Startup calls this once Home has rendered underneath the launch overlay.
function _markAppReady() {
  _loadingAppReady = true;
}
window._markAppReady = _markAppReady;

function _runPostLoginSequence(renderFn) {
  const loginEl = document.getElementById('loginContainer');
  if (loginEl) loginEl.style.display = 'none';

  try {
    if (typeof renderFn === 'function') renderFn();
  } catch (err) {
    console.error('[Login] post-login render error:', err);
  }
  if (typeof window.renderYourCoachSection === 'function') window.renderYourCoachSection();
  // They came from their coach's connect link (src/js/coach-connect.js).
  if (typeof window.offerCoachConnect === 'function') window.offerCoachConnect();
  // Back mid-workout in performance mode — re-enter it now that login has
  // navigated to Home (src/js/performance-mode.js)
  if (typeof window.restorePerformanceModeIfNeeded === 'function') window.restorePerformanceModeIfNeeded();
  // Ask the server for the plan on every sign-in (password, Firebase,
  // offline). Without this the app kept treating paid and admin accounts as
  // Free until a payment screen happened to refresh it.
  if (typeof loadUserPlan === 'function') loadUserPlan();

  _loadingAppReady = true;
  _startLoadingScreen();
}

function _showSessionReady() {
  const loadingEl = document.getElementById('loadingContainer');
  const readyEl = document.getElementById('sessionReadyContainer');
  if (loadingEl) loadingEl.style.display = 'none';
  document.documentElement.classList.remove('pc-booting');

  if (!readyEl) return;

  const kickerEl = document.getElementById('sessionReadyKicker');
  if (kickerEl) {
    kickerEl.textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  const headlineEl = document.getElementById('sessionReadyHeadline');
  if (headlineEl) {
    const workoutName = (typeof window.getTodayWorkoutName === 'function') ? window.getTodayWorkoutName() : null;
    headlineEl.innerHTML = workoutName
      ? `${_escapeLoginHtml(workoutName)}.<br>Let's move.`
      : `Let's move.`;
  }
  readyEl.style.display = '';
  _readyTimer = setTimeout(window._finishPostLoginSequence, LOGBOOK_OPEN_MS);
}

function _finishPostLoginSequence() {
  clearTimeout(_readyTimer);
  const readyEl = document.getElementById('sessionReadyContainer');
  if (readyEl) readyEl.style.display = 'none';
}
window._finishPostLoginSequence = _finishPostLoginSequence;

// Launch while already signed in: play the opening straight away (the
// pc-booting class set in <head> already hides the login form). Startup's
// DOMContentLoaded handler renders Home underneath and calls _markAppReady().
if (savedUser) {
  _startLoadingScreen();
} else {
  // forceFreshLogin() dropped the session — back to the login form
  document.documentElement.classList.remove('pc-booting');
}

async function startLogin() {
  const btn = document.getElementById('loginButton');
  setLoading(btn, true);
  let username = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value.trim();
  const errorEl = document.getElementById('loginError');

  if (errorEl) {
    errorEl.textContent = '';
  }

  if (!username || !password) {
    if (errorEl) {
      errorEl.textContent = "Please enter both username and password.";
    } else {
      console.warn("Please enter both username and password.");
    }
    setLoading(btn, false);
    return;
  }

  try {
    let result;

    // ── Firebase Auth ────────────────────────────────────────────────────────
    // Resolves username → email server-side, signs in via Firebase, and hands
    // the ID token to the same post-login flow below.
    if (window.firebaseAuth?.isAvailable()) {
      try {
        const fb = await window.firebaseAuth.login({ usernameOrEmail: username, password });
        if (fb.needsVerification) {
          showVerifyEmailScreen(username, 'login');
          return;
        }
        if (fb.username) username = fb.username;
        result = { success: true, token: fb.token, username };
      } catch (fbErr) {
        if (errorEl) errorEl.textContent = fbErr.message || 'Login failed.';
        return;
      }
    } else if (typeof window.login === 'function') {
      result = await window.login(username, password);
    } else {
      if (errorEl) errorEl.textContent = 'Firebase is not configured.';
      return;
    }

    if (result && result.token) {
      window.authToken = result.token;
      persistLoginIdentity(username, result.token);
    }

    if (result && result.success === false) {
      const message = result.error?.message || result.message || "Invalid username or password.";
      if (errorEl) {
        errorEl.textContent = message;
      } else {
        console.warn(message);
      }
      return;
    }

    if (!result?.token) {
      if (errorEl) {
        errorEl.textContent = 'Login failed: missing JWT token. Please try again.';
      }
      return;
    }

    if (result) {
      setCurrentUser(username);
      localStorage.setItem("fitnessAppUser", username);
      persistLoginIdentity(username, result.token);
      _saveLocalCredentials(username, password); // cache for offline login
      _applyRememberMe(username);

      const userDisplayEl = document.getElementById("userDisplay");
      if (userDisplayEl) userDisplayEl.textContent = username;

      // ── Render immediately from local data (hidden behind the loading screen) ──
      _runPostLoginSequence(() => {
        openSection('pocketFit');
        window.renderWorkouts();
        renderMacroTargets({ useFallback: true }); // show cached targets instantly
        renderWeights();
        renderCardio();
        initCardioDateChip?.();
        renderPosingTab();
        if (typeof window.renderCrossfitWorkouts === 'function') window.renderCrossfitWorkouts();
        loadTemplateDropdown();
        loadProgramTemplates();
        renderDailyMacroProgress();
        if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
        if (typeof window.initSessionContext === 'function') window.initSessionContext();
        if (!window.FEATURES?.PROGRAM_BUILDER_V2) {
          loadProgramDropdown();
          checkActiveProgram();
        }
        loadUserExercises();
      });

      // ── Background syncs — fire-and-forget so they don't delay the UI ────────
      Promise.resolve().then(async () => {
        try {
          if (typeof syncLocalHistoryFromWorkouts === 'function') syncLocalHistoryFromWorkouts();
          if (typeof window.archiveWorkoutsToBackend === 'function') window.archiveWorkoutsToBackend();
          if (typeof window.refreshRemoteOverloadCache === 'function') window.refreshRemoteOverloadCache(username);
          // Fetch fresh macro targets and re-render if they differ from cache
          const fetchedTargets = await fetchUserMacroTargets(username);
          if (fetchedTargets) renderMacroTargets({ useFallback: false });
          // Non-critical background syncs to the backend
          loadProgramsFromBackend(username);
          archiveBodyweightToBackend(username);
          syncMeasurementsToBackend(username);
          syncCardioToBackend(username);
          syncCrossfitToBackend(username);
        } catch (syncErr) {
          console.warn('[Login] Background sync error:', syncErr);
        }
      });
    }
  } catch (error) {
    console.error('Login error:', error);
    // Server unreachable — try cached local credentials
    const localOk = await _checkLocalCredentials(username, password);
    if (localOk) {
      console.info('Server offline — using cached local credentials');
      _doLocalLogin(username);
      return;
    }
    if (errorEl) {
      const isTimeout = error.name === 'AbortError';
      errorEl.textContent = isTimeout
        ? 'Server is starting up (this can take ~30 s on first load). Please try again in a moment.'
        : 'Unable to connect to the server. Please try again later.';
    }
    // Don't call loadTemplateDropdown here — no token means remote fetch would 401
  } finally {
    setLoading(btn, false);
  }
}

// Reuses the same username field the login form already has — Firebase's
// reset flow is email-based, but firebaseAuth.resetPassword() resolves that
// server-side the same way login() does, so the user never needs to know
// their email if they signed up before that field existed.
async function startForgotPassword() {
  const username = document.getElementById('username').value.trim();
  const errorEl = document.getElementById('loginError');
  const link = document.getElementById('forgotPasswordLink');

  if (!username) {
    if (errorEl) errorEl.textContent = 'Enter your username above first, then tap "Forgot password?".';
    return;
  }
  if (!window.firebaseAuth?.isAvailable()) {
    if (errorEl) errorEl.textContent = 'Password reset isn\'t available for this account yet — contact support.';
    return;
  }

  if (link) link.disabled = true;
  if (errorEl) { errorEl.textContent = 'Sending reset link…'; errorEl.classList.remove('login-error--success'); }

  try {
    const { email } = await window.firebaseAuth.resetPassword(username);
    if (errorEl) {
      errorEl.textContent = `Reset link sent to ${email} — check your inbox.`;
      errorEl.classList.add('login-error--success');
    }
  } catch (err) {
    if (errorEl) {
      errorEl.classList.remove('login-error--success');
      errorEl.textContent = err.message || 'Could not send reset link.';
    }
  } finally {
    if (link) link.disabled = false;
  }
}

function showTab(tabName) {
  // Redirect legacy coachingTab references to the new split tabs
  if (tabName === 'coachingTab') {
    tabName = isCoachModeEnabled() ? 'clientsTab' : 'homeTab';
  }
  if ((tabName === 'clientsTab' || tabName === 'coachOpsTab') && !isCoachModeEnabled()) {
    tabName = 'homeTab';
  }
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  const tab = document.getElementById(tabName);
  if (!tab) {
    console.warn(`[Tabs] Missing tab DOM node: ${tabName}`);
    return;
  }
  // Performance mode hides the bottom nav and only makes sense on the Log tab —
  // any navigation elsewhere (e.g. login landing on Home) must leave it, or the
  // user is stuck on a tab with no way to navigate.
  if (tabName !== 'logTab' && document.body.classList.contains('performance-mode')
      && typeof window.exitPerformanceMode === 'function') {
    window.exitPerformanceMode();
  }
  tab.classList.add('active');
  // Sync bottom nav active state
  document.querySelectorAll('#bottomNav .bn-item[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  if (typeof animateTabSwitch === 'function') {
    animateTabSwitch(tab);
  }
  activeTab = tab;


  switch (tabName) {
    case 'homeTab':
      renderHomeDashboard();
      if (typeof renderDailyPulseCard === 'function') renderDailyPulseCard();
      if (typeof renderDueNowRail === 'function') renderDueNowRail();
      if (typeof window.renderWeeklyRecapCard === "function") window.renderWeeklyRecapCard();
      if (typeof window.initAiCoach === 'function' && currentUser) window.initAiCoach(currentUser);
      break;
    case 'clientsTab':
      renderCoachDashboard();
      if (typeof renderCoachStatsBar === 'function') renderCoachStatsBar();
      break;
    case 'coachOpsTab':
      initCoachOpsSubtabs();
      // Render the first active sub-tab (programs) on first visit
      if (typeof renderCoachProgramBuilder === 'function') renderCoachProgramBuilder();
      break;
    case 'macroTab':
      if (window.renderSparklines) {
        renderSparklines();
        renderHeatmap();
        updateOfflineBadge();
      }
      if (window.HealthNutrition) window.HealthNutrition.refresh();
      if (typeof window.renderNutritionReviewRow === 'function') window.renderNutritionReviewRow();
      if (typeof showMacroSubTab === 'function') {
        showMacroSubTab(getSavedMacroSubTab() || 'targets');
      } else if (typeof openMacrosMain === 'function') {
        openMacrosMain();
      }
      break;
    case 'logTab':
      if (typeof window.renderLogbookCover === 'function') window.renderLogbookCover();
      if (typeof window.renderTrainHero === 'function') window.renderTrainHero();
      if (typeof window.renderVolumeLandmarks === 'function') window.renderVolumeLandmarks();
      if (typeof window.renderSessionQueue === 'function') window.renderSessionQueue();
      if (typeof window.renderTrainReadinessStrip === 'function') window.renderTrainReadinessStrip();
      if (typeof window.renderSessionSoFar === 'function') window.renderSessionSoFar();
      if (window.renderWorkouts) renderWorkouts();
      if (typeof window.renderGamificationUI === 'function' && currentUser) {
        window.renderGamificationUI(currentUser);
      }
      if (typeof getSmartTip === 'function') {
        const tip = getSmartTip('logScreen');
        const tipEl = document.getElementById('logSmartTip');
        if (tipEl && tip) { tipEl.textContent = tip; tipEl.style.display = ''; }
      }
      if (typeof applyArchetypeDefaults === 'function') applyArchetypeDefaults();
      break;
    case 'weightTab':
      renderWeights();
      if (typeof window.maybePromptWeightGoal === 'function') window.maybePromptWeightGoal();
      break;
    case 'bodyTab':
      if (typeof window.renderBodyHub === 'function') window.renderBodyHub();
      break;
    case 'librariesTab':
      if (typeof renderLibraries === 'function') renderLibraries();
      break;
    case 'checkInTab':
      renderCheckInTab();
      break;
    case 'cardioTab':
      renderCardio();
      break;
    case 'posingTab':
      renderPosingTab();
      break;
    case 'functionalTab':
      if (typeof window.renderFunctionalTab === 'function') window.renderFunctionalTab();
      break;
    case 'powerliftingTab':
      renderPowerliftingTab();
      break;
    case 'programTab':
      if (typeof window.loadProgramTemplates === 'function') {
        window.loadProgramTemplates();
      }
      if (typeof window.initProgramBuilder === 'function') {
        window.initProgramBuilder();
      }
      if (!window.FEATURES?.PROGRAM_BUILDER_V2) {
        loadProgramDropdown();
      }
      break;
    case 'communityTab':
      if (window.showCommunitySection) showCommunitySection('groups');
      // Refresh the Share inbox badge whenever the community tab is opened
      if (currentUser && window.Shares) window.Shares.refresh().catch(() => {});
      // Pick up friend requests sent since the last poll (updates the Friends badge)
      if (window.Friends) window.Friends.sync().catch(() => {});
      if (window.Notifications) window.Notifications.refresh().catch(() => {});
      break;
    case 'mobilityTab':
      if (typeof window.initMobilityTab === 'function') window.initMobilityTab();
      break;
    case 'leaderboardTab':
      if (window.initLeaderboard) initLeaderboard();
      if (window.Notifications) window.Notifications.refresh().catch(() => {});
      break;
    case 'userStatsTab':
      break;
    case 'groupStatsTab':
      break;
    case 'progressTab':
      showWorkoutProgress();
      renderPRs();
      if (typeof renderGoalProgressList === 'function') {
        renderGoalProgressList();
      }
      // Goal form and weekly set targets live on this tab (moved from Settings).
      if (typeof initSmartGoalForm === 'function') initSmartGoalForm();
      if (typeof initMuscleTargetsForm === 'function') initMuscleTargetsForm();
      initInsightSections();
      runPlateauCheck(currentUser);
      if (typeof window.renderNutritionInsightsCard === 'function') window.renderNutritionInsightsCard();
      break;
    case 'logHistoryTab':
      renderWorkoutHistoryTab();
      break;
    case 'profileTab':
      ensureProfileTabRendered();
      break;
    case 'settingsTab': {
      if (!document.getElementById('settingsFormContainer')) {
        console.warn('[Tabs:showTab] Missing #settingsFormContainer container.');
        break;
      }
      if (typeof initSettingsPage === 'function') {
        initSettingsPage();
      }
      // Pick up coach invites and messages sent since the app was opened.
      if (typeof window.renderYourCoachSection === 'function') window.renderYourCoachSection();
      if (typeof window.markYourCoachSeen === 'function') window.markYourCoachSeen();
      const theme = localStorage.getItem('theme') || 'light';
      const themeSel = document.getElementById('themeSelect');
      if (themeSel) themeSel.value = theme;
      const savedUnit = localStorage.getItem('defaultWeightUnit');
      if (savedUnit) {
        const weightUnitSelect = document.getElementById('weightUnit');
        if (weightUnitSelect) weightUnitSelect.value = savedUnit;
      }
      const appModeSelect = document.getElementById('appModeSelect');
      if (appModeSelect) {
        appModeSelect.value = getCurrentAppMode();
      }
      const coachModeToggle = document.getElementById('coachModeToggle');
      if (coachModeToggle) {
      if (typeof initMuscleTargetsForm === 'function') initMuscleTargetsForm();
        coachModeToggle.checked = isCoachModeEnabled();
        coachModeToggle.disabled = getCurrentAppMode() !== 'both';
      }
      const autoIncrementToggle = document.getElementById('autoIncrementToggle');
      if (autoIncrementToggle) {
        autoIncrementToggle.checked = localStorage.getItem('autoIncrementEnabled') !== 'false';
      }
      const gymPromptSetting = document.getElementById('gymPromptSetting');
      if (gymPromptSetting && typeof window.isGymPromptEnabled === 'function') {
        gymPromptSetting.checked = window.isGymPromptEnabled();
      }
      initSmartGoalForm();
      if (typeof initMuscleTargetsForm === 'function') initMuscleTargetsForm();
      if (typeof renderRemindersPanel === 'function') renderRemindersPanel();
      renderSubscriptionPanel();
      loadReferralPanel();
      if (typeof renderSettingsHero === 'function') renderSettingsHero();
      // Tile → page navigation lives in src/js/settings.js (openSettingsPage).
      break;
    }
  }
}

function renderWorkoutHistoryTab() {
  const historyTab = document.getElementById('logHistoryTab');
  const workoutContainer = document.getElementById('logHistoryContainer');
  if (!historyTab || !workoutContainer) {
    if (!historyTab) {
      console.warn('[Tabs:renderWorkoutHistoryTab] Missing #logHistoryTab container.');
    }
    if (!workoutContainer) {
      console.warn('[Tabs:renderWorkoutHistoryTab] Missing #logHistoryContainer container.');
    }
    if (historyTab) {
      historyTab.insertAdjacentHTML(
        'beforeend',
        '<p style="opacity:.7;">Log History is unavailable because required UI elements are missing.</p>'
      );
    }
    return;
  }

  workoutContainer.innerHTML = '<p style="opacity:.7;">Loading workout history…</p>';

  if (typeof showHistoryMiniTab === 'function') {
    showHistoryMiniTab('workout');
    return;
  }

  console.warn('[Tabs] showHistoryMiniTab is unavailable, using fallback renderer.');
  if (typeof renderWorkoutHistoryFallback === 'function') {
    renderWorkoutHistoryFallback(workoutContainer);
  } else {
    workoutContainer.innerHTML = '<p style="opacity:.7;">Workout history renderer is unavailable.</p>';
  }
}

function ensureProfileTabRendered(retries = 8) {
  const profileContainer = document.getElementById('profileTabContent');
  if (!profileContainer) {
    console.warn('[Tabs] Missing profileTabContent DOM node.');
    const profileTab = document.getElementById('profileTab');
    if (profileTab) {
      const existingMessage = profileTab.querySelector('[data-profile-fallback="missing-node"]');
      if (!existingMessage) {
        const fallback = document.createElement('p');
        fallback.dataset.profileFallback = 'missing-node';
        fallback.style.opacity = '.7';
        fallback.textContent = 'Profile content is unavailable because required UI elements are missing.';
        profileTab.appendChild(fallback);
      }
    }
    return;
  }

  profileContainer.innerHTML = '<p style="opacity:.7;">Loading profile…</p>';

  if (typeof window.renderProfileTab === 'function') {
    try {
      window.renderProfileTab();
      if (!profileContainer.innerHTML.trim()) {
        profileContainer.innerHTML = '<p style="opacity:.7;">Profile has no data to display yet.</p>';
      }
    } catch (error) {
      console.warn('[Tabs] renderProfileTab failed.', error);
      profileContainer.innerHTML = '<p style="opacity:.7;">Unable to render Profile right now. Please try again.</p>';
    }
    return;
  }

  if (retries > 0) {
    if (typeof window.initSettingsPage === 'function') {
      window.initSettingsPage();
    }
    setTimeout(() => ensureProfileTabRendered(retries - 1), 75);
  } else {
    console.warn('[Tabs] renderProfileTab is unavailable after retries.');
    profileContainer.innerHTML = '<p style="opacity:.7;">Profile renderer is unavailable.</p>';
  }
}

function bindSideMenuTabLinks() {
  // Sidebar replaced by bottom nav — nothing to bind here.
}

function loadMacroTargetsFromLocal() {
  const raw = localStorage.getItem('macroTargets');
  if (raw) {
    return JSON.parse(raw);
  }
  return null;
}

function normalizeMacroTargets(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const pick = (...keys) => {
    for (const k of keys) {
      const v = Number(raw[k]);
      if (raw[k] != null && raw[k] !== '' && Number.isFinite(v)) return v;
    }
    return null;
  };
  const calories = pick('calories', 'Calories');
  if (!calories) return null;
  return {
    calories,
    protein: pick('protein', 'Protein') || 0,
    fat:     pick('fat', 'Fat') || 0,
    carbs:   pick('carbs', 'Carbs') || 0,
  };
}

async function fetchUserMacroTargets(username) {
  if (!username) return false;
  try {
    const response = await fetchWithTimeout(
      `${window.SERVER_URL}/macrotargets?username=${encodeURIComponent(username)}`,
      { headers: getAuthHeaders() },
      8000
    );
    const data = await response.json();
    if (!data.success || !data.item) throw new Error('No macro targets found for this user');

    // The server returns Airtable-shaped fields (Calories/Protein/Fat/Carbs);
    // everything on the device reads lowercase keys. Storing the item as-is
    // replaced the user's saved targets with an object the macro tab can't
    // read, so saves looked like they never went through after a restart.
    const fields = normalizeMacroTargets(data.item);
    if (!fields) throw new Error('No macro targets found for this user');
    saveMacroTargetsToTop(fields);
    localStorage.setItem('macroTargets', JSON.stringify(fields));
    localStorage.setItem(`macroTargets_${username}`, JSON.stringify(fields));
    return true;
  } catch (error) {
    console.warn('Unable to fetch macro targets:', error);
    return false;
  }
}


  

// SIGNUP
async function startSignup() {
  const btn = document.getElementById('signupButton');
  setLoading(btn, true);
  const username = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value.trim();
  const errorEl = document.getElementById('loginError');

  if (errorEl) errorEl.textContent = '';

  if (!username || !password) {
    if (errorEl) errorEl.textContent = "Please fill in both username and password.";
    setLoading(btn, false);
    return;
  }
  if (username.length < 2 || username.length > 64) {
    if (errorEl) errorEl.textContent = "Username must be between 2 and 64 characters.";
    setLoading(btn, false);
    return;
  }
  if (password.length < 6) {
    if (errorEl) errorEl.textContent = "Password must be at least 6 characters.";
    setLoading(btn, false);
    return;
  }
  if (password.length > 128) {
    if (errorEl) errorEl.textContent = "Password is too long (max 128 characters).";
    setLoading(btn, false);
    return;
  }
  // Age + health data are required and re-checked by /auth/signup-complete.
  // marketingEmails is optional and unticked by default (opt-in, EU rules):
  // weekly recap, monthly summary and reminder emails.
  const consents = {
    ageConfirmed: !!document.getElementById('signupAgeConfirm')?.checked,
    healthData:   !!document.getElementById('signupHealthConsent')?.checked,
    marketingEmails: !!document.getElementById('signupMarketingConsent')?.checked
  };
  if (!consents.ageConfirmed) {
    if (errorEl) errorEl.textContent = "You must be 16 or older to use Pocket Coach.";
    setLoading(btn, false);
    return;
  }
  if (!consents.healthData) {
    if (errorEl) errorEl.textContent = "Please agree to the storage of your health and fitness data — the app can't work without it.";
    setLoading(btn, false);
    return;
  }

  // ── Firebase Auth ────────────────────────────────────────────────────────
  // Signup collects all three: username (login identifier), email (new —
  // Firebase identity + verification), password (owned by Firebase). The
  // email field is shown by _switchLoginTab when this path is active.
  if (window.firebaseAuth?.isAvailable()) {
    const email = document.getElementById('signupEmail')?.value.trim() || '';
    if (!email || !email.includes('@')) {
      if (errorEl) errorEl.textContent = 'Please enter a valid email address.';
      setLoading(btn, false);
      return;
    }
    try {
      if (errorEl) errorEl.textContent = 'Creating your account…';
      // If a prior attempt already created the Firebase account (e.g. a retry
      // after a username-taken race), don't call createUserWithEmailAndPassword
      // again — it would fail as "already in use". completeSignup reuses the
      // signed-in session instead.
      const alreadyCreated = typeof firebase !== 'undefined' && firebase.auth?.().currentUser;
      // Code from an invite link (src/js/app-links.js), if they came from one.
      const referredBy = window.AppLinks?.pendingReferral() || undefined;
      const result = alreadyCreated
        ? await window.firebaseAuth.completeSignup({ username, referredBy, consents })
        : await window.firebaseAuth.signup({ username, email, password, referredBy, consents });
      window.AppLinks?.clearReferral();
      // Identity is stored, but the app stays locked until email verification —
      // the server rejects every protected route for unverified accounts.
      persistLoginIdentity(username, null);
      showVerifyEmailScreen(email, 'signup');
    } catch (fbErr) {
      if (errorEl) errorEl.textContent = fbErr.message || 'Signup failed. Please try again.';
    } finally {
      setLoading(btn, false);
    }
    return;
  }

  try {
    if (errorEl) errorEl.textContent = 'Creating your account…';
    const response = await fetch(`${window.SERVER_URL}/register`, {
      method: 'POST',
      credentials: "include",
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const result = await response.json();

    if (result.success) {
      // Auto-login after signup so onboarding can persist settings to the right user
      const loginResponse = await fetch(`${window.SERVER_URL}/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const loginResult = await loginResponse.json();
      if (loginResult.success || loginResult.token) {
        if (loginResult.token) localStorage.setItem('token', loginResult.token);
        setCurrentUser(username);
        _saveLocalCredentials(username, password); // cache for offline login
        document.getElementById('loginContainer').style.display = 'none';
        showOnboarding();
      } else {
        alert("Account created! Please log in to continue.");
      }
    } else {
      const message = result.error?.message || result.message || "Signup failed. Please try again.";
      if (errorEl) errorEl.textContent = message;
      else alert(message);
    }
  } catch (error) {
    console.error('Signup error:', error);
    alert("Error connecting to server. If you already have an account, try logging in instead.");

    if (errorEl) errorEl.textContent = "Error connecting to server. Please try again.";
    else alert("Error connecting to server.");
  } finally {
    setLoading(btn, false);
  }
}

// ── Verify-email screen (Firebase signups/logins) ───────────────────────────
// The server rejects every protected route until email_verified is true, so
// the app stays on this screen instead of dropping the user into a broken UI.
let _verifyEmailContext = null; // 'signup' | 'login'

function showVerifyEmailScreen(emailOrUsername, context) {
  _verifyEmailContext = context || 'signup';
  const loginEl = document.getElementById('loginContainer');
  const verifyEl = document.getElementById('verifyEmailContainer');
  const addressEl = document.getElementById('verifyEmailAddress');
  if (addressEl) addressEl.textContent = emailOrUsername || 'your email';
  if (loginEl) loginEl.style.display = 'none';
  if (verifyEl) verifyEl.style.display = '';
}

async function continueAfterVerification() {
  const btn = document.getElementById('verifiedContinueButton');
  const errorEl = document.getElementById('verifyEmailError');
  setLoading(btn, true);
  if (errorEl) errorEl.textContent = '';
  try {
    const res = await window.firebaseAuth.reloadAndGetToken();
    if (!res.verified) {
      if (errorEl) errorEl.textContent = "Not verified yet — click the link in your email first.";
      return;
    }
    const username = localStorage.getItem('username') || '';
    if (username) {
      setCurrentUser(username);
      localStorage.setItem('fitnessAppUser', username);
      _applyRememberMe(username);
    }
    const verifyEl = document.getElementById('verifyEmailContainer');
    if (verifyEl) verifyEl.style.display = 'none';
    if (_verifyEmailContext === 'signup') {
      showOnboarding();
    } else {
      // Login flow: stored token + fitnessAppUser make the normal session
      // restore path take over on reload
      window.location.reload();
    }
  } catch (err) {
    if (errorEl) errorEl.textContent = err.message || 'Could not confirm verification.';
  } finally {
    setLoading(btn, false);
  }
}

async function resendVerificationEmail() {
  const btn = document.getElementById('resendVerificationButton');
  const errorEl = document.getElementById('verifyEmailError');
  setLoading(btn, true);
  if (errorEl) errorEl.textContent = '';
  try {
    await window.firebaseAuth.resendVerification();
    if (errorEl) errorEl.textContent = 'Verification email sent again — check spam too.';
  } catch (err) {
    if (errorEl) errorEl.textContent = err.message || 'Could not resend. Wait a minute and retry.';
  } finally {
    setLoading(btn, false);
  }
}

// ── Sign in with Apple (iPhone/iPad app, src/js/apple-sign-in.js) ──
async function startAppleSignIn() {
  const btn = document.getElementById('appleSignInButton');
  const errorEl = document.getElementById('loginError');
  if (errorEl) errorEl.textContent = '';
  setLoading(btn, true);
  try {
    const res = await window.AppleSignIn.signIn();
    if (!res) return; // cancelled
    if (res.needsUsername) {
      document.getElementById('loginContainer').style.display = 'none';
      const screen = document.getElementById('appleUsernameContainer');
      screen.style.display = '';
      const input = document.getElementById('appleUsername');
      if (input && res.suggestion && !input.value) input.value = res.suggestion;
      return;
    }
    // Existing account: same as a password login, then the normal
    // session-restore path takes over on reload.
    persistLoginIdentity(res.username, res.token);
    setCurrentUser(res.username);
    localStorage.setItem('fitnessAppUser', res.username);
    _applyRememberMe(res.username);
    window.location.reload();
  } catch (err) {
    console.warn('[AppleSignIn] failed', err);
    const msg = window.AppleSignIn.friendlyError(err);
    if (errorEl && msg) errorEl.textContent = msg;
  } finally {
    setLoading(btn, false);
  }
}

async function finishAppleSignup() {
  const btn = document.getElementById('appleUsernameButton');
  const errorEl = document.getElementById('appleUsernameError');
  if (errorEl) errorEl.textContent = '';
  const username = (document.getElementById('appleUsername')?.value || '').trim();
  const consents = {
    ageConfirmed: !!document.getElementById('appleAgeConfirm')?.checked,
    healthData: !!document.getElementById('appleHealthConsent')?.checked,
    marketingEmails: !!document.getElementById('appleMarketingConsent')?.checked
  };
  if (username.length < 2 || username.length > 64) {
    if (errorEl) errorEl.textContent = 'Username must be between 2 and 64 characters.';
    return;
  }
  if (!consents.ageConfirmed) {
    if (errorEl) errorEl.textContent = 'You must be 16 or older to use Pocket Coach.';
    return;
  }
  if (!consents.healthData) {
    if (errorEl) errorEl.textContent = "Please agree to the storage of your health and fitness data — the app can't work without it.";
    return;
  }
  setLoading(btn, true);
  try {
    const referredBy = window.AppLinks?.pendingReferral() || undefined;
    const res = await window.AppleSignIn.completeSignup({ username, referredBy, consents });
    window.AppLinks?.clearReferral();
    persistLoginIdentity(res.username, res.token);
    setCurrentUser(res.username);
    localStorage.setItem('fitnessAppUser', res.username);
    _applyRememberMe(res.username);
    document.getElementById('appleUsernameContainer').style.display = 'none';
    if (typeof loadUserPlan === 'function') loadUserPlan();
    showOnboarding();
  } catch (err) {
    if (errorEl) errorEl.textContent = err.message || 'Could not create your account. Please try again.';
  } finally {
    setLoading(btn, false);
  }
}

// Backs out of a half-finished Apple signup (no username yet).
function cancelAppleSignup() {
  document.getElementById('appleUsernameContainer').style.display = 'none';
  document.getElementById('loginContainer').style.display = '';
  window.firebaseAuth?.logout?.();
  localStorage.removeItem('token');
  localStorage.removeItem('authToken');
}

window.startAppleSignIn = startAppleSignIn;
window.finishAppleSignup = finishAppleSignup;
window.cancelAppleSignup = cancelAppleSignup;
document.addEventListener('DOMContentLoaded', () => {
  const wrap = document.getElementById('appleSignInWrap');
  if (wrap && window.AppleSignIn?.isAvailable()) wrap.hidden = false;
});

window.showVerifyEmailScreen = showVerifyEmailScreen;
window.continueAfterVerification = continueAfterVerification;
window.resendVerificationEmail = resendVerificationEmail;

function toggleWorkoutDetails(index) {
  const el = document.getElementById(`workoutDetails${index}`);
  el.style.display = el.style.display === 'none' ? 'block' : 'none';
}
window.toggleWorkoutDetails = toggleWorkoutDetails;  
  
// Expose showTab globally for sidebar navigation
window.showTab = showTab;
window.isCoachModeEnabled = isCoachModeEnabled;
window.setCoachModeEnabled = setCoachModeEnabled;
window.getCurrentAppMode = getCurrentAppMode;
window.addEventListener('traininglog:settings-ready', () => {
  const activeProfileTab = document.querySelector('#profileTab.tab-content.active');
  if (!activeProfileTab || typeof window.renderProfileTab !== 'function') return;
  window.renderProfileTab();
});


  
function editSetValue(workoutIndex, entryIndex, type, value, setIndex) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex].log[entryIndex];

  if (type === 'rep') {
    entry.repsArray[setIndex] = +value;
    if (Array.isArray(entry.sideRepsArray)) entry.sideRepsArray[setIndex] = null;
  } else if (type === 'weight') {
    entry.weightsArray[setIndex] = parseFloat(String(value).replace(',', '.')) || 0;
  } else if (type === 'dropset') {
    if (!Array.isArray(entry.dropsetArray)) entry.dropsetArray = [];
    entry.dropsetArray[setIndex] = !!value;
  } else if (type === 'restPause') {
    if (!Array.isArray(entry.restPauseArray)) entry.restPauseArray = [];
    entry.restPauseArray[setIndex] = !!value;
  }
  // The set's numbers changed: so did its "vs last time" chip.
  if ((type === 'rep' || type === 'weight') && typeof SetCompareCore !== 'undefined') {
    SetCompareCore.stampExercise(workouts, workoutIndex, entry.exercise);
  }

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}



function editGoalValue(workoutIndex, entryIndex, type, value) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex].log[entryIndex];

  const parsed = value === '' ? null : parseFloat(String(value).replace(',', '.'));

  if (type === 'goal') {
    entry.goal = parsed;
  } else if (type === 'repGoal') {
    entry.repGoal = parsed;
  }

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}



  
let currentSetCount = 0;

function generateSetInputs(setCount) {
  currentSetCount = Number(setCount) || 0;
  const container = document.getElementById("setInputsContainer");
  container.innerHTML = '';
  for (let i = 0; i < currentSetCount; i++) {
    container.innerHTML += getSetInputHTML(i);
  }

  applySuggestedSetValuesForExercise();
  updateAddButtonState();
  if (typeof refreshLogButtonLabel === 'function') refreshLogButtonLabel();
}

function addNewSet() {
  const container = document.getElementById("setInputsContainer");
  // insertAdjacentHTML (not `innerHTML +=`) so existing rows — including
  // row 0, whose reps_0/weight_0/dropset_0/etc. are live-written by the
  // Quick Log steppers/pills above, not present in their serialized HTML —
  // keep their current values instead of being torn down and reparsed blank.
  container.insertAdjacentHTML('beforeend', getSetInputHTML(currentSetCount));
  currentSetCount++;
  document.getElementById("sets").value = currentSetCount;
  updateAddButtonState();
  if (typeof refreshLogButtonLabel === 'function') refreshLogButtonLabel();
}

function getSetInputHTML(i) {
  const unitSel = document.getElementById('weightUnit');
  const unit = (unitSel && unitSel.value) || 'kg';
  // Same one-line look as a loaded program's set rows (createSetRow):
  // number · weight unit × reps · ⋮. Tap a number to type it. The set's
  // flags, plate calculator and remove sit in a tray behind ⋮; the row's
  // border and the little tags show which flags are on (log.css :has()).
  return `
    <div class="set-input-row">
      <div class="set-input-main">
        <span class="set-input-label" aria-label="Set ${i + 1}">${i + 1}</span>
        <label class="set-input-field">
          <input type="text" inputmode="decimal" autocomplete="off" id="weight_${i}" placeholder="—" class="set-input-weight" aria-label="Set ${i + 1} weight" onfocus="this.select()" oninput="updateAddButtonState()" />
          <span class="set-input-unit set-input-wunit">${unit}</span>
        </label>
        <span class="set-input-x" aria-hidden="true">×</span>
        <label class="set-input-field set-input-reps-wrap">
          <input type="number" inputmode="numeric" id="reps_${i}" placeholder="—" class="set-input-reps" aria-label="Set ${i + 1} reps" onfocus="this.select()" oninput="updateAddButtonState(); updateRepsLabel(${i})" />
          <span class="set-input-unit">reps</span>
        </label>
        <span id="repsLabel_${i}" class="set-input-reps-note"></span>
        <span class="set-input-tags" aria-hidden="true"><i data-f="top">Top</i><i data-f="bo">BO</i><i data-f="drop">Drop</i><i data-f="rp">RP</i><i data-f="lr">L/R</i></span>
        <button type="button" class="set-input-more" onclick="toggleSetOptions(this)" aria-expanded="false" aria-label="Set ${i + 1} options">&#8942;</button>
      </div>
      <div class="set-input-tray" hidden>
        <div class="role-segment" role="group" aria-label="Set role">
          <label class="role-segment-opt" title="Top Set — your main set for this exercise, used for PR/progress tracking"><input type="checkbox" id="topSet_${i}" onchange="toggleSetRole(${i}, 'top')" /><span>Top</span></label>
          <label class="role-segment-opt" title="Back-off Set — reduced-load set after the top set, excluded from PRs"><input type="checkbox" id="backoff_${i}" onchange="toggleSetRole(${i}, 'backoff')" /><span>BO</span></label>
        </div>
        <label class="set-opt-pill" title="Dropset"><input type="checkbox" id="dropset_${i}" /><span>Drop</span></label>
        <label class="set-opt-pill" title="Rest-pause"><input type="checkbox" id="restPause_${i}" /><span>RP</span></label>
        <label class="set-opt-pill" title="Unilateral — each side done separately"><input type="checkbox" id="unilateral_${i}" onchange="updateRepsLabel(${i})" /><span>L/R</span></label>
        <button type="button" onclick="openPlateCalculator(${i})" class="set-plate-btn" title="Plate calculator" aria-label="Plate calculator"><span class="ui-icon">${ICONS.dumbbell}</span></button>
        <button type="button" class="set-remove-btn" onclick="removeSet(${i})" title="Remove set" aria-label="Remove set ${i + 1}"><span class="ui-icon">${ICONS.x}</span></button>
      </div>
      <div class="set-sides-panel" id="sidesPanel_${i}" hidden>
        <label class="same-sides-toggle">
          <input type="checkbox" id="sameSides_${i}" checked onchange="updateRepsLabel(${i})" />
          <span class="same-sides-switch" aria-hidden="true"></span>
          <span>Same reps both sides</span>
        </label>
        <div class="set-sides-inputs" id="sidesInputs_${i}" hidden>
          <label class="set-side-field">Left <input type="number" inputmode="numeric" id="repsLeft_${i}" placeholder="Reps" oninput="syncSideReps(${i})" /></label>
          <label class="set-side-field">Right <input type="number" inputmode="numeric" id="repsRight_${i}" placeholder="Reps" oninput="syncSideReps(${i})" /></label>
        </div>
      </div>
    </div>
  `;
}

// ⋮ on a set row: show/hide that set's Top/BO/Drop/RP/L-R, plates, remove.
function toggleSetOptions(btn) {
  const tray = btn.closest('.set-input-row')?.querySelector('.set-input-tray');
  if (!tray) return;
  tray.hidden = !tray.hidden;
  btn.setAttribute('aria-expanded', String(!tray.hidden));
}

// L/R sets: "Same reps both sides" (default) uses the row's one reps
// field per side. Switched off, separate Left/Right fields appear and the
// row's reps field is driven from them (lower side — see getSideReps).
function isUnevenSides(i) {
  const uniEl = document.getElementById(`unilateral_${i}`);
  const sameEl = document.getElementById(`sameSides_${i}`);
  return !!(uniEl && uniEl.checked && sameEl && !sameEl.checked);
}

// Reps a set counts as when the sides differ: the weaker side, so PRs and
// progression only credit reps done on both sides.
function getSideReps(left, right) {
  return Math.min(left, right);
}

function syncSideReps(i) {
  const repsEl = document.getElementById(`reps_${i}`);
  const leftEl = document.getElementById(`repsLeft_${i}`);
  const rightEl = document.getElementById(`repsRight_${i}`);
  if (!repsEl || !leftEl || !rightEl || !isUnevenSides(i)) return;
  const l = parseInt(leftEl.value, 10);
  const r = parseInt(rightEl.value, 10);
  repsEl.value = Number.isFinite(l) && Number.isFinite(r) ? getSideReps(l, r) : '';
  updateRepsLabel(i);
  updateAddButtonState();
}

function updateRepsLabel(i) {
  const repsEl = document.getElementById(`reps_${i}`);
  const uniEl = document.getElementById(`unilateral_${i}`);
  const labelEl = document.getElementById(`repsLabel_${i}`);
  if (!repsEl || !uniEl || !labelEl) return;

  const panel = document.getElementById(`sidesPanel_${i}`);
  const inputs = document.getElementById(`sidesInputs_${i}`);
  const leftEl = document.getElementById(`repsLeft_${i}`);
  const rightEl = document.getElementById(`repsRight_${i}`);
  const uneven = isUnevenSides(i);
  if (panel) panel.hidden = !uniEl.checked;
  if (inputs) inputs.hidden = !uneven;
  repsEl.closest('.set-input-row')?.classList.toggle('sides-uneven', uneven);
  // Opening the Left/Right fields: start both from the current reps.
  if (uneven && leftEl && rightEl && leftEl.value === '' && rightEl.value === '' && repsEl.value !== '') {
    leftEl.value = repsEl.value;
    rightEl.value = repsEl.value;
  }

  const reps = parseInt(repsEl.value, 10);
  if (uneven) {
    const l = parseInt(leftEl?.value, 10);
    const r = parseInt(rightEl?.value, 10);
    labelEl.textContent = Number.isFinite(l) && Number.isFinite(r) ? `L ${l} / R ${r}` : '';
  } else if (uniEl.checked && reps > 0) {
    labelEl.textContent = `× 2 = ${reps * 2} total`;
  } else {
    labelEl.textContent = '';
  }
}

// A set can be the Top Set OR a Back-off Set, never both — checking one
// clears the other on that same row.
function toggleSetRole(i, role) {
  const topEl = document.getElementById(`topSet_${i}`);
  const boEl = document.getElementById(`backoff_${i}`);
  if (!topEl || !boEl) return;
  if (role === 'top' && topEl.checked) {
    boEl.checked = false;
  } else if (role === 'backoff' && boEl.checked) {
    topEl.checked = false;
  }
}

function removeSet(indexToRemove) {
  currentSetCount--;
  const reps = [];
  const weights = [];
  const drops = [];
  const rests = [];
  const unis = [];
  const tops = [];
  const backoffs = [];
  const sames = [];
  const lefts = [];
  const rights = [];

  for (let i = 0; i < currentSetCount + 1; i++) {
    if (i !== indexToRemove) {
      reps.push(document.getElementById(`reps_${i}`).value);
      weights.push(document.getElementById(`weight_${i}`).value);
      drops.push(document.getElementById(`dropset_${i}`).checked);
      rests.push(document.getElementById(`restPause_${i}`).checked);
      unis.push(document.getElementById(`unilateral_${i}`)?.checked || false);
      tops.push(document.getElementById(`topSet_${i}`)?.checked || false);
      backoffs.push(document.getElementById(`backoff_${i}`)?.checked || false);
      sames.push(document.getElementById(`sameSides_${i}`)?.checked ?? true);
      lefts.push(document.getElementById(`repsLeft_${i}`)?.value ?? '');
      rights.push(document.getElementById(`repsRight_${i}`)?.value ?? '');
    }
  }

  generateSetInputs(currentSetCount);
  for (let i = 0; i < currentSetCount; i++) {
    document.getElementById(`reps_${i}`).value = reps[i];
    document.getElementById(`weight_${i}`).value = weights[i];
    document.getElementById(`dropset_${i}`).checked = drops[i];
    document.getElementById(`restPause_${i}`).checked = rests[i];
    const uniEl = document.getElementById(`unilateral_${i}`);
    if (uniEl) uniEl.checked = unis[i];
    const topEl = document.getElementById(`topSet_${i}`);
    if (topEl) topEl.checked = tops[i];
    const boEl = document.getElementById(`backoff_${i}`);
    if (boEl) boEl.checked = backoffs[i];
    const sameEl = document.getElementById(`sameSides_${i}`);
    if (sameEl) sameEl.checked = sames[i];
    const leftEl = document.getElementById(`repsLeft_${i}`);
    if (leftEl) leftEl.value = lefts[i];
    const rightEl = document.getElementById(`repsRight_${i}`);
    if (rightEl) rightEl.value = rights[i];
    updateRepsLabel(i);
  }
  document.getElementById("sets").value = currentSetCount;
  // Back to one row: the steppers take over row 0 again, so they pick up
  // what was typed there instead of overwriting it on the next Log tap.
  if (currentSetCount === 1 && typeof syncQuickLogFromRow0 === 'function') syncQuickLogFromRow0();
  updateAddButtonState();
  if (typeof refreshLogButtonLabel === 'function') refreshLogButtonLabel();
}

// Shortcut from the Log tab straight to Settings → Training → Custom
// exercises, with whatever was typed in the exercise field prefilled.
function openCustomExerciseCreator(prefillName) {
  const name = String(prefillName || '').trim();
  showTab('settingsTab');
  let tries = 0;
  (function openExercises() {
    // settings.html is fetched async on first open — wait for it.
    const nameInput = document.getElementById('customExerciseName');
    if (!nameInput || typeof window.openSettingsPage !== 'function') {
      if (++tries < 40) setTimeout(openExercises, 100);
      return;
    }
    window.openSettingsPage('exercises');
    if (name) nameInput.value = name;
    // Name typed already → jump to the muscle group; otherwise to the name.
    const groupSelect = document.getElementById('customExerciseMuscleGroup');
    (name && groupSelect ? groupSelect : nameInput).focus({ preventScroll: true });
  })();
}
window.openCustomExerciseCreator = openCustomExerciseCreator;

function updateAddButtonState() {
  const exercise = document.getElementById('exercise').value.trim();
  const sets = parseInt(document.getElementById('sets').value, 10);
  const addBtn = document.getElementById('addLogBtn');
  const hint = document.getElementById('exerciseNameHint');
  if (!addBtn) return;

  const knownExercise = typeof isKnownExerciseName === 'function' ? isKnownExerciseName(exercise) : true;
  if (hint) {
    if (exercise && !knownExercise) {
      hint.textContent = 'Pick an exercise from the suggestions, or create it as a custom exercise below.';
      hint.style.display = 'block';
    } else {
      hint.style.display = 'none';
    }
  }

  if (!exercise || !knownExercise || !sets || isNaN(sets) || sets < 1) {
    addBtn.disabled = true;
    return;
  }
  for (let i = 0; i < sets; i++) {
    const reps = document.getElementById(`reps_${i}`);
    const weight = document.getElementById(`weight_${i}`);
    if (!reps || !weight || reps.value === '' || weight.value === '') {
      addBtn.disabled = true;
      updateProgressBar();
      return;
    }
  }
  addBtn.disabled = false;
  updateProgressBar();
}

function toggleLogAdvanced() {
  const btn  = document.getElementById('logAdvToggle');
  const body = document.getElementById('logAdvBody');
  if (!btn || !body) return;
  const open = btn.getAttribute('aria-expanded') === 'true';
  btn.setAttribute('aria-expanded', String(!open));
  open ? body.setAttribute('hidden', '') : body.removeAttribute('hidden');
}

function _updateLogAdvDot() {
  const dot = document.getElementById('logAdvDot');
  if (!dot) return;
  const hasValue = ['goal','repGoal','targetRPE','targetRIR','entryDate'].some(id => {
    const el = document.getElementById(id);
    return el && el.value !== '' && el.value !== null;
  });
  dot.style.display = hasValue ? 'inline-block' : 'none';
}

/** Single entry point for the merged Log button. The common case — just
 * the first row filled in — behaves like the original one-tap Quick Log:
 * logs immediately via quickLogSet() and stays armed for the next set of
 * the same exercise. Once "+ Add another set" has been used, it behaves
 * like the old manual "+ Add to Log" button instead: submits every row as
 * one addLogEntry() call, then resets to a single fresh row. */
function submitLogEntry() {
  // First exercise of a workout: ask which gym first, then log.
  if (typeof window.shouldAskGym === 'function' && window.shouldAskGym()) {
    window.askGymThen(() => submitLogEntry());
    return;
  }
  const container = document.getElementById("setInputsContainer");
  const rowCount = container ? container.querySelectorAll('.set-input-row').length : 1;
  if (rowCount > 1) {
    if (typeof addLogEntry !== 'function') return;
    addLogEntry();
    // addLogEntry() clears #exercise on success and leaves it untouched on
    // a validation failure — reuse that as the success signal, same as
    // quickLogSet() does, rather than duplicating its validation logic.
    const exerciseEl = document.getElementById('exercise');
    if (exerciseEl && exerciseEl.value === '' && typeof initQuickLog === 'function') {
      initQuickLog(''); // hide the panel now that the exercise field is empty
    }
    if (typeof renderWarmupHint === 'function') renderWarmupHint();
  } else if (typeof quickLogSet === 'function') {
    quickLogSet();
  }
}

// Adds newEntry's sets onto the latest stored entry of the same exercise in
// this session (matched by exerciseId, else name) and returns that entry, or
// returns null when a new entry is needed: no earlier sets, a different unit
// or machine/gym tag (those change how PRs compare), or a planned
// program/template row whose sets are ticked off rather than logged.
function appendToSessionEntry(log, newEntry) {
  const grouping = window.sessionGrouping;
  if (!grouping || !Array.isArray(log) || !log.length) return null;
  const block = grouping.findBlockFor(log, newEntry.exercise, newEntry.exerciseId);
  if (!block) return null;
  const target = log[block.entryIndexes[block.entryIndexes.length - 1]];
  if (!target || target.templateExerciseId) return null;
  if ((target.unit || 'kg') !== (newEntry.unit || 'kg')) return null;
  const ctxKey = ctx => JSON.stringify({
    m: !!ctx?.altMachine, id: ctx?.machineId || '', g: !!ctx?.altGym, n: String(ctx?.gymName || '').trim().toLowerCase()
  });
  if (ctxKey(target.sessionCtx) !== ctxKey(newEntry.sessionCtx)) return null;

  normalizeEntry(target);
  const length = target.repsArray.length;
  grouping.PER_SET_ARRAYS.forEach(key => {
    const incoming = Array.isArray(newEntry[key]) ? newEntry[key] : [];
    if (!Array.isArray(target[key])) target[key] = [];
    // Older entries may predate an array (rirArray, sideRepsArray, ...):
    // pad to the set count so every array stays index-aligned.
    while (target[key].length < length) {
      target[key].push(key === 'advancedArray' ? createDefaultAdvancedSet() : grouping.PER_SET_DEFAULTS[key]);
    }
    target[key].length = length;
    for (let i = 0; i < newEntry.repsArray.length; i++) {
      const v = incoming[i];
      target[key].push(v !== undefined ? v : (key === 'advancedArray' ? createDefaultAdvancedSet() : grouping.PER_SET_DEFAULTS[key]));
    }
  });
  target.sets = target.repsArray.length;
  if (!target.exerciseId && newEntry.exerciseId) target.exerciseId = newEntry.exerciseId;
  if (!Number(target.goal) && Number(newEntry.goal)) target.goal = newEntry.goal;
  if (!Number(target.repGoal) && Number(newEntry.repGoal)) target.repGoal = newEntry.repGoal;
  if (newEntry.targetRPE != null) target.targetRPE = newEntry.targetRPE;
  if (newEntry.targetRIR != null) target.targetRIR = newEntry.targetRIR;
  if (newEntry.maxedOut) target.maxedOut = true;
  return target;
}

function addLogEntry() {
  const exercise = document.getElementById("exercise").value.trim();
  const sets = +document.getElementById("sets").value;
  const goal = +document.getElementById("goal").value;
  const repGoal = +document.getElementById("repGoal").value;
  const targetRPE = parseFloat(document.getElementById("targetRPE")?.value) || null;
  const targetRIR = document.getElementById("targetRIR")?.value !== '' ? parseInt(document.getElementById("targetRIR")?.value, 10) : null;
  const maxedOut = document.getElementById("maxedOutToggle")?.checked || false;
  const unit = document.getElementById("weightUnit").value || 'kg';
  const dateInput = document.getElementById("entryDate");
  const date = resolveEntryDate(dateInput);


  if (!exercise || !sets || isNaN(sets) || sets < 1) {
    alert("Please enter a valid exercise and number of sets.");
    return;
  }

  const repsArray = [];
  const weightsArray = [];
  const dropsetArray = [];
  const restPauseArray = [];
  const rpeArray = [];
  const skippedArray = [];
  const completedArray = [];
  const setTypeArray = [];
  const advancedArray = [];
  const unilateralArray = [];
  // Per set: { left, right } when an L/R set had different reps per side,
  // else null (same both sides, or not unilateral).
  const sideRepsArray = [];
  // Reps-left chip: the set being logged (the last row when several).
  const rirChip = document.querySelector('input[name="qlRir"]:checked');
  const chipRir = rirChip ? parseInt(rirChip.value, 10) : null;
  const rirArray = [];

  for (let i = 0; i < sets; i++) {
    const reps = +document.getElementById(`reps_${i}`).value;
    const weight = +document.getElementById(`weight_${i}`).value;
    const rpeInput = document.getElementById(`rpe_${i}`);
    const rpe = rpeInput ? +rpeInput.value : null;
    const ds = document.getElementById(`dropset_${i}`).checked;
    const rp = document.getElementById(`restPause_${i}`).checked;
    const uni = document.getElementById(`unilateral_${i}`)?.checked || false;
    let sideReps = null;
    if (uni && isUnevenSides(i)) {
      const left = parseInt(document.getElementById(`repsLeft_${i}`)?.value, 10);
      const right = parseInt(document.getElementById(`repsRight_${i}`)?.value, 10);
      if (!Number.isFinite(left) || !Number.isFinite(right) || left < 0 || right < 0) {
        alert("Please enter reps for both the left and right side.");
        return;
      }
      sideReps = { left, right };
    }
    const isTopSet = document.getElementById(`topSet_${i}`)?.checked || false;
    const isBackoffSet = document.getElementById(`backoff_${i}`)?.checked || false;
    if (isNaN(reps) || isNaN(weight)) {
      alert("Please enter valid reps and weight for all sets.");
      return;
    }
    repsArray.push(reps);
    weightsArray.push(weight);
    rpeArray.push(Number.isFinite(rpe) ? rpe : null);
    rirArray.push(i === sets - 1 && Number.isFinite(chipRir) ? chipRir : null);
    dropsetArray.push(ds);
    restPauseArray.push(rp);
    unilateralArray.push(uni);
    sideRepsArray.push(sideReps);
    skippedArray.push(false);
    completedArray.push(false);
    // Top Set / Back-off are how the lifter tags which set is their main
    // effort for progress tracking vs. a deliberately lighter follow-up —
    // they take priority over the drop/rest-pause technique tags.
    if (isTopSet) {
      setTypeArray.push('top-set');
    } else if (isBackoffSet) {
      setTypeArray.push('backoff');
    } else if (ds) {
      setTypeArray.push('dropset');
    } else if (rp) {
      setTypeArray.push('rest-pause');
    } else {
      setTypeArray.push('standard');
    }
    advancedArray.push(createDefaultAdvancedSet());
  }

  const _activeUser = window.coachLoggingClient || getActiveUsername() || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_activeUser}`)) || [];
  if (typeof startWorkoutTimer === 'function') {
    try {
      startWorkoutTimer();
      if (typeof enterWorkoutFocusMode === 'function') enterWorkoutFocusMode();
    } catch (err) {
      console.warn('Unable to start workout timer', err);
    }
  }
  // Search the full array for today's session instead of only checking the last element.
  // This prevents duplicate sessions after an API sync that returns workouts in a different order.
  const todayIndex = workouts.findIndex(w => w.date === date);
  if (todayIndex === -1) {
    workouts.push({ id: newWorkoutId(), title: `Workout on ${date}`, date, log: [], restBreaks: [] });
  }

  const newEntry = {
    exercise,
    sets,
    repsArray,
    weightsArray,
    rpeArray,
    rirArray,
    dropsetArray,
    restPauseArray,
    unilateralArray,
    sideRepsArray,
    skippedArray,
    completedArray,
    setTypeArray,
    advancedArray,
    unit,
    date,
    goal,
    repGoal,
    targetRPE: Number.isFinite(targetRPE) ? targetRPE : null,
    targetRIR: Number.isFinite(targetRIR) ? targetRIR : null,
    maxedOut,
  };
  // Tag with Alt Machine / Alt Gym first — the suggestion below and the PR
  // check after save both depend on it.
  if (typeof window.applySessionContext === 'function') {
    // The machine picked for this exercise (machines.js); null = usual one.
    const _mTag = window.Machines ? window.Machines.currentTag(exercise) : null;
    window.applySessionContext(newEntry, _mTag || { altMachine: !!document.getElementById('altMachineToggle')?.checked });
  }

  // Today's program / template session when one is loaded (it may sit after
  // a freeform workout of the same day), so quick log and the plan are one log.
  const _sc = window.SetComplete;
  const _plannedToday = _sc ? workouts.findIndex(w => w.date === date && _sc.isPlannedWorkout(w)) : -1;
  const activeWorkoutIndex = _plannedToday !== -1 ? _plannedToday : workouts.findIndex(w => w.date === date);
  const _grouping = window.sessionGrouping;
  if (_grouping) newEntry.exerciseId = _grouping.exerciseIdFor(exercise);
  const _isPlanned = _plannedToday !== -1;
  let savedEntry = null;
  if (_isPlanned) {
    // Sets logged by hand were lifted: they count as done in the plan, and
    // fill that exercise's planned sets still to do before adding new ones.
    newEntry.completedArray = newEntry.repsArray.map(() => true);
    const filled = typeof _sc.fillPlannedSets === 'function' ? _sc.fillPlannedSets(workouts[activeWorkoutIndex].log, newEntry) : null;
    if (filled && filled.leftover) {
      workouts[activeWorkoutIndex].log.push(filled.leftover);
      savedEntry = filled.leftover;
    } else if (filled) {
      savedEntry = filled.entry;
    }
  }
  // Same exercise already in this session: add the set(s) to its block
  // instead of a new log entry, so it shows as one exercise with numbered
  // sets. Volume/PR/set counts read the per-set arrays, so they don't change.
  if (!savedEntry) {
    savedEntry = (typeof appendToSessionEntry === 'function'
      && appendToSessionEntry(workouts[activeWorkoutIndex].log, newEntry)) || newEntry;
    if (savedEntry === newEntry) workouts[activeWorkoutIndex].log.push(newEntry);
  }

  let _deloadFor = null;
  if (typeof suggestNextSession === 'function') {
    // A planned session's unticked sets are still to do: judge the ticked ones.
    const _recEntry = _isPlanned ? (_sc.completedEntry(savedEntry) || savedEntry) : savedEntry;
    const _recHistory = _isPlanned ? _sc.completedWorkouts(getOverloadWorkouts(_activeUser, workouts)) : getOverloadWorkouts(_activeUser, workouts);
    const recommendation = suggestNextSession(_recEntry, _recHistory);
    if (recommendation) {
      savedEntry.nextSessionRecommendation = recommendation;
      if (recommendation.strategy === 'deload') _deloadFor = exercise;
    }
  }
  // In-session advice for the next set (Butters University autoregulation).
  if (typeof suggestNextSet === 'function') {
    const nextSet = suggestNextSet(exercise, workouts, { date, gymKey: typeof entryGymKey === 'function' ? entryGymKey(newEntry) : '' });
    // A Top Set logged into a loaded plan: write the advised back-off weight
    // onto that exercise's back-off sets still to do, as ticking one does.
    let _boFilled = 0;
    if (_isPlanned && nextSet && nextSet.kind === 'backoff' && newEntry.setTypeArray[newEntry.setTypeArray.length - 1] === 'top-set'
      && typeof _sc.applyBackoffWeight === 'function') {
      _boFilled = _sc.applyBackoffWeight(workouts[activeWorkoutIndex], exercise, nextSet.weight);
    }
    // Shown inside the exercise's card (renderSetAdvice), not as a toast.
    if (window.SetComplete?.stampSetAdvice) window.SetComplete.stampSetAdvice(savedEntry, nextSet, _boFilled);
    else if (nextSet) window.showToast(`${exercise}: ${nextSet.message} Rest ${nextSet.restLabel}.`);
  }

  const activeWorkout = workouts[activeWorkoutIndex];
  const computedMetrics = typeof calculateWorkoutMetrics === 'function'
    ? calculateWorkoutMetrics(activeWorkout)
    : {
        sessionVolume: calculateWorkoutVolume(activeWorkout),
        averageIntensity: 0,
        estimated1RM: Math.max(...weightsArray.map((w, i) => (w || 0) * (1 + ((repsArray[i] || 0) / 30))), 0)
      };
  activeWorkout.sessionVolume = computedMetrics.sessionVolume;
  activeWorkout.averageIntensity = computedMetrics.averageIntensity;
  activeWorkout.estimated1RM = computedMetrics.estimated1RM;
  activeWorkout.metrics = {
    volume: computedMetrics.sessionVolume,
    intensity: computedMetrics.averageIntensity,
    oneRM: computedMetrics.estimated1RM
  };
  // "vs last time" chip under each set of this lift (set-compare-core.js),
  // from the workouts already in memory. Fail-silent inside.
  if (typeof SetCompareCore !== 'undefined') {
    SetCompareCore.stampExercise(workouts, activeWorkoutIndex, exercise);
  }

  localStorage.setItem(`workouts_${_activeUser}`, JSON.stringify(workouts));
  // A name nothing local could place on a muscle group goes to the AI
  // fallback in the background (own log only — guesses are per user).
  if (!window.coachLoggingClient && typeof window.scheduleExerciseAutoClassify === 'function') {
    window.scheduleExerciseAutoClassify(_activeUser);
  }
  // Your own sessions reach the backend through the workout archiver
  // (POST /workouts). The per-exercise POST /saveWorkout that used to run
  // here stored nothing — that route is retired on the backend.
  if (window.coachLoggingClient) {
    saveClientWorkoutToBackend(activeWorkout, window.coachLoggingClient);
  }
  // A loaded plan's unticked sets haven't been lifted: they can't be PRs.
  updatePRs(_activeUser, _isPlanned ? _sc.completedView(activeWorkout) : activeWorkout, calculateWorkoutVolume);
  updateGoalProgress(_activeUser, 'volume', calculateWorkoutVolume({ log: [{ weightsArray, repsArray }] }));
  renderPRs();
  // Deload only when the lift has stalled for 2+ sessions with high effort.
  if (_deloadFor) {
    window.showToast(`Deload recommended for ${_deloadFor}: 2 sessions without progress and effort is high.`);
  }
  renderGoalBar();
  if (typeof renderGoalProgressList === 'function') {
    renderGoalProgressList();
  }
  showCoachInsights();
  saveUserExercise(exercise);
  trackWorkoutDate(date);
  if (typeof updateStreakCounter === 'function') updateStreakCounter();
  if (typeof syncLocalHistoryFromWorkouts === 'function') {
    syncLocalHistoryFromWorkouts();
  }
  renderWorkouts();
  if (typeof window.renderSessionSoFar === 'function') window.renderSessionSoFar();
  updateTrainingCalendar();
  // Lets performance mode auto-start the rest timer (src/js/performance-mode.js)
  document.dispatchEvent(new CustomEvent('tl:set-logged', { detail: { exercise, sets, date } }));

  if (typeof window.triggerFlowCapture === 'function') {
    window.triggerFlowCapture({ exercise, sets, date });
  }

  // ✅ Clear form inputs
  document.getElementById("exercise").value = '';
  document.getElementById("sets").value = '';
  document.getElementById("goal").value = '';
  document.getElementById("repGoal").value = '';
  // Effort is per set: don't carry it onto the next one.
  ['targetRPE', 'targetRIR'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  document.querySelectorAll('input[name="qlRir"]').forEach(el => { el.checked = false; });
  document.getElementById("setInputsContainer").innerHTML = '';
  const maxedOutToggleEl = document.getElementById("maxedOutToggle");
  if (maxedOutToggleEl) maxedOutToggleEl.checked = false;
  const altMachineToggleEl = document.getElementById("altMachineToggle");
  if (altMachineToggleEl) altMachineToggleEl.checked = false;
  resetEntryDateToToday(dateInput);

  // ✅ Reset set counter
  currentSetCount = 0;
  lastAutoFilledExercise = '';
  updateAddButtonState();



}

// ── Flow Capture: post-log micro check-in (RPE + soreness) ─────────────

// Exercises already asked about, per day. Quick log calls addLogEntry() once
// per set, so asking after every set re-opened the check-in on top of the
// Log button and the lifter's next tap closed it instead of logging the set.
const _flowCapturePrompted = new Set();

function triggerFlowCapture(entry) {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId || !entry?.exercise) return;
  try {
    window.dailyMissionEngine?.syncMissionFromWorkoutCompletion?.({ date: entry.date }, userId);
  } catch (_error) { /* mission engine unavailable */ }
  const promptKey = `${entry.date}|${String(entry.exercise).trim().toLowerCase()}`;
  if (_flowCapturePrompted.has(promptKey)) return;
  _flowCapturePrompted.add(promptKey);
  // The first set of a lift is usually the one that beats last time: let
  // the PR / overload-win card (shown ~60 ms after the set is saved) play
  // out first instead of opening the check-in on top of it.
  const busy = () => document.getElementById('_prModal') || document.getElementById('_overloadWin')
    || document.querySelector('.milestone-celebrate');
  let waited = 0;
  function showWhenClear() {
    if (busy() && waited < 15000) { waited += 400; setTimeout(showWhenClear, 400); return; }
    showFlowCaptureModal(entry.exercise, entry.sets);
  }
  setTimeout(showWhenClear, 200);
}
window.triggerFlowCapture = triggerFlowCapture;

const FLOW_CAPTURE_RPE_OPTIONS = [
  { key: 'easy', label: 'Easy' },
  { key: 'moderate', label: 'Moderate' },
  { key: 'hard', label: 'Hard' },
  { key: 'max', label: 'Maxed out' },
];
const FLOW_CAPTURE_SORE_OPTIONS = [
  { key: 'none', label: 'Nothing' },
  { key: 'shoulder', label: 'Shoulder' },
  { key: 'back', label: 'Low back' },
  { key: 'knee', label: 'Knee' },
];

let _flowCaptureState = { rpe: null, sore: null, exercise: '', sets: 0 };

function getFlowCaptureOverlay() {
  let el = document.getElementById('flowCaptureOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flowCaptureOverlay';
    el.className = 'nm-overlay';
    document.body.appendChild(el);
    el.addEventListener('click', (e) => { if (e.target === el) closeFlowCaptureModal(); });
  }
  return el;
}

// While the Log tab is open the check-in renders inline under the Log button,
// so it never covers the button; elsewhere it falls back to the overlay.
let _flowCaptureHost = null;

function getFlowCaptureHost() {
  const inline = document.getElementById('flowCaptureInline');
  if (inline && inline.parentElement && inline.parentElement.offsetParent !== null) return inline;
  return getFlowCaptureOverlay();
}

function showFlowCaptureModal(exercise, sets) {
  closeFlowCaptureModal();
  _flowCaptureState = { rpe: null, sore: null, exercise: exercise || '', sets: sets || 0 };
  _flowCaptureHost = getFlowCaptureHost();
  renderFlowCaptureModal();
  _flowCaptureHost.style.display = _flowCaptureHost.id === 'flowCaptureInline' ? 'block' : 'flex';
}

function _fcEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderFlowCaptureModal() {
  const overlay = _flowCaptureHost || getFlowCaptureOverlay();
  const { rpe, sore, exercise, sets } = _flowCaptureState;
  const renderChips = (options, selected, groupKey) => options.map((item) => `
    <div role="button" tabindex="0" class="mx-preset ${selected === item.key ? 'active' : ''}" onclick="setFlowCaptureAnswer('${groupKey}', '${item.key}')">${_fcEscape(item.label)}</div>
  `).join('');

  overlay.innerHTML = `
    <div class="nm-dialog fc-dialog" ${overlay.id === 'flowCaptureInline' ? 'role="group" aria-label="Set check-in"' : 'role="dialog" aria-modal="true"'}>
      <p class="fc-title">${_fcEscape(exercise)} logged</p>
      <p class="fc-sub">${sets} set${sets === 1 ? '' : 's'} &middot; while it's fresh</p>
      <p class="fc-question">How did that feel?</p>
      <div class="fc-chip-row">${renderChips(FLOW_CAPTURE_RPE_OPTIONS, rpe, 'rpe')}</div>
      <p class="fc-question">Anything sore going in?</p>
      <div class="fc-chip-row">${renderChips(FLOW_CAPTURE_SORE_OPTIONS, sore, 'sore')}</div>
      <div class="fc-skip"><button type="button" onclick="closeFlowCaptureModal()">Skip</button></div>
    </div>
  `;
}

// "How did that feel?" → reps in reserve, used when no RPE/RIR was logged.
const FLOW_CAPTURE_RIR = { easy: 4, moderate: 2, hard: 1, max: 0 };

function applyFeltEffortToToday(exercise, key) {
  const user = window.coachLoggingClient || (typeof getActiveUsername === 'function' && getActiveUsername()) || currentUser;
  if (!user || !exercise) return;
  try {
    const store = `workouts_${user}`;
    const workouts = JSON.parse(localStorage.getItem(store)) || [];
    const today = typeof resolveEntryDate === 'function' ? resolveEntryDate(document.getElementById('entryDate')) : null;
    const w = workouts.filter(x => x && (!today || x.date === today)).pop();
    if (!w || !Array.isArray(w.log)) return;
    const name = String(exercise).trim().toLowerCase();
    const rir = key in FLOW_CAPTURE_RIR ? FLOW_CAPTURE_RIR[key] : null;
    let changed = false;
    w.log.forEach(e => {
      if (String(e.exercise || '').trim().toLowerCase() !== name) return;
      if (rir === null) { if ('feltRIR' in e) { delete e.feltRIR; changed = true; } return; }
      e.feltRIR = rir;
      changed = true;
    });
    if (changed) {
      localStorage.setItem(store, JSON.stringify(workouts));
      if (typeof window.renderOverloadHint === 'function') window.renderOverloadHint();
    }
  } catch (_err) { /* check-in is optional */ }
}

function setFlowCaptureAnswer(group, value) {
  _flowCaptureState[group] = _flowCaptureState[group] === value ? null : value;
  if (group === 'rpe') applyFeltEffortToToday(_flowCaptureState.exercise, _flowCaptureState.rpe);
  renderFlowCaptureModal();
  if (_flowCaptureState.rpe && _flowCaptureState.sore) {
    saveFlowCaptureAndClose();
  }
}
window.setFlowCaptureAnswer = setFlowCaptureAnswer;

function saveFlowCaptureAndClose() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (userId && window.engagementFeatures) {
    window.engagementFeatures.saveFlowCaptureEntry(userId, {
      exercise: _flowCaptureState.exercise,
      sets: _flowCaptureState.sets,
      rpe: _flowCaptureState.rpe,
      soreness: _flowCaptureState.sore,
    });
  }
  window.showToast?.('Noted, thanks.', 'success', 1800);
  closeFlowCaptureModal();
}

function closeFlowCaptureModal() {
  ['flowCaptureOverlay', 'flowCaptureInline'].forEach(id => {
    const host = document.getElementById(id);
    if (host) { host.style.display = 'none'; host.innerHTML = ''; }
  });
  _flowCaptureHost = null;
}
window.closeFlowCaptureModal = closeFlowCaptureModal;

// ── "Repeat last workout" shortcut (Flow Capture FAB) ───────────────────

function repeatLastWorkoutShortcut() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId) return;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${userId}`)) || [];
  const withLogs = workouts.filter(w => Array.isArray(w.log) && w.log.length);
  if (!withLogs.length) {
    window.showToast?.('No previous workout to repeat yet.', 'info', 2500);
    return;
  }
  const today = localDateKey();
  const sorted = withLogs.slice().sort((a, b) => (a.date > b.date ? 1 : -1));
  // The last session before today (today's own can't be "last workout").
  const lastWorkout = sorted.filter(w => (w.date || '') < today).pop() || sorted.pop();
  if (workouts.some(w => w.date === today && w.metadata?.source === 'repeat')) {
    window.showToast?.("Last workout is already in today's log.", 'info', 2500);
    return;
  }

  // One planned block per exercise with that exercise's sets — sessions
  // quick-logged one set per entry used to come back as one row per set.
  const grouping = window.sessionGrouping;
  const collapsed = grouping ? grouping.collapseSessionLog(lastWorkout.log) : lastWorkout.log;
  const log = collapsed
    .filter(e => e && e.exercise && Array.isArray(e.repsArray) && e.repsArray.length)
    .map((e, i) => {
      const n = e.repsArray.length;
      return {
        exercise: e.exercise,
        exerciseId: e.exerciseId || grouping?.exerciseIdFor(e.exercise),
        sets: n,
        repsArray: e.repsArray.map(r => Number(r) || 0),
        weightsArray: Array.from({ length: n }, (_, j) => Number(e.weightsArray?.[j]) || 0),
        dropsetArray: Array.from({ length: n }, (_, j) => !!e.dropsetArray?.[j]),
        restPauseArray: Array.from({ length: n }, (_, j) => !!e.restPauseArray?.[j]),
        unilateralArray: Array.from({ length: n }, (_, j) => !!e.unilateralArray?.[j]),
        skippedArray: Array(n).fill(false),
        completedArray: Array(n).fill(false),
        setTypeArray: Array.from({ length: n }, (_, j) => e.setTypeArray?.[j] || DEFAULT_SET_TYPE),
        advancedArray: Array.from({ length: n }, () => createDefaultAdvancedSet()),
        templateExerciseId: `repeat_${i}`,
        unit: e.unit || 'kg',
        date: today,
      };
    });
  if (!log.length) return;

  workouts.push({
    id: newWorkoutId(),
    title: lastWorkout.title && !/^Workout on \d{4}-\d{2}-\d{2}$/.test(lastWorkout.title) ? lastWorkout.title : `Workout on ${today}`,
    date: today,
    metadata: { source: 'repeat', planned: true, repeatOf: lastWorkout.id || lastWorkout.date || null },
    log,
    restBreaks: [],
  });
  localStorage.setItem(`workouts_${userId}`, JSON.stringify(workouts));
  if (typeof renderWorkouts === 'function') renderWorkouts();
  const setCount = log.reduce((n, e) => n + e.sets, 0);
  window.showToast?.(`Last workout loaded: ${log.length} exercise${log.length === 1 ? '' : 's'}, ${setCount} set${setCount === 1 ? '' : 's'}.`, 'success', 2500);
  // renderWorkouts() may archive old sessions first, so look the index up again.
  const stored = JSON.parse(localStorage.getItem(`workouts_${userId}`)) || [];
  const loadedIndex = stored.findIndex(w => w.date === today && w.metadata?.source === 'repeat');
  const details = document.getElementById(`workoutDetails${loadedIndex}`);
  if (details) {
    details.style.display = 'block';
    details.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }
}
window.repeatLastWorkoutShortcut = repeatLastWorkoutShortcut;

const DEFAULT_SET_TYPE = 'standard';
const SET_TYPE_LABELS = {
  [DEFAULT_SET_TYPE]: 'Standard',
  dropset: 'Drop Set',
  'rest-pause': 'Rest-Pause',
  warmup: 'Warm-up',
  backoff: 'Backoff',
  'top-set': 'Top Set'
};

let activeContextMenu = null;

const ADVANCED_METHODS = [
  { key: 'dropset', label: 'Dropset' },
  { key: 'restpause', label: 'Rest-Pause' },
  { key: 'myoreps', label: 'Myo-reps' },
  { key: 'backoff', label: 'Back-off' },
  { key: 'tempo', label: 'Tempo' },
  { key: 'partials', label: 'Partials' },
  { key: 'assisted', label: 'Assisted' },
  { key: 'amrap', label: 'AMRAP' }
];

// PREVIEW: line-icon set replacing keyboard-emoji labels (✅/⚠️/❌/💤),
// matching the stroke="currentColor" style already used by the bottom nav
// (see .bn-icon in css/nav.css). If this direction lands, the full ~127
// emoji sweep (see PHASE2-NOTES-style audit) would extract these into a
// shared icons.js module instead of repeating svg markup inline like this.
const STATE_ICONS = {
  hit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  grind: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  miss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  fatigued: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/><line x1="5" y1="10" x2="5" y2="14"/></svg>'
};

const ADVANCED_STATES = [
  { key: 'hit', label: 'Hit' },
  { key: 'grind', label: 'Grind' },
  { key: 'miss', label: 'Miss' },
  { key: 'fatigued', label: 'Fatigued' }
];

const ADVANCED_TAGS = [
  { key: 'pain', label: 'Pain' },
  { key: 'pump', label: 'Pump' },
  { key: 'grip', label: 'Grip' },
  { key: 'cue', label: 'Cue' },
  { key: 'note', label: 'Note' }
];

// Stable id for a new day's workout entry. The backend keys its copy by this
// id, so re-saving the same session (coach logging re-posts it after every
// exercise; the archiver can retry) updates one record instead of adding
// another. Existing entries without an id are deliberately left alone:
// giving them one now would change their local history key and duplicate
// them in Log History.
// The lifter's own calendar day (YYYY-MM-DD), not UTC's. Workouts are keyed
// by this, so using toISOString() here split a session in two whenever it
// crossed UTC midnight (8pm in New York, 10am in Sydney) and filed the
// later sets under tomorrow's (or the earlier ones under yesterday's) date.
function localDateKey(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// #entryDate is pre-filled with today so the Log date field isn't blank, and
// that value is remembered in data-auto-date. An unchanged pre-fill means
// "today" at the moment the set is logged — otherwise an app left open
// overnight would log the next session's first exercise into yesterday's
// workout. Picking a date clears the marker (see the input's oninput).
function resetEntryDateToToday(input = document.getElementById('entryDate')) {
  if (!input) return;
  input.value = localDateKey();
  input.dataset.autoDate = input.value;
}

// The app's day moved: midnight passed with the app open, or the phone
// changed time zone (landed in another country). AppTime fires this; roll
// the macro day over and redraw the day-based screens. The Log tab is left
// alone mid-session (its date field already resolves "today" per set).
if (typeof window.addEventListener === 'function') window.addEventListener('apptime:change', (e) => {
  const d = (e && e.detail) || {};
  if (typeof currentUser !== 'undefined' && currentUser && typeof rolloverMacroDay === 'function') rolloverMacroDay();
  const entryDate = document.getElementById('entryDate');
  if (entryDate && entryDate.value === entryDate.dataset.autoDate) resetEntryDateToToday(entryDate);
  const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  const id = activeTab && activeTab.id;
  if (!typing && (id === 'homeTab' || id === 'macroTab')) showTab(id);
  if (d.previousZone && d.zone !== d.previousZone && window.AppTime && typeof window.showToast === 'function') {
    window.showToast(`Clock now on ${window.AppTime.cityName(d.zone)} time (${window.AppTime.offsetLabel()})`);
  }
});

function resolveEntryDate(input) {
  if (!input || !input.value || input.value === input.dataset.autoDate) return localDateKey();
  return input.value;
}

function newWorkoutId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `w-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createDefaultAdvancedSet() {
  return {
    method: null,
    drops: [],
    restPauseExtras: [],
    myo: { activationReps: null, clusters: [] },
    backoff: { weight: null, reps: null },
    tempo: null,
    partials: null,
    assisted: null,
    amrap: false,
    tags: {},
    state: null
  };
}

function ensureAdvancedArray(entry) {
  if (!Array.isArray(entry.advancedArray)) {
    entry.advancedArray = [];
  }
  const length = entry.repsArray.length;
  if (entry.advancedArray.length > length) {
    entry.advancedArray.length = length;
  }
  while (entry.advancedArray.length < length) {
    entry.advancedArray.push(createDefaultAdvancedSet());
  }
  return entry.advancedArray;
}

function renderMethodForm(adv, baseWeight) {
  if (!adv.method) return '';

  if (adv.method === 'dropset') {
    const rows = adv.drops
      .map(
        (drop, i) => `
          <div class="adv-row">
            <input type="number" step="0.5" data-adv="dropWeight" data-index="${i}" value="${drop.weight ?? ''}" placeholder="Weight" />
            <input type="number" step="1" data-adv="dropReps" data-index="${i}" value="${drop.reps ?? ''}" placeholder="Reps" />
            <button class="adv-btn" type="button" data-adv="removeDrop" data-index="${i}" aria-label="Remove drop set"><span class="ui-icon">${ICONS.x}</span></button>
          </div>
        `
      )
      .join('');
    return `
      <div>
        <strong>Dropset</strong>
        ${rows || '<div style="opacity:.7;font-size:12px;margin:6px 0;">Add your drop(s) below</div>'}
        <button class="adv-btn primary" type="button" data-adv="addDrop">+ Add drop</button>
      </div>
    `;
  }

  if (adv.method === 'restpause') {
    const pills = adv.restPauseExtras
      .map((r, i) => `<button class="adv-btn" type="button" data-adv="removeRP" data-index="${i}">+${r} <span class="ui-icon">${ICONS.x}</span></button>`)
      .join(' ');
    return `
      <div>
        <strong>Rest-Pause</strong>
        <div style="margin-top:6px;">
          <button class="adv-btn primary" type="button" data-adv="addRP" data-val="2">+2</button>
          <button class="adv-btn primary" type="button" data-adv="addRP" data-val="3">+3</button>
          <button class="adv-btn primary" type="button" data-adv="addRP" data-val="1">+1</button>
        </div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">
          ${pills || '<span style="opacity:.7;font-size:12px;">No extra reps yet</span>'}
        </div>
      </div>
    `;
  }

  if (adv.method === 'myoreps') {
    const clusters = (adv.myo?.clusters || [])
      .map((r, i) => `<button class="adv-btn" type="button" data-adv="removeMyo" data-index="${i}">+${r} <span class="ui-icon">${ICONS.x}</span></button>`)
      .join(' ');
    return `
      <div>
        <strong>Myo-reps</strong>
        <div class="adv-row single">
          <input type="number" step="1" data-adv="myoActivation" value="${adv.myo?.activationReps ?? ''}" placeholder="Activation reps (e.g. 12)" />
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="adv-btn primary" type="button" data-adv="addMyo" data-val="3">+3</button>
          <button class="adv-btn primary" type="button" data-adv="addMyo" data-val="2">+2</button>
          <button class="adv-btn primary" type="button" data-adv="addMyo" data-val="1">+1</button>
        </div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">
          ${clusters || '<span style="opacity:.7;font-size:12px;">No clusters yet</span>'}
        </div>
      </div>
    `;
  }

  if (adv.method === 'backoff') {
    return `
      <div>
        <strong>Back-off</strong>
        <div class="adv-row">
          <input type="number" step="0.5" data-adv="backoffWeight" value="${adv.backoff?.weight ?? ''}" placeholder="Back-off weight" />
          <input type="number" step="1" data-adv="backoffReps" value="${adv.backoff?.reps ?? ''}" placeholder="Back-off reps" />
          <span></span>
        </div>
        <button class="adv-btn" type="button" data-adv="suggestBackoff" data-base-weight="${baseWeight ?? ''}">Suggest −10%</button>
      </div>
    `;
  }

  if (adv.method === 'tempo') {
    return `
      <div>
        <strong>Tempo</strong>
        <div class="adv-row single">
          <input type="text" data-adv="tempo" value="${adv.tempo ?? ''}" placeholder="e.g. 3-1-1" />
        </div>
      </div>
    `;
  }

  if (adv.method === 'partials') {
    return `
      <div>
        <strong>Partials</strong>
        <div class="adv-row single">
          <input type="text" data-adv="partials" value="${adv.partials ?? ''}" placeholder="e.g. top half / bottom half" />
        </div>
      </div>
    `;
  }

  if (adv.method === 'assisted') {
    return `
      <div>
        <strong>Assisted</strong>
        <div class="adv-row single">
          <input type="text" data-adv="assisted" value="${adv.assisted ?? ''}" placeholder="e.g. band / machine / spotter" />
        </div>
      </div>
    `;
  }

  if (adv.method === 'amrap') {
    return `
      <div>
        <strong>AMRAP</strong>
        <div style="opacity:.8;font-size:12px;margin-top:6px;">
          This set is marked AMRAP (as many reps as possible).
        </div>
      </div>
    `;
  }

  return '';
}

function normalizeEntry(entry) {
  let mutated = false;
  if (!Array.isArray(entry.repsArray)) {
    entry.repsArray = [];
    mutated = true;
  }
  const length = entry.repsArray.length;

  const ensure = (key, fillValue) => {
    if (!Array.isArray(entry[key])) {
      entry[key] = [];
      mutated = true;
    }
    if (entry[key].length > length) {
      entry[key].length = length;
      mutated = true;
    }
    while (entry[key].length < length) {
      entry[key].push(typeof fillValue === 'function' ? fillValue(entry[key].length) : fillValue);
      mutated = true;
    }
  };

  ensure('weightsArray', 0);
  ensure('dropsetArray', false);
  ensure('restPauseArray', false);
  ensure('skippedArray', false);
  ensure('completedArray', false);
  ensureAdvancedArray(entry);

  if (!Array.isArray(entry.setTypeArray)) {
    entry.setTypeArray = new Array(length).fill(DEFAULT_SET_TYPE);
    mutated = true;
  } else {
    if (entry.setTypeArray.length > length) {
      entry.setTypeArray.length = length;
      mutated = true;
    }
    while (entry.setTypeArray.length < length) {
      entry.setTypeArray.push(DEFAULT_SET_TYPE);
      mutated = true;
    }
  }

  for (let i = 0; i < length; i++) {
    if (!entry.setTypeArray[i] || entry.setTypeArray[i] === true) {
      if (entry.dropsetArray[i]) {
        entry.setTypeArray[i] = 'dropset';
      } else if (entry.restPauseArray[i]) {
        entry.setTypeArray[i] = 'rest-pause';
      } else {
        entry.setTypeArray[i] = DEFAULT_SET_TYPE;
      }
      mutated = true;
    }
  }

  if (entry.sets !== length) {
    entry.sets = length;
    mutated = true;
  }

  return mutated;
}

function formatLastTimeSets(exercise) {
  const reps = Array.isArray(exercise?.repsArray) ? exercise.repsArray : [];
  const weights = Array.isArray(exercise?.weightsArray) ? exercise.weightsArray : [];
  const length = Math.max(reps.length, weights.length);
  const summary = [];
  for (let i = 0; i < length && summary.length < 3; i++) {
    const repValue = reps[i] ?? 0;
    const weightValue = weights[i] ?? 0;
    summary.push(`${weightValue}×${repValue}`);
  }
  return summary.length ? summary.join(', ') : 'No sets recorded last time';
}

function _bestSetE1RM(exercise) {
  const reps = Array.isArray(exercise?.repsArray) ? exercise.repsArray : [];
  const weights = Array.isArray(exercise?.weightsArray) ? exercise.weightsArray : [];
  let best = 0;
  reps.forEach((r, i) => {
    const rep = Number(r) || 0;
    const weight = Number(weights[i]) || 0;
    if (rep <= 0) return;
    const e1rm = rep === 1 ? weight : weight * (1 + rep / 30);
    if (e1rm > best) best = e1rm;
  });
  return Math.round(best * 10) / 10;
}

// Backend fallback for "last time" lookups once a workout has aged out of
// local storage (hard-saved to the backend by workout-archiver.js after 4
// weeks — see collectWorkoutsDueForBackendArchive). Populated in the
// background; a lookup that finds nothing locally checks this cache so
// infrequently-trained exercises still get a progressive-overload comparison.
let _remoteOverloadCache = [];
let _remoteOverloadCacheUser = null;

function _extractLogEntries(workout) {
  if (Array.isArray(workout?.log)) return workout.log;

  if (Array.isArray(workout?.exercises)) {
    return workout.exercises.map(ex => {
      if (Array.isArray(ex?.repsArray) || Array.isArray(ex?.weightsArray)) {
        return { exercise: ex?.name, repsArray: ex.repsArray || [], weightsArray: ex.weightsArray || [] };
      }
      const sets = Array.isArray(ex?.sets) ? ex.sets : [];
      return {
        exercise: ex?.name,
        repsArray: sets.map(s => Number(s?.reps) || 0),
        weightsArray: sets.map(s => Number(s?.weight) || 0)
      };
    });
  }

  if (Array.isArray(workout?.sets)) {
    const byExercise = new Map();
    workout.sets.forEach(s => {
      const name = s?.exercise || s?.exerciseName || s?.name || 'Exercise';
      if (!byExercise.has(name)) byExercise.set(name, { exercise: name, repsArray: [], weightsArray: [] });
      const e = byExercise.get(name);
      e.repsArray.push(Number(s?.reps) || 0);
      e.weightsArray.push(Number(s?.weight) || 0);
    });
    return [...byExercise.values()];
  }

  return [];
}

async function refreshRemoteOverloadCache(username) {
  if (!username || typeof window === 'undefined' || !window.SERVER_URL) return;
  const token = localStorage.getItem('token');
  if (!token) return;

  try {
    // Shared, cached fetch (src/js/workout-data.js).
    const items = await window.fetchBackendWorkoutItems(username);
    _remoteOverloadCache = items.map(item => ({
      date: item?.date || item?.workout?.date || '',
      title: item?.title || item?.workout?.title || item?.workout?.name || 'Workout',
      log: _extractLogEntries(item?.workout)
    }));
    _remoteOverloadCacheUser = username;

    if (typeof renderWorkouts === 'function') renderWorkouts();
  } catch (err) {
    console.warn('[Overload] Failed to refresh remote history cache', err);
  }
}
window.refreshRemoteOverloadCache = refreshRemoteOverloadCache;

/**
 * Full history for progressive overload: the 7-day `workouts_{user}` list,
 * the `workoutHistory_{user}` archive and the backend cache, oldest first.
 * Reading only `workouts_{user}` made the app "forget" any exercise not
 * trained in the last week. Pass `active` to use an in-memory list.
 */
function getOverloadWorkouts(user = currentUser, active) {
  if (typeof window.getOverloadHistory !== 'function') {
    return Array.isArray(active) ? active : (JSON.parse(localStorage.getItem(`workouts_${user}`)) || []);
  }
  return window.getOverloadHistory(user, {
    active,
    remote: _remoteOverloadCacheUser === user ? _remoteOverloadCache : []
  });
}
window.getOverloadWorkouts = getOverloadWorkouts;

/**
 * Find the most recent logged entry of `exerciseName` strictly before
 * `workoutIndex`, so cards rendered for older workouts compare against
 * what was actually logged before them (not just the globally latest).
 */
function getPreviousExerciseEntry(exerciseName, workoutIndex, gymKey = '') {
  const targetName = String(exerciseName || '').trim().toLowerCase();
  if (!targetName) return null;

  // Workouts older than 7 days are moved out of `workouts_${user}` into
  // `workoutHistory_${user}` by archiveOldWorkouts() — both must be
  // searched or anything logged more than a week ago is invisible here.
  const active = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const archived = JSON.parse(localStorage.getItem(`workoutHistory_${currentUser}`)) || [];
  const currentDate = active[workoutIndex]?.date || '';

  let best = null;
  const consider = (w, activeIdx) => {
    if (activeIdx === workoutIndex || !Array.isArray(w?.log)) return;
    const wDate = w.date || '';
    const isEarlier = currentDate
      ? (wDate < currentDate || (wDate === currentDate && activeIdx !== undefined && activeIdx < workoutIndex))
      : (activeIdx === undefined || activeIdx < workoutIndex);
    if (!isEarlier) return;

    const match = w.log.find(e => String(e?.exercise || '').trim().toLowerCase() === targetName
      && (typeof isComparableEntry !== 'function' || isComparableEntry(e, w, gymKey)));
    if (!match) return;

    if (!best || wDate > best.date) {
      best = { date: wDate, title: w.title || w.name || 'Workout', exercise: match };
    }
  };

  archived.forEach(w => consider(w, undefined));
  active.forEach((w, idx) => consider(w, idx));

  // Nothing in local storage — workouts older than 4 weeks have been
  // hard-saved to the backend and purged locally. Fall back to the
  // background-refreshed remote cache so the comparison still surfaces.
  if (!best && _remoteOverloadCacheUser === currentUser) {
    _remoteOverloadCache.forEach(w => consider(w, undefined));
  }

  return best;
}

/** Compare current entry's best-set e1RM against the previous session's. */
function getExerciseTrend(entry, previousExercise) {
  if (!previousExercise) return null;

  const currentE1RM = _bestSetE1RM(entry);
  const previousE1RM = _bestSetE1RM(previousExercise);
  if (!currentE1RM || !previousE1RM) return null;

  const change = (currentE1RM - previousE1RM) / previousE1RM;
  if (change > 0.02)  return { icon: '📈', label: 'Trending up vs last time', cls: 'trend-up' };
  if (change < -0.02) return { icon: '📉', label: 'Trending down vs last time', cls: 'trend-down' };
  return { icon: '➡️', label: 'Holding steady vs last time', cls: 'trend-flat' };
}

// `block` (from sessionGrouping.groupSessionLog) is passed when the exercise
// spans several stored entries: `entry` is then the merged read-only view and
// each set row edits its own stored entry via block.sets[].entryIndex.
function createExerciseCard(workoutIndex, entryIndex, entry, block = null, rawLog = null) {
  const card = document.createElement('div');
  card.className = 'exercise-card';

  const header = document.createElement('div');
  header.className = 'exercise-header';

  const titleBlock = document.createElement('div');
  titleBlock.className = 'exercise-title-block';

  const tag = document.createElement('span');
  tag.className = 'exercise-tag';
  tag.textContent = entry.muscleGroup || entry.primaryMuscle || 'Exercise';
  const kickerRow = document.createElement('div');
  kickerRow.className = 'exercise-kicker-row';
  kickerRow.appendChild(tag);
  titleBlock.appendChild(kickerRow);

  const titleRow = document.createElement('div');
  titleRow.className = 'exercise-title-row';

  const title = document.createElement('h3');
  title.textContent = entry.exercise || 'Exercise';
  titleRow.appendChild(title);

  if (entry.sessionCtx?.altMachine) {
    // Kept quiet on purpose: a small muted wrench, explained on hover / by
    // screen readers.
    const altMark = document.createElement('span');
    altMark.className = 'alt-machine-mark';
    altMark.setAttribute('role', 'img');
    const _mName = entry.sessionCtx.machineId ? String(entry.sessionCtx.machineName || '').trim() : '';
    const _mLabel = _mName
      ? `${_mName} — compared only with its own sessions`
      : 'Different machine — not compared with your usual sessions';
    altMark.setAttribute('aria-label', _mLabel);
    altMark.title = _mLabel;
    altMark.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.8-.6-.6-2.8z"/></svg>';
    titleRow.appendChild(altMark);
  }

  // Double-pulley cable (machines.js): volume counts half the stack.
  if (typeof entryLoadFactor === 'function' && entryLoadFactor(entry) < 1) {
    const ratioMark = document.createElement('span');
    ratioMark.className = 'cable-ratio-mark';
    ratioMark.textContent = '2:1';
    ratioMark.title = 'Double pulley — volume counts about half the stack weight';
    ratioMark.setAttribute('aria-label', ratioMark.title);
    titleRow.appendChild(ratioMark);
  }

  if (entry.maxedOut) {
    const maxedBadge = document.createElement('span');
    maxedBadge.className = 'maxed-out-badge';
    maxedBadge.title = "At this machine's weight limit — try more reps next time instead of more weight.";
    maxedBadge.textContent = 'Maxed';
    titleRow.appendChild(maxedBadge);
  }

  titleBlock.appendChild(titleRow);
  // Swapped from, skip reason and note (workout-coach.js).
  const coachLines = window.WorkoutCoach?.linesHtml(entry);
  if (coachLines) titleBlock.insertAdjacentHTML('beforeend', coachLines);
  header.appendChild(titleBlock);

  // Trend only against sessions at the same gym on the same machine — a
  // different machine (or unnamed gym) gets none.
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entryGym = typeof entryGymKey === 'function' ? entryGymKey(entry, workouts[workoutIndex]) : '';
  const previous = entryGym === null ? null : getPreviousExerciseEntry(entry.exercise, workoutIndex, entryGym);
  const trend = getExerciseTrend(entry, previous?.exercise);
  if (trend) {
    const trendBadge = document.createElement('span');
    trendBadge.className = `exercise-trend-badge ${trend.cls}`;
    trendBadge.title = trend.label;
    trendBadge.setAttribute('aria-label', trend.label);
    trendBadge.textContent = trend.cls === 'trend-up' ? '▲ Up' : trend.cls === 'trend-down' ? '▼ Down' : '— Steady';
    kickerRow.appendChild(trendBadge);
  }

  // History: this lift's sessions in Progress → Exercise (lift-history.js).
  if (window.SetComplete?.isPlannedWorkout(workouts[workoutIndex]) && typeof window.openExerciseHistory === 'function') {
    const historyBtn = document.createElement('button');
    historyBtn.type = 'button';
    historyBtn.className = 'exercise-history-btn';
    historyBtn.textContent = 'History';
    historyBtn.setAttribute('aria-label', `${entry.exercise} history`);
    historyBtn.addEventListener('click', () => window.openExerciseHistory(entry.exercise));
    header.appendChild(historyBtn);
  }

  const headerMenuButton = document.createElement('button');
  headerMenuButton.type = 'button';
  headerMenuButton.className = 'menu-button';
  headerMenuButton.setAttribute('aria-label', 'Exercise actions');
  headerMenuButton.innerHTML = '&#8942;';
  headerMenuButton.addEventListener('click', event => openContextMenu(event, workoutIndex, entryIndex, null, block ? block.entryIndexes : null));
  header.appendChild(headerMenuButton);

  card.appendChild(header);

  // One quiet line instead of a nested card — the date and sets are all
  // that matter once the session is logged.
  if (previous) {
    const lastPanel = document.createElement('div');
    lastPanel.className = 'last-time-card';

    const lastTitle = document.createElement('span');
    lastTitle.className = 'last-time-title';
    const lastDate = previous.date
      ? new Date(previous.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : '';
    lastTitle.textContent = lastDate ? `Last · ${lastDate}` : 'Last time';
    lastPanel.title = previous.title || '';
    lastPanel.appendChild(lastTitle);

    const lastSets = document.createElement('span');
    lastSets.className = 'last-time-sets';
    lastSets.textContent = formatLastTimeSets(previous.exercise);
    lastPanel.appendChild(lastSets);

    card.appendChild(lastPanel);
  }

  const hasGoal = typeof entry.goal === 'number' && !Number.isNaN(entry.goal) && entry.goal !== 0;
  const hasRepGoal = typeof entry.repGoal === 'number' && !Number.isNaN(entry.repGoal) && entry.repGoal !== 0;
  const chips = [];
  if (hasGoal) chips.push(`Target ${entry.goal} ${entry.unit || 'kg'}`);
  if (hasRepGoal) chips.push(`Target ${entry.repGoal} reps`);

  const specialTypes = Array.from(new Set((entry.setTypeArray || []).filter(type => type && type !== DEFAULT_SET_TYPE)));
  specialTypes.forEach(type => chips.push(SET_TYPE_LABELS[type] || type));

  if (chips.length) {
    const chipRow = document.createElement('div');
    chipRow.className = 'set-type-bar';
    chips.forEach(text => {
      const chip = document.createElement('span');
      chip.className = 'exercise-chip';
      chip.textContent = text;
      chipRow.appendChild(chip);
    });
    card.appendChild(chipRow);
  }

  // ── Per-exercise progress strip ─────────────────────────────
  const totalSets = (entry.repsArray || []).length;
  const doneSets = (entry.completedArray || []).filter(Boolean).length;
  if (totalSets > 0) {
    const progressStrip = document.createElement('div');
    progressStrip.className = 'ex-progress-strip';
    progressStrip.id = `exProgress_${workoutIndex}_${entryIndex}`;
    const pct = Math.round((doneSets / totalSets) * 100);
    const allDone = doneSets === totalSets;
    progressStrip.innerHTML = `
      <div class="ex-progress-bar-wrap">
        <div class="ex-progress-bar" style="width:${pct}%;"></div>
      </div>
      <span class="ex-progress-label">${allDone ? `<span class="ui-icon">${ICONS.check}</span>` : `${doneSets}/${totalSets}`} sets</span>
    `;
    card.appendChild(progressStrip);
  }

  const setList = document.createElement('div');
  setList.className = 'set-list';

  // A loaded program/template session: each set is logged by ticking it
  // (src/js/set-complete.js). The next set to do gets the effort strip.
  const _setDone = window.SetComplete;
  const _planned = !!(_setDone && _setDone.isPlannedWorkout(workouts[workoutIndex]));
  let _openSet = null;
  if (_planned) {
    const log = rawLog || workouts[workoutIndex]?.log || [];
    const indexes = block ? block.entryIndexes : [entryIndex];
    _openSet = _setDone.nextOpenSet(block ? log : { [entryIndex]: entry }, indexes);
  }
  const _rowOpts = (ei, si) => (_planned
    ? { planned: true, current: !!(_openSet && _openSet[0] === ei && _openSet[1] === si) }
    : null);

  if (block) {
    const log = rawLog || workouts[workoutIndex]?.log || [];
    block.sets.forEach(s => {
      const stored = log[s.entryIndex];
      if (stored) setList.appendChild(createSetRow(workoutIndex, s.entryIndex, stored, s.setIndex, s.number, _rowOpts(s.entryIndex, s.setIndex)));
    });
  } else {
    const reps = entry.repsArray || [];
    reps.forEach((rep, setIndex) => {
      const row = createSetRow(workoutIndex, entryIndex, entry, setIndex, setIndex + 1, _rowOpts(entryIndex, setIndex));
      setList.appendChild(row);
    });
  }

  card.appendChild(setList);
  renderSetAdvice(card, setList, entry, workouts[workoutIndex], workoutIndex, block ? block.entryIndexes[block.entryIndexes.length - 1] : entryIndex);

  // A loaded session's unticked sets are still to do: judge only the ticked ones.
  const _judged = _planned ? _setDone.completedEntry(entry) : entry;
  const recommendation = entry.nextSessionRecommendation || (_judged && typeof suggestNextSession === 'function'
    ? suggestNextSession(_judged, _planned ? _setDone.completedWorkouts(getOverloadWorkouts()) : getOverloadWorkouts())
    : null);
  if (recommendation?.message) {
    const recommendationBar = document.createElement('div');
    recommendationBar.className = 'exercise-next';
    const recLabel = document.createElement('b');
    recLabel.textContent = 'Next time';
    recommendationBar.appendChild(recLabel);
    recommendationBar.appendChild(document.createTextNode(recommendation.message));
    card.appendChild(recommendationBar);
  }

  // Goals are set from the Log form; on an already-logged exercise the
  // inputs stay hidden until "Edit Goals" in the ⋮ menu asks for them.
  const goalRow = document.createElement('div');
  goalRow.className = 'goal-row';
  goalRow.hidden = true;

  const goalInput = document.createElement('input');
  goalInput.type = 'text';
  goalInput.inputMode = 'decimal';
  goalInput.placeholder = `Target ${entry.unit || 'kg'}`;
  goalInput.setAttribute('aria-label', 'Weight goal');
  goalInput.value = hasGoal ? entry.goal : '';
  goalInput.addEventListener('change', event => editGoalValue(workoutIndex, entryIndex, 'goal', event.target.value));
  goalRow.appendChild(goalInput);

  const repGoalInput = document.createElement('input');
  repGoalInput.type = 'number';
  repGoalInput.inputMode = 'numeric';
  repGoalInput.placeholder = 'Target reps';
  repGoalInput.setAttribute('aria-label', 'Rep goal');
  repGoalInput.value = hasRepGoal ? entry.repGoal : '';
  repGoalInput.addEventListener('change', event => editGoalValue(workoutIndex, entryIndex, 'repGoal', event.target.value));
  goalRow.appendChild(repGoalInput);

  card.appendChild(goalRow);

  return card;
}

/**
 * In-session advice for the next set (progressiveOverload.js suggestNextSet,
 * stored by set-complete.js stampSetAdvice) shown inside the exercise's own
 * card, right above the next set to do, so it's clear which lift it's for.
 * Only today's session, and only until the exercise is finished.
 */
function renderSetAdvice(card, setList, entry, workout, workoutIndex, entryIndex) {
  const advice = entry && entry.setAdvice;
  if (!advice || !advice.message || !workout) return;
  const todayKey = typeof localDateKey === 'function' ? localDateKey() : new Date().toISOString().slice(0, 10);
  if (workout.date !== todayKey) return;
  const done = Array.isArray(entry.completedArray) ? entry.completedArray : [];
  const planned = !!(window.SetComplete && window.SetComplete.isPlannedWorkout(workout));
  if (planned && done.length && done.every(Boolean)) return;

  const box = document.createElement('div');
  box.className = 'set-advice' + (advice.warn ? ' set-advice--warn' : '');
  box.setAttribute('role', 'status');
  const head = document.createElement('div');
  head.className = 'set-advice-head';
  const kicker = document.createElement('span');
  kicker.className = 'set-advice-kicker';
  kicker.textContent = advice.warn ? 'Heads up · next set' : (advice.kind === 'backoff' ? 'Back-off sets' : 'Next set');
  head.appendChild(kicker);
  if (advice.weight != null && advice.weight > 0) {
    const target = document.createElement('span');
    target.className = 'set-advice-target';
    target.textContent = `${advice.weight} ${advice.unit || 'kg'}${advice.reps ? ` × ${advice.reps}` : ''}`;
    head.appendChild(target);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'set-advice-close';
  close.setAttribute('aria-label', 'Hide advice');
  close.textContent = '×';
  close.addEventListener('click', ev => {
    ev.stopPropagation();
    if (window.SetComplete?.dismissSetAdvice) window.SetComplete.dismissSetAdvice(workoutIndex, entryIndex);
    else box.remove();
  });
  head.appendChild(close);
  box.appendChild(head);
  const msg = document.createElement('div');
  msg.className = 'set-advice-msg';
  msg.textContent = advice.message + (advice.restLabel ? ` Rest ${advice.restLabel}.` : '');
  box.appendChild(msg);

  // Right above the next set to do when there is one, else under the sets.
  const current = setList.querySelector('.is-current');
  if (current && current.parentNode === setList) setList.insertBefore(box, current);
  else card.appendChild(box);
}

function createSetRow(workoutIndex, entryIndex, entry, setIndex, displayNumber = setIndex + 1, opts = null) {
  const wrapper = document.createElement('div');
  wrapper.className = 'set-row-wrapper';
  const planned = !!(opts && opts.planned && window.SetComplete);
  if (planned) wrapper.classList.add('set-row-wrapper--planned');
  if (planned && opts.current) wrapper.classList.add('is-current');

  const setRow = document.createElement('div');
  setRow.className = 'set-row';

  const setType = entry.setTypeArray?.[setIndex] || DEFAULT_SET_TYPE;
  setRow.dataset.type = setType;

  if (entry.skippedArray?.[setIndex]) {
    setRow.classList.add('set-row--skipped');
  }

  const indexLabel = document.createElement('span');
  indexLabel.className = 'set-index';
  indexLabel.textContent = `${displayNumber}`;
  indexLabel.setAttribute('aria-label', `Set ${displayNumber}`);
  setRow.appendChild(indexLabel);

  const weightWrapper = document.createElement('div');
  weightWrapper.className = 'set-field';
  const weightLabel = document.createElement('span');
  weightLabel.className = 'set-field-label';
  weightLabel.textContent = 'Weight';
  const weightInput = document.createElement('input');
  weightInput.type = 'text';
  weightInput.inputMode = 'decimal';
  weightInput.setAttribute('aria-label', `Set ${displayNumber} weight`);
  weightInput.value = entry.weightsArray?.[setIndex] ?? '';
  weightInput.addEventListener('change', event => editSetValue(workoutIndex, entryIndex, 'weight', event.target.value, setIndex));
  weightWrapper.appendChild(weightLabel);
  weightWrapper.appendChild(weightInput);

  const unit = document.createElement('span');
  unit.className = 'set-unit';
  unit.textContent = entry.unit || 'kg';
  weightWrapper.appendChild(unit);
  // Plate calculator, as on the quick-log rows; Apply writes to this row's box.
  if (planned && typeof window.openPlateCalculator === 'function') {
    const plateBtn = document.createElement('button');
    plateBtn.type = 'button';
    plateBtn.className = 'set-plate-btn';
    plateBtn.title = 'Plate calculator';
    plateBtn.setAttribute('aria-label', `Set ${displayNumber} plate calculator`);
    plateBtn.innerHTML = `<span class="ui-icon">${typeof ICONS !== 'undefined' && ICONS.dumbbell ? ICONS.dumbbell : ''}</span>`;
    plateBtn.addEventListener('click', () => window.openPlateCalculator(setIndex, weightInput, { setNumber: displayNumber, unit: entry.unit || 'kg' }));
    weightWrapper.appendChild(plateBtn);
  }
  setRow.appendChild(weightWrapper);

  const repsWrapper = document.createElement('div');
  repsWrapper.className = 'set-field';
  const repsLabel = document.createElement('span');
  repsLabel.className = 'set-field-label';
  const isUnilateral = entry.unilateralArray?.[setIndex] || false;
  repsLabel.textContent = isUnilateral ? 'Reps/side' : 'Reps';
  const repsInput = document.createElement('input');
  repsInput.type = 'number';
  repsInput.inputMode = 'numeric';
  repsInput.setAttribute('aria-label', `Set ${displayNumber} reps`);
  repsInput.value = entry.repsArray?.[setIndex] ?? '';
  repsInput.addEventListener('change', event => editSetValue(workoutIndex, entryIndex, 'rep', event.target.value, setIndex));
  repsWrapper.appendChild(repsLabel);
  repsWrapper.appendChild(repsInput);
  const repsUnit = document.createElement('span');
  repsUnit.className = 'set-unit';
  repsUnit.textContent = isUnilateral ? 'reps/side' : 'reps';
  repsWrapper.appendChild(repsUnit);
  if (isUnilateral) {
    const uniTag = document.createElement('span');
    uniTag.className = 'set-type-pill';
    uniTag.title = 'Unilateral — each side done separately';
    const sides = entry.sideRepsArray?.[setIndex];
    uniTag.textContent = sides ? `L ${sides.left} / R ${sides.right}` : 'L/R';
    repsWrapper.appendChild(uniTag);
  }
  setRow.appendChild(repsWrapper);

  if (setType && setType !== DEFAULT_SET_TYPE) {
    const typeBadge = document.createElement('span');
    typeBadge.className = 'set-type-pill';
    typeBadge.textContent = SET_TYPE_LABELS[setType] || setType;
    setRow.appendChild(typeBadge);
  }

  const isDone = entry.completedArray?.[setIndex] || false;
  const setRir = entry.rirArray?.[setIndex];
  if (planned && setRir != null) {
    // Reps left on this set; tap to change it.
    const rirPill = document.createElement('button');
    rirPill.type = 'button';
    rirPill.className = 'set-rir-pill';
    rirPill.textContent = `RIR ${setRir >= 4 ? '4+' : setRir}`;
    rirPill.setAttribute('aria-label', `Set ${displayNumber}: ${setRir >= 4 ? '4 or more' : setRir} reps left. Change`);
    rirPill.addEventListener('click', () => window.SetComplete.toggleEffort(workoutIndex, entryIndex, setIndex));
    setRow.appendChild(rirPill);
  }

  const completeLabel = document.createElement('label');
  completeLabel.className = planned ? 'set-complete set-complete--log' : 'set-complete';
  const completeCheckbox = document.createElement('input');
  completeCheckbox.type = 'checkbox';
  completeCheckbox.checked = isDone;
  if (planned) {
    completeCheckbox.setAttribute('aria-label', isDone ? `Set ${displayNumber} complete. Untick` : `Complete set ${displayNumber}`);
    completeCheckbox.addEventListener('change', event => window.SetComplete.completeSet(workoutIndex, entryIndex, setIndex, event.target.checked));
  } else {
    completeCheckbox.addEventListener('change', event => toggleSetCompletion(workoutIndex, entryIndex, setIndex, event.target.checked));
  }
  completeLabel.appendChild(completeCheckbox);
  const completeText = document.createElement('span');
  completeText.className = 'set-complete-text';
  completeText.textContent = planned ? 'Complete set' : 'Done';
  completeLabel.appendChild(completeText);
  setRow.appendChild(completeLabel);

  const setMenuButton = document.createElement('button');
  setMenuButton.type = 'button';
  setMenuButton.className = 'set-menu-btn';
  setMenuButton.setAttribute('aria-label', 'Set actions');
  setMenuButton.innerHTML = '&#8942;';
  setMenuButton.addEventListener('click', event => openContextMenu(event, workoutIndex, entryIndex, setIndex));
  setRow.appendChild(setMenuButton);

  wrapper.appendChild(setRow);

  // "vs last time" chip(s), stamped when the set was logged (set-compare-core.js).
  const setCompare = entry.setCompare?.[setIndex];
  if (setCompare && typeof SetCompareCore !== 'undefined') {
    const chips = SetCompareCore.chipsFor(setCompare, entry.unit || 'kg');
    if (chips.length) {
      const chipRow = document.createElement('div');
      chipRow.className = 'set-chips';
      chips.forEach(c => {
        const chip = document.createElement('span');
        chip.className = `set-chip set-chip--${c.tone}`;
        chip.textContent = c.text;
        chipRow.appendChild(chip);
      });
      wrapper.appendChild(chipRow);
    }
  }

  // Effort strip, as on the manual log form: reps left (RIR) and Top /
  // Back-off. Open on the set to do next, or on a ticked set via its RIR pill.
  if (planned && (opts.current || window.SetComplete.isEffortOpen(workoutIndex, entryIndex, setIndex))) {
    const strip = document.createElement('div');
    strip.className = 'set-effort';
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', `Set ${displayNumber} effort`);
    const rirLabel = document.createElement('span');
    rirLabel.className = 'set-effort-label';
    rirLabel.textContent = 'Reps left';
    strip.appendChild(rirLabel);
    const chip = (text, active, title, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `set-effort-chip${active ? ' is-active' : ''}`;
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.addEventListener('click', onClick);
      strip.appendChild(b);
    };
    [0, 1, 2, 3, 4].forEach(v => chip(v === 4 ? '4+' : String(v), setRir === v || (v === 4 && setRir > 4),
      v === 0 ? 'No reps left — failure' : v === 4 ? '4 or more reps left' : `${v} rep${v === 1 ? '' : 's'} left`,
      () => window.SetComplete.setSetRir(workoutIndex, entryIndex, setIndex, v)));
    const gap = document.createElement('span');
    gap.className = 'set-effort-gap';
    strip.appendChild(gap);
    chip('Top', setType === 'top-set', 'Top Set — your main set, used for PRs and to work out the back-offs',
      () => window.SetComplete.setSetRole(workoutIndex, entryIndex, setIndex, 'top'));
    chip('BO', setType === 'backoff', 'Back-off Set — lighter set after the top set, excluded from PRs',
      () => window.SetComplete.setSetRole(workoutIndex, entryIndex, setIndex, 'backoff'));
    wrapper.appendChild(strip);
  }

  const advancedData = ensureAdvancedArray(entry)[setIndex];
  const baseWeight = entry.weightsArray?.[setIndex] ?? null;
  const methodPills = ADVANCED_METHODS.map(method => `
    <button type="button" class="method-pill ${advancedData.method === method.key ? 'active' : ''}"
      data-adv="setMethod" data-method="${method.key}">
      ${method.label}
    </button>
  `).join('');

  const stateRow = ADVANCED_STATES.map(state => `
    <button type="button" class="state-btn ${advancedData.state === state.key ? 'active' : ''}"
      data-adv="setState" data-state="${state.key}">
      <span class="state-icon">${STATE_ICONS[state.key]}</span>${state.label}
    </button>
  `).join('');

  const tagsRow = ADVANCED_TAGS.map(tag => `
    <button type="button" class="tag-chip ${advancedData.tags?.[tag.key] ? 'active' : ''}"
      data-adv="toggleTag" data-tag="${tag.key}">
      ${tag.label}
    </button>
  `).join('');

  const tagInputId = `tagInput_${workoutIndex}_${entryIndex}_${setIndex}`;

  const advancedBlock = document.createElement('div');
  advancedBlock.className = 'set-advanced';
  advancedBlock.dataset.advRoot = '1';
  advancedBlock.dataset.workout = workoutIndex;
  advancedBlock.dataset.entry = entryIndex;
  advancedBlock.dataset.set = setIndex;
  // Hidden by default — a logged set is just Weight/Reps/Done, like a
  // paper logbook. Sets that already carry a method/state/tag show a
  // collapsed header; everything else opens via the set's ⋮ menu.
  const hasAdvancedContent = Boolean(
    advancedData.method || advancedData.state || Object.values(advancedData.tags || {}).some(Boolean)
  );
  const advKey = advancedSetKey(workoutIndex, entryIndex, setIndex);
  if (!hasAdvancedContent && !expandedAdvancedSets.has(advKey)) advancedBlock.hidden = true;
  // Keep the panel open across re-renders, so picking Myo-reps, Tempo, etc.
  // shows that method's input boxes instead of collapsing the panel.
  if (expandedAdvancedSets.has(advKey)) advancedBlock.classList.add('expanded');
  advancedBlock.innerHTML = `
    <div class="set-advanced-header">Advanced</div>
    <div class="set-advanced-body">
      <div class="method-pills">${methodPills}</div>
      ${renderMethodForm(advancedData, baseWeight)}
      <div class="set-state">${stateRow}</div>
      <div class="tag-row">${tagsRow}</div>
      <div class="tag-input" id="${tagInputId}" style="display:none;">
        <input type="text" data-adv="tagText" placeholder="Type and press Enter" />
      </div>
    </div>
  `;
  advancedBlock.querySelector('.set-advanced-header').addEventListener('click', () => {
    const open = advancedBlock.classList.toggle('expanded');
    if (open) expandedAdvancedSets.add(advKey);
    else expandedAdvancedSets.delete(advKey);
  });

  wrapper.appendChild(advancedBlock);
  return wrapper;
}

// Advanced panels the lifter has open, keyed "workout_entry_set".
const expandedAdvancedSets = new Set();
function advancedSetKey(workoutIndex, entryIndex, setIndex) {
  return `${workoutIndex}_${entryIndex}_${setIndex}`;
}

function updateAdvancedSet(workoutIndex, entryIndex, setIndex, updater, shouldRender = false) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry) return;
  normalizeEntry(entry);
  const advancedArray = ensureAdvancedArray(entry);
  const adv = advancedArray[setIndex];
  if (!adv) return;
  updater({ workouts, entry, adv });
  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  if (shouldRender) {
    expandedAdvancedSets.add(advancedSetKey(workoutIndex, entryIndex, setIndex));
    renderWorkouts();
  }
}

function parseAdvNumber(value) {
  if (value === '' || value === null || typeof value === 'undefined') return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

document.addEventListener('click', event => {
  const actionTarget = event.target.closest('[data-adv]');
  if (!actionTarget) return;
  const root = actionTarget.closest('[data-adv-root="1"]');
  if (!root) return;

  const workoutIndex = parseInt(root.dataset.workout, 10);
  const entryIndex = parseInt(root.dataset.entry, 10);
  const setIndex = parseInt(root.dataset.set, 10);
  const action = actionTarget.dataset.adv;

  if (action === 'setMethod') {
    const method = actionTarget.dataset.method;
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.method = adv.method === method ? null : method;
      adv.amrap = adv.method === 'amrap';
      if (adv.method === 'dropset' && adv.drops.length === 0) {
        adv.drops.push({ weight: null, reps: null });
      }
      if (adv.method === 'restpause' && !Array.isArray(adv.restPauseExtras)) {
        adv.restPauseExtras = [];
      }
      if (adv.method === 'myoreps') {
        adv.myo = adv.myo || { activationReps: null, clusters: [] };
      }
      if (adv.method === 'backoff') {
        adv.backoff = adv.backoff || { weight: null, reps: null };
      }
    }, true);
    return;
  }

  if (action === 'setState') {
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.state = actionTarget.dataset.state;
    }, true);
    return;
  }

  if (action === 'addDrop') {
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.drops.push({ weight: null, reps: null });
    }, true);
    return;
  }

  if (action === 'removeDrop') {
    const index = parseInt(actionTarget.dataset.index, 10);
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.drops.splice(index, 1);
    }, true);
    return;
  }

  if (action === 'addRP') {
    const value = parseInt(actionTarget.dataset.val, 10);
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.restPauseExtras.push(value);
    }, true);
    return;
  }

  if (action === 'removeRP') {
    const index = parseInt(actionTarget.dataset.index, 10);
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.restPauseExtras.splice(index, 1);
    }, true);
    return;
  }

  if (action === 'addMyo') {
    const value = parseInt(actionTarget.dataset.val, 10);
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.myo = adv.myo || { activationReps: null, clusters: [] };
      adv.myo.clusters.push(value);
    }, true);
    return;
  }

  if (action === 'removeMyo') {
    const index = parseInt(actionTarget.dataset.index, 10);
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
      adv.myo = adv.myo || { activationReps: null, clusters: [] };
      adv.myo.clusters.splice(index, 1);
    }, true);
    return;
  }

  if (action === 'suggestBackoff') {
    updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ entry, adv }) => {
      const mainWeight = parseAdvNumber(entry.weightsArray?.[setIndex]);
      if (mainWeight) {
        adv.backoff.weight = Math.round(mainWeight * 0.9 * 2) / 2;
      }
    }, true);
    return;
  }

  if (action === 'toggleTag') {
    const tag = actionTarget.dataset.tag;
    const inputWrap = document.getElementById(`tagInput_${workoutIndex}_${entryIndex}_${setIndex}`);
    if (!inputWrap) return;
    inputWrap.style.display = inputWrap.style.display === 'none' || !inputWrap.style.display ? 'block' : 'none';
    const input = inputWrap.querySelector('input');
    if (input) {
      input.dataset.tag = tag;
      input.focus();
    }
  }
});

document.addEventListener('input', event => {
  const input = event.target;
  if (!input || !input.getAttribute) return;
  const root = input.closest('[data-adv-root="1"]');
  if (!root) return;
  const kind = input.getAttribute('data-adv');
  if (!kind) return;

  const workoutIndex = parseInt(root.dataset.workout, 10);
  const entryIndex = parseInt(root.dataset.entry, 10);
  const setIndex = parseInt(root.dataset.set, 10);

  updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
    if (kind === 'dropWeight' || kind === 'dropReps') {
      const dropIndex = parseInt(input.dataset.index, 10);
      adv.drops[dropIndex] = adv.drops[dropIndex] || { weight: null, reps: null };
      if (kind === 'dropWeight') adv.drops[dropIndex].weight = parseAdvNumber(input.value);
      if (kind === 'dropReps') adv.drops[dropIndex].reps = parseAdvNumber(input.value);
    }
    if (kind === 'myoActivation') {
      adv.myo = adv.myo || { activationReps: null, clusters: [] };
      adv.myo.activationReps = parseAdvNumber(input.value);
    }
    if (kind === 'backoffWeight') {
      adv.backoff.weight = parseAdvNumber(input.value);
    }
    if (kind === 'backoffReps') {
      adv.backoff.reps = parseAdvNumber(input.value);
    }
    if (kind === 'tempo') {
      adv.tempo = input.value;
    }
    if (kind === 'partials') {
      adv.partials = input.value;
    }
    if (kind === 'assisted') {
      adv.assisted = input.value;
    }
  });
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  const input = event.target;
  if (!input || input.getAttribute('data-adv') !== 'tagText') return;
  const root = input.closest('[data-adv-root="1"]');
  if (!root) return;
  const workoutIndex = parseInt(root.dataset.workout, 10);
  const entryIndex = parseInt(root.dataset.entry, 10);
  const setIndex = parseInt(root.dataset.set, 10);
  const tag = input.dataset.tag;
  if (!tag) return;

  updateAdvancedSet(workoutIndex, entryIndex, setIndex, ({ adv }) => {
    const value = input.value.trim();
    if (value) {
      adv.tags[tag] = value;
    } else {
      delete adv.tags[tag];
    }
  }, true);

  input.value = '';
  const inputWrap = input.closest('.tag-input');
  if (inputWrap) {
    inputWrap.style.display = 'none';
  }
});

// blockEntryIndexes: every stored entry of a grouped exercise card, so
// exercise-level actions cover all of its sets, not just the first entry's.
function openContextMenu(event, workoutIndex, entryIndex, setIndex = null, blockEntryIndexes = null) {
  event.preventDefault();
  event.stopPropagation();

  const target = event.currentTarget;
  if (!target || !target.closest) return;

  const card = target.closest('.exercise-card');
  if (!card) return;

  let menu = card.querySelector('.context-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.addEventListener('click', e => e.stopPropagation());
    card.appendChild(menu);
  }

  menu.innerHTML = '';

  const addButton = (label, handler) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      handler();
      closeContextMenu();
    });
    menu.appendChild(button);
  };

  if (typeof setIndex === 'number') {
    addButton('Add Set After', () => addSetToLog(workoutIndex, entryIndex, setIndex));
    addButton('Delete Set', () => deleteSetFromLog(workoutIndex, entryIndex, setIndex));
    addButton('Toggle Skip', () => toggleSkipSet(workoutIndex, entryIndex, setIndex));
    const advancedBlock = target.closest('.set-row-wrapper')?.querySelector('.set-advanced');
    if (advancedBlock) {
      addButton('Advanced Options', () => {
        advancedBlock.hidden = false;
        advancedBlock.classList.add('expanded');
        expandedAdvancedSets.add(advancedSetKey(workoutIndex, entryIndex, setIndex));
      });
    }

    const divider = document.createElement('div');
    divider.className = 'context-menu-divider';
    menu.appendChild(divider);

    addButton('Standard Set', () => changeSetType(workoutIndex, entryIndex, setIndex, DEFAULT_SET_TYPE));
    addButton('Drop Set', () => changeSetType(workoutIndex, entryIndex, setIndex, 'dropset'));
    addButton('Rest-Pause', () => changeSetType(workoutIndex, entryIndex, setIndex, 'rest-pause'));
    addButton('Warm-up', () => changeSetType(workoutIndex, entryIndex, setIndex, 'warmup'));
    addButton('Backoff', () => changeSetType(workoutIndex, entryIndex, setIndex, 'backoff'));
    addButton('Top Set', () => changeSetType(workoutIndex, entryIndex, setIndex, 'top-set'));
  } else {
    const _logUserForMenu = window.coachLoggingClient || currentUser;
    const _workoutsForMenu = JSON.parse(localStorage.getItem(`workouts_${_logUserForMenu}`)) || [];
    const _entryForMenu = _workoutsForMenu[workoutIndex]?.log?.[entryIndex];
    const _blockIdx = Array.isArray(blockEntryIndexes) && blockEntryIndexes.length ? blockEntryIndexes : [entryIndex];
    // New sets go at the end of the block: onto its latest stored entry.
    const _lastIdx = _blockIdx[_blockIdx.length - 1];

    addButton('Add Set', () => addSetToLog(workoutIndex, _lastIdx));
    const goalRow = card.querySelector('.goal-row');
    if (goalRow) {
      addButton('Edit Goals', () => {
        goalRow.hidden = false;
        goalRow.querySelector('input')?.focus();
      });
    }
    // Reorder exercises in the session (a loaded program day too).
    const _grp = window.sessionGrouping;
    const _wLog = _workoutsForMenu[workoutIndex]?.log || [];
    if (_grp?.moveExercise) {
      if (_grp.moveExercise(_wLog, _blockIdx, -1)) addButton('Move Up', () => moveLogExercise(workoutIndex, _blockIdx, -1));
      if (_grp.moveExercise(_wLog, _blockIdx, 1)) addButton('Move Down', () => moveLogExercise(workoutIndex, _blockIdx, 1));
    }
    if (window.SetComplete?.replaceExercise) addButton('Replace Exercise', () => openReplaceExercise(card, workoutIndex, _blockIdx));
    (window.WorkoutCoach?.menuItems(workoutIndex, _blockIdx) || []).forEach(i => addButton(i.label, i.action));
    addButton(_entryForMenu?.maxedOut ? 'Un-mark Maxed Out' : 'Mark as Maxed Out', () => toggleMaxedOut(workoutIndex, _blockIdx));
    addButton(_entryForMenu?.sessionCtx?.altMachine ? 'Same machine as usual' : 'Different machine', () => toggleAltMachineEntry(workoutIndex, _blockIdx));
    addButton('Delete Exercise', () => removeLogEntry(workoutIndex, _blockIdx));
  }

  if (activeContextMenu && activeContextMenu !== menu) {
    activeContextMenu.classList.remove('open');
  }

  menu.style.visibility = 'hidden';
  menu.classList.add('open');
  activeContextMenu = menu;

  requestAnimationFrame(() => {
    if (!document.body.contains(target) || !document.body.contains(card)) {
      return;
    }

    const buttonRect = target.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let left = buttonRect.left - cardRect.left - menuRect.width + buttonRect.width;
    if (left < 0) {
      left = 0;
    }
    if (left + menuRect.width > cardRect.width) {
      left = Math.max(0, cardRect.width - menuRect.width - 8);
    }
    const top = buttonRect.bottom - cardRect.top + 4;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = 'visible';
  });
}

function closeContextMenu() {
  if (activeContextMenu) {
    activeContextMenu.classList.remove('open');
    activeContextMenu = null;
  }
}

/**
 * ⋮ menu for a workout header (Log list, session cards, History detail).
 * `items` is [{ label, action }]. The menu sits on <body> so a card's
 * overflow can't clip it; closeContextMenu() handles taps outside and scroll.
 */
function openWorkoutMenu(event, items) {
  event.preventDefault();
  event.stopPropagation();
  const button = event.target.closest('.workout-menu-btn');
  if (!button) return;

  let menu = document.getElementById('workoutMenu');
  const wasOpenHere = menu && menu === activeContextMenu && menu._button === button;
  closeContextMenu();
  if (wasOpenHere) return;

  menu?.remove();
  menu = document.createElement('div');
  menu.id = 'workoutMenu';
  menu.className = 'context-menu workout-menu';
  menu._button = button;
  menu.setAttribute('role', 'menu');
  menu.addEventListener('click', e => e.stopPropagation());
  menu.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    closeContextMenu();
    button.focus();
  });
  items.forEach(({ label, action }) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.textContent = label;
    item.addEventListener('click', () => {
      closeContextMenu();
      action();
    });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  menu.classList.add('open');
  activeContextMenu = menu;

  const b = button.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const below = b.bottom + 4;
  const top = below + m.height > window.innerHeight - 8 ? b.top - m.height - 4 : below;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, Math.min(b.right - m.width, window.innerWidth - m.width - 8))}px`;
  menu.querySelector('button')?.focus({ preventScroll: true });
}
window.openWorkoutMenu = openWorkoutMenu;

document.addEventListener('click', closeContextMenu);
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('resize', closeContextMenu);
}
document.addEventListener('scroll', closeContextMenu, true);

/* ── Session rating (End Workout feedback) ───────────────────── */

const SESSION_RATING_QUESTIONS = [
  { key: 'progressive', label: 'Progressive overload', icon: 'barChart', low: 'No, same or less', high: 'Yes, clearly more' },
  { key: 'fatigue', label: 'Fatigue', icon: 'gauge', low: 'Fresh', high: 'Extremely fatigued' },
  { key: 'missedWeightGoal', label: 'Weight goal', icon: 'dumbbell', low: 'Hit it', high: 'Missed it badly' },
  { key: 'missedRepGoal', label: 'Rep goal', icon: 'target', low: 'Hit it', high: 'Missed it badly' }
];

let _sessionRatingWorkoutIndex = null;
let _sessionRatingDraft = {};

function _findWorkoutIndexForRating(workouts) {
  const today = localDateKey();
  const todayIdx = workouts.findIndex(w => w?.date === today && Array.isArray(w.log) && w.log.length);
  if (todayIdx !== -1) return todayIdx;
  for (let i = workouts.length - 1; i >= 0; i--) {
    if (Array.isArray(workouts[i]?.log) && workouts[i].log.length) return i;
  }
  return -1;
}

function _sessionRatingKeydown(e) {
  if (e.key === 'Escape') closeSessionRatingModal();
}

function closeSessionRatingModal() {
  const overlay = document.getElementById('sessionRatingModalOverlay');
  if (overlay) {
    // Drop the id straight away so a re-open can't grab the closing sheet.
    overlay.removeAttribute('id');
    overlay.classList.remove('visible');
    setTimeout(() => overlay.remove(), 340);
  }
  document.removeEventListener('keydown', _sessionRatingKeydown);
  _sessionRatingWorkoutIndex = null;
  _sessionRatingDraft = {};
}

function _sessionRatingValueText(q, v) {
  if (!v) return 'Tap 1–5';
  if (v === 1) return q.low;
  if (v === 5) return q.high;
  return `${v} / 5`;
}

function openSessionRatingModal(workoutIndex) {
  const _logUser = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
  const workout = workouts[workoutIndex];
  if (!workout) return;

  closeSessionRatingModal();
  _sessionRatingWorkoutIndex = workoutIndex;
  _sessionRatingDraft = { ...(workout.sessionRating || {}) };

  const icon = name => (ICONS[name] ? `<span class="ui-icon" aria-hidden="true">${ICONS[name]}</span>` : '');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const log = Array.isArray(workout.log) ? workout.log : [];
  const setCount = log.reduce((n, e) => n + (Array.isArray(e?.repsArray) ? e.repsArray.length : (Number(e?.sets) || 0)), 0);
  const exerciseCount = window.sessionGrouping ? window.sessionGrouping.groupSessionLog(log).length : log.length;
  const chips = [
    workout.title ? `<span class="tl-sheet-chip">${icon('clipboard')}${esc(workout.title)}</span>` : '',
    exerciseCount ? `<span class="tl-sheet-chip">${icon('dumbbell')}${exerciseCount} exercise${exerciseCount === 1 ? '' : 's'}</span>` : '',
    setCount ? `<span class="tl-sheet-chip">${icon('check')}${setCount} set${setCount === 1 ? '' : 's'}</span>` : ''
  ].join('');
  // How the session used its minutes (src/js/session-efficiency.js).
  const eff = workout.efficiency && window.TimeBudgetCore ? window.TimeBudgetCore.describeEfficiency(workout.efficiency) : null;
  const effHtml = eff ? `<div class="tl-sheet-eff">
            <p class="tl-sheet-eff-head">${icon('clock')}${esc(eff.head)}${eff.verdict ? ` · <span class="tl-sheet-eff-verdict">${esc(eff.verdict)}</span>` : ''}</p>
            ${eff.tip ? `<p class="tl-sheet-eff-tip">${esc(eff.tip)}</p>` : ''}
          </div>` : '';
  const isEdit = !!workout.sessionRating;

  const modal = document.createElement('div');
  modal.className = 'tl-sheet-overlay session-rating-overlay';
  modal.id = 'sessionRatingModalOverlay';
  modal.innerHTML = `
    <div class="tl-sheet" role="dialog" aria-modal="true" aria-labelledby="sessionRatingTitle" tabindex="-1">
      <header class="tl-sheet-head">
        <div>
          <p class="tl-sheet-kicker">${icon('trophy')}${isEdit ? 'Session review' : 'Workout complete'}</p>
          <h2 class="tl-sheet-title" id="sessionRatingTitle">How did it go?</h2>
          <p class="tl-sheet-sub">Quick 1–5 for each. All optional.</p>
          ${chips ? `<div class="tl-sheet-chips">${chips}</div>` : ''}
          ${effHtml}
        </div>
        <button type="button" class="tl-sheet-close" aria-label="Close" onclick="closeSessionRatingModal()">${icon('x') || '✕'}</button>
      </header>
      <div class="tl-sheet-body session-rating-form">
        ${SESSION_RATING_QUESTIONS.map(q => {
          const cur = _sessionRatingDraft[q.key];
          return `
          <div class="tl-q${cur ? ' answered' : ''}" data-q="${q.key}">
            <div class="tl-q-head">
              <span class="tl-q-icon">${icon(q.icon)}</span>
              <span class="tl-q-label" id="srq-${q.key}">${q.label}</span>
              <span class="tl-q-value" data-value-for="${q.key}">${_sessionRatingValueText(q, cur)}</span>
            </div>
            <div class="tl-seg" role="radiogroup" aria-labelledby="srq-${q.key}">
              ${[1, 2, 3, 4, 5].map(v => `<button type="button" class="tl-seg-btn rating-scale-btn${cur === v ? ' on selected' : ''}${cur && v < cur ? ' filled' : ''}" role="radio" aria-checked="${cur === v}" aria-label="${v}" data-question="${q.key}" data-value="${v}">${v}</button>`).join('')}
            </div>
            <div class="tl-seg-ends"><span>${q.low}</span><span>${q.high}</span></div>
          </div>`;
        }).join('')}
        ${window.WorkoutCoach?.finishHtml(workout) || ''}
        <button type="button" class="tl-sheet-link" onclick="saveEndedWorkoutAsTemplateFromRating()">
          <span class="tl-q-icon">${icon('save')}</span>
          <span>Save as template</span>
          <span class="tl-chev">${icon('chevronRight')}</span>
        </button>
      </div>
      <footer class="tl-sheet-actions">
        <button type="button" class="tl-sheet-btn tl-sheet-btn--ghost" onclick="closeSessionRatingModal()">Skip</button>
        <button type="button" class="tl-sheet-btn tl-sheet-btn--primary" onclick="submitSessionRating()">${icon('check')}Save review</button>
      </footer>
    </div>`;
  document.body.appendChild(modal);
  window.WorkoutCoach?.wireFinish(modal, workout);

  modal.querySelectorAll('.tl-seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const { question, value } = btn.dataset;
      const val = Number(value);
      _sessionRatingDraft[question] = val;
      modal.querySelectorAll(`.tl-seg-btn[data-question="${question}"]`).forEach(b => {
        const v = Number(b.dataset.value);
        b.classList.toggle('on', v === val);
        b.classList.toggle('selected', v === val);
        b.classList.toggle('filled', v < val);
        b.setAttribute('aria-checked', v === val ? 'true' : 'false');
      });
      const q = SESSION_RATING_QUESTIONS.find(x => x.key === question);
      const valueEl = modal.querySelector(`[data-value-for="${question}"]`);
      if (valueEl && q) valueEl.textContent = _sessionRatingValueText(q, val);
      modal.querySelector(`.tl-q[data-q="${question}"]`)?.classList.add('answered');
    });
  });

  document.addEventListener('keydown', _sessionRatingKeydown);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    modal.classList.add('visible');
    modal.querySelector('.tl-sheet')?.focus({ preventScroll: true });
  }));
}

function submitSessionRating() {
  const workoutIndex = _sessionRatingWorkoutIndex;
  const draft = _sessionRatingDraft;
  const forCoach = window.WorkoutCoach?.readFinish(document.getElementById('sessionRatingModalOverlay')) || null;
  closeSessionRatingModal();
  if (workoutIndex === null) return;

  const _logUser = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
  const workout = workouts[workoutIndex];
  const rated = Object.keys(draft).length > 0;
  if (!workout || (!rated && !forCoach)) return;

  if (rated) workout.sessionRating = { ...draft, ratedAt: new Date().toISOString() };
  if (forCoach) window.WorkoutCoach.applyFinish(workout, forCoach);
  localStorage.setItem(`workouts_${_logUser}`, JSON.stringify(workouts));
  renderWorkouts();
  if (typeof window.showToast === 'function') window.showToast(rated ? 'Session rating saved.' : 'Saved.');
}

// Lets the End Workout flow itself offer "Save as Template" right when the
// session is fresh, instead of requiring a separate trip to Log ▸ Templates.
function saveEndedWorkoutAsTemplateFromRating() {
  const workoutIndex = _sessionRatingWorkoutIndex;
  closeSessionRatingModal();
  if (typeof openSaveTemplateModal === 'function') openSaveTemplateModal(workoutIndex);
}

window.openSessionRatingModal = openSessionRatingModal;
window.closeSessionRatingModal = closeSessionRatingModal;
window.submitSessionRating = submitSessionRating;
window.saveEndedWorkoutAsTemplateFromRating = saveEndedWorkoutAsTemplateFromRating;

function renderWorkouts() {
  const _logUser = window.coachLoggingClient || currentUser;
  archiveOldWorkouts(_logUser);
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
  const container = document.getElementById("workoutsContainer");
  if (!container) return;

  const openWorkouts = new Set();
  workouts.forEach((_, index) => {
    const details = document.getElementById(`workoutDetails${index}`);
    if (details && details.style.display === 'block') {
      openWorkouts.add(index);
    }
  });

  container.innerHTML = '';
  let workoutsUpdated = false;

  workouts.forEach((workout, workoutIndex) => {
    const workoutWrapper = document.createElement('div');
    workoutWrapper.className = 'workout-entry';

    // Header row: toggle button + ⋮ menu
    const headerRow = document.createElement('div');
    headerRow.style.cssText = 'display:flex;align-items:center;gap:6px;';

    const toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className = 'workout-toggle';
    toggleButton.style.flex = '1';
    toggleButton.textContent = workout.title || `Workout ${workoutIndex + 1}`;
    toggleButton.addEventListener('click', () => toggleWorkoutDetails(workoutIndex));
    headerRow.appendChild(toggleButton);

    const renameWorkout = () => {
      const newName = prompt('Rename workout:', workout.title || `Workout ${workoutIndex + 1}`);
      if (newName && newName.trim()) {
        const ws = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
        if (ws[workoutIndex]) {
          ws[workoutIndex].title = newName.trim();
          localStorage.setItem(`workouts_${_logUser}`, JSON.stringify(ws));
          renderWorkouts();
        }
      }
    };

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'workout-menu-btn';
    menuBtn.setAttribute('aria-label', 'Workout actions');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.innerHTML = '&#8942;';
    menuBtn.addEventListener('click', event => {
      const items = [{ label: 'Rename workout', action: renameWorkout }];
      if (Array.isArray(workout.log) && workout.log.length) {
        items.unshift({ label: 'Save as template', action: () => openSaveTemplateModal(workout) });
      }
      openWorkoutMenu(event, items);
    });
    headerRow.appendChild(menuBtn);
    workoutWrapper.appendChild(headerRow);

    const details = document.createElement('div');
    details.className = 'workout-details';
    details.id = `workoutDetails${workoutIndex}`;
    details.style.display = openWorkouts.has(workoutIndex) ? 'block' : 'none';

    const cardsWrapper = document.createElement('div');
    cardsWrapper.className = 'exercise-card-list';

    if (Array.isArray(workout.log)) {
      workout.log.forEach(entry => {
        if (normalizeEntry(entry)) {
          workoutsUpdated = true;
        }
        // Additive, backfilled on read: the id sets are grouped by.
        if (window.sessionGrouping?.ensureExerciseId(entry)) workoutsUpdated = true;
      });
      // One card per exercise: sets logged as separate entries (older quick
      // logs, or the same lift picked up again later) show as one block.
      const blocks = window.sessionGrouping
        ? window.sessionGrouping.groupSessionLog(workout.log)
        : workout.log.map((entry, entryIndex) => ({ entryIndexes: [entryIndex] }));
      blocks.forEach(block => {
        const firstIndex = block.entryIndexes[0];
        const card = block.entryIndexes.length > 1
          ? createExerciseCard(workoutIndex, firstIndex, window.sessionGrouping.mergedBlockEntry(workout.log, block), block)
          : createExerciseCard(workoutIndex, firstIndex, workout.log[firstIndex]);
        cardsWrapper.appendChild(card);
      });
    }

    details.appendChild(cardsWrapper);

    const meta = document.createElement('div');
    meta.className = 'workout-meta';

    const volume = calculateWorkoutVolume(workout);
    const unit = workout.log?.[0]?.unit || workout.unit || 'kg';

    const stats = document.createElement('div');
    stats.className = 'workout-stats';
    const addStat = (cls, label, value, suffix) => {
      const stat = document.createElement('div');
      stat.className = `workout-stat ${cls}`;
      const l = document.createElement('span');
      l.className = 'workout-stat-l';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'workout-stat-v';
      v.textContent = value;
      if (suffix) {
        const small = document.createElement('small');
        small.textContent = suffix;
        v.appendChild(small);
      }
      stat.append(l, v);
      stats.appendChild(stat);
    };

    addStat('workout-volume', 'Total volume', Math.round(Number(volume) || 0).toLocaleString(), unit);

    if (workout.restBreaks && workout.restBreaks.length) {
      const restNums = workout.restBreaks.map(Number).filter(n => Number.isFinite(n));
      const avgRest = restNums.length ? restNums.reduce((a, b) => a + b, 0) / restNums.length : 0;
      addStat('workout-rest', 'Avg rest', String(Math.round(avgRest * 10) / 10), 'min');
    }
    meta.appendChild(stats);

    if (workout.sessionRating) {
      const ratingLabels = { progressive: 'Progressive', fatigue: 'Fatigue', missedWeightGoal: 'Weight goal', missedRepGoal: 'Rep goal' };
      const parts = Object.keys(ratingLabels)
        .filter(key => workout.sessionRating[key] != null)
        .map(key => `${ratingLabels[key]} ${workout.sessionRating[key]}/5`);
      if (parts.length) {
        const ratingSummary = document.createElement('p');
        ratingSummary.className = 'session-rating-summary';
        ratingSummary.textContent = parts.join(' · ');
        meta.appendChild(ratingSummary);
      }
    }

    meta.insertAdjacentHTML('beforeend', window.WorkoutCoach?.slotHtml(workout) || '');

    const rateSessionButton = document.createElement('button');
    rateSessionButton.type = 'button';
    rateSessionButton.className = 'rate-session-btn workout-action';
    rateSessionButton.textContent = workout.sessionRating ? 'Edit Rating' : 'Rate Session';
    rateSessionButton.addEventListener('click', () => openSessionRatingModal(workoutIndex));
    meta.appendChild(rateSessionButton);

    const shareWorkoutButton = document.createElement('button');
    shareWorkoutButton.type = 'button';
    shareWorkoutButton.className = 'share-story-btn workout-action';
    shareWorkoutButton.innerHTML = '<span class="ui-icon">' + ICONS.share + '</span> Share as Story';
    shareWorkoutButton.addEventListener('click', () => openWorkoutStoryModal(workoutIndex));
    meta.appendChild(shareWorkoutButton);

    const deleteWorkoutButton = document.createElement('button');
    deleteWorkoutButton.type = 'button';
    deleteWorkoutButton.className = 'remove-btn workout-action workout-action--danger';
    deleteWorkoutButton.textContent = 'Delete Workout';
    deleteWorkoutButton.addEventListener('click', () => removeWorkout(workoutIndex));
    meta.appendChild(deleteWorkoutButton);

    details.appendChild(meta);
    workoutWrapper.appendChild(details);
    container.appendChild(workoutWrapper);
  });

  if (workoutsUpdated) {
    // Same key it was read from — writing to currentUser's while a coach was
    // viewing a client replaced the coach's own log with the client's.
    localStorage.setItem(`workouts_${_logUser}`, JSON.stringify(workouts));
  }

  window.WorkoutCoach?.hydrate();
  renderWorkoutHistory();
  if (document.getElementById('progressTab').classList.contains('active')) {
    showWorkoutProgress();
  }
  // Ticking sets off moves the program plan on (Log plan + Home card).
  if (typeof window.renderTrainHero === 'function') window.renderTrainHero();
  if (typeof window.renderSessionQueue === 'function') window.renderSessionQueue();
  if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();

  window.renderWorkouts = renderWorkouts;
  window.toggleWorkoutDetails = toggleWorkoutDetails;
}

  

function addSetToLog(workoutIndex, entryIndex, afterIndex = null) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry) return;

  normalizeEntry(entry);

  const insertPosition = typeof afterIndex === 'number'
    ? Math.min(afterIndex + 1, entry.repsArray.length)
    : entry.repsArray.length;

  const insertAt = (array, value) => {
    if (!Array.isArray(array)) return;
    array.splice(insertPosition, 0, value);
  };

  entry.repsArray.splice(insertPosition, 0, 0);
  entry.weightsArray.splice(insertPosition, 0, 0);
  insertAt(entry.dropsetArray, false);
  insertAt(entry.restPauseArray, false);
  insertAt(entry.skippedArray, false);
  insertAt(entry.completedArray, false);
  if (!Array.isArray(entry.setTypeArray)) {
    entry.setTypeArray = [];
  }
  entry.setTypeArray.splice(insertPosition, 0, DEFAULT_SET_TYPE);
  if (!Array.isArray(entry.advancedArray)) {
    entry.advancedArray = [];
  }
  entry.advancedArray.splice(insertPosition, 0, createDefaultAdvancedSet());
  insertAt(entry.rpeArray, null);
  insertAt(entry.rirArray, null);
  insertAt(entry.unilateralArray, false);
  insertAt(entry.sideRepsArray, null);
  insertAt(entry.setCompare, null);
  insertAt(entry.plannedWeightsArray, null);

  entry.sets = entry.repsArray.length;

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}
window.addSetToLog = addSetToLog;

function deleteSetFromLog(workoutIndex, entryIndex, setIndex) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry || !Array.isArray(entry.repsArray)) return;

  const removeAt = key => {
    if (Array.isArray(entry[key])) {
      entry[key].splice(setIndex, 1);
    }
  };

  entry.repsArray.splice(setIndex, 1);
  removeAt('weightsArray');
  removeAt('dropsetArray');
  removeAt('restPauseArray');
  removeAt('skippedArray');
  removeAt('completedArray');
  removeAt('setTypeArray');
  removeAt('advancedArray');
  // Per-set RPE/RIR/L-R arrays too, or later sets inherit a deleted set's values.
  removeAt('rpeArray');
  removeAt('rirArray');
  removeAt('unilateralArray');
  removeAt('sideRepsArray');
  removeAt('setCompare');
  removeAt('plannedWeightsArray');

  entry.sets = entry.repsArray.length;

  if (entry.repsArray.length === 0) {
    workouts[workoutIndex].log.splice(entryIndex, 1);
    if (typeof syncLocalHistoryFromWorkouts === 'function') {
      syncLocalHistoryFromWorkouts();
    }
  }

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}

function toggleSkipSet(workoutIndex, entryIndex, setIndex) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry) return;

  normalizeEntry(entry);
  entry.skippedArray[setIndex] = !entry.skippedArray[setIndex];
  if (entry.skippedArray[setIndex]) {
    entry.completedArray[setIndex] = false;
  }

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}

function toggleSetCompletion(workoutIndex, entryIndex, setIndex, completed) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry) return;

  normalizeEntry(entry);
  entry.completedArray[setIndex] = completed;
  if (completed) {
    entry.skippedArray[setIndex] = false;
  }

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}

function changeSetType(workoutIndex, entryIndex, setIndex, type) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndex];
  if (!entry) return;

  normalizeEntry(entry);
  entry.setTypeArray[setIndex] = type;

  if (!Array.isArray(entry.dropsetArray)) entry.dropsetArray = [];
  if (!Array.isArray(entry.restPauseArray)) entry.restPauseArray = [];
  entry.dropsetArray[setIndex] = type === 'dropset';
  entry.restPauseArray[setIndex] = type === 'rest-pause';

  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}

// entryIndex may be an array: every stored entry of one grouped exercise.
function toggleMaxedOut(workoutIndex, entryIndex) {
  const _logUser = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
  const indexes = Array.isArray(entryIndex) ? entryIndex : [entryIndex];
  const entries = indexes.map(i => workouts[workoutIndex]?.log?.[i]).filter(Boolean);
  const entry = entries[0];
  if (!entry) return;

  const next = !entry.maxedOut;
  entries.forEach(e => { e.maxedOut = next; });
  localStorage.setItem(`workouts_${_logUser}`, JSON.stringify(workouts));
  renderWorkouts();
}
window.toggleMaxedOut = toggleMaxedOut;

/**
 * Mark (or un-mark) one logged exercise as done on a different machine.
 * Keeps any Alt Gym tag; drops a stored next-time suggestion since it was
 * worked out under the old setting.
 */
function toggleAltMachineEntry(workoutIndex, entryIndex) {
  const _logUser = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
  const indexes = Array.isArray(entryIndex) ? entryIndex : [entryIndex];
  const entries = indexes.map(i => workouts[workoutIndex]?.log?.[i]).filter(Boolean);
  const entry = entries[0];
  if (!entry) return;

  const turnOn = !entry.sessionCtx?.altMachine;
  entries.forEach(e => {
    const ctx = { altMachine: false, altGym: false, gymName: '', ...(e.sessionCtx || {}) };
    ctx.altMachine = turnOn;
    if (!turnOn) { delete ctx.machineId; delete ctx.machineName; }
    if (ctx.altMachine || ctx.altGym) e.sessionCtx = ctx;
    else delete e.sessionCtx;
    delete e.nextSessionRecommendation;
  });

  localStorage.setItem(`workouts_${_logUser}`, JSON.stringify(workouts));
  // A set that now counts (or no longer counts) may change this exercise's PRs.
  if (typeof window.recalculatePRs === 'function' && window.recalculatePRs(_logUser, [entry.exercise])) {
    if (typeof renderPRs === 'function') renderPRs();
    if (typeof window.renderPRBoard === 'function') window.renderPRBoard();
  }
  renderWorkouts();
}
window.toggleAltMachineEntry = toggleAltMachineEntry;

let restInterval;
function _updateRestBanner(remaining, total) {
  const banner   = document.getElementById('restBanner');
  const timeEl   = document.getElementById('restBannerTime');
  const pctEl    = document.getElementById('restBannerPct');
  const ringFill = document.getElementById('restBannerRingFill');
  if (!banner) return;
  const pct = total > 0 ? remaining / total : 0;
  const C = 138.23; // 2π × r(22)
  if (timeEl)   timeEl.textContent   = formatRestTime(remaining);
  if (pctEl)    pctEl.textContent    = Math.ceil(pct * 100) + '%';
  if (ringFill) ringFill.style.strokeDashoffset = C * (1 - pct);
  const barFill = document.getElementById('restBannerBarFill');
  if (barFill) barFill.style.width = Math.ceil(pct * 100) + '%';
}

// Rest timer is wall-clock based and persisted so it survives app
// backgrounding / page reloads (iOS suspends JS timers).
const REST_TIMER_KEY = 'tl_rest_timer_v1';

function _readRestTimer() {
  try { return JSON.parse(localStorage.getItem(REST_TIMER_KEY)); } catch { return null; }
}

function _tickRestTimer() {
  const state = _readRestTimer();
  const banner  = document.getElementById('restBanner');
  const display = document.getElementById('restTimerDisplay');
  if (!state || typeof state.endTimeMs !== 'number') {
    clearInterval(restInterval);
    if (banner) banner.hidden = true;
    return;
  }
  // pausedRemaining is set by performance mode's pause button
  // (src/js/performance-mode.js) — a paused timer holds its time.
  const paused = typeof state.pausedRemaining === 'number';
  const remaining = paused
    ? Math.max(1, Math.round(state.pausedRemaining))
    : Math.round((state.endTimeMs - Date.now()) / 1000);
  if (remaining <= 0) {
    clearInterval(restInterval);
    localStorage.removeItem(REST_TIMER_KEY);
    if (display) display.textContent = 'Rest Over!';
    if (banner) banner.hidden = true;
    logRestBreak(state.totalSeconds / 60);
    document.dispatchEvent(new CustomEvent('tl:rest-finished'));
  } else {
    if (banner) {
      banner.hidden = false;
      banner.classList.toggle('is-paused', paused);
      banner.classList.toggle('is-urgent', !paused && remaining <= 10);
    }
    if (display) display.textContent = formatRestTime(remaining);
    _updateRestBanner(remaining, state.totalSeconds);
  }
}

function startRestTimer() {
  const minutes = +document.getElementById('restMinutes').value || 0;
  const seconds = +document.getElementById('restSeconds').value || 0;
  const totalSeconds = minutes * 60 + seconds;
  if (!totalSeconds) {
    alert('Enter rest time');
    return;
  }
  startRestTimerSeconds(totalSeconds);
}

// Start a rest of `totalSeconds` — the Rest Timer view, and a set ticked
// off in a loaded program/template (src/js/set-complete.js).
function startRestTimerSeconds(totalSeconds) {
  totalSeconds = Math.max(1, Math.round(Number(totalSeconds) || 0));
  localStorage.setItem(REST_TIMER_KEY, JSON.stringify({
    endTimeMs: Date.now() + totalSeconds * 1000,
    totalSeconds
  }));
  clearInterval(restInterval);
  _tickRestTimer();
  restInterval = setInterval(_tickRestTimer, 1000);
}

// Resume an in-flight rest timer after a reload / returning to the app
function resumeRestTimer() {
  const state = _readRestTimer();
  if (!state) return;
  clearInterval(restInterval);
  _tickRestTimer();
  restInterval = setInterval(_tickRestTimer, 1000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) resumeRestTimer();
});

function skipRestTimer() {
  clearInterval(restInterval);
  localStorage.removeItem(REST_TIMER_KEY);
  const banner  = document.getElementById('restBanner');
  const display = document.getElementById('restTimerDisplay');
  if (banner)  banner.hidden = true;
  if (display) display.textContent = '';
  // The Home Screen widget shows the rest countdown in performance mode.
  if (window.HomeWidget) window.HomeWidget.sync();
}

function formatRestTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2,'0')}`;
}

function logRestBreak(mins) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const date = localDateKey();
  // Find today's session anywhere in the list — synced workouts are sorted
  // by date, so it isn't always the last one, and pushing a second
  // same-day workout here split the session.
  let workout = workouts.find(w => w.date === date);
  if (!workout) {
    workout = { id: newWorkoutId(), title: `Workout on ${date}`, date, log: [], restBreaks: [] };
    workouts.push(workout);
  }
  if (!workout.restBreaks) workout.restBreaks = [];
  workout.restBreaks.push(parseFloat(mins.toFixed(2)));
  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  renderWorkouts();
}


// Save a workout template to the backend
async function saveTemplate(username, templateName, templateData) {
  // NOTE: errors are re-thrown (not swallowed) so callers — persistTemplateRecord
  // in particular — can tell the user whether the save reached the server or is
  // only queued locally, instead of always reporting success.
  const response = await fetch(`${window.SERVER_URL}/templates`, {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, templateName, templateData })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Server error: ${response.status}`);
  }

  const result = await response.json();
  console.log('Template saved:', result);
  return result;
}
  
function setTemplateLoadMessage(message) {
  const el = document.getElementById('templateLoadMessage');
  if (el) {
    el.textContent = message || '';
    el.style.display = message ? 'block' : 'none';
    return;
  }
  if (message) {
    alert(message);
  }
}

async function fetchTemplates(username) {
  // No username = nothing to fetch; caller will fall back to local templates
  if (!username) return [];

  const token = localStorage.getItem('token') || localStorage.getItem('authToken');
  if (!token) {
    // Not logged in yet — skip the network call silently; local templates still load
    return [];
  }

  const params = new URLSearchParams({ username });
  const url = `${window.SERVER_URL}/templates?${params.toString()}`;

  let res;
  try {
    res = await fetchWithTimeout(url, { credentials: 'include', headers: getAuthHeaders() }, 8000);
  } catch (networkErr) {
    // Server unreachable — silently return empty; local templates will still show
    console.warn('[Templates] Network error, using local only:', networkErr.message);
    return [];
  }

  if (res.status === 401 || res.status === 403) {
    // Token expired or invalid — don't crash, just use local templates
    console.warn('[Templates] Auth error fetching remote templates — using local only');
    return [];
  }
  if (res.status === 422) {
    let errMsg = 'Unable to load templates. Please confirm your username and try again.';
    try {
      const body = await res.json();
      const detail = body?.error?.detail || body?.error?.message || body?.detail || body?.message;
      if (typeof detail === 'string' && detail.trim()) errMsg = `Unable to load templates: ${detail}`;
    } catch { /* ignore */ }
    setTemplateLoadMessage(errMsg);
    return [];
  }
  if (!res.ok) {
    console.warn(`[Templates] HTTP ${res.status} — using local only`);
    return [];
  }

  setTemplateLoadMessage('');
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

let resistanceTemplatesCache = [];
let newTemplateExercises = [];
let templateDraftEditId = null;

function getLocalManagedTemplatesKey(username = currentUser) {
  return `managedTemplates_${username}`;
}

function getLocalManagedTemplates(username = currentUser) {
  return JSON.parse(localStorage.getItem(getLocalManagedTemplatesKey(username))) || [];
}

function saveLocalManagedTemplates(templates, username = currentUser) {
  localStorage.setItem(getLocalManagedTemplatesKey(username), JSON.stringify(templates));
}

function normalizeTemplateRecord(template) {
  if (!template) return null;
  let templateData = template.data ?? template.TemplateData ?? template.templateData;

  if (typeof templateData === 'string') {
    try {
      templateData = JSON.parse(templateData);
    } catch (err) {
      console.warn('Skipping template with invalid data string', err, template);
      return null;
    }
  }

  if (!templateData || typeof templateData !== 'object') return null;

  const name = template.name || template.TemplateName || templateData.title || 'Untitled Template';
  const id = template.id || template.recordId || template.localId || `${name}_${Date.now()}`;

  return {
    id,
    name,
    data: templateData,
    source: template.source || (template.localId ? 'local' : 'remote')
  };
}

function populateTemplateSelect(selectId, templates) {
  const select = document.getElementById(selectId);
  if (!select) return;

  select.innerHTML = '<option value="">Select Template...</option>';
  templates.forEach(template => {
    if (!template) return;
    const option = document.createElement('option');
    option.value = template.id;
    option.textContent = template.name;
    select.appendChild(option);
  });
}

function renderTemplateLibraryList() {
  const container = document.getElementById('templateLibraryList');
  if (!container) return;
  if (!resistanceTemplatesCache.length) {
    container.innerHTML = '<div class="tpl-library-empty">No templates loaded.</div>';
    return;
  }
  container.innerHTML = resistanceTemplatesCache
    .map(tpl => {
      const description = tpl.data?.metadata?.description || '';
      const tags = Array.isArray(tpl.data?.metadata?.tags) ? tpl.data.metadata.tags.join(', ') : '';
      return `<div class="tpl-library-item">
        <div class="tpl-library-item-name">${tpl.name}</div>
        ${description ? `<div class="tpl-library-item-desc">${description}</div>` : ''}
        ${tags ? `<div class="tpl-library-item-tags">${tags}</div>` : ''}
      </div>`;
    })
    .join('');
}


// Populate the dropdown
async function loadTemplateDropdown(username = currentUser) {
  try {
    const remoteTemplates = await fetchTemplates(username);
    const localTemplates = getLocalManagedTemplates(username);
    const merged = [...remoteTemplates, ...localTemplates]
      .map(normalizeTemplateRecord)
      .filter(Boolean);
    resistanceTemplatesCache = merged;
    // ProgramTabV2._getAvailableTemplates() reads window.resistanceTemplatesCache —
    // this is a `let` in this script's scope, so it never reaches `window` on its
    // own; mirror it explicitly so the Program tab's template picker actually sees it.
    window.resistanceTemplatesCache = resistanceTemplatesCache;
    console.log('Loaded templates:', merged);
    // Populate the resistance template dropdown; CrossFit templates use a separate select
    populateTemplateSelect('resistanceTemplateSelect', merged);
    renderTemplateLibraryList();
    if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
  } catch (err) {
    console.warn('Template loading failed:', err);
    resistanceTemplatesCache = [];
    window.resistanceTemplatesCache = resistanceTemplatesCache;
    populateTemplateSelect('resistanceTemplateSelect', []);
    renderTemplateLibraryList();
  }
}

function buildTemplateFromWorkout(workout, metadata = {}) {
  const safeWorkout = workout && typeof workout === 'object' ? workout : {};
  const rawLog = Array.isArray(safeWorkout.log) ? safeWorkout.log : [];
  // One template exercise per exercise (with all its sets), not one per
  // stored entry — quick log used to store each set as its own entry.
  const log = window.sessionGrouping ? window.sessionGrouping.collapseSessionLog(rawLog) : rawLog;
  const exercises = log.map((entry, exerciseIndex) => {
    const setCount = Number(entry.sets) || (Array.isArray(entry.repsArray) ? entry.repsArray.length : 0);
    const groupType = entry.groupType || 'straight';
    const groupId = entry.groupId || null;
    const sets = Array.from({ length: setCount }, (_, setIndex) => ({
      order: setIndex + 1,
      setType: entry.setTypeArray?.[setIndex] || groupType,
      // Reps done first: the loader needs a number, not a "8-12" range.
      targetReps: Number(entry.repsArray?.[setIndex]) || entry.repRange || 0,
      targetWeight: entry.weightsArray?.[setIndex] || 0,
      groupId
    }));
    return {
      id: entry.id || `ex_${exerciseIndex}_${Date.now()}`,
      name: entry.exercise || entry.name || 'Exercise',
      notes: entry.notes || '',
      groupType,
      groupId,
      sets
    };
  });

  const tags = Array.isArray(metadata.tags) ? metadata.tags : [];

  return {
    title: metadata.name || safeWorkout.title || `Template ${(globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10))}`,
    date: safeWorkout.date || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)),
    metadata: {
      description: metadata.description || safeWorkout.description || '',
      tags
    },
    exercises
  };
}

// Persist a template record: writes it to the local managed-templates store,
// updates the in-memory cache (and any visible pickers) immediately, then
// syncs it to the server in the background. Shared by every "save as
// template" entry point so they behave consistently instead of each
// reimplementing the local-save/server-sync/cache-refresh dance.
function persistTemplateRecord(name, templateData, { existingLocalId = null } = {}) {
  const localTemplates = getLocalManagedTemplates();
  const existingIndex = existingLocalId
    ? localTemplates.findIndex(tpl => tpl.localId === existingLocalId)
    : -1;
  const localId = existingLocalId || `local_${Date.now()}`;

  if (existingIndex >= 0) {
    localTemplates[existingIndex] = { ...localTemplates[existingIndex], name, data: templateData, source: 'local' };
  } else {
    localTemplates.push({ localId, name, data: templateData, source: 'local' });
  }
  saveLocalManagedTemplates(localTemplates);

  // Update the cache/pickers straight from the record we just built instead of
  // re-fetching everything from the server (loadTemplateDropdown) — we already
  // know exactly what changed, so there's nothing a round trip would add.
  const normalized = normalizeTemplateRecord({ localId, name, data: templateData, source: 'local' });
  if (normalized) {
    const cacheIndex = resistanceTemplatesCache.findIndex(tpl => tpl.id === localId);
    if (cacheIndex >= 0) resistanceTemplatesCache[cacheIndex] = normalized;
    else resistanceTemplatesCache.push(normalized);
    window.resistanceTemplatesCache = resistanceTemplatesCache; // keep ProgramTabV2's picker in sync
    populateTemplateSelect('resistanceTemplateSelect', resistanceTemplatesCache);
    renderTemplateLibraryList();
  }

  return saveTemplate(currentUser, name, templateData)
    .then(() => {
      window.showToast('Template saved!', 'success');
    })
    .catch(err => {
      console.error(err);
      window.showToast('Failed to save template to server — saved locally.', 'warn');
    });
}

let _saveTemplateModalWorkout = null;

// Save-as-template mini-form: one modal with name/description/tags instead of
// three chained window.showPrompt() calls. Defaults to whichever workout was
// actually just ended (same lookup the End Workout rating modal uses) rather
// than assuming the last array entry is the right one. Also takes a workout
// itself, for past sessions that have been archived out of workouts_<user>.
function openSaveTemplateModal(source) {
  let workout = source && typeof source === 'object' ? source : null;
  if (!workout) {
    const _logUser = window.coachLoggingClient || currentUser;
    const workouts = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
    const idx = typeof source === 'number' ? source : _findWorkoutIndexForRating(workouts);
    workout = idx !== -1 ? workouts[idx] : null;
  }
  if (!workout || !Array.isArray(workout.log) || !workout.log.length) {
    window.showToast('No ended workout with exercises to save as a template.', 'warn');
    return;
  }

  closeSaveTemplateModal();
  _saveTemplateModalWorkout = workout;

  const day = String(workout.date || '').slice(0, 10);
  const fallbackTitle = `Workout on ${workout.date}`;
  const defaultName = (workout.title && workout.title !== fallbackTitle)
    ? workout.title
    : `Template ${day || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10))}`;

  const modal = document.createElement('div');
  modal.className = 'gdpr-modal-overlay';
  modal.id = 'saveTemplateModalOverlay';
  modal.innerHTML = `
    <div class="gdpr-modal">
      <h3>Save workout as template</h3>
      <p>Reusable later from the Program tab.</p>
      <div class="session-rating-form">
        <input type="text" id="saveTemplateModalName" placeholder="Template name" value="${String(defaultName).replace(/"/g, '&quot;')}" style="width:100%; margin-bottom:8px;" />
        <input type="text" id="saveTemplateModalDescription" placeholder="Description (optional)" style="width:100%; margin-bottom:8px;" />
        <input type="text" id="saveTemplateModalTags" placeholder="Tags, comma separated (optional)" style="width:100%;" />
      </div>
      <div class="gdpr-modal-actions">
        <button class="gdpr-export-btn" onclick="closeSaveTemplateModal()">Cancel</button>
        <button class="gdpr-save-btn" onclick="confirmSaveTemplateModal()">Save Template</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  document.getElementById('saveTemplateModalName')?.focus();
}

function closeSaveTemplateModal() {
  document.getElementById('saveTemplateModalOverlay')?.remove();
  _saveTemplateModalWorkout = null;
}

function confirmSaveTemplateModal() {
  const workout = _saveTemplateModalWorkout;
  const name = document.getElementById('saveTemplateModalName')?.value.trim();
  const description = document.getElementById('saveTemplateModalDescription')?.value.trim() || '';
  const tagsRaw = document.getElementById('saveTemplateModalTags')?.value || '';
  const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

  if (!name) { window.showToast('Give the template a name.', 'warn'); return; }

  closeSaveTemplateModal();
  if (!workout) { window.showToast('That workout is no longer available.', 'warn'); return; }

  const template = buildTemplateFromWorkout(workout, { name, description, tags });
  persistTemplateRecord(name, template);
}

window.openSaveTemplateModal = openSaveTemplateModal;
window.closeSaveTemplateModal = closeSaveTemplateModal;
window.confirmSaveTemplateModal = confirmSaveTemplateModal;

// Save last-ended workout as template — entry point used by the standalone
// "Save Current Workout as Template" button in Log ▸ Templates.
function saveWorkoutAsTemplate(workoutIndex) {
  openSaveTemplateModal(workoutIndex);
}


// Load selected resistance template into workouts
function loadSelectedTemplate() {
  // Retained for backward compatibility; delegates to the resistance loader.
  loadSelectedResistanceTemplate();
}

function loadSelectedResistanceTemplate() {
  const select = document.getElementById('resistanceTemplateSelect');
  const selectedTemplateId = select ? select.value : '';
  if (selectedTemplateId) loadResistanceTemplateById(selectedTemplateId);
}

// Load a saved template into today's log as a planned workout (sets tick off
// as they're lifted) and make it today's session (today-session.js), so the
// Log hero, plan list, Home card and performance mode follow it. Returns true
// when it loaded. opts.quiet skips the toast (the caller shows its own).
function loadResistanceTemplateById(templateId, opts = {}) {
  const selectedTemplate = resistanceTemplatesCache.find(tpl => tpl.id === templateId);
  const template = selectedTemplate?.data;
  if (!template) return false;

  if (typeof template !== 'object') {
    window.showToast('Invalid template format.', 'warn');
    return false;
  }

  const templateLog = Array.isArray(template.log)
    ? template.log
    : (Array.isArray(template.exercises)
      ? template.exercises.map((exercise, exerciseIndex, allExercises) => {
        const sets = Array.isArray(exercise.sets) ? exercise.sets : [];
        const linkedExerciseIds = allExercises
          .filter(other => other.id !== exercise.id && other.groupType === exercise.groupType && other.groupId && other.groupId === exercise.groupId)
          .map(other => other.id);
        return {
          exercise: exercise.name,
          sets: sets.length,
          repsArray: sets.map(setDef => Number(setDef.targetReps) || 0),
          weightsArray: sets.map(setDef => Number(setDef.targetWeight) || 0),
          dropsetArray: sets.map(() => false),
          restPauseArray: sets.map(() => false),
          skippedArray: sets.map(() => false),
          completedArray: sets.map(() => false),
          setTypeArray: sets.map(setDef => setDef.setType || 'standard'),
          advancedArray: sets.map(() => createDefaultAdvancedSet()),
          setDefinitions: sets,
          groupType: exercise.groupType || 'straight',
          groupId: exercise.groupId || null,
          linkedExerciseIds,
          templateExerciseId: exercise.id || `exercise_${exerciseIndex}`,
          unit: 'kg',
          date: localDateKey()
        };
      })
      : []);

  if (!templateLog.length) {
    window.showToast('Template has no exercises to load.', 'warn');
    return false;
  }

  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  workouts.push({
    id: newWorkoutId(), // without one it isn't synced (workout-sync.js)
    title: template.title || selectedTemplate?.name || `Template Workout ${localDateKey()}`,
    date: localDateKey(),
    metadata: {
      ...(template.metadata || {}),
      source: 'template',
      planned: true,
      templateId: selectedTemplate.id,
      templateName: selectedTemplate.name || template.title || ''
    },
    log: templateLog,
    restBreaks: []
  });
  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  if (window.todaySession) window.todaySession.pickTemplateForToday(selectedTemplate, { user: currentUser });
  renderWorkouts();
  if (!opts.quiet) window.showToast('Template loaded!', 'success');
  return true;
}

// SEND TEMPLATE TO ANOTHER USER
async function sendTemplate() {
  const otherUser = document.getElementById("shareWithUser").value.trim();
  if (!otherUser) { window.showToast('Enter a username to share with.', 'warn'); return; }

  const select = document.getElementById('resistanceTemplateSelect');
  if (!select || !select.value) {
    window.showToast('Select a template first.', 'warn');
    return;
  }

  const selected = resistanceTemplatesCache.find(tpl => tpl.id === select.value);
  const templateData = selected?.data;
  if (!templateData) { window.showToast('Failed to share template.', 'warn'); return; }

  /* Lands in the friend's Community → Share inbox (src/js/shares.js) */
  try {
    await window.Shares.send(otherUser, { type: 'template', name: templateData.title || selected.name || 'Template', data: templateData });
    window.showToast('Template sent! It’s waiting in their Share inbox.', 'success');
  } catch (error) {
    window.showToast(error.message || 'Failed to send template.', 'warn');
  }
}

// Show template actions if one is selected
function showTemplateOptions() {
  const select = document.getElementById('resistanceTemplateSelect');
  const selected = select ? select.value : '';
  const actions = document.getElementById("templateActions");
  if (actions) actions.style.display = selected ? 'block' : 'none';
}

function toggleTemplateBuilder() {
  const builder = document.getElementById('templateBuilder');
  if (!builder) return;
  builder.style.display = builder.style.display === 'none' ? 'block' : 'none';
}

function renderTemplateBuilderList() {
  const list = document.getElementById('newTemplateList');
  if (!list) return;
  list.innerHTML = '';
  newTemplateExercises.forEach((exercise, index) => {
    const li = document.createElement('li');
    li.className = 'tpl-exercise-item';
    li.draggable = true;
    li.dataset.index = String(index);
    li.textContent = `${exercise.name} — ${exercise.sets} sets @ ${exercise.repRange || 'n/a'} [${exercise.groupType}${exercise.groupId ? ` ${exercise.groupId}` : ''}]`;

    li.addEventListener('dragstart', event => {
      event.dataTransfer?.setData('text/plain', String(index));
    });

    li.addEventListener('dragover', event => {
      event.preventDefault();
    });

    li.addEventListener('drop', event => {
      event.preventDefault();
      const fromIndex = Number(event.dataTransfer?.getData('text/plain'));
      const toIndex = Number(li.dataset.index);
      if (Number.isNaN(fromIndex) || Number.isNaN(toIndex) || fromIndex === toIndex) return;
      const [moved] = newTemplateExercises.splice(fromIndex, 1);
      newTemplateExercises.splice(toIndex, 0, moved);
      renderTemplateBuilderList();
    });

    list.appendChild(li);
  });
}

function resetTemplateBuilder() {
  ['newTemplateExercise', 'newTemplateSets', 'newTemplateReps', 'newTemplateGroupId'].forEach(id => {
    const input = document.getElementById(id);
    if (input) input.value = '';
  });
  const tagsInput = document.getElementById('newTemplateTags');
  if (tagsInput && !templateDraftEditId) tagsInput.value = '';
  if (!templateDraftEditId) {
    const nameInput = document.getElementById('newTemplateName');
    const descInput = document.getElementById('newTemplateDescription');
    if (nameInput) nameInput.value = '';
    if (descInput) descInput.value = '';
  }
  newTemplateExercises = [];
  renderTemplateBuilderList();
}

function addExerciseToTemplate() {
  const nameInput = document.getElementById('newTemplateExercise');
  const setsInput = document.getElementById('newTemplateSets');
  const repsInput = document.getElementById('newTemplateReps');
  const setTypeInput = document.getElementById('newTemplateSetType');
  const groupInput = document.getElementById('newTemplateGroupId');
  if (!nameInput) return;
  const name = nameInput.value.trim();
  if (!name) return;
  const sets = parseInt(setsInput.value, 10) || 1;
  const repRange = repsInput.value.trim();
  const groupType = setTypeInput?.value || 'straight';
  const groupId = groupInput?.value.trim() || null;
  newTemplateExercises.push({
    id: `builder_${Date.now()}_${Math.random().toString(16).slice(2, 7)}`,
    name,
    sets,
    repRange,
    groupType,
    groupId
  });
  saveUserExercise(name);
  renderTemplateBuilderList();
  nameInput.value = '';
  setsInput.value = '';
  repsInput.value = '';
  if (groupInput) groupInput.value = '';
}

function saveSimpleTemplate() {
  const name = document.getElementById('newTemplateName').value.trim();
  const description = document.getElementById('newTemplateDescription').value.trim();
  const tags = document.getElementById('newTemplateTags').value
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean);
  if (!name || newTemplateExercises.length === 0) { window.showToast('Add a name and at least one exercise.', 'warn'); return; }
  const templateData = {
    title: name,
    date: (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)),
    metadata: {
      description,
      tags
    },
    exercises: newTemplateExercises.map(ex => ({
      id: ex.id,
      name: ex.name,
      groupType: ex.groupType,
      groupId: ex.groupId,
      sets: Array.from({ length: ex.sets || 1 }, (_, idx) => ({
        order: idx + 1,
        setType: ex.groupType === 'straight' ? 'straight' : ex.groupType,
        targetReps: ex.repRange || 0,
        targetWeight: 0,
        groupId: ex.groupId
      }))
    }))
  };

  persistTemplateRecord(name, templateData, { existingLocalId: templateDraftEditId }).then(() => {
    // Data is already safe in local storage regardless of server outcome
    // (persistTemplateRecord reports success/failure via toast), so the
    // builder can always reset here.
    templateDraftEditId = null;
    resetTemplateBuilder();
  });
}

function getSelectedTemplateRecord() {
  const select = document.getElementById('resistanceTemplateSelect');
  if (!select || !select.value) return null;
  return resistanceTemplatesCache.find(tpl => tpl.id === select.value) || null;
}

function editSelectedTemplate() {
  const selected = getSelectedTemplateRecord();
  if (!selected) return alert('Select a template to edit.');
  const exercises = selected.data?.exercises;
  if (!Array.isArray(exercises) || !selected.id.startsWith('local_')) {
    alert('Only locally managed advanced templates can be edited. Duplicate a remote template first.');
    return;
  }
  templateDraftEditId = selected.id;
  document.getElementById('newTemplateName').value = selected.name;
  document.getElementById('newTemplateDescription').value = selected.data?.metadata?.description || '';
  document.getElementById('newTemplateTags').value = (selected.data?.metadata?.tags || []).join(', ');
  newTemplateExercises = exercises.map(exercise => ({
    id: exercise.id || `builder_${Date.now()}`,
    name: exercise.name,
    sets: exercise.sets?.length || 1,
    repRange: exercise.sets?.[0]?.targetReps || '',
    groupType: exercise.groupType || 'straight',
    groupId: exercise.groupId || null
  }));
  renderTemplateBuilderList();
  document.getElementById('templateBuilder').style.display = 'block';
}

function duplicateSelectedTemplate() {
  const selected = getSelectedTemplateRecord();
  if (!selected) return alert('Select a template to duplicate.');
  const cloned = JSON.parse(JSON.stringify(selected.data));
  const localTemplates = getLocalManagedTemplates();
  localTemplates.push({
    localId: `local_${Date.now()}`,
    name: `${selected.name} Copy`,
    data: { ...cloned, title: `${selected.name} Copy` },
    source: 'local'
  });
  saveLocalManagedTemplates(localTemplates);
  loadTemplateDropdown();
}

async function deleteSelectedTemplate() {
  const selected = getSelectedTemplateRecord();
  if (!selected) return alert('Select a template to delete.');
  if (!confirm(`Delete template "${selected.name}"?`)) return;

  if (selected.id.startsWith('local_')) {
    // Local-only template — remove from localStorage
    const localTemplates = getLocalManagedTemplates().filter(tpl => tpl.localId !== selected.id);
    saveLocalManagedTemplates(localTemplates);
    loadTemplateDropdown();
  } else {
    // Backend-stored template — delete via backend
    try {
      const response = await fetch(`${window.SERVER_URL}/templates/${encodeURIComponent(selected.id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(result?.error?.message || 'Failed to delete template.');
        return;
      }
      loadTemplateDropdown();
    } catch (err) {
      console.error('Delete template error:', err);
      alert('Error connecting to server.');
    }
  }
}

async function completeWorkout() {
  const date = localDateKey();
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const todaysWorkout = workouts.find(w => w.date === date);
  const latestWorkout = todaysWorkout || workouts[workouts.length - 1];
  let _timing = null;

  if (typeof stopWorkoutTimerAndSave === 'function') {
    const meta = {};
    if (latestWorkout) {
      const name = latestWorkout.title || latestWorkout.name;
      if (name) meta.name = name;
      if (typeof latestWorkout.notes === 'string' && latestWorkout.notes) {
        meta.notes = latestWorkout.notes;
      }
      const firstEntryWithUnit = Array.isArray(latestWorkout.log)
        ? latestWorkout.log.find(entry => entry && entry.unit)
        : null;
      const units = firstEntryWithUnit?.unit || latestWorkout.unit;
      if (units) meta.units = units;
    }
    try {
      _timing = await stopWorkoutTimerAndSave(meta);
    } catch (err) {
      console.warn('Unable to stop workout timer', err);
    }
  }

  if (!todaysWorkout) {
    workouts.push({ id: newWorkoutId(), title: `Workout on ${date}`, date, log: [], restBreaks: [] });
    localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
    trackWorkoutDate(date);
  }
  if (typeof syncLocalHistoryFromWorkouts === 'function') {
    syncLocalHistoryFromWorkouts();
  }
  try {
    if (window.dailyMissionEngine?.syncMissionFromWorkoutCompletion) {
      window.dailyMissionEngine.syncMissionFromWorkoutCompletion(latestWorkout || { date }, currentUser);
    }
  } catch (missionErr) {
    console.warn('Daily mission training sync failed.', missionErr);
  }
  renderWorkouts();
  renderWorkoutHistory();

  // Today against last time (src/js/workout-summary.js). Everything is saved
  // above, so a summary that fails to build changes nothing.
  try {
    if (window.WorkoutSummary) {
      const saved = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
      const idx = saved.findIndex(w => w && w.date === date);
      if (idx !== -1) window.WorkoutSummary.open(idx, { durationMin: _timing && _timing.durationMin });
    }
  } catch (err) {
    console.warn('Workout summary failed', err);
  }
}

async function loadWorkoutsFromBackend() {
  try {
    const activeUsername = getActiveUsername();
    if (!activeUsername) {
      console.warn('[Workouts] Username missing. Skipping backend fetch.');
      return;
    }

    const res = await fetch(`${window.SERVER_URL}/workouts?username=${encodeURIComponent(activeUsername)}`, {
      credentials: "include",
      headers: getAuthHeaders()
    });
    const data = await res.json();
    const workoutsFromApi = Array.isArray(data?.items)
      ? data.items.map(item => item?.workout || item).filter(Boolean)
      : (Array.isArray(data?.workouts) ? data.workouts : []);

    if (workoutsFromApi.length) {
      localStorage.setItem(`workouts_${activeUsername}`, JSON.stringify(workoutsFromApi));
      renderWorkouts();
    }
  } catch (err) {
    console.error('Failed to load workouts:', err);
  }
}
  
let lastAutoFilledExercise = '';

function getLastExerciseEntry(exerciseName) {
  const normalizedName = String(exerciseName || '').trim().toLowerCase();
  if (!normalizedName) return null;

  const workouts = getOverloadWorkouts();
  // "Last time" means last time at the gym you're at now, on the same machine.
  const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey(exerciseName) : '';
  if (gymKey === null) return null;

  for (let i = workouts.length - 1; i >= 0; i--) {
    const log = Array.isArray(workouts[i]?.log) ? workouts[i].log : [];
    const match = log.find(entry => String(entry?.exercise || '').trim().toLowerCase() === normalizedName
      && (typeof isComparableEntry !== 'function' || isComparableEntry(entry, workouts[i], gymKey)));
    if (match) return match;
  }

  return null;
}

/** Every working set of the exercise from the last day it was trained.
 * Quick Log saves each set as its own entry, so the whole day is merged
 * (reading only the first entry used to prefill the first, lightest set).
 * Warm-up sets are skipped, same as progression and the warm-up card. */
function getLastWorkoutForExercise(exerciseName) {
  const normalizedName = String(exerciseName || '').trim().toLowerCase();
  if (!normalizedName) return [];

  const workouts = getOverloadWorkouts();
  const gymKey = typeof window.getCurrentGymKey === 'function' ? window.getCurrentGymKey(exerciseName) : '';
  if (gymKey === null) return [];

  for (let i = workouts.length - 1; i >= 0; i--) {
    const log = Array.isArray(workouts[i]?.log) ? workouts[i].log : [];
    const entries = log.filter(entry => String(entry?.exercise || '').trim().toLowerCase() === normalizedName
      && (typeof isComparableEntry !== 'function' || isComparableEntry(entry, workouts[i], gymKey)));
    const sets = [];
    entries.forEach(entry => {
      const repsArray = Array.isArray(entry.repsArray) ? entry.repsArray : [];
      const weightsArray = Array.isArray(entry.weightsArray) ? entry.weightsArray : [];
      const types = Array.isArray(entry.setTypeArray) ? entry.setTypeArray : [];
      repsArray.forEach((reps, index) => {
        const type = types[index] || 'standard';
        if (type === 'warmup' || type === 'warm-up') return;
        sets.push({ reps: Number(reps) || 0, weight: Number(weightsArray[index]) || 0, type });
      });
    });
    if (sets.length) return sets;
  }

  return [];
}

/** The set the warm-up card ramps to: a tagged Top Set, else the heaviest
 * non-back-off set (same rule as progressiveOverload.js topSetOf). */
function pickLastTopSet(sets) {
  const tagged = sets.filter(s => s.type === 'top-set');
  const work = sets.filter(s => s.type !== 'backoff');
  const pool = tagged.length ? tagged : (work.length ? work : sets);
  return pool.reduce((best, s) => (!best || s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps) ? s : best), null);
}

/** Last logged sets for an exercise, unchanged (no progression added). */
function getLastTimeSetsForExercise(exerciseName) {
  const sets = getLastWorkoutForExercise(exerciseName);
  const lastEntry = getLastExerciseEntry(exerciseName);
  return { sets, topSet: sets.length ? pickLastTopSet(sets) : null, unit: lastEntry?.unit || 'kg' };
}

function applySuggestedSetValuesForExercise(force = false) {
  const exerciseInput = document.getElementById('exercise');
  const name = exerciseInput ? exerciseInput.value.trim() : '';
  if (!name || currentSetCount < 1) return false;

  const shouldSkipForManualEdits = !force && lastAutoFilledExercise.toLowerCase() === name.toLowerCase();
  if (shouldSkipForManualEdits) return false;

  // Start from what was actually lifted last time. The progression tip in
  // the silver bubble (workout-intelligence.js) says what to add; its "Use"
  // button applies it — nothing gets added on its own.
  const suggestion = getLastTimeSetsForExercise(name);
  if (!suggestion.sets.length) return false;

  for (let i = 0; i < currentSetCount; i++) {
    const repsInput = document.getElementById(`reps_${i}`);
    const weightInput = document.getElementById(`weight_${i}`);
    // One row (Quick Log): start at last time's top set, the weight the
    // warm-up card ramps to. Several rows: copy last time set by set.
    const setSuggestion = currentSetCount === 1 && suggestion.topSet ? suggestion.topSet : suggestion.sets[i];

    if (!repsInput || !weightInput || !setSuggestion) continue;

    if (force || repsInput.value === '') {
      repsInput.value = setSuggestion.reps;
    }
    if (force || weightInput.value === '') {
      weightInput.value = setSuggestion.weight;
    }

    repsInput.placeholder = 'From your last workout';
    weightInput.placeholder = 'From your last workout';
    repsInput.classList.add('suggested-input');
    weightInput.classList.add('suggested-input');
  }

  const unitInput = document.getElementById('weightUnit');
  if (unitInput && suggestion.unit) {
    unitInput.value = suggestion.unit;
  }

  lastAutoFilledExercise = name;
  updateAddButtonState();
  return false;
}

function handleExerciseBlur() {
  const exerciseInput = document.getElementById('exercise');
  const name = exerciseInput ? exerciseInput.value.trim() : '';
  if (!name) return;

  // Quick log (the weight/reps steppers): one set at a time, the same way a
  // loaded program day runs — the "Last time" card lists every set with the
  // next one highlighted, and the stepper starts at last time's top set
  // (initQuickLog / _presetFromLastTime in session-queue.js). Expanding
  // last time's sets into one row each here used to flip the form into the
  // multi-row table whenever the exercise had a top set + back-offs.
  if (document.getElementById('quickLogPanel')) return;

  const suggestion = getLastTimeSetsForExercise(name);

  if (!suggestion.sets.length) return;

  const setsInput = document.getElementById('sets');
  if (setsInput && (!setsInput.value || Number(setsInput.value) !== suggestion.sets.length)) {
    setsInput.value = suggestion.sets.length;
  }

  generateSetInputs(suggestion.sets.length);
  applySuggestedSetValuesForExercise(true);
}



function addMacroMeal() {
    const idx = macroMeals.length;
    const container = document.getElementById("macroMealContainer");
    // idx keys the stored meal; the label counts the cards actually shown.
    const mealNumber = container.querySelectorAll(".macro-meal-card").length + 1;
    container.insertAdjacentHTML("beforeend", `
      <div id="meal${idx}" class="macro-meal-card">
        <button type="button" data-idx="${idx}" class="toggle-meal"><span class="ui-icon meal-toggle-icon">${ICONS.chevronDown}</span> Meal ${mealNumber}</button>
        <div id="mealContent${idx}" class="macro-meal-body" style="display:block;">
          <label for="mealSlot${idx}" class="macro-seg-label">Timing</label>
          <select id="mealSlot${idx}" class="macro-meals-field">
            <option value="breakfast">Breakfast</option>
            <option value="pre_workout">Pre-workout</option>
            <option value="post_workout">Post-workout</option>
            <option value="intra_day">Intra-day</option>
            <option value="pre_bed">Pre-bed</option>
          </select>
          <div class="macro-tile-grid macro-meal-grid">
            <div class="macro-tile">
              <label for="protein${idx}" class="macro-tile-label">Protein</label>
              <div class="macro-tile-input"><input type="number" id="protein${idx}" min="0" inputmode="decimal"><span class="macro-tile-unit">g</span></div>
            </div>
            <div class="macro-tile">
              <label for="carbs${idx}" class="macro-tile-label">Carbs</label>
              <div class="macro-tile-input"><input type="number" id="carbs${idx}" min="0" inputmode="decimal"><span class="macro-tile-unit">g</span></div>
            </div>
            <div class="macro-tile">
              <label for="fats${idx}" class="macro-tile-label">Fat</label>
              <div class="macro-tile-input"><input type="number" id="fats${idx}" min="0" inputmode="decimal"><span class="macro-tile-unit">g</span></div>
            </div>
          </div>
          <div class="macro-meal-actions">
            <button type="button" data-idx="${idx}" class="meal-submit macro-save-btn"><span class="ui-icon">${ICONS.plus}</span> Add to tracker</button>
            <button type="button" data-idx="${idx}" class="remove-meal macro-meal-remove" aria-label="Remove meal ${mealNumber}"><span class="ui-icon">${ICONS.x}</span></button>
          </div>
        </div>
      </div>
    `);
    macroMeals.push({ protein:0, carbs:0, fats:0 });

    // Wire up this meal’s toggle, submit, and remove
    const toggleBtn = document.querySelector(`#meal${idx} .toggle-meal`);
    const content  = document.getElementById(`mealContent${idx}`);
    toggleBtn.addEventListener("click", () => {
      const icon = toggleBtn.querySelector(".meal-toggle-icon");
      if (content.style.display === "none") {
        content.style.display = "block";
        if (icon) icon.innerHTML = ICONS.chevronDown;
      } else {
        content.style.display = "none";
        if (icon) icon.innerHTML = ICONS.chevronRight;
      }
    });
    document.querySelector(`#meal${idx} .meal-submit`)
            .addEventListener("click", () => submitMeal(idx));
    document.querySelector(`#meal${idx} .remove-meal`)
            .addEventListener("click", () => removeMacroMeal(idx));

  }

// The + on the Meals row: works while the section is collapsed, so open it
// and bring the new meal's form into view.
function addMealFromSummary() {
  const card = document.getElementById("mealsCard");
  if (card) card.open = true;
  addMacroMeal();
  const meals = document.querySelectorAll("#macroMealContainer .macro-meal-card");
  const last = meals[meals.length - 1];
  if (last) {
    last.scrollIntoView({ behavior: "smooth", block: "center" });
    last.querySelector("input")?.focus({ preventScroll: true });
  }
}
window.addMealFromSummary = addMealFromSummary;

function toggleMeal(contentId, btn) {
  const div = document.getElementById(contentId);
  const icon = btn.querySelector(".meal-toggle-icon");
  if (div.style.display === "none") {
    div.style.display = "block";
    if (icon) icon.innerHTML = ICONS.chevronDown;
  } else {
    div.style.display = "none";
    if (icon) icon.innerHTML = ICONS.chevronRight;
  }
}

function submitMeal(idx) {
  checkMacroReset();
  if (guardMacroDayLocked()) return;
  if (!localStorage.getItem("macroResetTime")) {
    localStorage.setItem("macroResetTime", Date.now().toString());
  }
  const p = Number(document.getElementById(`protein${idx}`).value) || 0;
  const c = Number(document.getElementById(`carbs${idx}`).value) || 0;
  const f = Number(document.getElementById(`fats${idx}`).value) || 0;
  const slot = document.getElementById(`mealSlot${idx}`)?.value || "intra_day";

  macroMeals[idx] = { protein: p, carbs: c, fats: f, slot };

  // Save meals to dailyMacroMeals array in localStorage
  const currentMeals = JSON.parse(localStorage.getItem("dailyMacroMeals")) || [];
  const previous = currentMeals[idx] || { protein: 0, carbs: 0, fats: 0 };
  currentMeals[idx] = { protein: p, carbs: c, fats: f, slot };
  localStorage.setItem("dailyMacroMeals", JSON.stringify(currentMeals));

  // Add only what changed for this meal. Adding the sum of every meal again
  // on each submit counted earlier meals twice.
  updateDailyMacroProgress(
    p - (previous.protein || 0),
    c - (previous.carbs || 0),
    f - (previous.fats || 0)
  );

  // Now update the UI with the updated macro meals and new daily progress
  updateMacroUI();

  // collapse form
  const content = document.getElementById(`mealContent${idx}`);
  if (content) {
    content.style.display = "none";
    const icon = document.querySelector(`#meal${idx} .toggle-meal .meal-toggle-icon`);
    if (icon) icon.innerHTML = ICONS.chevronRight;
  }

  const today = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)); // yyyy-mm-dd
  const meals = macroMeals; // your meals array
  const totals = { calories: totalCals, protein: totalProtein, carbs: totalCarbs, fat: totalFats };

  saveDailyMacroLog(currentUser, today, meals, totals);
}


  
  
function resetMeal(index) {
  document.getElementById(`protein${index}`).value = '';
  document.getElementById(`carbs${index}`).value = '';
  document.getElementById(`fats${index}`).value = '';
  updateMacroUI();
}

  
function updateMacroTotals() {
  totalProtein = 0;
  totalCarbs = 0;
  totalFats = 0;

  macroMeals.forEach(index => {
    const protein = +document.getElementById(`protein${index}`)?.value || 0;
    const carbs = +document.getElementById(`carbs${index}`)?.value || 0;
    const fats = +document.getElementById(`fats${index}`)?.value || 0;

    totalProtein += protein;
    totalCarbs += carbs;
    totalFats += fats;
  });

  const totalCalories = (totalProtein * 4) + (totalCarbs * 4) + (totalFats * 9);

  document.getElementById("macroEnergy").textContent = `${totalCalories.toFixed(0)}`;
  document.getElementById("macroProtein").textContent = `${totalProtein.toFixed(1)}`;
  document.getElementById("macroCarbs").textContent = `${totalCarbs.toFixed(1)}`;
  document.getElementById("macroFat").textContent = `${totalFats.toFixed(1)}`;
}
  

function removeMacroMeal(idx) {
    macroMeals.splice(idx, 1);
    const node = document.getElementById(`meal${idx}`);
    if (node) node.remove();
    // Rebuild the entire container so IDs line up again
    const oldMeals = macroMeals.slice();
    macroMeals = [];
    document.getElementById("macroMealContainer").innerHTML = "";
    oldMeals.forEach((_, i) => addMacroMeal());
    updateMacroUI();
  }

const presetMap = {
  "cut-slow": { goal: "cut", rate: "slow" },
  "cut-moderate": { goal: "cut", rate: "moderate" },
  "cut-aggressive": { goal: "cut", rate: "aggressive" },
  maintain: { goal: "maintain", rate: "moderate" },
  "bulk-slow": { goal: "bulk", rate: "slow" },
  "bulk-moderate": { goal: "bulk", rate: "moderate" },
  "bulk-aggressive": { goal: "bulk", rate: "aggressive" },
};
window.presetMap = presetMap;

// ---------- Personal details (single source of truth) ----------
function readPersonalDetailsFromDOM() {
  // Try primary fields first, then Settings Nutrition form fields
  const w = document.getElementById('weight') || document.getElementById('macroWeight');
  const h = document.getElementById('height') || document.getElementById('macroHeight');
  const a = document.getElementById('age') || document.getElementById('macroAge');
  const s = document.getElementById('sex') || document.getElementById('macroSex');
  const bf = document.getElementById('bodyFat') || document.getElementById('macroBodyFat');
  const act = document.getElementById('activity') || document.getElementById('macroActivity');
  const hUnit = document.getElementById('heightUnit');

  let weightKg = w ? parseFloat(w.value) : null;
  let heightCm = h ? parseFloat(h.value) : null;

  // Convert lbs to kg if the macro form uses lbs (macroWeight placeholder says "lbs")
  if (w && w.id === 'macroWeight' && weightKg) {
    weightKg = weightKg * 0.453592;
  }
  // Convert height if unit selector says "in"
  if (hUnit && hUnit.value === 'in' && heightCm) {
    heightCm = heightCm * 2.54;
  }

  return {
    weightKg: weightKg,
    heightCm: heightCm,
    ageYears: a ? parseInt(a.value, 10) : null,
    sex: s ? s.value : null,
    bodyFatPercent: bf && bf.value !== '' ? parseFloat(bf.value) : null,
    activityFactor: act ? parseFloat(act.value) : null,
  };
}

function isValidPersonalDetails(d) {
  return (
    d &&
    Number.isFinite(d.weightKg) && d.weightKg > 0 &&
    Number.isFinite(d.heightCm) && d.heightCm > 0 &&
    Number.isInteger(d.ageYears) && d.ageYears > 0 &&
    (d.sex === 'male' || d.sex === 'female') &&
    Number.isFinite(d.activityFactor) && d.activityFactor > 0
  );
}

function applyPersonalDetailsToMacroForm(details) {
  if (!details) return;
  const weightInput = document.getElementById("macroWeight");
  const heightInput = document.getElementById("macroHeight");
  const heightUnit = document.getElementById("heightUnit");
  const ageInput = document.getElementById("macroAge");
  const sexInput = document.getElementById("macroSex");
  const bodyFatInput = document.getElementById("macroBodyFat");
  const activityInput = document.getElementById("macroActivity");
  if (weightInput && Number.isFinite(details.weightKg)) {
    weightInput.value = (details.weightKg / 0.453592).toFixed(1);
  }
  if (heightInput && Number.isFinite(details.heightCm)) {
    heightInput.value = details.heightCm.toFixed(1);
  }
  if (heightUnit) {
    heightUnit.value = "cm";
  }
  if (ageInput && Number.isFinite(details.ageYears)) {
    ageInput.value = details.ageYears;
  }
  if (sexInput && details.sex) {
    sexInput.value = details.sex;
  }
  if (bodyFatInput && Number.isFinite(details.bodyFatPercent)) {
    bodyFatInput.value = details.bodyFatPercent;
  }
  if (activityInput && Number.isFinite(details.activityFactor)) {
    activityInput.value = details.activityFactor;
  }
}

function savePersonalDetails() {
  const d = readPersonalDetailsFromDOM();
  if (!isValidPersonalDetails(d)) {
    alert('Please fill Weight, Height, Age, Sex, and Activity Level.');
    return false;
  }
  localStorage.setItem('personalDetails', JSON.stringify(d));
  const msg = document.getElementById('personalDetailsSavedMsg');
  if (msg) {
    msg.style.display = 'block';
    setTimeout(() => (msg.style.display = 'none'), 1200);
  }
  applyPersonalDetailsToMacroForm(d);
  console.log('[Macros] Saved personalDetails', d);
  return true;
}

function loadPersonalDetailsToDOM() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem('personalDetails') || 'null');
  } catch (e) {
    d = null;
  }
  if (!d) return;
  const w = document.getElementById('weight');
  const h = document.getElementById('height');
  const a = document.getElementById('age');
  const s = document.getElementById('sex');
  const bf = document.getElementById('bodyFat');
  const act = document.getElementById('activity');
  if (w && d.weightKg != null) w.value = d.weightKg;
  if (h && d.heightCm != null) h.value = d.heightCm;
  if (a && d.ageYears != null) a.value = d.ageYears;
  if (s && d.sex) s.value = d.sex;
  if (bf && d.bodyFatPercent != null) bf.value = d.bodyFatPercent;
  if (act && d.activityFactor != null) act.value = d.activityFactor;
  applyPersonalDetailsToMacroForm(d);
  console.log('[Macros] Loaded personalDetails', d);
}

window.savePersonalDetails = savePersonalDetails;
window.readPersonalDetailsFromDOM = readPersonalDetailsFromDOM;

function calculateMacroTargets(goalOverride, rateOverride) {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem('personalDetails') || 'null');
  } catch (e) {
    d = null;
  }

  if (!d) {
    d = readPersonalDetailsFromDOM();
  }

  if (!isValidPersonalDetails(d)) {
    alert('Please go to Personal Details and save Weight, Height, Age, Sex, and Activity Level first.');
    return;
  }

  const weightKg = d.weightKg;
  const heightCm = d.heightCm;
  const age = d.ageYears;
  const sex = d.sex;
  const bodyFatValue = Number.isFinite(d.bodyFatPercent) ? d.bodyFatPercent : NaN;
  const activity = d.activityFactor;
  const goal = goalOverride || document.getElementById("macroGoal")?.value || "maintain";
  const rate = rateOverride || document.getElementById("macroRate")?.value || "moderate";
  const formula = document.getElementById("macroBmrFormula")?.value || "mifflin";
  const bodyFat = Number.isFinite(bodyFatValue) ? bodyFatValue : null;
  const heightM = heightCm / 100;

  if (!window.macroEngine?.computeMacroPlan) {
    alert("Macro engine unavailable. Please refresh.");
    return;
  }

  let plan = window.macroEngine.computeMacroPlan({
    weightKg,
    heightCm,
    ageYears: age,
    bodyFatPercent: bodyFat,
    sex,
    activityFactor: activity,
    goal,
    rate,
    formula,
  });

  const vegetarian = document.getElementById("adjustVegetarian")?.checked;
  const lowCarb = document.getElementById("adjustLowCarb")?.checked;
  const highFat = document.getElementById("adjustHighFat")?.checked;

  if (vegetarian) {
    const extraPercent = 0.15;
    const increasedProtein = Math.round(plan.macros.proteinGrams * (1 + extraPercent));
    const diffCals = (increasedProtein - plan.macros.proteinGrams) * 4;
    plan.macros.proteinGrams = increasedProtein;
    plan.macros.carbGrams = Math.max(0, plan.macros.carbGrams - Math.round(diffCals / 4));
  }
  if (lowCarb) {
    const targetCarbs = 50;
    if (plan.macros.carbGrams > targetCarbs) {
      const carbDiffCals = (plan.macros.carbGrams - targetCarbs) * 4;
      plan.macros.carbGrams = targetCarbs;
      plan.macros.fatGrams += Math.round(carbDiffCals / 9);
    }
  }
  if (highFat) {
    const fatRatio = 0.35;
    const totalCals = plan.energy.targetCalories;
    const proteinCals = plan.macros.proteinGrams * 4;
    const newFatCals = totalCals * fatRatio;
    plan.macros.fatGrams = Math.round(newFatCals / 9);
    const remainingCals = totalCals - proteinCals - newFatCals;
    plan.macros.carbGrams = Math.max(0, Math.round(remainingCals / 4));
  }

  const targetCalories = Math.round(plan.energy.targetCalories);
  const macros = plan.macros;

  const ffmDisplayEl = document.getElementById("ffmDisplay");
  const ffmiDisplayEl = document.getElementById("ffmiDisplay");
  if (!Number.isNaN(bodyFatValue)) {
    const leanMass = weightKg * (1 - bodyFatValue / 100);
    const ffmi = leanMass / (heightM * heightM);
    if (ffmDisplayEl) ffmDisplayEl.textContent = `${leanMass.toFixed(1)} kg`;
    if (ffmiDisplayEl) ffmiDisplayEl.textContent = ffmi.toFixed(1);
  } else {
    if (ffmDisplayEl) ffmDisplayEl.textContent = "–";
    if (ffmiDisplayEl) ffmiDisplayEl.textContent = "–";
  }

  const pMin = Math.round(macros.proteinGrams * 0.8);
  const pMax = Math.round(macros.proteinGrams * 1.2);
  const fMin = Math.round(macros.fatGrams * 0.8);
  const fMax = Math.round(macros.fatGrams * 1.2);
  const cMin = Math.round(macros.carbGrams * 0.8);
  const cMax = Math.round(macros.carbGrams * 1.2);

  macroRanges = {
    protein: { min: pMin, max: pMax },
    fat: { min: fMin, max: fMax },
    carbs: { min: cMin, max: cMax },
    tdee: targetCalories,
  };

  // reveal the slider section when saved targets are loaded (no-op if the
  // Macros tab isn't mounted yet - this can run at page-load init before
  // the user has ever opened that tab)
  const adjustMacroSectionEl = document.getElementById("adjustMacroSection");
  if (adjustMacroSectionEl) adjustMacroSectionEl.style.display = "block";

  const proteinSliderEl = document.getElementById("proteinSlider");
  if (proteinSliderEl) {
    proteinSliderEl.min = pMin;
    proteinSliderEl.max = pMax;
    proteinSliderEl.value = macros.proteinGrams;
  }

  const fatSliderEl = document.getElementById("fatSlider");
  if (fatSliderEl) {
    fatSliderEl.min = fMin;
    fatSliderEl.max = fMax;
    fatSliderEl.value = macros.fatGrams;
  }

  const carbSliderEl = document.getElementById("carbSlider");
  if (carbSliderEl) {
    carbSliderEl.min = cMin;
    carbSliderEl.max = cMax;
    carbSliderEl.value = macros.carbGrams;
  }

  const calTargetEl = document.getElementById("calTarget");
  if (calTargetEl) calTargetEl.textContent = targetCalories;

  const macroCalcFormEl = document.getElementById("macroCalcForm");
  if (macroCalcFormEl) macroCalcFormEl.style.display = "none";

  const msBtn = document.getElementById("macroSettingsBtn");
  if (msBtn) msBtn.textContent = "Macro Settings";

  // Auto-save calculated targets so Macro tab picks them up immediately
  const autoTargets = {
    calories: targetCalories,
    protein: macros.proteinGrams,
    fat: macros.fatGrams,
    carbs: macros.carbGrams,
  };
  let synced = null;
  if (currentUser) {
    saveMacroTargetsToTop(autoTargets);
    // Keep the server copy in step too — otherwise the next sign-in pulls the
    // old targets back down over this calculation.
    synced = saveMacroTargetsToBackend(currentUser, autoTargets, { silent: true });
  }

  // Refresh the Targets tab (rings, bars, per-macro rows) so a freshly-picked
  // preset shows up immediately instead of waiting on an unrelated action
  // (e.g. logging a quick-add macro) to trigger updateMacroUI() later. This
  // must run before adjustMacros() below, which reads/writes slider DOM
  // state rather than the Targets-tab elements updateMacroUI() refreshes.
  updateMacroUI();
  adjustMacros();
  // { targets, synced } — synced: a promise of whether the server took them
  // (null when signed out, then they're only on this device).
  return { targets: autoTargets, synced };
}

// The "Calculate targets" buttons (Adjust → Macro Preset, and Profile →
// Save & calculate). Uses the body stats on the Profile page (saving them
// first, so new numbers count without a separate Save), the goal and rate
// picked on the Adjust page, works the targets out, saves them on the
// device and the account, and shows the result. Runs every time it's
// pressed, even when nothing was changed.
function calculateTargetsNow() {
  const typed = readPersonalDetailsFromDOM();
  if (isValidPersonalDetails(typed)) {
    localStorage.setItem('personalDetails', JSON.stringify(typed));
    applyPersonalDetailsToMacroForm(typed);
  }
  let details = null;
  try { details = JSON.parse(localStorage.getItem('personalDetails') || 'null'); } catch (e) { details = null; }
  if (!isValidPersonalDetails(details)) {
    window.showToast?.('Add your weight, height, age, sex and activity level in Profile first.', 'warn');
    document.querySelector('[data-macro-subtab="personal"]')?.click();
    document.getElementById('weight')?.focus();
    return null;
  }
  const key = (window.currentMacroPresetKey && window.currentMacroPresetKey()) || 'maintain';
  const preset = presetMap[key] || presetMap.maintain;
  const presetSelect = document.getElementById('macroPreset');
  if (presetSelect) presetSelect.value = key;
  // Same keys the preset picker always stored (training vs rest day preset).
  const isTrainingDay = document.getElementById('trainingDayToggle')?.checked ?? true;
  localStorage.setItem(isTrainingDay ? 'trainingPreset' : 'restPreset', key);

  const result = calculateMacroTargets(preset.goal, preset.rate);
  if (!result) return null;
  const t = result.targets;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const label = preset.goal === 'maintain' ? 'Maintain' : `${cap(preset.goal)} – ${cap(preset.rate)}`;
  const line = `${label}: ${t.calories} kcal · ${t.protein} g protein · ${t.fat} g fat · ${t.carbs} g carbs`;
  ['macroCalcResult', 'profileCalcResult'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.textContent = line; el.hidden = false; }
  });
  document.getElementById('macroCalcBtn')?.classList.remove('is-ready');
  if (result.synced) {
    result.synced.then(ok => window.showToast?.(
      ok ? 'Targets calculated and saved' : 'Targets saved on this device, but syncing to your account failed.',
      ok ? 'success' : 'error'));
  } else {
    window.showToast?.('Targets calculated', 'success');
  }
  return t;
}

function getMacroTargetValues() {
  const saved = normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroTargets_${currentUser || ""}`))) || {};
  const assignedPlanTargets = getAssignedNutritionTargetsForCurrentDay(currentUser);
  if (assignedPlanTargets) {
    return assignedPlanTargets;
  }
  // Stored targets win: cloud sync and other screens write storage directly,
  // so the in-memory copy can be stale. It's only a fallback (signed out).
  return {
    calories: saved.calories || macroTargetCalories || 0,
    protein: saved.protein || macroTargetProtein || 0,
    carbs: saved.carbs || macroTargetCarbs || 0,
    fat: saved.fat || macroTargetFat || 0,
  };
}

function getMacroCyclingSettings() {
  const trainingToggle = document.getElementById("trainingDayToggle");
  const restToggle = document.getElementById("restDayToggle");
  const carbCycleSelect = document.getElementById("carbCycleSelect");
  const refeedToggle = document.getElementById("refeedDayToggle");
  return {
    // Neither chip = a normal day: the saved (slider) targets as they are,
    // or the rest-day ones once those are set (macroEngine).
    dayType: trainingToggle?.checked ? "training" : restToggle?.checked ? "rest" : "base",
    carbCycle: carbCycleSelect?.value || "normal",
    isRefeedDay: Boolean(refeedToggle?.checked),
  };
}

function getCoachNutritionPlanStore() {
  try {
    return JSON.parse(localStorage.getItem('coachNutritionAssignments_v1') || '{}');
  } catch (_err) {
    return {};
  }
}

function saveCoachNutritionPlanStore(store) {
  localStorage.setItem('coachNutritionAssignments_v1', JSON.stringify(store || {}));
}

function roundMacroNumber(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.round(parsed));
}

// Coach plan days store macros only; calories are derived. Not to be confused
// with normalizeMacroTargets() (saved user targets), which this used to share a
// name with and silently replace, crashing startup when no targets were saved.
function normalizePlanDayTargets(targets = {}) {
  const protein = roundMacroNumber(targets.protein);
  const carbs = roundMacroNumber(targets.carbs);
  const fat = roundMacroNumber(targets.fat);
  // A coach's master plan states kcal itself (it can differ a few kcal from 4/4/9).
  const stated = Number(targets.calories);
  return {
    protein,
    carbs,
    fat,
    calories: Number.isFinite(stated) && stated > 0 ? Math.round(stated) : protein * 4 + carbs * 4 + fat * 9,
  };
}

// A coach entry may carry `phases` from a published master plan: date ranges
// with their own training/rest days and weekly pattern (src/js/plan-today.js
// macroPhases). The range holding today (local date) wins; outside the plan's
// dates the coach's stand-alone day-type plan (`fallback`) applies, if any.
function getAssignedNutritionPlan(userId, isoDate) {
  if (!userId) return null;
  const store = getCoachNutritionPlanStore();
  const entry = store[userId] || null;
  if (!entry || !Array.isArray(entry.phases) || !entry.phases.length) return entry;
  const now = new Date();
  const day = isoDate || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const phase = entry.phases.find(p => p.from <= day && day <= p.to);
  if (phase) {
    return {
      ...entry, days: phase.days, schedule: phase.schedule || (entry.fallback && entry.fallback.schedule) || null, phaseType: phase.type, fromPlan: true,
      // A week of the coach's nutrition plan: its name, number and note.
      ...(phase.week ? { planWeek: phase.week, phaseName: phase.phaseName || '', note: phase.note || '' } : {}),
    };
  }
  return entry.fallback ? { ...entry, ...entry.fallback, fromPlan: false } : null;
}

function getAssignedNutritionTargetsForCurrentDay(userId) {
  const assigned = getAssignedNutritionPlan(userId);
  if (!assigned) return null;
  const settings = getMacroCyclingSettings();
  // For a coach plan the Training day chip is the training/rest switch:
  // unticked means a rest day.
  const isTrainingDay = assigned.source === 'coach' ? settings.dayType === 'training' : settings.dayType !== 'rest';
  const useHigh = settings.carbCycle === 'high';
  const useLow = settings.carbCycle === 'low';
  const useRefeed = settings.isRefeedDay && assigned.days?.refeed;
  const fallback = isTrainingDay ? assigned.days?.training : assigned.days?.rest;
  const selected = useRefeed
    ? assigned.days?.refeed
    : useHigh
      ? assigned.days?.high
      : useLow
        ? assigned.days?.low
        : fallback;
  // A coach plan only requires the training day; any day type the coach
  // left empty falls back to it.
  const picked = selected || (assigned.source === 'coach' ? assigned.days?.training : null);
  if (!picked) return null;
  return normalizePlanDayTargets(picked);
}

const COACH_MACRO_DAY_LABELS = { training: 'Training day', rest: 'Rest day', high: 'High carb day', low: 'Low carb day' };

// The day type the Macros tab is on right now, in the coach plan's terms.
function currentCoachMacroDayType(assigned) {
  const s = getMacroCyclingSettings();
  if (s.carbCycle === 'high' && assigned.days?.high) return 'high';
  if (s.carbCycle === 'low' && assigned.days?.low) return 'low';
  return s.dayType !== 'training' && assigned.days?.rest ? 'rest' : 'training';
}

function renderAssignedNutritionPlanForAthlete() {
  const card = document.getElementById('assignedNutritionPlanCard');
  if (!card) return;
  const summary = document.getElementById('assignedNutritionPlanSummary');
  const meta = document.getElementById('assignedNutritionPlanMeta');
  const assigned = getAssignedNutritionPlan(currentUser);
  if (!assigned) {
    card.style.display = 'none';
    return;
  }
  const selected = getAssignedNutritionTargetsForCurrentDay(currentUser);
  const dayLabel = selected
    ? `${selected.calories} kcal · ${selected.protein}P / ${selected.carbs}C / ${selected.fat}F`
    : 'No day target selected';
  if (assigned.source === 'coach') {
    const type = currentCoachMacroDayType(assigned);
    if (summary) {
      // A nutrition-plan week has one target for every day.
      // …and a training and a rest day when the coach split the week.
      const label = assigned.planWeek
        ? `Week ${assigned.planWeek}${assigned.phaseName ? ` · ${assigned.phaseName}` : ''}${assigned.days?.rest ? ` · ${COACH_MACRO_DAY_LABELS[type]}` : ''}`
        : COACH_MACRO_DAY_LABELS[type];
      summary.textContent = `${label}: ${dayLabel}${assigned.note ? ` — ${assigned.note}` : ''}`;
    }
    if (meta) meta.textContent = assigned.coachUsername ? `From ${assigned.coachUsername}` : '';
    card.style.display = 'block';
    return;
  }
  if (summary) {
    summary.textContent = `${assigned.planName || 'Macro plan'} (${assigned.structure?.type || 'macro-based'}) — active target: ${dayLabel}`;
  }
  if (meta) {
    const assignedDate = assigned.assignedAt ? new Date(assigned.assignedAt).toLocaleDateString() : '';
    meta.textContent = assignedDate ? `Assigned ${assignedDate}` : '';
  }
  card.style.display = 'block';
}

// Sets the day-type controls to what the coach's weekly pattern says for
// today, unless the athlete already picked a day type by hand today.
function applyCoachMacroScheduleForToday() {
  const assigned = getAssignedNutritionPlan(currentUser);
  if (!assigned || assigned.source !== 'coach' || !assigned.schedule) return false;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(getMacroDayContextKey()) || 'null'); } catch (_err) { /* ignore */ }
  if (saved && saved.date === getTodayDateString() && saved.dayTypeSetByHand) return false;
  const weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()];
  const type = assigned.schedule[weekday];
  if (!type || !assigned.days?.[type]) return false;
  const trainingToggle = document.getElementById('trainingDayToggle');
  const carbSelect = document.getElementById('carbCycleSelect');
  if (trainingToggle) trainingToggle.checked = type !== 'rest' && type !== 'low';
  const restToggle = document.getElementById('restDayToggle');
  if (restToggle) restToggle.checked = type === 'rest';
  if (carbSelect) carbSelect.value = type === 'high' || type === 'low' ? type : 'normal';
  document.querySelectorAll('.macro-seg-row[data-macro-seg-for="carbCycleSelect"] .macro-seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.val === (carbSelect ? carbSelect.value : 'normal'));
  });
  return true;
}

// Called by client-coaching.js after the coach's plan is stored or cleared.
function onCoachMacroPlanChanged() {
  applyCoachMacroScheduleForToday();
  if (typeof updateMacroUI === 'function') updateMacroUI();
}
window.onCoachMacroPlanChanged = onCoachMacroPlanChanged;

function getMacroDayContextKey() {
  return `macroDayContext_${currentUser || 'guest'}`;
}

// { dayTypeSetByHand: true } when the athlete changed the day type themselves,
// so a coach's weekly pattern doesn't override it for the rest of the day.
function persistMacroDayContext(opts = {}) {
  const hydrationMl = Number(document.getElementById("hydrationMlInput")?.value || 0);
  const sodiumMg = Number(document.getElementById("sodiumMgInput")?.value || 0);
  const digestionNotes = document.getElementById("digestionNotesInput")?.value || "";
  let previous = null;
  try { previous = JSON.parse(localStorage.getItem(getMacroDayContextKey()) || 'null'); } catch (_err) { /* ignore */ }
  const today = getTodayDateString();
  const payload = {
    date: today,
    dayTypeSetByHand: Boolean(opts.dayTypeSetByHand || (previous && previous.date === today && previous.dayTypeSetByHand)),
    ...getMacroCyclingSettings(),
    hydrationMl: hydrationMl > 0 ? hydrationMl : null,
    sodiumMg: sodiumMg > 0 ? sodiumMg : null,
    digestionNotes: digestionNotes.trim(),
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(getMacroDayContextKey(), JSON.stringify(payload));
}

function loadMacroDayContext() {
  try {
    const saved = JSON.parse(localStorage.getItem(getMacroDayContextKey()) || 'null');
    if (!saved || saved.date !== getTodayDateString()) return;
    const carbCycleSelect = document.getElementById("carbCycleSelect");
    if (carbCycleSelect && ['normal', 'high', 'low'].includes(saved.carbCycle)) {
      carbCycleSelect.value = saved.carbCycle;
    }
    const refeedToggle = document.getElementById("refeedDayToggle");
    if (refeedToggle) refeedToggle.checked = Boolean(saved.isRefeedDay);
    const trainingToggle = document.getElementById("trainingDayToggle");
    if (trainingToggle && saved.dayTypeSetByHand && typeof saved.dayType === 'string') {
      trainingToggle.checked = saved.dayType === 'training';
      const restToggle = document.getElementById("restDayToggle");
      if (restToggle) restToggle.checked = saved.dayType === 'rest';
    }
    const hydrationInput = document.getElementById("hydrationMlInput");
    if (hydrationInput && saved.hydrationMl) hydrationInput.value = saved.hydrationMl;
    const sodiumInput = document.getElementById("sodiumMgInput");
    if (sodiumInput && saved.sodiumMg) sodiumInput.value = saved.sodiumMg;
    const digestionInput = document.getElementById("digestionNotesInput");
    if (digestionInput && saved.digestionNotes) digestionInput.value = saved.digestionNotes;
  } catch (_err) {
    // Ignore malformed local context payload.
  }
}

function getBodybuildingMacroTargets(baseTargets) {
  if (!window.macroEngine?.buildBodybuildingDayTargets) {
    return { adjusted: baseTargets, profile: { label: "Base" }, notes: [] };
  }
  return window.macroEngine.buildBodybuildingDayTargets(baseTargets, {
    ...getMacroCyclingSettings(),
    restTargets: getRestDayMacroTargets(),
  });
}

function getAdaptiveMacroTargets() {
  const baseTargets = getMacroTargetValues();
  // A coach plan already sets each day type's numbers, so the automatic
  // high/low/rest-day split would adjust them a second time.
  const daySplit = getAssignedNutritionTargetsForCurrentDay(currentUser)
    ? { adjusted: baseTargets, profile: null, notes: [] }
    : getBodybuildingMacroTargets(baseTargets);
  const splitTargets = daySplit.adjusted || baseTargets;
  const today = getTodayDateString();
  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  const bodyweightLog = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  const fallbackWeightKg = Number(JSON.parse(localStorage.getItem('personalDetails') || 'null')?.weightKg) || 70;
  const latestWeightKg = bodyweightLog.length ? (getEntryWeightKg(bodyweightLog[bodyweightLog.length - 1]) || fallbackWeightKg) : fallbackWeightKg;

  const cardioCalories = window.cardioTab?.computeDailyCardioExpenditure
    ? window.cardioTab.computeDailyCardioExpenditure(log, today, latestWeightKg)
    : getTodayCardioCalories();

  const goal = document.getElementById("macroGoal")?.value || 'maintain';
  const rate = document.getElementById("macroRate")?.value || 'moderate';
  const changeRate = window.weightTab?.computeWeightChangeRate ? window.weightTab.computeWeightChangeRate(bodyweightLog) : { kgPerWeek: 0 };
  const trendSuggestion = window.weightTab?.suggestCalorieAdjustment
    ? window.weightTab.suggestCalorieAdjustment({ kgPerWeek: changeRate.kgPerWeek, goal, rate })
    : { caloriesDelta: 0, reason: '' };

  const cardioAdjusted = window.cardioTab?.applyCardioMacroAdjustment
    ? window.cardioTab.applyCardioMacroAdjustment(splitTargets, cardioCalories)
    : { ...splitTargets, cardioCalories: 0 };

  // The weight-trend suggestion is kept as information only. Applying it
  // silently moved the targets away from what was set with the sliders.
  const weightAdjusted = { ...cardioAdjusted };

  return {
    ...weightAdjusted,
    cardioCalories: cardioAdjusted.cardioCalories || 0,
    weightCaloriesDelta: trendSuggestion.caloriesDelta || 0,
    weightInsight: trendSuggestion.reason || '',
    weightRateKgPerWeek: Number(changeRate.kgPerWeek || 0),
    bodybuildingProfile: daySplit.profile,
    bodybuildingNotes: daySplit.notes || [],
  };
}

// The ± steps and food search land here (the quick-add chips go through
// macro-quick-add.js, which calls logMacroAmounts directly). They used to
// bump an in-memory counter for just that one row: protein/carbs/fat never
// added calories, nothing was saved, and the next updateMacroUI() (or a
// reload) wiped it. Now every change goes into today's saved progress, which
// updateMacroUI() reads, so calories, bars and the pace nudge stay in step.
function getQuickAddStep(type) {
  const inputMap = {
    cal: "qaCals",
    protein: "qaProtein",
    carbs: "qaCarbs",
    fat: "qaFat",
  };
  const defaultSteps = { cal: 100, protein: 10, carbs: 10, fat: 5 };
  const input = document.getElementById(inputMap[type]);
  const parsed = input ? Number(input.value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultSteps[type];
}

function quickAddDelta(type, amount) {
  if (type === "cal") return { cals: amount };
  if (type === "fat") return { fats: amount };
  return { [type]: amount };
}

function addMacro(type) {
  logMacroAmounts(quickAddDelta(type, getQuickAddStep(type)));
}

function subtractMacro(type) {
  logMacroAmounts(quickAddDelta(type, -getQuickAddStep(type)));
}

function getMacroProgressColor(percent) {
  if (percent < 75) return "#4caf50";
  if (percent < 100) return "#ffc107";
  return "#f44336";
}

function updateMacroSummary(data, options = {}) {
  const netCals = options.netCals;
  const summaryMap = {
    cal: "macroSummaryCals",
    protein: "macroSummaryProtein",
    carbs: "macroSummaryCarbs",
    fat: "macroSummaryFat",
  };
  const barMap = {
    cal: "calsBar",
    protein: "proteinBar",
    carbs: "carbBar",
    fat: "fatBar",
  };
  // The visible bar in each Targets row — since the old "Daily Summary"
  // list (which used to be the only thing this over/under-target colour
  // touched) is gone, apply it directly to the row people actually look
  // at instead. Left alone (falls back to its macro colour) while under
  // 75% of target so cal/protein/carbs/fat stay visually distinct.
  const visBarMap = {
    cal: "calsVisBar",
    protein: "proteinVisBar",
    carbs: "carbsVisBar",
    fat: "fatVisBar",
  };
  Object.entries(summaryMap).forEach(([type, summaryId]) => {
    const entry = data[type];
    if (!entry) return;
    const target = Number(entry.target) || 0;
    const value = Number(entry.value) || 0;
    const percent = target > 0 ? (value / target) * 100 : 0;
    const color = getMacroProgressColor(percent);
    const summaryEl = document.getElementById(summaryId);
    if (summaryEl) {
      if (type === "cal" && Number.isFinite(netCals)) {
        summaryEl.textContent = `${value} / ${Math.round(target)} ${entry.unit} (${Math.round(netCals)} net)`;
      } else {
        summaryEl.textContent = `${value} / ${Math.round(target)} ${entry.unit}`;
      }
    }
    const bar = document.getElementById(barMap[type]);
    if (bar) {
      bar.style.accentColor = color;
    }
    const visBar = document.getElementById(visBarMap[type]);
    if (visBar) {
      visBar.style.background = percent >= 100 ? "var(--red-mid)" : percent >= 75 ? "var(--brass-light)" : "";
    }
  });
}

// ── Macro Nudge: pace-aware banner + one-tap favorites ──────────────────

function renderMacroNudge() {
  const container = document.getElementById('macroNudgeContainer');
  if (!container || !currentUser || !window.engagementFeatures) return;

  const progress = loadDailyMacroProgress();
  const targets = getMacroTargetValues();
  const nudge = window.engagementFeatures.getMacroPaceNudge(progress.protein, targets.protein);
  const favorites = window.engagementFeatures.loadMacroFavorites(currentUser);

  const bannerHtml = nudge ? `
    <div class="macro-hero-nudge">
      <svg class="nudge-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg>
      <p>${escapeCoachText(nudge.message)}</p>
    </div>
  ` : '';

  const favHtml = favorites.length ? `
    <div class="macro-section-head"><span class="mx-lbl">Your favorites</span></div>
    <div class="pod macro-fav-pod">
      <div class="macro-fav-list">
        ${favorites.map(f => `
          <div class="macro-fav-item">
            <div>
              <p class="macro-fav-name">${escapeCoachText(f.name)}</p>
              <p class="macro-fav-macros">${f.protein}g protein &middot; ${f.cals} kcal</p>
            </div>
            <div class="macro-fav-add" onclick="addMacroFavorite('${f.id}')" role="button" aria-label="Add ${escapeCoachText(f.name)}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  container.innerHTML = bannerHtml;
  const favContainer = document.getElementById('macroFavoritesContainer');
  if (favContainer) favContainer.innerHTML = favHtml;
}
window.renderMacroNudge = renderMacroNudge;

function addMacroFavorite(favId) {
  if (!currentUser || !window.engagementFeatures) return;
  if (guardMacroDayLocked()) return;
  const favorites = window.engagementFeatures.loadMacroFavorites(currentUser);
  const fav = favorites.find(f => f.id === favId);
  if (!fav) return;

  // Persists to dailyMacroProgress + paints proteinBar/macroProteinProgress
  // etc. directly (renderDailyMacroProgress). Also push into the in-memory
  // macroMeals array so a later updateMacroUI() recomputes from the same
  // total instead of the stale value it loaded at tab-open.
  updateDailyMacroProgress(fav.protein || 0, fav.carbs || 0, fav.fat || 0);
  macroMeals.push({ protein: fav.protein || 0, carbs: fav.carbs || 0, fats: fav.fat || 0 });

  window.showToast?.(`${fav.name} added.`, 'success', 2000);
  renderMacroNudge();
}
window.addMacroFavorite = addMacroFavorite;

// The day the Macros card shows: today (null), or an earlier day the food
// log stepped back to with its day arrows (src/js/food-database.js). `var`
// so updateMacroUI() can run before this line has.
var macroViewDate = null;
function getMacroViewDate() {
  return macroViewDate && macroViewDate < getTodayDateString() ? macroViewDate : null;
}
function setMacroViewDate(iso) {
  const next = /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) && iso < getTodayDateString() ? iso : null;
  if (next === getMacroViewDate()) return;
  macroViewDate = next;
  updateMacroUI();
}
window.getMacroViewDate = getMacroViewDate;
window.setMacroViewDate = setMacroViewDate;

// An earlier day's saved totals from macroHistory, shaped like
// loadDailyMacroProgress().
function loadMacroHistoryDayProgress(date) {
  let history = [];
  try { history = JSON.parse(localStorage.getItem(`macroHistory_${currentUser}`)) || []; } catch (_err) { history = []; }
  const t = (history.find(h => h && h.date === date) || {}).totals || {};
  const out = {
    protein: Number(t.protein) || 0,
    carbs: Number(t.carbs) || 0,
    fats: Number(t.fats ?? t.fat) || 0,
    cals: Number(t.cals) || 0,
  };
  out.calories = macroProgressCalories(out);
  return out;
}

function updateMacroUI() {
  renderAssignedNutritionPlanForAthlete();
  window.activitySyncBridge?.renderTrackerBurn?.();
  // Today's saved intake is the one source of truth: meals, favorites,
  // quick-add and food search all write to it. An earlier day shown from the
  // food log reads that day's saved totals instead.
  const viewDate = getMacroViewDate();
  const progress = viewDate ? loadMacroHistoryDayProgress(viewDate) : loadDailyMacroProgress();
  window.renderQuickAddToday?.();
  const totalProtein = progress.protein;
  const totalCarbs = progress.carbs;
  const totalFats = progress.fats;
  const totalCals = progress.calories;

  const adaptiveTargets = getAdaptiveMacroTargets();
  // Cardio burn is today's; an earlier day doesn't net it off.
  const cardioCals = viewDate ? 0 : (adaptiveTargets.cardioCalories || 0);
  const netCals = Math.max(0, totalCals - cardioCals);
  const dayProfileEl = document.getElementById("macroDayProfileSummary");
  if (dayProfileEl) {
    const notes = Array.isArray(adaptiveTargets.bodybuildingNotes) ? adaptiveTargets.bodybuildingNotes.join(' ') : '';
    dayProfileEl.textContent = adaptiveTargets.bodybuildingProfile?.label
      ? `${adaptiveTargets.bodybuildingProfile.label}. ${notes}`.trim()
      : notes;
  }

  // Update Top Bar Targets and progress
  document.getElementById("macroCalsTarget").textContent = adaptiveTargets.calories;
  document.getElementById("macroProteinTarget").textContent = adaptiveTargets.protein;
  document.getElementById("macroFatTarget").textContent = adaptiveTargets.fat;
  document.getElementById("macroCarbsTarget").textContent = adaptiveTargets.carbs;

  document.getElementById("calsBar").max = adaptiveTargets.calories;
  document.getElementById("proteinBar").max = adaptiveTargets.protein;
  document.getElementById("fatBar").max = adaptiveTargets.fat;
  document.getElementById("carbBar").max = adaptiveTargets.carbs;

  document.getElementById("calsBar").value = netCals;
  document.getElementById("proteinBar").value = totalProtein;
  document.getElementById("fatBar").value = totalFats;
  document.getElementById("carbBar").value = totalCarbs;

  document.getElementById("macroCalsProgress").textContent = totalCals;
  document.getElementById("macroCalsNet").textContent = netCals;
  document.getElementById("macroProteinProgress").textContent = totalProtein;
  document.getElementById("macroFatProgress").textContent = totalFats;
  document.getElementById("macroCarbsProgress").textContent = totalCarbs;

  // Update textual summary (optional)
  const macroTotalCalsEl = document.getElementById("macroTotalCals");
  if (!macroTotalCalsEl) {
    console.warn("Macro settings UI not available: missing #macroTotalCals.");
    return;
  }
  // #calTarget is a plain number in every other writer (the static markup
  // is "<macroTotalCals> / <calTarget> kcal") — writing a
  // compound "X / Y kcal" string into just macroTotalCals, as this used to,
  // produced "Total Calories: 1450 / 2400 kcal / 2400 kcal".
  // This is the Adjust card's total: the calories of the macros on its
  // sliders, not what was eaten today (writing today's eaten calories here
  // showed "0 / 2350 kcal" right after saving new targets).
  const _sl = id => Number(document.getElementById(id)?.value) || 0;
  const sliderCals = document.getElementById("proteinSlider")
    ? _sl("proteinSlider") * 4 + _sl("fatSlider") * 9 + _sl("carbSlider") * 4
    : totalCals;
  macroTotalCalsEl.textContent = sliderCals;
  const calTargetEl = document.getElementById("calTarget");
  if (calTargetEl) calTargetEl.textContent = adaptiveTargets.calories;
  updateMacroSummary(
    {
      cal: { value: totalCals, target: adaptiveTargets.calories, unit: "kcal" },
      protein: { value: totalProtein, target: adaptiveTargets.protein, unit: "g" },
      carbs: { value: totalCarbs, target: adaptiveTargets.carbs, unit: "g" },
      fat: { value: totalFats, target: adaptiveTargets.fat, unit: "g" },
    },
    { netCals }
  );

  // Today's targets as they stand, so the day keeps them in macroHistory
  // when it rolls over (rolloverMacroDay): the weekly budget adds up each
  // day's own target, not today's for every day.
  if (!viewDate && currentUser) {
    try {
      localStorage.setItem("dailyMacroTargetSnap", JSON.stringify({
        user: currentUser,
        date: getTodayDateString(),
        calories: Number(adaptiveTargets.calories) || 0,
        protein: Number(adaptiveTargets.protein) || 0,
        carbs: Number(adaptiveTargets.carbs) || 0,
        fat: Number(adaptiveTargets.fat) || 0,
      }));
    } catch (_err) { /* storage full or blocked */ }
  }
  window.renderWeeklyMacroBudget?.();

  // The pace nudge is about today; an earlier day has none.
  if (viewDate) {
    const nudgeEl = document.getElementById('macroNudgeContainer');
    if (nudgeEl) nudgeEl.innerHTML = '';
  } else {
    renderMacroNudge();
  }
  renderMacroDayActions();

  const hydrationInput = document.getElementById("hydrationMlInput");
  const sodiumInput = document.getElementById("sodiumMgInput");
  const hydrationSummary = document.getElementById("hydrationSodiumSummary");
  if (window.macroEngine?.estimateHydrationAndSodiumTargets && hydrationSummary) {
    let personalDetails = null;
    try {
      personalDetails = JSON.parse(localStorage.getItem('personalDetails') || 'null');
    } catch (_err) {
      personalDetails = null;
    }
    const hydrationSuggestion = window.macroEngine.estimateHydrationAndSodiumTargets({
      weightKg: Number(personalDetails?.weightKg || 0),
      ...getMacroCyclingSettings(),
    });
    if (hydrationInput && !hydrationInput.value) hydrationInput.value = hydrationSuggestion.hydrationMl;
    if (sodiumInput && !sodiumInput.value) sodiumInput.value = hydrationSuggestion.sodiumMg;
    hydrationSummary.textContent = `Suggested baseline: ${hydrationSuggestion.hydrationMl} ml water · ${hydrationSuggestion.sodiumMg} mg sodium.`;
  }

  try {
    if (!viewDate && window.dailyMissionEngine?.syncMissionFromMacroProgress) {
      window.dailyMissionEngine.syncMissionFromMacroProgress({
        date: getTodayDateString(),
        value: {
          calories: totalCals,
          protein: totalProtein,
          carbs: totalCarbs,
          fat: totalFats
        },
        targets: {
          calories: adaptiveTargets.calories,
          protein: adaptiveTargets.protein,
          carbs: adaptiveTargets.carbs,
          fat: adaptiveTargets.fat
        }
      }, currentUser);
    }
  } catch (missionErr) {
    console.warn('Daily mission macro sync failed.', missionErr);
  }
}


function generateMacroTargets() {
  const weight = +document.getElementById("bodyWeight").value;
  const multiplier = +document.getElementById("activityLevel").value;

  if (!weight || !multiplier) return alert("Please enter your weight and activity level.");

  const tdee = weight * multiplier;

  const proteinMin = (0.78 * weight).toFixed(1);
  const proteinMax = (2.0 * weight).toFixed(1);

  const fatMin = (0.3 * weight).toFixed(1);
  const fatMax = (0.6 * weight).toFixed(1);

  const carbMin = (1.5 * weight).toFixed(1);
  const carbMax = (3.0 * weight).toFixed(1);

  document.getElementById("macroTargetsResult").innerHTML = `
    <h4>Estimated Daily Targets</h4>
    <p><strong>Calories (TDEE):</strong> ~${tdee} kcal</p>
    <p><strong>Protein:</strong> ${proteinMin}–${proteinMax}g</p>
    <p><strong>Fat:</strong> ${fatMin}–${fatMax}g</p>
    <p><strong>Carbs:</strong> ${carbMin}–${carbMax}g</p>
  `;
  
  // Autofill the target input boxes and show them
document.getElementById("editableMacroTargets").style.display = 'block';
document.getElementById("targetCalories").value = Math.round(tdee);
document.getElementById("targetProtein").value = proteinMax;
document.getElementById("targetFat").value = fatMax;
document.getElementById("targetCarbs").value = carbMax;
}

function saveMacroTargets() {
  const targets = {
    calories: +document.getElementById("targetCalories").value,
    protein: +document.getElementById("targetProtein").value,
    fat: +document.getElementById("targetFat").value,
    carbs: +document.getElementById("targetCarbs").value,
  };

  saveMacroTargetsToTop(targets);
  renderMacroTargets(); // optional: live refresh UI
  saveMacroTargetsToBackend(currentUser, targets, { silent: true }).then(ok => {
    window.showToast?.(ok ? "Targets saved!" : "Saved on this device, but syncing to your account failed.", ok ? 'success' : 'error');
  });
}



function adjustMacros(changedId) {
  const KCS = { proteinSlider: 4, fatSlider: 9, carbSlider: 4 };
  const allIds = ['proteinSlider', 'fatSlider', 'carbSlider'];

  const els = {};
  for (const id of allIds) {
    els[id] = document.getElementById(id);
    if (!els[id]) return;
  }

  // Called with no specific slider — e.g. right after calculateMacroTargets()
  // has just set all three sliders' min/max/value programmatically (a preset
  // was picked). There's nothing to redistribute from, so just refresh the
  // on-screen numbers instead of falling through to code that assumes
  // `changedId` names one of the three sliders above.
  if (!KCS[changedId]) {
    _updateSliderDisplay();
    return;
  }

  const limit = macroRanges?.tdee || 0;

  // No specific slider changed (e.g. called after a preset pick or a custom-calorie
  // apply) — nothing to clamp/scale against, just resync each slider's max/value
  // against the current macroRanges/targets and refresh the display.
  if (!allIds.includes(changedId)) {
    allIds.forEach(id => {
      const el = els[id];
      const kc = KCS[id];
      const othersCals = allIds
        .filter(otherId => otherId !== id)
        .reduce((sum, otherId) => sum + Number(els[otherId].value) * KCS[otherId], 0);
      const maxGrams = Math.floor(Math.max(0, limit - othersCals) / kc);
      el.max = maxGrams;
      if (Number(el.value) > maxGrams) el.value = maxGrams;
    });
    _updateSliderDisplay();
    return;
  }

  const changedEl = els[changedId];
  const changedKc = KCS[changedId];

  // 1. Clamp the active slider itself if it alone exceeds the full budget
  if (limit > 0 && Number(changedEl.value) * changedKc > limit) {
    changedEl.value = Math.floor(limit / changedKc);
  }

  const changedCals = Number(changedEl.value) * changedKc;
  const remaining = Math.max(0, limit - changedCals);

  // 2. The other two sliders share 'remaining' calories
  const others = allIds
    .filter(id => id !== changedId)
    .map(id => ({ id, el: els[id], kc: KCS[id] }));

  const otherTotal = others.reduce((sum, s) => sum + Number(s.el.value) * s.kc, 0);

  // 3. If others exceed remaining, scale them proportionally (never touch changed slider)
  if (limit > 0 && otherTotal > remaining) {
    const scale = otherTotal > 0 ? remaining / otherTotal : 0;
    others.forEach(s => {
      s.el.value = Math.floor(Number(s.el.value) * scale);
    });
  }

  // 4. Update .max on each slider so they can't be dragged over-budget.
  //    Pure caloric constraint only — no physio cap (macroRanges.max is just the saved target, not a hard limit).
  others.forEach((s, i) => {
    const sibling = others[1 - i];
    const siblingCals = Number(sibling.el.value) * sibling.kc;
    const maxGrams = Math.floor(Math.max(0, remaining - siblingCals) / s.kc);
    s.el.max = maxGrams;
    if (Number(s.el.value) > maxGrams) s.el.value = maxGrams;
  });

  // Also update the changed slider's max to the budget remaining after the others
  const otherFinalCals = others.reduce((sum, s) => sum + Number(s.el.value) * s.kc, 0);
  changedEl.max = Math.floor(Math.max(0, limit - otherFinalCals) / changedKc);

  _updateSliderDisplay();
}



  
function renderMacroTargets(options = {}) {
  const { useFallback = false } = options;
  let saved = normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroTargets_${currentUser}`)));
  if (!saved && useFallback) {
    saved = normalizeMacroTargets(loadMacroTargetsFromLocal());
    if (saved && currentUser) {
      localStorage.setItem(`macroTargets_${currentUser}`, JSON.stringify(saved));
    }
  }
  if (!saved) return;
  renderAssignedNutritionPlanForAthlete();

  // The headline numbers follow today's coach target when there is one; the
  // sliders below stay on the athlete's own saved targets.
  const shown = getAssignedNutritionTargetsForCurrentDay(currentUser) || saved;
  document.getElementById("macroProteinTarget").textContent = shown.protein;
  document.getElementById("macroFatTarget").textContent = shown.fat;
  document.getElementById("macroCarbsTarget").textContent = shown.carbs;
  document.getElementById("macroCalsTarget").textContent = shown.calories;
  const calTargetEl = document.getElementById("calTarget");
  if (calTargetEl) calTargetEl.textContent = shown.calories;

  document.getElementById("macroProteinProgress").textContent = 0;
  document.getElementById("macroFatProgress").textContent = 0;
  document.getElementById("macroCarbsProgress").textContent = 0;
  document.getElementById("macroCalsProgress").textContent = 0;

  document.getElementById("proteinBar").value = 0;
  document.getElementById("fatBar").value = 0;
  document.getElementById("carbBar").value = 0;
  document.getElementById("calsBar").value = 0;

  // Always set up sliders from saved targets with 1.5× headroom so the user can adjust above targets
  loadMacroEditSliders(macroEditDay === 'rest' ? getRestEditTargets(saved) : saved);
}

// Which day's targets the Adjust Macros sliders edit: 'training' (the
// saved targets) or 'rest' (macroRestTargets_<user>, synced by cloud-sync.js).
var macroEditDay = 'training';

function getRestDayMacroTargets() {
  try {
    const rest = normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroRestTargets_${currentUser || ''}`)));
    return rest && (rest.protein || rest.carbs || rest.fat) ? rest : null;
  } catch (_err) {
    return null;
  }
}

// Until rest-day macros are saved, the Rest day editor starts from the
// training-day ones.
function getRestEditTargets(saved) {
  return getRestDayMacroTargets() || saved || normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroTargets_${currentUser}`)));
}

function renderMacroEditDay() {
  document.querySelectorAll('#macroEditDaySegRow .macro-seg-btn').forEach((btn) => {
    const on = btn.dataset.val === macroEditDay;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const hasRest = Boolean(getRestDayMacroTargets());
  const hint = document.getElementById('macroEditDayHint');
  if (hint) {
    hint.textContent = macroEditDay === 'rest'
      ? (hasRest
        ? 'Your rest-day macros, used when Training day is off (or Rest day is on). Low and High carb days adjust these.'
        : 'Starts from your training-day macros. Change them and save to set your rest-day macros.')
      : (hasRest
        ? 'Your training-day macros, used when the Training day chip is on. Low and High carb days adjust these.'
        : "Your training-day macros. Set rest-day macros too and the Training day and Rest day chips switch between them; Low and High carb days adjust that day's own numbers.");
  }
  const clearBtn = document.getElementById('macroRestClearBtn');
  if (clearBtn) clearBtn.hidden = !(macroEditDay === 'rest' && hasRest);
}

function setMacroEditDay(day) {
  macroEditDay = day === 'rest' ? 'rest' : 'training';
  const saved = normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroTargets_${currentUser}`)));
  const targets = macroEditDay === 'rest' ? getRestEditTargets(saved) : saved;
  if (targets) loadMacroEditSliders(targets);
  renderMacroEditDay();
}

function clearRestDayMacros() {
  localStorage.removeItem(`macroRestTargets_${currentUser}`);
  setMacroEditDay('rest');
  updateMacroUI();
  window.showToast?.('Rest days now use your training-day macros', 'success');
}

function loadMacroEditSliders(saved) {
  if (!saved) return;
  renderMacroEditDay();
  const _pHead = Math.round(saved.protein * 1.5);
  const _fHead = Math.round(saved.fat * 1.5);
  const _cHead = Math.round(saved.carbs * 1.5);
  macroRanges = {
    protein: { min: 0, max: _pHead },
    fat:     { min: 0, max: _fHead },
    carbs:   { min: 0, max: _cHead },
    tdee:    saved.calories
  };
  const _pS = document.getElementById("proteinSlider");
  const _fS = document.getElementById("fatSlider");
  const _cS = document.getElementById("carbSlider");
  if (_pS && _fS && _cS) {
    _pS.min = 0; _pS.max = _pHead; _pS.value = saved.protein;
    _fS.min = 0; _fS.max = _fHead; _fS.value = saved.fat;
    _cS.min = 0; _cS.max = _cHead; _cS.value = saved.carbs;
    updateSliderMacros();
  }
}



function _updateSliderDisplay() {
  const p = +document.getElementById("proteinSlider").value;
  const f = +document.getElementById("fatSlider").value;
  const c = +document.getElementById("carbSlider").value;
  const totalCals = p * 4 + f * 9 + c * 4;
  const limit = macroRanges?.tdee || 0;
  const pEl = document.getElementById("proteinVal");
  const fEl = document.getElementById("fatVal");
  const cEl = document.getElementById("carbVal");
  const tEl = document.getElementById("macroTotalCals");
  const calTargetEl = document.getElementById("calTarget");
  // The values are number boxes you can type in (typeMacro); leave the one
  // being typed in alone so the cursor doesn't jump.
  const show = (el, v) => {
    if (!el) return;
    if (el.tagName === 'INPUT') { if (document.activeElement !== el) el.value = v; } else el.textContent = v;
  };
  show(pEl, p);
  show(fEl, f);
  show(cEl, c);
  // #calTarget is a plain number everywhere else — the static markup already
  // supplies "<macroTotalCals> / <calTarget> kcal" around
  // these two spans, so writing a combined "X / Y kcal" string into just
  // macroTotalCals doubled up the unit ("... / 2400 kcal / 2400 kcal").
  if (tEl) tEl.textContent = totalCals;
  if (calTargetEl) calTargetEl.textContent = limit;
}

// A macro typed into its number box (Adjust tab). Unlike dragging, typing
// doesn't take grams from the other macros: it sets this macro, and the
// calories become 4 × protein + 9 × fat + 4 × carbs. Dragging afterwards
// trades between the macros at that new calorie total.
function typeMacro(sliderId) {
  const boxes = { proteinSlider: 'proteinVal', fatSlider: 'fatVal', carbSlider: 'carbVal' };
  const slider = document.getElementById(sliderId);
  const box = document.getElementById(boxes[sliderId]);
  if (!slider || !box) return;
  if (box.value === '') return; // still typing; keep the last value
  const grams = Math.round(Number(box.value));
  if (!Number.isFinite(grams) || grams < 0) return;
  const v = Math.min(grams, 1500);
  if (v > Number(slider.max)) slider.max = v;
  slider.value = v;
  const total = ['proteinSlider', 'fatSlider', 'carbSlider']
    .reduce((sum, id) => sum + Number(document.getElementById(id).value) * (id === 'fatSlider' ? 9 : 4), 0);
  macroRanges = { ...(macroRanges || {}), tdee: total };
  _updateSliderDisplay();
}
  
function saveSliderMacros() {
    const p = Number(document.getElementById("proteinSlider").value);
    const f = Number(document.getElementById("fatSlider").value);
    const c = Number(document.getElementById("carbSlider").value);
    const calTotal = p*4 + f*9 + c*4;
      const target = { calories: calTotal, protein: p, fat: f, carbs: c };
      if (macroEditDay === 'rest') {
        // Rest-day targets sync with the rest of the device data
        // (cloud-sync.js macroRestTargets); the account's targets stay the
        // training day's.
        localStorage.setItem(`macroRestTargets_${currentUser}`, JSON.stringify({ ...target, updatedAt: new Date().toISOString() }));
        renderMacroEditDay();
        updateMacroUI();
        window.showToast?.("Rest-day macros saved!", 'success');
        return;
      }
      // Save on the device first so the targets stick even if the request
      // fails, then only report success once the server accepted them.
      saveMacroTargetsToTop(target);
      updateMacroUI();
      saveMacroTargetsToBackend(currentUser, target, { silent: true }).then(ok => {
        if (ok) window.showToast?.("Macro targets saved!", 'success');
        else window.showToast?.("Saved on this device, but syncing to your account failed.", 'error');
      });
  }


function updateSliderMacros() {
  _updateSliderDisplay();
}


// Resolves true only when the server accepted the targets.
async function saveMacroTargetsToBackend(username, target, { silent = false } = {}) {
  if (!username) return false;
  try {
    const r = await fetch(`${window.SERVER_URL}/macrotargets`, {
      method: "POST",
      headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        calories: target.calories,
        protein:  target.protein,
        fat:      target.fat,
        carbs:    target.carbs
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.success === false) {
      console.error("Macro targets save error:", d);
      if (!silent) alert(`Could not save macros: ${d.error?.message || "unknown"}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(err);
    if (!silent) alert("Network error saving macros.");
    return false;
  }
}

  
function saveMacroTargetsToTop(target) {
    localStorage.setItem(`macroTargets_${currentUser}`, JSON.stringify(target));
    macroEditDay = 'training';
    renderMacroEditDay();
    // Keep the in-memory fallback in step with what was just saved.
    macroTargetCalories = Number(target.calories) || 0;
    macroTargetProtein  = Number(target.protein) || 0;
    macroTargetFat      = Number(target.fat) || 0;
    macroTargetCarbs    = Number(target.carbs) || 0;
    // The athlete's own targets are saved either way, but while a coach plan
    // is active the screen shows today's coach target instead.
    const coachDay = getAssignedNutritionTargetsForCurrentDay(currentUser);
    if (coachDay) target = coachDay;
    document.getElementById("macroCalsTarget").textContent    = target.calories;
    document.getElementById("macroProteinTarget").textContent = target.protein;
    document.getElementById("macroFatTarget").textContent     = target.fat;
    document.getElementById("macroCarbsTarget").textContent   = target.carbs;
    // Also update the progress bars' .max — the calorie/macro rings on the
    // Targets tab (archetype-features.js's syncMacroRings, polling every
    // 300ms) read straight off calsBar/proteinBar/fatBar/carbBar's max/value
    // and otherwise stay at their pre-preset fill until something unrelated
    // (e.g. a quick-add) happens to call updateMacroUI() and update these.
    const calsBarEl = document.getElementById("calsBar");
    if (calsBarEl) calsBarEl.max = target.calories;
    const proteinBarEl = document.getElementById("proteinBar");
    if (proteinBarEl) proteinBarEl.max = target.protein;
    const fatBarEl = document.getElementById("fatBar");
    if (fatBarEl) fatBarEl.max = target.fat;
    const carbBarEl = document.getElementById("carbBar");
    if (carbBarEl) carbBarEl.max = target.carbs;
    // also reflect in the adjust section
    const calTargetEl = document.getElementById("calTarget");
    if (calTargetEl) calTargetEl.textContent = target.calories;
    macroRanges = {
      protein: { min: 0, max: Math.round(target.protein * 1.5) },
      fat:     { min: 0, max: Math.round(target.fat * 1.5) },
      carbs:   { min: 0, max: Math.round(target.carbs * 1.5) },
      tdee:    target.calories
    };
  }

function renderMacroSlots() {
    const saved = getMacroTargetValues();
    if (!saved?.calories) return;
    document.getElementById("macroCalsTarget").textContent    = saved.calories;
    document.getElementById("macroProteinTarget").textContent = saved.protein;
    document.getElementById("macroFatTarget").textContent     = saved.fat;
    document.getElementById("macroCarbsTarget").textContent   = saved.carbs;
    document.getElementById("calsBar").max   = saved.calories;
    document.getElementById("proteinBar").max= saved.protein;
    document.getElementById("fatBar").max    = saved.fat;
    document.getElementById("carbBar").max   = saved.carbs;
    const calTargetEl = document.getElementById("calTarget");
    if (calTargetEl) calTargetEl.textContent = saved.calories;
    macroRanges = {
      protein: { min: 0, max: Math.round(saved.protein * 1.5) },
      fat:     { min: 0, max: Math.round(saved.fat * 1.5) },
      carbs:   { min: 0, max: Math.round(saved.carbs * 1.5) },
      tdee:    saved.calories
    };
  }

  
function applyCustomCalories() {
  const input = document.getElementById("customCalories");
  const customCal = +input.value;

  if (!customCal || customCal < 800) {
    alert("Please enter a valid calorie value (e.g. 2800)");
    return;
  }

  macroTargetCalories = customCal;

  // Allocate 30% Protein, 25% Fat, 45% Carbs
  const protein = Math.round((customCal * 0.3) / 4);
  const fat     = Math.round((customCal * 0.25) / 9);
  const carbs   = Math.round((customCal * 0.45) / 4);

  macroTargetProtein = protein;
  macroTargetFat     = fat;
  macroTargetCarbs   = carbs;

  if (currentUser) {
    const customTargets = { calories: customCal, protein, fat, carbs };
    saveMacroTargetsToTop(customTargets);
    saveMacroTargetsToBackend(currentUser, customTargets, { silent: true });
  }

  macroRanges = {
    protein: { min: 0, max: Math.round(protein * 1.2) },
    fat:     { min: 0, max: Math.round(fat * 1.2) },
    carbs:   { min: 0, max: Math.round(carbs * 1.2) },
    tdee:    customCal
  };

  // Set slider values
  document.getElementById("proteinSlider").value = 0;
  document.getElementById("fatSlider").value = 0;
  document.getElementById("carbSlider").value = 0;

  // Set slider bounds (slightly above target for flexibility)
  document.getElementById("proteinSlider").max = Math.round(protein * 1.2);
  document.getElementById("fatSlider").max = Math.round(fat * 1.2);
  document.getElementById("carbSlider").max = Math.round(carbs * 1.2);

  const calTargetEl = document.getElementById("calTarget");
  if (calTargetEl) calTargetEl.textContent = customCal;

  updateMacroUI();
  adjustMacros();
}

 function toggleMacroAdjust() {
  const section = document.getElementById("adjustMacroSection");
  const btn = document.getElementById("adjustToggleBtn");

  if (section.style.display === "none") {
    section.style.display = "block";
    btn.textContent = "▼ Adjust Macros";
  } else {
    section.style.display = "none";
    btn.textContent = "▶ Adjust Macros";
  }
}

// The app's day (YYYY-MM-DD) in the lifter's own time zone (src/js/app-time.js).
// It used to be toISOString()'s UTC date, so food logged before 10am in
// Sydney, or after 7pm in New York, landed on the wrong day.
function getTodayDateString() {
  if (typeof window !== 'undefined' && window.AppTime) return window.AppTime.today();
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Today's intake. `cals` is calories logged on their own ("+250 kcal"), on
// top of what protein/carbs/fat add up to; `calories` is the day's total.
function macroProgressCalories(progress) {
  const p = progress || {};
  const fromMacros = (Number(p.protein) || 0) * 4 + (Number(p.carbs) || 0) * 4 + (Number(p.fats) || 0) * 9;
  return Math.max(0, Math.round(fromMacros + (Number(p.cals) || 0)));
}

function emptyMacroProgress() {
  return { protein: 0, carbs: 0, fats: 0, cals: 0, calories: 0 };
}

function loadDailyMacroProgress() {
  const today = getTodayDateString();
  const savedDate = localStorage.getItem("dailyMacroDate");
  if (savedDate !== today) {
    // New day: archive the last one, then start empty. Before sign-in there's
    // no account to archive under, so leave storage alone until there is.
    rolloverMacroDay();
    return emptyMacroProgress();
  }

  let progress = null;
  try {
    progress = JSON.parse(localStorage.getItem("dailyMacroProgress"));
  } catch (_err) {
    progress = null;
  }
  if (!progress || typeof progress !== "object") return emptyMacroProgress();
  const out = {
    protein: Number(progress.protein) || 0,
    carbs: Number(progress.carbs) || 0,
    fats: Number(progress.fats ?? progress.fat) || 0,
    cals: Number(progress.cals) || 0,
  };
  out.calories = macroProgressCalories(out);
  return out;
}

function getTodayCardioCalories() {
  if (!currentUser) return 0;
  const today = getTodayDateString();
  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  const bodyweightLog = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  const fallbackWeightKg = Number(JSON.parse(localStorage.getItem('personalDetails') || 'null')?.weightKg) || 70;
  const latestWeightKg = bodyweightLog.length ? (getEntryWeightKg(bodyweightLog[bodyweightLog.length - 1]) || fallbackWeightKg) : fallbackWeightKg;

  if (window.cardioTab?.computeDailyCardioExpenditure) {
    return window.cardioTab.computeDailyCardioExpenditure(log, today, latestWeightKg);
  }

  return log.filter(e => e.date === today)
            .reduce((sum, e) => sum + (parseFloat(e.calories) || 0), 0);
}

function getCardioMinutesForDate(date) {
  if (!currentUser) return 0;
  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  return log.filter(e => e.date === date)
            .reduce((sum, e) => sum + (parseFloat(e.duration) || 0), 0);
}

function saveDailyMacroProgress(protein, carbs, fats, cals) {
  const today = getTodayDateString();
  if (cals === undefined) cals = loadDailyMacroProgress().cals;
  const progress = { protein, carbs, fats, cals: Number(cals) || 0 };
  progress.calories = macroProgressCalories(progress);
  localStorage.setItem("dailyMacroDate", today);
  localStorage.setItem("dailyMacroProgress", JSON.stringify(progress));
  return progress;
}

// ── Day completion ──
// "Mark complete" locks today's log; every logging path checks
// guardMacroDayLocked() first. The stored date makes the lock lapse on its
// own the next day.
function macroDayCompleteKey() {
  return `macroDayComplete_${currentUser || ""}`;
}

function isMacroDayComplete(date = getTodayDateString()) {
  return !!currentUser && localStorage.getItem(macroDayCompleteKey()) === date;
}

function guardMacroDayLocked() {
  if (!isMacroDayComplete()) return false;
  window.showToast?.("Today is marked complete. Reopen it to make changes.", "warn");
  return true;
}
window.isMacroDayComplete = isMacroDayComplete;
window.guardMacroDayLocked = guardMacroDayLocked;

function toggleMacroDayComplete() {
  if (!currentUser) return;
  if (isMacroDayComplete()) {
    if (!confirm("Reopen today's log so you can change it?")) return;
    // Written as "" rather than removed: cloud sync skips a missing key
    // (never reads it as a delete), so a removal wouldn't reopen the day
    // on the account's other devices.
    localStorage.setItem(macroDayCompleteKey(), "");
    window.showToast?.("Day reopened.", "success");
  } else {
    // Coach meals still in today's log count as eaten (src/js/coach-meals.js).
    window.CoachMeals?.confirmAll?.();
    localStorage.setItem(macroDayCompleteKey(), getTodayDateString());
    window.showToast?.("Day marked complete.", "success");
  }
  updateMacroUI();
}
window.toggleMacroDayComplete = toggleMacroDayComplete;

// ── Copy previous day ──
// The most recent day before today that has anything logged.
function getPreviousMacroDay() {
  const today = getTodayDateString();
  let history = [];
  try { history = JSON.parse(localStorage.getItem(`macroHistory_${currentUser}`)) || []; } catch (_err) { history = []; }
  return history
    .filter(h => h && h.date && h.date < today && macroProgressCalories(h.totals || {}) > 0)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
}

function describeMacroDay(date) {
  const t = new Date();
  const y = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;
  if (date === yesterday) return "yesterday";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  if (!m) return date;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    .toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function copyPreviousMacroDay() {
  if (!currentUser || guardMacroDayLocked()) return;
  const previous = getPreviousMacroDay();
  if (!previous) {
    window.showToast?.("No earlier day to copy yet.", "warn");
    return;
  }
  const label = describeMacroDay(previous.date);
  const current = loadDailyMacroProgress();
  if (current.calories > 0 && !confirm(`Replace today's log with ${label}'s?`)) return;

  const t = previous.totals || {};
  saveDailyMacroProgress(
    Number(t.protein) || 0,
    Number(t.carbs) || 0,
    Number(t.fats ?? t.fat) || 0,
    Number(t.cals) || 0
  );
  const meals = Array.isArray(previous.meals) ? previous.meals : [];
  localStorage.setItem("dailyMacroMeals", JSON.stringify(meals));
  // Today's totals were replaced, so the quick-add list no longer adds up.
  window.clearQuickAdds?.();
  updateMacroUI();
  window.showToast?.(`Copied ${label}'s log.`, "success");
}
window.copyPreviousMacroDay = copyPreviousMacroDay;

// Shows the copy/complete row's current state and locks the logging UI.
function renderMacroDayActions() {
  const complete = isMacroDayComplete();
  const view = document.getElementById("macrosTargetsView");
  if (view) view.classList.toggle("is-day-complete", complete);
  const badge = document.getElementById("macroDayCompleteBadge");
  if (badge) badge.hidden = !complete;

  const completeBtn = document.getElementById("macroDayCompleteBtn");
  if (completeBtn) {
    completeBtn.classList.toggle("is-complete", complete);
    completeBtn.setAttribute("aria-pressed", complete ? "true" : "false");
    const text = completeBtn.querySelector("[data-label]");
    if (text) text.textContent = complete ? "Reopen day" : "Mark complete";
  }
  const copyBtn = document.getElementById("macroCopyDayBtn");
  if (copyBtn) {
    const previous = currentUser ? getPreviousMacroDay() : null;
    copyBtn.disabled = complete || !previous;
    const text = copyBtn.querySelector("[data-label]");
    if (text) text.textContent = previous ? `Copy ${describeMacroDay(previous.date)}` : "Copy previous day";
  }
}

// Adds (or with negative numbers, removes) amounts from today's saved intake
// and refreshes the Macros tab. Nothing drops below zero.
function logMacroAmounts({ protein = 0, carbs = 0, fats = 0, cals = 0 } = {}) {
  if (guardMacroDayLocked()) return null;
  const current = loadDailyMacroProgress();
  const round1 = (n) => Math.round(n * 10) / 10;
  const next = {
    protein: Math.max(0, round1(current.protein + (Number(protein) || 0))),
    carbs: Math.max(0, round1(current.carbs + (Number(carbs) || 0))),
    fats: Math.max(0, round1(current.fats + (Number(fats) || 0))),
  };
  const fromMacros = next.protein * 4 + next.carbs * 4 + next.fats * 9;
  // Direct calories can go negative to trim a rounded-up food entry, but
  // never below what the macros alone add up to.
  next.cals = Math.max(-fromMacros, Math.round(current.cals + (Number(cals) || 0)));
  const saved = saveDailyMacroProgress(next.protein, next.carbs, next.fats, next.cals);
  updateMacroUI();
  return saved;
}
window.logMacroAmounts = logMacroAmounts;

// The same for an earlier day, filled in afterwards from the food log
// (src/js/food-database.js): adds the amounts to that day's saved totals in
// macroHistory, which the weekly review, recap and coach read. Today goes
// to logMacroAmounts.
function adjustMacroHistoryDay(date, { protein = 0, carbs = 0, fats = 0, cals = 0 } = {}) {
  if (!currentUser || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  if (date >= getTodayDateString()) return logMacroAmounts({ protein, carbs, fats, cals });
  // Archive the last open day first, so it can't overwrite this change later.
  rolloverMacroDay();
  const key = `macroHistory_${currentUser}`;
  let history = [];
  try { history = JSON.parse(localStorage.getItem(key)) || []; } catch (_err) { history = []; }
  const prev = history.find(h => h && h.date === date) || { date, meals: [], totals: {} };
  const t = prev.totals || {};
  const round1 = (n) => Math.round(n * 10) / 10;
  const next = {
    protein: Math.max(0, round1((Number(t.protein) || 0) + (Number(protein) || 0))),
    carbs: Math.max(0, round1((Number(t.carbs) || 0) + (Number(carbs) || 0))),
    fats: Math.max(0, round1((Number(t.fats ?? t.fat) || 0) + (Number(fats) || 0))),
  };
  const fromMacros = next.protein * 4 + next.carbs * 4 + next.fats * 9;
  next.cals = Math.max(-fromMacros, Math.round((Number(t.cals) || 0) + (Number(cals) || 0)));
  next.calories = macroProgressCalories(next);
  const { date: _d, meals, totals: _t, ...extra } = prev;
  addMacroHistoryEntry(date, Array.isArray(meals) ? meals : [], next, extra);

  // The weigh-in of that day carries the day's calories (see rolloverMacroDay).
  const wKey = `bodyweightLog_${currentUser}`;
  let wLog = [];
  try { wLog = JSON.parse(localStorage.getItem(wKey)) || []; } catch (_err) { wLog = []; }
  const wEntry = wLog.find(e => e && e.date === date);
  if (wEntry) {
    wEntry.calories = next.calories;
    localStorage.setItem(wKey, JSON.stringify(wLog));
  }
  // The Macros card is showing this day: refresh it.
  if (getMacroViewDate() === date) updateMacroUI();
  return next;
}
window.adjustMacroHistoryDay = adjustMacroHistoryDay;

function renderDailyMacroProgress() {
  const progress = loadDailyMacroProgress();

  const totalCals = progress.calories;

  document.getElementById("proteinBar").value = progress.protein;
  document.getElementById("macroProteinProgress").textContent = progress.protein;

  document.getElementById("carbBar").value = progress.carbs;
  document.getElementById("macroCarbsProgress").textContent = progress.carbs;

  document.getElementById("fatBar").value = progress.fats;
  document.getElementById("macroFatProgress").textContent = progress.fats;

  document.getElementById("calsBar").value = totalCals;
  document.getElementById("macroCalsProgress").textContent = totalCals;

  if (window.updateWeeklyTrend) {
    window.updateWeeklyTrend(progress);
  }
}

// Call this when a meal is added or macros change:
function updateDailyMacroProgress(protein, carbs, fats) {
  if (guardMacroDayLocked()) return;
  const current = loadDailyMacroProgress();
  const newProtein = current.protein + protein;
  const newCarbs = current.carbs + carbs;
  const newFats = current.fats + fats;

  saveDailyMacroProgress(newProtein, newCarbs, newFats, current.cals);
  renderDailyMacroProgress();
}

function loadAndRenderDailyProgress() {
  const progress = loadDailyMacroProgress();
  // Update macroMeals to match progress so your app state is consistent
  macroMeals = [{ protein: progress.protein, carbs: progress.carbs, fats: progress.fats }];

  // Update UI accordingly
  updateMacroUI();
}

// Call on page/app start
loadAndRenderDailyProgress();
loadMacroDayContext();
if (applyCoachMacroScheduleForToday()) updateMacroUI();

["carbCycleSelect", "refeedDayToggle", "hydrationMlInput", "sodiumMgInput", "digestionNotesInput", "trainingDayToggle", "restDayToggle"].forEach((id) => {
  const node = document.getElementById(id);
  if (!node) return;
  const eventName = node.tagName === 'SELECT' ? 'change' : (node.type === 'checkbox' ? 'change' : 'input');
  const isDayType = id === 'carbCycleSelect' || id === 'trainingDayToggle' || id === 'restDayToggle';
  node.addEventListener(eventName, () => {
    // Training day and Rest day are one or the other.
    const other = id === 'trainingDayToggle' ? 'restDayToggle' : id === 'restDayToggle' ? 'trainingDayToggle' : null;
    const otherNode = other && node.checked ? document.getElementById(other) : null;
    if (otherNode && otherNode.checked) {
      otherNode.checked = false;
      otherNode.dispatchEvent(new Event('change'));
    }
    persistMacroDayContext({ dayTypeSetByHand: isDayType });
    updateMacroUI();
  });
});


async function saveDailyMacroLog(username, date, meals, totals) {
  let dayContext = null;
  try {
    dayContext = JSON.parse(localStorage.getItem(getMacroDayContextKey()) || 'null');
  } catch (_err) {
    dayContext = null;
  }
  const payload = {
    fields: {
      Username: username,
      Date: date,
      Type: "Macros",
      LogData: JSON.stringify({ meals, dayContext }),
      CaloriesTotal: totals.calories,
      ProteinTotal: totals.protein,
      CarbsTotal: totals.carbs,
      FatTotal: totals.fat
    }
  };

  try {
    const response = await fetch(`${window.SERVER_URL}/dailylogs`, {
      method: "POST",
      headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(payload.fields)
    });
    const data = await response.json();
    if (!response.ok) {
      console.error("Failed to save daily log:", data);
      alert("Failed to save daily log");
    }
    return data;
  } catch (error) {
    console.error("Network error saving daily log:", error);
    alert("Network error saving daily log");
  }
}
  
// When the date changes: archive the day that just ended under its own date
// (history, server log, that day's bodyweight row), then start today empty.
// This used to run 24h after an arbitrary "reset time", while
// loadDailyMacroProgress() zeroed the day as soon as the date changed, so
// yesterday was usually wiped before it was ever archived.
function rolloverMacroDay() {
  if (!currentUser) return false;
  const today = getTodayDateString();
  const savedDate = localStorage.getItem("dailyMacroDate");
  if (savedDate === today) return false;

  if (savedDate) {
    let previous = null;
    let previousMeals = [];
    try { previous = JSON.parse(localStorage.getItem("dailyMacroProgress")); } catch (_err) { previous = null; }
    try { previousMeals = JSON.parse(localStorage.getItem("dailyMacroMeals")) || []; } catch (_err) { previousMeals = []; }
    const totals = {
      protein: Number(previous?.protein) || 0,
      carbs: Number(previous?.carbs) || 0,
      fats: Number(previous?.fats ?? previous?.fat) || 0,
      cals: Number(previous?.cals) || 0,
    };
    totals.calories = macroProgressCalories(totals);
    if (totals.calories > 0) {
      const extra = isMacroDayComplete(savedDate) ? { complete: true } : {};
      // The day's own targets (saved by updateMacroUI) for the weekly budget.
      let snap = null;
      try { snap = JSON.parse(localStorage.getItem("dailyMacroTargetSnap")); } catch (_err) { snap = null; }
      if (snap && snap.user === currentUser && snap.date === savedDate && Number(snap.calories) > 0) {
        extra.target = { calories: snap.calories, protein: snap.protein, carbs: snap.carbs, fat: snap.fat };
      }
      addMacroHistoryEntry(savedDate, previousMeals, totals, extra);
      saveDailyMacroLog(currentUser, savedDate, previousMeals, totals);

      const wKey = `bodyweightLog_${currentUser}`;
      const wLog = JSON.parse(localStorage.getItem(wKey)) || [];
      const wEntry = wLog.find(e => e.date === savedDate);
      if (wEntry) {
        wEntry.calories = totals.calories;
        wEntry.cardio = getCardioMinutesForDate(savedDate);
        localStorage.setItem(wKey, JSON.stringify(wLog));
        if (typeof renderWeights === "function") renderWeights();
      }
    }
  }

  localStorage.setItem("dailyMacroDate", today);
  localStorage.setItem("dailyMacroProgress", JSON.stringify(emptyMacroProgress()));
  localStorage.setItem("dailyMacroMeals", JSON.stringify([]));
  localStorage.setItem("macroResetTime", Date.now().toString());
  return true;
}

function checkMacroReset() {
  rolloverMacroDay();
  if (!localStorage.getItem("macroResetTime")) {
    localStorage.setItem("macroResetTime", Date.now().toString());
  }
}


function startAdjustMacros() {
  console.log('[Debug] Adjust Macros button clicked');
  try {
    const presetSelect = document.getElementById('macroPreset');
    const proteinSlider = document.getElementById('proteinSlider');
    const fatSlider = document.getElementById('fatSlider');
    const carbSlider = document.getElementById('carbSlider');
    if (!presetSelect) console.warn('[Debug] macroPreset element is missing');
    if (!proteinSlider) console.warn('[Debug] proteinSlider element is missing');
    if (!fatSlider) console.warn('[Debug] fatSlider element is missing');
    if (!carbSlider) console.warn('[Debug] carbSlider element is missing');

    openAdjustMacros('adjust');
    console.log('[Debug] Adjust Macros logic completed');
  } catch (err) {
    console.error('[Debug] Error in Adjust Macros handler:', err);
    alert('An error occurred while opening Adjust Macros. Check console for details.');
  }
}

// --- Macros sub-tab switching (safe: only toggles inside Macros tab) ---
function getMacrosSubtabState() {
  const root = document.getElementById('macrosTab') || document.getElementById('macroTab');
  return {
    root,
    tabs: root ? Array.from(root.querySelectorAll('.macros-subtab')) : [],
    views: root ? Array.from(root.querySelectorAll('.macros-subview')) : []
  };
}

function getSavedMacroSubTab() {
  try {
    return localStorage.getItem('macros:lastSubTab');
  } catch (e) {
    return null;
  }
}

function showMacroSubTab(key) {
  const { root, tabs, views } = getMacrosSubtabState();
  if (!root || !views.length) return;

  const availableKeys = views.map(view => view.dataset.macroView);
  const fallbackKey = availableKeys.includes('targets') ? 'targets' : availableKeys[0];
  const targetKey = availableKeys.includes(key) ? key : fallbackKey;

  tabs.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.macroSubtab === targetKey);
  });

  views.forEach(view => {
    view.classList.toggle('is-hidden', view.dataset.macroView !== targetKey);
  });

  if (targetKey === 'adjust' && typeof window.renderMacroMaintenanceCard === 'function') {
    window.renderMacroMaintenanceCard();
  }

  try {
    localStorage.setItem('macros:lastSubTab', targetKey);
  } catch (e) {
    // ignore storage issues
  }
}

function initMacrosSubTabs() {
  const { root } = getMacrosSubtabState();
  if (!root) {
    console.warn('[macros] root not found; skipping sub-tab wiring');
    return;
  }

  const wrap = root.querySelector('#macrosSubTabs');
  if (wrap) {
    wrap.addEventListener('click', event => {
      const btn = event.target.closest('.macros-subtab');
      if (!btn) return;
      event.preventDefault();
      showMacroSubTab(btn.dataset.macroSubtab);
    });
  }

  showMacroSubTab(getSavedMacroSubTab() || 'targets');
}

function openAdjustMacros(subtab) {
  console.log('[Debug] openAdjustMacros()');
  const target = subtab === 'personal' ? 'personal' : subtab === 'targets' ? 'targets' : 'adjust';
  showMacroSubTab(target);
}

function openMacrosMain() {
  console.log('[Debug] openMacrosMain()');
  showMacroSubTab('targets');
}

// expose helpers for inline handlers
window.startAdjustMacros = startAdjustMacros;
window.openAdjustMacros = openAdjustMacros;
window.openMacrosMain = openMacrosMain;

function toggleMacroCalcForm() {
  const form = document.getElementById('macroCalcForm');
  const btn = document.getElementById('macroSettingsBtn');
  if (!form || !btn) return;
  if (form.style.display === 'none') {
    form.style.display = 'block';
    btn.textContent = 'Back';
  } else {
    form.style.display = 'none';
    btn.textContent = 'Macro Settings';
  }
}
window.toggleMacroCalcForm = toggleMacroCalcForm;

const APP_MODE_STORAGE_KEY = 'appMode';
const COACH_MODE_ENABLED_STORAGE_KEY = 'coachModeEnabled';
const LEGACY_TRAINER_MODE_KEY = 'trainerMode';

function normalizeAppMode(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'athlete' || normalized === 'coach' || normalized === 'both') {
    return normalized;
  }
  return 'athlete';
}

function getCurrentAppMode() {
  const stored = localStorage.getItem(APP_MODE_STORAGE_KEY);
  if (stored) return normalizeAppMode(stored);
  const legacyTrainerModeEnabled = JSON.parse(localStorage.getItem(LEGACY_TRAINER_MODE_KEY) || 'false');
  return legacyTrainerModeEnabled ? 'both' : 'athlete';
}

function setCurrentAppMode(mode) {
  const nextMode = normalizeAppMode(mode);
  localStorage.setItem(APP_MODE_STORAGE_KEY, nextMode);
  return nextMode;
}

// The user's chosen mode, whatever their plan.
function isCoachModePreferred() {
  const mode = getCurrentAppMode();
  if (mode === 'coach') return true;
  if (mode === 'athlete') return false;
  return localStorage.getItem(COACH_MODE_ENABLED_STORAGE_KEY) === 'true';
}

// Coach Mode is on only with the Coach plan (or admin). The preference is
// kept, so it switches on as soon as the user upgrades.
function isCoachModeEnabled() {
  return isCoachModePreferred() && !coachPlanKnownMissing();
}

// Called when the user turns Coach Mode on in Settings.
function promptCoachUpgradeIfLocked() {
  if (!isCoachModePreferred() || !coachPlanKnownMissing()) return false;
  if (typeof showToast === 'function') showToast('Coach Mode is part of the Coach plan.');
  if (typeof openUpgradeModal === 'function') openUpgradeModal('coach');
  return true;
}
window.promptCoachUpgradeIfLocked = promptCoachUpgradeIfLocked;

function setCoachModeEnabled(value) {
  const mode = getCurrentAppMode();
  if (mode === 'coach') {
    localStorage.setItem(COACH_MODE_ENABLED_STORAGE_KEY, 'true');
    return true;
  }
  if (mode === 'athlete') {
    localStorage.setItem(COACH_MODE_ENABLED_STORAGE_KEY, 'false');
    return false;
  }
  const next = Boolean(value);
  localStorage.setItem(COACH_MODE_ENABLED_STORAGE_KEY, String(next));
  return next;
}

function applyAppModeToNavigation() {
  const coachModeEnabled = isCoachModeEnabled();
  // Lost Coach access (plan loaded / downgraded) while on a coach tab.
  const activeId = document.querySelector('.tab-content.active')?.id;
  if (!coachModeEnabled && (activeId === 'clientsTab' || activeId === 'coachOpsTab') && typeof showTab === 'function') {
    showTab('homeTab');
  }
  document.querySelectorAll('.coach-only').forEach((el) => {
    // Tab-content divs (display:block) vs bn-item nav buttons (display:flex)
    // Use empty string to revert to stylesheet default rather than forcing 'block'.
    if (el.classList.contains('tab-content')) {
      // Tab panels are shown/hidden by the tab system, not by display directly
      return;
    }
    el.style.display = coachModeEnabled ? '' : 'none';
  });
  // Show/hide the "Logging for" client picker in the log tab
  if (typeof window.initCoachLogForBar === 'function') window.initCoachLogForBar();
}

function initCoachOpsSubtabs() {
  const nav = document.getElementById('coachOpsSubtabNav');
  if (!nav || nav.dataset.bound) return;
  nav.dataset.bound = 'true';
  nav.addEventListener('click', e => {
    const btn = e.target.closest('.coach-subtab');
    if (!btn) return;
    nav.querySelectorAll('.coach-subtab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.coachSubtab;
    document.querySelectorAll('#coachOpsTab .coach-subview').forEach(v =>
      v.classList.toggle('active', v.id === `coachSub_${target}`)
    );
    if (target === 'analytics'  && typeof renderCoachAnalytics === 'function')  renderCoachAnalytics();
    if (target === 'messaging'  && typeof renderCoachMessaging === 'function')  renderCoachMessaging();
    if (target === 'gdpr'       && typeof renderCoachGdpr === 'function')       renderCoachGdpr();
    if (target === 'programs'   && typeof renderCoachProgramBuilder === 'function') renderCoachProgramBuilder();
    if (target === 'videos'     && typeof loadCoachExerciseVideos === 'function')   loadCoachExerciseVideos();
    if (target === 'videos'     && window.CoachVideos)                              window.CoachVideos.loadCoachVideos();
    if (target === 'ai' && typeof window.initAiCoachEmbed === 'function') {
      const aiContainer = document.getElementById('coachSub_ai');
      if (aiContainer && !aiContainer.dataset.aicInit) {
        aiContainer.dataset.aicInit = 'true';
        const u = (typeof getActiveUsername === 'function' ? getActiveUsername() : null) || currentUser;
        window.initAiCoachEmbed(aiContainer, u);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initMacrosSubTabs();
  const appModeSelect = document.getElementById('appModeSelect');
  const coachModeToggle = document.getElementById('coachModeToggle');

  const syncModeControls = () => {
    const appMode = getCurrentAppMode();
    if (appModeSelect) appModeSelect.value = appMode;
    if (coachModeToggle) {
      const coachOnlyAccount = appMode === 'coach';
      coachModeToggle.checked = isCoachModeEnabled();
      coachModeToggle.disabled = coachOnlyAccount || appMode === 'athlete';
    }
  };

  syncModeControls();
  applyAppModeToNavigation();

  if (appModeSelect) {
    appModeSelect.addEventListener('change', (event) => {
      const nextMode = setCurrentAppMode(event.target.value);
      const shouldEnableCoachMode = nextMode === 'coach' ? true : isCoachModeEnabled();
      setCoachModeEnabled(shouldEnableCoachMode);
      syncModeControls();
      applyAppModeToNavigation();
      promptCoachUpgradeIfLocked();
      if (isCoachModeEnabled()) {
        showTab('clientsTab');
      } else if (activeTab && (activeTab.id === 'clientsTab' || activeTab.id === 'coachOpsTab')) {
        showTab('logTab');
      }
    });
  }

  // NOTE: coachModeToggle lives inside settings.html which loads asynchronously.
  // The handler below binds to a static element that doesn't exist yet at
  // DOMContentLoaded. The real binding happens inside bindCoachModeToggle()
  // which is called from injectSettingsMarkup() after the HTML is injected.
  if (coachModeToggle) {
    coachModeToggle.addEventListener('change', (event) => {
      setCoachModeEnabled(event.target.checked);
      syncModeControls();
      applyAppModeToNavigation();
      promptCoachUpgradeIfLocked();
      if (isCoachModeEnabled()) {
        showTab('clientsTab');
      } else if (activeTab && (activeTab.id === 'clientsTab' || activeTab.id === 'coachOpsTab')) {
        showTab('logTab');
      }
    });
  }

  const autoIncrementToggle = document.getElementById('autoIncrementToggle');
  if (autoIncrementToggle) {
    autoIncrementToggle.checked = localStorage.getItem('autoIncrementEnabled') !== 'false';
    autoIncrementToggle.addEventListener('change', (event) => {
      localStorage.setItem('autoIncrementEnabled', String(Boolean(event.target.checked)));
      window.showToast(`Weight suggestions ${event.target.checked ? 'on' : 'off'}`);
    });
  }
});


  updateAddButtonState();
  
// LOGOUT
function logout(options = {}) {
  // downloaded ebooks/programs belong to the account, not the device
  if (window.PremiumLibrary && window.PremiumLibrary.clearCache) window.PremiumLibrary.clearCache();
  // cached profiles reflect what this account was allowed to see
  if (window.Profiles && window.Profiles.clearCache) window.Profiles.clearCache();
  // this phone stops getting the account's pushes (needs the token, so first)
  if (window.PushNotify && window.PushNotify.unregister) window.PushNotify.unregister();
  localStorage.removeItem("fitnessAppUser");
  localStorage.removeItem('token');
  localStorage.removeItem('authToken');
  localStorage.removeItem('username');
  localStorage.removeItem('Username');
  window.currentUser = null;
  if (typeof window.applyAppAccent === 'function') window.applyAppAccent();
  // Firebase keeps its session in IndexedDB — sign out there too, or the
  // onIdTokenChanged listener re-populates the token on next load
  const fbSignOut = window.firebaseAuth?.logout?.() || Promise.resolve();
  if (!options.suppressReload) {
    Promise.resolve(fbSignOut).finally(() => location.reload());
  }
}
function animateSwitch(newEl) {
  console.log('animateSwitch called for', newEl.id);
  const previous = activeSection;
  if (previous && previous !== newEl) {
    previous.classList.add('fade-out');
    setTimeout(() => {
      previous.style.display = 'none';
      previous.classList.remove('fade-out', 'active');
    }, 400);
  }
  newEl.style.display = 'block';
  requestAnimationFrame(() => {
    newEl.classList.add('active');
    console.log('active class added to', newEl.id);
  });
  setTimeout(() => {
    if (!newEl.classList.contains('active')) {
      console.warn('Forcing active class on', newEl.id);
      newEl.style.display = 'block';
      newEl.classList.add('active');
    }
  }, 500);
  activeSection = newEl;
}

function animateTabSwitch(newTab) {
  const previous = activeTab;
  if (previous && previous !== newTab) {
    previous.classList.add('fade-out');
    setTimeout(() => {
      previous.style.display = 'none';
      previous.classList.remove('fade-out', 'active');
    }, 300);
  }
  newTab.style.display = 'block';
  requestAnimationFrame(() => newTab.classList.add('active'));
  activeTab = newTab;
}

function openSection(section) {
  document.getElementById('dashboardContainer').style.display = 'none';
  const el = document.getElementById(section + 'Container');
  animateSwitch(el);
  if (section === 'pocketFit') {
    showTab('homeTab');
  } else if (section === 'pocketLifestyle') {
    if (!window.lifestyleInitialized && window.initLifestyle) {
      window.initLifestyle();
      window.lifestyleInitialized = true;
    }
  }
}

function openDashboard() {
  const dash = document.getElementById('dashboardContainer');
  animateSwitch(dash);
}

function getHomeDashboardSourceData() {
  const username = currentUser || localStorage.getItem('currentUser');
  const sources = [
    `prepProfile_${username || ''}`,
    `prepMode_${username || ''}`,
    `dashboardProfile_${username || ''}`,
    'personalDetails'
  ];

  const merged = {};
  sources.forEach((key) => {
    if (!key || key.endsWith('_')) return;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.assign(merged, parsed);
      }
    } catch (err) {
      console.warn('Home dashboard source parse failed for', key, err);
    }
  });
  return { username, profile: merged };
}

function getSafeDisplayValue(value, fallback = '—') {
  if (value === 0) return '0';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim()) return value.trim();
  return fallback;
}

function formatCountdownDays(dateLike) {
  if (!dateLike) return 'TBD';
  const showDate = new Date(dateLike);
  if (Number.isNaN(showDate.getTime())) return 'TBD';
  const now = new Date();
  const ms = showDate.setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0);
  const days = Math.ceil(ms / (1000 * 60 * 60 * 24));
  if (days < 0) return 'Show complete';
  if (days === 0) return 'Show day is today';
  return `${days} days`;
}

function formatExactDate(dateLike) {
  if (!dateLike) return 'TBD';
  const parsed = new Date(dateLike);
  if (Number.isNaN(parsed.getTime())) return 'TBD';
  return parsed.toISOString().slice(0, 10);
}

/** Short readable date for Home cards ("Sun, Oct 11"); YYYY-MM-DD read as local. */
function formatHomeDate(dateLike, fallback = '—') {
  if (!dateLike) return fallback;
  const str = String(dateLike);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(str) ? new Date(`${str}T00:00:00`) : new Date(str);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function getWeeksOutLabel(dateLike) {
  if (!dateLike) return 'Weeks out TBD';
  const showDate = new Date(dateLike);
  if (Number.isNaN(showDate.getTime())) return 'Weeks out TBD';
  const today = new Date();
  const msDiff = showDate.setHours(0, 0, 0, 0) - today.setHours(0, 0, 0, 0);
  const weeks = Math.ceil(msDiff / (1000 * 60 * 60 * 24 * 7));
  if (weeks < 0) return 'Show complete';
  if (weeks === 0) return 'Peak week';
  return `${weeks} weeks out`;
}

function getTimelineHeaderLabel(profile, username, referenceDate) {
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || profile || {};
  const mode = String(phaseState.mode || profile?.currentPhase || 'improvement').toLowerCase().replace(/\s+/g, '_');
  const payload = { ...phaseState, referenceDate };

  if (mode === 'post_show') return window.prepModeApi?.getPostShowLabel?.(payload) || 'Post-Show Week 1';
  if (mode === 'contest_prep' || mode === 'peak_week' || mode === 'show_day') {
    return window.prepModeApi?.getPrepWeekLabel?.(payload) || 'Contest Prep Week 1';
  }
  if (mode === 'mini_cut') {
    return window.prepModeApi?.getImprovementSeasonLabel?.(payload) || 'Mini Cut Week 1';
  }
  return window.prepModeApi?.getImprovementSeasonLabel?.(payload) || 'Improvement Season Week 1';
}



function formatComplianceStatus(statusKey) {
  const labels = {
    on_track: 'On track',
    slightly_behind: 'Slightly behind',
    at_risk: 'At risk',
    off_track: 'Off track'
  };
  return labels[statusKey] || 'Off track';
}

function getComplianceSnapshot(profile, username, archetype) {
  const missionState = getTodayMissionState(profile, username);
  const dailyPercent = window.complianceEngine?.calculateDailyCompliancePercent?.(missionState, archetype) ?? 0;
  const dailyStatus = window.complianceEngine?.getComplianceStatus?.(dailyPercent) || 'off_track';
  const weekly = window.complianceEngine?.calculateWeeklyCompliance?.(username, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)), archetype)
    || { averagePercent: 0, status: 'off_track', completedDays: 0, activeDays: 0, days: [] };
  const rolling7 = window.complianceEngine?.calculateRolling7DayCompliance?.(username, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)), archetype)
    || { percent: weekly.averagePercent || 0, status: weekly.status || 'off_track' };
  const trend = window.complianceEngine?.getComplianceTrend?.(username, archetype)
    || { trend: 'steady', delta: 0, insight: 'Behind this week. Start with what’s in Do this now' };
  const insightsPayload = window.complianceEngine?.getComplianceInsights?.(username, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)), archetype)
    || { insights: [trend.insight], missed: { byTask: {}, topMissedTask: null } };
  return { dailyPercent, dailyStatus, weekly, rolling7, trend, insightsPayload };
}

function normalizeArchetype(archetype) {
  const value = typeof archetype === 'string' ? archetype.trim().toLowerCase() : '';
  if (['bodybuilder', 'powerlifter', 'hybrid', 'recreational'].includes(value)) return value;
  return 'hybrid';
}

function getHomeAthleteArchetype(profile, username) {
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || {};
  const profileArchetype = profile?.athleteArchetype || phaseState?.athleteArchetype;
  return normalizeArchetype(profileArchetype || localStorage.getItem('athleteArchetype'));
}


function getHomeStatusPillClass(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized.includes('on track') || normalized.includes('optimized') || normalized.includes('improving')) return 'is-good';
  if (normalized.includes('risk') || normalized.includes('behind') || normalized.includes('declining')) return 'is-warn';
  if (normalized.includes('off track')) return 'is-alert';
  return 'is-warn';
}





const MISSION_ITEM_META = {
  workoutComplete: 'Workout',
  cardioComplete: 'Cardio',
  macrosComplete: 'Macros',
  bodyweightLogged: 'Bodyweight',
  posingComplete: 'Posing',
  recoveryLogged: 'Recovery',
  stepsComplete: 'Steps'
};

function getTodayMissionState(profile, username) {
  const engine = window.dailyMissionEngine;
  if (!engine) return null;
  const date = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || profile || {};
  return engine.getDailyMissionState(username, date)
    || engine.generateDefaultMissionFromPhase(username, phaseState, date);
}



function toggleMissionItem(itemKey, checked) {
  const engine = window.dailyMissionEngine;
  if (!engine) return;
  const userId = currentUser || localStorage.getItem('currentUser');
  const date = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  if (checked) {
    engine.markMissionItemComplete(userId, date, itemKey);
  } else {
    const existing = engine.getDailyMissionState(userId, date)
      || engine.generateDefaultMissionFromPhase(userId, window.prepModeApi?.getCurrentPhaseState?.(userId) || {}, date);
    existing[itemKey] = false;
    engine.saveDailyMissionState(userId, date, existing);
  }
  // Check if mission just completed — fire confetti once per day
  const missionState = engine.getDailyMissionState(userId, date);
  const compliance = engine.calculateDailyCompliance?.(missionState);
  if (compliance?.isComplete) {
    const missionCelebKey = 'missionCelebrated_' + userId + '_' + date;
    if (!localStorage.getItem(missionCelebKey)) {
      localStorage.setItem(missionCelebKey, '1');
      if (typeof window.confetti === 'function') {
        window.confetti({ particleCount: 60, spread: 50, origin: { x: 0.5, y: 0.6 }, colors: ['#52b788', '#95d5b2', '#d8f3dc', '#ffd166'], ticks: 120, gravity: 1.2, scalar: 0.9 });
      }
    }
  }
  renderHomeDashboard();
}

window.toggleMissionItem = toggleMissionItem;

// Placeholder integration point for future recovery logging flows.
// Any recovery form/save handler can call window.onRecoveryLogged(entry).
function onRecoveryLogged(entry) {
  try {
    if (window.dailyMissionEngine?.syncMissionFromRecoveryEntry) {
      window.dailyMissionEngine.syncMissionFromRecoveryEntry(entry, currentUser);
    }
  } catch (missionErr) {
    console.warn('Daily mission recovery sync failed.', missionErr);
  }
}

window.onRecoveryLogged = onRecoveryLogged;

function togglePosingComplete(isComplete) {
  try {
    if (window.dailyMissionEngine?.syncMissionFromPosingEntry) {
      window.dailyMissionEngine.syncMissionFromPosingEntry({
        date: (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)),
        complete: Boolean(isComplete)
      }, currentUser);
    }
  } catch (missionErr) {
    console.warn('Daily mission posing sync failed.', missionErr);
  }
  renderHomeDashboard();
}

window.togglePosingComplete = togglePosingComplete;


function getLatestCheckIn(userId) {
  const checkIns = window.checkinEngine?.loadCheckIns?.(userId) || [];
  return checkIns[0] || null;
}





function renderPosingDashboardCard(userId) {
  const posingApi = window.posingEngine;
  if (!posingApi) return '';
  const weekly = posingApi.getWeeklySummary(userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)));
  const streak = posingApi.calculateStreak(userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)));
  const overdue = posingApi.getOverdueStatus(userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)));
  return `
    <section class="home-dashboard-card">
      <h3 class="home-card-title">Posing Readiness</h3>
      <div class="home-stat-grid">
        <div class="home-stat-chip"><p class="home-stat-label">Sessions (week)</p><p class="home-stat-value">${weekly.sessions}/${weekly.targetSessions}</p></div>
        <div class="home-stat-chip"><p class="home-stat-label">Minutes (week)</p><p class="home-stat-value">${weekly.totalMinutes}/${weekly.targetMinutes}</p></div>
        <div class="home-stat-chip"><p class="home-stat-label">Posing Streak</p><p class="home-stat-value">${streak} day${streak === 1 ? '' : 's'}</p></div>
        <div class="home-stat-chip"><p class="home-stat-label">Overdue</p><p class="home-stat-value">${overdue.overdue ? 'Yes' : 'No'}</p></div>
      </div>
      <p class="home-mission-progress">${overdue.message}</p>
    </section>
  `;
}

function savePosingTargets() {
  if (!window.posingEngine) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const sessions = Number(document.getElementById('posingTargetSessionsInput')?.value) || 0;
  const minutes = Number(document.getElementById('posingTargetMinutesInput')?.value) || 0;
  window.posingEngine.setWeeklyTarget(userId, { sessions, minutes });
  renderPosingTab();
  renderHomeDashboard();
}

function addPosingSession() {
  if (!window.posingEngine) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const date = document.getElementById('posingDateInput')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const minutes = Number(document.getElementById('posingMinutesInput')?.value) || 0;
  const notes = document.getElementById('posingNotesInput')?.value || '';
  if (minutes <= 0) {
    alert('Enter posing minutes.');
    return;
  }

  const session = window.posingEngine.logPosingSession(userId, { date, minutes, notes });
  if (!session) return;

  try {
    window.dailyMissionEngine?.syncMissionFromPosingEntry?.({ date, complete: true }, userId);
  } catch (missionErr) {
    console.warn('Daily mission posing sync failed.', missionErr);
  }

  document.getElementById('posingMinutesInput').value = '';
  document.getElementById('posingNotesInput').value = '';
  syncPosingPresets();
  renderPosingTab();
  renderHomeDashboard();
}

function removePosingSession(sessionId) {
  if (!window.posingEngine) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const entry = window.posingEngine.getPosingHistory(userId, { limit: 500 }).find(e => e.id === sessionId);
  if (entry?.photoCount) {
    if (!confirm(`Remove this session and its ${entry.photoCount} photo${entry.photoCount === 1 ? '' : 's'}?`)) return;
    window.posingMediaStore?.deleteSessionPhotos?.(userId, sessionId)
      .catch(err => console.warn('Deleting posing photos failed.', err));
  }
  window.posingEngine.removePosingSession(userId, sessionId);
  renderPosingTab();
  renderHomeDashboard();
}

function openPosingCapture() {
  if (!window.posingCapture) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  window.posingCapture.open({
    userId,
    onSaved: (session) => {
      if (!session) return;
      renderPosingTab();
      renderHomeDashboard();
    }
  });
}

// Photos picked from the gallery: reviewed in the capture overlay, then saved
// to the posing history like a photo check-in (but not as practice minutes).
function openPosingUpload(input) {
  const files = Array.from(input?.files || []);
  if (input) input.value = '';
  if (!files.length || !window.posingCapture?.openUpload) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  window.posingCapture.openUpload({
    userId,
    files,
    onSaved: (session) => {
      if (!session) return;
      window.showToast?.(`${session.photoCount} photo${session.photoCount === 1 ? '' : 's'} saved. Add them to your check-in to send them to your coach.`, 'success', 4000);
      renderPosingTab();
    }
  });
}
window.openPosingUpload = openPosingUpload;

/** Highlight the quick-minute preset that matches the minutes field. */
function syncPosingPresets() {
  const v = Number(document.getElementById('posingMinutesInput')?.value) || 0;
  document.querySelectorAll('#posingPresets .mx-preset').forEach(btn => {
    const on = Number(btn.dataset.min) === v;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function setPosingMinutes(n) {
  const input = document.getElementById('posingMinutesInput');
  if (!input) return;
  input.value = n;
  syncPosingPresets();
}

function stepPosingMinutes(delta) {
  const input = document.getElementById('posingMinutesInput');
  if (!input) return;
  const next = Math.max(0, (Number(input.value) || 0) + delta);
  input.value = next > 0 ? next : '';
  syncPosingPresets();
}

function stepPosingTarget(kind, delta) {
  const input = document.getElementById(kind === 'minutes' ? 'posingTargetMinutesInput' : 'posingTargetSessionsInput');
  if (!input) return;
  const min = kind === 'minutes' ? 10 : 1;
  input.value = Math.max(min, (Number(input.value) || 0) + delta);
}

window.savePosingTargets = savePosingTargets;
window.addPosingSession = addPosingSession;
window.removePosingSession = removePosingSession;
window.openPosingCapture = openPosingCapture;
window.syncPosingPresets = syncPosingPresets;
window.setPosingMinutes = setPosingMinutes;
window.stepPosingMinutes = stepPosingMinutes;
window.stepPosingTarget = stepPosingTarget;

function renderPosingTab() {
  if (!window.posingEngine) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const summaryEl = document.getElementById('posingSummaryCard');
  const body = document.getElementById('posingBody');
  if (!summaryEl || !body) return;

  const today = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const dateInput = document.getElementById('posingDateInput');
  if (dateInput && !dateInput.value) dateInput.value = today;

  const weekly = window.posingEngine.getWeeklySummary(userId, today);
  const streak = window.posingEngine.calculateStreak(userId, today);
  const overdue = window.posingEngine.getOverdueStatus(userId, today);
  const target = window.posingEngine.getWeeklyTarget(userId);

  const targetSessionsInput = document.getElementById('posingTargetSessionsInput');
  if (targetSessionsInput && !targetSessionsInput.value) targetSessionsInput.value = target.sessions;
  const targetMinutesInput = document.getElementById('posingTargetMinutesInput');
  if (targetMinutesInput && !targetMinutesInput.value) targetMinutesInput.value = target.minutes;

  const _esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = window.posingEngine.getPosingHistory(userId, { limit: 30 });

  // Minutes per day across the engine's (Sunday-start) week.
  const weekStart = new Date(weekly.rangeStart + 'T00:00:00Z');
  const allEntries = window.posingEngine.getPosingHistory(userId, { limit: 500 });
  const dayLetters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const days = dayLetters.map((letter, i) => {
    const key = new Date(weekStart.getTime() + i * 86400000).toISOString().slice(0, 10);
    const mins = allEntries.filter(e => String(e.date).slice(0, 10) === key).reduce((s, e) => s + (Number(e.minutes) || 0), 0);
    return { key, letter, mins, today: key === today };
  });
  const dayFull = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const stripAria = days.filter(d => d.mins > 0).map(d => `${dayFull[days.indexOf(d)]} ${d.mins} minutes`).join(', ') || 'no sessions yet';
  const strip = days.map(d => {
    const cls = d.mins > 0 ? 'posing-dot posing-dot--on' : (d.today ? 'posing-dot posing-dot--today' : 'posing-dot posing-dot--off');
    return `<div class="posing-day"><div class="${cls}">${d.mins > 0 ? d.mins : (d.today ? '—' : '')}</div><span class="posing-dlab${d.today ? ' posing-dlab--today' : ''}">${d.letter}</span></div>`;
  }).join('');

  const _fmtWk = (k) => new Date(k + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const circ = 2 * Math.PI * 55;
  const dash = ((Math.min(100, weekly.minutesPercent) / 100) * circ).toFixed(1);

  summaryEl.innerHTML = `
    <section class="pod pod--hero mx-pod" aria-label="Posing this week">
      <div class="pod-row">
        <span class="mx-kicker">This week · ${_fmtWk(weekly.rangeStart)} – ${_fmtWk(weekly.rangeEnd)}</span>
        <span class="mx-chip ${overdue.overdue ? 'mx-chip--brass' : 'mx-chip--green'}">${overdue.overdue ? 'Overdue' : 'On track'}</span>
      </div>
      <div class="posing-hero-main">
        <div class="posing-ring" role="img" aria-label="${weekly.totalMinutes} of ${weekly.targetMinutes} minutes this week">
          <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
            <defs>
              <linearGradient id="posingRingGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style="stop-color: var(--green-90)"></stop>
                <stop offset="1" style="stop-color: var(--green-60)"></stop>
              </linearGradient>
            </defs>
            <circle cx="66" cy="66" r="55" fill="none" stroke="#0b100e" stroke-width="12"></circle>
            <circle cx="66" cy="66" r="55" fill="none" stroke="rgba(116,138,126,0.18)" stroke-width="1"></circle>
            <circle cx="66" cy="66" r="55" fill="none" stroke="url(#posingRingGrad)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${dash} ${circ.toFixed(1)}" transform="rotate(-90 66 66)"></circle>
          </svg>
          <div class="posing-ring-center">
            <span class="mx-num">${weekly.totalMinutes}</span>
            <span class="mx-unit">/ ${weekly.targetMinutes} min</span>
          </div>
        </div>
        <div class="posing-hero-tiles">
          <div class="mx-stat"><span class="mx-stat-l">Sessions</span><span class="mx-stat-v">${weekly.sessions}<small>/ ${weekly.targetSessions}</small></span></div>
          <div class="mx-stat"><span class="mx-stat-l">Streak</span><span class="mx-stat-v">${streak}<small>day${streak === 1 ? '' : 's'}</small></span></div>
        </div>
      </div>
      <div class="posing-strip" role="img" aria-label="Posing per day: ${stripAria}">${strip}</div>
      <p class="mx-para">${_esc(overdue.message)}</p>
    </section>`;

  const countEl = document.getElementById('posingHistoryCount');
  if (countEl) countEl.textContent = `${rows.length} session${rows.length === 1 ? '' : 's'}`;

  const maxMin = Math.max(...rows.map(r => Number(r.minutes) || 0), 1);
  // Linked clients can send a session's photos to their coach (src/js/coach-photos.js).
  const coached = localStorage.getItem(`coachLinked_${currentUser || localStorage.getItem('fitnessAppUser') || localStorage.getItem('username')}`) === 'true';
  body.innerHTML = rows.length
    ? rows.map(entry => {
        const d = new Date(String(entry.date).slice(0, 10) + 'T00:00:00');
        const valid = !isNaN(d.getTime());
        const day = valid ? d.getDate() : '';
        const mon = valid ? d.toLocaleDateString(undefined, { month: 'short' }) : '';
        const dow = valid ? d.toLocaleDateString(undefined, { weekday: 'long' }) : _esc(entry.date);
        const pct = Math.round(((Number(entry.minutes) || 0) / maxMin) * 100);
        const upload = window.posingEngine?.isUpload?.(entry);
        const tags = String(entry.notes || '').split(/[,;|·]+/).map(s => s.trim()).filter(Boolean)
          .map(t => `<span class="mx-tag">${_esc(t)}</span>`).join('');
        return `
          <div class="mx-row posing-row">
            <div class="mx-date"><b>${day}</b><span>${mon}</span></div>
            <div class="mx-row-main">
              <div class="posing-row-top">
                <span class="mx-row-title">${dow}</span>
                ${upload
                  ? `<span class="mx-row-big">${_esc(entry.photoCount)}<span class="mx-unit"> photo${entry.photoCount === 1 ? '' : 's'}</span></span>`
                  : `<span class="mx-row-big">${_esc(entry.minutes)}<span class="mx-unit"> min</span></span>`}
              </div>
              ${upload ? '' : `<div class="mx-meter mx-meter--thin" role="img" aria-label="${_esc(entry.minutes)} minutes"><i style="width:${pct}%"></i></div>`}
              ${tags ? `<div class="mx-tags">${tags}</div>` : ''}
              ${entry.photoCount ? `<div class="posing-thumbs" data-posing-photos="${_esc(entry.id)}" aria-label="${_esc(entry.photoCount)} check-in photos"></div>` : ''}
              ${entry.photoCount && coached ? `<button type="button" class="mx-outline posing-send" onclick="CoachPhotos.sendPosingSession('${_esc(entry.id)}')"><span class="ui-icon">${ICONS.send || ICONS.share || ''}</span> Send to coach</button>` : ''}
            </div>
            <button type="button" class="mx-iconbtn mx-iconbtn--ghost" onclick="removePosingSession('${_esc(entry.id)}')" title="Remove" aria-label="Remove ${dow} ${day} ${mon} session"><span class="ui-icon">${ICONS.x}</span></button>
          </div>`;
      }).join('')
    : '<div class="mx-empty">No posing sessions yet.</div>';

  window.posingCapture?.hydrateHistoryThumbs?.(body, userId);
  syncPosingPresets();
}

function renderProgressComplianceSummary() {
  const target = document.getElementById('coachCorner');
  if (!target) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const snapshot = getComplianceSnapshot({}, userId);
  const missedList = Object.entries(snapshot.insightsPayload?.missed?.byTask || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([task, missed]) => `${MISSION_ITEM_META[task] || task}: ${missed} missed`)
    .join(' · ');

  target.innerHTML = `
    <div class="insight-box">
      <strong>Compliance Summary:</strong>
      Daily ${snapshot.dailyPercent}% (${formatComplianceStatus(snapshot.dailyStatus)}) ·
      Weekly ${snapshot.weekly.averagePercent}% (${formatComplianceStatus(snapshot.weekly.status)}) ·
      Rolling 7-day ${snapshot.rolling7.percent}% (${formatComplianceStatus(snapshot.rolling7.status)})
      <small><strong>Insights:</strong> ${snapshot.insightsPayload.insights.join(' · ') || 'No insight yet'}</small>
      <small><strong>Missed task analysis:</strong> ${missedList || 'No missed tasks in the current 7-day window.'}</small>
    </div>
  `;
}

function getNextScheduledCheckIn(profile, username) {
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || profile || {};
  if (window.checkinEngine?.getNextCheckInDate) {
    return window.checkinEngine.getNextCheckInDate(phaseState);
  }
  return profile?.nextCheckIn || 'Not scheduled';
}


function getHomeGamificationSummary(profile, username) {
  const userId = username || currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const summary = window.getGamificationSummary?.(userId) || null;
  if (summary) return summary;

  const levelFromProfile = Number(profile?.level);
  const totalXpFromProfile = Number(profile?.xp);
  const streakFromProfile = Number(profile?.prepStreak ?? profile?.currentStreak ?? 0) || 0;
  const level = Number.isFinite(levelFromProfile) && levelFromProfile > 0 ? levelFromProfile : 1;
  const totalXp = Number.isFinite(totalXpFromProfile) && totalXpFromProfile >= 0 ? totalXpFromProfile : 0;
  const nextLevelXp = window.xpNeededForLevel?.(level) || 100;
  const currentLevelXp = nextLevelXp > 0 ? totalXp % nextLevelXp : 0;
  const progressPercent = nextLevelXp > 0 ? Math.round((currentLevelXp / nextLevelXp) * 100) : 0;

  return {
    level,
    totalXp,
    streak: streakFromProfile,
    todaysXp: { amount: 0 },
    weeklyXp: { amount: 0 },
    nextLevelXp,
    currentLevelXp,
    progressPercent,
    latestBadge: profile?.latestBadge ? { title: profile.latestBadge } : null,
    recentEvents: []
  };
}


function renderHomeGreeting() {
  const el = document.getElementById('homeGreetingRow');
  if (!el) return;
  const { username, profile } = getHomeDashboardSourceData();
  const displayName = getSafeDisplayValue(profile?.athleteName || username, 'there');
  const hour = new Date().getHours();
  const timeOfDay = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  const dateStr = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const gamification = getHomeGamificationSummary(profile, username);
  const streakCount = gamification?.habitStreak || gamification?.currentStreak || 0;
  // With a weekly goal set, the streak counts weeks (src/js/habit.js).
  const weekStreak = window.Habit?.greetingStreak?.(username);
  const streakText = typeof weekStreak === 'string'
    ? (weekStreak ? ` &middot; ${weekStreak}` : '')
    : (streakCount ? ` &middot; day ${streakCount} of the streak` : '');
  const contextLine = getHomeContextLine(profile, username, getHomeAthleteArchetype(profile, username));
  const initials = (displayName || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  el.innerHTML = `
    <div>
      ${window.CoachBrand?.badgeHtml?.() || ''}
      <div class="home-greeting-name">${timeOfDay}, ${displayName}</div>
      <div class="home-greeting-meta">${dateStr}${streakText}</div>
    </div>
    <div class="home-greeting-icons">
      <button class="home-greeting-icon-btn" onclick="showTab('allTab')" aria-label="Search / everything"><span class="ui-icon" data-icon="search"></span></button>
      <span class="home-greeting-avatar"${/^[a-zA-Z0-9_.-]{2,64}$/.test(username || '') ? ` data-avatar-user="${username}"` : ''}>${initials}</span>
    </div>
    ${contextLine}`;
}

// ── Daily Pulse: one-tap rotating check-in question ────────────────────

function renderDailyPulseCard() {
  const container = document.getElementById('dailyPulseCard');
  if (!container || !window.engagementFeatures) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId) { container.innerHTML = ''; return; }

  const engine = window.engagementFeatures;
  const question = engine.getTodayPulseQuestion();
  const answeredToday = engine.getTodayPulseEntry(userId);
  const streak = engine.getPulseStreak(userId);

  const streakChip = streak > 0
    ? `<span class="pulse-streak-chip"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 3-2 4-2 7a3 3 0 006 0c1.5 1.5 2 3.5 2 5a6 6 0 11-12 0c0-4 3-6 6-12z"/></svg>${streak}</span>`
    : '';

  // Lives in Home's "Do this now" zone: the question with 1-5 taps until
  // answered, then a one-line done row.
  if (answeredToday) {
    container.innerHTML = `
      <div class="htd-row htd-row--done">
        <span class="htd-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>
        <span class="htd-done-text">Daily Pulse logged · back tomorrow</span>
        ${streakChip}
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="htd-row htd-row--todo htd-row--pulse is-upcoming">
      <div class="htd-pulse-head">
        <span class="htd-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg></span>
        <span class="htd-text"><strong>${escapeCoachText(question.label)}</strong><span>Daily Pulse · tap 1–5</span></span>
        ${streakChip}
      </div>
      <div class="pulse-level-row htd-pulse-row">
        ${[1, 2, 3, 4, 5].map(v => `<button type="button" class="pulse-level-dot" data-v="${v}" aria-label="${v} of 5" onclick="submitDailyPulse('${question.key}', ${v})">${v}</button>`).join('')}
      </div>
    </div>
  `;
}

function submitDailyPulse(questionKey, value) {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId || !window.engagementFeatures) return;
  window.engagementFeatures.savePulseAnswer(userId, questionKey, value);
  renderDailyPulseCard();
}
window.submitDailyPulse = submitDailyPulse;

// ── Due Now Rail: overdue check-in / today's workout / weigh-in ────────

// One to-do row in Home's "Do this now" zone; the whole row is the button.
function buildDueNowCard(opts) {
  const stateClass = opts.state === 'overdue' ? 'is-overdue' : opts.state === 'today' ? 'is-today' : 'is-upcoming';
  return `
    <button type="button" class="htd-row htd-row--todo ${stateClass}" onclick="${opts.onClick}">
      <span class="htd-icon" aria-hidden="true">${opts.icon}</span>
      <span class="htd-text"><strong>${escapeCoachText(opts.title)}</strong><span>${escapeCoachText(opts.sub)}</span></span>
      <span class="htd-cta">${escapeCoachText(opts.btnLabel)}</span>
    </button>
  `;
}

const DUE_NOW_ICONS = {
  clock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>',
  dumbbell: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 4v16M18 4v16M6 8h12M6 16h12"/></svg>',
  scale: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v18M5 12h14"/></svg>',
};

function renderDueNowRail() {
  const container = document.getElementById('dueNowRail');
  if (!container || !window.engagementFeatures) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId) { container.innerHTML = ''; return; }

  const { username, profile } = getHomeDashboardSourceData();
  const cards = [];

  // Weekly check-in
  try {
    const nextDate = getNextScheduledCheckIn(profile, username);
    const due = new Date(`${nextDate}T00:00:00`);
    if (!Number.isNaN(due.getTime())) {
      const days = Math.round((due - new Date(new Date().toDateString())) / 86400000);
      if (days < 0) {
        cards.push(buildDueNowCard({ state: 'overdue', icon: DUE_NOW_ICONS.clock, title: 'Weekly check-in', sub: `${-days} day${days === -1 ? '' : 's'} overdue`, btnLabel: 'Start', onClick: "showTab('checkInTab')" }));
      } else if (days === 0) {
        cards.push(buildDueNowCard({ state: 'today', icon: DUE_NOW_ICONS.clock, title: 'Weekly check-in', sub: 'Due today', btnLabel: 'Start', onClick: "showTab('checkInTab')" }));
      } else if (days <= 2) {
        cards.push(buildDueNowCard({ state: 'upcoming', icon: DUE_NOW_ICONS.clock, title: 'Weekly check-in', sub: `Due in ${days} day${days === 1 ? '' : 's'}`, btnLabel: 'Start', onClick: "showTab('checkInTab')" }));
      }
    }
  } catch (_error) { /* check-in engine unavailable — skip this card */ }

  // Today's workout
  try {
    const missionState = getTodayMissionState(profile, username);
    if (missionState && !missionState.workoutComplete) {
      cards.push(buildDueNowCard({ state: 'today', icon: DUE_NOW_ICONS.dumbbell, title: "Log today's workout", sub: 'Planned for today', btnLabel: 'Train', onClick: "showTab('logTab')" }));
    }
  } catch (_error) { /* mission engine unavailable — skip this card */ }

  // Weigh-in cadence
  try {
    const weighIn = window.engagementFeatures.getWeighInStatus(userId, 7);
    if (weighIn.hasEntries) {
      if (weighIn.overdue) {
        const daysOver = Math.abs(weighIn.daysUntilDue);
        cards.push(buildDueNowCard({ state: 'overdue', icon: DUE_NOW_ICONS.scale, title: 'Weigh-in', sub: `${daysOver} day${daysOver === 1 ? '' : 's'} overdue`, btnLabel: 'Log', onClick: "showTab('weightTab')" }));
      } else if (weighIn.daysUntilDue === 0) {
        cards.push(buildDueNowCard({ state: 'today', icon: DUE_NOW_ICONS.scale, title: 'Weigh-in', sub: 'Due today', btnLabel: 'Log', onClick: "showTab('weightTab')" }));
      } else if (weighIn.daysUntilDue === 1) {
        cards.push(buildDueNowCard({ state: 'upcoming', icon: DUE_NOW_ICONS.scale, title: 'Weigh-in', sub: 'Due tomorrow', btnLabel: 'Log', onClick: "showTab('weightTab')" }));
      }
    }
  } catch (_error) { /* skip this card */ }

  if (!cards.length) { container.innerHTML = ''; return; }

  container.innerHTML = cards.join('');
}

// Home is laid out in index.html (#homeTab) as a story: greeting + context,
// Now, Today, This week, Progress. This fills the JS-rendered pieces.
function renderHomeDashboard() {
  const { username, profile } = getHomeDashboardSourceData();
  const archetype = getHomeAthleteArchetype(profile, username);
  const put = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html || ''; };
  renderHomeGreeting();
  put('homeMissionTicks', renderHomeMissionTicks(profile, username));
  put('homeFuelCard', renderHomeFuelCard());
  put('homeConsistencyRow', renderHomeConsistencyRow(profile, username, archetype));
  put('homeBodyCard', renderHomeBodyCard(profile, username));
  put('homeDashboardContent', [
    renderHomeLevelRow(profile, username),
    window.renderMobilityDashboardCard?.(profile, username),
  ].filter(Boolean).join(''));
  if (typeof window.renderCoachBrief === 'function') window.renderCoachBrief();
  if (typeof window.refreshYourCoach === 'function') window.refreshYourCoach();
}

// One line under the greeting: how the last 7 days went, days out, phase
// week, peak week when it's coming, next check-in. Replaces the old hero
// card and the "Coming up" card.
function getHomeContextLine(profile, username, archetype) {
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || profile || {};
  const showDateLike = phaseState.showDate || profile.showDate;
  const parts = [];
  if (archetype !== 'recreational') {
    const days = getCountdownDaysNumber(showDateLike);
    if (days === 0) parts.push('Show day');
    else if (days != null) parts.push(`${days} days out`);
    const week = getTimelineHeaderLabel(profile, username, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)));
    if (week) parts.push(escapeCoachText(week));
    const peak = showDateLike && profile.peakWeekStart ? new Date(profile.peakWeekStart) : null;
    if (peak && !Number.isNaN(peak.getTime()) && peak >= new Date(new Date().toDateString())) {
      parts.push(`Peak week ${formatHomeDate(profile.peakWeekStart)}`);
    }
  }
  const next = getNextScheduledCheckIn(profile, username);
  if (next) parts.push(`Check-in ${formatHomeDate(next)}`);
  // The last 7 days, not today: first thing in the morning nothing is
  // done yet, and "Off track" at 7am isn't useful.
  const snapshot = getComplianceSnapshot(profile, username, archetype);
  const status = formatComplianceStatus(snapshot.rolling7?.status || snapshot.dailyStatus);
  return `<div class="home-context">
    <span class="home-status-pill ${getHomeStatusPillClass(status)}">${status}</span>
    <span class="home-context-text">${parts.join(' &middot; ')}</span>
  </div>`;
}

/** Whole days until the show; null when there's no usable show date. */
function getCountdownDaysNumber(dateLike) {
  if (!dateLike) return null;
  const showDate = new Date(dateLike);
  if (Number.isNaN(showDate.getTime())) return null;
  const now = new Date();
  const ms = showDate.setHours(0, 0, 0, 0) - now.setHours(0, 0, 0, 0);
  const days = Math.ceil(ms / (1000 * 60 * 60 * 24));
  return days < 0 ? null : days;
}

// Daily habits nothing else logs for you, as tap-to-tick chips in "Do this
// now". Workout, weigh-in, macros and recovery tick themselves when you log
// them. Replaces the old "Today's checklist" card.
const HOME_TICK_ITEMS = ['cardioComplete', 'posingComplete', 'stepsComplete'];
const HOME_TICK_LABELS = { cardioComplete: 'Cardio', posingComplete: 'Posing', stepsComplete: 'Steps goal' };

function renderHomeMissionTicks(profile, username) {
  const state = getTodayMissionState(profile, username);
  if (!state) return '';
  const required = state.requiredItems?.length
    ? state.requiredItems
    : ['workoutComplete', 'cardioComplete', 'macrosComplete', 'bodyweightLogged', 'recoveryLogged'];
  const items = required.filter(k => HOME_TICK_ITEMS.includes(k));
  if (!items.length) return '';
  const userId = username || currentUser || localStorage.getItem('currentUser');
  const posingOverdue = items.includes('posingComplete') && !state.posingComplete
    && window.posingEngine?.getOverdueStatus?.(userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)))?.overdue;
  const allDone = items.every(k => state[k]);
  const check = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const chips = items.map(k => {
    const on = Boolean(state[k]);
    const late = k === 'posingComplete' && posingOverdue ? ' is-late' : '';
    return `<button type="button" class="htd-tick${on ? ' is-on' : ''}${late}" aria-pressed="${on}" onclick="toggleMissionItem('${k}', ${!on})">${on ? check : ''}${HOME_TICK_LABELS[k] || k}</button>`;
  }).join('');
  const label = allDone ? 'Habits done' : posingOverdue ? 'Tick off today · posing is overdue' : 'Tick off today';
  return `<div class="htd-row ${allDone ? 'htd-row--done' : 'htd-row--todo'} htd-row--ticks">
    <span class="htd-ticks-label">${label}</span>
    <div class="htd-ticks">${chips}</div>
  </div>`;
}

// Today's food against today's targets: the same numbers the Macros tab
// shows (dailyMacroProgress, fed by the food log). Replaces the old
// "Macros today" card, which read fields nothing ever wrote.
function renderHomeFuelCard() {
  if (typeof loadDailyMacroProgress !== 'function' || typeof getAdaptiveMacroTargets !== 'function') return '';
  let target = null;
  let eaten = null;
  try { target = getAdaptiveMacroTargets(); eaten = loadDailyMacroProgress(); } catch (_err) { return ''; }
  const kcalTarget = Math.round(Number(target?.calories) || 0);
  if (!kcalTarget) {
    return `<button type="button" class="home-fuel home-fuel--empty" onclick="showTab('macroTab')">
      <span class="home-fuel-kicker">Fuel today</span>
      <span class="home-fuel-empty">Set your calorie and macro targets</span>
      <span class="htd-cta">Set up</span>
    </button>`;
  }
  const kcal = Math.round(Number(eaten?.calories) || 0);
  const pct = (v, t) => (t > 0 ? Math.min(100, Math.round((v / t) * 100)) : 0);
  const left = kcalTarget - kcal;
  const macro = (key, label, value, goal) => `
      <div class="home-fuel-macro home-fuel-macro--${key}">
        <div class="home-fuel-macro-head"><span>${label}</span><b>${Math.round(value)}<small>/${Math.round(goal)}g</small></b></div>
        <div class="home-fuel-bar"><i style="width:${pct(value, goal)}%"></i></div>
      </div>`;
  return `<button type="button" class="home-fuel" onclick="showTab('macroTab')" aria-label="Fuel today: ${kcal} of ${kcalTarget} calories. Open Macros">
    <div class="home-fuel-top">
      <span class="home-fuel-kicker">Fuel today</span>
      <span class="home-fuel-left">${left >= 0 ? `${left.toLocaleString()} kcal left` : `${(-left).toLocaleString()} kcal over`}</span>
    </div>
    <div class="home-fuel-kcal"><b>${kcal.toLocaleString()}</b><span>/ ${kcalTarget.toLocaleString()} kcal</span></div>
    <div class="home-fuel-bar home-fuel-bar--kcal${left < 0 ? ' is-over' : ''}"><i style="width:${pct(kcal, kcalTarget)}%"></i></div>
    <div class="home-fuel-macros">
      ${macro('p', 'Protein', Number(eaten?.protein) || 0, Number(target.protein) || 0)}
      ${macro('c', 'Carbs', Number(eaten?.carbs) || 0, Number(target.carbs) || 0)}
      ${macro('f', 'Fat', Number(eaten?.fats) || 0, Number(target.fat) || 0)}
    </div>
  </button>`;
}

// One slim line inside the "This week" card. Replaces the old
// "Consistency" and "How you're tracking" cards.
function renderHomeConsistencyRow(profile, username, archetype) {
  const snapshot = getComplianceSnapshot(profile, username, archetype);
  const weekly = Number(snapshot.weekly?.averagePercent);
  if (!Number.isFinite(weekly)) return '';
  const trend = snapshot.trend?.trend === 'improving' ? 'up' : snapshot.trend?.trend === 'declining' ? 'down' : 'steady';
  const delta = Number(snapshot.trend?.delta) || 0;
  const insight = (snapshot.insightsPayload?.insights || []).filter(Boolean)[0] || '';
  return `<div class="wk-consistency">
    <div class="wk-consistency-main">
      <span class="wk-cap">Consistency</span>
      <b>${Math.round(weekly)}%</b>
      <span class="wk-cap">${snapshot.weekly?.completedDays || 0}/7 full days</span>
      <span class="wk-cap wk-trend wk-trend--${trend}">${trend === 'steady' ? 'Steady' : `${delta > 0 ? '+' : ''}${delta}% vs last week`}</span>
    </div>
    ${insight ? `<p class="wk-consistency-note">${escapeCoachText(insight)}</p>` : ''}
  </div>`;
}

// Bodyweight trend and check-in trends in one card. Replaces the old
// "Bodyweight" and "Check-in trends" cards.
function renderHomeBodyCard(profile, username) {
  const userId = username || currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(username) || profile || {};
  const checkIns = window.checkinEngine?.loadCheckIns?.(userId) || [];
  const series = checkIns
    .map(entry => Number(entry?.bodyweight ?? entry?.weight))
    .filter(Number.isFinite)
    .slice(0, 7)
    .reverse();
  const fallback = Number(phaseState?.athleteInfo?.currentWeight || profile?.athleteInfo?.currentWeight || profile?.currentWeight) || null;
  const latest = series.length ? series[series.length - 1] : fallback;
  const avg = series.length ? (series.reduce((a, b) => a + b, 0) / series.length).toFixed(1) : null;
  const delta = series.length >= 2 ? series[series.length - 1] - series[0] : null;
  const insights = (window.checkinEngine?.getCheckInInsights?.(checkIns)?.summaryFull || []).slice(0, 2);
  let spark = '';
  if (series.length >= 2) {
    const min = Math.min(...series);
    const span = Math.max(...series) - min;
    // Flat series sit at mid-height instead of collapsing to stubs.
    spark = `<div class="home-sparkline" aria-hidden="true">${series.map(v =>
      `<span class="home-sparkline-bar" style="height:${span > 0 ? 30 + Math.round(((v - min) / span) * 70) : 60}%"></span>`).join('')}</div>`;
  }
  const notes = insights.length
    ? `<ul class="home-body-notes">${insights.map(line => `<li>${line}</li>`).join('')}</ul>`
    : (series.length < 2 ? '<p class="home-placeholder-note">Log two check-ins to see your trend.</p>' : '');
  return `<section class="home-dashboard-card home-body">
    <div class="home-card-header">
      <h3 class="home-card-title">Body</h3>
      ${delta === null ? '' : `<span class="home-status-pill is-good">${delta > 0 ? '+' : ''}${delta.toFixed(1)} over ${series.length} check-ins</span>`}
    </div>
    <div class="home-body-top">
      <div class="home-body-stat"><b>${latest ?? '—'}</b><span>Latest</span></div>
      <div class="home-body-stat"><b>${avg ?? '—'}</b><span>Average</span></div>
      ${spark}
    </div>
    ${notes}
  </section>`;
}

// Level and XP as one slim bar. The streak lives in the greeting only.
function renderHomeLevelRow(profile, username) {
  const summary = getHomeGamificationSummary(profile, username);
  const progress = Math.min(100, Math.max(0, Number(summary.progressPercent) || 0));
  const badge = summary.latestBadge?.title || summary.badges?.slice?.(-1)?.[0]?.title || '';
  return `<section class="home-level" aria-label="Level ${summary.level}, ${summary.currentLevelXp} of ${summary.nextLevelXp} XP">
    <span class="home-level-badge">Lv ${summary.level}</span>
    <div class="home-level-main">
      <div class="home-level-head"><span>${summary.currentLevelXp} / ${summary.nextLevelXp} XP</span>${summary.todaysXp?.amount ? `<span>+${summary.todaysXp.amount} today</span>` : ''}</div>
      <div class="home-fuel-bar"><i style="width:${progress}%"></i></div>
    </div>
    ${badge ? `<span class="home-level-last" title="Latest badge">${escapeCoachText(badge)}</span>` : ''}
  </section>`;
}




function escapeCoachText(value, fallback = '—') {
  const safe = getSafeDisplayValue(value, fallback);
  return String(safe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCoachDate(dateLike) {
  if (!dateLike) return 'No check-in logged';
  const parsed = new Date(dateLike);
  if (Number.isNaN(parsed.getTime())) return 'No check-in logged';
  return parsed.toISOString().slice(0, 10);
}

const coachDashboardState = {
  clients: [],
  source: 'unloaded', // real values are 'backend' or 'error', set once loadCoachClients() resolves
  selectedClientId: null,
  isBound: false
};
// Expose on window so coaching-enhanced.js (external script) can read it.
// `const` at the top level of an inline <script> is NOT a property of window.
window.coachDashboardState = coachDashboardState;

const COACH_MODE_LABELS = { bodybuilding: 'Bodybuilding', bodybuilder: 'Bodybuilding', powerlifting: 'Powerlifting', powerlifter: 'Powerlifting', crossfit: 'CrossFit', hybrid: 'Hybrid', general: 'General fitness' };

// One shape for a roster row, whether it comes straight from
// GET /api/coach/clients or is an already-normalised record (safe to call
// twice). Anything the client hasn't shared stays null: the roster shows
// "—" for it rather than a made-up 0.
function normalizeCoachClientRecord(client = {}) {
  const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const pct = numOrNull(client.compliancePercent);
  const status = client.status || 'active';
  const trainingMode = client.trainingMode || '';
  const program = client.activeProgramName || client.currentProgram || '';
  return {
    id: client.id || client.clientId || '',
    clientId: client.clientId || client.id || null,
    name: client.name || client.clientName || 'Unnamed client',
    email: client.email || '',
    status,
    isPending: status === 'pending',
    isManaged: status === 'managed', // no account yet: name is free text, not a username
    connectCode: client.connectCode || '',
    connectUrl: client.connectUrl || '',
    trainingMode,
    archetype: client.archetype || COACH_MODE_LABELS[String(trainingMode).toLowerCase()] || trainingMode || 'Mode not set',
    currentPhase: client.currentPhase || program || 'No program yet',
    currentProgram: client.currentProgram || '',
    currentProgramId: client.currentProgramId || '',
    activeProgramName: client.activeProgramName || '',
    clientPro: client.clientPro || null, // 'active' | 'paused_inactive' | 'off'
    lastCheckInDate: client.lastCheckInDate || client.lastCheckIn || '',
    compliancePercent: pct === null ? null : Math.max(0, Math.min(100, Math.round(pct))),
    workoutsLoggedThisWeek: numOrNull(client.workoutsLoggedThisWeek),
    currentBodyweight: numOrNull(client.currentBodyweight),
    weeklyWeightChangePercent: numOrNull(client.weeklyWeightChangePercent),
    alertStatus: String(client.alertStatus || 'ok').toLowerCase(),
    alerts: Array.isArray(client.alerts) ? client.alerts : [],
    currentNutritionSummary: client.currentNutritionSummary || client.nutritionSummary || '',
    macroTargets: client.macroTargets || null,
    latestCheckIn: client.latestCheckIn || client.latestCheckInData || null,
    sharing: client.sharing || null,
    lastSharedAt: client.lastSharedAt || null
  };
}

async function coachApi(method, path, body) {
  const base = (window.SERVER_URL || '').replace(/\/$/, '');
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data;
}
window.coachApi = coachApi;

// Real roster load only — no demo/fabricated fallback and no local-only
// client list.
async function loadCoachClients() {
  try {
    const payload = await coachApi('GET', '/api/coach/clients');
    const list = Array.isArray(payload.clients) ? payload.clients : [];
    return { clients: list.map(normalizeCoachClientRecord), source: 'backend' };
  } catch (error) {
    console.error('[CoachDashboard] Failed to load clients:', error);
    return { clients: [], source: 'error' };
  }
}

// ── Coach: log on behalf of a client ─────────────────────────
// When set, log entries are written to the client's logbook (local key +
// backend /coach/workouts) instead of the coach's own.
window.coachLoggingClient = null;

// window.coachLoggingClient holds the client's uid (the id the backend links
// on); names are kept alongside for toasts and the picker.
window.coachLogClientNames = window.coachLogClientNames || {};

function setCoachLoggingClient(clientUid) {
  window.coachLoggingClient = clientUid || null;
  const sel = document.getElementById('coachLogForSelect');
  if (sel && sel.value !== (clientUid || '')) sel.value = clientUid || '';
  const bar = document.getElementById('coachLogForBar');
  if (bar) bar.classList.toggle('is-client', !!clientUid);
  if (clientUid) {
    window.showToast(`Logging for ${window.coachLogClientNames[clientUid] || 'your client'}. Entries go to their logbook.`);
  } else {
    window.showToast('Back to your own logbook');
  }
  if (typeof renderWorkouts === 'function') renderWorkouts();
}
window.setCoachLoggingClient = setCoachLoggingClient;

async function initCoachLogForBar() {
  const bar = document.getElementById('coachLogForBar');
  if (!bar) return;
  if (typeof isCoachModeEnabled !== 'function' || !isCoachModeEnabled()) {
    bar.style.display = 'none';
    window.coachLoggingClient = null;
    return;
  }
  bar.style.display = '';
  try {
    const { clients } = await loadCoachClients();
    const sel = document.getElementById('coachLogForSelect');
    if (!sel) return;
    const active = clients.filter(c => !c.isPending);
    active.forEach(c => { window.coachLogClientNames[c.id] = c.name; });
    const current = window.coachLoggingClient || '';
    sel.innerHTML = '<option value="">Myself</option>' + active.map(c =>
      `<option value="${escapeCoachText(c.id)}">${escapeCoachText(c.name)}</option>`).join('');
    sel.value = active.some(c => c.id === current) ? current : '';
  } catch (err) {
    console.warn('[CoachLogFor] init failed', err);
  }
}
window.initCoachLogForBar = initCoachLogForBar;

// Send a workout to a linked client's backend logbook
async function saveClientWorkoutToBackend(workout, clientUid) {
  const name = window.coachLogClientNames[clientUid] || 'your client';
  try {
    await coachApi('POST', '/coach/workouts', {
      clientUid,
      date: workout?.date,
      title: workout?.title,
      workout
    });
    window.showToast(`Synced to ${name}'s logbook`);
    return true;
  } catch (err) {
    console.warn('[CoachLogFor] client sync failed', err);
    window.showToast(`Saved on this phone only. Couldn't sync to ${name}'s account.`, 'error');
    return false;
  }
}

// ── Exercise technique videos ─────────────────────────────────
// Coach side: manage videos in the Coach tab. Client side: cached list
// powers the ▶ Watch hint in the log form.
window.exerciseVideosCache = [];

function _escVideoHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

async function saveCoachExerciseVideo() {
  const exerciseName = document.getElementById('coachVideoExercise')?.value.trim();
  const videoUrl = document.getElementById('coachVideoUrl')?.value.trim();
  const notes = document.getElementById('coachVideoNotes')?.value.trim();
  const status = document.getElementById('coachVideoStatus');
  if (!exerciseName || !videoUrl) {
    if (status) status.textContent = 'Exercise name and video link are required.';
    return;
  }
  if (!/^https?:\/\//i.test(videoUrl)) {
    if (status) status.textContent = 'The video link must start with http(s)://';
    return;
  }
  if (status) status.textContent = 'Saving…';
  try {
    const res = await fetch(`${window.SERVER_URL}/coach/exercise-videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      credentials: 'include',
      body: JSON.stringify({ exerciseName, videoUrl, notes })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    if (status) status.textContent = '';
    window.showToast(`Video saved for ${exerciseName}`);
    document.getElementById('coachVideoExercise').value = '';
    document.getElementById('coachVideoUrl').value = '';
    document.getElementById('coachVideoNotes').value = '';
    loadCoachExerciseVideos();
  } catch (err) {
    console.warn('[Videos] save failed', err);
    if (status) status.textContent = 'Could not save — check your connection and try again.';
  }
}
window.saveCoachExerciseVideo = saveCoachExerciseVideo;

async function loadCoachExerciseVideos() {
  const list = document.getElementById('coachVideoList');
  if (!list) return;
  list.innerHTML = '<div class="mx-empty">Loading…</div>';
  try {
    const res = await fetch(`${window.SERVER_URL}/coach/exercise-videos`, {
      headers: getAuthHeaders(),
      credentials: 'include'
    });
    const data = await res.json().catch(() => null);
    const items = data?.items || [];
    if (!items.length) {
      list.innerHTML = '<div class="mx-empty">No videos yet — add your first one above.</div>';
      return;
    }
    list.innerHTML = items.map(v => `
      <div class="mx-row coach-video-row">
        <div class="mx-row-main">
          <span class="mx-row-title">${_escVideoHtml(v.exerciseName)}</span>
          ${v.notes ? `<span class="mx-row-sub">${_escVideoHtml(v.notes)}</span>` : ''}
          <a class="coach-video-link" href="${_escVideoHtml(v.videoUrl)}" target="_blank" rel="noopener">${_escVideoHtml(v.videoUrl)}</a>
        </div>
        <button type="button" class="mx-iconbtn mx-iconbtn--ghost" onclick="deleteCoachExerciseVideo('${_escVideoHtml(v.id)}')" aria-label="Delete video for ${_escVideoHtml(v.exerciseName)}"><span class="ui-icon">${ICONS.x}</span></button>
      </div>
    `).join('');
  } catch (err) {
    console.warn('[Videos] list failed', err);
    list.innerHTML = '<div class="mx-empty">Could not load videos.</div>';
  }
}
window.loadCoachExerciseVideos = loadCoachExerciseVideos;

async function deleteCoachExerciseVideo(id) {
  try {
    const res = await fetch(`${window.SERVER_URL}/coach/exercise-videos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
      credentials: 'include'
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    window.showToast('Video removed');
    loadCoachExerciseVideos();
  } catch (err) {
    console.warn('[Videos] delete failed', err);
    window.showToast('Could not remove video', 'error');
  }
}
window.deleteCoachExerciseVideo = deleteCoachExerciseVideo;

// Client side: fetch videos shared by my coach(es)
// The coach's technique videos: kept per account so the ▶ buttons show at
// once (and offline), refreshed from the server, then the program views
// redraw with their ▶ buttons (src/js/exercise-videos.js).
async function loadExerciseVideosForClient() {
  const key = `exerciseVideos_${currentUser || 'guest'}`;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(stored) && !(window.exerciseVideosCache || []).length) window.exerciseVideosCache = stored;
  } catch (_err) { /* ignore */ }
  try {
    const res = await fetch(`${window.SERVER_URL}/exercise-videos`, {
      headers: getAuthHeaders(),
      credentials: 'include'
    });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data?.items)) {
      window.exerciseVideosCache = data.items;
      try { localStorage.setItem(key, JSON.stringify(data.items)); } catch (_err) { /* storage full */ }
    }
  } catch (err) {
    console.info('[Videos] client fetch skipped', err?.message);
  }
  if (typeof window.renderTodayProgramCard === 'function') window.renderTodayProgramCard();
  if (typeof window.renderSessionQueue === 'function') window.renderSessionQueue();
  const ex = document.getElementById('exercise');
  if (ex && ex.value) renderExerciseVideoHint(ex.value);
}
window.loadExerciseVideosForClient = loadExerciseVideosForClient;

// Show a ▶ Watch technique hint under the exercise input when a video exists
// (typed, or picked from the program in the Log).
function renderExerciseVideoHint(exerciseName) {
  const hint = document.getElementById('exerciseVideoHint');
  if (!hint) return;
  const name = String(exerciseName || '').trim();
  const match = name && window.ExerciseVideos
    ? window.ExerciseVideos.find(name, window.exerciseVideosCache || [])
    : null;
  if (!match) {
    hint.style.display = 'none';
    hint.innerHTML = '';
    return;
  }
  hint.style.display = '';
  hint.innerHTML = `
    <a href="${_escVideoHtml(match.videoUrl)}" target="_blank" rel="noopener" class="exercise-video-link">
      ▶ Watch technique video${match.coachId ? ` — from ${_escVideoHtml(match.coachId)}` : ''}
    </a>
    ${match.notes ? `<span class="exercise-video-note">${_escVideoHtml(match.notes)}</span>` : ''}
  `;
  // Play it in the in-app player (src/js/coach-videos.js); the href stays as
  // the fallback if that script isn't loaded.
  hint.querySelector('.exercise-video-link').addEventListener('click', e => {
    if (!window.CoachVideos) return;
    e.preventDefault();
    window.CoachVideos.openPlayer({
      title: `${match.exerciseName} technique`, videoUrl: match.videoUrl, message: match.notes,
      category: 'technique', coachUsername: match.coachId
    });
  });
}
window.renderExerciseVideoHint = renderExerciseVideoHint;

function getCoachAlertMeta(status = 'ok') {
  const normalized = String(status || 'ok').toLowerCase();
  if (normalized === 'alert' || normalized === 'action' || normalized === 'at_risk' || normalized === 'risk') {
    return { label: 'Needs Action', className: 'is-alert' };
  }
  if (normalized === 'watch') return { label: 'Watch', className: 'is-watch' };
  return { label: 'On track', className: 'is-ok' };
}

// Alerts come from the server (GET /api/coach/clients computes them from what
// the client shares), so the phone, the desktop console and the stats bar
// all agree. See traininglog-backend src/coachShare.js for the rules.
function deriveCoachClientAlerts(client = {}) {
  return Array.isArray(client.alerts) ? client.alerts : [];
}

function deriveCoachAlertStatus(client = {}) {
  return client.isPending ? 'ok' : (client.alertStatus || 'ok');
}

const COACH_SHARE_LABELS = { checkIns: 'check-ins', bodyweight: 'bodyweight', workouts: 'workouts' };
function coachSharingGaps(client) {
  const s = client.sharing;
  if (!s) return [];
  return Object.keys(COACH_SHARE_LABELS).filter(k => s[k] === false).map(k => COACH_SHARE_LABELS[k]);
}

function coachPct(value) {
  return value === null || value === undefined ? '—' : `${value}<small>%</small>`;
}

// Client Pro (PAY2-9): clients you coach get Pro included while you're
// actively coaching them.
function coachClientProBadge(state) {
  if (state === 'active') return '<span class="mx-tag mx-tag--hi coach-client-pro">Pro</span>';
  if (state === 'paused_inactive') return '<span class="coach-client-pro-paused">Pro paused, no activity in 30 days</span>';
  return '';
}

function renderCoachClientCard(client) {
  const c = normalizeCoachClientRecord(client);
  const initials = String(c.name || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  if (c.isPending) {
    return `
      <article class="coach-client-card pod mx-pod is-pending" data-client-id="${escapeCoachText(c.id)}">
        <header class="coach-client-card-header">
          <div class="coach-client-avatar" aria-hidden="true" data-avatar-user="${escapeCoachText(c.name)}">${escapeCoachText(initials)}</div>
          <div class="coach-client-id">
            <h3 class="coach-client-name">${escapeCoachText(c.name)}</h3>
            <p class="coach-client-meta">Invite sent, waiting for them to accept in Settings → Your Coach</p>
          </div>
          <span class="coach-alert-pill mx-chip mx-chip--sm mx-chip--brass">Pending</span>
        </header>
        <div class="coach-client-actions">
          <button type="button" class="mx-outline mx-outline--block" data-coach-remove="${escapeCoachText(c.id)}" data-client-name="${escapeCoachText(c.name)}" data-pending="1">Cancel invite</button>
        </div>
      </article>`;
  }
  const alerts = deriveCoachClientAlerts(c);
  const alertMeta = getCoachAlertMeta(deriveCoachAlertStatus(c));
  const chipCls = { 'is-ok': 'mx-chip--green', 'is-watch': 'mx-chip--brass', 'is-alert': 'mx-chip--red' }[alertMeta.className] || '';
  const alertTags = alerts.length
    ? alerts.map((a) => `<span class="mx-tag ${a.severity === 'action' ? 'mx-tag--red' : 'mx-tag--brass'}" title="${escapeCoachText(a.reason)}">${escapeCoachText(a.label)}</span>`).join('')
    : `<span class="mx-tag mx-tag--hi">${c.lastSharedAt ? 'No flags this week' : 'No data shared yet'}</span>`;
  const gaps = coachSharingGaps(c);
  const bw = c.currentBodyweight !== null
    ? `${c.currentBodyweight}<small>kg</small>`
    : '—';
  return `
    <article class="coach-client-card pod mx-pod" data-client-id="${escapeCoachText(c.id)}">
      <header class="coach-client-card-header">
        <div class="coach-client-avatar" aria-hidden="true"${c.isManaged ? '' : ` data-avatar-user="${escapeCoachText(c.name)}"`}>${escapeCoachText(initials)}</div>
        <div class="coach-client-id">
          <h3 class="coach-client-name">${escapeCoachText(c.name)}</h3>
          <p class="coach-client-meta">${escapeCoachText(c.archetype)} · ${escapeCoachText(c.currentPhase)}</p>
          ${coachClientProBadge(c.clientPro)}
        </div>
        ${c.isManaged ? '<span class="coach-alert-pill mx-chip mx-chip--sm mx-chip--brass">Not connected</span>'
          : `<span class="coach-alert-pill mx-chip mx-chip--sm ${chipCls} ${alertMeta.className}">${alertMeta.label}</span>`}
      </header>
      ${c.isManaged ? `<p class="mx-sub">No account linked yet. Code ${escapeCoachText(c.connectCode)}</p>` : ''}
      <ul class="coach-client-kpis mx-tiles mx-tiles--2">
        <li class="coach-client-kpi mx-stat">
          <p class="coach-client-kpi-label mx-stat-l">Last check-in</p>
          <p class="coach-client-kpi-value mx-stat-v">${escapeCoachText(c.lastCheckInDate ? formatCoachDate(c.lastCheckInDate) : '', '—')}</p>
        </li>
        <li class="coach-client-kpi mx-stat">
          <p class="coach-client-kpi-label mx-stat-l">Compliance</p>
          <p class="coach-client-kpi-value mx-stat-v">${coachPct(c.compliancePercent)}</p>
          ${c.compliancePercent !== null ? `<div class="mx-meter mx-meter--thin${c.compliancePercent < 65 ? ' mx-meter--brass' : ''}" role="img" aria-label="Compliance ${c.compliancePercent} percent"><i style="width:${c.compliancePercent}%"></i></div>` : ''}
        </li>
        <li class="coach-client-kpi mx-stat">
          <p class="coach-client-kpi-label mx-stat-l">Sessions this week</p>
          <p class="coach-client-kpi-value mx-stat-v">${c.workoutsLoggedThisWeek ?? '—'}</p>
        </li>
        <li class="coach-client-kpi mx-stat">
          <p class="coach-client-kpi-label mx-stat-l">Bodyweight</p>
          <p class="coach-client-kpi-value mx-stat-v">${bw}</p>
        </li>
      </ul>
      <div class="coach-client-line">
        <span class="mx-lbl">Coach alerts</span>
        <div class="mx-tags">${alertTags}</div>
      </div>
      ${gaps.length ? `<p class="mx-sub coach-share-gap">Not sharing: ${escapeCoachText(gaps.join(', '))}</p>` : ''}
      <div class="coach-client-actions">
        ${c.isManaged ? `<button type="button" class="mx-outline mx-outline--block" data-coach-share-connect="${escapeCoachText(c.id)}">Send connect link</button>` : ''}
        <button type="button" class="mx-outline mx-outline--block" data-coach-open-detail="${escapeCoachText(c.id)}">Open client <span class="ui-icon">${ICONS.chevronRight}</span></button>
      </div>
    </article>
  `;
}

// ── Client detail ─────────────────────────────────────────────
// History for the charts comes from GET /api/coach/clients/:id (whatever
// the client shares), cached per client for this session.
coachDashboardState.details = coachDashboardState.details || {};

async function loadCoachClientDetail(clientId, force) {
  if (!force && coachDashboardState.details[clientId]) return coachDashboardState.details[clientId];
  try {
    const data = await coachApi('GET', `/api/coach/clients/${encodeURIComponent(clientId)}`);
    coachDashboardState.details[clientId] = data.client;
  } catch (err) {
    console.warn('[CoachDetail] load failed', err);
    coachDashboardState.details[clientId] = null;
  }
  return coachDashboardState.details[clientId];
}

function coachSparkline(points) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const w = 280, h = 64, pad = 4;
  const ys = points.map(p => p.weight);
  const min = Math.min(...ys), max = Math.max(...ys);
  const span = max - min || 1;
  const xy = points.map((p, i) => [
    pad + (i / (points.length - 1)) * (w - pad * 2),
    pad + (1 - (p.weight - min) / span) * (h - pad * 2)
  ]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [lx, ly] = xy[xy.length - 1];
  return `<svg class="coach-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Bodyweight from ${min} to ${max} kg">
    <path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="currentColor"/></svg>`;
}

function coachWeekBars(weeks) {
  if (!Array.isArray(weeks) || !weeks.length) return '';
  const max = Math.max(1, ...weeks.map(w => w.count));
  return `<div class="coach-bars" role="img" aria-label="Sessions per week: ${weeks.map(w => w.count).join(', ')}">${weeks.map(w => `
    <div class="coach-bar"><i style="height:${Math.round((w.count / max) * 100)}%"></i><span>${w.count}</span></div>`).join('')}</div>`;
}

function coachScoreRow(label, value) {
  if (value === null || value === undefined) return '';
  return `<li><span>${escapeCoachText(label)}</span><strong>${escapeCoachText(value)}/10</strong></li>`;
}

function renderCoachClientDetail(client, detail) {
  const c = normalizeCoachClientRecord(client);
  const d = detail || {};
  const alerts = deriveCoachClientAlerts(d.alerts ? d : c);
  const checkIns = Array.isArray(d.checkIns) ? d.checkIns : [];
  const latest = checkIns[0] || c.latestCheckIn || null;
  const bodyweight = Array.isArray(d.bodyweight) ? d.bodyweight : [];
  const weeks = Array.isArray(d.weeklyWorkouts) ? d.weeklyWorkouts : [];
  const gaps = coachSharingGaps(c);
  const m = c.macroTargets || {};
  const programs = (window.CoachProgramLibrary && window.CoachProgramLibrary.cached()) || [];
  const loading = detail === undefined;
  const nf = (label, id, value) => `<label class="coach-nf"><span class="mx-lbl">${label}</span><input id="${id}" type="number" inputmode="numeric" min="0" step="1" value="${value ?? ''}"></label>`;
  const change = c.weeklyWeightChangePercent;

  return `
    <section class="coach-client-detail" data-detail-for="${escapeCoachText(c.id)}">
      <section class="coach-dashboard-header pod mx-pod">
        <div class="coach-client-detail-header">
          <div>
            <div class="mx-kicker">${escapeCoachText(c.archetype)} · ${escapeCoachText(c.currentPhase)}</div>
            <h3 class="coach-dashboard-title">${escapeCoachText(c.name)}</h3>
          </div>
          <div class="coach-detail-actions">
            <button type="button" class="mx-outline" data-coach-back><span class="ui-icon">${ICONS.arrowLeft}</span> Roster</button>
          </div>
        </div>
        ${gaps.length ? `<p class="mx-sub coach-share-gap">${escapeCoachText(c.name)} has switched off sharing: ${escapeCoachText(gaps.join(', '))}.</p>` : ''}
        ${c.isManaged ? `<p class="mx-sub">No account linked yet. Code ${escapeCoachText(c.connectCode)}. What you set up now moves to their account when they open the connect link.</p>
          <button type="button" class="mx-outline mx-outline--block" data-coach-share-connect="${escapeCoachText(c.id)}">Send connect link</button>` : !c.lastSharedAt ? `<p class="mx-sub">Nothing shared yet. Data appears after ${escapeCoachText(c.name)} next opens the app.</p>` : ''}
      </section>

      <section class="coach-client-detail-grid">
        <article class="coach-client-detail-card pod mx-pod">
          <h4 class="pod-title mx-h3">Alerts</h4>
          <ul class="coach-client-detail-list">
            ${alerts.length ? alerts.map(a => `<li><span>${escapeCoachText(a.label)}</span><strong>${escapeCoachText(a.reason)}</strong></li>`).join('') : '<li><span>On track</span><strong>No alerts</strong></li>'}
          </ul>
        </article>

        <article class="coach-client-detail-card pod mx-pod">
          <h4 class="pod-title mx-h3">Latest check-in</h4>
          ${latest ? `
            <p class="coach-dashboard-subtitle">${escapeCoachText(formatCoachDate(latest.date))}${latest.summary ? ` · ${escapeCoachText(latest.summary)}` : ''}</p>
            <ul class="coach-client-detail-list">
              ${coachScoreRow('Sleep', latest.sleep)}${coachScoreRow('Energy', latest.energy)}${coachScoreRow('Stress', latest.stress)}
              ${coachScoreRow('Hunger', latest.hunger)}${coachScoreRow('Training', latest.trainingPerformance)}${coachScoreRow('Cardio adherence', latest.cardioAdherence)}
            </ul>
            ${latest.notes ? `<p class="coach-client-quote">“${escapeCoachText(latest.notes)}”</p>` : ''}
            ${checkIns.length > 1 ? `<p class="mx-sub">${checkIns.length} check-ins shared · previous ${escapeCoachText(formatCoachDate(checkIns[1].date))}</p>` : ''}
          ` : `<p class="coach-dashboard-subtitle">${loading ? 'Loading…' : 'No check-ins shared yet'}</p>`}
        </article>

        <article class="coach-client-detail-card pod mx-pod">
          <div class="pod-row"><h4 class="pod-title mx-h3">Bodyweight</h4>
            ${change !== null ? `<span class="mx-chip mx-chip--sm${Math.abs(change) >= 1.25 ? ' mx-chip--red' : Math.abs(change) >= 0.8 ? ' mx-chip--brass' : ''}">${change > 0 ? '+' : ''}${change.toFixed(2)}%/wk</span>` : ''}</div>
          ${bodyweight.length >= 2 ? `
            <div class="coach-spark-wrap">${coachSparkline(bodyweight)}</div>
            <p class="mx-sub">${bodyweight[0].weight} → ${bodyweight[bodyweight.length - 1].weight} kg · ${escapeCoachText(formatCoachDate(bodyweight[0].date))} to ${escapeCoachText(formatCoachDate(bodyweight[bodyweight.length - 1].date))}</p>`
            : `<p class="coach-dashboard-subtitle">${loading ? 'Loading…' : (c.currentBodyweight !== null ? `${c.currentBodyweight} kg (not enough weigh-ins for a trend)` : 'No weigh-ins shared yet')}</p>`}
        </article>

        <article class="coach-client-detail-card pod mx-pod">
          <div class="pod-row"><h4 class="pod-title mx-h3">Sessions per week</h4>${c.compliancePercent !== null ? `<span class="mx-meta">${c.compliancePercent}% compliance</span>` : ''}</div>
          ${weeks.length ? coachWeekBars(weeks) : `<p class="coach-dashboard-subtitle">${loading ? 'Loading…' : 'No workouts shared yet'}</p>`}
          ${c.activeProgramName ? `<p class="mx-sub">Following: ${escapeCoachText(c.activeProgramName)}</p>` : ''}
        </article>

        <article class="coach-client-detail-card pod mx-pod">
          <h4 class="pod-title mx-h3">Program</h4>
          <p class="coach-dashboard-subtitle">${c.currentProgram ? `Assigned: ${escapeCoachText(c.currentProgram)}` : 'No program assigned yet'}</p>
          <div class="mx-well mx-well--text mx-well--sel"><select id="coachAssignProgramSel" aria-label="Program to assign">
            <option value="">${programs.length ? 'Choose from your library…' : 'No programs in your library yet'}</option>
            ${programs.map(p => `<option value="${escapeCoachText(p.id)}"${p.id === c.currentProgramId ? ' selected' : ''}>${escapeCoachText(p.name)} (${p.exerciseCount || 0} exercises)</option>`).join('')}
          </select></div>
          <div class="coach-draft-actions">
            <button type="button" class="mx-cta" data-coach-assign-program="${escapeCoachText(c.id)}"><span>Assign</span><span class="mx-cta-icon"><span class="ui-icon">${ICONS.check}</span></span></button>
            ${c.currentProgramId ? `<button type="button" class="mx-outline" data-coach-unassign-program="${escapeCoachText(c.id)}">Remove</button>` : ''}
          </div>
          <p class="mx-sub">Build programs in Coach Ops → Programs. ${escapeCoachText(c.name)} gets a Start button in Settings → Your Coach.</p>
        </article>

        <article class="coach-client-detail-card pod mx-pod">
          <h4 class="pod-title mx-h3">Nutrition</h4>
          <p class="coach-dashboard-subtitle">${escapeCoachText(c.currentNutritionSummary, 'No macro targets set yet')}</p>
          <div class="coach-nutrition-grid">
            ${nf('Calories', 'coachMacroCalories', m.calories)}
            ${nf('Protein g', 'coachMacroProtein', m.protein)}
            ${nf('Carbs g', 'coachMacroCarbs', m.carbs)}
            ${nf('Fat g', 'coachMacroFat', m.fat)}
          </div>
          <button type="button" class="mx-cta coach-assign-btn" data-coach-assign-nutrition="${escapeCoachText(c.id)}"><span>Send targets</span><span class="mx-cta-icon"><span class="ui-icon">${ICONS.check}</span></span></button>
          <p class="mx-sub">${escapeCoachText(c.name)} reviews and applies them from Settings → Your Coach.</p>
        </article>
      </section>

      <section class="coach-detail-message">
        ${isProUser() ? `
          <article class="coach-client-detail-card pod mx-pod">
            <h4 class="pod-title mx-h3">Coach message</h4>
            <label class="coach-nf coach-nf--full">
              <span class="mx-lbl">Your notes <em>optional, used in the draft</em></span>
              <textarea id="coachAiDraftNotes" rows="2" placeholder="e.g. great push week, tighten up cardio next block..."></textarea>
            </label>
            <div class="coach-draft-actions">
              <button type="button" class="coach-draft-msg-btn mx-outline" data-coach-draft-msg="${escapeCoachText(c.id)}"><span class="ui-icon">${ICONS.sparkles}</span> Draft with AI</button>
            </div>
            <div id="coachAiDraftSection"></div>
          </article>` : ''}
        <article class="coach-client-detail-card pod mx-pod">
          <button type="button" class="mx-outline mx-outline--block mx-outline--danger" data-coach-remove="${escapeCoachText(c.id)}" data-client-name="${escapeCoachText(c.name)}">Remove client</button>
          <p class="mx-sub">${c.isManaged ? `Deletes everything you set up for ${escapeCoachText(c.name)}. Their connect link stops working.` : `Removes the link and deletes everything ${escapeCoachText(c.name)} shared with you. Notes you sent stay in their app.`}</p>
        </article>
      </section>
    </section>
  `;
}

function renderCoachClientRoster(clients = []) {
  if (!Array.isArray(clients) || !clients.length) {
    return '<div class="mx-empty coach-empty"><span class="ui-icon">' + ICONS.users + '</span><strong>No clients yet</strong><span>Tap Add Client. They don’t need an account yet.</span></div>';
  }
  const active = clients.filter(c => !c.isPending);
  const pending = clients.filter(c => c.isPending);
  return `
    ${active.length ? `<section class="coach-roster-grid" aria-label="Clients">${active.map(renderCoachClientCard).join('')}</section>` : ''}
    ${pending.length ? `<div class="pod-row coach-pending-head"><h4 class="pod-title mx-h3">Pending invites</h4><span class="mx-meta">${pending.length}</span></div>
      <section class="coach-roster-grid" aria-label="Pending invites">${pending.map(renderCoachClientCard).join('')}</section>` : ''}`;
}

async function requestCoachDraftMessage(clientId) {
  if (typeof window.markAiUserAction === 'function') window.markAiUserAction('coach-draft-message');
  const draftSection = document.getElementById('coachAiDraftSection');
  if (!draftSection) return;
  const coachNotes = (document.getElementById('coachAiDraftNotes')?.value || '').trim();
  const client = (coachDashboardState.clients || []).find(c => c.id === clientId);
  if (!client) { draftSection.innerHTML = '<p class="coach-draft-err">Client data not found.</p>'; return; }
  const c = normalizeCoachClientRecord(client);
  const detail = coachDashboardState.details[clientId] || {};
  const latest = (detail.checkIns || [])[0] || c.latestCheckIn || null;

  draftSection.innerHTML = `<p class="coach-draft-note"><span class="ui-icon">${ICONS.sparkles}</span> Drafting message…</p>`;
  const serverUrl = (window.SERVER_URL || '').replace(/\/$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const res = await fetch(`${serverUrl}/api/ai/coach-draft-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({
        clientName: c.name,
        archetype: c.archetype,
        currentPhase: c.currentPhase,
        compliancePercent: c.compliancePercent,
        checkIn: latest ? {
          sleep: latest.sleep ?? null,
          energy: latest.energy ?? null,
          stress: latest.stress ?? null,
          hunger: latest.hunger ?? null,
          trainingPerformance: latest.trainingPerformance ?? null,
          notes: latest.notes || ''
        } : null,
        bodyweightChange: c.weeklyWeightChangePercent,
        alerts: deriveCoachClientAlerts(c).map(a => ({ label: a.label, reason: a.reason })),
        currentProgramSummary: c.currentProgram || c.activeProgramName || '',
        currentNutritionSummary: c.currentNutritionSummary || '',
        coachNotes
      }),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      draftSection.innerHTML = err.error === 'AI_NOT_CONFIGURED'
        ? '<p class="coach-draft-note">AI drafting is not enabled on this server.</p>'
        : '<p class="coach-draft-err">Draft failed. Please try again.</p>';
      return;
    }
    const data = await res.json();
    draftSection.innerHTML = `
      <div class="coach-nf coach-nf--full"><textarea id="coachAiDraftTextarea" rows="6" aria-label="Draft message">${escapeCoachText(data.draft || '', '')}</textarea></div>
      <div class="coach-draft-actions">
        <button type="button" class="mx-cta" data-coach-send-draft="${escapeCoachText(clientId)}"><span>Send as note</span><span class="mx-cta-icon"><span class="ui-icon">${ICONS.check}</span></span></button>
        <button type="button" class="mx-outline" data-coach-copy-draft>Copy</button>
      </div>`;
    const ta = document.getElementById('coachAiDraftTextarea');
    if (ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
  } catch (err) {
    draftSection.innerHTML = err.name === 'AbortError'
      ? '<p class="coach-draft-err">Request timed out. Please try again.</p>'
      : !navigator.onLine ? '<p class="coach-draft-note">You are offline.</p>'
      : '<p class="coach-draft-err">Draft failed. Please try again.</p>';
  }
}

async function coachPatchClient(clientId, fields, okMessage) {
  try {
    await coachApi('PATCH', `/api/coach/clients/${encodeURIComponent(clientId)}`, fields);
    window.showToast(okMessage);
    await renderCoachDashboard();
    return true;
  } catch (err) {
    window.showToast(err.message || 'Could not save. Try again.', 'error');
    return false;
  }
}

function ensureCoachDashboardInteractions() {
  if (coachDashboardState.isBound) return;
  const container = document.getElementById('coachDashboardContent');
  if (!container) return;
  container.addEventListener('click', async (event) => {
    const t = (sel) => event.target.closest(sel);
    let el;

    if ((el = t('[data-coach-open-detail]'))) {
      openCoachClientDetail(el.getAttribute('data-coach-open-detail'));
      return;
    }
    if (t('[data-coach-back]')) {
      coachDashboardState.selectedClientId = null;
      renderCoachDashboardView();
      return;
    }
    if ((el = t('[data-coach-assign-nutrition]'))) {
      const read = (id) => Number(document.getElementById(id)?.value);
      const targets = { calories: read('coachMacroCalories'), protein: read('coachMacroProtein'), carbs: read('coachMacroCarbs'), fat: read('coachMacroFat') };
      if (!Object.values(targets).every(v => Number.isFinite(v) && v > 0)) {
        window.showToast('Fill in calories, protein, carbs and fat.', 'warn');
        return;
      }
      const summary = `${targets.calories} kcal · ${targets.protein}P / ${targets.carbs}C / ${targets.fat}F`;
      coachPatchClient(el.getAttribute('data-coach-assign-nutrition'), { macroTargets: targets, nutritionSummary: summary }, 'Macro targets sent');
      return;
    }
    if ((el = t('[data-coach-assign-program]'))) {
      const programId = document.getElementById('coachAssignProgramSel')?.value || '';
      if (!programId) { window.showToast('Choose a program first.', 'warn'); return; }
      coachPatchClient(el.getAttribute('data-coach-assign-program'), { programId }, 'Program assigned');
      return;
    }
    if ((el = t('[data-coach-unassign-program]'))) {
      coachPatchClient(el.getAttribute('data-coach-unassign-program'), { programId: '' }, 'Program removed');
      return;
    }
    if ((el = t('[data-coach-remove]'))) {
      const id = el.getAttribute('data-coach-remove');
      const name = el.getAttribute('data-client-name') || 'this client';
      const pending = el.getAttribute('data-pending') === '1';
      const ok = await window.showConfirm(pending
        ? `Cancel the invite to ${name}?`
        : `Remove ${name}? Everything they shared with you is deleted and they stop seeing your program and targets.`,
        { danger: !pending, confirmText: pending ? 'Cancel invite' : 'Remove' });
      if (!ok) return;
      try {
        await coachApi('DELETE', `/api/coach/clients/${encodeURIComponent(id)}`);
        window.showToast(pending ? 'Invite cancelled' : `${name} removed`);
        coachDashboardState.selectedClientId = null;
        delete coachDashboardState.details[id];
        renderCoachDashboard();
      } catch (err) {
        window.showToast(err.message || 'Could not remove. Try again.', 'error');
      }
      return;
    }
    if ((el = t('[data-coach-draft-msg]'))) {
      requestCoachDraftMessage(el.getAttribute('data-coach-draft-msg'));
      return;
    }
    if ((el = t('[data-coach-send-draft]'))) {
      const text = (document.getElementById('coachAiDraftTextarea')?.value || '').trim();
      if (!text) return;
      el.disabled = true;
      try {
        await coachApi('POST', `/api/coach/clients/${encodeURIComponent(el.getAttribute('data-coach-send-draft'))}/notes`, { text });
        window.showToast('Note sent');
        document.getElementById('coachAiDraftSection').innerHTML = '';
      } catch (err) {
        window.showToast(err.message || 'Could not send. Try again.', 'error');
        el.disabled = false;
      }
      return;
    }
    if ((el = t('[data-coach-copy-draft]'))) {
      const textarea = document.getElementById('coachAiDraftTextarea');
      if (!textarea) return;
      navigator.clipboard.writeText(textarea.value).then(
        () => window.showToast('Copied'),
        () => { textarea.select(); document.execCommand('copy'); window.showToast('Copied'); }
      );
    }
  });
  coachDashboardState.isBound = true;
}

async function openCoachClientDetail(clientId) {
  coachDashboardState.selectedClientId = clientId;
  renderCoachDashboardView();
  document.getElementById('coachDashboardContent')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  await Promise.all([
    loadCoachClientDetail(clientId, true),
    window.CoachProgramLibrary ? window.CoachProgramLibrary.list().catch(() => []) : null
  ]);
  if (coachDashboardState.selectedClientId === clientId) renderCoachDashboardView();
}
window.openCoachClientDetail = openCoachClientDetail;

function renderCoachDashboardView() {
  const container = document.getElementById('coachDashboardContent');
  if (!container) return;
  const clients = Array.isArray(coachDashboardState.clients) ? coachDashboardState.clients : [];
  const selected = clients.find((client) => client.id === coachDashboardState.selectedClientId);
  if (selected) {
    const detail = Object.prototype.hasOwnProperty.call(coachDashboardState.details, selected.id)
      ? (coachDashboardState.details[selected.id] || {})
      : undefined;
    container.innerHTML = renderCoachClientDetail(selected, detail);
    return;
  }
  const active = clients.filter(c => !c.isPending);
  const pending = clients.length - active.length;
  const flagged = active.filter(c => getCoachAlertMeta(c.alertStatus).className === 'is-alert').length;
  const watch = active.filter(c => getCoachAlertMeta(c.alertStatus).className === 'is-watch').length;
  const sub = coachDashboardState.source === 'backend'
    ? `${active.length} client${active.length === 1 ? '' : 's'}${pending ? ` · ${pending} pending` : ''} · ${flagged} need action · ${watch} on watch`
    : 'Couldn\'t load your roster. Check your connection and try again.';
  container.innerHTML = `
    <section class="coach-dashboard-header pod mx-pod">
      <div class="coach-dashboard-header-row">
        <h3 class="coach-dashboard-title">Client Roster</h3>
        <button type="button" class="coach-add-client-btn mx-outline" onclick="openAddClientModal()"><span class="ui-icon">${ICONS.plus}</span> Add Client</button>
      </div>
      <p class="coach-dashboard-subtitle">${sub}</p>
    </section>
    ${renderCoachClientRoster(clients)}
  `;
}

async function renderCoachDashboard() {
  const container = document.getElementById('coachDashboardContent');
  if (!container) return;
  if (!coachDashboardState.clients.length) container.innerHTML = '<p class="coach-no-clients">Loading coach roster…</p>';
  ensureCoachDashboardInteractions();

  const { clients, source } = await loadCoachClients();
  coachDashboardState.clients = clients.map(normalizeCoachClientRecord);
  coachDashboardState.source = source;
  if (!coachDashboardState.clients.some((client) => client.id === coachDashboardState.selectedClientId)) {
    coachDashboardState.selectedClientId = null;
  }
  if (coachDashboardState.selectedClientId) await loadCoachClientDetail(coachDashboardState.selectedClientId, true);
  renderCoachDashboardView();
  if (typeof renderCoachQueue === 'function') renderCoachQueue();
  if (window.CoachGuide) window.CoachGuide.refresh(); // setup checklist ticks from the roster
}

/** Mobile "Coach" triage view: who needs attention first, then the
 * roster sorted by compliance (clients with no data last). */
function renderCoachQueue() {
  const el = document.getElementById('coachQueueSection');
  if (!el) return;
  const clients = (coachDashboardState.clients || []).filter(c => !c.isPending);
  if (!clients.length) { el.innerHTML = ''; return; }

  const priority = clients.find(c => c.alertStatus === 'action') || clients.find(c => c.alertStatus === 'watch');
  const urgent = priority && priority.alertStatus === 'action';
  const reason = priority && priority.alerts[0] ? `${priority.alerts[0].label}: ${priority.alerts[0].reason}` : '';
  const priorityHTML = priority ? `
    <div class="pod pod--hero mx-pod ws-priority-card">
      <div class="pod-row"><span class="pod-kicker mx-kicker">Needs attention</span><span class="mx-chip mx-chip--sm ${urgent ? 'mx-chip--red' : 'mx-chip--brass'} ws-priority-tag">${urgent ? 'Needs action' : 'Watch'}</span></div>
      <div class="ws-priority-main">
        <span class="ws-priority-name">${escapeCoachText(priority.name)}</span>
        <span class="ws-priority-meta">${escapeCoachText(reason, priority.currentPhase)}</span>
      </div>
      <button class="mx-cta ws-priority-cta" data-queue-open="${escapeCoachText(priority.id)}"><span>Open client</span><span class="mx-cta-icon"><span class="ui-icon">${ICONS.chevronRight}</span></span></button>
    </div>` : '';

  const roster = clients.slice()
    .sort((a, b) => (a.compliancePercent ?? 101) - (b.compliancePercent ?? 101))
    .slice(0, 5);
  const rosterHTML = roster.map(c => `
    <div class="sq-row mx-row"><div class="mx-row-main"><span class="sq-name mx-row-title">${escapeCoachText(c.name)}</span>
      ${c.compliancePercent !== null ? `<div class="mx-meter mx-meter--thin${c.compliancePercent < 65 ? ' mx-meter--brass' : ''}"><i style="width:${c.compliancePercent}%"></i></div>` : '<span class="mx-row-sub">No compliance data yet</span>'}</div>
      <span class="sq-summary mx-row-big">${c.compliancePercent !== null ? `${c.compliancePercent}<span class="mx-unit">%</span>` : '—'}</span></div>
  `).join('');

  el.innerHTML = `
    ${priorityHTML}
    <div class="pod mx-pod sq-card">
      <div class="pod-row"><span class="pod-kicker mx-kicker">Roster snapshot</span><span class="sq-count mx-meta">lowest compliance first</span></div>
      <div>${rosterHTML}</div>
    </div>
  `;
  el.querySelector('[data-queue-open]')?.addEventListener('click', (e) => openCoachClientDetail(e.currentTarget.getAttribute('data-queue-open')));
}

window.renderCoachDashboard = renderCoachDashboard;
window.renderCoachClientRoster = renderCoachClientRoster;
window.renderCoachClientCard = renderCoachClientCard;
window.renderCoachClientDetail = renderCoachClientDetail;

/* ── Add Client ─────────────────────────────────────────────── */
// Two ways in: invite an existing username (POST /api/coach/clients/invite;
// they accept in Settings → Your Coach), or create someone without an account
// (POST /api/coach/managed-clients) and send them the connect link.
async function shareConnectLink(client) {
  const c = normalizeCoachClientRecord(client);
  if (!c.connectUrl) return;
  const text = `Hi ${c.name.split(' ')[0]}, your coaching is ready in Pocket Coach. Open this link, make your account and tap Connect:`;
  if (navigator.share) {
    try { await navigator.share({ text, url: c.connectUrl }); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${c.connectUrl}`);
    window.showToast(`Message with the link copied. Send it to ${c.name}.`);
  } catch {
    window.showToast(`Their link: ${c.connectUrl}`);
  }
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-coach-share-connect]');
  if (!btn) return;
  const client = (coachDashboardState.clients || []).find(c => c.id === btn.dataset.coachShareConnect);
  if (client) shareConnectLink(client);
});

window.openAddClientModal = function() {
  document.querySelector('.coach-invite-sheet')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'gdpr-modal-overlay coach-invite-sheet';
  overlay.innerHTML = `
    <div class="gdpr-modal" role="dialog" aria-modal="true" aria-labelledby="coachInviteTitle">
      <h3 id="coachInviteTitle">Add a client</h3>
      <p class="mx-sub">No account yet? Create them by name and start coaching. You get a link that moves it all to their account once they join.</p>
      <div class="mx-well mx-well--text"><input type="text" id="coachCreateName" placeholder="Their name" maxlength="60" autocomplete="off" aria-label="Client name"></div>
      <button type="button" class="mx-outline mx-outline--block" data-create-client>Create without an account</button>
      <p class="mx-sub">Already on Pocket Coach? Invite them by username. Once they accept, you'll see what they choose to share.</p>
      <div class="mx-well mx-well--text"><input type="text" id="coachInviteUsername" placeholder="Their username" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Client username"></div>
      <p class="mx-sub coach-invite-err" id="coachInviteErr" aria-live="polite"></p>
      <div class="gdpr-modal-actions">
        <button type="button" class="mx-outline" data-invite-cancel>Cancel</button>
        <button type="button" class="mx-cta" data-invite-send><span>Send invite</span></button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const input = overlay.querySelector('#coachInviteUsername');
  const errEl = overlay.querySelector('#coachInviteErr');
  const send = async () => {
    const username = input.value.trim();
    if (!username) { errEl.textContent = 'Enter a username.'; return; }
    const btn = overlay.querySelector('[data-invite-send]');
    btn.disabled = true;
    errEl.textContent = '';
    try {
      await coachApi('POST', '/api/coach/clients/invite', { clientUsername: username });
      overlay.remove();
      window.showToast(`Invite sent to ${username}`);
      renderCoachDashboard();
    } catch (err) {
      errEl.textContent = err.message || 'Could not send the invite.';
      btn.disabled = false;
    }
  };
  const nameInput = overlay.querySelector('#coachCreateName');
  const create = async () => {
    const name = nameInput.value.trim();
    if (!name) { errEl.textContent = 'Enter their name.'; nameInput.focus(); return; }
    const btn = overlay.querySelector('[data-create-client]');
    btn.disabled = true;
    errEl.textContent = '';
    try {
      await coachApi('POST', '/api/coach/managed-clients', { name });
      overlay.remove();
      window.showToast(`${name} is on your roster. Send them the connect link when you're ready.`);
      renderCoachDashboard();
    } catch (err) {
      errEl.textContent = err.message || 'Could not create the client.';
      btn.disabled = false;
    }
  };
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-invite-cancel]')) overlay.remove();
    else if (e.target.closest('[data-create-client]')) create();
    else if (e.target.closest('[data-invite-send]')) send();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  setTimeout(() => nameInput.focus(), 50);
};

/* ── "Your Coach" (athlete side) lives in src/js/client-coaching.js ── */

/* ── Check-in sub-tab switcher ──────────────────────────────── */
function switchCheckInTab(panel) {
  ['log', 'adjust', 'photos', 'history'].forEach(p => {
    const el = document.getElementById(`ciPanel_${p}`);
    if (el) el.style.display = p === panel ? '' : 'none';
  });
  document.querySelectorAll('#ciNav .ci-nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.panel === panel);
  });
  // Refresh history when switching to it
  if (panel === 'history') {
    generateCheckInSummary?.();
  }
  // Populate photo compare picker when switching to photos
  if (panel === 'photos') {
    populatePhotoCompareSelect?.();
    renderCheckInPosingPhotos();
  }
}
window.switchCheckInTab = switchCheckInTab;

const CHECKIN_ARCHETYPE_SCHEMAS = Object.freeze({
  bodybuilder: {
    label: 'Bodybuilder Check-In',
    description: 'Emphasis: hunger/digestion, physique/posing, cardio adherence, and prep readiness.',
    fields: [
      { key: 'hunger', label: 'Hunger', kind: 'slider', minLabel: 'Low', maxLabel: 'High' },
      { key: 'digestion', label: 'Digestion', kind: 'slider', minLabel: 'Poor', maxLabel: 'Excellent' },
      { key: 'physiquePosing', label: 'Physique / Posing', kind: 'slider', minLabel: 'Flat/Off', maxLabel: 'Sharp/Confident' },
      { key: 'cardioAdherence', label: 'Cardio Adherence', kind: 'slider', minLabel: 'Missed', maxLabel: 'Nailed' },
      { key: 'prepReadiness', label: 'Prep Readiness', kind: 'slider', minLabel: 'Behind', maxLabel: 'Ready' }
    ]
  },
  powerlifter: {
    label: 'Powerlifter Check-In',
    description: 'Emphasis: SBD readiness, fatigue/soreness, and weight class relevance.',
    fields: [
      { key: 'squatReadiness', label: 'Squat Readiness', kind: 'slider', minLabel: 'Not Ready', maxLabel: 'Locked In' },
      { key: 'benchReadiness', label: 'Bench Readiness', kind: 'slider', minLabel: 'Not Ready', maxLabel: 'Locked In' },
      { key: 'deadliftReadiness', label: 'Deadlift Readiness', kind: 'slider', minLabel: 'Not Ready', maxLabel: 'Locked In' },
      { key: 'fatigue', label: 'Fatigue', kind: 'slider', minLabel: 'Fresh', maxLabel: 'Crushed' },
      { key: 'soreness', label: 'Soreness', kind: 'slider', minLabel: 'None', maxLabel: 'Very Sore' },
      { key: 'weightClassRelevance', label: 'Weight Class Readiness', kind: 'slider', minLabel: 'Off Target', maxLabel: 'On Weight' }
    ]
  },
  hybrid: {
    label: 'Hybrid Check-In',
    description: 'Emphasis: balancing strength and cardio while monitoring conditioning feel.',
    fields: [
      { key: 'strengthCardioBalance', label: 'Strength + Cardio Balance', kind: 'slider', minLabel: 'Unbalanced', maxLabel: 'Balanced' },
      { key: 'conditioningFeel', label: 'Conditioning Feel', kind: 'slider', minLabel: 'Heavy', maxLabel: 'Fast' }
    ]
  },
  recreational: {
    label: 'Recreational Check-In',
    description: 'Emphasis: consistency, energy/sleep/stress, and weight trend momentum.',
    fields: [
      { key: 'consistency', label: 'Consistency This Week', kind: 'slider', minLabel: 'Off Track', maxLabel: 'Dialed' },
      { key: 'weightTrend', label: 'Weight Trend Confidence', kind: 'slider', minLabel: 'Unclear', maxLabel: 'On Track' }
    ]
  }
});
const CHECKIN_FIELD_FALLBACKS = Object.freeze({
  hunger: 'hunger',
  digestion: 'digestion',
  prepReadiness: 'trainingPerformance',
  strengthCardioBalance: 'trainingPerformance',
  consistency: 'trainingPerformance',
  weightTrend: 'bodyweight'
});
const CHECKIN_TRAINING_PERFORMANCE_BY_ARCHETYPE = Object.freeze({
  bodybuilder: 'prepReadiness',
  powerlifter: 'squatReadiness',
  hybrid: 'strengthCardioBalance',
  recreational: 'consistency'
});

function getCheckInArchetype(userId) {
  const direct = typeof window.getAthleteArchetype === 'function'
    ? window.getAthleteArchetype(userId)
    : null;
  return normalizeArchetype(direct || getHomeAthleteArchetype(null, userId));
}

function renderCheckInArchetypeFields(archetype, sourceEntry = null) {
  const schema = CHECKIN_ARCHETYPE_SCHEMAS[archetype] || CHECKIN_ARCHETYPE_SCHEMAS.hybrid;
  const title = document.getElementById('checkInArchetypeSectionTitle');
  if (title) title.textContent = schema.label;
  const description = document.getElementById('checkInArchetypeSectionDescription');
  if (description) description.textContent = schema.description;
  const container = document.getElementById('checkInArchetypeFields');
  if (!container) return;

  container.innerHTML = schema.fields.map((field) => `
    <div class="checkin-slider-field">
      <div class="checkin-slider-header"><span class="checkin-slider-title">${field.label}</span><strong class="checkin-slider-value" id="checkInFieldValue_${field.key}">5</strong></div>
      <input
        type="range"
        min="1"
        max="10"
        step="1"
        value="5"
        id="checkInField_${field.key}"
        data-checkin-field="${field.key}"
        data-value-target="checkInFieldValue_${field.key}">
      <div class="checkin-slider-labels"><span>${field.minLabel}</span><span>${field.maxLabel}</span></div>
    </div>
  `).join('');

  if (sourceEntry) hydrateCheckInArchetypeFields(sourceEntry);
}

function getCheckInArchetypeMetricValue(checkIn, metricKey) {
  if (!checkIn) return '';
  const direct = checkIn?.archetypeMetrics?.[metricKey];
  if (direct !== undefined && direct !== null && direct !== '') return direct;
  const legacyField = CHECKIN_FIELD_FALLBACKS[metricKey];
  if (legacyField && checkIn[legacyField] !== undefined && checkIn[legacyField] !== null && checkIn[legacyField] !== '') {
    return checkIn[legacyField];
  }
  return '';
}

function hydrateCheckInArchetypeFields(checkIn) {
  const fields = document.querySelectorAll('#checkInArchetypeFields [data-checkin-field]');
  fields.forEach((el) => {
    const metricKey = el.getAttribute('data-checkin-field');
    if (!metricKey || el.value) return;
    el.value = getSafeSliderValue(getCheckInArchetypeMetricValue(checkIn, metricKey));
  });
}

function readCheckInArchetypeMetrics() {
  const metrics = {};
  document.querySelectorAll('#checkInArchetypeFields [data-checkin-field]').forEach((el) => {
    const key = el.getAttribute('data-checkin-field');
    if (!key) return;
    metrics[key] = el.value || '';
  });
  return metrics;
}

function getCheckInPhaseState() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  return window.prepModeApi?.getCurrentPhaseState?.(userId) || {};
}

/**
 * Auto-fill the cardioAdherence slider (1–10) from this week's cardio log.
 * Only sets a value if the slider hasn't already been manually adjusted.
 * Mapping: sessions ≥ target → 10, 0 sessions → 1, proportional in between.
 */
function autoFillCardioAdherenceSlider(userId) {
  const slider = document.getElementById('checkInField_cardioAdherence');
  if (!slider) return; // field not shown for this archetype

  // Don't overwrite if user already moved the slider away from the default (5)
  if (slider.dataset.userEdited === 'true') return;

  const log = JSON.parse(localStorage.getItem(`cardioLog_${userId}`)) || [];
  if (!log.length) return;

  // Determine "this week" window (Mon–Sun)
  const today = new Date();
  const dayOfWeek = (today.getDay() + 6) % 7; // 0 = Mon … 6 = Sun
  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - dayOfWeek);
  weekStart.setHours(0, 0, 0, 0);
  const weekStartStr = localDateKey(weekStart);
  const todayStr     = localDateKey(today);

  const sessionsThisWeek = log.filter(e => e.date >= weekStartStr && e.date <= todayStr).length;
  if (sessionsThisWeek === 0) return; // leave slider at default

  // Pull weekly cardio target from settings; default 3 sessions/week
  const settings  = JSON.parse(localStorage.getItem(`settings_${userId}`) || '{}');
  const target    = settings?.profile?.goals?.cardioSessionsPerWeek || 3;

  const pct   = Math.min(sessionsThisWeek / target, 1);
  const score = Math.max(1, Math.min(10, Math.round(1 + pct * 9)));

  slider.value = score;
  const display = document.getElementById('checkInFieldValue_cardioAdherence');
  if (display) display.textContent = score;

  // Apply colour coding that bindCheckInSliderDisplays normally handles
  if (score >= 7) display?.setAttribute('data-score-high', '');
  else if (score >= 4) display?.setAttribute('data-score-mid', '');
  else display?.setAttribute('data-score-low', '');

  // Tag with a hint so the UI can show "auto-filled"
  slider.dataset.autoFilled = 'true';
  const header = slider.closest('.checkin-slider-field')?.querySelector('.checkin-slider-title');
  if (header && !header.querySelector('.ci-autofill-tag')) {
    const tag = document.createElement('span');
    tag.className = 'ci-autofill-tag';
    tag.textContent = ` (${sessionsThisWeek}/${target} sessions)`;
    tag.style.cssText = 'font-size:0.7rem;color:var(--text-muted);font-weight:400;';
    header.appendChild(tag);
  }
}

function mxEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Layer a tappable 1-10 scale over each check-in slider. The native
 * <input type="range"> stays in the DOM (visually hidden) as the single
 * source of truth: saveWeeklyCheckIn, hydration and the cardio auto-fill
 * all keep reading/writing slider.value. Taps write the value and fire the
 * slider's own input handler so the numeric readout stays correct.
 */
function enhanceCheckInScales() {
  document.querySelectorAll('#checkInTab .checkin-slider-field').forEach(field => {
    const slider = field.querySelector('input[type="range"]');
    if (!slider || field.querySelector('.ci-scale')) return;
    const title = (field.querySelector('.checkin-slider-title')?.textContent || 'Rating').trim();
    const min = Number(slider.min || 1);
    const max = Number(slider.max || 10);
    const scale = document.createElement('div');
    scale.className = 'ci-scale';
    scale.setAttribute('role', 'group');
    scale.setAttribute('aria-label', title);
    for (let n = min; n <= max; n++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ci-step';
      btn.dataset.n = String(n);
      btn.textContent = String(n);
      btn.setAttribute('aria-label', title + ' ' + n + ' of ' + max);
      btn.addEventListener('click', () => {
        slider.value = String(n);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        syncCheckInScales();
      });
      scale.appendChild(btn);
    }
    slider.parentNode.insertBefore(scale, slider);
    slider.setAttribute('tabindex', '-1');
    slider.setAttribute('aria-hidden', 'true');
  });
  syncCheckInScales();
}

function syncCheckInScales() {
  document.querySelectorAll('#checkInTab .checkin-slider-field').forEach(field => {
    const slider = field.querySelector('input[type="range"]');
    if (!slider) return;
    const v = Number(slider.value) || 0;
    field.querySelectorAll('.ci-step').forEach(btn => {
      const n = Number(btn.dataset.n);
      btn.classList.toggle('on', n <= v);
      btn.setAttribute('aria-pressed', n === v ? 'true' : 'false');
    });
  });
}
window.syncCheckInScales = syncCheckInScales;

// The coach's own check-in questions, each with a free-text answer. Answers
// already saved for the chosen date are filled back in; typing is kept
// across re-renders.
function renderCoachCheckInQuestions(userId) {
  const card = document.getElementById('checkInCoachQuestionsCard');
  const box = document.getElementById('checkInCoachQuestions');
  if (!card || !box) return;
  const questions = typeof window.coachCheckInQuestions === 'function' ? window.coachCheckInQuestions() : [];
  card.hidden = !questions.length;
  if (!questions.length) { box.innerHTML = ''; return; }
  const date = document.getElementById('checkInDateInput')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const saved = (window.checkinEngine.loadCheckIns(userId).find(e => e.date === date) || {}).coachAnswers || [];
  const typed = {};
  box.querySelectorAll('textarea[data-coach-q]').forEach(t => { typed[t.dataset.coachQ] = t.value; });
  box.innerHTML = '';
  questions.forEach(q => {
    const field = document.createElement('div');
    field.className = 'ci-field ci-field-full';
    const label = document.createElement('label');
    label.textContent = q;
    const input = document.createElement('textarea');
    input.dataset.coachQ = q;
    input.maxLength = 500;
    input.rows = 2;
    input.value = typed[q] !== undefined ? typed[q] : ((saved.find(x => x.q === q) || {}).a || '');
    label.appendChild(input);
    field.appendChild(label);
    box.appendChild(field);
  });
}

function readCoachCheckInAnswers() {
  return Array.from(document.querySelectorAll('#checkInCoachQuestions textarea[data-coach-q]'))
    .map(t => ({ q: t.dataset.coachQ, a: t.value.trim() }))
    .filter(x => x.a);
}

function renderCheckInTab() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId || !window.checkinEngine) return;
  renderCoachCheckInQuestions(userId);
  const archetype = getCheckInArchetype(userId);

  const phaseState = getCheckInPhaseState();
  const checkInHeader = getTimelineHeaderLabel(phaseState, userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)));
  const nextDate = window.checkinEngine.getNextCheckInDate(phaseState);
  const nextDateEl = document.getElementById('checkInNextDate');
  if (nextDateEl) {
    let dueChip = '';
    const due = new Date(`${nextDate}T00:00:00`);
    if (!isNaN(due.getTime())) {
      const days = Math.round((due - new Date(new Date().toDateString())) / 86400000);
      const label = days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue`
        : days === 0 ? 'Due today'
        : `Due in ${days} day${days === 1 ? '' : 's'}`;
      dueChip = `<span class="mx-chip ${days < 0 ? 'mx-chip--red' : 'mx-chip--brass'}">${label}</span>`;
    }
    nextDateEl.innerHTML = `
      <div class="ci-phase-top"><span class="mx-kicker">Next scheduled check-in</span>${dueChip}</div>
      <div class="ci-phase-title">${mxEsc(checkInHeader)}</div>
      <div class="mx-meta">${mxEsc(nextDate)}</div>`;
  }

  const dateInput = document.getElementById('checkInDateInput');
  if (dateInput && !dateInput.value) {
    dateInput.value = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  }

  const phaseInput = document.getElementById('checkInPhaseInput');
  if (phaseInput && !phaseInput.value) {
    phaseInput.value = phaseState.mode || 'improvement';
  }

  const checkIns = window.checkinEngine.loadCheckIns(userId);
  const latestCheckIn = Array.isArray(checkIns) && checkIns.length ? checkIns[0] : null;
  renderCheckInArchetypeFields(archetype, latestCheckIn);
  bindCheckInWeighInPrefill(userId);
  prefillCheckInBodyweightFromWeighIns(userId);
  hydrateCheckInFormFromLatestEntry(checkIns);
  renderCheckInPosingPhotos();
  window.renderCheckInDetailForm?.(userId, {
    date: dateInput?.value,
    // Questions the archetype card already asks are left out.
    archetypeKeys: (CHECKIN_ARCHETYPE_SCHEMAS[archetype] || CHECKIN_ARCHETYPE_SCHEMAS.hybrid).fields.map(f => f.key)
  });
  bindCheckInSliderDisplays();
  autoFillCardioAdherenceSlider(userId);
  enhanceCheckInScales();

  const timeline = document.getElementById('checkInTimeline');
  if (!timeline) return;

  const entriesWithInsights = window.checkinEngine.getCheckInInsightTimeline?.(checkIns) || checkIns;
  const groupedTimeline = window.checkinEngine.groupCheckInsForTimeline?.(entriesWithInsights) || [];
  if (!groupedTimeline.length) {
    timeline.innerHTML = `<div class="ci-timeline-empty">No check-ins logged yet.<span class="ui-icon">${ICONS.clipboard}</span></div>`;
    return;
  }

  // Week-over-week deltas against the previous chronological check-in.
  const chrono = (Array.isArray(checkIns) ? checkIns : []).filter(c => c && c.date).slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const prevByDate = {};
  chrono.forEach((c, i) => { if (i > 0) prevByDate[c.date] = chrono[i - 1]; });
  const _delta = (cur, prev, unit) => {
    const c = Number(cur), p = Number(prev);
    if (!Number.isFinite(c) || !Number.isFinite(p) || c === p) return '';
    const d = c - p;
    return `<span class="mx-delta mx-delta--flat">${d < 0 ? '▼' : '▲'} ${Math.abs(d).toFixed(1)} ${unit}</span>`;
  };

  function _statusLabel(status) {
    return {
      approved: `<span class="ui-icon">${ICONS.check}</span> Approved`,
      reviewed: `<span class="ui-icon">${ICONS.eye}</span> Reviewed`,
      needs_changes: `<span class="ui-icon">${ICONS.pencil}</span> Needs changes`,
      pending: `<span class="ui-icon">${ICONS.clock}</span> Pending`
    }[status] || `<span class="ui-icon">${ICONS.clock}</span> Pending`;
  }

  function _mini(label, val, brass) {
    const n = Number(val);
    const has = val !== '' && Number.isFinite(n);
    return `<div class="ci-tc-mini-i"><span class="mx-lbl">${label} <b>${has ? n : '—'}</b></span><div class="mx-meter mx-meter--thin${brass ? ' mx-meter--brass' : ''}"><i style="width:${has ? Math.max(0, Math.min(100, n * 10)) : 0}%"></i></div></div>`;
  }

  timeline.innerHTML = groupedTimeline.map((weeksOutGroup) => {
    const cards = weeksOutGroup.phaseWeeks.flatMap((phaseWeekGroup) =>
      phaseWeekGroup.entries.map((entry) => {
        const status  = entry.review?.status || 'pending';
        const energy  = entry.recoveryRatings?.energy || entry.energy || '';
        const sleep   = entry.recoveryRatings?.sleep  || entry.sleep  || '';
        const stress  = entry.recoveryRatings?.stress || entry.stress || '';
        const adjText = formatAdjustmentSummary(entry.adjustments);
        const insight = entry.insights?.summaryShort || '';
        const insightFull = (entry.insights?.summaryFull || []).join(' · ');
        const archetypeMetrics = formatCheckInArchetypeMetricSummary(entry);
        const prev = prevByDate[entry.date];
        const dateLabel = (() => {
          try { return new Date(entry.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); } catch { return entry.date; }
        })();
        const tags = [entry.phase, phaseWeekGroup.phaseWeekLabel].filter(Boolean)
          .map(t => `<span class="ci-tc-badge">${mxEsc(t)}</span>`).join('');
        const tiles = [
          entry.bodyweight ? `<div class="mx-stat"><span class="mx-stat-l">Weight</span><span class="mx-stat-v">${mxEsc(entry.bodyweight)}<small>kg</small></span>${_delta(entry.bodyweight, prev?.bodyweight, 'kg')}</div>` : '',
          entry.waist ? `<div class="mx-stat"><span class="mx-stat-l">Waist</span><span class="mx-stat-v">${mxEsc(entry.waist)}<small>cm</small></span>${_delta(entry.waist, prev?.waist, 'cm')}</div>` : ''
        ].filter(Boolean).join('');
        const hasRecovery = [energy, sleep, stress].some(v => v !== '');

        return `
          <article class="ci-tc" data-status="${mxEsc(status)}">
            <div class="ci-tc-header">
              <div class="ci-tc-head-l">
                <span class="ci-tc-date">${dateLabel}</span>
                ${tags ? `<div class="ci-tc-tags">${tags}</div>` : ''}
              </div>
              <span class="ci-tc-status-badge ${mxEsc(status)}">${_statusLabel(status)}</span>
            </div>
            ${tiles ? `<div class="mx-tiles mx-tiles--2">${tiles}</div>` : ''}
            ${hasRecovery ? `<div class="ci-tc-mini" role="img" aria-label="Energy ${energy || 'n/a'}, sleep ${sleep || 'n/a'}, stress ${stress || 'n/a'} out of 10">${_mini('Energy', energy)}${_mini('Sleep', sleep)}${_mini('Stress', stress, true)}</div>` : ''}
            ${archetypeMetrics ? `<div class="ci-tc-archetype">${mxEsc(archetypeMetrics)}</div>` : ''}
            ${(insight || insightFull) ? `<div class="ci-tc-insight"><span class="ui-icon">${ICONS.lightbulb}</span><span>${mxEsc(insight)}${insightFull ? `<br><span class="ci-tc-insight-full">${mxEsc(insightFull)}</span>` : ''}</span></div>` : ''}
            ${adjText && adjText !== 'No weekly adjustments logged.' ? `<div class="ci-tc-adjust"><span class="ui-icon">${ICONS.settings}</span><span>${mxEsc(adjText)}</span></div>` : ''}
            ${entry.notes ? `<div class="ci-tc-notes">"${mxEsc(entry.notes)}"</div>` : ''}
            ${(entry.coachNotes || entry.review?.coachActionItems) ? `
              <div class="ci-tc-coach">
                ${entry.coachNotes ? `<div><span class="mx-lbl">Coach</span> ${mxEsc(entry.coachNotes)}</div>` : ''}
                ${entry.review?.coachActionItems ? `<div><span class="mx-lbl">Action</span> ${mxEsc(entry.review.coachActionItems)}</div>` : ''}
              </div>` : ''}
            <div class="ci-thread" data-ci-thread="${mxEsc(entry.date)}" hidden></div>
          </article>`;
      })
    ).join('');

    return `
      <div class="ci-timeline-group">
        <div class="ci-timeline-group-label">${mxEsc(weeksOutGroup.weeksOutLabel)}</div>
        ${cards}
      </div>`;
  }).join('');
  // Coach comments and the reply box under each check-in (src/js/coach-photos.js).
  window.CoachPhotos?.hydrateThreads?.(timeline);
  generateCheckInSummary();
}

function getSafeSliderValue(value, fallback = 5) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(fallback);
  return String(Math.min(10, Math.max(1, Math.round(numeric))));
}

function hydrateCheckInFormFromLatestEntry(checkIns) {
  if (!Array.isArray(checkIns) || !checkIns.length) return;
  const latest = checkIns.reduce((currentLatest, item) => {
    if (!currentLatest) return item;
    const currentDate = new Date(currentLatest.date || 0).getTime();
    const candidateDate = new Date(item.date || 0).getTime();
    return candidateDate >= currentDate ? item : currentLatest;
  }, null);
  if (!latest) return;

  const setValueIfEmpty = (id, value, formatter) => {
    const el = document.getElementById(id);
    if (!el || el.value) return;
    el.value = formatter ? formatter(value) : (value ?? '');
  };

  // Bodyweight comes from the weigh-in log (see prefillCheckInBodyweightFromWeighIns);
  // only fall back to last week's check-in when no recent weigh-in exists.
  const bodyweightInput = document.getElementById('checkInBodyweightInput');
  if (bodyweightInput && !bodyweightInput.value && latest.bodyweight !== '' && latest.bodyweight != null) {
    bodyweightInput.value = latest.bodyweight;
    bodyweightInput.dataset.autofill = 'last-check-in';
  }
  setValueIfEmpty('checkInWaistInput', latest.waist);
  setValueIfEmpty('checkInPhaseInput', latest.phase);
  setValueIfEmpty('checkInWeekLabelInput', latest.weekLabel);
  setValueIfEmpty('checkInNotesInput', latest.notes);
  setValueIfEmpty('checkInCoachNotesInput', latest.coachNotes);
  setValueIfEmpty('checkInCoachActionItemsInput', latest.review?.coachActionItems);
  setValueIfEmpty('checkInReviewStatusInput', latest.review?.status || 'pending');

  setValueIfEmpty('checkInEnergyInput', latest.energy, (value) => getSafeSliderValue(value));
  setValueIfEmpty('checkInSleepInput', latest.sleep, (value) => getSafeSliderValue(value));
  setValueIfEmpty('checkInStressInput', latest.stress, (value) => getSafeSliderValue(value));
  hydrateCheckInArchetypeFields(latest);
  const adjustmentToggles = [
    ['checkInAdjustmentMacrosChanged', latest.adjustments?.macrosChanged],
    ['checkInAdjustmentCardioChanged', latest.adjustments?.cardioChanged],
    ['checkInAdjustmentStepsChanged', latest.adjustments?.stepsChanged],
    ['checkInAdjustmentRefeedAdded', latest.adjustments?.refeedAdded]
  ];
  adjustmentToggles.forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el && !el.checked && value) el.checked = true;
  });
  setValueIfEmpty('checkInAdjustmentMacrosNotes', latest.adjustments?.macrosNotes);
  setValueIfEmpty('checkInAdjustmentCardioNotes', latest.adjustments?.cardioNotes);
  setValueIfEmpty('checkInAdjustmentStepsNotes', latest.adjustments?.stepsNotes);
  setValueIfEmpty('checkInAdjustmentRefeedNotes', latest.adjustments?.refeedNotes);
}

// Fill the check-in bodyweight from the Weight tab's weigh-in log for the
// selected date. Only overwrites the field when it is empty or was itself
// auto-filled, so a value the user typed is never replaced.
function prefillCheckInBodyweightFromWeighIns(userId) {
  const input = document.getElementById('checkInBodyweightInput');
  const hint = document.getElementById('checkInBodyweightSource');
  if (!input || !window.checkinEngine?.loadWeighIns) return;
  if (input.value && !input.dataset.autofill) return;

  const date = document.getElementById('checkInDateInput')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const match = window.checkinEngine.findWeighInForDate(window.checkinEngine.loadWeighIns(userId), date);
  if (match) {
    input.value = match.weightKg;
    input.dataset.autofill = 'weigh-in';
    if (hint) {
      hint.textContent = match.date === date ? 'From your weigh-in log' : `From your ${match.date} weigh-in`;
      hint.style.display = '';
    }
  } else {
    if (input.dataset.autofill === 'weigh-in') {
      input.value = '';
      delete input.dataset.autofill;
    }
    if (hint) hint.style.display = 'none';
  }
}

function bindCheckInWeighInPrefill(userId) {
  const input = document.getElementById('checkInBodyweightInput');
  const dateInput = document.getElementById('checkInDateInput');
  if (input && !input.dataset.weighInBound) {
    input.dataset.weighInBound = '1';
    input.addEventListener('input', () => {
      delete input.dataset.autofill;
      const hint = document.getElementById('checkInBodyweightSource');
      if (hint) hint.style.display = 'none';
    });
  }
  if (dateInput && !dateInput.dataset.weighInBound) {
    dateInput.dataset.weighInBound = '1';
    dateInput.addEventListener('change', () => prefillCheckInBodyweightFromWeighIns(userId));
  }
}

function bindCheckInSliderDisplays() {
  const sliders = document.querySelectorAll('#checkInTab input[type="range"][data-value-target]');
  sliders.forEach((slider) => {
    const targetId = slider.getAttribute('data-value-target');
    const valueEl = targetId ? document.getElementById(targetId) : null;
    const updateValue = () => {
      if (!valueEl) return;
      valueEl.textContent = slider.value || '';
      const min = Number(slider.min || 0);
      const max = Number(slider.max || 10);
      const current = Number(slider.value || min);
      const percent = max > min ? ((current - min) / (max - min)) * 100 : 0;
      slider.style.setProperty('--checkin-slider-progress', `${Math.max(0, Math.min(100, percent))}%`);
    };
    slider.oninput = () => { slider.dataset.userEdited = 'true'; updateValue(); };
    updateValue();
  });
}

function readCheckInAdjustmentPayload() {
  return {
    macrosChanged: !!document.getElementById('checkInAdjustmentMacrosChanged')?.checked,
    macrosNotes: document.getElementById('checkInAdjustmentMacrosNotes')?.value || '',
    cardioChanged: !!document.getElementById('checkInAdjustmentCardioChanged')?.checked,
    cardioNotes: document.getElementById('checkInAdjustmentCardioNotes')?.value || '',
    stepsChanged: !!document.getElementById('checkInAdjustmentStepsChanged')?.checked,
    stepsNotes: document.getElementById('checkInAdjustmentStepsNotes')?.value || '',
    refeedAdded: !!document.getElementById('checkInAdjustmentRefeedAdded')?.checked,
    refeedNotes: document.getElementById('checkInAdjustmentRefeedNotes')?.value || ''
  };
}

function formatAdjustmentSummary(adjustments) {
  const source = adjustments || {};
  const flags = [
    ['Macros', source.macrosChanged, source.macrosNotes],
    ['Cardio', source.cardioChanged, source.cardioNotes],
    ['Steps', source.stepsChanged, source.stepsNotes],
    ['Refeed', source.refeedAdded, source.refeedNotes]
  ].filter((item) => item[1]);
  if (!flags.length) return 'No weekly adjustments logged.';
  return flags.map(([label, _changed, notes]) => `${label}${notes ? ` (${notes})` : ''}`).join(' · ');
}

function formatCheckInArchetypeMetricSummary(checkIn) {
  const archetype = normalizeArchetype(checkIn?.archetype);
  const schema = CHECKIN_ARCHETYPE_SCHEMAS[archetype] || CHECKIN_ARCHETYPE_SCHEMAS.hybrid;
  const values = (schema.fields || []).map((field) => {
    const value = getCheckInArchetypeMetricValue(checkIn, field.key);
    return `${field.label}: ${value || '—'}`;
  });
  if (values.length) return values.join(' · ');
  return `Hunger: ${checkIn?.hunger || '—'} · Digestion: ${checkIn?.digestion || '—'} · Training: ${checkIn?.trainingPerformance || '—'}`;
}

function buildCheckInSummaryPayload(checkIn) {
  if (!checkIn) return null;
  const insights = checkIn.insights?.summaryShort || 'Trend intelligence will build after more entries.';
  const adjustmentsSummary = formatAdjustmentSummary(checkIn.adjustments);
  return {
    date: checkIn.date,
    phase: checkIn.phase,
    weekLabel: checkIn.weekLabel || checkIn.phaseWeekLabel,
    metrics: {
      bodyweight: checkIn.bodyweight || '',
      waist: checkIn.waist || '',
      energy: checkIn.energy || '',
      sleep: checkIn.sleep || '',
      stress: checkIn.stress || '',
      archetypeSummary: formatCheckInArchetypeMetricSummary(checkIn),
      trainingPerformance: checkIn.trainingPerformance || ''
    },
    archetype: normalizeArchetype(checkIn.archetype),
    archetypeMetrics: checkIn.archetypeMetrics || {},
    athleteNotes: checkIn.notes || '',
    coachNotes: checkIn.coachNotes || '',
    reviewStatus: checkIn.review?.status || 'pending',
    coachActionItems: checkIn.review?.coachActionItems || '',
    adjustmentsSummary,
    trendSummary: insights
  };
}

function generateCheckInSummary() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const output = document.getElementById('checkInSummaryOutput');
  if (!output || !window.checkinEngine || !userId) return null;
  const timeline = window.checkinEngine.getCheckInInsightTimeline?.(window.checkinEngine.loadCheckIns(userId)) || [];
  const activeDate = document.getElementById('checkInDateInput')?.value;
  const selected = timeline.find((entry) => entry.date === activeDate) || timeline[0];
  if (!selected) {
    output.textContent = 'No check-ins available for summary export yet.';
    return null;
  }
  const payload = buildCheckInSummaryPayload(selected);
  const pts = timeline.filter(e => Number(e.bodyweight) > 0).slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-6);
  let spark = '';
  if (pts.length >= 2) {
    const vals = pts.map(p => Number(p.bodyweight));
    const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
    const xs = vals.map((_, i) => 12 + (i * 276) / (vals.length - 1));
    const ys = vals.map(v => 10 + ((hi - v) / span) * 48);
    const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
    const area = `${line} L${xs[xs.length - 1].toFixed(1)} 76 L${xs[0].toFixed(1)} 76 Z`;
    const dots = xs.map((x, i) => i === xs.length - 1
      ? `<circle cx="${x.toFixed(1)}" cy="${ys[i].toFixed(1)}" r="5" stroke="#101614" stroke-width="2" style="fill: var(--green-90)"/>`
      : `<circle cx="${x.toFixed(1)}" cy="${ys[i].toFixed(1)}" r="3.5" fill="#101614" stroke-width="2" style="stroke: var(--green-70)"/>`).join('');
    const change = vals[vals.length - 1] - vals[0];
    spark = `
      <div>
        <div class="ci-spark-cap"><span class="mx-lbl">Bodyweight · last ${pts.length}</span><span class="mx-delta mx-delta--flat">${change === 0 ? 'no change' : (change < 0 ? '▼ ' : '▲ ') + Math.abs(change).toFixed(1) + ' kg'}</span></div>
        <svg class="ci-spark" viewBox="0 0 300 76" role="img" aria-label="Bodyweight from ${vals[0]} to ${vals[vals.length - 1]} kg over ${pts.length} check-ins">
          <defs><linearGradient id="ciSparkFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-opacity="0.35" style="stop-color: var(--green-70)"/><stop offset="1" stop-opacity="0" style="stop-color: var(--green-70)"/></linearGradient></defs>
          <path d="${area}" fill="url(#ciSparkFill)"/>
          <path d="${line}" fill="none" style="stroke: var(--green-90)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          ${dots}
        </svg>
      </div>`;
  }
  const chips = [payload.phase, payload.weekLabel, payload.archetype].filter(Boolean)
    .map(t => `<span class="mx-chip mx-chip--sm">${mxEsc(t)}</span>`).join('');
  output.innerHTML = `
    <div class="ci-sum-head"><strong>${mxEsc(payload.date)}</strong>${chips}</div>
    <div class="mx-tiles">
      <div class="mx-stat"><span class="mx-stat-l">Weight</span><span class="mx-stat-v">${mxEsc(payload.metrics.bodyweight || '—')}</span></div>
      <div class="mx-stat"><span class="mx-stat-l">Waist</span><span class="mx-stat-v">${mxEsc(payload.metrics.waist || '—')}</span></div>
      <div class="mx-stat"><span class="mx-stat-l">Perf</span><span class="mx-stat-v">${mxEsc(payload.metrics.trainingPerformance || '—')}</span></div>
    </div>
    ${spark}
    <dl class="ci-sum-list">
      <div><dt>Archetype focus</dt><dd>${mxEsc(payload.metrics.archetypeSummary)}</dd></div>
      <div><dt>Adjustments</dt><dd>${mxEsc(payload.adjustmentsSummary)}</dd></div>
      <div><dt>Review</dt><dd>${mxEsc(payload.reviewStatus)}${payload.coachActionItems ? ` · Action items: ${mxEsc(payload.coachActionItems)}` : ''}</dd></div>
      <div><dt>Trend</dt><dd>${mxEsc(payload.trendSummary)}</dd></div>
    </dl>
  `;
  return payload;
}

function exportCheckInSummary(format = 'json') {
  const payload = generateCheckInSummary();
  if (!payload) return;
  const exportBody = format === 'txt'
    ? [
      `Check-In Summary (${payload.date})`,
      `Phase: ${payload.phase} | Week: ${payload.weekLabel}`,
      `Archetype: ${payload.archetype}`,
      `Bodyweight: ${payload.metrics.bodyweight || '—'}, Waist: ${payload.metrics.waist || '—'}`,
      `Recovery: Energy ${payload.metrics.energy || '—'}, Sleep ${payload.metrics.sleep || '—'}, Stress ${payload.metrics.stress || '—'}`,
      `Archetype Focus: ${payload.metrics.archetypeSummary}`,
      `Performance: ${payload.metrics.trainingPerformance || '—'}`,
      `Adjustments: ${payload.adjustmentsSummary}`,
      `Athlete Notes: ${payload.athleteNotes || '—'}`,
      `Coach Notes: ${payload.coachNotes || '—'}`,
      `Review Status: ${payload.reviewStatus}`,
      `Coach Action Items: ${payload.coachActionItems || '—'}`,
      `Trend Summary: ${payload.trendSummary}`
    ].join('\n')
    : JSON.stringify(payload, null, 2);
  const blob = new Blob([exportBody], { type: format === 'txt' ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `checkin-summary-${payload.date}.${format === 'txt' ? 'txt' : 'json'}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Populate the comparison date picker from historical check-ins that have photos */
function populatePhotoCompareSelect() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId || !window.checkinEngine) return;
  const sel = document.getElementById('photoCompareSelect');
  if (!sel) return;
  const checkIns = window.checkinEngine.loadCheckIns(userId) || [];
  const withPhotos = checkIns.filter(e => e.frontPhoto || e.sidePhoto || e.backPhoto);
  const current = sel.value;
  sel.innerHTML = '<option value="">-- Select a previous check-in --</option>' +
    withPhotos.map(e => `<option value="${e.date}">${e.date}</option>`).join('');
  if (current) sel.value = current;
  // Show empty state if no historical photos
  const empty = document.getElementById('photoComparisonEmpty');
  if (empty) empty.style.display = withPhotos.length ? 'none' : '';
}

function renderPhotoComparison() {
  const sel = document.getElementById('photoCompareSelect');
  const date = sel?.value;
  const grid = document.getElementById('photoComparisonGrid');
  const empty = document.getElementById('photoComparisonEmpty');
  if (!date || !grid) { if(grid) grid.style.display='none'; return; }

  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const checkIns = window.checkinEngine?.loadCheckIns(userId) || [];
  const entry = checkIns.find(e => e.date === date);
  if (!entry) { grid.style.display = 'none'; return; }

  // "now" = latest photo stored for current user
  const nowFront = localStorage.getItem(`progressPhoto_${userId}_front`) || '';
  const oldFront = entry.frontPhoto || '';

  const imgOld = document.getElementById('photoCompare_front_old');
  const imgNew = document.getElementById('photoCompare_front_new');
  if (imgOld) { imgOld.src = oldFront; imgOld.style.opacity = oldFront ? '1' : '0.3'; }
  if (imgNew) { imgNew.src = nowFront; imgNew.style.opacity = nowFront ? '1' : '0.3'; }

  grid.style.display = '';
  if (empty) empty.style.display = 'none';
}

// ── Pro user gate ─────────────────────────────────────────────────────────────
// Every AI feature is Pro (admins included) — see hasPaidAccess(). The server
// refuses AI requests from free accounts too.
function isProUser() {
  return hasPaidAccess();
}

// ── AI check-in summary ───────────────────────────────────────────────────────
async function requestAiCheckInSummary(draft, compliancePercent, opts) {
  const card = document.getElementById('checkInAiSummaryCard');
  if (!card) return;

  // Free accounts: no automatic summary and never an upgrade prompt right
  // after a basic task. While they have free AI uses left, offer a button
  // that spends one; with none left, show nothing.
  if (!isProUser() && !(opts && opts.tapped)) {
    const usage = window.PocketCoachAiUsage;
    const left = usage ? usage.remaining() : null;
    if (!left) {
      card.style.display = 'none';
      card.innerHTML = '';
      return;
    }
    card.style.display = '';
    card.innerHTML = `
      <div class="ci-ai-card">
        <span class="ci-ai-label"><span class="ui-icon">${ICONS.sparkles}</span> AI Summary</span>
        <button type="button" class="ci-ai-offer-btn">Summarise this check-in</button>
        <p class="ai-usage-note" data-ai-usage hidden></p>
      </div>`;
    usage.render();
    card.querySelector('.ci-ai-offer-btn').addEventListener('click', () => {
      if (typeof window.markAiUserAction === 'function') window.markAiUserAction('checkin-summary');
      requestAiCheckInSummary(draft, compliancePercent, { tapped: true });
    });
    return;
  }

  // Show loading state
  card.style.display = '';
  card.innerHTML = `
    <div class="ci-ai-card">
      <span class="ci-ai-label"><span class="ui-icon">${ICONS.sparkles}</span> AI Summary</span>
      <div class="ci-ai-loading">
        <div class="ci-ai-spinner"></div>
        <span>Generating your summary…</span>
      </div>
    </div>`;

  const phaseState = getCheckInPhaseState();
  const goalRaw = String(phaseState.mode || draft.phase || 'maintain').toLowerCase();
  const goal = goalRaw.includes('cut') ? 'cut' : goalRaw.includes('bulk') ? 'bulk' : 'maintain';

  // Previous bodyweight for delta
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const allCheckIns = window.checkinEngine?.loadCheckIns(userId) || [];
  const prior = allCheckIns
    .filter(c => c.date < draft.date && c.bodyweight)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const bodyweightLastWeek = prior ? Number(prior.bodyweight) : null;

  const payload = {
    sleep:               Number(draft.sleep)               || 5,
    energy:              Number(draft.energy)              || 5,
    stress:              Number(draft.stress)              || 5,
    hunger:              Number(draft.hunger)              || '',
    digestion:           Number(draft.digestion)           || '',
    trainingPerformance: Number(draft.trainingPerformance) || '',
    bodyweightThisWeek:  Number(draft.bodyweight)          || 0,
    bodyweightLastWeek,
    compliancePercent:   Number(compliancePercent)         || 0,
    adjustmentNotes:     draft.notes || '',
    goal,
    archetype:           draft.archetype || 'bodybuilder',
  };

  try {
    const serverUrl = (typeof window.getServerUrl === 'function' ? window.getServerUrl() : null)
      || window.SERVER_URL
      || 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';
    const token = localStorage.getItem('authToken') || localStorage.getItem('token') || '';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const res = await fetch(`${serverUrl}/api/ai/checkin-summary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Server ${res.status}`);
    }

    const { summary } = await res.json();

    // Persist summary back onto the check-in record
    const entries = window.checkinEngine?.loadCheckIns(userId) || [];
    const idx = entries.findIndex(e => e.date === draft.date);
    if (idx !== -1) {
      entries[idx].aiSummary = summary;
      localStorage.setItem(`checkIns_${userId}`, JSON.stringify(entries));

    }

    card.innerHTML = `
      <div class="ci-ai-card">
        <span class="ci-ai-label"><span class="ui-icon">${ICONS.sparkles}</span> AI Summary</span>
        <p class="ci-ai-text">${summary.replace(/</g, '&lt;')}</p>
      </div>`;
  } catch (err) {
    const msg = err.name === 'AbortError'
      ? 'Summary timed out — try refreshing.'
      : err.message === 'AI_NOT_CONFIGURED'
        ? 'AI summaries not yet enabled on this server.'
        : 'Could not generate summary right now.';
    card.innerHTML = `
      <div class="ci-ai-card ci-ai-card--error">
        <span class="ci-ai-label"><span class="ui-icon">${ICONS.sparkles}</span> AI Summary</span>
        <p>${msg}</p>
      </div>`;
  }
}

// ── Posing photos on a check-in ────────────────────────────────────────────
// Photo sets from the Posing tab (camera check-ins and uploads) can be ticked
// onto a check-in. Linked coaches get them with the check-in
// (src/js/client-coaching.js pushCheckInPhotos); the photos stay on this
// device otherwise. Ticks are kept per check-in date until it is saved.
const _ciPosingPicks = { date: '', ids: null };

function checkInPosingChoices(userId, date) {
  const sessions = window.posingEngine?.getPosingHistory?.(userId, { limit: 200 }) || [];
  const checkIns = window.checkinEngine?.loadCheckIns?.(userId) || [];
  return window.checkinEngine?.posingPhotoChoices?.(sessions, checkIns, date) || { sets: [], picked: [] };
}

function getCheckInPosingPicks(userId, date) {
  if (_ciPosingPicks.date === date && Array.isArray(_ciPosingPicks.ids)) return _ciPosingPicks.ids.slice();
  return checkInPosingChoices(userId, date).picked;
}

function renderCheckInPosingPhotos() {
  const list = document.getElementById('ciPosingPhotosList');
  const desc = document.getElementById('ciPosingPhotosDesc');
  if (!list) return;
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const date = document.getElementById('checkInDateInput')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const { sets } = checkInPosingChoices(userId, date);
  const picked = new Set(getCheckInPosingPicks(userId, date));
  _ciPosingPicks.date = date;
  _ciPosingPicks.ids = sets.filter(s => picked.has(s.id)).map(s => s.id);

  const coached = localStorage.getItem(`coachLinked_${currentUser || localStorage.getItem('fitnessAppUser') || localStorage.getItem('username')}`) === 'true';
  if (desc) {
    desc.textContent = !sets.length
      ? 'No posing photos from the last two weeks. Take or upload some in the Posing tab, then add them here.'
      : coached
        ? 'Ticked photos are sent to your coach with this check-in (up to 10 photos).'
        : 'Ticked photos are saved with this check-in. Link a coach in Settings to send them.';
  }
  if (!sets.length) {
    list.innerHTML = `<button type="button" class="mx-outline mx-outline--block" onclick="showTab('posingTab')">Go to Posing</button>`;
    return;
  }
  list.innerHTML = sets.map(s => {
    const d = new Date(`${s.date}T00:00:00`);
    const label = isNaN(d.getTime()) ? s.date : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const kind = window.posingEngine?.isUpload?.(s) ? 'Uploaded' : 'Photo check-in';
    return `
      <label class="ci-posing-set">
        <input type="checkbox" value="${mxEsc(s.id)}" ${picked.has(s.id) ? 'checked' : ''} onchange="toggleCheckInPosingSet(this)">
        <span class="ci-posing-main">
          <span class="ci-posing-top"><b>${mxEsc(label)}</b><span class="mx-meta">${kind} · ${mxEsc(s.photoCount)} photo${s.photoCount === 1 ? '' : 's'}</span></span>
          <span class="posing-thumbs" data-posing-photos="${mxEsc(s.id)}"></span>
        </span>
      </label>`;
  }).join('');
  window.posingCapture?.hydrateHistoryThumbs?.(list, userId, 'checkin');
}

function toggleCheckInPosingSet(input) {
  const ids = new Set(_ciPosingPicks.ids || []);
  if (input.checked) ids.add(input.value); else ids.delete(input.value);
  _ciPosingPicks.ids = Array.from(document.querySelectorAll('#ciPosingPhotosList input[type="checkbox"]'))
    .map(el => el.value).filter(id => ids.has(id));
}
window.renderCheckInPosingPhotos = renderCheckInPosingPhotos;
window.toggleCheckInPosingSet = toggleCheckInPosingSet;

function saveWeeklyCheckIn(actor = 'athlete') {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  if (!userId || !window.checkinEngine) return;
  const archetype = getCheckInArchetype(userId);
  const archetypeMetrics = readCheckInArchetypeMetrics();
  const trainingMetricKey = CHECKIN_TRAINING_PERFORMANCE_BY_ARCHETYPE[archetype];

  const phaseState = getCheckInPhaseState();
  const dateValue = document.getElementById('checkInDateInput')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const phaseValue = document.getElementById('checkInPhaseInput')?.value || phaseState.mode || 'improvement';
  const manualWeekLabel = document.getElementById('checkInWeekLabelInput')?.value?.trim();

  const draft = {
    date: dateValue,
    phase: phaseValue,
    bodyweight: document.getElementById('checkInBodyweightInput')?.value || '',
    waist: document.getElementById('checkInWaistInput')?.value || '',
    energy: document.getElementById('checkInEnergyInput')?.value || '',
    sleep: document.getElementById('checkInSleepInput')?.value || '',
    stress: document.getElementById('checkInStressInput')?.value || '',
    archetype,
    archetypeMetrics,
    hunger: archetypeMetrics.hunger || '',
    digestion: archetypeMetrics.digestion || '',
    trainingPerformance: (trainingMetricKey && archetypeMetrics[trainingMetricKey]) || '',
    notes: document.getElementById('checkInNotesInput')?.value || '',
    coachNotes: document.getElementById('checkInCoachNotesInput')?.value || '',
    adjustments: readCheckInAdjustmentPayload(),
    review: {
      status: document.getElementById('checkInReviewStatusInput')?.value || 'pending',
      coachActionItems: document.getElementById('checkInCoachActionItemsInput')?.value || '',
      athleteSubmittedAt: actor === 'athlete' ? new Date().toISOString() : '',
      coachReviewedAt: actor === 'coach' ? new Date().toISOString() : ''
    },
    frontPhoto: document.getElementById('checkInFrontPhotoInput')?.value || '',
    sidePhoto: document.getElementById('checkInSidePhotoInput')?.value || '',
    backPhoto: document.getElementById('checkInBackPhotoInput')?.value || '',
    posingSessionIds: getCheckInPosingPicks(userId, dateValue),
    coachAnswers: readCoachCheckInAnswers(),
    detail: window.readCheckInDetailForm?.() || null
  };

  const currentEntries = window.checkinEngine.loadCheckIns(userId);
  const existingForDate = currentEntries.find((entry) => entry.date === draft.date);
  if (existingForDate) {
    draft.review.athleteSubmittedAt = draft.review.athleteSubmittedAt || existingForDate.review?.athleteSubmittedAt || '';
    draft.review.coachReviewedAt = draft.review.coachReviewedAt || existingForDate.review?.coachReviewedAt || '';
    // Re-saving keeps the photos already on this check-in (the photo inputs
    // only hold photos picked in this session) and the per-photo picks made
    // with "Send to coach" in the Posing tab.
    ['frontPhoto', 'sidePhoto', 'backPhoto'].forEach(k => { if (!draft[k] && existingForDate[k]) draft[k] = existingForDate[k]; });
    if (existingForDate.posingPhotoPicks) draft.posingPhotoPicks = existingForDate.posingPhotoPicks;
    // A coach review save has no question fields on screen: keep the athlete's answers.
    if (!document.querySelector('#checkInCoachQuestions textarea') && existingForDate.coachAnswers) draft.coachAnswers = existingForDate.coachAnswers;
    if (!document.querySelector('#checkInDetailSections [data-detail-choice]') && existingForDate.detail) draft.detail = existingForDate.detail;
  }

  draft.weekLabel = manualWeekLabel || window.checkinEngine.getWeekLabelForCheckIn(draft, phaseState);
  draft.phaseWeekLabel = draft.weekLabel;
  draft.recoveryRatings = {
    energy: draft.energy,
    sleep: draft.sleep,
    stress: draft.stress
  };
  window.checkinEngine.saveCheckIn(userId, draft, phaseState);
  if (typeof window.onRecoveryLogged === 'function') {
    window.onRecoveryLogged({
      date: draft.date,
      sleepHours: Number(draft.sleep) || 0,
      // Synced from the user's tracker when connected (activity-sync-bridge.js).
      hrv: window.activitySyncBridge?.getTodayHrv?.() || 0
    });
  }

  const weekLabelInput = document.getElementById('checkInWeekLabelInput');
  if (weekLabelInput) weekLabelInput.value = draft.weekLabel;

  const saveLabel = actor === 'coach' ? 'Coach review saved ✓' : `Check-in saved — ${draft.weekLabel || draft.date} ✓`;
  window.showToast?.(saveLabel, 'success', 3500);

  renderCheckInTab();
  generateCheckInSummary();

  // AI summary — only for athlete saves (not coach review edits)
  if (actor === 'athlete') {
    const aiCard = document.getElementById('checkInAiSummaryCard');
    if (aiCard) aiCard.style.display = 'none'; // reset from prior save
    const compPct = window.complianceEngine?.calculateWeeklyCompliance?.(
      userId, draft.date, draft.archetype
    )?.averagePercent ?? 0;
    requestAiCheckInSummary(draft, Math.round(compPct));
  }

  // Auto-navigate to history so the user sees their new entry + AI card
  switchCheckInTab('history');
}

window.saveWeeklyCheckIn = saveWeeklyCheckIn;
window.generateCheckInSummary = generateCheckInSummary;
window.exportCheckInSummary = exportCheckInSummary;

// ===== TRAINING LOG & TEMPLATES =====

function toggleWorkoutDetails(index) {
  const el = document.getElementById(`workoutDetails${index}`);
  el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

function calculateWorkoutVolume(workout) {
  let total = 0;
  // Guard matches calculateWorkoutVolume.js's tested behavior — several
  // callers pass workouts straight from a stored/history array where an
  // entry can be malformed or missing .log; this used to throw and could
  // crash whatever list was being rendered.
  if (!workout || !Array.isArray(workout.log)) {
    return total;
  }

  workout.log.forEach(entry => {
    const reps = entry.repsArray || [];
    const weights = entry.weightsArray || [];
    // Double-pulley cables count half the stack (machines.js).
    const f = (typeof entryLoadFactor === 'function' ? entryLoadFactor(entry, workout) : 1);

    for (let i = 0; i < reps.length; i++) {
      const rep = reps[i];
      const weight = weights[i] || 0;
      total += rep * weight * f;
    }
  });

  return total;
}


// entryIndex may be an array (a grouped exercise): removed highest first so
// the remaining indexes stay valid.
// "Replace Exercise" (card ⋮ menu): an inline picker in the card with
// same-muscle suggestions and the full exercise list (#exerciseSuggestions).
function openReplaceExercise(card, workoutIndex, entryIndexes) {
  if (!card) return;
  card.querySelector('.replace-ex')?.remove();
  const user = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${user}`)) || [];
  const entry = workouts[workoutIndex]?.log?.[entryIndexes[0]];
  if (!entry) return;
  const current = String(entry.exercise || '');
  const muscleOf = typeof getMuscleGroup === 'function' ? getMuscleGroup : null;
  const muscle = muscleOf ? muscleOf(current) : null;
  const names = Array.from(document.querySelectorAll('#exerciseSuggestions option')).map(o => o.value);
  // Closest lifts for the same muscle regions and the equipment at hand
  // (exercise-swaps.js); same-muscle names when it doesn't know the lift.
  const swaps = window.ExerciseSwaps;
  const inSession = (workouts[workoutIndex].log || []).map(e => e && e.exercise).filter(Boolean);
  const ranked = swaps ? swaps.rank(current, { gear: swaps.getGear(), muscle, exclude: inSession }) : [];
  const knows = !!swaps && swaps.rank(current, { gear: 'gym', muscle, exclude: inSession }).length > 0;
  const alternatives = !knows && muscle && muscle !== 'other'
    ? names.filter(n => n.toLowerCase() !== current.toLowerCase() && muscleOf(n) === muscle).slice(0, 6)
    : [];

  const box = document.createElement('div');
  box.className = 'replace-ex';
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  box.innerHTML = `
    <div class="replace-ex-head"><span class="replace-ex-kicker">Replace ${esc(current)}</span></div>
    ${knows ? `
      <div class="mx-segs replace-ex-gear" role="group" aria-label="Your equipment">
        ${swaps.GEAR.map(g => `<button type="button" data-gear="${g.id}" class="${g.id === swaps.getGear() ? 'active' : ''}" aria-pressed="${g.id === swaps.getGear()}">${g.label}</button>`).join('')}
      </div>
      ${ranked.length ? `<div class="replace-ex-chips">${ranked.map(r => `<button type="button" class="replace-ex-chip" data-name="${esc(r.name)}">${esc(r.name)}<small>${Math.round(r.match * 100)}% same regions · ${swaps.POSITION_LABEL[r.position]}</small></button>`).join('')}</div>`
        : '<p class="replace-ex-none">No close match with this equipment. Type any exercise below.</p>'}` : ''}
    ${alternatives.length ? `<div class="replace-ex-chips">${alternatives.map(n => `<button type="button" class="replace-ex-chip" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
    <div class="replace-ex-row">
      <input type="text" class="replace-ex-input" list="exerciseSuggestions" placeholder="Exercise name…" autocomplete="off" aria-label="New exercise">
      <button type="button" class="replace-ex-go">Replace</button>
      <button type="button" class="replace-ex-cancel" aria-label="Cancel">×</button>
    </div>`;
  box.addEventListener('click', e => e.stopPropagation());
  const input = box.querySelector('.replace-ex-input');
  const apply = name => {
    if (replaceLogExercise(workoutIndex, entryIndexes, name)) box.remove();
  };
  box.querySelectorAll('[data-gear]').forEach(b => b.addEventListener('click', () => {
    swaps.setGear(b.dataset.gear);
    openReplaceExercise(card, workoutIndex, entryIndexes);
  }));
  box.querySelectorAll('.replace-ex-chip').forEach(b => b.addEventListener('click', () => apply(b.dataset.name)));
  box.querySelector('.replace-ex-go').addEventListener('click', () => apply(input.value));
  box.querySelector('.replace-ex-cancel').addEventListener('click', () => box.remove());
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); apply(input.value); }
    if (e.key === 'Escape') box.remove();
  });
  const setList = card.querySelector('.set-list');
  if (setList) card.insertBefore(box, setList); else card.appendChild(box);
  input.focus();
}

// Swap a card's exercise for another. Returns true when something changed.
function replaceLogExercise(workoutIndex, entryIndexes, newName) {
  const name = String(newName || '').trim();
  if (!name) { window.showToast?.('Pick or type an exercise.', 'warn'); return false; }
  const user = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${user}`)) || [];
  const workout = workouts[workoutIndex];
  const sc = window.SetComplete;
  if (!workout || !Array.isArray(workout.log) || !sc?.replaceExercise) return false;
  const old = workout.log[entryIndexes[0]]?.exercise || '';
  if (old.trim().toLowerCase() === name.toLowerCase()) return false;
  const lastWeightFor = n => {
    try { const st = typeof getExerciseStats === 'function' ? getExerciseStats(n) : null; return st?.lastTopSet?.weight || 0; } catch { return 0; }
  };
  const next = sc.replaceExercise(workout.log, entryIndexes, name, { planned: sc.isPlannedWorkout(workout), lastWeightFor });
  if (!next) return false;
  workout.log = next;
  localStorage.setItem(`workouts_${user}`, JSON.stringify(workouts));
  if (typeof saveUserExercise === 'function') { try { saveUserExercise(name); } catch { /* optional */ } }
  if (typeof syncLocalHistoryFromWorkouts === 'function') syncLocalHistoryFromWorkouts();
  renderWorkouts();
  if (typeof window.renderSessionQueue === 'function') window.renderSessionQueue();
  if (typeof window.renderSessionSoFar === 'function') window.renderSessionSoFar();
  window.showToast?.(`${old} replaced with ${name}.`, 'success');
  return true;
}

// Move an exercise card up (-1) or down (+1) in its session.
function moveLogExercise(workoutIndex, entryIndexes, dir) {
  // Same store the ⋮ menu read the session from.
  const user = window.coachLoggingClient || currentUser;
  const workouts = JSON.parse(localStorage.getItem(`workouts_${user}`)) || [];
  const workout = workouts[workoutIndex];
  if (!workout || !Array.isArray(workout.log) || !window.sessionGrouping?.moveExercise) return;
  const moved = window.sessionGrouping.moveExercise(workout.log, entryIndexes, dir);
  if (!moved) return;
  workout.log = moved;
  localStorage.setItem(`workouts_${user}`, JSON.stringify(workouts));
  if (typeof syncLocalHistoryFromWorkouts === 'function') syncLocalHistoryFromWorkouts();
  renderWorkouts();
  if (typeof window.renderSessionQueue === 'function') window.renderSessionQueue();
}

function removeLogEntry(workoutIndex, entryIndex) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  const indexes = (Array.isArray(entryIndex) ? entryIndex : [entryIndex]).slice().sort((a, b) => b - a);
  indexes.forEach(i => workouts[workoutIndex].log.splice(i, 1));
  localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
  if (typeof syncLocalHistoryFromWorkouts === 'function') {
    syncLocalHistoryFromWorkouts();
  }
  renderWorkouts();
}

function removeWorkout(index) {
  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  if (confirm("Delete this entire workout?")) {
    workouts.splice(index, 1);
    localStorage.setItem(`workouts_${currentUser}`, JSON.stringify(workouts));
    if (typeof syncLocalHistoryFromWorkouts === 'function') {
      syncLocalHistoryFromWorkouts();
    }
    renderWorkouts();
  }
}

function buildWorkoutHistoryEntry(workout, index = 0) {
  if (!workout || !Array.isArray(workout.log) || !workout.log.length) return null;

  // One History row per exercise, sets in logged order.
  const log = window.sessionGrouping ? window.sessionGrouping.collapseSessionLog(workout.log) : workout.log;
  const sets = log.map(entry => {
    const reps = Array.isArray(entry.repsArray)
      ? entry.repsArray
          .filter(v => v !== null && v !== undefined && v !== '')
          .map(String)
          .join('/')
      : '';
    const weights = Array.isArray(entry.weightsArray)
      ? entry.weightsArray
          .filter(v => v !== null && v !== undefined && v !== '')
          .map(String)
          .join('/')
      : '';
    return {
      exercise: entry.exercise || 'Exercise',
      reps,
      weight: weights
    };
  });

  const notes = [];
  if (workout.notes) notes.push(workout.notes);
  if (Array.isArray(workout.restBreaks) && workout.restBreaks.length) {
    notes.push(`Rest: ${workout.restBreaks.join(', ')} min`);
  }

  const performedDate = workout.date || workout.performedAt || new Date().toISOString();

  return {
    id: workout.id || workout.historyId || `local-${performedDate}-${index}`,
    name: workout.title || workout.name || (performedDate ? `Workout on ${performedDate}` : 'Workout'),
    units: workout.log[0]?.unit || workout.unit || '',
    notes: notes.join('\n') || undefined,
    sets,
    performedAt: performedDate
  };
}

function syncLocalHistoryFromWorkouts() {
  const api = window.historyApi;
  if (!api || typeof api.saveWorkoutToLocal !== 'function') return;

  const workouts = JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
  if (!workouts.length) return;

  workouts.forEach((workout, index) => {
    const entry = buildWorkoutHistoryEntry(workout, index);
    if (!entry) return;

    const payload = { ...entry };
    if (entry.performedAt) {
      const performedDate = new Date(entry.performedAt);
      if (!isNaN(performedDate)) {
        payload.createdAt = performedDate.toISOString();
      }
    }

    api.saveWorkoutToLocal(payload);
  });

  if (typeof api.renderWorkoutHistory === 'function') {
    const workoutContainer = document.getElementById('logHistoryContainer');
    api.renderWorkoutHistory(workoutContainer);
  }
}

async function renderWorkoutHistory(container = document.getElementById('logHistoryContainer')) {
  const api = window.historyApi;
  if (!api || typeof api.renderWorkoutHistory !== 'function') {
    return;
  }

  await api.renderWorkoutHistory(container);
}

const BODYWEIGHT_PREF_KEY = 'tl_bodyweight_pref';
const BODYWEIGHT_CONVERSION_FACTOR = 2.20462;

function convertWeightValue(value, fromUnit, toUnit, decimals = 1) {
  if (typeof value !== 'number' || Number.isNaN(value)) return null;
  const normalizedFrom = fromUnit === 'lb' ? 'lb' : 'kg';
  const normalizedTo = toUnit === 'lb' ? 'lb' : 'kg';

  let converted = value;
  if (normalizedFrom !== normalizedTo) {
    if (normalizedFrom === 'kg' && normalizedTo === 'lb') {
      converted = value * BODYWEIGHT_CONVERSION_FACTOR;
    } else if (normalizedFrom === 'lb' && normalizedTo === 'kg') {
      converted = value / BODYWEIGHT_CONVERSION_FACTOR;
    }
  }

  if (typeof decimals === 'number' && decimals >= 0) {
    const multiplier = Math.pow(10, decimals);
    converted = Math.round(converted * multiplier) / multiplier;
  }

  return converted;
}

function getEntryWeightKg(entry) {
  if (!entry) return null;
  if (typeof entry.weightKg === 'number' && !Number.isNaN(entry.weightKg)) {
    return entry.weightKg;
  }
  let value = entry.weight;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    value = Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof value !== 'number' || Number.isNaN(value)) return null;
  const unit = entry.unit === 'lb' ? 'lb' : 'kg';
  const converted = convertWeightValue(value, unit, 'kg', null);
  return typeof converted === 'number' && !Number.isNaN(converted) ? converted : null;
}

function getBodyweightPreference() {
  try {
    const stored = JSON.parse(localStorage.getItem(BODYWEIGHT_PREF_KEY) || 'null');
    const unit = stored?.unit === 'lb' ? 'lb' : 'kg';
    const rawValue = stored?.value;
    const value = typeof rawValue === 'number'
      ? rawValue
      : rawValue !== undefined && rawValue !== null && rawValue !== ''
        ? parseFloat(rawValue)
        : null;
    return {
      unit,
      value: Number.isFinite(value) ? value : null
    };
  } catch (err) {
    console.warn('Failed to read bodyweight preference, resetting to defaults.', err);
    return { unit: 'kg', value: null };
  }
}

function saveBodyweightPreference(value, unit) {
  const normalizedUnit = unit === 'lb' ? 'lb' : 'kg';
  const normalizedValue = typeof value === 'number' && !Number.isNaN(value)
    ? Number(value)
    : null;
  localStorage.setItem(
    BODYWEIGHT_PREF_KEY,
    JSON.stringify({ value: normalizedValue, unit: normalizedUnit })
  );
}

function applyBodyweightPreference(pref) {
  const unit = pref.unit === 'lb' ? 'lb' : 'kg';
  const input = document.getElementById('currentWeightInput');
  if (input) {
    input.placeholder = '0.0';
    input.setAttribute('aria-label', `Current weight (${unit})`);
    if (pref.value !== null && pref.value !== undefined && !Number.isNaN(pref.value)) {
      input.value = pref.value;
    } else if (!input.matches(':focus')) {
      input.value = '';
    }
    if (!input.step) {
      input.step = '0.1';
    }
  }

  const toggleBtn = document.getElementById('toggleBodyweightUnitBtn');
  if (toggleBtn) {
    const nextUnit = unit === 'kg' ? 'lb' : 'kg';
    toggleBtn.textContent = `Change Unit (to ${nextUnit})`;
  }
}

function initBodyweightPreferenceUI() {
  const pref = getBodyweightPreference();
  applyBodyweightPreference(pref);
}

function toggleBodyweightUnit() {
  const currentPref = getBodyweightPreference();
  const input = document.getElementById('currentWeightInput');
  const currentUnit = currentPref.unit === 'lb' ? 'lb' : 'kg';
  const nextUnit = currentUnit === 'kg' ? 'lb' : 'kg';

  let rawValue = null;
  if (input && input.value.trim() !== '') {
    const parsed = parseFloat(input.value);
    rawValue = Number.isNaN(parsed) ? null : parsed;
  } else if (typeof currentPref.value === 'number' && !Number.isNaN(currentPref.value)) {
    rawValue = currentPref.value;
  }

  const convertedValue = typeof rawValue === 'number' && !Number.isNaN(rawValue)
    ? convertWeightValue(rawValue, currentUnit, nextUnit, 1)
    : null;

  const updatedPref = { unit: nextUnit, value: convertedValue };
  saveBodyweightPreference(updatedPref.value, updatedPref.unit);
  applyBodyweightPreference(updatedPref);

  if (typeof renderWeights === 'function') {
    renderWeights();
  }

  if (typeof onBodyweightSaved === 'function') {
    onBodyweightSaved(updatedPref.value, updatedPref.unit);
  }
}

function addWeightEntry() {
  const input = document.getElementById("currentWeightInput");
  const rawValue = input && input.value.trim() !== '' ? parseFloat(input.value) : NaN;
  if (Number.isNaN(rawValue) || rawValue <= 0) return alert("Enter weight");

  const weight = Number(rawValue.toFixed(1));
  const { unit } = getBodyweightPreference();
  const weightKg = convertWeightValue(rawValue, unit, 'kg', null);
  const dateField = document.getElementById("weightDateInput");
  const date = dateField.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const log = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  // Replace if same date exists, otherwise add
  const existingIdx = log.findIndex(e => e.date === date);
  if (existingIdx >= 0) {
    log[existingIdx] = { weight, unit, weightKg, date, calories: log[existingIdx].calories, cardio: log[existingIdx].cardio };
  } else {
    log.push({ weight, unit, weightKg, date, calories: null, cardio: null });
  }
  // Sort by date ascending so oldest is first, newest is last
  log.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  localStorage.setItem(`bodyweightLog_${currentUser}`, JSON.stringify(log));
  window.AppleHealth?.saveWeighIn?.(weightKg, date);
  try {
    if (window.dailyMissionEngine?.syncMissionFromBodyweightEntry) {
      window.dailyMissionEngine.syncMissionFromBodyweightEntry({ weight, weightKg, date }, currentUser);
    }
  } catch (missionErr) {
    console.warn('Daily mission bodyweight sync failed.', missionErr);
  }
  saveBodyweightPreference(weight, unit);
  if (typeof onBodyweightSaved === 'function') {
    onBodyweightSaved(weight, unit);
  }
  if (window.weightTab?.computeWeightChangeRate && window.weightTab?.suggestCalorieAdjustment) {
    const goal = document.getElementById("macroGoal")?.value || 'maintain';
    const rate = document.getElementById("macroRate")?.value || 'moderate';
    const trend = window.weightTab.computeWeightChangeRate(log);
    const suggestion = window.weightTab.suggestCalorieAdjustment({ kgPerWeek: trend.kgPerWeek, goal, rate });
    localStorage.setItem(`weightTrend_${currentUser}`, JSON.stringify({
      kgPerWeek: Number(trend.kgPerWeek || 0),
      caloriesDelta: Number(suggestion.caloriesDelta || 0),
      reason: suggestion.reason || '',
      updatedAt: new Date().toISOString(),
    }));
  }
  if (dateField) dateField.value = '';
  renderWeights();
  updateMacroUI();
  // Silently archive to the backend if 4+ weeks have elapsed since last archive
  if (typeof archiveBodyweightToBackend === 'function') {
    archiveBodyweightToBackend(currentUser).catch(() => {});
  }
}

// "Oct 7" for this year, "Oct 7, 2025" otherwise; anything unparseable as-is.
function formatWeightLogDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!m) return isoDate || '—';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

/** 'wt-tone-good' | 'wt-tone-bad' | 'wt-tone-flat' for a weight change
 * against the user's weight goal, else their macro goal (src/js/weight-goal.js),
 * or '' with neither set. */
function weightToneClass(deltaKg, opts) {
  const tone = typeof window.weightGoalTone === 'function' ? window.weightGoalTone(deltaKg, opts) : null;
  return tone ? 'wt-tone-' + tone : '';
}

function renderWeights() {
  const log = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  // Ensure sorted by date ascending, and store that order: the row indexes
  // below (used by removeWeightEntry) and every "last entry = latest"
  // reader rely on it.
  const storedOrder = JSON.stringify(log);
  log.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  if (JSON.stringify(log) !== storedOrder) localStorage.setItem(`bodyweightLog_${currentUser}`, JSON.stringify(log));
  const body = document.getElementById("weightBody");
  body.innerHTML = '';
  const pref = getBodyweightPreference();
  const displayUnit = pref.unit === 'lb' ? 'lb' : 'kg';

  // ── Unit toggle button label ──
  const unitBtn = document.getElementById('toggleBodyweightUnitBtn');
  if (unitBtn) unitBtn.textContent = displayUnit;

  // ── Stat strip ──
  const strip   = document.getElementById('wtStatStrip');
  const emptyMsg = document.getElementById('wtEmptyMsg');
  const logCount = document.getElementById('wtLogCount');
  if (log.length > 0) {
    if (strip)    strip.style.display = 'grid';
    if (emptyMsg) emptyMsg.style.display = 'none';
    if (logCount) logCount.textContent = log.length + ' entries';

    const firstKg = getEntryWeightKg(log[0]);
    const lastKg  = getEntryWeightKg(log[log.length - 1]);
    const toDisp  = (kg) => kg != null ? convertWeightValue(kg, 'kg', displayUnit, 1) + ' ' + displayUnit : '—';
    const changeKg = (firstKg != null && lastKg != null) ? lastKg - firstKg : null;
    const changeDisp = changeKg != null
      ? (changeKg > 0 ? '+' : '') + convertWeightValue(Math.abs(changeKg), 'kg', displayUnit, 1) + ' ' + displayUnit + (changeKg > 0 ? ' ↑' : ' ↓')
      : '—';

    const cur = document.getElementById('wtStatCurrent');
    const sta = document.getElementById('wtStatStart');
    const chg = document.getElementById('wtStatChange');
    const ent = document.getElementById('wtStatEntries');
    if (cur) cur.textContent = toDisp(lastKg);
    if (sta) sta.textContent = toDisp(firstKg);
    if (chg) {
      chg.textContent = changeDisp;
      const tone = weightToneClass(changeKg, { holdKg: 1 });
      chg.className = 'wt-stat-val ' + (tone || (changeKg > 0 ? 'wt-up' : changeKg < 0 ? 'wt-down' : ''));
    }
    if (ent) ent.textContent = log.length;

    // ── Hero readout + sparkline ──
    renderWeightHero(log, lastKg, displayUnit);
    if (typeof window.renderWeightGoalCard === 'function') window.renderWeightGoalCard();

    // ── Weekly averages & rate ──
    renderWeeklyBreakdown(log, displayUnit);
  } else {
    if (strip)    strip.style.display = 'none';
    if (emptyMsg) emptyMsg.style.display = 'block';
    if (logCount) logCount.textContent = '';
    const wkCard = document.getElementById('wtWeeklyCard');
    if (wkCard) wkCard.style.display = 'none';
    const heroEl = document.getElementById('wtHero');
    if (heroEl) heroEl.style.display = 'none';
    if (typeof window.renderWeightGoalCard === 'function') window.renderWeightGoalCard();
  }

  log.slice().reverse().forEach((entry, revIdx) => {
    const index = log.length - 1 - revIdx;
    const baseKg = getEntryWeightKg(entry);
    const converted = typeof baseKg === 'number' && !Number.isNaN(baseKg)
      ? convertWeightValue(baseKg, 'kg', displayUnit, 1)
      : null;
    const weightDisplay = converted !== null && converted !== undefined
      ? `${converted} ${displayUnit}`
      : '-';
    // Smart-scale weigh-ins (activity-sync-bridge.js) carry a small tag, plus
    // body fat when the scale measured it.
    const fatNote = Number(entry.bodyFatPercent) > 0 ? ` <small class="wt-bf">${Number(entry.bodyFatPercent).toFixed(1)}%</small>` : '';
    const syncNote = entry.source === 'activity-sync' ? ' <small class="wt-synced" title="From your smart scale">Synced</small>' : '';
    body.innerHTML += `<tr><td title="${entry.date}">${formatWeightLogDate(entry.date)}</td><td><strong>${weightDisplay}</strong>${fatNote}${syncNote}</td><td>${entry.calories ?? '—'}</td><td>${entry.cardio != null ? entry.cardio + ' min' : '—'}</td><td><button onclick="removeWeightEntry(${index})" class="wt-del-btn" title="Remove"><span class="ui-icon">${ICONS.x}</span></button></td></tr>`;
  });
  if (document.getElementById('progressTab').classList.contains('active')) {
    const isBodyweightActive = document.getElementById('bodyweightProgressBtn')?.classList.contains('active');
    if (isBodyweightActive) {
      showBodyweightProgress();
    } else {
      showWorkoutProgress();
    }
  }
}

/** Big Anton current-weight readout + a real sparkline over the last
 * entries — all from the same log array/unit renderWeights() already
 * computed, just given the mockup's hero visual treatment. */
function renderWeightHero(log, lastKg, displayUnit) {
  const heroEl = document.getElementById('wtHero');
  if (!heroEl) return;
  heroEl.style.display = '';

  const valueEl = document.getElementById('wtHeroValue');
  const unitEl = document.getElementById('wtHeroUnit');
  const avgEl = document.getElementById('wtHeroAvg');
  const sparkEl = document.getElementById('wtHeroSparkline');
  const toDispNum = (kg) => kg != null ? convertWeightValue(kg, 'kg', displayUnit, 1) : null;

  if (valueEl) valueEl.textContent = toDispNum(lastKg) ?? '—';
  if (unitEl) unitEl.textContent = displayUnit;
  const shareBtn = document.getElementById('wtShareStoryBtn');
  if (shareBtn) shareBtn.hidden = log.length < 2;

  const recent = log.slice(-7);
  const recentVals = recent.map(e => getEntryWeightKg(e)).filter(v => v != null);
  if (avgEl) {
    if (recentVals.length) {
      const avg = recentVals.reduce((a, b) => a + b, 0) / recentVals.length;
      avgEl.textContent = '7d avg ' + toDispNum(avg).toFixed(1);
      avgEl.style.display = '';
    } else {
      avgEl.style.display = 'none';
    }
  }

  if (sparkEl) {
    const points = log.slice(-14).map(e => getEntryWeightKg(e)).filter(v => v != null);
    if (points.length >= 2) {
      // Show the goal as a dashed line when it's near enough not to squash the trend.
      const goal = typeof window.getWeightGoal === 'function' ? window.getWeightGoal() : null;
      let min = Math.min(...points), max = Math.max(...points);
      const span = Math.max(max - min, 3);
      const showGoal = goal && goal.targetKg >= min - span && goal.targetKg <= max + span;
      if (showGoal) { min = Math.min(min, goal.targetKg); max = Math.max(max, goal.targetKg); }
      const range = max - min || 1;
      const w = 330, h = 60, pad = 6;
      const yOf = (v) => pad + (1 - (v - min) / range) * (h - pad * 2);
      const coords = points.map((v, i) => {
        const x = (i / (points.length - 1)) * w;
        return `${x.toFixed(1)},${yOf(v).toFixed(1)}`;
      });
      const tone = typeof window.weightGoalTone === 'function'
        ? window.weightGoalTone(points[points.length - 1] - points[0], { holdKg: 0.5, flatKg: 0.1 })
        : null;
      const stroke = tone === 'bad' ? 'var(--danger-text)' : tone === 'flat' ? 'var(--highlight)' : 'var(--green-90)';
      const goalLine = showGoal
        ? `<line x1="0" x2="${w}" y1="${yOf(goal.targetKg).toFixed(1)}" y2="${yOf(goal.targetKg).toFixed(1)}" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.2" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`
        : '';
      sparkEl.innerHTML = `${goalLine}<polyline points="${coords.join(' ')}" fill="none" style="stroke: ${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
      sparkEl.style.display = '';
    } else {
      sparkEl.style.display = 'none';
    }
  }
}

function renderWeeklyBreakdown(log, displayUnit) {
  const card = document.getElementById('wtWeeklyCard');
  const grid = document.getElementById('wtWeeklyGrid');
  if (!card || !grid) return;

  if (log.length < 2) { card.style.display = 'none'; return; }

  // Group entries by ISO week (Mon-Sun)
  const sorted = log.slice().sort((a, b) => a.date.localeCompare(b.date));
  const weeks = {};
  sorted.forEach(entry => {
    const d = new Date(entry.date + 'T00:00:00');
    const day = d.getDay() || 7;
    const mon = new Date(d);
    mon.setDate(d.getDate() - day + 1);
    const key = mon.toISOString().slice(0, 10);
    if (!weeks[key]) weeks[key] = [];
    const kg = getEntryWeightKg(entry);
    if (kg != null) weeks[key].push(kg);
  });

  const weekKeys = Object.keys(weeks).sort().slice(-6);
  if (weekKeys.length < 1) { card.style.display = 'none'; return; }

  const weekData = weekKeys.map(key => {
    const vals = weeks[key];
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    return { key, avg, count: vals.length };
  });

  // Compute week-over-week change
  let html = '';
  weekData.forEach((wk, i) => {
    const mon = new Date(wk.key + 'T00:00:00');
    const sun = new Date(mon);
    sun.setDate(sun.getDate() + 6);
    const label = mon.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
      + ' – ' + sun.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const avgDisp = convertWeightValue(wk.avg, 'kg', displayUnit, 1) + ' ' + displayUnit;

    let changeHtml = '';
    if (i > 0) {
      const delta = wk.avg - weekData[i - 1].avg;
      const deltaDisp = convertWeightValue(Math.abs(delta), 'kg', displayUnit, 1);
      const cls = weightToneClass(delta, { holdKg: 0.3 })
        || (Math.abs(delta) < 0.05 ? 'flat' : delta > 0 ? 'up' : 'down');
      const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
      changeHtml = '<span class="wt-week-change ' + cls + '">' + sign + deltaDisp + '</span>';
    } else {
      changeHtml = '<span class="wt-week-change flat">—</span>';
    }

    html += '<div class="wt-week-row">'
      + '<span class="wt-week-label">' + label + '</span>'
      + '<span class="wt-week-avg">' + avgDisp + '</span>'
      + changeHtml
      + '<span class="wt-week-count">' + wk.count + 'd</span>'
      + '</div>';
  });
  grid.innerHTML = html;

  // Rate calculations (last 3 weeks if available, otherwise all)
  const rateWeeks = weekData.length >= 3 ? weekData.slice(-3) : weekData;
  const rateWeeklyEl = document.getElementById('wtRateWeekly');
  const rateMonthlyEl = document.getElementById('wtRateMonthly');
  const rateDirEl = document.getElementById('wtRateDirection');

  if (rateWeeks.length >= 2) {
    const first = rateWeeks[0];
    const last = rateWeeks[rateWeeks.length - 1];
    const weeksBetween = Math.max(1, rateWeeks.length - 1);
    const rateKgPerWeek = (last.avg - first.avg) / weeksBetween;
    const ratePerMonth = rateKgPerWeek * 4.33;

    const rateDisp = convertWeightValue(Math.abs(rateKgPerWeek), 'kg', displayUnit, 2);
    const monthDisp = convertWeightValue(Math.abs(ratePerMonth), 'kg', displayUnit, 1);
    const sign = rateKgPerWeek > 0 ? '+' : rateKgPerWeek < 0 ? '−' : '';

    const cls = weightToneClass(rateKgPerWeek, { holdKg: 0.15 })
      || (Math.abs(rateKgPerWeek) < 0.05 ? 'wt-stable'
        : rateKgPerWeek > 0 ? 'wt-gaining' : 'wt-losing');

    if (rateWeeklyEl) {
      rateWeeklyEl.textContent = sign + rateDisp + ' ' + displayUnit;
      rateWeeklyEl.className = 'wt-rate-val ' + cls;
    }
    if (rateMonthlyEl) {
      rateMonthlyEl.textContent = sign + monthDisp + ' ' + displayUnit;
      rateMonthlyEl.className = 'wt-rate-val ' + cls;
    }
    if (rateDirEl) {
      const dir = Math.abs(rateKgPerWeek) < 0.05 ? 'Maintaining'
        : rateKgPerWeek > 0 ? 'Gaining' : 'Losing';
      rateDirEl.textContent = dir;
      rateDirEl.className = 'wt-rate-val ' + cls;
    }
  } else {
    if (rateWeeklyEl) rateWeeklyEl.textContent = '—';
    if (rateMonthlyEl) rateMonthlyEl.textContent = '—';
    if (rateDirEl) rateDirEl.textContent = 'Need more data';
  }

  card.style.display = '';
}

// ── Bodyweight monthly history (for Log History tab) ──────────

function renderBwMonthlyHistory() {
  const container = document.getElementById('bwMonthlyHistory');
  if (!container) return;
  const user = window.currentUser || localStorage.getItem('fitnessAppUser');
  if (!user) { container.innerHTML = '<div class="mx-empty">Log in to see history.</div>'; return; }

  const log = JSON.parse(localStorage.getItem('bodyweightLog_' + user) || '[]');
  if (!log.length) {
    container.innerHTML = '<div class="mx-empty">No bodyweight entries yet.</div>';
    return;
  }

  const pref = getBodyweightPreference();
  const unit = pref.unit === 'lb' ? 'lb' : 'kg';
  const sorted = log.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });

  // Group by month
  const months = {};
  sorted.forEach(function (entry) {
    const key = (entry.date || '').slice(0, 7); // YYYY-MM
    if (!months[key]) months[key] = [];
    months[key].push(entry);
  });

  const cvt = (kg) => convertWeightValue(kg, 'kg', unit, 1);
  const html = Object.keys(months).sort().reverse().map(function (monthKey, idx) {
    const entries = months[monthKey];
    const d = new Date(monthKey + '-01T00:00:00');
    const monthLabel = isNaN(d.getTime()) ? mxEsc(monthKey || 'Unknown') : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

    // Month stats (entries are newest-first, so weights[0] is the latest)
    const weights = entries.map(function (e) { return getEntryWeightKg(e); }).filter(function (w) { return w != null; });
    const avg = weights.length ? weights.reduce(function (s, v) { return s + v; }, 0) / weights.length : 0;
    const min = weights.length ? Math.min.apply(null, weights) : 0;
    const max = weights.length ? Math.max.apply(null, weights) : 0;
    const change = weights.length >= 2 ? weights[0] - weights[weights.length - 1] : 0;
    const flat = Math.abs(change) < 0.05;
    const changeText = flat ? 'No change' : (change > 0 ? '▲ ' : '▼ ') + cvt(Math.abs(change)) + ' ' + unit;

    const rows = entries.map(function (e) {
      const baseKg = getEntryWeightKg(e);
      const wDisp = baseKg != null ? cvt(baseKg) : '—';
      const dt = new Date(e.date + 'T00:00:00');
      const valid = !isNaN(dt.getTime());
      return '<div class="mx-row bw-row">'
        + '<div class="mx-date"><b>' + (valid ? dt.getDate() : '') + '</b><span>' + (valid ? dt.toLocaleDateString('en-GB', { month: 'short' }) : '') + '</span></div>'
        + '<div class="mx-row-main"><span class="mx-row-title">' + (valid ? dt.toLocaleDateString('en-GB', { weekday: 'long' }) : mxEsc(e.date)) + '</span>'
        + (e.calories ? '<span class="mx-row-sub">' + mxEsc(e.calories) + ' kcal</span>' : '') + '</div>'
        + '<div class="mx-row-right"><span class="mx-row-big">' + wDisp + '</span><span class="mx-row-sm">' + (baseKg != null ? unit : '') + '</span></div>'
        + '</div>';
    }).join('');

    return '<details class="pod mx-pod bw-month"' + (idx === 0 ? ' open' : '') + '>'
      + '<summary class="bw-month-head">'
      +   '<span class="bw-month-title"><span class="mx-row-title">' + monthLabel + '</span>'
      +   '<span class="mx-row-sub">Avg ' + cvt(avg) + ' ' + unit + ' · ' + entries.length + ' entr' + (entries.length === 1 ? 'y' : 'ies') + '</span></span>'
      +   '<span class="mx-chip mx-chip--sm bw-change">' + changeText + '</span>'
      +   '<span class="bw-chevron ui-icon">' + ICONS.chevronDown + '</span>'
      + '</summary>'
      + '<div class="mx-tiles mx-tiles--4 bw-tiles">'
      +   '<div class="mx-stat"><span class="mx-stat-l">Min</span><span class="mx-stat-v">' + cvt(min) + '</span></div>'
      +   '<div class="mx-stat"><span class="mx-stat-l">Max</span><span class="mx-stat-v">' + cvt(max) + '</span></div>'
      +   '<div class="mx-stat"><span class="mx-stat-l">Avg</span><span class="mx-stat-v">' + cvt(avg) + '</span></div>'
      +   '<div class="mx-stat"><span class="mx-stat-l">Entries</span><span class="mx-stat-v">' + entries.length + '</span></div>'
      + '</div>'
      + '<div class="bw-rows">' + rows + '</div>'
      + '</details>';
  }).join('');

  container.innerHTML = html;
}

window.renderBwMonthlyHistory = renderBwMonthlyHistory;

function removeWeightEntry(index) {
  const log = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  // A smart-scale weigh-in the user removed isn't added back on the next sync.
  window.activitySyncBridge?.dismissSyncedWeight?.(log[index]);
  log.splice(index, 1);
  localStorage.setItem(`bodyweightLog_${currentUser}`, JSON.stringify(log));
  renderWeights();
}

function calculateCaloriesEquation() {
  const weight = +document.getElementById('calcWeight').value;
  const height = +document.getElementById('calcHeight').value;
  const activity = +document.getElementById('calcActivity').value;
  if (!weight || !height) {
    alert('Enter weight and height.');
    return;
  }
  const age = 25;
  const tdee = Math.round((10 * (weight * 0.453592) + 6.25 * (height * 2.54) - 5 * age + 5) * activity);
  const resultEl = document.getElementById('calorieCalcResult');
  if (resultEl) resultEl.textContent = `Estimated maintenance calories: ${tdee} kcal`;
}

// ===== CARDIO TRACKER =====

/** Switch the active activity-type pill and update the hidden input */
function selectCardioType(type) {
  document.getElementById('cardioType').value = type;
  document.querySelectorAll('#cardioTypePicker .cardio-type-btn').forEach(btn => {
    const on = btn.dataset.type === type;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const customWrap = document.getElementById('cardioCustomTypeWrap');
  if (customWrap) {
    customWrap.style.display = type === 'other' ? 'block' : 'none';
    if (type !== 'other') {
      const customInput = document.getElementById('cardioCustomType');
      if (customInput) customInput.value = '';
    }
  }
  // Update submit button icon to match selected activity
  const cfg = window.cardioTab?.getActivityConfig?.(type);
  const iconEl = document.getElementById('cardioSubmitIcon');
  const iconSvg = cfg && ICONS[cfg.iconName];
  if (iconEl && iconSvg) iconEl.innerHTML = iconSvg;
  updateCardioPacePreview();
}

function selectCardioIntensity(level) {
  document.getElementById('cardioIntensity').value = level;
  document.querySelectorAll('#cardioIntensityPicker .cardio-intensity-btn').forEach(btn => {
    const on = btn.dataset.intensity === level;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

/** Initialise date chip in the form header to show today */
function initCardioDateChip() {
  const chip = document.getElementById('cardioDateChip');
  if (!chip) return;
  const d = new Date();
  chip.textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  // Default the hidden date input to today
  const dateInput = document.getElementById('cardioDate');
  if (dateInput && !dateInput.value) dateInput.value = localDateKey(d);
}

/** Live-update the pace/speed preview chip under duration+distance fields */
function updateCardioPacePreview() {
  const previewEl = document.getElementById('cardioPacePreview');
  if (!previewEl) return;
  const type     = document.getElementById('cardioType')?.value || 'run';
  const duration = parseFloat(document.getElementById('cardioDuration')?.value);
  const distance = parseFloat(document.getElementById('cardioDistance')?.value);

  const result = window.cardioTab?.computePaceOrSpeed
    ? window.cardioTab.computePaceOrSpeed({ type, durationMinutes: duration, distanceKm: distance })
    : null;

  if (result) {
    previewEl.style.display = 'flex';
    const labelEl = document.getElementById('cardioPaceLabel');
    const valueEl = document.getElementById('cardioPaceValue');
    if (labelEl) labelEl.textContent = `Live ${result.label.toLowerCase()}`;
    if (valueEl) valueEl.textContent = result.value;
  } else {
    previewEl.style.display = 'none';
  }
}

function addCardioEntry() {
  const type = document.getElementById('cardioType')?.value.trim() || '';
  const duration = parseFloat(document.getElementById('cardioDuration')?.value);
  const distanceRaw = parseFloat(document.getElementById('cardioDistance')?.value);
  const distance = Number.isFinite(distanceRaw) && distanceRaw > 0 ? distanceRaw : null;
  const caloriesInput = parseFloat(document.getElementById('cardioCalories')?.value) || 0;
  const notes = document.getElementById('cardioNotes')?.value.trim() || '';
  const intensity = document.getElementById('cardioIntensity')?.value || 'moderate';
  const hrRaw = parseFloat(document.getElementById('cardioHeartRate')?.value);
  const heartRate = Number.isFinite(hrRaw) && hrRaw > 0 ? hrRaw : null;
  const date = document.getElementById('cardioDate')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));

  if (!type || !Number.isFinite(duration) || duration <= 0) {
    window.showToast?.('Choose an activity and enter a duration.', 'warn') ||
      alert('Choose an activity and enter a duration.');
    return;
  }

  const bodyweightLog = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  const fallbackWeightKg = Number(JSON.parse(localStorage.getItem('personalDetails') || 'null')?.weightKg) || 70;
  const latestWeightKg = bodyweightLog.length
    ? (getEntryWeightKg(bodyweightLog[bodyweightLog.length - 1]) || fallbackWeightKg)
    : fallbackWeightKg;

  const estimatedCalories = window.cardioTab?.estimateCardioCalories
    ? window.cardioTab.estimateCardioCalories({ type, durationMinutes: duration, weightKg: latestWeightKg })
    : 0;
  const calories = caloriesInput > 0 ? caloriesInput : estimatedCalories;
  const met      = window.cardioTab?.resolveMET ? window.cardioTab.resolveMET(type) : null;
  const paceOrSpeed = window.cardioTab?.computePaceOrSpeed
    ? window.cardioTab.computePaceOrSpeed({ type, durationMinutes: duration, distanceKm: distance })
    : null;

  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  const entry = { date, type, duration, distance, calories, estimatedCalories, met, paceOrSpeed, notes, intensity, heartRate };
  log.push(entry);
  localStorage.setItem(`cardioLog_${currentUser}`, JSON.stringify(log));

  try {
    window.dailyMissionEngine?.syncMissionFromCardioEntry?.(entry, currentUser);
  } catch (missionErr) {
    console.warn('Daily mission cardio sync failed.', missionErr);
  }

  // Clear form
  ['cardioDuration','cardioDistance','cardioCalories','cardioNotes','cardioHeartRate'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  // Reset date to today and close optional accordion
  const dateInput = document.getElementById('cardioDate');
  if (dateInput) dateInput.value = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const opt = document.getElementById('cardioOptional');
  if (opt) opt.removeAttribute('open');
  // Reset intensity to moderate
  selectCardioIntensity('moderate');
  updateCardioPacePreview();

  const cfg = window.cardioTab?.getActivityConfig?.(type) || { icon: '🏃', label: type };
  const calText = calories > 0 ? ` · ${calories} kcal` : '';
  const paceText = paceOrSpeed ? ` · ${paceOrSpeed.value}` : '';
  window.showToast?.(`${Math.round(duration)} min ${cfg.label}${paceText}${calText} logged!`, 'success', 3000);

  renderCardio();
  updateMacroUI();
  // Silently sync to the backend if 4+ weeks of unsynced entries exist
  if (typeof window.syncCardioToBackend === 'function') {
    window.syncCardioToBackend(currentUser).catch(() => {});
  }
}

/** Legacy function kept so any external references don't break.
 *  The old "Session Complete" dummy entry is no longer created.
 *  Calling this now just signals the mission engine directly. */
function completeCardioSession() {
  try {
    const entry = { date: (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)), type: 'session_complete' };
    window.dailyMissionEngine?.syncMissionFromCardioEntry?.(entry, currentUser);
  } catch (e) { /* silent */ }
  window.showToast?.('Cardio session marked complete!', 'success', 3000);
}

// ── Cardio Catch-Up: nudge + two-tap quick log ──────────────────────────

const CARDIO_CATCHUP_TYPES = [
  { key: 'walk', label: 'Walk' },
  { key: 'run', label: 'Run' },
  { key: 'cycle', label: 'Bike' },
  { key: 'row', label: 'Row' },
];
const CARDIO_CATCHUP_DURATIONS = [15, 30, 45, 60];
let _cardioCatchUpState = { type: null, duration: null };

function renderCardioCatchUpBanner(logArg) {
  const container = document.getElementById('cardioCatchUpBanner');
  if (!container || !currentUser) return;
  const log = logArg || JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  const todayKey = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const loggedToday = log.some(e => e.date === todayKey);
  const hour = new Date().getHours();

  if (loggedToday || hour < 16) { container.innerHTML = ''; return; }

  const typeChips = CARDIO_CATCHUP_TYPES.map(t => `<div role="button" tabindex="0" class="mx-preset ${_cardioCatchUpState.type === t.key ? 'active' : ''}" onclick="selectCardioCatchUpType('${t.key}')">${t.label}</div>`).join('');
  const durChips = CARDIO_CATCHUP_DURATIONS.map(d => `<div role="button" tabindex="0" class="mx-preset ${_cardioCatchUpState.duration === d ? 'active' : ''}" onclick="selectCardioCatchUpDuration(${d})">${d} min</div>`).join('');

  container.innerHTML = `
    <div class="nudge-pod">
      <div class="ov-accent"></div>
      <svg class="nudge-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>
      <div style="flex:1;min-width:0;">
        <p><strong>No cardio logged yet today.</strong> Even a walk counts toward your weekly minutes, it takes two taps below.</p>
        <div class="cardio-quicklog-row" style="margin-top:10px;">${typeChips}</div>
        <div class="cardio-quicklog-row" style="margin-bottom:10px;">${durChips}</div>
        <button class="due-now-btn" onclick="quickLogCardioCatchUp()">Log session</button>
      </div>
    </div>
  `;
}

function selectCardioCatchUpType(type) {
  _cardioCatchUpState.type = _cardioCatchUpState.type === type ? null : type;
  renderCardioCatchUpBanner();
}
window.selectCardioCatchUpType = selectCardioCatchUpType;

function selectCardioCatchUpDuration(duration) {
  _cardioCatchUpState.duration = _cardioCatchUpState.duration === duration ? null : duration;
  renderCardioCatchUpBanner();
}
window.selectCardioCatchUpDuration = selectCardioCatchUpDuration;

function quickLogCardioCatchUp() {
  const { type, duration } = _cardioCatchUpState;
  if (!type || !duration) {
    window.showToast?.('Pick an activity and a duration first.', 'warn');
    return;
  }
  const date = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const bodyweightLog = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  const fallbackWeightKg = Number(JSON.parse(localStorage.getItem('personalDetails') || 'null')?.weightKg) || 70;
  const latestWeightKg = bodyweightLog.length
    ? (getEntryWeightKg(bodyweightLog[bodyweightLog.length - 1]) || fallbackWeightKg)
    : fallbackWeightKg;
  const calories = window.cardioTab?.estimateCardioCalories
    ? window.cardioTab.estimateCardioCalories({ type, durationMinutes: duration, weightKg: latestWeightKg })
    : 0;
  const met = window.cardioTab?.resolveMET ? window.cardioTab.resolveMET(type) : null;

  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  const entry = { date, type, duration, distance: null, calories, estimatedCalories: calories, met, paceOrSpeed: null, notes: '', intensity: 'moderate', heartRate: null };
  log.push(entry);
  localStorage.setItem(`cardioLog_${currentUser}`, JSON.stringify(log));

  try {
    window.dailyMissionEngine?.syncMissionFromCardioEntry?.(entry, currentUser);
  } catch (missionErr) {
    console.warn('Daily mission cardio sync failed.', missionErr);
  }

  _cardioCatchUpState = { type: null, duration: null };
  window.showToast?.(`${duration} min ${type} logged!`, 'success', 3000);
  renderCardio();
  updateMacroUI();
}
window.quickLogCardioCatchUp = quickLogCardioCatchUp;

function renderCardio() {
  if (!currentUser) return;
  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];

  renderCardioCatchUpBanner(log);

  /* ── Weekly summary (rolling 7 days) ────────────────────── */
  const today = new Date();
  const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 6);
  const weekStart = localDateKey(weekAgo);
  const weekEntries = log.filter(e => (e.date || '') >= weekStart);

  const weekSessions = weekEntries.length;
  const weekMins     = weekEntries.reduce((s, e) => s + (parseFloat(e.duration) || 0), 0);
  const weekKm       = weekEntries.reduce((s, e) => s + (parseFloat(e.distance) || 0), 0);
  const weekKcal     = weekEntries.reduce((s, e) => s + (parseFloat(e.calories) || 0), 0);

  const _esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const summaryEl = document.getElementById('cardioWeeklySummary');
  if (summaryEl) {
    // Minutes per day across the rolling 7 days, oldest → today.
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      const key = localDateKey(d);
      const mins = weekEntries.filter(e => e.date === key).reduce((s, e) => s + (parseFloat(e.duration) || 0), 0);
      days.push({
        mins,
        today: i === 0,
        narrow: d.toLocaleDateString(undefined, { weekday: 'narrow' }),
        short: d.toLocaleDateString(undefined, { weekday: 'short' })
      });
    }
    const maxMins = Math.max(...days.map(d => d.mins), 1);
    const bars = days.map(d => {
      const cls = d.mins > 0
        ? (d.mins === maxMins ? 'cardio-bar cardio-bar--hi' : 'cardio-bar')
        : (d.today ? 'cardio-bar cardio-bar--today' : 'cardio-bar cardio-bar--none');
      const style = d.mins > 0
        ? ` style="height:${Math.max(8, Math.round((d.mins / maxMins) * 64))}px"`
        : (d.today ? ' style="height:30px"' : '');
      return `<div class="cardio-bcol"><div class="cardio-bval">${d.mins > 0 ? Math.round(d.mins) : ''}</div><div class="${cls}"${style}></div><div class="cardio-blab${d.today ? ' cardio-blab--today' : ''}">${d.narrow}</div></div>`;
    }).join('');
    const barsAria = days.filter(d => d.mins > 0).map(d => `${d.short} ${Math.round(d.mins)}`).join(', ') || 'no sessions';
    const fmtDay = (dt) => dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

    summaryEl.innerHTML = `
      <section class="pod pod--hero mx-pod" aria-label="Cardio, last 7 days">
        <div class="pod-row">
          <span class="mx-kicker">Last 7 days</span>
          <span class="mx-meta">${fmtDay(weekAgo)} – ${fmtDay(today)}</span>
        </div>
        <div class="cardio-hero-big">
          <span class="mx-num">${Math.round(weekMins)}</span>
          <span class="cardio-hero-of">min active</span>
        </div>
        <div class="cardio-bars" role="img" aria-label="Minutes per day: ${barsAria}">${bars}</div>
        <div class="mx-tiles">
          <div class="mx-stat"><span class="mx-stat-l">Sessions</span><span class="mx-stat-v">${weekSessions}</span></div>
          <div class="mx-stat"><span class="mx-stat-l">Distance</span><span class="mx-stat-v">${weekKm > 0 ? weekKm.toFixed(1) + '<small>km</small>' : '—'}</span></div>
          <div class="mx-stat"><span class="mx-stat-l">Calories</span><span class="mx-stat-v">${weekKcal > 0 ? Math.round(weekKcal) + '<small>kcal</small>' : '—'}</span></div>
        </div>
      </section>`;
  }

  /* ── History cards grouped by date ──────────────────────── */
  const historyEl = document.getElementById('cardioHistoryList');
  if (!historyEl) return;

  if (log.length === 0) {
    historyEl.innerHTML = `
      <div class="cardio-history-empty">
        No cardio sessions logged yet.<br>
        <span class="ui-icon" style="width:1.6rem;height:1.6rem;display:block;margin:8px auto 0">${ICONS.activity}</span>
      </div>`;
    return;
  }

  // Group entries by date descending
  const grouped = {};
  // Iterate in reverse so we render newest first and index is preserved
  [...log].forEach((entry, idx) => {
    const d = entry.date || 'Unknown';
    if (!grouped[d]) grouped[d] = [];
    grouped[d].push({ entry, idx });
  });

  const sortedDates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));
  const todayStr     = localDateKey(today);
  const yesterdayStr = localDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));

  function _dateLabel(d) {
    if (d === todayStr)     return 'Today';
    if (d === yesterdayStr) return 'Yesterday';
    try {
      return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    } catch { return d; }
  }

  const _intensityTag = {
    easy: `<span class="mx-tag mx-tag--hi"><span class="ui-icon">${ICONS.leaf}</span> Easy</span>`,
    hard: `<span class="mx-tag mx-tag--brass"><span class="ui-icon">${ICONS.flame}</span> Hard</span>`,
    max:  `<span class="mx-tag mx-tag--red"><span class="ui-icon">${ICONS.zap}</span> Max</span>`
  };

  historyEl.innerHTML = sortedDates.map(date => {
    const entries = grouped[date];
    const dayMins = entries.reduce((s, { entry }) => s + (parseFloat(entry.duration) || 0), 0);
    const cards   = entries.map(({ entry, idx }) => {
      const cfg   = window.cardioTab?.getActivityConfig?.(entry.type) || { label: entry.type || 'Other', iconName: 'activity' };
      const iconSvg = ICONS[cfg.iconName] || ICONS.activity;
      const dist  = parseFloat(entry.distance) > 0 ? parseFloat(entry.distance).toFixed(1) : null;
      const pace  = entry.paceOrSpeed
        ? entry.paceOrSpeed.value
        : (dist && entry.duration > 0
            ? (window.cardioTab?.computePaceOrSpeed?.({ type: entry.type, durationMinutes: entry.duration, distanceKm: entry.distance })?.value || null)
            : null);
      const tags  = [
        dist ? `<span class="mx-tag"><span class="ui-icon">${ICONS.mapPin}</span> ${dist} km</span>` : '',
        parseFloat(entry.calories) > 0 ? `<span class="mx-tag"><span class="ui-icon">${ICONS.flame}</span> ${Math.round(entry.calories)} kcal</span>` : '',
        parseFloat(entry.heartRate) > 0 ? `<span class="mx-tag"><span class="ui-icon">${ICONS.heart}</span> ${Math.round(entry.heartRate)} bpm</span>` : '',
        entry.intensity && entry.intensity !== 'moderate' ? (_intensityTag[entry.intensity] || '') : '',
        entry.source === 'activity-sync' ? '<span class="mx-tag" title="Synced from your tracker">Synced</span>' : ''
      ].filter(Boolean).join('');
      const label = _esc(cfg.label);

      return `
        <div class="cardio-entry-card mx-row">
          <div class="cardio-entry-icon mx-row-ico"><span class="ui-icon">${iconSvg}</span></div>
          <div class="cardio-entry-info mx-row-main">
            <div class="cardio-entry-title mx-row-title">${label}</div>
            ${tags ? `<div class="cardio-entry-stats mx-tags">${tags}</div>` : ''}
            ${entry.notes ? `<div class="cardio-entry-notes">${_esc(entry.notes)}</div>` : ''}
          </div>
          <div class="mx-row-right">
            ${entry.duration > 0 ? `<span class="mx-row-big">${Math.round(entry.duration)}<span class="mx-unit"> min</span></span>` : ''}
            ${pace ? `<span class="mx-row-sm">${_esc(pace)}</span>` : ''}
          </div>
          <button class="cardio-remove-btn mx-iconbtn mx-iconbtn--ghost" onclick="removeCardioEntry(${idx})" title="Remove" aria-label="Remove ${label} session"><span class="ui-icon">${ICONS.x}</span></button>
        </div>`;
    }).join('');

    return `
      <section class="cardio-day-group pod mx-pod" aria-label="${_dateLabel(date)}">
        <div class="cardio-day-header"><span>${_dateLabel(date)} &nbsp;·&nbsp; ${date}</span><span class="cardio-day-total">${Math.round(dayMins)} min</span></div>
        <div>${cards}</div>
      </section>`;
  }).join('');

  // Keep legacy cardioBody in sync for anything that still reads it
  const legacyBody = document.getElementById('cardioBody');
  if (legacyBody) {
    legacyBody.innerHTML = '';
    log.forEach((entry, index) => {
      legacyBody.innerHTML += `<tr><td>${_esc(entry.date)}</td><td>${_esc(entry.type)}</td><td>${_esc(entry.duration)}</td><td>${_esc(entry.distance || '-')}</td><td>${_esc(entry.calories || '-')}</td><td>${_esc(entry.notes || '')}</td><td><button onclick="removeCardioEntry(${index})" class="remove-btn" aria-label="Remove cardio entry"><span class="ui-icon">${ICONS.x}</span></button></td></tr>`;
    });
  }

  if (document.getElementById('progressTab')?.classList.contains('active')) {
    showWorkoutProgress();
  }
}

function removeCardioEntry(index) {
  const log = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  // A workout synced from the user's tracker is remembered as removed, so the
  // next sync doesn't add it back.
  window.activitySyncBridge?.dismissSyncedCardio?.(log[index]);
  log.splice(index, 1);
  localStorage.setItem(`cardioLog_${currentUser}`, JSON.stringify(log));
  renderCardio();
  updateMacroUI();
}

let progressChart;
let monotonyChart;
let strainChart;
const SAFE_MONOTONY_THRESHOLD = 2;
const SAFE_STRAIN_THRESHOLD = 6000;

function renderLineChart(labels, label, data, trend, forecast) {
  const canvas = document.getElementById('progressCanvas');
  const ctx = canvas.getContext('2d');
  if (progressChart) progressChart.destroy();
  const P = window.CHART_PALETTE || {};
  progressChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label,
          data,
          tension: .4,
          borderColor: P.primary,
          backgroundColor: (c) => chartAreaGradient(ctx, c.chart, _accent('--acc-3d9d73', 0.22), _accent('--acc-3d9d73', 0)),
          fill: true
        },
        trend ? { label: 'Trend', data: trend, borderDash: [5,5], borderColor: P.textMuted, tension:.4, fill:false } : null,
        forecast ? { label: 'Forecast', data: forecast, borderColor: P.gold, borderDash: [2,2], tension:.4, fill:false } : null
      ].filter(Boolean)
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: { y: { beginAtZero: true } }
    }
  });
}

function startOfWeek(dateText) {
  const d = new Date(`${dateText}T00:00:00`);
  const day = d.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + mondayOffset);
  return d;
}

function deriveWorkoutIntensity(workout) {
  if (Number.isFinite(workout?.intensity) && workout.intensity > 0) return workout.intensity;
  const rows = Array.isArray(workout?.log) ? workout.log : [];
  let weightedTotal = 0;
  let repsTotal = 0;
  rows.forEach(entry => {
    const reps = Array.isArray(entry?.repsArray) ? entry.repsArray : [];
    const weights = Array.isArray(entry?.weightsArray) ? entry.weightsArray : [];
    reps.forEach((rep, idx) => {
      const r = Number(rep);
      const w = Number(weights[idx]);
      if (!Number.isFinite(r) || !Number.isFinite(w)) return;
      weightedTotal += r * w;
      repsTotal += r;
    });
  });
  if (!repsTotal) return 1;
  return weightedTotal / repsTotal;
}

function buildWeeklyLoadMetrics(workouts) {
  const dayLoadMap = {};
  (workouts || []).forEach(w => {
    if (!w?.date) return;
    const storedVolume = Number(w.volume);
    const volume = Number.isFinite(storedVolume) && storedVolume > 0
      ? storedVolume
      : calculateWorkoutVolume(w);
    const intensity = deriveWorkoutIntensity(w);
    const dayLoad = volume * intensity;
    if (!Number.isFinite(dayLoad) || dayLoad < 0) return;
    dayLoadMap[w.date] = (dayLoadMap[w.date] || 0) + dayLoad;
  });

  const weeks = {};
  Object.entries(dayLoadMap).forEach(([dateText, dayLoad]) => {
    const weekStart = startOfWeek(dateText).toISOString().slice(0, 10);
    if (!weeks[weekStart]) {
      weeks[weekStart] = { weekStart, dailyLoads: [0, 0, 0, 0, 0, 0, 0] };
    }
    const dayIndex = ((new Date(`${dateText}T00:00:00`).getDay() + 6) % 7);
    weeks[weekStart].dailyLoads[dayIndex] += dayLoad;
  });

  return Object.values(weeks)
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
    .map(w => {
      const weeklyLoad = w.dailyLoads.reduce((sum, value) => sum + value, 0);
      const weeklyMonotony = calculateMonotony(w.dailyLoads);
      const weeklyStrain = calculateStrain(weeklyMonotony, weeklyLoad);
      return {
        weekStart: w.weekStart,
        weeklyLoad,
        weeklyMonotony,
        weeklyStrain
      };
    });
}

function renderTrainingLoadCharts(workouts) {
  const panel = document.getElementById('trainingLoadPanel');
  const alerts = document.getElementById('loadAlerts');
  if (!panel || !alerts) return;

  const weekly = buildWeeklyLoadMetrics(workouts);
  if (!weekly.length) {
    panel.style.display = 'none';
    alerts.innerHTML = '';
    if (monotonyChart) monotonyChart.destroy();
    if (strainChart) strainChart.destroy();
    return;
  }

  panel.style.display = 'block';
  const labels = weekly.map(w => w.weekStart);
  const monotonyValues = weekly.map(w => Number(w.weeklyMonotony.toFixed(2)));
  const strainValues = weekly.map(w => Math.round(w.weeklyStrain));

  const monotonyCtx = document.getElementById('monotonyCanvas').getContext('2d');
  const strainCtx = document.getElementById('strainCanvas').getContext('2d');
  const P = window.CHART_PALETTE || {};

  if (monotonyChart) monotonyChart.destroy();
  monotonyChart = new Chart(monotonyCtx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Weekly Monotony',
        data: monotonyValues,
        backgroundColor: monotonyValues.map(v => v > SAFE_MONOTONY_THRESHOLD ? P.danger : P.primary),
        borderRadius: 6,
        borderSkipped: false,
        maxBarThickness: 34
      }]
    },
    options: {
      plugins: {
        tooltip: {
          callbacks: {
            afterLabel: () => 'Mean daily load / daily load standard deviation'
          }
        }
      },
      scales: { y: { beginAtZero: true } }
    }
  });

  if (strainChart) strainChart.destroy();
  strainChart = new Chart(strainCtx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Weekly Strain',
        data: strainValues,
        backgroundColor: strainValues.map(v => v > SAFE_STRAIN_THRESHOLD ? P.danger : P.gold),
        borderRadius: 6,
        borderSkipped: false,
        maxBarThickness: 34
      }]
    },
    options: {
      plugins: {
        tooltip: {
          callbacks: {
            afterLabel: () => 'Weekly monotony × weekly load'
          }
        }
      },
      scales: { y: { beginAtZero: true } }
    }
  });

  const riskWeeks = weekly.filter(w => w.weeklyMonotony > SAFE_MONOTONY_THRESHOLD || w.weeklyStrain > SAFE_STRAIN_THRESHOLD);
  alerts.innerHTML = riskWeeks.length
    ? `<strong><span class="ui-icon">${ICONS.alertTriangle}</span> Deload suggestion:</strong> High stress detected in week(s) ${riskWeeks.map(w => w.weekStart).join(', ')}. Consider reducing volume/intensity by 20–40%.`
    : `<strong><span class="ui-icon">${ICONS.check}</span> Load balance looks good.</strong> No high monotony/strain weeks detected in selected range.`;
}

function renderWorkoutMetricsChart(labels, volumes, intensities, estimated1RMs) {
  const canvas = document.getElementById('progressCanvas');
  const ctx = canvas.getContext('2d');
  if (progressChart) progressChart.destroy();
  const P = window.CHART_PALETTE || {};
  progressChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Session Volume',
          data: volumes,
          tension: .35,
          borderColor: P.primary,
          backgroundColor: (c) => chartAreaGradient(ctx, c.chart, _accent('--acc-3d9d73', 0.22), _accent('--acc-3d9d73', 0)),
          fill: true,
          yAxisID: 'yVolume'
        },
        {
          label: 'Avg Intensity (%)',
          data: intensities,
          tension: .35,
          borderColor: P.gold,
          borderDash: [4, 3],
          fill: false,
          yAxisID: 'yIntensity'
        },
        {
          label: 'Estimated 1RM',
          data: estimated1RMs,
          tension: .35,
          borderColor: P.primaryPale,
          fill: false,
          yAxisID: 'yVolume'
        }
      ]
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        yVolume: {
          beginAtZero: true,
          position: 'left'
        },
        yIntensity: {
          beginAtZero: true,
          position: 'right',
          suggestedMax: 100,
          grid: {
            drawOnChartArea: false
          }
        }
      }
    }
  });
}

/* ── Exercise Progress Chart ─────────────────────────────────── */
let _exChart = null; // Chart.js instance for exercise chart

function _buildExerciseMap() {
  let workouts = getProgressWorkoutsSync().filter(w => w && w.date);
  if (window.PlanLimits) {
    const clipped = window.PlanLimits.clipHistory(workouts, w => w.date);
    workouts = clipped.items;
    _noteProgressHidden(clipped.hidden);
  }
  const map = {}; // exercise name → [{date, entry}]
  workouts.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  workouts.forEach(w => {
    (w.log || []).forEach(e => {
      if (!e.exercise) return;
      if (!map[e.exercise]) map[e.exercise] = [];
      map[e.exercise].push({ date: w.date, entry: e });
    });
  });
  return map;
}

function _exSessionPoints(sessions, metric) {
  // sessions: [{date, entry}]
  return sessions.map(({ date, entry }) => {
    const weights = entry.weightsArray || [];
    const reps = entry.repsArray || [];
    let val = 0;
    if (metric === 'weight') {
      val = Math.max(...weights.map(w => Number(w) || 0), 0);
    } else if (metric === 'volume') {
      val = weights.reduce((s, w, i) => s + (Number(w) || 0) * (Number(reps[i]) || 0), 0);
    } else if (metric === 'e1rm') {
      val = Math.max(...weights.map((w, i) => {
        const r = Number(reps[i]) || 0;
        return r > 0 ? (Number(w) || 0) * (1 + r / 30) : 0;
      }), 0);
    } else if (metric === 'reps') {
      val = reps.reduce((s, r) => s + (Number(r) || 0), 0);
    }
    return { date, val: Math.round(val * 10) / 10 };
  });
}

function renderExerciseChart(exerciseName, metric = 'weight') {
  const container = document.getElementById('exerciseProgress');
  if (!container) return;

  const map = _buildExerciseMap();

  const liftHistoryEl = container.querySelector('.ex-lift-history');
  if (window.LiftHistory) window.LiftHistory.render(liftHistoryEl, exerciseName || null);

  // ── if no exercise selected, render a grid of mini-summary cards ──
  if (!exerciseName) {
    // show all-exercise summary cards
    renderExerciseSummaryCards(map, container, metric);
    return;
  }

  const sessions = (map[exerciseName] || []);
  // Apply date range filter
  const startEl = document.getElementById('startRange');
  const endEl = document.getElementById('endRange');
  const filtered = sessions.filter(s => {
    if (startEl?.value && s.date < startEl.value) return false;
    if (endEl?.value && s.date > endEl.value) return false;
    return true;
  });

  if (filtered.length === 0) {
    const noData = container.querySelector('.ex-chart-empty');
    if (noData) noData.style.display = 'block';
    const canvas = container.querySelector('#exerciseDetailCanvas');
    if (canvas) canvas.style.display = 'none';
    const summary = container.querySelector('.ex-chart-summary');
    if (summary) summary.innerHTML = '<span style="color:var(--text-muted)">No sessions in selected date range.</span>';
    if (_exChart) { _exChart.destroy(); _exChart = null; }
    return;
  }

  const points = _exSessionPoints(filtered, metric);
  const labels = points.map(p => {
    const d = new Date(p.date + 'T00:00:00');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  });
  const values = points.map(p => p.val);
  const unit = (filtered[0]?.entry?.unit) || 'kg';

  const metricLabel = { weight: `Max Weight (${unit})`, volume: `Volume (${unit})`, e1rm: `Est. 1RM (${unit})`, reps: 'Total Reps' }[metric];

  // compute a simple linear trend
  const n = values.length;
  let trend = null;
  if (n >= 3) {
    const xi = values.map((_, i) => i);
    const meanX = xi.reduce((a, b) => a + b, 0) / n;
    const meanY = values.reduce((a, b) => a + b, 0) / n;
    const slope = xi.reduce((s, x, i) => s + (x - meanX) * (values[i] - meanY), 0) /
                  xi.reduce((s, x) => s + (x - meanX) ** 2, 0);
    const intercept = meanY - slope * meanX;
    trend = xi.map(x => Math.round((intercept + slope * x) * 10) / 10);
  }

  // Update the chart
  const canvas = container.querySelector('#exerciseDetailCanvas');
  if (!canvas) return;
  canvas.style.display = 'block';
  const noData = container.querySelector('.ex-chart-empty');
  if (noData) noData.style.display = 'none';
  const ctx = canvas.getContext('2d');
  if (_exChart) _exChart.destroy();
  _exChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: metricLabel,
          data: values,
          borderColor: _accent('--acc-2d7d5b'),
          backgroundColor: _accent('--acc-2d7d5b', 0.10),
          borderWidth: 2.5,
          pointBackgroundColor: _accent('--acc-2d7d5b'),
          pointRadius: values.length <= 12 ? 5 : 3,
          pointHoverRadius: 7,
          tension: 0.35,
          fill: true,
        },
        // The coach's planned weight, dashed amber (weight view only).
        metric === 'weight' && window.LiftHistory ? window.LiftHistory.targetDataset(exerciseName, points) : null,
        trend ? {
          label: 'Trend',
          data: trend,
          borderColor: 'rgba(99,102,241,0.65)',
          borderDash: [6, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0,
          fill: false,
        } : null,
      ].filter(Boolean),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: trend !== null || (metric === 'weight' && !!window.LiftHistory?.targetSeries(exerciseName, points)), labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.dataset.label}: ${ctx.parsed.y}${metric !== 'reps' ? ' ' + unit : ''}`
          }
        }
      },
      scales: {
        x: { ticks: { maxRotation: 45, font: { size: 11 } }, grid: { display: false } },
        y: { beginAtZero: false, ticks: { font: { size: 11 } } }
      }
    }
  });

  // Update summary row
  const max = Math.max(...values);
  const latest = values[values.length - 1];
  const first = values[0];
  const delta = latest - first;
  const deltaSign = delta > 0 ? '▲' : delta < 0 ? '▼' : '—';
  const deltaColor = delta > 0 ? '#4ade80' : delta < 0 ? '#f87171' : 'var(--text-muted)';
  const sessions2 = filtered.length;
  const summaryEl = container.querySelector('.ex-chart-summary');
  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="ex-stat-chip"><span class="ex-stat-val">${max}${metric !== 'reps' ? ' ' + unit : ''}</span><span class="ex-stat-lbl">All-time high</span></div>
      <div class="ex-stat-chip"><span class="ex-stat-val">${latest}${metric !== 'reps' ? ' ' + unit : ''}</span><span class="ex-stat-lbl">Latest</span></div>
      <div class="ex-stat-chip"><span class="ex-stat-val" style="color:${deltaColor}">${deltaSign} ${Math.abs(Math.round(delta * 10) / 10)}${metric !== 'reps' ? ' ' + unit : ''}</span><span class="ex-stat-lbl">vs first</span></div>
      <div class="ex-stat-chip"><span class="ex-stat-val">${sessions2}</span><span class="ex-stat-lbl">Sessions</span></div>
    `;
  }
}

function renderExerciseSummaryCards(map, container, metric) {
  // Destroy old chart
  if (_exChart) { _exChart.destroy(); _exChart = null; }
  const canvas = container.querySelector('#exerciseDetailCanvas');
  if (canvas) canvas.style.display = 'none';
  const noData = container.querySelector('.ex-chart-empty');
  const cardsEl = container.querySelector('.ex-all-cards');
  if (!cardsEl) return;
  cardsEl.innerHTML = '';

  const entries = Object.entries(map);
  if (entries.length === 0) {
    if (noData) noData.style.display = 'block';
    return;
  }
  if (noData) noData.style.display = 'none';

  entries.sort((a, b) => a[0].localeCompare(b[0])).forEach(([name, sessions]) => {
    if (sessions.length < 1) return;
    const latest = sessions[sessions.length - 1];
    const first = sessions[0];
    const lPoints = _exSessionPoints([latest], metric);
    const fPoints = _exSessionPoints([first], metric);
    const lVal = lPoints[0]?.val ?? 0;
    const fVal = fPoints[0]?.val ?? 0;
    const delta = lVal - fVal;
    const unit = latest.entry?.unit || 'kg';
    const deltaSign = delta > 0 ? '▲' : delta < 0 ? '▼' : '—';
    const deltaColor = delta > 0 ? '#4ade80' : delta < 0 ? '#f87171' : 'var(--text-muted)';

    const card = document.createElement('button');
    card.className = 'ex-summary-card';
    card.innerHTML = `
      <div class="ex-summary-name">${name}</div>
      <div class="ex-summary-val">${lVal}${metric !== 'reps' ? ' ' + unit : ''}</div>
      <div class="ex-summary-delta" style="color:${deltaColor}">${deltaSign} ${Math.abs(Math.round(delta * 10) / 10)} <span style="font-size:0.65rem;opacity:0.7;">vs first</span></div>
      <div class="ex-summary-sessions">${sessions.length} sessions</div>
    `;
    card.addEventListener('click', () => {
      const picker = container.querySelector('#exPicker');
      if (picker) picker.value = name;
      renderExerciseChart(name, metric);
      cardsEl.style.display = 'none';
    });
    cardsEl.appendChild(card);
  });
}

function renderExerciseProgress() {
  const container = document.getElementById('exerciseProgress');
  if (!container) return;

  // Build exercise list
  const map = _buildExerciseMap();
  const exercises = Object.keys(map).sort();

  container.innerHTML = `
    <!-- ── Picker row ─────────────────────────────── -->
    <div class="ex-picker-row">
      <select id="exPicker" class="ex-picker-select">
        <option value="">All exercises</option>
        ${exercises.map(name => `<option value="${name}">${name}</option>`).join('')}
      </select>
      <div class="ex-metric-tabs" role="group" aria-label="Metric">
        <button class="ex-metric-btn active" data-metric="weight">Weight</button>
        <button class="ex-metric-btn" data-metric="volume">Volume</button>
        <button class="ex-metric-btn" data-metric="e1rm">Est 1RM</button>
        <button class="ex-metric-btn" data-metric="reps">Reps</button>
      </div>
    </div>

    <!-- ── Chart canvas ───────────────────────────── -->
    <div class="ex-chart-wrap">
      <canvas id="exerciseDetailCanvas" style="display:none;"></canvas>
      <p class="ex-chart-empty" style="display:none;text-align:center;color:var(--text-muted);padding:32px 0;">No data for selected range.</p>
    </div>

    <!-- ── Summary strip ─────────────────────────── -->
    <div class="ex-chart-summary"></div>

    <!-- ── Tiles + tagged sessions (src/js/lift-history.js) ── -->
    <div class="ex-lift-history"></div>

    <!-- ── All-exercises mini card grid ─────────── -->
    <div class="ex-all-cards"></div>
  `;

  let currentMetric = 'weight';
  const picker = container.querySelector('#exPicker');
  const metricBtns = container.querySelectorAll('.ex-metric-btn');
  const cardsEl = container.querySelector('.ex-all-cards');

  picker.addEventListener('change', () => {
    const name = picker.value;
    if (name) {
      cardsEl.style.display = 'none';
    } else {
      cardsEl.style.display = '';
    }
    renderExerciseChart(name || null, currentMetric);
  });

  metricBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      metricBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMetric = btn.dataset.metric;
      const name = picker.value || null;
      if (!name) {
        renderExerciseSummaryCards(map, container, currentMetric);
      } else {
        renderExerciseChart(name, currentMetric);
      }
    });
  });

  // Initial render: show all-exercise summary grid
  renderExerciseSummaryCards(map, container, currentMetric);
}

// The program Today follows, as saved, or null.
function activeProgramForMap() {
  const core = window.programBuilderV2Core;
  const user = window.currentUser || currentUser;
  const active = core?.activeProgramRecord ? core.activeProgramRecord(window, { userId: user }) : null;
  if (!active) return null;
  for (const key of ['programs_' + user, 'programs']) {
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      const hit = Array.isArray(list) && list.find(p => p && (p.programId === active.programId || p.id === active.programId));
      if (hit) return hit;
    } catch { /* try the next list */ }
  }
  return null;
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-rv-map]');
  const box = btn?.closest('.rv-map');
  if (!box) return;
  box.querySelectorAll('[data-rv-map]').forEach((b) => {
    const on = b === btn;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  box.querySelectorAll('[data-rv-view]').forEach((v) => { v.hidden = v.dataset.rvView !== btn.dataset.rvMap; });
});

// Pro: hard sets per muscle region (upper chest, side delts, long head…) for
// the 7 days up to the last session in range. Logic lives in regionalVolume.js.
function renderRegionalVolumeSection(workouts) {
  if (typeof computeRegionalVolume !== 'function') return '';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const heading = '<h4>Regional Volume <span class="chip rv-pro-chip">Pro</span></h4>';

  if (!(typeof hasPaidAccess === 'function' && hasPaidAccess())) {
    return heading + (typeof renderLockedCard === 'function'
      ? renderLockedCard('Regional muscle volume', 'pro',
        'See sets for upper vs mid chest, side vs rear delts, biceps long vs short head — and which regions are lagging.')
      : '');
  }

  const rv = computeRegionalVolume(workouts || []);
  if (!rv.latest || !rv.latest.muscles.length) {
    return heading + '<p class="progress-empty">Log some sets to see volume per muscle region.</p>';
  }

  const fmt = (n) => (Math.round(n * 10) / 10).toString();
  const dayLabel = (key) => new Date(key + 'T00:00:00Z')
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

  // Done vs planned: the same map for the program the lifter follows.
  const mapHtml = (() => {
    if (!window.RegionMap) return '';
    const done = window.RegionMap.render(window.RegionMap.fromMuscles(rv.latest.muscles));
    const program = activeProgramForMap();
    const plan = program && window.ProgramAuditCore ? window.ProgramAuditCore.audit(program, { fixes: false }) : null;
    if (!plan) return `<div class="rv-map">${done}</div>`;
    return `<div class="rv-map">
      <div class="mx-segs rv-map-segs" role="group" aria-label="Sets done or planned">
        <button type="button" class="active" aria-pressed="true" data-rv-map="done">Done</button>
        <button type="button" aria-pressed="false" data-rv-map="plan">Planned</button>
      </div>
      <div data-rv-view="done">${done}</div>
      <div data-rv-view="plan" hidden>${window.RegionMap.render(window.RegionMap.fromMuscles(plan.muscles))}
        <p class="rv-foot">A normal week of ${esc(program.name || program.title || 'your program')}.</p></div>
    </div>`;
  })();

  const gapItems = rv.gaps.slice(0, 4).map((g) => `<li class="rv-gap">
      <strong>${esc(g.label)}</strong>: ${g.kind === 'muscle'
        ? (g.sets > 0 ? `only ${fmt(g.sets)} sets, all from other lifts.` : 'not trained.')
        : `${fmt(g.sets)} sets vs ${fmt(g.topSets)} for ${esc(g.topLabel.toLowerCase())}.`}
      <span class="rv-gap-tip">${esc(g.tip)}</span>
    </li>`).join('');

  const muscleBlocks = rv.latest.muscles.map((m) => {
    const maxRegion = Math.max(...m.regions.map((r) => r.sets), 0.0001);
    const rows = m.regions.map((r) => `<div class="rv-region">
        <span class="rv-region-name">${esc(r.label)}</span>
        <div class="ratio-track rv-track"><div class="ratio-fill" style="width:${Math.round((r.sets / maxRegion) * 100)}%"></div></div>
        <span class="rv-region-sets">${fmt(r.sets)}</span>
      </div>`).join('');
    return `<details class="bb-row rv-muscle">
        <summary class="bb-row-top">
          <span class="bb-row-name">${esc(m.label)}</span>
          <span class="chip">${fmt(m.sets)} sets</span>
        </summary>
        <div class="rv-regions">${rows}</div>
      </details>`;
  }).join('');

  const evidenceLabel = { strong: 'Strong evidence', moderate: 'Moderate evidence', theoretical: 'Theory', estimated: 'Estimated' };
  const exerciseRows = rv.exercises.map((ex) => {
    const regionText = ex.regions.filter((r) => r.credit >= 0.5).slice(0, 3)
      .map((r) => `${esc(r.label)}${r.credit < 1 ? ` ×${r.credit}` : ''}`).join(', ');
    return `<li class="rv-ex">
        <div class="rv-ex-top">
          <span class="rv-ex-name">${esc(ex.exercise)}</span>
          <span class="chip rv-ev rv-ev--${esc(ex.evidence)}">${esc(evidenceLabel[ex.evidence] || '')}</span>
        </div>
        <div class="rv-ex-regions">${fmt(ex.sets)} sets → ${regionText}</div>
        ${ex.note ? `<div class="rv-ex-note">${esc(ex.note)}</div>` : ''}
      </li>`;
  }).join('');

  const unmappedNote = rv.unmapped.length
    ? `<p class="rv-foot">Not counted (unknown movement): ${rv.unmapped.slice(0, 5).map(esc).join(', ')}${rv.unmapped.length > 5 ? '…' : ''}</p>`
    : '';

  return `${heading}
    <p class="rv-sub">Hard sets per muscle region, ${esc(dayLabel(rv.latest.from))} – ${esc(dayLabel(rv.latest.to))}. A set counts 1 for regions it fully trains and less for regions it trains partly.</p>
    ${gapItems ? `<div class="rv-gaps"><strong>Lagging or missing</strong><ul>${gapItems}</ul></div>` : ''}
    ${rv.latest.fullWeek ? '' : '<p class="rv-foot">Lagging regions show once you have a full week of training logged.</p>'}
    ${mapHtml}
    <div class="bb-list">${muscleBlocks}</div>
    <details class="rv-why">
      <summary>How each exercise was counted</summary>
      <ul class="rv-ex-list">${exerciseRows}</ul>
      ${unmappedNote}
    </details>`;
}

function renderBodybuildingProgressPanel(workouts) {
  const panel = document.getElementById('bodybuildingProgressPanel');
  if (!panel) return;
  if (typeof computeBodybuildingProgressSummary !== 'function') {
    panel.innerHTML = '';
    return;
  }

  if (!Array.isArray(workouts) || workouts.length === 0) {
    panel.innerHTML = '';
    return;
  }
  const summary = computeBodybuildingProgressSummary(workouts);
  const volumeRows = (summary.muscleGroupVolume || [])
    .map(group => {
      const plannedLabel = group.planned > 0 ? group.planned.toFixed(0) : '—';
      const hasPlan = group.planned > 0;
      const pct = hasPlan ? Math.round(Math.min(1, group.ratio) * 100) : 0;
      const over = hasPlan && group.actual > group.planned;
      const status = hasPlan ? `${(group.ratio * 100).toFixed(0)}%` : 'Unplanned';
      return `<div class="bb-row">
        <div class="bb-row-top">
          <span class="bb-row-name">${group.muscleGroup}</span>
          <span class="chip">${status}</span>
        </div>
        <div class="bb-row-mid">
          <div class="ratio-track${over ? ' is-over' : ''}"><div class="ratio-fill" style="width:${pct}%"></div></div>
          <span class="bb-row-nums">${group.actual.toFixed(0)} / ${plannedLabel}</span>
        </div>
      </div>`;
    })
    .join('');

  const consistencyRows = (summary.exerciseConsistency || [])
    .slice(0, 8)
    .map(item => `<div class="bb-row bb-row--consistency">
        <span class="bb-row-name">${item.exercise}</span>
        <div class="bb-row-stats">
          <span class="chip">${item.sessions} sessions</span>
          <span class="chip">${item.avgDaysBetween ? item.avgDaysBetween.toFixed(1) + 'd apart' : '—'}</span>
        </div>
      </div>`)
    .join('');

  const weakPointItems = (summary.weakPointFocus || [])
    .map(item => `<li><strong>${item.muscleGroup}</strong>: ${item.recommendation}</li>`)
    .join('');
  const assumptionItems = (summary.assumptions || [])
    .map(text => `<li>${text}</li>`)
    .join('');

  panel.innerHTML = `
    <h4>Muscle Group Weekly Volume (actual vs planned)</h4>
    <div class="bb-list">
      ${volumeRows || '<p class="progress-empty">No resistance log data in selected range.</p>'}
    </div>
    ${renderRegionalVolumeSection(workouts)}
    <h4>Exercise Consistency</h4>
    <div class="bb-list">
      ${consistencyRows || '<p class="progress-empty">No consistency data yet.</p>'}
    </div>
    <h4>Weak-Point Focus</h4>
    <ul>${weakPointItems || '<li class="progress-empty">No weak points flagged this week.</li>'}</ul>
    <details>
      <summary>Mapping assumptions</summary>
      <ul>${assumptionItems}</ul>
    </details>
  `;
}

// Insights needs the whole history, not just the last 7 days in
// `workouts_{user}` (older logs are archived locally, then to the backend).
function getProgressWorkoutsSync() {
  if (typeof window.getFullWorkoutHistory === 'function') return window.getFullWorkoutHistory(currentUser);
  return JSON.parse(localStorage.getItem(`workouts_${currentUser}`)) || [];
}

async function fetchWorkouts() {
  if (typeof window.loadFullWorkoutHistory === 'function') {
    try { return await window.loadFullWorkoutHistory(currentUser); } catch {}
  }
  return getProgressWorkoutsSync();
}

async function fetchWorkoutHistory() {
  const workouts = await fetchWorkouts();
  return workouts.map(w => {
    const metrics = typeof calculateWorkoutMetrics === 'function'
      ? calculateWorkoutMetrics(w)
      : null;
    const volume = Number.isFinite(Number(w.sessionVolume)) ? Number(w.sessionVolume) : (metrics?.sessionVolume ?? calculateWorkoutVolume(w));
    const averageIntensity = Number.isFinite(Number(w.averageIntensity)) ? Number(w.averageIntensity) : (metrics?.averageIntensity ?? 0);
    const estimated1RM = Number.isFinite(Number(w.estimated1RM)) ? Number(w.estimated1RM) : (metrics?.estimated1RM ?? 0);
    return { date: w.date, volume, averageIntensity, estimated1RM };
  });
}

// Free accounts see the last 4 weeks (plan-limits.js). One render calls this
// several times, so the hidden counts add up and the note is drawn once
// after the render's synchronous work.
let _progressHiddenTotal = 0;
let _progressNoteQueued = false;
function _noteProgressHidden(hidden) {
  _progressHiddenTotal += hidden;
  if (_progressNoteQueued) return;
  _progressNoteQueued = true;
  setTimeout(() => {
    _progressNoteQueued = false;
    window.PlanLimits?.setHistoryNote(document.getElementById('progressChartsPanel'), 'progressHistoryNote', _progressHiddenTotal);
    _progressHiddenTotal = 0;
  }, 0);
}

function applyDateRange(history) {
  let start = document.getElementById('startRange').value;
  const end = document.getElementById('endRange').value;
  const cutoff = window.PlanLimits ? window.PlanLimits.historyCutoff() : null;
  const startEl = document.getElementById('startRange');
  if (startEl) startEl.min = cutoff || '';
  if (cutoff) {
    const before = (history || []).filter(h => h && h.date && String(h.date).slice(0, 10) < cutoff).length;
    _noteProgressHidden(before);
    if (!start || start < cutoff) start = cutoff;
  }
  if (!start && !end) return history;
  return history.filter(h => {
    const d = h.date;
    if (start && d < start) return false;
    if (end && d > end) return false;
    return true;
  });
}

async function fetchCardioHistory() {
  const cardio = JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || [];
  return cardio.map(c => ({ date: c.date, duration: c.duration }));
}

async function fetchBodyweightHistory() {
  const weights = JSON.parse(localStorage.getItem(`bodyweightLog_${currentUser}`)) || [];
  const pref = getBodyweightPreference();
  const targetUnit = pref.unit === 'lb' ? 'lb' : 'kg';
  return weights.map(w => {
    const baseKg = getEntryWeightKg(w);
    const value = typeof baseKg === 'number' && !Number.isNaN(baseKg)
      ? convertWeightValue(baseKg, 'kg', targetUnit, 1)
      : null;
    return { date: w.date, weight: value };
  });
}

function getProgressArchetype() {
  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  return getHomeAthleteArchetype({}, userId);
}

function average(values) {
  const nums = (Array.isArray(values) ? values : []).map(Number).filter((v) => Number.isFinite(v));
  if (!nums.length) return null;
  return nums.reduce((sum, v) => sum + v, 0) / nums.length;
}

function getArrayTrendSummary(values, options = {}) {
  const nums = (Array.isArray(values) ? values : []).map(Number).filter((v) => Number.isFinite(v));
  const precision = Number.isFinite(options.precision) ? options.precision : 1;
  const fallback = options.fallback || 'No data yet.';
  if (nums.length < 2) return fallback;
  const delta = nums[nums.length - 1] - nums[0];
  const direction = delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat');
  return `${direction} ${Math.abs(delta).toFixed(precision)}`;
}

function getCurrentWeekDateRange() {
  // Sunday to Saturday of the lifter's own week (local calendar, not UTC's).
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  return {
    start: localDateKey(start),
    end: localDateKey(end)
  };
}

function getWorkoutTopSetEntries(workouts, matcher) {
  const entries = [];
  (Array.isArray(workouts) ? workouts : []).forEach((workout) => {
    if (!Array.isArray(workout?.log)) return;
    workout.log.forEach((entry) => {
      const name = String(entry?.exercise || entry?.name || '').toLowerCase();
      if (!name || !matcher.test(name)) return;
      const weights = Array.isArray(entry?.weightsArray) ? entry.weightsArray : [];
      const reps = Array.isArray(entry?.repsArray) ? entry.repsArray : [];
      const bestWeight = Math.max(...weights.map((w) => Number(w) || 0), 0);
      const bestReps = Math.max(...reps.map((r) => Number(r) || 0), 0);
      if (bestWeight <= 0) return;
      entries.push({
        date: workout?.date || '',
        exercise: entry?.exercise || entry?.name || 'Exercise',
        weight: bestWeight,
        reps: bestReps
      });
    });
  });
  return entries.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/**
 * getCurrentProfile / getUserProfile
 * Returns a profile object with athleteInfo (divisionClass, height, currentWeight)
 * sourced from the prepMode phase state + localStorage settings.
 * Both names are aliased because different parts of the codebase use either.
 */
function getCurrentProfile(userId) {
  const uid = userId ||
    (typeof currentUser !== 'undefined' ? currentUser : null) ||
    localStorage.getItem('currentUser') ||
    localStorage.getItem('fitnessAppUser') ||
    localStorage.getItem('username') || '';

  // Try prepMode phase state first (has athleteInfo.divisionClass etc.)
  const phaseState = window.prepModeApi?.getCurrentPhaseState?.(uid) || {};
  const athleteInfo = phaseState.athleteInfo || {};

  // Fallback: read individual settings keys saved by the settings tab
  const divisionClass = athleteInfo.divisionClass ||
    localStorage.getItem(`userDivision_${uid}`) ||
    localStorage.getItem('userDivision') || '';

  const height = athleteInfo.height ||
    localStorage.getItem(`userHeight_${uid}`) ||
    localStorage.getItem('userHeight') || '';

  const currentWeight = athleteInfo.currentWeight ||
    parseFloat(localStorage.getItem(`currentBodyweight_${uid}`)) ||
    parseFloat(localStorage.getItem('currentBodyweight')) || null;

  return {
    athleteInfo: { divisionClass, height, currentWeight, ...athleteInfo },
    division:    divisionClass,
    archetype:   localStorage.getItem('athleteArchetype') || '',
    uid,
  };
}
// Alias — some call getUserProfile, others call getCurrentProfile
window.getCurrentProfile = getCurrentProfile;
window.getUserProfile    = getCurrentProfile;

function renderProgressArchetypeSpotlight(context = {}) {
  const panel = document.getElementById('progressArchetypeSpotlight');
  if (!panel) return;

  const userId = currentUser || localStorage.getItem('currentUser') || localStorage.getItem('username');
  const archetype = getProgressArchetype();
  const workouts = Array.isArray(context.workouts) ? context.workouts : getProgressWorkoutsSync();
  const workoutHistory = Array.isArray(context.workoutHistory) ? context.workoutHistory : [];
  const cardioHistory = Array.isArray(context.cardioHistory) ? context.cardioHistory : (JSON.parse(localStorage.getItem(`cardioLog_${currentUser}`)) || []);
  const bodyweightHistory = Array.isArray(context.bodyweightHistory) ? context.bodyweightHistory : [];
  const checkIns = window.checkinEngine?.loadCheckIns?.(userId) || [];
  const complianceSnapshot = getComplianceSnapshot({}, userId, archetype);
  const bbSummary = typeof computeBodybuildingProgressSummary === 'function' ? computeBodybuildingProgressSummary(workouts || []) : null;
  const posingWeekly = window.posingEngine?.getWeeklySummary?.(userId, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10))) || null;

  const strengthTrend = getArrayTrendSummary(workoutHistory.map((h) => Number(h.estimated1RM || 0)), { precision: 1 });
  const cardioTrend = getArrayTrendSummary(cardioHistory.map((h) => Number(h.duration || 0)), { precision: 0 });
  const bodyweightTrend = getArrayTrendSummary(bodyweightHistory.map((h) => Number(h.weight)), { precision: 1 });

  const checkInAverage = (key) => average(checkIns.map((entry) => Number(getCheckInArchetypeMetricValue(entry, key))));
  const checkInTrend = (key) => getArrayTrendSummary(checkIns.map((entry) => Number(getCheckInArchetypeMetricValue(entry, key))), { precision: 1 });

  const week = getCurrentWeekDateRange();
  const workoutsThisWeek = workouts.filter((w) => w?.date >= week.start && w?.date <= week.end).length;
  const cardioThisWeek = cardioHistory.filter((c) => c?.date >= week.start && c?.date <= week.end).length;
  const cardioMinutesThisWeek = cardioHistory
    .filter((c) => c?.date >= week.start && c?.date <= week.end)
    .reduce((sum, c) => sum + (Number(c?.duration) || 0), 0);

  const squatSeries = getWorkoutTopSetEntries(workouts, /\bsquat\b/);
  const benchSeries = getWorkoutTopSetEntries(workouts, /\bbench\b/);
  const deadliftSeries = getWorkoutTopSetEntries(workouts, /\bdeadlift|sumo|conventional\b/);
  const latestBw = bodyweightHistory[bodyweightHistory.length - 1]?.weight;
  const profile = getCurrentProfile(userId);
  const divisionClass = profile?.athleteInfo?.divisionClass || profile?.division || 'Not set';

  const muscleVolumeRows = (bbSummary?.muscleGroupVolume || []).slice(0, 5).map((group) => {
    const ratio = Number.isFinite(group?.ratio) ? `${Math.round(group.ratio * 100)}%` : 'Unplanned';
    return `<li>${group.muscleGroup}: ${Number(group.actual || 0).toFixed(0)} (${ratio})</li>`;
  }).join('');
  const topSetRows = (bbSummary?.prSummaries?.topSetPRs || []).slice(0, 4).map((item) => `<li>${item.exercise}: ${Number(item.value || 0).toFixed(1)}</li>`).join('');

  const progressCardsByArchetype = {
    bodybuilder: [
      { title: 'Bodyweight Trend', detail: bodyweightTrend },
      { title: 'Check-In Trends', detail: `Physique/posing ${checkInTrend('physiquePosing')} · Cardio adherence ${checkInTrend('cardioAdherence')}` },
      { title: 'Cardio Adherence', detail: `Week cardio: ${cardioThisWeek} sessions / ${cardioMinutesThisWeek} min${checkInAverage('cardioAdherence') ? ` · check-in avg ${checkInAverage('cardioAdherence').toFixed(1)}/10` : ''}` },
      { title: 'Posing Frequency', detail: posingWeekly ? `${posingWeekly.sessions}/${posingWeekly.targetSessions} sessions this week (${posingWeekly.sessionsPercent}%)` : 'No posing logs yet.' },
      { title: 'Muscle-Group Volume', detail: muscleVolumeRows ? `<ul style="margin:6px 0 0 18px;">${muscleVolumeRows}</ul>` : 'No muscle-group volume yet.' }
    ],
    powerlifter: [
      { title: 'Squat / Bench / Deadlift Trend', detail: `Squat ${getArrayTrendSummary(squatSeries.map((x) => x.weight), { precision: 1 })} · Bench ${getArrayTrendSummary(benchSeries.map((x) => x.weight), { precision: 1 })} · Deadlift ${getArrayTrendSummary(deadliftSeries.map((x) => x.weight), { precision: 1 })}` },
      { title: 'Estimated 1RM Trend', detail: strengthTrend },
      { title: 'Top Sets', detail: topSetRows ? `<ul style="margin:6px 0 0 18px;">${topSetRows}</ul>` : 'No top sets yet.' },
      { title: 'Recovery / Fatigue Trend', detail: `Fatigue ${checkInTrend('fatigue')} · Soreness ${checkInTrend('soreness')}` },
      { title: 'Bodyweight Class Tracking', detail: `Latest BW ${Number.isFinite(Number(latestBw)) ? Number(latestBw).toFixed(1) : '—'} · Class ${divisionClass}` }
    ],
    hybrid: [
      { title: 'Strength Trend', detail: strengthTrend },
      { title: 'Cardio Trend', detail: `${cardioTrend} · ${cardioThisWeek} sessions this week` },
      { title: 'Bodyweight Trend', detail: bodyweightTrend },
      { title: 'Workout Consistency', detail: `${workoutsThisWeek} workouts this week · Weekly compliance ${Number(complianceSnapshot?.weekly?.averagePercent || 0).toFixed(0)}%` }
    ],
    recreational: [
      { title: 'Workouts This Week', detail: `${workoutsThisWeek} sessions (${week.start} → ${week.end})` },
      { title: 'Steps / Consistency', detail: `Weekly consistency ${Number(complianceSnapshot?.weekly?.averagePercent || 0).toFixed(0)}% · Steps misses ${(complianceSnapshot?.insightsPayload?.missed?.byTask?.stepsComplete) || 0}` },
      { title: 'Bodyweight Trend', detail: bodyweightTrend },
      { title: 'Simple Strength Progress', detail: strengthTrend }
    ]
  };

  const cards = progressCardsByArchetype[archetype] || progressCardsByArchetype.hybrid;
  const archetypeLabel = archetype.charAt(0).toUpperCase() + archetype.slice(1);
  setInsightSummary('modalities', archetypeLabel);
  panel.innerHTML = `
    <div class="ins-tiles">
      ${cards.map((item) => `
        <article class="ins-tile">
          <span class="ins-tile-label">${item.title}</span>
          <div class="ins-tile-detail">${item.detail || 'No data yet.'}</div>
        </article>
      `).join('')}
    </div>
  `;
}

function setActiveProgress(btnId) {
  document.querySelectorAll('.progress-nav button').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById(btnId);
  if (btn) btn.classList.add('active');
}

/* ── AI Plateau Detector ──────────────────────────────────────────────────── */

function getISOWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function buildPlateauRecentLogs(workouts) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 56);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  return workouts
    .filter(w => w.date && w.date >= cutoffStr && Array.isArray(w.log) && w.log.length)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-20)
    .map(w => ({
      date: w.date,
      exercises: (w.log || []).map(entry => {
        const repsArr = (entry.repsArray || []).filter(r => r != null && r !== '').map(Number);
        const wtsArr  = (entry.weightsArray || []).filter(v => v != null && v !== '').map(Number);
        const avgReps   = repsArr.length ? Math.round(repsArr.reduce((s, v) => s + v, 0) / repsArr.length) : 0;
        const avgWeight = wtsArr.length  ? wtsArr.reduce((s, v) => s + v, 0) / wtsArr.length : 0;
        const unit = entry.unit || 'kg';
        const weightKg = unit === 'lb' ? Math.round(avgWeight * 4.5359) / 10 : Math.round(avgWeight * 10) / 10;
        return {
          name: entry.exercise || 'Exercise',
          sets: Math.max(repsArr.length, wtsArr.length),
          reps: String(avgReps),
          weightKg,
        };
      }).filter(ex => ex.sets > 0),
    }));
}

function injectPlateauCard(result, dismissKey) {
  const cardEl = document.getElementById('aiPlateauCard');
  if (!cardEl) return;
  const parts = [];
  if (result.stall)    parts.push(result.stall);
  if (result.duration) parts.push(`stalled for ${result.duration}`);
  if (result.suggestion) parts.push(result.suggestion);
  const text = parts.join('. ');
  cardEl.innerHTML = `
    <div class="plateau-alert-card">
      <div class="plateau-alert-body">
        <span class="plateau-alert-icon"><span class="ui-icon">${ICONS.bell}</span></span>
        <div>
          <strong class="plateau-alert-heading">Plateau detected</strong>
          <p class="plateau-alert-text">${escapeCoachText(text)}</p>
        </div>
      </div>
      <button type="button" class="plateau-alert-dismiss" aria-label="Dismiss plateau alert"><span class="ui-icon">${ICONS.x}</span></button>
    </div>
  `;
  cardEl.style.display = 'block';
  cardEl.querySelector('.plateau-alert-dismiss').addEventListener('click', () => {
    cardEl.style.display = 'none';
    try { localStorage.setItem(dismissKey, '1'); } catch {}
  });
}

async function runPlateauCheck(username) {
  if (!isProUser()) return;
  const u = username || currentUser || localStorage.getItem('currentUser') || '';
  if (!u) return;

  const now = new Date();
  const weekTag = `${now.getFullYear()}_w${getISOWeek(now)}`;
  const cacheKey   = `aiPlateauCheck_${u}_${weekTag}`;
  const dismissKey = `aiPlateauDismiss_${u}_${weekTag}`;

  // Don't show if dismissed this week
  if (localStorage.getItem(dismissKey) === '1') return;

  // Show cached result immediately if fresh (< 24h)
  const cachedRaw = localStorage.getItem(cacheKey);
  if (cachedRaw) {
    try {
      const cached = JSON.parse(cachedRaw);
      const age = Date.now() - (cached._ts || 0);
      if (age < 86400000) {
        if (cached.plateauDetected) injectPlateauCard(cached, dismissKey);
        return;
      }
    } catch {}
  }

  // Build payload
  const workouts = JSON.parse(localStorage.getItem(`workouts_${u}`) || '[]');
  const recentLogs = buildPlateauRecentLogs(workouts);

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 56);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  const rawBwLog = JSON.parse(localStorage.getItem(`bodyweightLog_${u}`) || '[]');
  const bodyweightHistory = rawBwLog
    .filter(e => e.date && e.date >= cutoffStr)
    .map(e => {
      const kg = typeof getEntryWeightKg === 'function' ? getEntryWeightKg(e) : (e.weightKg || e.weight || null);
      return { date: e.date, weight: typeof kg === 'number' ? Math.round(kg * 10) / 10 : null };
    })
    .filter(e => e.weight != null);

  const checkIns = window.checkinEngine?.loadCheckIns?.(u) || [];
  const recentPerformanceScores = checkIns
    .slice(0, 4)
    .map(c => Number(c.trainingPerformance))
    .filter(v => Number.isFinite(v));

  const settings = JSON.parse(localStorage.getItem(`settings_${u}`) || '{}');
  const trainingMode = settings.profile?.athleteArchetype || 'general';

  // Need enough data to be worth calling
  if (recentLogs.length < 3 && bodyweightHistory.length < 4) return;

  const serverUrl = (typeof window.SERVER_URL !== 'undefined' ? window.SERVER_URL : '')
    || 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(`${serverUrl}/api/ai/plateau-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ recentLogs, bodyweightHistory, trainingMode, recentPerformanceScores }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return;
    const result = await res.json();
    // Cache with timestamp
    try { localStorage.setItem(cacheKey, JSON.stringify({ ...result, _ts: Date.now() })); } catch {}
    if (result.plateauDetected) injectPlateauCard(result, dismissKey);
  } catch {
    // Silent fail — no error UI shown
  }
}

async function showWorkoutProgress(data) {
  setActiveProgress('workoutProgressBtn');
  const workouts = Array.isArray(data?.workouts) ? data.workouts : [];
  if (data && workouts.length === 0) {
    // nothing to show
    return;
  }
  const rawWorkouts = workouts.length ? workouts : await fetchWorkouts();
  const history = workouts.length
    ? workouts.map(w => {
        const metrics = typeof calculateWorkoutMetrics === 'function'
          ? calculateWorkoutMetrics(w)
          : null;
        const volume = Number.isFinite(Number(w.sessionVolume)) ? Number(w.sessionVolume) : (metrics?.sessionVolume ?? calculateWorkoutVolume(w));
        const averageIntensity = Number.isFinite(Number(w.averageIntensity)) ? Number(w.averageIntensity) : (metrics?.averageIntensity ?? 0);
        const estimated1RM = Number.isFinite(Number(w.estimated1RM)) ? Number(w.estimated1RM) : (metrics?.estimated1RM ?? 0);
        return { date: w.date, volume, averageIntensity, estimated1RM };
      })
    : await fetchWorkoutHistory();
  const filtered = applyDateRange(history);
  const filteredWorkouts = applyDateRange(rawWorkouts);
  document.getElementById('recoveryPanel').style.display = 'none';
  const dates = filtered.map(h => h.date);
  const vols = filtered.map(h => h.volume);
  const intensities = filtered.map(h => Number(h.averageIntensity || 0));
  const estimated1RMs = filtered.map(h => Number(h.estimated1RM || 0));
  document.getElementById('exerciseProgress').style.display = 'none';
  document.getElementById('progressCanvas').style.display = 'block';
  document.getElementById('trainingLoadPanel').style.display = 'block';
  const trend = trendPoints(vols);
  const forecast = Array(Math.max(0, dates.length - 1)).fill(null).concat(forecastNext(vols, 4));
  renderLineChart(dates.concat(new Array(4).fill('')), 'Total Volume', vols.concat(new Array(4).fill(null)), trend.concat(new Array(4).fill(null)), forecast);
  renderTrainingLoadCharts(filteredWorkouts);
  renderWorkoutMetricsChart(dates, vols, intensities, estimated1RMs);
  renderBodybuildingProgressPanel(filteredWorkouts);
  renderProgressComplianceSummary();
  renderProgressArchetypeSpotlight({
    workouts: filteredWorkouts,
    workoutHistory: filtered,
    cardioHistory: applyDateRange(await fetchCardioHistory()),
    bodyweightHistory: applyDateRange(await fetchBodyweightHistory())
  });
}

async function showCardioProgress() {
  setActiveProgress('cardioProgressBtn');
  document.getElementById('recoveryPanel').style.display = 'none';
  const cardioHistory = await fetchCardioHistory();
  const filtered = applyDateRange(cardioHistory);
  const dates = filtered.map(h => h.date);
  const mins = filtered.map(h => h.duration);
  document.getElementById('exerciseProgress').style.display = 'none';
  document.getElementById('progressCanvas').style.display = 'block';
  document.getElementById('trainingLoadPanel').style.display = 'none';
  const trend = trendPoints(mins);
  const forecast = Array(Math.max(0, dates.length - 1)).fill(null).concat(forecastNext(mins, 4));
  renderLineChart(dates.concat(new Array(4).fill('')), 'Cardio Minutes', mins.concat(new Array(4).fill(null)), trend.concat(new Array(4).fill(null)), forecast);
  renderBodybuildingProgressPanel([]);
  renderProgressComplianceSummary();
  renderProgressArchetypeSpotlight({
    workouts: applyDateRange(await fetchWorkouts()),
    workoutHistory: applyDateRange(await fetchWorkoutHistory()),
    cardioHistory: filtered,
    bodyweightHistory: applyDateRange(await fetchBodyweightHistory())
  });
}

async function showBodyweightProgress() {
  setActiveProgress('bodyweightProgressBtn');
  document.getElementById('recoveryPanel').style.display = 'none';
  const bodyweightHistory = await fetchBodyweightHistory();
  const filtered = applyDateRange(bodyweightHistory);
  const dates = filtered.map(h => h.date);
  const weights = filtered.map(h => h.weight);
  document.getElementById('exerciseProgress').style.display = 'none';
  document.getElementById('progressCanvas').style.display = 'block';
  document.getElementById('trainingLoadPanel').style.display = 'none';

  const workoutHistory = applyDateRange(await fetchWorkoutHistory());
  const volumeByDate = {};
  workoutHistory.forEach((w) => {
    volumeByDate[w.date] = (volumeByDate[w.date] || 0) + Number(w.volume || 0);
  });

  const macroHistory = JSON.parse(localStorage.getItem(`macroHistory_${currentUser || ''}`) || '[]');
  const intakeByDate = {};
  macroHistory.forEach((entry) => {
    const totals = entry?.totals || {};
    intakeByDate[entry.date] = Number((totals.protein || 0) * 4 + (totals.carbs || 0) * 4 + (totals.fats || 0) * 9);
  });

  const alignedVolume = dates.map((d) => Number(volumeByDate[d] || 0));
  const alignedIntake = dates.map((d) => Number(intakeByDate[d] || 0));
  const weightTrend = trendPoints(weights);

  const canvas = document.getElementById('progressCanvas');
  const ctx = canvas.getContext('2d');
  if (progressChart) progressChart.destroy();
  const P = window.CHART_PALETTE || {};
  progressChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: dates,
      datasets: [
        {
          label: 'Bodyweight',
          data: weights,
          borderColor: P.primary,
          backgroundColor: (c) => chartAreaGradient(ctx, c.chart, _accent('--acc-3d9d73', 0.22), _accent('--acc-3d9d73', 0)),
          fill: true,
          yAxisID: 'yWeight',
          tension: 0.35
        },
        { label: 'Weight Trend', data: weightTrend, borderColor: P.textMuted, borderDash: [5, 5], yAxisID: 'yWeight', tension: 0.35, fill: false },
        { label: 'Training Volume', data: alignedVolume, borderColor: P.primaryPale, yAxisID: 'yVolume', tension: 0.35, fill: false },
        { label: 'Caloric Intake', data: alignedIntake, borderColor: P.gold, yAxisID: 'yIntake', tension: 0.35, fill: false },
      ]
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: {
        yWeight: { type: 'linear', position: 'left', beginAtZero: false },
        yVolume: { type: 'linear', position: 'right', grid: { drawOnChartArea: false } },
        yIntake: { type: 'linear', position: 'right', grid: { drawOnChartArea: false }, offset: true },
      }
    }
  });

  const coachCorner = document.getElementById('coachCorner');
  if (coachCorner) {
    const volumeTrend = alignedVolume.length > 1 ? ((alignedVolume[alignedVolume.length - 1] - alignedVolume[0]) / Math.max(1, alignedVolume[0] || 1)) : 0;
    const intakeTrend = alignedIntake.length > 1 ? ((alignedIntake[alignedIntake.length - 1] - alignedIntake[0]) / Math.max(1, alignedIntake[0] || 1)) : 0;
    const wtTrend = (weightTrend.length > 1 && Number.isFinite(weightTrend[0]))
      ? (weightTrend[weightTrend.length - 1] - weightTrend[0])
      : 0;
    const insight = window.weightTab?.buildWeightVolumeIntakeInsight
      ? window.weightTab.buildWeightVolumeIntakeInsight({ weightTrend: wtTrend, volumeTrend, intakeTrend })
      : 'Review weight, training volume, and calories together to guide adjustments.';

    const wtData = JSON.parse(localStorage.getItem(`weightTrend_${currentUser}`) || 'null');
    const trendText = wtData ? `Weekly change: ${Number(wtData.kgPerWeek || 0).toFixed(2)} kg/week. ${wtData.reason || ''}` : '';
    coachCorner.innerHTML = `<div class="insight-box"><strong>Interpretation:</strong> ${insight}<small>${trendText}</small></div>`;
  }
  renderBodybuildingProgressPanel([]);
  renderProgressComplianceSummary();
  renderProgressArchetypeSpotlight({
    workouts: applyDateRange(await fetchWorkouts()),
    workoutHistory: workoutHistory,
    cardioHistory: applyDateRange(await fetchCardioHistory()),
    bodyweightHistory: filtered
  });
  document.getElementById('recoveryPanel').style.display = 'none';
}

function showExerciseProgress() {
  setActiveProgress('exerciseProgressBtn');
  document.getElementById('progressCanvas').style.display = 'none';
  document.getElementById('exerciseProgress').style.display = 'block';
  document.getElementById('trainingLoadPanel').style.display = 'none';
  document.getElementById('recoveryPanel').style.display = 'none';
  renderExerciseProgress();
  const shownCount = getProgressWorkoutsSync().length;
  fetchWorkouts().then((all) => {
    // Older workouts arrived from the backend — redraw, keeping the picked exercise.
    if (all.length !== shownCount && document.querySelector('#exerciseProgressBtn.active')) {
      const picked = document.querySelector('#exPicker')?.value || '';
      renderExerciseProgress();
      const picker = document.querySelector('#exPicker');
      if (picked && picker && [...picker.options].some(o => o.value === picked)) {
        picker.value = picked;
        picker.dispatchEvent(new Event('change'));
      }
    }
    renderBodybuildingProgressPanel(all);
  });
  renderProgressComplianceSummary();
  Promise.all([fetchWorkouts(), fetchWorkoutHistory(), fetchCardioHistory(), fetchBodyweightHistory()]).then(([workouts, workoutHistory, cardioHistory, bodyweightHistory]) => {
    renderProgressArchetypeSpotlight({
      workouts: applyDateRange(workouts),
      workoutHistory: applyDateRange(workoutHistory),
      cardioHistory: applyDateRange(cardioHistory),
      bodyweightHistory: applyDateRange(bodyweightHistory)
    });
  });
}

function getTodaySorenessForRecovery() {
  try {
    const all = JSON.parse(localStorage.getItem('dailyReadiness_v1')) || {};
    const entry = all[new Date().toDateString()];
    return entry && Number.isFinite(entry.soreness) ? entry.soreness : null;
  } catch {
    return null;
  }
}

function initRecoveryPanelInteractions() {
  const panel = document.getElementById('recoveryPanel');
  if (!panel || panel.dataset.boundInteractions) return;
  panel.dataset.boundInteractions = '1';

  let focused = null;
  function setFocus(muscle) {
    focused = (focused === muscle) ? null : muscle;
    panel.querySelectorAll('.recovery-zone').forEach((el) => {
      const m = el.dataset.muscle;
      el.classList.toggle('is-dim', !!focused && m !== focused);
      el.classList.toggle('is-active', !!focused && m === focused);
    });
    panel.querySelectorAll('#recoveryTableBody .recovery-row').forEach((rowEl) => {
      const m = rowEl.dataset.muscle;
      rowEl.classList.toggle('is-dim', !!focused && m !== focused);
      rowEl.classList.toggle('is-active', !!focused && m === focused);
    });
  }

  panel.addEventListener('click', (e) => {
    const zone = e.target.closest('.recovery-zone');
    const row = e.target.closest('#recoveryTableBody .recovery-row');
    const muscle = zone?.dataset.muscle || row?.dataset.muscle;
    if (muscle) setFocus(muscle);
  });
}

function renderRecoveryProgress(workouts) {
  const panel = document.getElementById('recoveryPanel');
  if (!panel || typeof computeMuscleRecoverySummary !== 'function') return;

  const soreness = getTodaySorenessForRecovery();
  const savedTargets = readMuscleWeeklyTargets(currentUser);

  // Same week as the Log tab's weekly sets card: the program's week when one
  // is running (program-schedule.js programWeekStart), else the last 7 days.
  let weekStart;
  try { weekStart = window.programSchedule?.programWeekStart?.(currentUser) || undefined; } catch { weekStart = undefined; }
  const summary = computeMuscleRecoverySummary(workouts, {
    soreness,
    weeklyTargets: savedTargets || undefined,
    weekStart
  });
  const byMuscle = {};
  summary.forEach((row) => { byMuscle[row.muscle] = row; });

  panel.querySelectorAll('.recovery-zone').forEach((zone) => {
    const row = byMuscle[zone.dataset.muscle];
    if (row) zone.style.fill = row.color;
  });

  const tbody = document.getElementById('recoveryTableBody');
  if (tbody) {
    tbody.innerHTML = summary.map((row) => {
      const pct = Math.round(Math.min(1, row.ratio) * 100);
      const over = row.sets > row.target;
      const label = row.muscle.charAt(0).toUpperCase() + row.muscle.slice(1);
      const daysLabel = row.daysSinceTrained === null
        ? 'Not trained'
        : (row.daysSinceTrained === 0 ? 'Today' : `${row.daysSinceTrained}d ago`);
      return `<div class="recovery-row" data-muscle="${row.muscle}">
        <div class="recovery-row-top">
          <span class="recovery-row-name">${label}</span>
          <span class="chip"><span class="dot" style="background:${row.color}"></span>${row.status}</span>
        </div>
        <div class="recovery-row-mid">
          <div class="ratio-track${over ? ' is-over' : ''}"><div class="ratio-fill" style="width:${pct}%"></div></div>
          <span class="recovery-row-sets">${formatSetCount(row.sets)} / ${row.target} sets</span>
        </div>
        <div class="recovery-row-days">${daysLabel}</div>
      </div>`;
    }).join('');
  }

  initRecoveryPanelInteractions();
}

async function showRecoveryProgress() {
  setActiveProgress('recoveryProgressBtn');
  document.getElementById('progressCanvas').style.display = 'none';
  document.getElementById('exerciseProgress').style.display = 'none';
  document.getElementById('trainingLoadPanel').style.display = 'none';
  document.getElementById('recoveryPanel').style.display = 'block';
  const workouts = await fetchWorkouts();
  renderRecoveryProgress(workouts);
  renderProgressComplianceSummary();
  renderProgressArchetypeSpotlight({
    workouts: applyDateRange(workouts),
    workoutHistory: applyDateRange(await fetchWorkoutHistory()),
    cardioHistory: applyDateRange(await fetchCardioHistory()),
    bodyweightHistory: applyDateRange(await fetchBodyweightHistory())
  });
}

function refreshProgress() {
  // Re-render whichever progress sub-tab is currently active
  const activeBtn = document.querySelector('.progress-nav button.active');
  if (!activeBtn) { showWorkoutProgress(); return; }
  const id = activeBtn.id;
  if (id === 'exerciseProgressBtn') {
    // Re-run the chart with the updated date range
    const picker = document.querySelector('#exPicker');
    const metric = document.querySelector('.ex-metric-btn.active')?.dataset.metric || 'weight';
    if (picker) renderExerciseChart(picker.value || null, metric);
  } else if (id === 'recoveryProgressBtn') {
    showRecoveryProgress();
  } else if (id === 'cardioProgressBtn') {
    showCardioProgress();
  } else if (id === 'bodyweightProgressBtn') {
    showBodyweightProgress();
  } else {
    showWorkoutProgress();
  }
}

// ── Insights sections ──────────────────────────────────────────────
// Collapsible <details class="ins-section"> blocks. Open/closed state is a
// per-device convenience; sections with nothing to show are hidden.
const INSIGHT_SECTIONS_KEY = 'insightsSectionsOpen_v1';

function readInsightSectionState() {
  try { return JSON.parse(localStorage.getItem(INSIGHT_SECTIONS_KEY)) || {}; } catch { return {}; }
}

function setInsightSummary(key, text) {
  const el = document.querySelector(`.ins-section[data-ins="${key}"] .ins-sum`);
  if (el) el.textContent = text || '';
}

function insightBlockHasContent(el) {
  if (el.style.display === 'none' || el.hidden) return false;
  if (el.tagName === 'CANVAS' || el.tagName === 'DETAILS') return true;
  return !!(el.textContent.trim() || el.querySelector('canvas, svg, img'));
}

function syncInsightSections() {
  document.querySelectorAll('#progressTab .ins-section').forEach((section) => {
    const body = section.querySelector('.ins-body');
    const show = !!body && [...body.children].some(insightBlockHasContent);
    // Only write on change: the observer below watches `hidden` too.
    if (section.hidden === show) section.hidden = !show;
  });
}

function initInsightSections() {
  const tab = document.getElementById('progressTab');
  if (!tab) return;
  if (!tab.dataset.insWired) {
    tab.dataset.insWired = '1';
    const saved = readInsightSectionState();
    tab.querySelectorAll('.ins-section').forEach((section) => {
      const key = section.dataset.ins;
      if (key in saved) section.open = !!saved[key];
      section.addEventListener('toggle', () => {
        const state = readInsightSectionState();
        state[key] = section.open;
        try { localStorage.setItem(INSIGHT_SECTIONS_KEY, JSON.stringify(state)); } catch {}
      });
    });
    // Mode switches re-render and show/hide panels; keep sections in step.
    new MutationObserver(syncInsightSections).observe(tab.querySelector('.progress-chart') || tab, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden']
    });
  }
  syncInsightSections();
}

// Shows the 5 most recently set PRs; "Show all" expands to every exercise.
let prListExpanded = false;
const PR_PREVIEW_COUNT = 5;

function renderPRs() {
  const prs = loadPRs(currentUser);
  const panel = document.getElementById('prPanel');
  if (!panel) return;
  const timeframe = document.getElementById('prTimeframe')?.value || 'all';
  const cutoff = timeframe === 'year'
    ? Date.now() - (365 * 24 * 60 * 60 * 1000)
    : 0;
  const formatDate = (stamp) => {
    if (!stamp) return '—';
    const d = new Date(stamp);
    if (Number.isNaN(d.getTime())) return '—';
    return localDateKey(d);
  };

  const rows = [];
  Object.entries(prs).forEach(([ex, pr]) => {
    const heaviestSet = pr?.heaviestSet && Number(pr.heaviestSet.date || 0) >= cutoff
      ? pr.heaviestSet
      : null;
    const highestVolumeSession = pr?.highestVolumeSession && Number(pr.highestVolumeSession.date || 0) >= cutoff
      ? pr.highestVolumeSession
      : null;
    const repEntries = Object.entries(pr?.repPRsByWeight || {})
      .filter(([, value]) => Number(value?.date || 0) >= cutoff)
      .sort((a, b) => Number(b[0]) - Number(a[0]));

    if (!heaviestSet && !highestVolumeSession && repEntries.length === 0) return;

    const latest = Math.max(
      Number(heaviestSet?.date || 0),
      Number(highestVolumeSession?.date || 0),
      ...repEntries.map(([, v]) => Number(v?.date || 0))
    );
    const topRep = repEntries[0];
    rows.push({
      latest,
      html: `<div class="bb-row">
        <div class="bb-row-top">
          <span class="bb-row-name">${ex}</span>
          ${heaviestSet ? `<span class="chip">${heaviestSet.weight} × ${heaviestSet.reps}</span>` : ''}
        </div>
        <small class="goal-card-meta">Most reps @ weight: ${topRep ? `${topRep[0]} × ${topRep[1].reps}` : '—'} · Best session: ${highestVolumeSession ? Number(highestVolumeSession.volume || 0).toFixed(0) : '—'}</small>
        <small class="goal-card-meta">Last PR ${formatDate(latest)}</small>
      </div>`
    });
  });

  setInsightSummary('prs', rows.length ? `${rows.length} lift${rows.length === 1 ? '' : 's'}` : '');
  if (!rows.length) {
    panel.innerHTML = '<p class="progress-empty">No PRs yet. Log workouts to start tracking personal records.</p>';
    return;
  }

  rows.sort((a, b) => b.latest - a.latest);
  const shown = prListExpanded ? rows : rows.slice(0, PR_PREVIEW_COUNT);
  const toggle = rows.length > PR_PREVIEW_COUNT
    ? `<button type="button" class="pr-toggle-btn">${prListExpanded ? 'Show fewer' : `Show all ${rows.length}`}</button>`
    : '';
  panel.innerHTML = `<div class="bb-list">${shown.map(r => r.html).join('')}</div>${toggle}`;
  const btn = panel.querySelector('.pr-toggle-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      prListExpanded = !prListExpanded;
      renderPRs();
    });
  }
}

function getGoalStatusMeta(status) {
  const palette = {
    ahead: { color: 'var(--primary)', label: 'Ahead' },
    on_track: { color: 'var(--primary)', label: 'On track' },
    behind: { color: 'var(--highlight)', label: 'Behind schedule' },
    at_risk: { color: 'var(--danger)', label: 'At risk' }
  };
  return palette[status] || palette.on_track;
}

function renderGoalBar() {
  const goals = loadGoals(currentUser);
  const bar = document.getElementById('goalBar');
  if (!bar) return;
  if (!Array.isArray(goals) || goals.length === 0) {
    bar.innerHTML = '';
    return;
  }
  const topGoal = goals[0];
  const workouts = getProgressWorkoutsSync();
  const progress = calculateGoalProgress(topGoal, workouts);
  const statusMeta = getGoalStatusMeta(progress.status);
  bar.innerHTML = `<div class="goal-card-track"><div class="goal-card-fill" style="background:${statusMeta.color};width:${progress.progressPercent}%;"></div></div><small class="goal-card-foot">${topGoal.title}: ${progress.currentValue.toFixed(1)}/${Number(topGoal.targetValue || 0).toFixed(1)} ${topGoal.unit || ''} • ${statusMeta.label}</small>`;
}

async function submitSmartGoalForm(event) {
  event.preventDefault();
  const feedback = document.getElementById('smartGoalFeedback');
  const title = document.getElementById('goalTitle')?.value?.trim();
  const exercise = document.getElementById('goalExercise')?.value?.trim();
  const targetValue = Number(document.getElementById('goalTargetValue')?.value);
  const startValue = Number(document.getElementById('goalStartValue')?.value);
  const dueDate = document.getElementById('goalDueDate')?.value;

  if (!title || !exercise || !Number.isFinite(targetValue) || !Number.isFinite(startValue) || !dueDate) {
    if (feedback) feedback.textContent = 'Please complete all required SMART goal fields.';
    return;
  }

  const syncToBackend = Boolean(document.getElementById('goalSyncBackend')?.checked);
  const goal = createSmartGoal(currentUser, {
    title,
    type: 'strength',
    exercise,
    targetValue,
    startValue,
    currentValue: startValue,
    dueDate,
    specific: document.getElementById('goalSpecific')?.value || '',
    measurable: document.getElementById('goalMeasurable')?.value || '',
    achievable: document.getElementById('goalAchievable')?.value || '',
    relevant: document.getElementById('goalRelevant')?.value || '',
    timeBound: document.getElementById('goalTimeBound')?.value || dueDate,
    syncToBackend
  });

  if (syncToBackend) {
    const token = localStorage.getItem('token') || '';
    await syncGoalsToBackend(currentUser, [goal], { enabled: true, token });
  }

  event.target.reset();
  if (feedback) feedback.textContent = 'SMART goal saved.';
  renderGoalBar();
  if (typeof renderGoalProgressList === 'function') {
    renderGoalProgressList();
  }
}

function getMuscleTargetsStorageKey() {
  return `muscleWeeklyTargets_${currentUser}`;
}

function getMuscleTargetKeys() {
  if (typeof DEFAULT_WEEKLY_MUSCLE_TARGETS === 'object' && DEFAULT_WEEKLY_MUSCLE_TARGETS) {
    return Object.keys(DEFAULT_WEEKLY_MUSCLE_TARGETS);
  }
  return ['chest', 'back', 'shoulders', 'traps', 'biceps', 'triceps', 'forearms', 'quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors', 'abs'];
}

function loadMuscleTargetsIntoForm() {
  const defaults = (typeof DEFAULT_WEEKLY_MUSCLE_TARGETS === 'object' && DEFAULT_WEEKLY_MUSCLE_TARGETS) || {};
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(getMuscleTargetsStorageKey()));
  } catch {
    saved = null;
  }
  getMuscleTargetKeys().forEach((key) => {
    const input = document.getElementById(`muscleTarget_${key}`);
    if (!input) return;
    const raw = (saved && Number.isFinite(saved[key])) ? saved[key] : defaults[key];
    const value = typeof clampMuscleTarget === 'function' ? clampMuscleTarget(key, raw) : raw;
    input.value = Number.isFinite(value) ? value : '';
  });
}

function saveMuscleWeeklyTargets() {
  const targets = {};
  let clampedAny = false;
  getMuscleTargetKeys().forEach((key) => {
    const input = document.getElementById(`muscleTarget_${key}`);
    if (!input || input.value === '') return;
    const rawValue = Number(input.value);
    if (!Number.isFinite(rawValue)) return;
    const clampedValue = typeof clampMuscleTarget === 'function' ? clampMuscleTarget(key, rawValue) : rawValue;
    if (clampedValue !== rawValue) clampedAny = true;
    targets[key] = clampedValue;
    input.value = clampedValue;
  });
  localStorage.setItem(getMuscleTargetsStorageKey(), JSON.stringify(targets));

  const feedback = document.getElementById('muscleTargetsFeedback');
  if (feedback) {
    feedback.textContent = clampedAny
      ? 'Weekly targets saved (some values were adjusted to stay within a sane range).'
      : 'Weekly targets saved.';
  }
  if (typeof window.showToast === 'function') window.showToast('Weekly muscle targets saved');

  // Keep the Recovery Map in sync if it's the tab currently on screen
  const recoveryPanel = document.getElementById('recoveryPanel');
  if (recoveryPanel && recoveryPanel.style.display !== 'none' && typeof showRecoveryProgress === 'function') {
    showRecoveryProgress();
  }
}

function resetMuscleWeeklyTargets() {
  localStorage.removeItem(getMuscleTargetsStorageKey());
  loadMuscleTargetsIntoForm();
  const feedback = document.getElementById('muscleTargetsFeedback');
  if (feedback) feedback.textContent = 'Reset to defaults.';
}

function initMuscleTargetsForm() {
  const grid = document.getElementById('muscleTargetsGrid');
  if (!grid) return;
  loadMuscleTargetsIntoForm();

  const saveBtn = document.getElementById('saveMuscleTargetsButton');
  if (saveBtn && saveBtn.dataset.bound !== '1') {
    saveBtn.addEventListener('click', saveMuscleWeeklyTargets);
    saveBtn.dataset.bound = '1';
  }
  const resetBtn = document.getElementById('resetMuscleTargetsButton');
  if (resetBtn && resetBtn.dataset.bound !== '1') {
    resetBtn.addEventListener('click', resetMuscleWeeklyTargets);
    resetBtn.dataset.bound = '1';
  }
}

function initSmartGoalForm() {
  const form = document.getElementById('smartGoalForm');
  if (!form || form.dataset.bound === '1') return;
  form.addEventListener('submit', submitSmartGoalForm);
  form.dataset.bound = '1';
}

function removeGoal(goalId) {
  deleteGoal(currentUser, goalId);
  renderGoalBar();
  if (typeof renderGoalProgressList === 'function') {
    renderGoalProgressList();
  }
}

function renderGoalProgressList() {
  const list = document.getElementById('goalProgressList');
  if (!list) return;
  const goals = loadGoals(currentUser);
  const workouts = getProgressWorkoutsSync();

  const weightGoalHtml = typeof window.weightGoalInsightHtml === 'function' ? window.weightGoalInsightHtml() : '';
  const hasWeightGoal = typeof window.getWeightGoal === 'function' && !!window.getWeightGoal();
  const activeCount = (Array.isArray(goals) ? goals.length : 0) + (hasWeightGoal ? 1 : 0);
  setInsightSummary('goals', activeCount ? `${activeCount} active` : 'None yet');
  if (!Array.isArray(goals) || goals.length === 0) {
    list.innerHTML = `<div class="goal-card-list">${weightGoalHtml}</div>`
      + '<p style="color:var(--text-muted);margin:10px 0 0;">No lift goals yet. Add one below.</p>';
    return;
  }

  const cards = goals.map(goal => {
    const progress = calculateGoalProgress(goal, workouts);
    const statusMeta = getGoalStatusMeta(progress.status);
    return `<div class="goal-card">
      <div class="goal-card-top">
        <span class="goal-card-title">${goal.title}</span>
        <button class="goal-card-remove" onclick="removeGoal('${goal.id}')">Remove</button>
      </div>
      <small class="goal-card-meta">${goal.exercise || 'All exercises'} • Due ${goal.dueDate || 'No deadline'}</small>
      <div class="goal-card-track">
        <div class="goal-card-fill" style="width:${progress.progressPercent}%;background:${statusMeta.color};"></div>
      </div>
      <small class="goal-card-foot">${progress.currentValue.toFixed(1)} / ${Number(goal.targetValue || 0).toFixed(1)} ${goal.unit || ''} • ${statusMeta.label}</small>
    </div>`;
  }).join('');

  list.innerHTML = `<div class="goal-card-list">${weightGoalHtml}${cards}</div>`;
}

// The goal form lives on Insights, under Goal progress.
function promptGoal() {
  showTab('progressTab');
  const details = document.getElementById('smartGoalDetails');
  if (details) {
    details.open = true;
    details.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const firstInput = document.getElementById('goalTitle');
  if (firstInput) firstInput.focus({ preventScroll: true });
}

function showCoachInsights() {
  const prs = loadPRs(currentUser);
  const insights = simpleInsights(Object.fromEntries(Object.entries(prs).map(([k,v])=>[k,[v]])));
  const corner = document.getElementById('coachCorner');
  if (!corner) return;
  const list = document.createElement('div');
  list.className = 'insight-chip-list';
  insights.forEach(t => {
    const div = document.createElement('div');
    div.className = 'insight-chip';
    div.textContent = t;
    list.appendChild(div);
  });
  corner.innerHTML = '';
  corner.appendChild(list);
}

async function exportCSV() {
  const workoutHistory = await fetchWorkouts();
  const rows = [['Date','Exercise','Sets','Reps','Weight']];
  workoutHistory.forEach(w => {
    (w.log||[]).forEach(e => {
      rows.push([w.date, e.exercise, e.sets, (e.repsArray || []).join('|'), (e.weightsArray || []).join('|')]);
    });
  });
  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], {type:'text/csv'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'workouts.csv';
  a.click();
}

function updateProgressBar() {
  const bar = document.getElementById('progressFill');
  const text = document.getElementById('progressText');
  if (!bar || !text) return;
  const exercise = document.getElementById('exercise').value.trim();
  const sets = parseInt(document.getElementById('sets').value, 10);
  if (!exercise || !sets || isNaN(sets) || sets < 1) {
    bar.style.width = '0';
    text.textContent = '';
    return;
  }
  const reps = [];
  const weights = [];
  for (let i = 0; i < sets; i++) {
    const r = parseFloat(document.getElementById(`reps_${i}`).value);
    const w = parseFloat(document.getElementById(`weight_${i}`).value);
    if (isNaN(r) || isNaN(w)) { bar.style.width = '0'; text.textContent = ''; return; }
    reps.push(r); weights.push(w);
  }
  const current = computeOneRepMax(weights, reps);
  const prs = loadPRs(currentUser);
  const pr = prs[exercise]?.oneRM || 0;
  if (!pr) {
    bar.style.width = '0';
    text.textContent = 'New exercise';
    return;
  }
  const pct = Math.min(100, (current / pr) * 100);
  bar.style.width = pct + '%';
  text.textContent = pct.toFixed(0) + '% of PR';
}

function updateStreakCounter() {
  const el = document.getElementById('streakCounter');
  if (!el) return;
  const dates = JSON.parse(localStorage.getItem(`workoutDates_${currentUser}`)) || [];
  const streak = calculateStreak(dates);
  const best = Math.max(streak, longestDayRun(dates));
  el.innerHTML = `
    <div class="sk-hero-l">
      <div class="mx-kicker">Workout streak</div>
      <div class="sk-big">${streak}<small>${streak === 1 ? 'day' : 'days'}</small></div>
      ${best > 0 ? `<div class="mx-tags"><span class="mx-tag mx-tag--hi">Best ${best}</span></div>` : ''}
    </div>
    <div class="sk-flame" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.6 1.2 2.5 2 2.5 0-3-1-5 1-8z"/></svg></div>`;
}

// Longest run of consecutive calendar days in a list of YYYY-MM-DD strings.
function longestDayRun(dates) {
  const days = [...new Set(dates.filter(d => typeof d === 'string'))].sort();
  let best = 0, run = 0, prev = null;
  days.forEach(d => {
    const t = Date.parse(d + 'T00:00:00Z');
    if (Number.isNaN(t)) return;
    run = prev !== null && t - prev === 86400000 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  });
  return best;
}

// ===== Training Progress Calendar =====
let calendarMonth;
let calendarYear;

function getLocalStorage(key) {
  return JSON.parse(localStorage.getItem(`${key}_${currentUser}`)) || [];
}

function getActiveProgram() {
  if (window.programSchedule?.readActiveRecord) return window.programSchedule.readActiveRecord(currentUser);
  return JSON.parse(localStorage.getItem(`activeProgram_${currentUser}`));
}

function getProgramDayDates(startDate) {
  if (!startDate) return [];
  const programs = JSON.parse(localStorage.getItem(`programs_${currentUser}`)) || [];
  const active = getActiveProgram();
  if (!active) return [];
  const program = programs.find(p => (p.id || p.programId) === active.programId);
  if (!program) return [];
  const dates = [];
  for (let i = 0; i < program.days.length; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    dates.push(d.toISOString().split('T')[0]);
  }
  return dates;
}

function trackWorkoutDate(date) {
  const key = `workoutDates_${currentUser}`;
  const dates = JSON.parse(localStorage.getItem(key)) || [];
  if (!dates.includes(date)) {
    dates.push(date);
    localStorage.setItem(key, JSON.stringify(dates));
  }
}

function goToDate(date) {
  const input = document.getElementById('entryDate');
  if (input) {
    input.value = date;
    delete input.dataset.autoDate;
  }
}

function normalizeIsoDate(date) {
  const copy = new Date(date);
  copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
  return copy.toISOString().split('T')[0];
}

function getPlannedProgramDates(rangeStart, rangeEnd) {
  const active = getActiveProgram();
  if (!active || !active.startDate) return [];
  const programs = JSON.parse(localStorage.getItem(`programs_${currentUser}`)) || [];
  const program = programs.find(p => (p.id || p.programId) === active.programId);
  if (!program || !Array.isArray(program.days) || !program.days.length) return [];

  const start = new Date(active.startDate);
  const dates = [];
  for (let i = 0; i < program.days.length; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    if (d >= rangeStart && d <= rangeEnd) {
      dates.push(normalizeIsoDate(d));
    }
  }
  return dates;
}

function getPlannedTemplateDates(rangeStart, rangeEnd, workouts) {
  if (!Array.isArray(workouts)) return [];
  return workouts
    .filter(w => w && typeof w.date === 'string' && w.date >= normalizeIsoDate(rangeStart) && w.date <= normalizeIsoDate(rangeEnd))
    .filter(w => Array.isArray(w.log) && w.log.some(entry => entry && (entry.repGoal || entry.goal)))
    .map(w => w.date);
}

function isWorkoutCompleted(workout) {
  if (!workout || !Array.isArray(workout.log)) return false;
  return workout.log.some(entry => {
    if (!entry) return false;
    const repsDone = Array.isArray(entry.repsArray) && entry.repsArray.some(v => Number(v) > 0);
    const weightDone = Array.isArray(entry.weightsArray) && entry.weightsArray.some(v => Number(v) > 0);
    return repsDone || weightDone;
  });
}

function renderTrainingCalendar(month, year) {
  const cal = document.getElementById('training-calendar');
  if (!cal) return;
  const workouts = getProgressWorkoutsSync();

  cal.innerHTML = '';

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const todayIso = normalizeIsoDate(new Date());
  const plannedDates = new Set([
    ...getPlannedProgramDates(firstDay, lastDay),
    ...getPlannedTemplateDates(firstDay, lastDay, workouts)
  ]);

  const completedDates = new Set();
  workouts.forEach(w => {
    if (w && typeof w.date === 'string' && isWorkoutCompleted(w)) completedDates.add(w.date);
  });

  const monthDone = [...completedDates].filter(d => d.startsWith(`${year}-${String(month + 1).padStart(2, '0')}-`)).length;
  const go = (delta) => {
    const d = new Date(year, month + delta, 1);
    calendarMonth = d.getMonth();
    calendarYear = d.getFullYear();
    renderTrainingCalendar(calendarMonth, calendarYear);
  };
  const chev = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;

  const header = document.createElement('div');
  header.className = 'sk-cal-head';
  header.innerHTML = `
    <div class="sk-cal-title">
      <span class="sk-cal-month">${firstDay.toLocaleString('default', { month: 'long' })} <span>${year}</span></span>
      <span class="mx-meta">${monthDone} session${monthDone === 1 ? '' : 's'}</span>
    </div>
    <div class="sk-cal-nav">
      <button type="button" class="sk-cal-btn" data-cal-step="-1" aria-label="Previous month">${chev('M15 6l-6 6 6 6')}</button>
      <button type="button" class="sk-cal-btn" data-cal-step="1" aria-label="Next month">${chev('M9 6l6 6-6 6')}</button>
    </div>`;
  header.querySelectorAll('[data-cal-step]').forEach(b => {
    b.onclick = () => go(Number(b.dataset.calStep));
  });
  cal.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'sk-cal-grid';
  ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(d => {
    grid.insertAdjacentHTML('beforeend', `<div class="sk-cal-dow" aria-hidden="true">${d}</div>`);
  });
  for (let i = 0; i < firstDay.getDay(); i++) {
    grid.insertAdjacentHTML('beforeend', '<div class="sk-cal-day sk-cal-day--empty"></div>');
  }

  for (let day = 1; day <= lastDay.getDate(); day++) {
    // Local date, not toISOString(): that shifted every cell back a day in
    // time zones ahead of UTC, so workouts showed on the following day.
    const str = normalizeIsoDate(new Date(year, month, day));
    const isCompleted = completedDates.has(str);
    const isPlanned = plannedDates.has(str);
    const isMissed = isPlanned && !isCompleted && str < todayIso;
    const state = isCompleted ? 'done' : isMissed ? 'missed' : isPlanned ? 'planned' : '';
    const isToday = str === todayIso;

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'sk-cal-day' + (state ? ` sk-cal-day--${state}` : '') + (isToday ? ' sk-cal-day--today' : '');
    cell.textContent = day;
    cell.setAttribute('aria-label', `${day}${state ? ', ' + (state === 'done' ? 'completed' : state) : ''}${isToday ? ', today' : ''}`);
    cell.onclick = () => goToDate(str);
    grid.appendChild(cell);
  }
  cal.appendChild(grid);

  const legend = document.createElement('div');
  legend.className = 'mx-tags sk-cal-legend';
  legend.innerHTML = `
    <span class="mx-tag"><i class="sk-sw sk-sw--done"></i>Done</span>
    <span class="mx-tag"><i class="sk-sw sk-sw--missed"></i>Missed</span>
    <span class="mx-tag"><i class="sk-sw sk-sw--planned"></i>Planned</span>
  `;
  cal.appendChild(legend);
}

function initTrainingCalendar() {
  const now = new Date();
  calendarMonth = now.getMonth();
  calendarYear = now.getFullYear();
  renderTrainingCalendar(calendarMonth, calendarYear);
}

function updateTrainingCalendar() {
  renderTrainingCalendar(calendarMonth, calendarYear);
}

// The daily workout reminder is now part of the coach reminders
// (src/js/reminders.js), which schedule real phone notifications.


// CrossFit / HYROX / circuits live in src/js/functional.js (Hybrid mode).

// One entry per date: saving a day again replaces it rather than adding a
// second row that readers would have to de-duplicate.
function addMacroHistoryEntry(date, meals, totals, extra = {}) {
  const key = `macroHistory_${currentUser}`;
  const macroHistory = (JSON.parse(localStorage.getItem(key)) || []).filter(h => h && h.date !== date);
  macroHistory.push({ date, meals, totals, ...extra });
  macroHistory.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  localStorage.setItem(key, JSON.stringify(macroHistory));
}

function renderMacroHistory() {
  const container = document.getElementById("macroHistoryContainer");
  if (!container) {
    console.warn('[HistoryMiniTab:renderMacroHistory] Missing #macroHistoryContainer container.');
    return;
  }

  const userKey = typeof currentUser === 'string' && currentUser ? `macroHistory_${currentUser}` : null;
  const fallbackKeys = [userKey, 'macroHistory_', 'macroHistory'].filter(Boolean);
  let macroHistory = [];

  for (const key of fallbackKeys) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(parsed) && parsed.length) {
        macroHistory = parsed;
        break;
      }
    } catch (error) {
      console.warn('[MacroHistory] Failed to parse key:', key, error);
    }
  }

  if (!macroHistory.length) {
    container.innerHTML = '<div class="mx-empty">No macro history saved yet.</div>';
    return;
  }

  container.innerHTML = macroHistory.slice().reverse().map(entry => {
    const meals = Array.isArray(entry?.meals) ? entry.meals : [];
    const totals = entry?.totals || { protein: 0, carbs: 0, fats: 0 };
    const p = Number(totals.protein) || 0, c = Number(totals.carbs) || 0, f = Number(totals.fats) || 0;
    const cals = p * 4 + c * 4 + f * 9;
    const d = new Date(String(entry?.date || '') + 'T00:00:00');
    const valid = !isNaN(d.getTime());
    const mealsHtml = meals.length
      ? meals.map((m, i) => `
          <div class="mx-row macro-meal">
            <div class="mx-row-main"><span class="mx-row-title">Meal ${i + 1}</span></div>
            <div class="macro-meal-vals"><span class="mx-tag">P ${mxEsc(m?.protein || 0)}</span><span class="mx-tag">C ${mxEsc(m?.carbs || 0)}</span><span class="mx-tag">F ${mxEsc(m?.fats || 0)}</span></div>
          </div>`).join('')
      : '<div class="mx-row-sub">No meal details saved.</div>';
    return `
      <section class="pod mx-pod macro-day" aria-label="${mxEsc(entry?.date || 'Unknown date')}">
        <div class="pod-row">
          <div class="macro-day-title">
            <span class="mx-kicker">${valid ? d.toLocaleDateString(undefined, { weekday: 'long' }) : 'Macros'}</span>
            <span class="mx-row-title">${valid ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : mxEsc(entry?.date || 'Unknown date')}</span>
          </div>
          <span class="mx-row-big">${cals}<span class="mx-unit"> kcal</span></span>
        </div>
        <div class="mx-tiles">
          <div class="mx-stat"><span class="mx-stat-l">Protein</span><span class="mx-stat-v">${p}<small>g</small></span></div>
          <div class="mx-stat"><span class="mx-stat-l">Carbs</span><span class="mx-stat-v">${c}<small>g</small></span></div>
          <div class="mx-stat"><span class="mx-stat-l">Fat</span><span class="mx-stat-v">${f}<small>g</small></span></div>
        </div>
        <div class="macro-meals">${mealsHtml}</div>
      </section>`;
  }).join('');
}

function renderWorkoutHistoryFallback(container) {
  if (!container) return;

  const userKey = typeof currentUser === 'string' && currentUser ? currentUser : null;
  const logs = (typeof loadLogsFromLocalStorage === 'function'
    ? loadLogsFromLocalStorage()
    : JSON.parse(localStorage.getItem('workoutHistory') || localStorage.getItem('resistanceLogs') || '[]')
  ).filter(entry => !userKey || !entry?.userId || entry.userId === userKey);

  if (!logs.length) {
    container.innerHTML = '<div class="mx-empty">No workouts logged yet.<br>Head to the Log tab to record your first session.</div>';
    return;
  }

  const rows = logs
    .slice()
    .sort((a, b) => new Date(b?.date || 0) - new Date(a?.date || 0))
    .map(entry => {
      const title = entry?.title || 'Workout';
      const date = entry?.date || 'Unknown date';
      const exercises = Array.isArray(entry?.exercises) ? entry.exercises.length : 0;
      return `<li class="mx-row"><div class="mx-row-main"><span class="mx-row-title">${mxEsc(title)}</span><span class="mx-row-sub">${mxEsc(date)} · ${exercises} exercise${exercises === 1 ? '' : 's'}</span></div></li>`;
    })
    .join('');

  container.innerHTML = `<ul class="pod mx-pod hist-fallback">${rows}</ul>`;
}

// History sub-tab switching
document.addEventListener('DOMContentLoaded', function () {
  var nav = document.getElementById('historySubNav');
  if (!nav) return;
  nav.addEventListener('click', function (e) {
    var btn = e.target.closest('.log-subtab');
    if (!btn) return;
    var target = btn.dataset.histsub;
    if (!target) return;
    nav.querySelectorAll('.log-subtab').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    document.querySelectorAll('.hist-subview').forEach(function (p) { p.classList.remove('active'); });
    var panel = document.getElementById('history' + target.charAt(0).toUpperCase() + target.slice(1) + 'Panel');
    if (panel) panel.classList.add('active');
    if (target === 'bodyweight') renderBwMonthlyHistory();
    if (target === 'workout') showHistoryMiniTab('workout');
    if (target === 'macro') showHistoryMiniTab('macro');
  });
});

function showHistoryMiniTab(type) {
  const resolvedType = type === 'macro' ? 'macro' : 'workout';
  const workoutMiniTab = document.getElementById("workoutHistoryMiniTab");
  const macroMiniTab = document.getElementById("macroHistoryMiniTab");
  const workoutPanel = document.getElementById("historyWorkoutPanel");
  const macroPanel = document.getElementById("historyMacroPanel");
  const workoutContainer = document.getElementById('logHistoryContainer');
  const macroContainer = document.getElementById('macroHistoryContainer');
  const historyTab = document.getElementById('logHistoryTab');

  if (!historyTab) {
    console.warn('[HistoryMiniTab] Missing logHistoryTab node.');
    return;
  }
  if (!workoutMiniTab || !macroMiniTab || !workoutPanel || !macroPanel) {
    console.warn('[HistoryMiniTab] Missing one or more history panel nodes.');
  }

  if (workoutPanel) workoutPanel.classList.toggle('active', resolvedType === 'workout');
  if (macroPanel) macroPanel.classList.toggle('active', resolvedType === 'macro');

  if (workoutMiniTab) {
    workoutMiniTab.style.display = resolvedType === 'workout' ? 'block' : 'none';
  }
  if (macroMiniTab) {
    macroMiniTab.style.display = resolvedType === 'macro' ? 'block' : 'none';
  }

  if (resolvedType === "macro") {
    if (!macroContainer) {
      console.warn('[HistoryMiniTab] Missing macroHistoryContainer node.');
      return;
    }
    macroContainer.innerHTML = '<p style="opacity:.7;">Loading macro history…</p>';
    if (typeof renderMacroHistory === 'function') {
      renderMacroHistory();
      if (!macroContainer.innerHTML.trim()) {
        macroContainer.innerHTML = '<p style="opacity:.7;">No macro history saved yet.</p>';
      }
    } else {
      macroContainer.innerHTML = '<p style="opacity:.7;">Macro history renderer is unavailable.</p>';
      console.warn('[HistoryMiniTab] renderMacroHistory is unavailable.');
    }
    return;
  }

  if (!workoutContainer) {
    console.warn('[HistoryMiniTab] Missing logHistoryContainer node.');
    return;
  }
  workoutContainer.innerHTML = '<p style="opacity:.7;">Loading workout history…</p>';
  const historyRenderer = window.historyApi?.renderWorkoutHistory;
  if (typeof historyRenderer !== 'function') {
    workoutContainer.innerHTML = '<p style="opacity:.7;">Workout history renderer is unavailable.</p>';
    console.warn('[HistoryMiniTab] historyApi.renderWorkoutHistory is unavailable.');
    if (typeof renderWorkoutHistoryFallback === 'function') {
      renderWorkoutHistoryFallback(workoutContainer);
    }
    return;
  }
  Promise.resolve(historyRenderer(workoutContainer)).catch((error) => {
    console.warn('[HistoryMiniTab] Failed to render workout history.', error);
    workoutContainer.innerHTML = '<p style="opacity:.7;">Unable to load workout history right now. Please try again.</p>';
  });
}

  





  document.addEventListener("DOMContentLoaded", async () => {

    const savedTheme = localStorage.getItem('theme') || 'light';
    applyTheme(savedTheme);
    const sel = document.getElementById('themeSelect');
    if (sel) sel.value = savedTheme;
    const primaryThemeSelect = document.getElementById('theme');
    if (primaryThemeSelect) primaryThemeSelect.value = savedTheme;

    const savedUnit = localStorage.getItem('defaultWeightUnit');
    if (savedUnit) {
      const defaultUnitSelect = document.getElementById('defaultUnit');
      if (defaultUnitSelect) defaultUnitSelect.value = savedUnit;
      const weightUnitSelect = document.getElementById('weightUnit');
      if (weightUnitSelect) weightUnitSelect.value = savedUnit;
    }

    initBodyweightPreferenceUI();

    await fetchServerConfig();

    updateExerciseSuggestions();

    if (typeof window.renderTemplateOptions === 'function') window.renderTemplateOptions();

    if (typeof window.attachWorkoutTimerUI === 'function') {
      window.attachWorkoutTimerUI();
    }

    // Resume an in-flight rest timer that survived a reload
    if (typeof resumeRestTimer === 'function') resumeRestTimer();

    // Coach mode: populate the "Logging for" client picker
    if (typeof initCoachLogForBar === 'function') initCoachLogForBar();

    // Fetch technique videos shared by this user's coach
    if (typeof loadExerciseVideosForClient === 'function') loadExerciseVideosForClient();

    // Session context (Alt Machine / Alt Gym chips, Vacation/Sick banners) —
    // was only ever initialized from the login success handlers, so a
    // returning user restoring a session from localStorage (the normal
    // day-to-day flow) never saw it rendered. Init it unconditionally here too.
    if (typeof window.initSessionContext === 'function') window.initSessionContext();

    const endWorkoutBtn = document.getElementById('endWorkoutBtn');
    if (endWorkoutBtn) {
      endWorkoutBtn.addEventListener('click', async () => {
        // Guard against misclicks — ending stops the timer and saves.
        if (typeof window.showConfirm === 'function') {
          const ok = await window.showConfirm('End this workout? The timer will stop and your session will be saved.', { confirmText: 'End workout', cancelText: 'Keep going' });
          if (!ok) return;
        }
        let _stopped = null;
        if (typeof window.stopWorkoutTimerAndSave === 'function') {
          try {
            const maybePromise = window.stopWorkoutTimerAndSave();
            if (maybePromise && typeof maybePromise.catch === 'function') {
              _stopped = maybePromise.catch((err) => { console.warn('Unable to stop workout timer via button', err); return null; });
            }
          } catch (err) {
            console.warn('Unable to stop workout timer via button', err);
          }
        }
        if (typeof exitWorkoutFocusMode === 'function') exitWorkoutFocusMode();
        if (typeof window.exitPerformanceMode === 'function') window.exitPerformanceMode();
        // Ending a workout should not immediately archive it — it needs to
        // stay visible in the Log tab until archiveOldWorkouts() ages it out.
        renderWorkouts();
        if (typeof renderWorkoutHistory === 'function') renderWorkoutHistory();

        const _logUser = window.coachLoggingClient || currentUser;
        const _workoutsForRating = JSON.parse(localStorage.getItem(`workouts_${_logUser}`)) || [];
        const _ratingIdx = _findWorkoutIndexForRating(_workoutsForRating);
        const _openRating = () => {
          if (typeof openSessionRatingModal === 'function' && _ratingIdx !== -1) openSessionRatingModal(_ratingIdx);
        };
        // Today against last time first (src/js/workout-summary.js), once the
        // timer's save is done; the session rating follows when it closes.
        // If the summary can't be built, finish exactly as before.
        const _openSummary = (timing) => {
          let shown = false;
          try {
            shown = _ratingIdx !== -1 && !!window.WorkoutSummary
              && window.WorkoutSummary.open(_ratingIdx, { durationMin: timing && timing.durationMin, onClose: _openRating });
          } catch (err) {
            console.warn('Workout summary failed', err);
            shown = false;
          }
          if (!shown) _openRating();
        };
        if (_stopped) _stopped.then(_openSummary, () => _openSummary(null));
        else _openSummary(null);

        // Alt Machine/Alt Gym flags are single-session — reset them once the
        // workout they were tagging is actually done.
        if (typeof window.clearSessionContextAfterSave === 'function') window.clearSessionContextAfterSave();
      });
    }

    resetEntryDateToToday();

    loadPersonalDetailsToDOM();
    const savePersonalBtn = document.getElementById('savePersonalDetailsBtn');
    if (savePersonalBtn) {
      savePersonalBtn.addEventListener('click', savePersonalDetails);
    }

    // initial setup for macros
    checkMacroReset();
    updateMacroUI();
    const addMealBtn = document.getElementById("macroMeal");
    if (addMealBtn) {
      addMealBtn.addEventListener("click", addMacroMeal);
    }
    const macroPresetSelect = document.getElementById("macroPreset");
    const macroModal = document.getElementById("macroInputModal");
    const macroModalOk = document.getElementById("macroModalOk");
    const macroModalCancel = document.getElementById("macroModalCancel");
    const macroInputsKey = "macroInputs";
    let savedMacroInputs = {};
    const storedInputs = localStorage.getItem(macroInputsKey);
    if (storedInputs) {
      try {
        savedMacroInputs = JSON.parse(storedInputs);
      } catch (error) {
        console.warn("Unable to parse saved macro inputs", error);
        savedMacroInputs = {};
      }
    }
    const storedPersonalDetails = localStorage.getItem('personalDetails');
    if (storedPersonalDetails) {
      try {
        const parsedPersonalDetails = JSON.parse(storedPersonalDetails);
        if (isValidPersonalDetails(parsedPersonalDetails)) {
          savedMacroInputs = parsedPersonalDetails;
        }
      } catch (error) {
        console.warn("Unable to parse saved personal details", error);
      }
    }

    const applyMacroInputsToForm = (inputs) => {
      if (!inputs) return;
      const weightInput = document.getElementById("macroWeight");
      const heightInput = document.getElementById("macroHeight");
      const heightUnit = document.getElementById("heightUnit");
      const ageInput = document.getElementById("macroAge");
      const sexInput = document.getElementById("macroSex");
      const bodyFatInput = document.getElementById("macroBodyFat");
      const activityInput = document.getElementById("macroActivity");
      if (weightInput && Number.isFinite(inputs.weightKg)) {
        weightInput.value = (inputs.weightKg / 0.453592).toFixed(1);
      }
      if (heightInput && Number.isFinite(inputs.heightCm)) {
        heightInput.value = inputs.heightCm.toFixed(1);
      }
      if (heightUnit) {
        heightUnit.value = "cm";
      }
      if (ageInput && Number.isFinite(inputs.ageYears)) {
        ageInput.value = inputs.ageYears;
      }
      if (sexInput && inputs.sex) {
        sexInput.value = inputs.sex;
      }
      if (bodyFatInput && Number.isFinite(inputs.bodyFatPercent)) {
        bodyFatInput.value = inputs.bodyFatPercent;
      }
      if (activityInput && Number.isFinite(inputs.activityFactor)) {
        activityInput.value = inputs.activityFactor;
      }
    };

    const populateMacroModal = (inputs) => {
      const weightModal = document.getElementById("modalWeight");
      const heightModal = document.getElementById("modalHeight");
      const ageModal = document.getElementById("modalAge");
      const sexModal = document.getElementById("modalSex");
      const bodyFatModal = document.getElementById("modalBodyFat");
      const activityModal = document.getElementById("modalActivity");
      if (weightModal) weightModal.value = inputs.weightKg ?? "";
      if (heightModal) heightModal.value = inputs.heightCm ?? "";
      if (ageModal) ageModal.value = inputs.ageYears ?? "";
      if (sexModal) sexModal.value = inputs.sex ?? "male";
      if (bodyFatModal) bodyFatModal.value = inputs.bodyFatPercent ?? "";
      if (activityModal) activityModal.value = inputs.activityFactor ?? "1.55";
    };

    const hasRequiredMacroInputs = (inputs) =>
      Number.isFinite(inputs.weightKg) &&
      Number.isFinite(inputs.heightCm) &&
      Number.isFinite(inputs.ageYears) &&
      inputs.sex &&
      Number.isFinite(inputs.activityFactor);

    const applyPresetAndCalculate = (preset) => {
      const goalSelect = document.getElementById("macroGoal");
      const rateSelect = document.getElementById("macroRate");
      if (goalSelect) {
        goalSelect.value = preset.goal;
      }
      if (rateSelect) {
        rateSelect.value = preset.rate;
      }
      calculateMacroTargets(preset.goal, preset.rate);
    };

    const setDayPreset = (presetKey) => {
      const isTrainingDay = document.getElementById("trainingDayToggle")?.checked ?? true;
      const storageKey = isTrainingDay ? "trainingPreset" : "restPreset";
      localStorage.setItem(storageKey, presetKey);
    };

    if (hasRequiredMacroInputs(savedMacroInputs)) {
      applyMacroInputsToForm(savedMacroInputs);
    }
    applyMacroInputsToForm(savedMacroInputs);

    const persistMacroInputsFromForm = () => {
      const weightInput = document.getElementById("macroWeight");
      const heightInput = document.getElementById("macroHeight");
      const heightUnit = document.getElementById("heightUnit");
      const ageInput = document.getElementById("macroAge");
      const sexInput = document.getElementById("macroSex");
      const bodyFatInput = document.getElementById("macroBodyFat");
      const activityInput = document.getElementById("macroActivity");
      const weightLb = parseFloat(weightInput?.value);
      const heightRaw = parseFloat(heightInput?.value);
      const unit = heightUnit?.value || "in";
      const heightCm = Number.isFinite(heightRaw)
        ? unit === "cm"
          ? heightRaw
          : heightRaw * 2.54
        : null;
      const weightKg = Number.isFinite(weightLb) ? weightLb * 0.453592 : null;
      const ageYears = parseInt(ageInput?.value, 10);
      const bodyFatPercentRaw = parseFloat(bodyFatInput?.value);
      const activityFactor = parseFloat(activityInput?.value);
      savedMacroInputs = {
        weightKg: Number.isFinite(weightKg) ? weightKg : null,
        heightCm: Number.isFinite(heightCm) ? heightCm : null,
        ageYears: Number.isFinite(ageYears) ? ageYears : null,
        sex: sexInput?.value || "male",
        bodyFatPercent: Number.isFinite(bodyFatPercentRaw) ? bodyFatPercentRaw : null,
        activityFactor: Number.isFinite(activityFactor) ? activityFactor : null,
      };
      localStorage.setItem(macroInputsKey, JSON.stringify(savedMacroInputs));
      if (isValidPersonalDetails(savedMacroInputs)) {
        localStorage.setItem('personalDetails', JSON.stringify(savedMacroInputs));
        loadPersonalDetailsToDOM();
      }
    };

    ["macroWeight", "macroHeight", "heightUnit", "macroAge", "macroSex", "macroBodyFat", "macroActivity"].forEach((id) => {
      const input = document.getElementById(id);
      if (input) {
        input.addEventListener("change", persistMacroInputsFromForm);
      }
    });

    if (macroPresetSelect) {
      macroPresetSelect.addEventListener("change", () => {
        const latestPersonalDetails = localStorage.getItem('personalDetails');
        if (latestPersonalDetails) {
          try {
            const parsedPersonalDetails = JSON.parse(latestPersonalDetails);
            if (isValidPersonalDetails(parsedPersonalDetails)) {
              savedMacroInputs = parsedPersonalDetails;
              applyMacroInputsToForm(savedMacroInputs);
            }
          } catch (error) {
            console.warn("Unable to parse saved personal details", error);
          }
        }
        const presetKey = macroPresetSelect.value;
        const preset = presetMap[presetKey];
        if (!preset) {
          return;
        }
        setDayPreset(presetKey);
        if (!hasRequiredMacroInputs(savedMacroInputs)) {
          if (macroModal) {
            macroModal.dataset.preset = presetKey;
            populateMacroModal(savedMacroInputs);
            macroModal.style.display = "flex";
          } else {
            alert("Please save your Personal Details before applying a preset.");
          }
          return;
        }
        applyPresetAndCalculate(preset);
      });
    }

    if (macroModalOk) {
      macroModalOk.addEventListener("click", () => {
        const weightKg = parseFloat(document.getElementById("modalWeight")?.value);
        const heightCm = parseFloat(document.getElementById("modalHeight")?.value);
        const ageYears = parseInt(document.getElementById("modalAge")?.value, 10);
        const sex = document.getElementById("modalSex")?.value || "male";
        const bodyFatPercentRaw = parseFloat(document.getElementById("modalBodyFat")?.value);
        const activityFactor = parseFloat(document.getElementById("modalActivity")?.value);
        if (!Number.isFinite(weightKg) || !Number.isFinite(heightCm) || !Number.isFinite(ageYears)) {
          alert("Please enter weight, height, and age to continue.");
          return;
        }
        savedMacroInputs = {
          weightKg,
          heightCm,
          ageYears,
          sex,
          bodyFatPercent: Number.isFinite(bodyFatPercentRaw) ? bodyFatPercentRaw : null,
          activityFactor,
        };
        localStorage.setItem(macroInputsKey, JSON.stringify(savedMacroInputs));
        applyMacroInputsToForm(savedMacroInputs);
        if (macroModal) {
          macroModal.style.display = "none";
        }
        const presetKey = macroModal?.dataset?.preset;
        const preset = presetMap[presetKey];
        if (preset) {
          setDayPreset(presetKey);
          applyPresetAndCalculate(preset);
        }
      });
    }

    if (macroModalCancel) {
      macroModalCancel.addEventListener("click", () => {
        if (macroModal) {
          macroModal.style.display = "none";
        }
      });
    }

    const exerciseInput = document.getElementById("exercise");
    if (exerciseInput) {
      exerciseInput.addEventListener("blur", handleExerciseBlur);
      exerciseInput.addEventListener("change", handleExerciseBlur);
    }

    // showTab is defined above


async function fetchDailyLogs(username) {
  const params = new URLSearchParams({ username });

  try {
    const response = await fetch(`${window.SERVER_URL}/dailylogs?${params.toString()}`, {
      headers: getAuthHeaders()
    });
    const data = await response.json();
    if (!response.ok) {
      console.error("Failed to fetch daily logs:", data);
      return [];
    }
    return data.records || [];
  } catch (error) {
    console.error("Network error fetching daily logs:", error);
    return [];
  }
}

  const loginEl = document.getElementById("loginContainer");
  const dash = document.getElementById("dashboardContainer");
  const fit = document.getElementById("pocketFitContainer");

  if (savedUser) {
    setCurrentUser(savedUser);
    if (window.__pcMark) window.__pcMark('auth-restored');
    // BUGFIX: null-safe — #userDisplay may not exist in the current DOM
    const userDisplayEl = document.getElementById("userDisplay");
    if (userDisplayEl) userDisplayEl.textContent = savedUser;
    if (loginEl) loginEl.style.display = "none";
    openSection('pocketFit');
    renderWorkouts();
    if (typeof syncLocalHistoryFromWorkouts === 'function') {
      syncLocalHistoryFromWorkouts();
    }
    renderWeights();
    renderCardio();
    if (typeof window.renderCrossfitWorkouts === 'function') window.renderCrossfitWorkouts();
    loadTemplateDropdown();
    loadProgramTemplates();
    if (!window.FEATURES?.PROGRAM_BUILDER_V2) {
      loadProgramDropdown();
      checkActiveProgram();
    }
    loadUserExercises();
  } else {
    activeSection = loginEl;
    loginEl.classList.add("active");
  }


  const savedTargets = normalizeMacroTargets(JSON.parse(localStorage.getItem(`macroTargets_${savedUser}`)));
  if (savedTargets) {
    saveMacroTargetsToTop(savedTargets);
    const _ph = Math.round(savedTargets.protein * 1.5);
    const _fh = Math.round(savedTargets.fat * 1.5);
    const _ch = Math.round(savedTargets.carbs * 1.5);
    macroRanges = {
      protein: { min: 0, max: _ph },
      fat:     { min: 0, max: _fh },
      carbs:   { min: 0, max: _ch },
      tdee:    savedTargets.calories
    };
    document.getElementById("adjustMacroSection").style.display = "block";
    const _pSlider = document.getElementById("proteinSlider");
    const _fSlider = document.getElementById("fatSlider");
    const _cSlider = document.getElementById("carbSlider");
    _pSlider.min = 0; _pSlider.max = _ph; _pSlider.value = savedTargets.protein;
    _fSlider.min = 0; _fSlider.max = _fh; _fSlider.value = savedTargets.fat;
    _cSlider.min = 0; _cSlider.max = _ch; _cSlider.value = savedTargets.carbs;
    updateSliderMacros();
  } else {
    const sliders = [
      { id: "proteinSlider", label: "proteinVal" },
      { id: "fatSlider", label: "fatVal" },
      { id: "carbSlider", label: "carbVal" }
    ];
    sliders.forEach(({ id, label }) => {
      const slider = document.getElementById(id);
      const display = document.getElementById(label);
      if (slider && display) {
        slider.value = 0;
        if (display.tagName === "INPUT") display.value = "0"; else display.textContent = "0";
      }
    });
    document.getElementById("macroTotalCals").textContent = "0";
  }
    

    
  

  // Bottom nav tab switching
  function setActiveNavTab(tabName) {
    document.querySelectorAll('#bottomNav .bn-item[data-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
  }

  document.querySelectorAll('#bottomNav .bn-item[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      showTab(btn.dataset.tab);
      setActiveNavTab(btn.dataset.tab);
      // Keep the active tab visible when the nav scrolls horizontally.
      if (typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });
  });

  // Apply saved training mode before first render
  applyTrainingModeClasses(getTrainingMode());

  // Show the first tab initially
  initTrainingCalendar();
  showTab("homeTab");
  // Back mid-workout in performance mode — re-enter it only now that startup
  // has landed on Home, or it would sit on Home with the bottom nav hidden.
  // No-op on the login screen; the post-login sequence restores it instead.
  if (typeof window.restorePerformanceModeIfNeeded === 'function') window.restorePerformanceModeIfNeeded();
  renderPRs();
  renderGoalBar();
  if (typeof renderGoalProgressList === 'function') {
    renderGoalProgressList();
  }
  initSmartGoalForm();
  if (typeof updateStreakCounter === 'function') updateStreakCounter();
  if (window.CoachNudges) window.CoachNudges.sync();

  // Opened while already signed in: fetch the plan (Pro, Coach, admin) now.
  // Sign-ins load it in _runPostLoginSequence; this is the other way in.
  if (savedUser && typeof loadUserPlan === 'function') loadUserPlan();

  // Home is rendered — let the launch loading screen finish (no-op otherwise)
  if (window.__pcMark) window.__pcMark('home-rendered');
  if (typeof window._markAppReady === 'function') window._markAppReady();

}); // closing DOMContentLoaded

window.openSection = openSection;
window.openDashboard = openDashboard;
window.startLogin = startLogin;
window.fetchWorkoutHistory = fetchWorkoutHistory;
window.startSignup = startSignup;

// ── Login screen helpers ──────────────────────────────────────
// pricing.html is the marketing site's page — inside the native apps the
// upgrade sheet is the one source of truth for plans and prices.
if (window.Capacitor?.isNativePlatform?.()) {
  document.getElementById('loginPricingLink')?.remove();
}

function _switchLoginTab(mode) {
  const isLogin = mode === 'login';
  document.getElementById('loginTabBtn')?.classList.toggle('login-tab--active', isLogin);
  document.getElementById('signupTabBtn')?.classList.toggle('login-tab--active', !isLogin);
  const heading = document.getElementById('loginTabHeading');
  if (heading) heading.textContent = isLogin ? 'This log belongs to' : 'Start a new log';
  const loginBtn  = document.getElementById('loginButton');
  const signupBtn = document.getElementById('signupButton');
  if (loginBtn)  loginBtn.classList.toggle('login-cta--hidden', !isLogin);
  if (signupBtn) signupBtn.classList.toggle('login-cta--hidden', isLogin);
  const forgotLink = document.getElementById('forgotPasswordLink');
  if (forgotLink) forgotLink.style.display = isLogin ? '' : 'none';
  // Firebase signups collect email (new field — legacy accounts have none)
  const emailField = document.getElementById('signupEmailField');
  if (emailField) {
    emailField.style.display = (!isLogin && window.firebaseAuth?.isAvailable()) ? '' : 'none';
  }
  const consentsBox = document.getElementById('signupConsents');
  if (consentsBox) consentsBox.style.display = isLogin ? 'none' : '';
  const legalNote = document.getElementById('signupLegalNote');
  if (legalNote) legalNote.style.display = isLogin ? 'none' : '';
  const pw = document.getElementById('password');
  if (pw) pw.autocomplete = isLogin ? 'current-password' : 'new-password';
  const err = document.getElementById('loginError');
  if (err) err.textContent = '';
}

function _toggleLoginPw(btn) {
  const input = document.getElementById('password');
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  const icon = document.getElementById('loginEyeIcon');
  if (icon) {
    icon.innerHTML = show
      ? '<path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>'
      : '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  }
}

window._switchLoginTab = _switchLoginTab;
window._toggleLoginPw  = _toggleLoginPw;
window.logout = logout;
window.addLogEntry = addLogEntry;
window.completeWorkout = completeWorkout;
window.addWeightEntry = addWeightEntry;
window.toggleBodyweightUnit = toggleBodyweightUnit;
window.addCardioEntry = addCardioEntry;
window.completeCardioSession = completeCardioSession;
window.loadSelectedTemplate = loadSelectedTemplate;
window.loadSelectedResistanceTemplate = loadSelectedResistanceTemplate;
window.loadResistanceTemplateById = loadResistanceTemplateById;
window.sendTemplate = sendTemplate;

/* ══════════════════════════════════════════════════════════════
   COMMUNITY SHARE — send a program or template to a friend or a group
   Friend shares go through the server inbox (src/js/shares.js, /api/shares);
   group shares post into the group (community.js). This device keeps a
   history of what it sent in communityOutbox_${u}.
   ═════════════════════════════════════════════════════════════ */

let _commShareMode = 'user';       // 'user' | 'group'
let _commShareType = 'template';   // 'template' | 'program'
let _commShareSelectedId = null;

/* Switch delivery mode (direct user vs community group) */
function commShareSetMode(mode) {
  _commShareMode = mode;
  document.querySelectorAll('.comm-share-mode-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.mode === mode));
  const userEl  = document.getElementById('commShareUserMode');
  const groupEl = document.getElementById('commShareGroupMode');
  if (userEl)  userEl.style.display  = mode === 'user'  ? '' : 'none';
  if (groupEl) groupEl.style.display = mode === 'group' ? '' : 'none';
  if (mode === 'group') _populateCommShareGroups();
}

/* Switch item type (templates vs programs) */
function commShareSetType(type) {
  _commShareType = type;
  _commShareSelectedId = null;
  document.querySelectorAll('.comm-share-type-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.type === type));
  renderCommShareItemList();
}

/* Populate the group select with groups the user has joined */
function _populateCommShareGroups() {
  const sel = document.getElementById('commShareGroupSelect');
  if (!sel) return;
  const render = () => {
    const grps = (typeof groups !== 'undefined' ? groups : [])
      .filter(g => typeof isMemberOf === 'function' ? isMemberOf(g, currentUser) : g.isMember);
    if (!grps.length) {
      sel.innerHTML = '<option value="">No groups joined yet</option>';
      return;
    }
    const prev = sel.value;
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    sel.innerHTML = '<option value="">— select a group —</option>' +
      grps.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
    if (prev) sel.value = prev;
  };
  render();
  /* Groups live on the server now; refresh the list if it hasn't loaded yet */
  if (typeof fetchGroups === 'function') fetchGroups().then(render).catch(() => {});
}

/* Render the selectable list of user's own templates or programs */
function renderCommShareItemList() {
  const listEl = document.getElementById('commShareItemList');
  if (!listEl || !currentUser) return;

  let items = [];
  if (_commShareType === 'template') {
    const raw = JSON.parse(localStorage.getItem(`managedTemplates_${currentUser}`)) || [];
    items = raw.map(t => ({
      id: t.localId || t.id || `t_${Math.random()}`,
      name: t.name || t.data?.title || 'Untitled Template',
      desc: `${(t.data?.exercises || []).length} exercises`,
    }));
  } else {
    const raw = JSON.parse(localStorage.getItem(`programs_${currentUser}`)) || [];
    items = raw.map(p => ({
      id: p.id,
      name: p.name || 'Untitled Program',
      desc: `${(p.days || []).length} days · ${p.wizard?.weeks || (p.generatedWeeks?.length) || '?'} weeks`,
    }));
  }

  if (!items.length) {
    listEl.innerHTML = `<div class="comm-share-empty">No ${_commShareType}s saved yet.<br>Save some first from the ${_commShareType === 'template' ? 'Logbook' : 'Programs'} tab.</div>`;
    return;
  }

  listEl.innerHTML = items.map(item => `
    <div role="button" tabindex="0" class="comm-share-item" data-id="${_commEsc(item.id)}" onclick="commShareSelectItem(this.dataset.id)">
      <div class="comm-share-item-check">✓</div>
      <div class="comm-share-item-info">
        <div class="comm-share-item-name">${_commEsc(item.name)}</div>
        <div class="comm-share-item-desc">${_commEsc(item.desc)}</div>
      </div>
    </div>`).join('');
}

/* Highlight a selected item in the list */
function commShareSelectItem(id) {
  _commShareSelectedId = id;
  document.querySelectorAll('#commShareItemList .comm-share-item').forEach(el =>
    el.classList.toggle('selected', el.dataset.id === id));
}

/* Main send handler — dispatches to user or group path */
async function commSendShare() {
  if (!_commShareSelectedId) {
    window.showToast?.('Select a program or template first.', 'warn'); return;
  }
  const message = document.getElementById('commShareMessage')?.value.trim() || '';
  if (_commShareMode === 'user') {
    const recipient = document.getElementById('commShareRecipient')?.value.trim();
    if (!recipient)                  { window.showToast?.('Enter a recipient username.', 'warn'); return; }
    if (recipient === currentUser)   { window.showToast?.("You can't share with yourself.", 'warn'); return; }
    await _commSendToUser(recipient, message);
  } else {
    const groupId = document.getElementById('commShareGroupSelect')?.value;
    if (!groupId) { window.showToast?.('Select a group first.', 'warn'); return; }
    await _commSendToGroup(groupId, message);
  }
}

/* Resolve the selected item's data and name */
function _commResolveItem() {
  if (_commShareType === 'template') {
    const raw = JSON.parse(localStorage.getItem(`managedTemplates_${currentUser}`)) || [];
    const tpl = raw.find(t => (t.localId || t.id) === _commShareSelectedId);
    if (!tpl) return null;
    return { data: tpl.data, name: tpl.name || tpl.data?.title || 'Untitled Template', type: 'template' };
  } else {
    const raw = JSON.parse(localStorage.getItem(`programs_${currentUser}`)) || [];
    const prog = raw.find(p => p.id === _commShareSelectedId);
    if (!prog) return null;
    return { data: prog, name: prog.name || 'Untitled Program', type: 'program' };
  }
}

async function _commSendToUser(recipient, message) {
  const item = _commResolveItem();
  if (!item) { window.showToast?.('Could not find the selected item.', 'warn'); return; }
  if (!window.Shares) return;

  /* Delivered through the server inbox (src/js/shares.js); friends only */
  let share;
  try {
    share = await window.Shares.send(recipient, item, message);
  } catch (err) {
    window.showToast?.(err.message, 'error');
    return;
  }

  _commAddToOutbox({ type: item.type, name: item.name, to: `@${share.to || recipient}`, toType: 'user', date: (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)) });

  window.showToast?.(`"${item.name}" sent to @${share.to || recipient}!`, 'success', 3500);
  if (document.getElementById('commShareRecipient')) document.getElementById('commShareRecipient').value = '';
  if (document.getElementById('commShareMessage'))   document.getElementById('commShareMessage').value   = '';
  _commShareSelectedId = null;
  renderCommShareItemList();
  renderCommShareOutbox();
}

async function _commSendToGroup(groupId, message) {
  const item = _commResolveItem();
  if (!item) { window.showToast?.('Could not find the selected item.', 'warn'); return; }

  const groupEl   = document.getElementById('commShareGroupSelect');
  const groupName = groupEl?.options[groupEl?.selectedIndex]?.text || 'Group';

  /* Posts the item into the group (community.js); it shows its own error toast */
  if (typeof shareProgramToGroup !== 'function') return;
  const shared = await shareProgramToGroup(groupId, {
    ...item.data,
    _type: item.type,
    _sharedBy: currentUser,
    _itemName: item.name,
    _message: message
  });
  if (!shared) return;

  _commAddToOutbox({ type: item.type, name: item.name, to: groupName, toType: 'group', date: (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10)) });

  window.showToast?.(`"${item.name}" shared to ${groupName}!`, 'success', 3500);
  if (document.getElementById('commShareMessage')) document.getElementById('commShareMessage').value = '';
  _commShareSelectedId = null;
  renderCommShareItemList();
  renderCommShareOutbox();
}

/* Append an entry to the sender's outbox (capped at 50) */
function _commAddToOutbox(item) {
  const key = `communityOutbox_${currentUser}`;
  const outbox = JSON.parse(localStorage.getItem(key)) || [];
  outbox.unshift({ id: `out_${Date.now()}`, ...item });
  if (outbox.length > 50) outbox.length = 50;
  localStorage.setItem(key, JSON.stringify(outbox));
}

/* Render inbox (received items) from the server inbox (src/js/shares.js) */
function renderCommShareInbox() {
  const el = document.getElementById('commShareInbox');
  if (!el || !currentUser || !window.Shares) return;
  _renderCommInboxItems(el, window.Shares.getInbox());
  window.Shares.refresh({ throwOnError: true })
    .then(() => _renderCommInboxItems(el, window.Shares.getInbox()))
    .catch(err => {
      if (!window.Shares.getInbox().length) el.innerHTML = `<div class="comm-share-empty">Couldn’t load shared items. ${_commEsc(err.message)}</div>`;
    });
}

function _commEsc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function _renderCommInboxItems(el, items) {
  if (!items?.length) {
    el.innerHTML = `<div class="comm-share-empty">Nothing received yet.<br>When a friend shares a program, template or meal with you, it appears here. <span class="ui-icon">${ICONS.download}</span></div>`;
    return;
  }
  const typeColors = { template: '#5295e0', program: '#9070d8', meal: '#4caf7d' };
  const typeLabels = { template: `<span class="ui-icon">${ICONS.clipboard}</span> Template`, program: `<span class="ui-icon">${ICONS.calendar}</span> Program`, meal: `<span class="ui-icon">${ICONS.leaf}</span> Meal` };
  const isMeal = item => item.type === 'meal' && window.MealShare;
  el.innerHTML = items.map(item => `
    <div class="comm-inbox-item" data-share-id="${_commEsc(item.id)}">
      <div class="comm-inbox-header">
        <span class="comm-inbox-from">@${_commEsc(item.from || 'unknown')}</span>
        <span class="comm-inbox-type-badge"
              style="background:${typeColors[item.type] || '#888'}22;color:${typeColors[item.type] || '#aaa'};border:1px solid ${typeColors[item.type] || '#888'}44">
          ${typeLabels[item.type] || _commEsc(item.type)}
        </span>
        <span class="comm-inbox-date">${_commEsc((item.sentAt || '').slice(0, 10))}</span>
      </div>
      <div class="comm-inbox-item-name">${_commEsc(item.name)}</div>
      ${isMeal(item) ? window.MealShare.receivedMealHtml(item, { photoKey: item.hasPhoto ? `share:${item.id}` : '' }) : ''}
      ${item.note ? `<div class="comm-inbox-message">"${_commEsc(item.note)}"</div>` : ''}
      <div class="comm-inbox-actions">
        ${isMeal(item) ? `<button class="comm-inbox-accept-btn" data-share-log><span class="ui-icon">${ICONS.plus}</span> Log it</button>` : ''}
        <button class="comm-inbox-accept-btn" data-share-accept><span class="ui-icon">${ICONS.check}</span> ${isMeal(item) ? 'Save meal' : 'Accept &amp; Save'}</button>
        <button class="comm-inbox-dismiss-btn" data-share-dismiss>Dismiss</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('[data-share-id]').forEach(row => {
    const id = row.dataset.shareId;
    row.querySelector('[data-share-log]')?.addEventListener('click', () => commLogSharedMeal(id));
    row.querySelector('[data-share-accept]').addEventListener('click', () => commAcceptShare(id));
    row.querySelector('[data-share-dismiss]').addEventListener('click', () => commDismissShare(id));
  });
  // Meal photos load after the rows are drawn (src/js/meal-share.js).
  if (window.MealShare) {
    const fetchers = {};
    items.filter(i => i.type === 'meal' && i.hasPhoto).forEach(i => { fetchers[`share:${i.id}`] = () => window.Shares.photo(i.id); });
    window.MealShare.loadPhotos(el, fetchers);
  }
}

/* Log a received meal to today, then clear it from the inbox */
async function commLogSharedMeal(shareId) {
  if (!(await window.Shares?.logMeal(shareId))) return;
  document.querySelector(`[data-share-id="${CSS.escape(shareId)}"]`)?.remove();
  renderCommShareInbox();
}

/* Render outbox (sent history) */
function renderCommShareOutbox() {
  const el = document.getElementById('commShareOutbox');
  if (!el || !currentUser) return;
  const outbox = JSON.parse(localStorage.getItem(`communityOutbox_${currentUser}`)) || [];
  if (!outbox.length) {
    el.innerHTML = `<div class="comm-share-empty">Nothing sent yet.</div>`; return;
  }
  const icons = { user: `<span class="ui-icon">${ICONS.users}</span>`, group: `<span class="ui-icon">${ICONS.users}</span>` };
  el.innerHTML = outbox.slice(0, 15).map(item => `
    <div class="comm-outbox-item">
      <div class="comm-outbox-to">
        <div class="comm-outbox-to-name">${icons[item.toType] || `<span class="ui-icon">${ICONS.users}</span>`} ${_commEsc(item.to)}</div>
        <div class="comm-outbox-to-desc">${item.type === 'template' ? `<span class="ui-icon">${ICONS.clipboard}</span>` : `<span class="ui-icon">${ICONS.calendar}</span>`} ${_commEsc(item.name)}</div>
      </div>
      <div class="comm-outbox-date">${item.date || ''}</div>
    </div>`).join('');
}

/* Accept an inbox item → add to local library, then clear it from the inbox */
async function commAcceptShare(shareId) {
  document.querySelector(`[data-share-id="${CSS.escape(shareId)}"]`)?.remove();
  await window.Shares?.accept(shareId);
  renderCommShareInbox();
}

/* Dismiss an inbox item */
async function commDismissShare(shareId) {
  document.querySelector(`[data-share-id="${CSS.escape(shareId)}"]`)?.remove();
  await window.Shares?.dismiss(shareId);
  renderCommShareInbox();
}

/* Orchestrate the whole share panel on open */
function renderSharePanel() {
  const dl = document.getElementById('commShareFriendOptions');
  if (dl) dl.innerHTML = (typeof window.getFriends === 'function' ? window.getFriends() : [])
    .map(f => `<option value="${_commEsc(f.username)}"></option>`).join('');
  renderCommShareItemList();
  renderCommShareInbox();
  renderCommShareOutbox();
  if (_commShareMode === 'group') _populateCommShareGroups();
}

/* Expose all public API */
window.commShareSetMode    = commShareSetMode;
window.commShareSetType    = commShareSetType;
window.commShareSelectItem = commShareSelectItem;
window.commSendShare       = commSendShare;
window.commAcceptShare     = commAcceptShare;
window.commDismissShare    = commDismissShare;
window.renderSharePanel    = renderSharePanel;
window.renderWorkouts = renderWorkouts;
window.toggleWorkoutDetails = toggleWorkoutDetails;
window.removeWorkout = removeWorkout;               // ✅ Add this
  window.removeLogEntry = removeLogEntry;             // ✅ Add this
  window.calculateWorkoutVolume = calculateWorkoutVolume;
  window.saveWorkoutAsTemplate = saveWorkoutAsTemplate;
  window.loadTemplateDropdown = loadTemplateDropdown;
  window.showHistoryMiniTab = showHistoryMiniTab;
  window.renderWorkoutHistory = renderWorkoutHistory;
  window.renderMacroHistory = renderMacroHistory;
  if (typeof window.addDayToProgram !== "function") window.addDayToProgram = () => {};
  // ── Program backend sync ──────────────────────────────────────────────────

  // Load all programs for the logged-in user from the backend and merge into localStorage
  async function loadProgramsFromBackend(username) {
    if (!username || !window.SERVER_URL) return;
    try {
      const res = await fetchWithTimeout(
        `${window.SERVER_URL}/programs?username=${encodeURIComponent(username)}`,
        { headers: getAuthHeaders() },
        8000
      );
      if (!res.ok) return;
      const data = await res.json();
      if (!data.success || !Array.isArray(data.items)) return;

      // Merge remote programs into localStorage, keyed by record id
      const localRaw = localStorage.getItem(`programs_${username}`) || localStorage.getItem('programs') || '[]';
      const local = JSON.parse(localRaw);
      const localIds = new Set(local.map(p => p.id));

      data.items.forEach(item => {
        if (item.programData && !localIds.has(item.programData.id)) {
          local.push({ ...item.programData, _airtableId: item.id });
        }
      });

      localStorage.setItem(`programs_${username}`, JSON.stringify(local));
      localStorage.setItem('programs', JSON.stringify(local));

      // Restore active program if one is flagged on the backend
      const activeItem = data.items.find(i => i.isActive);
      if (activeItem?.programData && !localStorage.getItem(`activeProgram_${username}`)) {
        // The active record is { programId, programName, startDate }, not the
        // program itself (program-schedule.js reads programId).
        const pd = activeItem.programData;
        const record = {
          programId: pd.id || pd.programId,
          programName: pd.name || pd.title || '',
          startDate: pd.startDate || null,
        };
        if (record.programId && record.startDate) {
          localStorage.setItem(`activeProgram_${username}`, JSON.stringify(record));
          localStorage.setItem('activeProgram', JSON.stringify(record));
        }
      }

      console.info(`[Programs] Loaded ${data.items.length} programs from backend for ${username}`);
    } catch (err) {
      console.warn('[Programs] Failed to load from backend:', err?.message);
    }
  }

  // Delete a program on the backend by its stored record id (_airtableId), then remove from localStorage
  async function deleteProgramFromBackend(recordId, username) {
    if (!recordId || !window.SERVER_URL) return;
    try {
      const res = await fetch(
        `${window.SERVER_URL}/programs/${encodeURIComponent(recordId)}`,
        { method: 'DELETE', headers: getAuthHeaders() }
      );
      if (!res.ok) console.warn('[Programs] Delete failed:', await res.json());
    } catch (err) {
      console.warn('[Programs] Delete error:', err?.message);
    }
  }

  // Set a program as active on the backend
  async function setActiveProgramInBackend(recordId, username) {
    if (!recordId || !window.SERVER_URL) return;
    try {
      await fetch(
        `${window.SERVER_URL}/programs/${encodeURIComponent(recordId)}/active?username=${encodeURIComponent(username)}`,
        { method: 'PATCH', headers: getAuthHeaders() }
      );
    } catch (err) {
      console.warn('[Programs] Set active error:', err?.message);
    }
  }

  window.loadProgramsFromBackend   = loadProgramsFromBackend;
  window.deleteProgramFromBackend  = deleteProgramFromBackend;
  window.setActiveProgramInBackend = setActiveProgramInBackend;

  // ── Bodyweight 4-week archive ─────────────────────────────────────────────
  const BW_ARCHIVE_KEY = 'bwLastArchived_';
  const MEAS_SYNC_KEY  = 'measLastSynced_';
  const FOUR_WEEKS_MS  = 28 * 24 * 60 * 60 * 1000;

  async function archiveBodyweightToBackend(username) {
    if (!username || !window.SERVER_URL) return;

    const lastArchived = localStorage.getItem(BW_ARCHIVE_KEY + username);
    const now = Date.now();
    if (lastArchived && now - Number(lastArchived) < FOUR_WEEKS_MS) return; // not yet

    const log = JSON.parse(localStorage.getItem(`bodyweightLog_${username}`) || '[]');
    if (log.length < 2) return; // not enough data to archive

    // Take last 4 weeks of entries
    const cutoff = new Date(now - FOUR_WEEKS_MS).toISOString().slice(0, 10);
    const period  = log.filter(e => e.date >= cutoff);
    if (!period.length) return;

    const periodStart = period[0].date;
    const periodEnd   = period[period.length - 1].date;

    // Read stored weight trend
    let trend = null;
    try { trend = JSON.parse(localStorage.getItem(`weightTrend_${username}`) || 'null'); } catch {}

    try {
      const res = await fetch(`${window.SERVER_URL}/bodyweight/archive`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, periodStart, periodEnd, entries: period, trend })
      });
      if (res.ok) {
        localStorage.setItem(BW_ARCHIVE_KEY + username, String(now));
        console.info(`[Bodyweight] Archived ${period.length} entries (${periodStart} → ${periodEnd})`);
      } else {
        console.warn('[Bodyweight] Archive failed:', await res.json().catch(() => ({})));
      }
    } catch (err) {
      console.warn('[Bodyweight] Archive error:', err?.message);
    }
  }

  // ── Body measurements sync (individual entries, not archived in bulk) ──────
  async function syncMeasurementsToBackend(username) {
    if (!username || !window.SERVER_URL) return;

    const lastSynced = localStorage.getItem(MEAS_SYNC_KEY + username);
    const now = Date.now();
    if (lastSynced && now - Number(lastSynced) < FOUR_WEEKS_MS) return;

    const entries = typeof window.loadMeasurements === 'function'
      ? window.loadMeasurements(username)
      : JSON.parse(localStorage.getItem(`bodyMeasurements_${username}`) || '[]');

    if (!entries.length) return;

    // Only sync entries newer than the last sync date
    const cutoffDate = lastSynced
      ? new Date(Number(lastSynced)).toISOString().slice(0, 10)
      : '1970-01-01';
    const toSync = entries.filter(e => e.date > cutoffDate);
    if (!toSync.length) return;

    try {
      const res = await fetch(`${window.SERVER_URL}/measurements/sync`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, entries: toSync })
      });
      if (res.ok) {
        localStorage.setItem(MEAS_SYNC_KEY + username, String(now));
        console.info(`[Measurements] Synced ${toSync.length} entries to the backend`);
      } else {
        console.warn('[Measurements] Sync failed:', await res.json().catch(() => ({})));
      }
    } catch (err) {
      console.warn('[Measurements] Sync error:', err?.message);
    }
  }

  const CARDIO_SYNC_KEY   = 'cardioLastSynced_';
  const CROSSFIT_SYNC_KEY = 'crossfitLastSynced_';

  async function syncCardioToBackend(username) {
    if (!username || !window.SERVER_URL) return;

    const lastSynced = localStorage.getItem(CARDIO_SYNC_KEY + username);
    const now = Date.now();
    if (lastSynced && now - Number(lastSynced) < FOUR_WEEKS_MS) return;

    const entries = JSON.parse(localStorage.getItem(`cardioLog_${username}`) || '[]');
    if (!entries.length) return;

    const cutoffDate = lastSynced
      ? new Date(Number(lastSynced)).toISOString().slice(0, 10)
      : '1970-01-01';
    const toSync = entries.filter(e => e.date > cutoffDate);
    if (!toSync.length) return;

    try {
      const res = await fetch(`${window.SERVER_URL}/cardio/sync`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, entries: toSync })
      });
      if (res.ok) {
        localStorage.setItem(CARDIO_SYNC_KEY + username, String(now));
        console.info(`[Cardio] Synced ${toSync.length} entries to the backend`);
      } else {
        console.warn('[Cardio] Sync failed:', await res.json().catch(() => ({})));
      }
    } catch (err) {
      console.warn('[Cardio] Sync error:', err?.message);
    }
  }

  async function syncCrossfitToBackend(username) {
    if (!username || !window.SERVER_URL) return;

    const lastSynced = localStorage.getItem(CROSSFIT_SYNC_KEY + username);
    const now = Date.now();
    if (lastSynced && now - Number(lastSynced) < FOUR_WEEKS_MS) return;

    const entries = JSON.parse(localStorage.getItem(`crossfitLog_${username}`) || '[]');
    if (!entries.length) return;

    const cutoffDate = lastSynced
      ? new Date(Number(lastSynced)).toISOString().slice(0, 10)
      : '1970-01-01';
    const toSync = entries.filter(e => e.date > cutoffDate);
    if (!toSync.length) return;

    try {
      const res = await fetch(`${window.SERVER_URL}/crossfit/sync`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, entries: toSync })
      });
      if (res.ok) {
        localStorage.setItem(CROSSFIT_SYNC_KEY + username, String(now));
        console.info(`[CrossFit] Synced ${toSync.length} entries to the backend`);
      } else {
        console.warn('[CrossFit] Sync failed:', await res.json().catch(() => ({})));
      }
    } catch (err) {
      console.warn('[CrossFit] Sync error:', err?.message);
    }
  }

  window.archiveBodyweightToBackend  = archiveBodyweightToBackend;
  window.syncMeasurementsToBackend   = syncMeasurementsToBackend;
  window.syncCardioToBackend         = syncCardioToBackend;
  window.syncCrossfitToBackend       = syncCrossfitToBackend;

  // Legacy exports kept only for backwards compatibility
  if (!window.FEATURES?.PROGRAM_BUILDER_V2) {
    window.loadProgramTemplates = loadProgramTemplates;
    window.saveProgram = saveProgram;
    window.loadProgramDropdown = loadProgramDropdown;
    window.startProgram = startProgram;
    window.checkActiveProgram = checkActiveProgram;
    window.loadTodayProgram = loadTodayProgram;
  }
  window.startRestTimer = startRestTimer;
  window.startRestTimerSeconds = startRestTimerSeconds;
  window.toggleProgramBuilder =
    typeof window.toggleProgramBuilder === 'function' ? window.toggleProgramBuilder : () => false;
window.toggleTemplateBuilder = toggleTemplateBuilder;
window.addExerciseToTemplate = addExerciseToTemplate;
window.saveSimpleTemplate = saveSimpleTemplate;
window.resetTemplateBuilder = resetTemplateBuilder;
window.editSelectedTemplate = editSelectedTemplate;
window.duplicateSelectedTemplate = duplicateSelectedTemplate;
window.deleteSelectedTemplate = deleteSelectedTemplate;
window.showWorkoutProgress = showWorkoutProgress;
window.showCardioProgress = showCardioProgress;
window.showBodyweightProgress = showBodyweightProgress;
window.showExerciseProgress = showExerciseProgress;
window.renderExerciseProgress = renderExerciseProgress;
window.goToDate = goToDate;
window.refreshProgress = refreshProgress;
window.promptGoal = promptGoal;
window.exportCSV = exportCSV;
window.calculateCaloriesEquation = calculateCaloriesEquation;
window.updateProgressBar = updateProgressBar;
window.updateStreakCounter = updateStreakCounter;
window.renderHomeDashboard = renderHomeDashboard;
window.renderRewardSummary = typeof renderRewardSummary === 'function' ? renderRewardSummary : function() {};

  // NOTE: a local `function showToast(msg)` used to live here and build its
  // own throwaway div. A top-level function declaration in a classic script
  // auto-assigns to window.showToast, which silently shadowed the real
  // icon/color-aware implementation in native-ui.js. It was removed; call
  // sites below now call window.showToast(...) directly.



  function initMobilePanels() {
    document.querySelectorAll('.mobile-panel-toggle').forEach(bar => {
      const tab = bar.closest('.tab-content');
      if (tab && tab.id === 'logTab') return; // disable panel toggles on Training Log
      bar.querySelectorAll('button').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.target;
          const tab = btn.closest('.tab-content');
          if (!tab) return;
          tab.querySelectorAll('.panel').forEach(p => {
            p.classList.toggle('active', p.id === target);
          });
          bar.querySelectorAll('button').forEach(b => {
            b.classList.toggle('active', b === btn);
          });
        });
      });
    });
  }

  window.initMobilePanels = initMobilePanels;

  // 'light' = Standard (the default look), 'dark' = Midnight, 'neon' = Glow.
  // The themes themselves live in css/tokens.css.
  function applyTheme(theme) {
    if (theme !== 'dark' && theme !== 'neon') theme = 'light';
    document.body.classList.remove('theme-dark', 'theme-neon', 'theme-light');
    if (theme === 'dark') document.body.classList.add('theme-dark');
    else if (theme === 'neon') document.body.classList.add('theme-neon');
    try { localStorage.setItem('theme', theme); } catch (_) {}
    syncThemePickers(theme);
  }

  function syncThemePickers(theme) {
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      const on = btn.dataset.themeChoice === theme;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  // Settings → Display → Theme segments. They set the hidden #theme select
  // and fire its change event, so applyTheme and settings autosave both run.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-choice]');
    if (!btn) return;
    const row = btn.closest('.st-row') || document;
    const select = row.querySelector('select#theme') || document.getElementById('theme');
    const value = btn.dataset.themeChoice;
    if (select) {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      applyTheme(value);
    }
  });


window.applyTheme = applyTheme;

// ─────────────────────────────────────────────
// TRAINING MODE SYSTEM
// ─────────────────────────────────────────────
function getTrainingMode() {
  return localStorage.getItem('trainingMode') || 'bodybuilding';
}

function setTrainingMode(mode) {
  localStorage.setItem('trainingMode', mode);
  applyTrainingModeClasses(mode);
}

function applyTrainingModeClasses(mode) {
  document.body.classList.remove('mode-bb', 'mode-pl', 'mode-athlete');
  const map = { bodybuilding: 'mode-bb', powerlifting: 'mode-pl', athlete: 'mode-athlete' };
  document.body.classList.add(map[mode] || 'mode-bb');
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  // If we're now in a mode where the active tab is hidden, redirect home
  const activeTabEl = document.querySelector('.tab-content.active');
  if (activeTabEl) {
    const plOnlyTabs = ['powerliftingTab'];
    const bbOnlyTabs = ['posingTab'];
    const athleteOnlyTabs = ['functionalTab'];
    const id = activeTabEl.id;
    if (mode !== 'powerlifting' && plOnlyTabs.includes(id)) showTab('homeTab');
    if (mode !== 'bodybuilding' && bbOnlyTabs.includes(id)) showTab('homeTab');
    if (mode !== 'athlete' && athleteOnlyTabs.includes(id)) showTab('homeTab');
  }
}

window.setTrainingMode = setTrainingMode;
window.getTrainingMode = getTrainingMode;

// ─────────────────────────────────────────────
// QUICK LOG (bottom-nav FAB)
// ─────────────────────────────────────────────

// The former More drawer is now the "All" tab (#allTab, see markup) and
// its items are wired inline via onclick="showTab(...)" same as any other
// nav destination, so no separate open/close drawer JS is needed anymore.

function goToQuickLog() {
  showTab('logTab');
  if (typeof setActiveNavTab === 'function') setActiveNavTab('logTab');
  // Land on the Log sub-tab specifically (not Rest/History/Templates/Streaks).
  const logSubBtn = document.querySelector('#logSubtabNav .log-subtab[data-log-subtab="log"]');
  if (logSubBtn && !logSubBtn.classList.contains('active')) logSubBtn.click();
  const exerciseInput = document.getElementById('exercise');
  if (exerciseInput) {
    exerciseInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => exerciseInput.focus(), 250);
  }
}
window.goToQuickLog = goToQuickLog;

// ─────────────────────────────────────────────
// WORKOUT FOCUS MODE
// ─────────────────────────────────────────────

function enterWorkoutFocusMode() {
  document.body.classList.add('workout-active');
  // Mirror the elapsed time to the focus bar
  const wfbElapsed = document.getElementById('wfbElapsed');
  if (wfbElapsed) {
    const mainElapsed = document.getElementById('workoutElapsed');
    if (mainElapsed) wfbElapsed.textContent = mainElapsed.textContent;
    // Keep the focus bar timer in sync
    window._wfbInterval = setInterval(() => {
      const src = document.getElementById('workoutElapsed');
      if (src) wfbElapsed.textContent = src.textContent;
    }, 1000);
  }
}

function exitWorkoutFocusMode() {
  document.body.classList.remove('workout-active');
  if (window._wfbInterval) {
    clearInterval(window._wfbInterval);
    window._wfbInterval = null;
  }
}

window.enterWorkoutFocusMode = enterWorkoutFocusMode;
window.exitWorkoutFocusMode = exitWorkoutFocusMode;

document.addEventListener('DOMContentLoaded', () => {
  // Focus bar "End Workout" mirrors the main End Workout button behaviour
  const wfbEndBtn = document.getElementById('wfbEndBtn');
  if (wfbEndBtn) {
    wfbEndBtn.addEventListener('click', () => {
      // The main handler asks for confirmation and exits focus mode itself,
      // so cancelling keeps the user in focus mode.
      const mainEndBtn = document.getElementById('endWorkoutBtn');
      if (mainEndBtn) mainEndBtn.click();
      else exitWorkoutFocusMode();
    });
  }

  // If a workout timer is already running on page load, enter focus mode
  const timerKey = 'tl_workout_timer_v1';
  try {
    const stored = localStorage.getItem(timerKey);
    if (stored && JSON.parse(stored)?.startTimeMs) {
      enterWorkoutFocusMode();
    }
  } catch (_) {}
});

// ─────────────────────────────────────────────
// ONBOARDING WIZARD
// ─────────────────────────────────────────────

const _ob = {
  archetype: null,
  goal: null,
  experience: null,
  statsUnit: 'metric',   // 'metric' | 'imperial'
  weightRaw: null,       // as entered by user
  heightRaw: null,
  age: null,
  sex: null,
  activityFactor: null,
  unit: 'kg',            // display unit for rest of app
  theme: 'light',        // 'light' = Standard look, 'dark' = Midnight
  // Step 7: training week (src/js/habit.js)
  trainingDays: [],      // JS getDay() numbers
  weeklyGoal: 3,
  goalTouched: false,    // set by -/+; otherwise the goal follows the days
  remindOn: true,
  remindTime: '17:00',
};

function showOnboarding() {
  const overlay = document.getElementById('onboardingOverlay');
  if (overlay) {
    overlay.removeAttribute('hidden');
    _initOnboarding();
    _obGoToStep(0);
  }
  // A new account from a coach's connect link: ask that first.
  if (typeof window.offerCoachConnect === 'function') window.offerCoachConnect();
}

function _obGoToStep(step) {
  // By id/data-step rather than position: step 0 ("Make it yours") sits
  // in front of the original six.
  document.querySelectorAll('.ob-screen').forEach((el) => {
    el.classList.toggle('active', el.id === `obStep${step}`);
  });
  document.querySelectorAll('.ob-step').forEach((dot) => {
    const n = Number(dot.dataset.step);
    dot.classList.toggle('ob-active', n === step);
    dot.classList.toggle('ob-done', n < step);
  });
  if (step === 6) _obRenderMacroPreview();
  if (step === 7) _obRenderWeek();
  if (step === 8) _obRenderTogether();
}

// ── Step 7: training week ────────────────────────────────────────
function _obRenderWeek() {
  const days = new Set(_ob.trainingDays);
  if (!_ob.goalTouched && window.HabitCore) _ob.weeklyGoal = window.HabitCore.suggestGoal(_ob.trainingDays, _ob.experience);
  document.querySelectorAll('#obWeekDays .ob-week-day').forEach(b => {
    const on = days.has(Number(b.dataset.dow));
    b.classList.toggle('ob-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const val = document.getElementById('obGoalVal');
  if (val) val.textContent = String(_ob.weeklyGoal);
  const next = document.getElementById('obNext7');
  if (next) next.disabled = !days.size;
  const note = document.getElementById('obWeekNote');
  if (note) {
    note.textContent = days.size
      ? `${_ob.weeklyGoal} session${_ob.weeklyGoal === 1 ? '' : 's'} a week${_ob.remindOn ? `, with a reminder at ${_ob.remindTime} on ${days.size === 7 ? 'every day' : `${days.size} day${days.size === 1 ? '' : 's'}`}` : ''}. Change it any time on Home.`
      : 'Pick at least one day, or skip and set it later on Home.';
  }
}

// ── Step 8: train with someone + bring your history ─────────────
function _obRenderTogether() {
  const host = document.getElementById('obTrainTogether');
  if (host && !host.childElementCount && window.TrainTogether) {
    host.innerHTML = window.TrainTogether.optionsHtml();
    window.TrainTogether.bindOptions(host);
  }
  const hist = document.getElementById('obHistoryBtn');
  const done = window.HistoryImport && window.HistoryImport.lastImport();
  if (hist) {
    hist.classList.toggle('is-done', !!done);
    if (done) hist.querySelector('small').textContent = `${done.sessions} sessions imported from ${done.source}.`;
  }
}

window._ob = _ob;
window._selectArchetype = function(card) {
  document.querySelectorAll('.ob-archetype-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  window._ob.archetype = card.dataset.archetype;
  const btn = document.getElementById('obNext1');
  if (btn) btn.disabled = false;
};

function _obValidateStats() {
  const w = document.getElementById('obWeight')?.value;
  const h = document.getElementById('obHeight')?.value;
  const a = document.getElementById('obAge')?.value;
  const ok = w && h && a && window._ob.sex;
  const btn = document.getElementById('obNext4');
  if (btn) btn.disabled = !ok;
}

function _obUpdateStatsUnit(unit) {
  window._ob.statsUnit = unit;
  document.querySelectorAll('#obStatsUnitToggle .ob-toggle-btn').forEach(b => {
    b.classList.toggle('ob-active', b.dataset.statsunit === unit);
  });
  const wLabel = document.getElementById('obWeightUnitLabel');
  const hLabel = document.getElementById('obHeightUnitLabel');
  const wInput = document.getElementById('obWeight');
  const hInput = document.getElementById('obHeight');
  if (unit === 'imperial') {
    if (wLabel) wLabel.textContent = 'lbs';
    if (hLabel) hLabel.textContent = 'in';
    if (wInput) wInput.placeholder = '165';
    if (hInput) hInput.placeholder = '70';
  } else {
    if (wLabel) wLabel.textContent = 'kg';
    if (hLabel) hLabel.textContent = 'cm';
    if (wInput) wInput.placeholder = '75';
    if (hInput) hInput.placeholder = '178';
  }
  // Also sync the display-unit toggle on step 6
  const displayUnit = unit === 'imperial' ? 'lbs' : 'kg';
  window._ob.unit = displayUnit;
  document.querySelectorAll('#obUnitToggle .ob-toggle-btn').forEach(b => {
    b.classList.toggle('ob-active', b.dataset.unit === displayUnit);
  });
}

function _obRenderMacroPreview() {
  const el = document.getElementById('obMacroPreview');
  if (!el) return;
  if (!window._ob.weightRaw || !window._ob.heightRaw || !window._ob.age || !window._ob.sex || !window._ob.activityFactor) {
    el.style.display = 'none';
    return;
  }
  const isImperial = window._ob.statsUnit === 'imperial';
  const weightKg = isImperial ? window._ob.weightRaw * 0.453592 : window._ob.weightRaw;
  const heightCm = isImperial ? window._ob.heightRaw * 2.54 : window._ob.heightRaw;
  const age = window._ob.age;
  const sex = window._ob.sex;
  const activity = window._ob.activityFactor;

  // Mifflin-St Jeor BMR
  const bmr = sex === 'male'
    ? (10 * weightKg + 6.25 * heightCm - 5 * age + 5)
    : (10 * weightKg + 6.25 * heightCm - 5 * age - 161);
  const tdee = Math.round(bmr * activity);

  const goalAdj = { cut: -400, bulk: 300, recomp: 0, maintain: 0 };
  const calories = tdee + (goalAdj[window._ob.goal] || 0);
  const protein  = Math.round(weightKg * 2.0);
  const fat      = Math.round((calories * 0.28) / 9);
  const carbs    = Math.round((calories - protein * 4 - fat * 9) / 4);

  el.style.display = 'block';
  el.innerHTML = `
    <div class="ob-macro-title">Your estimated daily targets</div>
    <div class="ob-macro-grid">
      <div class="ob-macro-item">
        <span class="ob-macro-val">${calories}</span>
        <span class="ob-macro-lbl">kcal</span>
      </div>
      <div class="ob-macro-item ob-macro-protein">
        <span class="ob-macro-val">${protein}g</span>
        <span class="ob-macro-lbl">Protein</span>
      </div>
      <div class="ob-macro-item ob-macro-carbs">
        <span class="ob-macro-val">${carbs}g</span>
        <span class="ob-macro-lbl">Carbs</span>
      </div>
      <div class="ob-macro-item ob-macro-fat">
        <span class="ob-macro-val">${fat}g</span>
        <span class="ob-macro-lbl">Fat</span>
      </div>
    </div>
    <div class="ob-macro-note">Fine-tune anytime in the Macro tab</div>`;
}

function _initOnboarding() {
  const overlay = document.getElementById('onboardingOverlay');
  if (!overlay || overlay._obDelegated) return;
  overlay._obDelegated = true;

  overlay.addEventListener('click', (e) => {
    // Step 1 — archetype card
    const card = e.target.closest('.ob-archetype-card');
    if (card) { window._selectArchetype(card); return; }

    // Navigation (step 0 saves through onboarding-cover.js first)
    if (e.target.closest('#obNext0')) {
      if (typeof window.saveOnboardingCover === 'function') window.saveOnboardingCover();
      _obGoToStep(1);
      return;
    }
    if (e.target.closest('#obNext1')) { _obGoToStep(2); return; }
    if (e.target.closest('#obBack1')) { _obGoToStep(0); return; }
    if (e.target.closest('#obBack2')) { _obGoToStep(1); return; }
    if (e.target.closest('#obNext2')) { _obGoToStep(3); return; }
    if (e.target.closest('#obBack3')) { _obGoToStep(2); return; }
    if (e.target.closest('#obNext3')) { _obGoToStep(4); return; }
    if (e.target.closest('#obBack4')) { _obGoToStep(3); return; }
    if (e.target.closest('#obNext4')) {
      window._ob.weightRaw = parseFloat(document.getElementById('obWeight')?.value);
      window._ob.heightRaw = parseFloat(document.getElementById('obHeight')?.value);
      window._ob.age = parseInt(document.getElementById('obAge')?.value, 10);
      _obGoToStep(5);
      return;
    }
    if (e.target.closest('#obBack5')) { _obGoToStep(4); return; }
    if (e.target.closest('#obNext5')) { _obGoToStep(6); return; }
    if (e.target.closest('#obBack6')) { _obGoToStep(5); return; }
    if (e.target.closest('#obNext6')) { _obGoToStep(7); return; }
    if (e.target.closest('#obBack7')) { _obGoToStep(6); return; }
    if (e.target.closest('#obNext7')) { _obGoToStep(8); return; }
    if (e.target.closest('#obSkip7')) { _ob.trainingDays = []; _ob.goalTouched = false; _obGoToStep(8); return; }
    if (e.target.closest('#obBack8')) { _obGoToStep(7); return; }
    if (e.target.closest('#obHistoryBtn')) {
      if (window.HistoryImport) window.HistoryImport.open({ onClose: () => _obRenderTogether() });
      return;
    }
    if (e.target.closest('#obFinish')) { _finishOnboarding(); return; }

    // Step 7 — training days and weekly goal
    const dayBtn = e.target.closest('#obWeekDays .ob-week-day');
    if (dayBtn) {
      const dow = Number(dayBtn.dataset.dow);
      const set = new Set(_ob.trainingDays);
      if (set.has(dow)) set.delete(dow); else set.add(dow);
      _ob.trainingDays = [...set].sort();
      _obRenderWeek();
      return;
    }
    if (e.target.closest('#obGoalMinus') || e.target.closest('#obGoalPlus')) {
      const up = !!e.target.closest('#obGoalPlus');
      _ob.weeklyGoal = Math.min(7, Math.max(1, _ob.weeklyGoal + (up ? 1 : -1)));
      _ob.goalTouched = true;
      _obRenderWeek();
      return;
    }

    // Stats unit toggle
    const statsUnitBtn = e.target.closest('#obStatsUnitToggle .ob-toggle-btn');
    if (statsUnitBtn) { _obUpdateStatsUnit(statsUnitBtn.dataset.statsunit); return; }

    // Sex toggle
    const sexBtn = e.target.closest('#obSexToggle .ob-toggle-btn');
    if (sexBtn) {
      document.querySelectorAll('#obSexToggle .ob-toggle-btn').forEach(b => b.classList.remove('ob-active'));
      sexBtn.classList.add('ob-active');
      window._ob.sex = sexBtn.dataset.sex;
      _obValidateStats();
      return;
    }

    // Display unit toggle
    const unitBtn = e.target.closest('#obUnitToggle .ob-toggle-btn');
    if (unitBtn) {
      document.querySelectorAll('#obUnitToggle .ob-toggle-btn').forEach(b => b.classList.remove('ob-active'));
      unitBtn.classList.add('ob-active');
      window._ob.unit = unitBtn.dataset.unit;
      return;
    }

    // Theme toggle
    const themeBtn = e.target.closest('#obThemeToggle .ob-toggle-btn');
    if (themeBtn) {
      document.querySelectorAll('#obThemeToggle .ob-toggle-btn').forEach(b => b.classList.remove('ob-active'));
      themeBtn.classList.add('ob-active');
      window._ob.theme = themeBtn.dataset.theme;
      return;
    }
  });

  // Radio inputs (goal, experience, activity)
  overlay.addEventListener('change', (e) => {
    if (e.target.name === 'obGoal') {
      window._ob.goal = e.target.value;
      const btn = document.getElementById('obNext2');
      if (btn) btn.disabled = false;
    }
    if (e.target.name === 'obExperience') {
      window._ob.experience = e.target.value;
      const btn = document.getElementById('obNext3');
      if (btn) btn.disabled = false;
    }
    if (e.target.name === 'obActivity') {
      window._ob.activityFactor = parseFloat(e.target.value);
      const btn = document.getElementById('obNext5');
      if (btn) btn.disabled = false;
    }
  });

  // Step 7 — reminder switch and time
  overlay.addEventListener('change', (e) => {
    if (e.target.id === 'obRemindOn') { _ob.remindOn = e.target.checked; _obRenderWeek(); }
    if (e.target.id === 'obRemindTime' && /^\d{2}:\d{2}$/.test(e.target.value)) { _ob.remindTime = e.target.value; _obRenderWeek(); }
  });

  // Stats inputs — validate on each keystroke
  overlay.addEventListener('input', (e) => {
    if (['obWeight', 'obHeight', 'obAge'].includes(e.target.id)) {
      _obValidateStats();
    }
  });
}

function _finishOnboarding() {
  const user = window.currentUser || localStorage.getItem('fitnessAppUser');

  if (user) {
    // ── 1. Training mode from archetype ──────────────────────────
    if (_ob.archetype) {
      const archetypeToMode = {
        bodybuilder: 'bodybuilding',
        powerlifter: 'powerlifting',
        hybrid: 'athlete',
        recreational: 'bodybuilding',
        athlete: 'athlete'
      };
      if (typeof setTrainingMode === 'function') setTrainingMode(archetypeToMode[_ob.archetype] || 'bodybuilding');
    }

    // ── 2. Persist profile + preferences to settings ─────────────
    const settingsKey = `settings_${user}`;
    const settings = (() => { try { return JSON.parse(localStorage.getItem(settingsKey) || '{}'); } catch { return {}; } })();
    settings.unit  = _ob.unit;
    settings.theme = _ob.theme;
    settings.profile = settings.profile || {};
    settings.profile.athleteArchetype = _ob.archetype;
    settings.profile.experienceLevel  = _ob.experience;
    settings.profile.primaryGoal      = _ob.goal;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    localStorage.setItem('defaultWeightUnit', _ob.unit);

    // ── 3. Save body stats as personalDetails ────────────────────
    if (_ob.weightRaw && _ob.heightRaw && _ob.age && _ob.sex) {
      const isImperial = _ob.statsUnit === 'imperial';
      const weightKg = isImperial ? Math.round(_ob.weightRaw * 0.453592 * 10) / 10 : _ob.weightRaw;
      const heightCm = isImperial ? Math.round(_ob.heightRaw * 2.54)           : _ob.heightRaw;
      const personalDetails = {
        weightKg,
        heightCm,
        ageYears:       _ob.age,
        sex:            _ob.sex,
        activityFactor: _ob.activityFactor || 1.375,
        bodyFatPercent: null,
      };
      localStorage.setItem('personalDetails', JSON.stringify(personalDetails));

      // Mirror into Settings fields so the Macro tab can read them immediately
      const macroSettings = {
        weight:         weightKg,
        height:         heightCm,
        age:            _ob.age,
        sex:            _ob.sex,
        activityLevel:  _ob.activityFactor || 1.375,
        macroGoal:      _ob.goal || 'maintain',
      };
      localStorage.setItem(`macroSettings_${user}`, JSON.stringify(macroSettings));

      // ── 4. Run macro calculation immediately ─────────────────────
      if (typeof window.macroEngine?.computeMacroPlan === 'function') {
        const goalMap = { cut: 'cut', bulk: 'bulk', recomp: 'maintain', maintain: 'maintain' };
        try {
          const plan = window.macroEngine.computeMacroPlan({
            weightKg,
            heightCm,
            ageYears:       _ob.age,
            sex:            _ob.sex,
            activityFactor: _ob.activityFactor || 1.375,
            goal:           goalMap[_ob.goal] || 'maintain',
            rate:           'moderate',
            formula:        'mifflin',
          });
          const targets = {
            calories: Math.round(plan.energy.targetCalories),
            protein:  plan.macros.proteinGrams,
            carbs:    plan.macros.carbGrams,
            fat:      plan.macros.fatGrams,
          };
          localStorage.setItem(`macroTargets_${user}`, JSON.stringify(targets));
          // Refresh the macro tab display immediately so targets aren't shown as 0
          if (typeof renderMacroTargets === 'function') renderMacroTargets();
          if (typeof loadMacroDayContext === 'function') loadMacroDayContext();
        } catch (err) {
          console.warn('[Onboarding] Macro engine error:', err);
        }
      }
    }

    // ── 5. Apply theme ───────────────────────────────────────────
    if (typeof window.applyTheme === 'function') window.applyTheme(_ob.theme);

    // ── 6. Training week: weekly goal, starter mode, reminders ──────
    _obSaveTrainingWeek(user);
  }

  document.getElementById('onboardingOverlay').setAttribute('hidden', '');
  showTutorial();
}

// Starts the first-two-weeks starter mode and saves the weekly goal
// (habit_<user>, src/js/habit.js). New users get one reminder, "Train" on
// their training days, instead of the four default pings; the others stay
// one switch away in Settings › Reminders.
function _obSaveTrainingWeek(user) {
  const today = window.HabitCore ? window.HabitCore.dateKey(Date.now()) : (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const key = `habit_${user}`;
  let state = {};
  try { state = JSON.parse(localStorage.getItem(key)) || {}; } catch { state = {}; }
  if (!state.startedAt) state.startedAt = today;
  if (_ob.trainingDays.length) {
    state.trainingDays = _ob.trainingDays.slice();
    state.weeklyGoal = _ob.weeklyGoal;
  }
  state.reminderTime = _ob.remindTime;
  try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* storage full */ }

  const N = window.CoachNudges;
  if (N && typeof N.getSettings === 'function') {
    const list = N.getSettings();
    list.forEach(r => {
      if (r.id === 'workout') {
        r.enabled = !!_ob.remindOn;
        r.time = _ob.remindTime;
        if (_ob.trainingDays.length) r.days = _ob.trainingDays.slice();
      } else if (r.id === 'food' || r.id === 'weighin') {
        r.enabled = false;
      }
    });
    N.saveSettings(list);
    if (_ob.remindOn && typeof N.requestPermission === 'function') N.requestPermission().catch(() => {});
  }
  document.dispatchEvent(new CustomEvent('tl:habit-changed'));
}

document.addEventListener('DOMContentLoaded', _initOnboarding);

window.showOnboarding = showOnboarding;

// ─────────────────────────────────────────────
// APP TUTORIAL (feature walkthrough)
// ─────────────────────────────────────────────

// Intro slides → optional hands-on tour (src/js/app-tour.js). Shown once
// per user after onboarding; pass { force: true } to replay it.
function showTutorial(opts = {}) {
  const user = window.currentUser || localStorage.getItem('fitnessAppUser');
  const key = user ? `tutorial_seen_${user}` : 'tutorial_seen';
  if (localStorage.getItem(key) && !opts.force) { openSection('pocketFit'); return; }

  const overlay = document.getElementById('tutorialOverlay');
  if (!overlay) { openSection('pocketFit'); return; }

  const track     = document.getElementById('tutorialTrack');
  const dots      = document.getElementById('tutorialDots');
  const cta       = document.getElementById('tutorialCta');
  const secondary = document.getElementById('tutorialSecondary');
  const fill      = document.getElementById('tutorialProgressFill');
  const slides    = track.querySelectorAll('.tutorial-slide');
  const total     = slides.length;
  let current     = 0;

  dots.innerHTML = '';
  for (let i = 0; i < total; i++) {
    const d = document.createElement('span');
    d.className = 'tutorial-dot';
    d.addEventListener('click', () => goTo(i));
    dots.appendChild(d);
  }
  const allDots = dots.querySelectorAll('.tutorial-dot');

  function updateUI() {
    const last = current === total - 1;
    allDots.forEach((d, i) => d.classList.toggle('active', i === current));
    // .is-active (re)starts that slide's entrance + demo animations
    slides.forEach((s, i) => s.classList.toggle('is-active', i === current));
    cta.textContent = last ? 'Start the tour' : 'Next';
    secondary.hidden = !last;
    if (fill) fill.style.width = `${((current + 1) / total) * 100}%`;
    overlay.style.setProperty('--tut-glow-x', String((current - (total - 1) / 2) * -24));
  }

  let programmatic = false;
  let settleTimer;

  function goTo(idx) {
    current = idx;
    programmatic = true;
    const left = idx * track.offsetWidth;
    track.scrollTo({ left, behavior: 'smooth' });
    updateUI();
    // If the smooth scroll got interrupted (or never ran), land exactly.
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (Math.abs(track.scrollLeft - left) > 2) track.scrollTo({ left, behavior: 'instant' });
      programmatic = false;
    }, 600);
  }

  function finish(startTour) {
    localStorage.setItem(key, '1');
    overlay.classList.add('is-leaving');
    setTimeout(() => {
      overlay.setAttribute('hidden', '');
      overlay.classList.remove('is-leaving');
      slides.forEach((s) => s.classList.remove('is-active'));
      if (!opts.force) openSection('pocketFit');
      if (startTour && typeof window.startAppTour === 'function') {
        setTimeout(() => window.startAppTour(), 250);
      }
    }, 330);
  }

  // Scroll-snap tracking (swipe gestures)
  let scrollTimer;
  track.onscroll = () => {
    if (programmatic) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const idx = Math.round(track.scrollLeft / track.offsetWidth);
      if (idx !== current && idx >= 0 && idx < total) {
        current = idx;
        updateUI();
      }
    }, 120);
  };

  // onclick (not addEventListener) so a replay doesn't stack handlers
  cta.onclick = (e) => {
    e.stopPropagation();
    if (current < total - 1) goTo(current + 1);
    else finish(true);
  };
  secondary.onclick = (e) => { e.stopPropagation(); finish(false); };
  document.getElementById('tutorialSkip').onclick = (e) => { e.stopPropagation(); finish(false); };

  overlay.removeAttribute('hidden');
  track.scrollLeft = 0;
  updateUI();
}

window.showTutorial = showTutorial;

// ─────────────────────────────────────────────
// ARCHETYPE PROFILE CARD
// ─────────────────────────────────────────────

function renderArchetypeProfileCard() {
  const container = document.getElementById('archetypeProfileCard');
  if (!container) return;
  if (typeof getCurrentArchetypeConfig !== 'function') return;

  const user = window.currentUser || localStorage.getItem('fitnessAppUser');
  if (!user) { container.innerHTML = ''; return; }

  const archetype = getUserArchetype();
  const cfg = getArchetypeConfig(archetype);
  const cue = getRandomCoachingCue(archetype);

  // Check for cached AI summary
  const cacheKey = `aiProfile_${user}`;
  let aiSummary = null;
  try { aiSummary = JSON.parse(localStorage.getItem(cacheKey)); } catch {}

  const focusChips = (aiSummary?.keyFocusAreas || cfg.periodisation.phases)
    .map(f => `<span class="apc-chip">${f}</span>`).join('');

  container.innerHTML = `
    <div class="apc-card" style="margin:0 12px 12px;background:var(--card-bg);border:1px solid var(--border-color);border-radius:16px;padding:16px;position:relative;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
        <div class="apc-badge">${cfg.label.charAt(0)}</div>
        <div>
          <div style="font-weight:700;font-size:1rem;color:var(--text-color);">${cfg.label}</div>
          <div style="font-size:0.78rem;color:var(--text-muted);">${cfg.defaults.repRange} reps · ${cfg.defaults.restSeconds}s rest · ${cfg.defaults.setsPerExercise} sets</div>
        </div>
      </div>
      ${aiSummary ? `
        <div style="font-size:0.88rem;color:var(--secondary-text);line-height:1.5;margin-bottom:10px;">
          ${aiSummary.philosophy}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="apc-meta">${aiSummary.splitRecommendation}</span>
          <span class="apc-meta">${aiSummary.weeklyStructure}</span>
          <span class="apc-meta">${aiSummary.estimatedSessionLength}</span>
        </div>
      ` : `
        <div style="font-size:0.88rem;color:var(--secondary-text);line-height:1.5;margin-bottom:10px;">
          ${cfg.nutritionFocus.proteinPerKg}g protein/kg · ${cfg.nutritionFocus.mealFrequency} · Deload ${cfg.periodisation.deloadFrequency.toLowerCase()}
        </div>
      `}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        ${focusChips}
      </div>
      <div class="apc-cue">
        <svg viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;flex-shrink:0;"><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><circle cx="12" cy="12" r="10"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <span>${cue}</span>
      </div>
      ${!aiSummary ? `
        <button id="generateProfileBtn" onclick="generateAiProfileSummary()" class="apc-gen-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          Generate AI Profile
        </button>
      ` : ''}
    </div>`;
}

async function generateAiProfileSummary() {
  if (typeof window.markAiUserAction === 'function') window.markAiUserAction('profile-summary');
  const btn = document.getElementById('generateProfileBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Generating…'; }

  const user = window.currentUser || localStorage.getItem('fitnessAppUser');
  const archetype = getUserArchetype();

  let settings = {};
  try { settings = JSON.parse(localStorage.getItem('settings_' + user) || '{}'); } catch {}

  const payload = {
    archetype,
    experienceLevel: settings?.profile?.experienceLevel || 'intermediate',
    goal: settings?.profile?.currentGoal || 'general fitness',
    daysPerWeek: settings?.profile?.daysPerWeek || 4,
    sex: settings?.profile?.sex,
    bodyweight: settings?.profile?.bodyweight,
    unit: localStorage.getItem('defaultWeightUnit') || 'kg',
  };

  try {
    const resp = await fetch((window.SERVER_URL || '') + '/api/ai/profile-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) throw new Error('Request failed');
    const data = await resp.json();
    localStorage.setItem('aiProfile_' + user, JSON.stringify(data));
    renderArchetypeProfileCard();
    if (typeof nativeToast === 'function') nativeToast('Profile generated!', 'success');
  } catch (err) {
    console.error('[Profile AI]', err);
    if (btn) { btn.disabled = false; btn.textContent = 'Generate AI Profile'; }
    if (typeof nativeToast === 'function') nativeToast('Could not generate profile — try again later', 'error');
  }
}

window.renderArchetypeProfileCard = renderArchetypeProfileCard;
window.generateAiProfileSummary = generateAiProfileSummary;

// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
// SESSION HISTORY (filters + session cards in History sub-tab)
// ─────────────────────────────────────────────

const MUSCLE_GROUP_MAP = {
  chest: ['bench press','incline press','dumbbell press','chest fly','push up','pushup','dips','cable fly','pec deck','dumbbell fly'],
  back: ['deadlift','barbell row','pull up','pullup','lat pulldown','seated row','t-bar row','chin up','cable row','face pull','bent over row'],
  shoulders: ['overhead press','military press','lateral raise','front raise','shoulder press','arnold press','upright row','rear delt'],
  legs: ['squat','leg press','lunge','leg extension','leg curl','hack squat','step up','split squat','front squat','hip thrust','calf raise','romanian deadlift','good morning','glute bridge'],
  arms: ['curl','bicep curl','tricep extension','skull crusher','hammer curl','preacher curl','cable curl','close grip bench','dips','concentration curl'],
  core: ['plank','crunch','sit up','leg raise','ab wheel','russian twist','cable crunch','hanging leg raise','woodchop'],
};

function getExerciseMuscleGroup(name) {
  const n = (name || '').toLowerCase();
  for (const [group, exercises] of Object.entries(MUSCLE_GROUP_MAP)) {
    if (exercises.some(ex => n.includes(ex) || ex.includes(n))) return group;
  }
  return 'other';
}

function renderSessionHistory() {
  const container = document.getElementById('sessionHistoryList');
  if (!container) return;

  const user = window.currentUser || localStorage.getItem('fitnessAppUser');
  if (!user) { container.innerHTML = '<div class="hist-empty">Log in to see history.</div>'; return; }

  // workouts_<user> only holds the last ~7 days (older ones are archived), so
  // read the merged history or the 4w / 90d / All pills show nothing extra.
  const workouts = typeof window.getFullWorkoutHistory === 'function'
    ? window.getFullWorkoutHistory(user)
    : JSON.parse(localStorage.getItem('workouts_' + user) || '[]');
  if (!workouts.length) {
    container.innerHTML = '<div class="hist-empty">No workout sessions logged yet.</div>';
    return;
  }

  // Get filter values
  syncHistPillLocks();
  const activePill = document.querySelector('#histPeriodPills .hist-pill.active');
  let periodDays = activePill ? Number(activePill.dataset.period) : 7;
  // Free accounts see the last 4 weeks (plan-limits.js).
  const freeDays = window.PlanLimits && !window.PlanLimits.isPaid() ? window.PlanLimits.FREE_HISTORY_DAYS : 0;
  if (freeDays && (periodDays === 0 || periodDays > freeDays)) periodDays = freeDays;
  const muscleFilter = document.getElementById('histMuscleFilter')?.value || '';

  // Filter by date
  const now = Date.now();
  let filtered = workouts.map((w, i) => ({ ...w, _idx: i }));
  if (periodDays > 0) {
    const cutoff = now - periodDays * 86400000;
    filtered = filtered.filter(w => {
      const d = w.date || w.performedAt;
      return d && new Date(d).getTime() >= cutoff;
    });
  }

  // Sort newest first
  filtered.sort((a, b) => {
    const da = a.date || a.performedAt || '';
    const db = b.date || b.performedAt || '';
    return db.localeCompare(da);
  });

  // Filter by muscle group
  if (muscleFilter) {
    filtered = filtered.filter(w => {
      const exercises = w.log || [];
      return exercises.some(ex => getExerciseMuscleGroup(ex.exercise) === muscleFilter);
    });
  }

  if (!filtered.length) {
    container.innerHTML = '<div class="hist-empty">No sessions match your filters.</div>';
    return;
  }

  // ⋮ on a session card: save that session as a template.
  container.onclick = event => {
    const menuBtn = event.target.closest('.workout-menu-btn');
    const workout = menuBtn && workouts[Number(menuBtn.dataset.workoutIndex)];
    if (!workout) return;
    openWorkoutMenu(event, [{ label: 'Save as template', action: () => openSaveTemplateModal(workout) }]);
  };

  container.innerHTML = filtered.map(w => {
    const exercises = w.log || [];
    const dateStr = w.date || w.performedAt || '';
    const d = new Date(dateStr);
    const dateLabel = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const title = w.title || w.name || 'Workout';
    const unit = exercises[0]?.unit || 'kg';

    // Calculate session stats
    let totalSets = 0, totalVolume = 0;
    const exCount = exercises.length;
    exercises.forEach(ex => {
      const reps = ex.repsArray || [];
      const weights = ex.weightsArray || [];
      totalSets += reps.length;
      reps.forEach((r, i) => {
        const wt = Number(weights[i]) || 0;
        totalVolume += (Number(r) || 0) * wt;
      });
    });

    const exHtml = exercises.map(ex => {
      const reps = ex.repsArray || [];
      const weights = ex.weightsArray || [];
      const setCount = reps.length;
      const bestWeight = Math.max(0, ...weights.map(Number).filter(n => !isNaN(n)));
      const detail = setCount + ' sets' + (bestWeight ? ' · ' + bestWeight + ' ' + unit : '');
      const name = ex.exercise || 'Exercise';

      let muscleTag = '';
      if (muscleFilter) {
        const mg = getExerciseMuscleGroup(name);
        if (mg === muscleFilter) muscleTag = ' ✓';
      }

      return '<div class="session-exercise">'
        + '<span class="session-ex-name">' + name + muscleTag + (window.WorkoutCoach?.linesHtml(ex) || '') + '</span>'
        + '<span class="session-ex-detail">' + detail + '</span>'
        + '</div>';
    }).join('');

    const volDisplay = totalVolume > 0 ? (totalVolume >= 1000 ? (totalVolume / 1000).toFixed(1) + 'k' : totalVolume) + ' ' + unit : '—';

    return '<div role="button" tabindex="0" class="session-card" onclick="if (!event.target.closest(\'.workout-menu-btn\')) this.classList.toggle(\'open\')">'
      + '<div class="session-card-header">'
      + '<div class="session-card-left">'
      + '<span class="session-card-date">' + dateLabel + '</span>'
      + '<span class="session-card-meta">' + title + '</span>'
      + '</div>'
      + '<div class="session-card-right">'
      + '<span class="session-card-count">' + exCount + ' exercises</span>'
      + '<span class="session-card-chevron">▸</span>'
      + (exCount ? '<button type="button" class="workout-menu-btn" data-workout-index="' + w._idx + '" aria-label="Workout actions" aria-haspopup="menu">&#8942;</button>' : '')
      + '</div></div>'
      + '<div class="session-card-body">'
      + exHtml
      + '<div class="session-summary-row">'
      + '<div class="session-summary-item"><span>Sets:</span><span class="session-summary-val">' + totalSets + '</span></div>'
      + '<div class="session-summary-item"><span>Volume:</span><span class="session-summary-val">' + volDisplay + '</span></div>'
      + '<div class="session-summary-item"><span>Exercises:</span><span class="session-summary-val">' + exCount + '</span></div>'
      + '</div>' + (window.WorkoutCoach?.slotHtml(w) || '') + '</div></div>';
  }).join('');
  window.WorkoutCoach?.hydrate();
}

// 90d and All are Pro: free accounts get a lock on them, and a Pro range
// left selected after a plan ends falls back to 4w.
function syncHistPillLocks() {
  const paid = !window.PlanLimits || window.PlanLimits.isPaid();
  document.querySelectorAll('#histPeriodPills .hist-pill[data-pro]').forEach(p => {
    const locked = !paid;
    if (p.classList.contains('is-locked') === locked) return;
    p.classList.toggle('is-locked', locked);
    p.querySelector('.ui-icon')?.remove();
    if (locked) {
      p.insertAdjacentHTML('beforeend', '<span class="ui-icon" aria-hidden="true">' + ICONS.lock + '</span>');
      p.setAttribute('aria-label', p.textContent.trim() + ' (Pro)');
      if (p.classList.contains('active')) {
        p.classList.remove('active');
        document.querySelector('#histPeriodPills .hist-pill[data-period="28"]')?.classList.add('active');
      }
    } else {
      p.removeAttribute('aria-label');
    }
  });
}

// Wire up period filter pills
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('histPeriodPills')?.addEventListener('click', e => {
    const pill = e.target.closest('.hist-pill');
    if (!pill) return;
    if (pill.hasAttribute('data-pro') && window.PlanLimits && !window.PlanLimits.isPaid()) {
      window.PlanLimits.upgrade();
      return;
    }
    document.querySelectorAll('#histPeriodPills .hist-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    renderSessionHistory();
  });
});

window.renderSessionHistory = renderSessionHistory;

// ─────────────────────────────────────────────
// SLEEP TAB
// ─────────────────────────────────────────────

(function initSleepTab() {
  const _u = () => window.currentUser || localStorage.getItem('fitnessAppUser') || 'anon';
  const Core = window.SleepCore;
  const STORAGE_KEY = () => 'sleepLog_' + _u();

  function getSleepLog() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY()) || '[]'); } catch { return []; }
  }

  function setSleepLog(data) {
    localStorage.setItem(STORAGE_KEY(), JSON.stringify(data));
  }

  function fmtDuration(hours) {
    // Round total minutes first so 7.999h reads "8h 00m", not "7h 60m".
    const total = Math.round(hours * 60);
    const h = Math.floor(total / 60);
    const m = total % 60;
    return h + 'h ' + (m < 10 ? '0' : '') + m + 'm';
  }

  function fmtDateShort(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  function fmtDay(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-GB', { weekday: 'short' });
  }

  // Quality stars interaction
  let qualityTouched = false; // true once the user picks a rating for this date
  function setQualityStars(val) {
    document.querySelectorAll('#sleepQualityStars .sleep-star').forEach(s => {
      const on = Number(s.dataset.val) === Number(val);
      s.classList.toggle('active', on);
      s.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  document.getElementById('sleepQualityStars')?.addEventListener('click', (e) => {
    const star = e.target.closest('.sleep-star');
    if (!star) return;
    qualityTouched = true;
    formDirty = true;
    setQualityStars(star.dataset.val);
  });

  // Live "time asleep" readout under the bedtime / wake inputs
  function updateDurationPreview() {
    const out = document.getElementById('sleepDurationPreview');
    const bed = document.getElementById('sleepBedtime')?.value;
    const wake = document.getElementById('sleepWakeTime')?.value;
    if (out) out.textContent = bed && wake ? fmtDuration(Core.durationHours(bed, wake)) : '—';
  }
  ['sleepBedtime', 'sleepWakeTime'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      formDirty = true;
      updateDurationPreview();
    });
  });

  // −15 / +15 under each time
  document.getElementById('sleepTimesEditableRow')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sleep-step]');
    if (!btn) return;
    const input = document.getElementById(btn.dataset.for);
    if (!input) return;
    const from = input.value || input.defaultValue;
    input.value = Core.shiftTime(from, Number(btn.dataset.sleepStep));
    formDirty = true;
    updateDurationPreview();
  });

  // Tags toggle
  document.getElementById('sleepTags')?.addEventListener('click', (e) => {
    const tag = e.target.closest('.sleep-tag');
    if (!tag) return;
    formDirty = true;
    setTag(tag, !tag.classList.contains('active'));
  });
  function setTag(tag, on) {
    tag.classList.toggle('active', on);
    tag.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  // Notes stay folded away until there is one
  function showNotes(open) {
    const well = document.getElementById('sleepNotesWell');
    const toggle = document.getElementById('sleepNoteToggle');
    if (well) well.hidden = !open;
    if (toggle) toggle.hidden = open;
  }
  document.getElementById('sleepNoteToggle')?.addEventListener('click', () => {
    showNotes(true);
    document.getElementById('sleepNotes')?.focus();
  });
  document.getElementById('sleepNotes')?.addEventListener('input', () => { formDirty = true; });

  // Period selector
  let chartDays = 7;
  document.getElementById('sleepChartPeriod')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.sleep-period-btn');
    if (!btn) return;
    document.querySelectorAll('#sleepChartPeriod .sleep-period-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    chartDays = Number(btn.dataset.days);
    renderSleepChart(chartDays);
  });

  // The form always shows one night: what is saved for it, or your usual
  // times when nothing is. Re-renders (a sync landing, switching tabs) never
  // overwrite edits that haven't been saved.
  let formDirty = false;
  let formNight = null;     // `user|date` the form was filled for
  let followToday = true;   // false while the user is on a night they picked

  const findNight = (date) => getSleepLog().find(e => e.date === date) || null;
  const nightKey = (date) => _u() + '|' + date;

  function loadForm(date) {
    const entry = findNight(date);
    const usual = Core.usualTimes(getSleepLog(), date);
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    set('sleepBedtime', entry?.bedtime || usual.bedtime);
    set('sleepWakeTime', entry?.wakeTime || usual.wakeTime);
    set('sleepNotes', entry?.notes || '');
    showNotes(Boolean(entry?.notes));
    setQualityStars(entry?.quality || 3);
    document.querySelectorAll('#sleepTags .sleep-tag').forEach(t => setTag(t, (entry?.tags || []).includes(t.dataset.tag)));
    qualityTouched = false;
    formDirty = false;
    formNight = nightKey(date);
  }

  function refreshForm() {
    const dateEl = document.getElementById('sleepDate');
    if (!dateEl) return;
    const today = Core.dateKey(new Date());
    dateEl.max = today;
    if (!dateEl.value || (followToday && !formDirty)) dateEl.value = today;
    if (!formDirty || formNight !== nightKey(dateEl.value)) loadForm(dateEl.value);
    updateSyncedTimesDisplay();
    updateDurationPreview();
    renderNightHeader();
  }

  function selectNight(date) {
    const dateEl = document.getElementById('sleepDate');
    if (!dateEl || !date) return;
    const today = Core.dateKey(new Date());
    if (date > today) date = today;
    // Filled the form in, then noticed it was on the wrong day: keep what
    // was entered. A night that is already saved shows its own values.
    const [user, from] = (formNight || '|').split('|');
    const carry = formDirty && user === _u() && !findNight(from) && !findNight(date);
    if (carry) formNight = nightKey(date);
    else formDirty = false;
    dateEl.value = date;
    followToday = date === today;
    refreshForm();
    renderSleepScoreCard();
  }

  // Title, the 7-night strip and the save button's label
  function renderNightHeader() {
    const date = document.getElementById('sleepDate')?.value;
    if (!date) return;
    const today = Core.dateKey(new Date());
    const title = document.getElementById('sleepLogTitle');
    if (title) title.textContent = date === today ? 'Last night' : fmtDay(Core.addDays(date, -1)) + ' night';
    const save = document.getElementById('sleepSaveLabel');
    if (save) save.textContent = findNight(date) ? 'Update night' : 'Save sleep';
    const week = document.getElementById('sleepWeek');
    if (!week) return;
    week.innerHTML = Core.recentNights(getSleepLog(), today).map(n => {
      const day = n.date === today ? 'Today' : fmtDay(n.date);
      return '<button type="button" class="sleep-day' + (n.logged ? ' is-logged' : '') + (n.date === date ? ' active' : '') + '"'
        + ' data-date="' + n.date + '" aria-pressed="' + (n.date === date) + '"'
        + ' aria-label="' + (n.date === today ? 'Today' : 'Morning of ' + fmtDay(n.date) + ' ' + fmtDateShort(n.date)) + (n.logged ? ', logged' : ', not logged') + '">'
        + '<span>' + day + '</span><i>' + (n.logged ? '✓' : '+') + '</i></button>';
    }).join('');
  }
  document.getElementById('sleepWeek')?.addEventListener('click', (e) => {
    const day = e.target.closest('.sleep-day');
    if (day) selectNight(day.dataset.date);
  });

  // Bedtime/wake-time become read-only once Activity Sync has supplied a
  // value for the selected date — those fields are then wearable-authoritative,
  // same convention as the Home step ring hiding its manual input once synced.
  function updateSyncedTimesDisplay() {
    const date = document.getElementById('sleepDate')?.value;
    const editableRow = document.getElementById('sleepTimesEditableRow');
    const syncedRow = document.getElementById('sleepTimesSyncedRow');
    const syncedText = document.getElementById('sleepSyncedTimesText');
    if (!editableRow || !syncedRow) return;

    const entry = getSleepLog().find(e => e.date === date);
    const durationRow = document.getElementById('sleepDurationRow');
    if (durationRow) durationRow.style.display = entry?.synced ? 'none' : '';
    if (entry?.synced) {
      editableRow.style.display = 'none';
      syncedRow.style.display = '';
      if (syncedText) syncedText.textContent = `${entry.bedtime} → ${entry.wakeTime} · ${fmtDuration(entry.duration)}`;
    } else {
      editableRow.style.display = '';
      syncedRow.style.display = 'none';
    }
  }
  document.getElementById('sleepDate')?.addEventListener('change', (e) => {
    selectNight(e.target.value || Core.dateKey(new Date()));
  });

  // Save entry
  window.saveSleepEntry = function () {
    const date = document.getElementById('sleepDate')?.value;
    if (!date) {
      if (typeof nativeToast === 'function') nativeToast('Please choose a date', 'warn');
      return;
    }

    const picked = Number(document.querySelector('#sleepQualityStars .sleep-star.active')?.dataset.val) || 3;
    const tags = [...document.querySelectorAll('#sleepTags .sleep-tag.active')].map(t => t.dataset.tag);
    const notes = document.getElementById('sleepNotes')?.value?.trim() || '';

    const log = getSleepLog();
    const idx = log.findIndex(e => e.date === date);
    const existing = idx >= 0 ? log[idx] : null;

    let entry;
    if (existing?.synced) {
      // Objective fields are wearable-authoritative — only the subjective
      // ones change here (see updateSyncedTimesDisplay: the time inputs are
      // hidden/read-only in this state, so there's nothing to read from them).
      // The rating becomes the user's own only if they picked one; otherwise
      // the automatic one from the sleep score stays (and keeps updating).
      const quality = qualityTouched || !existing.quality ? picked : existing.quality;
      const qualitySource = qualityTouched ? 'user' : (existing.qualitySource || 'user');
      entry = { ...existing, quality, qualitySource, tags, notes, ts: Date.now() };
    } else {
      const bedtime = document.getElementById('sleepBedtime')?.value;
      const wakeTime = document.getElementById('sleepWakeTime')?.value;
      if (!bedtime || !wakeTime) {
        if (typeof nativeToast === 'function') nativeToast('Please fill in date and times', 'warn');
        return;
      }
      const duration = Core.durationHours(bedtime, wakeTime);
      entry = { date, bedtime, wakeTime, duration: Math.round(duration * 100) / 100, quality: picked, qualitySource: 'user', tags, notes, ts: Date.now() };
    }

    if (idx >= 0) log[idx] = entry;
    else log.push(entry);
    log.sort((a, b) => b.date.localeCompare(a.date));
    setSleepLog(log);

    formDirty = false; // the form reloads from what was just saved
    if (lastDeleted?.entry.date === date) lastDeleted = null;
    if (typeof nativeToast === 'function') nativeToast(existing ? 'Night updated' : 'Sleep logged!', 'success');
    renderSleepTab();
  };

  // Delete entry, with an Undo bar over the history for 30 s
  let lastDeleted = null;
  window.deleteSleepEntry = function (date) {
    const entry = findNight(date);
    if (!entry) return;
    setSleepLog(getSleepLog().filter(e => e.date !== date));
    const mine = lastDeleted = { user: _u(), entry };
    setTimeout(() => {
      if (lastDeleted !== mine) return;
      lastDeleted = null;
      renderSleepHistory();
    }, 30000);
    renderSleepTab();
  };

  function undoDelete() {
    const gone = lastDeleted;
    lastDeleted = null;
    if (gone && gone.user === _u() && !findNight(gone.entry.date)) {
      setSleepLog([...getSleepLog(), gone.entry].sort((a, b) => b.date.localeCompare(a.date)));
    }
    renderSleepTab();
  }

  document.getElementById('sleepHistoryList')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-sleep-undo]')) { undoDelete(); return; }
    const row = e.target.closest('[data-sleep-edit]');
    if (!row) return;
    selectNight(row.dataset.sleepEdit);
    document.querySelector('.sleep-log-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // Render stats
  function renderSleepStats() {
    const log = getSleepLog();
    const recent = log.slice(0, 7);

    const avgDurEl = document.getElementById('sleepAvgDuration');
    const avgQualEl = document.getElementById('sleepAvgQuality');
    const streakEl = document.getElementById('sleepStreak');

    if (!recent.length) {
      if (avgDurEl) avgDurEl.textContent = '—';
      if (avgQualEl) avgQualEl.textContent = '—';
      if (streakEl) streakEl.textContent = '0';
      return;
    }

    const avgDur = recent.reduce((s, e) => s + e.duration, 0) / recent.length;
    const avgQual = recent.reduce((s, e) => s + (e.quality || 3), 0) / recent.length;
    if (avgDurEl) {
      const mins = Math.round(avgDur * 60);
      avgDurEl.innerHTML = Math.floor(mins / 60) + '<small>h</small> ' + String(mins % 60).padStart(2, '0') + '<small>m</small>';
    }
    if (avgQualEl) avgQualEl.innerHTML = avgQual.toFixed(1) + '<small>/5</small>';

    if (streakEl) streakEl.textContent = Core.streak(log, Core.dateKey(new Date()));
  }

  // Render bar chart
  function renderSleepChart(days) {
    days = days || 7;
    const container = document.getElementById('sleepBars');
    if (!container) return;
    const log = getSleepLog();
    const today = new Date();
    const bars = [];

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const ds = Core.dateKey(d);
      const entry = log.find(e => e.date === ds);
      bars.push({ date: ds, duration: entry?.duration || 0, quality: entry?.quality || 0 });
    }

    const maxH = Math.max(10, ...bars.map(b => b.duration));

    container.innerHTML = bars.map(b => {
      const pct = b.duration ? (b.duration / maxH * 100) : 0;
      const cls = b.duration >= 7 ? 'good' : b.duration >= 5 ? 'fair' : b.duration > 0 ? 'poor' : '';
      const label = days <= 14 ? fmtDay(b.date) : fmtDateShort(b.date);
      return '<div class="sleep-bar-col">'
        + '<div class="sleep-bar ' + cls + '" style="height:' + pct + '%"'
        + (b.duration ? ' title="' + fmtDuration(b.duration) + '"' : '') + '></div>'
        + '<span class="sleep-bar-label">' + label + '</span>'
        + '</div>';
    }).join('');
  }

  // Render history list
  function renderSleepHistory() {
    const container = document.getElementById('sleepHistoryList');
    if (!container) return;
    const log = getSleepLog().slice(0, 14);

    const undoBar = lastDeleted && lastDeleted.user === _u()
      ? '<div class="sleep-undo" role="status"><span>' + fmtDateShort(lastDeleted.entry.date) + ' deleted</span><button type="button" class="mx-link" data-sleep-undo>Undo</button></div>'
      : '';

    if (!log.length) {
      container.innerHTML = undoBar + '<div class="sleep-empty">No sleep data yet — log your first night above.</div>';
      return;
    }

    container.innerHTML = undoBar + log.map(e => {
      const tagHtml = (e.tags || []).map(t => '<span class="sleep-entry-tag">' + t + '</span>').join('');
      const stars = '★'.repeat(e.quality || 0) + '☆'.repeat(5 - (e.quality || 0));
      const synced = getSyncedSleepDetail(e.date);
      const scoreChip = e.synced && synced ? '<span class="sleep-entry-score-chip" title="Estimated sleep score">⌚ ' + synced.score + '</span>' : '';
      return '<div class="sleep-entry">'
        + '<button type="button" class="sleep-entry-edit" data-sleep-edit="' + e.date + '" aria-label="Edit ' + fmtDateShort(e.date) + ', ' + fmtDuration(e.duration) + ', quality ' + (e.quality || 0) + ' of 5">'
        + '<div class="sleep-entry-left">'
        + '<span class="sleep-entry-date">' + fmtDateShort(e.date) + scoreChip + '</span>'
        + '<span class="sleep-entry-times">' + e.bedtime + ' → ' + e.wakeTime + '</span>'
        + (tagHtml ? '<div class="sleep-entry-tags">' + tagHtml + '</div>' : '')
        + '</div>'
        + '<div class="sleep-entry-right">'
        + '<div class="sleep-entry-duration">' + fmtDuration(e.duration) + '</div>'
        + '<div class="sleep-entry-quality">' + stars + '</div>'
        + '</div>'
        + '</button>'
        + '<button type="button" class="sleep-entry-delete" onclick="deleteSleepEntry(\'' + e.date + '\')" title="Delete" aria-label="Delete ' + fmtDateShort(e.date) + '"><span class="ui-icon">' + ICONS.x + '</span></button>'
        + '</div>';
    }).join('');
  }

  // Sleep score + stage breakdown, from the cache activity-sync-bridge.js
  // writes to localStorage['activitySyncSleep_' + user]. Hidden entirely
  // when there's no synced data for the selected date — manual-only users
  // never see this card.
  function getSyncedSleepDetail(date) {
    try {
      const store = JSON.parse(localStorage.getItem(`activitySyncSleep_${_u()}`) || '{}');
      return store[date] || null;
    } catch (_error) {
      return null;
    }
  }

  function renderSleepScoreCard() {
    const card = document.getElementById('sleepScoreCard');
    if (!card) return;
    const date = document.getElementById('sleepDate')?.value || Core.dateKey(new Date());
    const detail = getSyncedSleepDetail(date);
    if (!detail) {
      card.style.display = 'none';
      return;
    }

    const valueEl = document.getElementById('sleepScoreValue');
    const labelEl = document.getElementById('sleepScoreLabel');
    if (valueEl) valueEl.textContent = detail.score ?? '—';
    if (labelEl) labelEl.textContent = detail.label || '';

    const total = (detail.lightMinutes || 0) + (detail.deepMinutes || 0) + (detail.remMinutes || 0) + (detail.awakeMinutes || 0);
    const stageRow = (label, mins, cls) => {
      const pct = total > 0 ? Math.round((mins / total) * 100) : 0;
      return '<div class="sleep-stage-row">'
        + '<span class="sleep-stage-name">' + label + '</span>'
        + '<div class="sleep-stage-bar-track"><div class="sleep-stage-bar-fill ' + cls + '" style="width:' + pct + '%"></div></div>'
        + '<span class="sleep-stage-mins">' + Math.round(mins) + 'm</span>'
        + '</div>';
    };
    const breakdown = document.getElementById('sleepStageBreakdown');
    if (breakdown) {
      breakdown.innerHTML = total > 0
        ? stageRow('Deep', detail.deepMinutes, 'deep')
          + stageRow('REM', detail.remMinutes, 'rem')
          + stageRow('Light', detail.lightMinutes, 'light')
          + stageRow('Awake', detail.awakeMinutes, 'awake')
        : '';
    }

    card.style.display = '';
  }

  // Show/hide AI card
  function renderAiCard() {
    const card = document.getElementById('sleepAiCard');
    if (!card) return;
    const log = getSleepLog();
    card.style.display = log.length >= 3 ? '' : 'none';
  }

  // AI Sleep Insight
  window.requestSleepInsight = async function () {
    if (typeof window.markAiUserAction === 'function') window.markAiUserAction('sleep-insight');
    const log = getSleepLog().slice(0, 14);
    if (log.length < 3) {
      if (typeof nativeToast === 'function') nativeToast('Need at least 3 nights of data', 'warn');
      return;
    }

    const btn = document.getElementById('sleepAiBtn');
    const body = document.getElementById('sleepAiBody');
    if (btn) { btn.disabled = true; btn.textContent = 'Analysing…'; }

    const serverUrl = window.SERVER_URL || '';
    const archetype = (typeof getUserArchetype === 'function') ? getUserArchetype() : 'hybrid';

    try {
      const resp = await fetch(serverUrl + '/api/ai/sleep-insight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ sleepLog: log, archetype }),
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (body) body.textContent = data.insight || 'No insight available.';
    } catch (err) {
      if (body) body.textContent = 'Could not generate insight — check your connection.';
    }
    if (btn) { btn.disabled = false; btn.textContent = 'Analyse My Sleep'; }
  };

  function renderSleepTab() {
    refreshForm();
    renderSleepScoreCard();
    renderSleepStats();
    renderSleepChart(chartDays);
    renderSleepHistory();
    renderAiCard();
  }

  // Re-render when tab becomes visible
  const observer = new MutationObserver(() => {
    const tab = document.getElementById('sleepTab');
    if (tab && tab.classList.contains('active')) renderSleepTab();
    else if (!formDirty) followToday = true; // come back to last night, not an old one
  });
  const sleepTab = document.getElementById('sleepTab');
  if (sleepTab) observer.observe(sleepTab, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('sleepTab')?.classList.contains('active')) renderSleepTab();
  });

  window.renderSleepTab = renderSleepTab;
})();

// ─────────────────────────────────────────────
// POWERLIFTING TAB
// ─────────────────────────────────────────────

// Plate definitions: { size, color, textColor, heightPx, widthPx, label }
// Colors come from PlateCalculator.PLATE_COLORS_KG (plateCalculator.js) —
// the standard Eleiko/IPF competition-disc scheme — so this visualizer and
// the quick per-set plate calculator (dumbbell icon on the Log tab) always
// agree on what color a given plate is. Falls back to the same values
// inline in case plateCalculator.js hasn't loaded yet.
const PL_COLORS_KG = (window.PlateCalculator && window.PlateCalculator.PLATE_COLORS_KG) || {
  25:   { bg: '#d32f2f', fg: '#fff' },
  20:   { bg: '#1565c0', fg: '#fff' },
  15:   { bg: '#fbc02d', fg: '#2b2200' },
  10:   { bg: '#2e7d32', fg: '#fff' },
  5:    { bg: '#f5f5f5', fg: '#333' },
  2.5:  { bg: '#1a1a1a', fg: '#fff' },
  1.25: { bg: '#c7ccd1', fg: '#2a2a2a' }
};
const PL_PLATES_KG = [
  { size: 25,   color: PL_COLORS_KG[25].bg,   textColor: PL_COLORS_KG[25].fg,   h: 82, w: 22, label: '25' },
  { size: 20,   color: PL_COLORS_KG[20].bg,   textColor: PL_COLORS_KG[20].fg,   h: 70, w: 20, label: '20' },
  { size: 15,   color: PL_COLORS_KG[15].bg,   textColor: PL_COLORS_KG[15].fg,   h: 60, w: 18, label: '15' },
  { size: 10,   color: PL_COLORS_KG[10].bg,   textColor: PL_COLORS_KG[10].fg,   h: 50, w: 16, label: '10' },
  { size: 5,    color: PL_COLORS_KG[5].bg,    textColor: PL_COLORS_KG[5].fg,    h: 40, w: 14, label: '5'  },
  { size: 2.5,  color: PL_COLORS_KG[2.5].bg,  textColor: PL_COLORS_KG[2.5].fg,  h: 32, w: 12, label: '2.5'},
  { size: 1.25, color: PL_COLORS_KG[1.25].bg, textColor: PL_COLORS_KG[1.25].fg, h: 26, w: 10, label: '1.25'},
];
const PL_PLATES_LBS = [
  { size: 45,  color: '#d32f2f', textColor: '#fff', h: 82, w: 22, label: '45' },
  { size: 35,  color: '#f57f17', textColor: '#fff', h: 68, w: 20, label: '35' },
  { size: 25,  color: '#2e7d32', textColor: '#fff', h: 56, w: 18, label: '25' },
  { size: 10,  color: '#e0e0e0', textColor: '#333', h: 44, w: 14, label: '10' },
  { size: 5,   color: '#1565c0', textColor: '#fff', h: 34, w: 12, label: '5'  },
  { size: 2.5, color: '#90a4ae', textColor: '#fff', h: 26, w: 10, label: '2.5'},
];

let plLoadedPlates = []; // array of plate sizes currently on bar

function getCurrentPlates() {
  const unit = document.getElementById('plUnit')?.value || 'kg';
  return unit === 'kg' ? PL_PLATES_KG : PL_PLATES_LBS;
}

function renderPowerliftingTab() {
  // Wire sub-tab buttons
  document.querySelectorAll('.pl-subtab').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.pl-subtab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.pl-subview').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      const target = document.getElementById('plSub' + btn.dataset.plSubtab.replace(/^\w/, c => c.toUpperCase()));
      if (target) target.classList.add('active');
    };
  });

  // Set today as default date for 1RM
  const oneRMDate = document.getElementById('oneRMDate');
  if (oneRMDate && !oneRMDate.value) oneRMDate.value = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));

  // Load saved meet details
  const savedMeet = JSON.parse(localStorage.getItem('plMeetDetails') || 'null');
  if (savedMeet) {
    if (document.getElementById('meetDate')) document.getElementById('meetDate').value = savedMeet.date || '';
    if (document.getElementById('meetName')) document.getElementById('meetName').value = savedMeet.name || '';
    if (document.getElementById('meetFed')) document.getElementById('meetFed').value = savedMeet.fed || '';
    if (document.getElementById('meetWeightClass')) document.getElementById('meetWeightClass').value = savedMeet.weightClass || '';
    renderMeetPrep();
  }

  // Init plate calculator defaults
  const savedUnit = localStorage.getItem('defaultWeightUnit') || 'kg';
  const plUnitEl = document.getElementById('plUnit');
  if (plUnitEl) plUnitEl.value = savedUnit;
  const plBarEl = document.getElementById('plBarWeight');
  if (plBarEl && !plBarEl.dataset.userSet) plBarEl.value = savedUnit === 'lbs' ? '45' : '20';

  plBuildSelector();
  plCalcUpdate();
  renderOneRMChart();
  renderOneRMStats();

  loadCutPlanInputs();
  renderCutPlan(); // also renders the caffeine-dose card
}

function plBuildSelector() {
  const container = document.getElementById('plPlateSelector');
  if (!container) return;
  container.innerHTML = '';
  const plates = getCurrentPlates();
  const unit = document.getElementById('plUnit')?.value || 'kg';
  plates.forEach(p => {
    const btn = document.createElement('button');
    btn.className = 'plate-add-btn';
    btn.dataset.plateSize = p.size;
    btn.style.background = p.color;
    btn.style.color = p.textColor;
    btn.title = `Add ${p.size}${unit} plate (pair). Click to add, right-click to remove last.`;
    btn.innerHTML = `
      <span class="plate-btn-weight">${p.label}</span>
      <span class="plate-btn-unit">${unit}</span>
      <span class="plate-count-badge">0</span>
    `;
    btn.onclick = () => { plLoadedPlates.push(p.size); plCalcUpdate(); };
    btn.oncontextmenu = (e) => {
      e.preventDefault();
      const idx = plLoadedPlates.lastIndexOf(p.size);
      if (idx !== -1) { plLoadedPlates.splice(idx, 1); plCalcUpdate(); }
    };
    container.appendChild(btn);
  });
}

function plUpdateSelectorBadges() {
  const counts = {};
  plLoadedPlates.forEach(s => { counts[s] = (counts[s] || 0) + 1; });
  document.querySelectorAll('.plate-add-btn[data-plate-size]').forEach(btn => {
    const size = parseFloat(btn.dataset.plateSize);
    const count = counts[size] || 0;
    const badge = btn.querySelector('.plate-count-badge');
    if (badge) badge.textContent = `×${count}`;
    btn.classList.toggle('has-plates', count > 0);
  });
}

function plUnitChange() {
  plLoadedPlates = [];
  const unit = document.getElementById('plUnit')?.value || 'kg';
  const barEl = document.getElementById('plBarWeight');
  if (barEl) barEl.value = unit === 'lbs' ? '45' : '20';
  plBuildSelector();
  plCalcUpdate();
}

function plCalcUpdate() {
  const unit = document.getElementById('plUnit')?.value || 'kg';
  const barWeight = parseFloat(document.getElementById('plBarWeight')?.value) || (unit === 'lbs' ? 45 : 20);
  const targetEl = document.getElementById('plTargetWeight');
  const plates = getCurrentPlates();

  // If target is provided, auto-compute plates. Reuses the same
  // (tested) DP-based solver as the quick per-set calculator in
  // plateCalculator.js instead of a separate greedy loop, so both
  // surfaces always land on the same combination for the same input.
  if (targetEl && targetEl.value && plLoadedPlates.length === 0) {
    const target = parseFloat(targetEl.value);
    if (Number.isFinite(target) && target > barWeight && window.PlateCalculator) {
      const result = window.PlateCalculator.calculatePlateCombination(
        target,
        barWeight,
        plates.map(p => ({ size: p.size, count: 9999 })) // unlimited supply assumed
      );
      plLoadedPlates = [];
      result.combination.forEach(entry => {
        for (let i = 0; i < entry.pairs; i++) plLoadedPlates.push(entry.size);
      });
    }
  }

  // Calculate total
  const perSideWeight = plLoadedPlates.reduce((s, v) => s + v, 0);
  const total = barWeight + perSideWeight * 2;

  // Render bar
  plRenderBar(plates);
  plUpdateSelectorBadges();

  // Render result
  const resultEl = document.getElementById('plCalcResult');
  if (!resultEl) return;
  if (plLoadedPlates.length === 0) {
    resultEl.innerHTML = `<span style="color:var(--text-muted)">Add plates above or enter a target weight.</span>`;
    return;
  }

  // Build per-side breakdown
  const counts = {};
  plLoadedPlates.forEach(s => { counts[s] = (counts[s] || 0) + 1; });
  const breakdown = Object.entries(counts)
    .sort((a, b) => b[0] - a[0])
    .map(([s, c]) => `<strong>${s}${unit}</strong> × ${c}`)
    .join(' &nbsp;+&nbsp; ');

  resultEl.innerHTML = `
    <div class="pl-result-headline">
      <div>
        <div class="pl-result-total">${total.toFixed(total % 1 ? 2 : 0)} ${unit}</div>
        <div class="pl-result-total-label">total loaded</div>
      </div>
      <div class="pl-result-meta">
        <div>Bar: ${barWeight}${unit}</div>
        <div>Per side: ${perSideWeight}${unit}</div>
      </div>
    </div>
    <div class="pl-result-breakdown">
      Per side: ${breakdown}
    </div>`;
}

function plRenderBar(plates) {
  const leftEl = document.getElementById('plLeftPlates');
  const rightEl = document.getElementById('plRightPlates');
  if (!leftEl || !rightEl) return;

  // Count plates
  const counts = {};
  plLoadedPlates.forEach(s => { counts[s] = (counts[s] || 0) + 1; });

  const plateDivs = [];
  Object.entries(counts)
    .sort((a, b) => b[0] - a[0])
    .forEach(([size, count]) => {
      const def = plates.find(p => p.size === parseFloat(size));
      if (!def) return;
      for (let i = 0; i < count; i++) {
        const d = document.createElement('div');
        d.className = 'plate';
        d.style.cssText = `width:${def.w}px;height:${def.h}px;background:${def.color};color:${def.textColor};writing-mode:vertical-rl;font-size:${def.h > 40 ? '0.6rem' : '0.5rem'};`;
        d.textContent = def.label;
        d.title = `Click to remove ${def.size}`;
        d.onclick = () => {
          const idx = plLoadedPlates.lastIndexOf(def.size);
          if (idx !== -1) { plLoadedPlates.splice(idx, 1); plCalcUpdate(); }
        };
        plateDivs.push(d);
      }
    });

  leftEl.innerHTML = '';
  rightEl.innerHTML = '';
  plateDivs.forEach(d => {
    leftEl.appendChild(d.cloneNode(true));
    const r = d.cloneNode(true);
    // Re-attach click for right side clones
    r.onclick = d.onclick;
    rightEl.appendChild(r);
  });
  // Re-attach clicks for left side (cloneNode loses listeners)
  leftEl.querySelectorAll('.plate').forEach((el, i) => {
    const size = plateDivs[i]?.title?.match(/[\d.]+/)?.[0];
    if (size) el.onclick = () => {
      const idx = plLoadedPlates.lastIndexOf(parseFloat(size));
      if (idx !== -1) { plLoadedPlates.splice(idx, 1); plCalcUpdate(); }
    };
  });
  rightEl.querySelectorAll('.plate').forEach((el, i) => {
    const size = plateDivs[i]?.title?.match(/[\d.]+/)?.[0];
    if (size) el.onclick = () => {
      const idx = plLoadedPlates.lastIndexOf(parseFloat(size));
      if (idx !== -1) { plLoadedPlates.splice(idx, 1); plCalcUpdate(); }
    };
  });
}

function plCalcClear() {
  plLoadedPlates = [];
  const targetEl = document.getElementById('plTargetWeight');
  if (targetEl) targetEl.value = '';
  plCalcUpdate();
}

window.plCalcUpdate = plCalcUpdate;
window.plCalcClear = plCalcClear;
window.plUnitChange = plUnitChange;
window.renderPowerliftingTab = renderPowerliftingTab;

// ─────────────────────────────────────────────
// 1RM TRACKER
// ─────────────────────────────────────────────
const ONE_RM_KEY = () => `plOneRM_${window.currentUser || 'guest'}`;

function epley1RM(weight, reps) {
  if (reps <= 1) return weight;
  return weight * (1 + reps / 30);
}

function saveOneRMEntry() {
  const lift = document.getElementById('oneRMExercise')?.value;
  const weight = parseFloat(document.getElementById('oneRMWeight')?.value);
  const reps = parseInt(document.getElementById('oneRMReps')?.value, 10) || 1;
  const date = document.getElementById('oneRMDate')?.value || (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10));
  const rpe = parseFloat(document.getElementById('oneRMRPE')?.value) || null;
  if (!lift || !Number.isFinite(weight) || weight <= 0) {
    alert('Enter a valid lift and weight.');
    return;
  }
  const estimated = epley1RM(weight, reps);
  const entries = JSON.parse(localStorage.getItem(ONE_RM_KEY()) || '[]');
  entries.push({ lift, weight, reps, date, rpe, estimated: parseFloat(estimated.toFixed(2)) });
  localStorage.setItem(ONE_RM_KEY(), JSON.stringify(entries));
  document.getElementById('oneRMWeight').value = '';
  document.getElementById('oneRMRPE').value = '';
  renderOneRMChart();
  renderOneRMStats();
  if (typeof window.showToast === 'function') window.showToast('Entry logged!');
}

let oneRMChartInstance = null;

function renderOneRMChart() {
  const lift = document.getElementById('oneRMExercise')?.value || 'Squat';
  let entries = JSON.parse(localStorage.getItem(ONE_RM_KEY()) || '[]')
    .filter(e => e.lift === lift)
    .sort((a, b) => a.date.localeCompare(b.date));

  const canvas = document.getElementById('oneRMChart');
  if (!canvas || typeof Chart === 'undefined') return;

  // Free accounts chart the last 4 weeks (plan-limits.js).
  if (window.PlanLimits) {
    const clipped = window.PlanLimits.clipHistory(entries, e => e.date);
    entries = clipped.items;
    window.PlanLimits.setHistoryNote(canvas, 'oneRMHistoryNote', clipped.hidden);
  }

  const labels = entries.map(e => e.date);
  const data = entries.map(e => e.estimated);

  if (oneRMChartInstance) { oneRMChartInstance.destroy(); oneRMChartInstance = null; }
  oneRMChartInstance = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: `${lift} Estimated 1RM`,
        data,
        borderColor: _accent('--acc-2d7d5b'),
        backgroundColor: _accent('--acc-2d7d5b', 0.12),
        pointBackgroundColor: _accent('--acc-2d7d5b'),
        tension: 0.35,
        fill: true,
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: '#b8c2bc' } } },
      scales: {
        x: { ticks: { color: '#8c9891' }, grid: { color: 'rgba(132,157,144,0.15)' } },
        y: { ticks: { color: '#8c9891' }, grid: { color: 'rgba(132,157,144,0.15)' } }
      }
    }
  });

  renderOneRMHistory(entries);
}

function renderOneRMStats() {
  const lift = document.getElementById('oneRMExercise')?.value || 'Squat';
  const entries = JSON.parse(localStorage.getItem(ONE_RM_KEY()) || '[]').filter(e => e.lift === lift);
  const container = document.getElementById('oneRMStats');
  if (!container) return;
  if (!entries.length) { container.innerHTML = ''; return; }
  const best = Math.max(...entries.map(e => e.estimated));
  const last = entries[entries.length - 1]?.estimated || 0;
  const unit = localStorage.getItem('defaultWeightUnit') || 'kg';
  container.innerHTML = `
    <div class="pl-stat-card"><div class="stat-label">Best 1RM (est.)</div><div class="stat-value">${best.toFixed(1)} ${unit}</div></div>
    <div class="pl-stat-card"><div class="stat-label">Last Entry</div><div class="stat-value">${last.toFixed(1)} ${unit}</div></div>
    <div class="pl-stat-card"><div class="stat-label">Sessions</div><div class="stat-value">${entries.length}</div></div>`;
}

function renderOneRMHistory(entries) {
  const container = document.getElementById('oneRMHistory');
  if (!container) return;
  if (!entries.length) { container.innerHTML = '<p style="color:var(--text-muted)">No entries yet.</p>'; return; }
  const unit = localStorage.getItem('defaultWeightUnit') || 'kg';
  const rows = [...entries].reverse().slice(0, 10).map(e => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border-color);font-size:0.88rem;">
      <span style="color:var(--secondary-text)">${e.date}</span>
      <span>${e.weight}${unit} × ${e.reps}${e.rpe ? ` @RPE${e.rpe}` : ''}</span>
      <span style="color:var(--primary-text);font-weight:700">≈ ${e.estimated}${unit}</span>
    </div>`).join('');
  container.innerHTML = `<h4 style="margin:0 0 4px;font-size:0.85rem;color:var(--text-muted)">Recent entries</h4>${rows}`;
}

window.saveOneRMEntry = saveOneRMEntry;
window.renderOneRMChart = renderOneRMChart;
window.renderOneRMStats = renderOneRMStats;

// ─────────────────────────────────────────────
// STRENGTH SCORES  (Wilks 2020 · DOTS · IPF GL)
// ─────────────────────────────────────────────
function calcStrengthScores() {
  const bwRaw   = parseFloat(document.getElementById('scoreBodyweight')?.value) || 0;
  const unit    = document.getElementById('scoreUnit')?.value || 'kg';
  const sex     = document.getElementById('scoreSex')?.value || 'M';
  const equip   = document.getElementById('scoreEquipment')?.value || 'raw';
  const squat   = parseFloat(document.getElementById('scoreSquat')?.value) || 0;
  const bench   = parseFloat(document.getElementById('scoreBench')?.value) || 0;
  const deadl   = parseFloat(document.getElementById('scoreDeadlift')?.value) || 0;

  const toKg = v => unit === 'lbs' ? v * 0.453592 : v;
  const bw   = toKg(bwRaw);
  const total= toKg(squat + bench + deadl);

  const resEl = document.getElementById('scoreResults');
  if (!resEl) return;

  if (bw <= 0 || total <= 0) { resEl.style.display = 'none'; return; }
  resEl.style.display = '';

  // ── Wilks 2020 coefficients ──
  const WC = {
    M: [-216.0475144, 16.2606339, -0.002388645, -0.00113732, 7.01863E-06, -1.291E-08],
    F: [594.31747775582, -27.23842536447, 0.82112226871, -0.00930733913, 0.00004731582, -0.00000009054],
  };
  function wilks(bwKg, totalKg, s) {
    const c = WC[s];
    const denom = c[0] + c[1]*bwKg + c[2]*bwKg**2 + c[3]*bwKg**3 + c[4]*bwKg**4 + c[5]*bwKg**5;
    return denom > 0 ? +(totalKg * (600 / denom)).toFixed(2) : 0;
  }

  // ── DOTS coefficients ──
  const DC = {
    M: [-307.75076, 24.0900756, -0.1918759221, 0.0007391293, -0.000001093],
    F: [-57.96288, 13.6175032, -0.1126655495, 0.0005158568, -0.0000010706],
  };
  function dots(bwKg, totalKg, s) {
    const c = DC[s];
    const denom = c[0] + c[1]*bwKg + c[2]*bwKg**2 + c[3]*bwKg**3 + c[4]*bwKg**4;
    return denom > 0 ? +(totalKg * (500 / denom)).toFixed(2) : 0;
  }

  // ── IPF GL (Good Lift Points) ──
  // Coefficients: [a, b, c] for raw/equipped × M/F
  const GL = {
    M: { raw: [1236.25115, 1449.21864, 0.01644], equipped: [1734.7591, 1979.6376, 0.01644] },
    F: { raw: [758.63878, 949.31382, 0.02435], equipped: [1056.01593, 1327.58983, 0.02435] },
  };
  function ipfgl(bwKg, totalKg, s, e) {
    const [a, b, c] = GL[s][e];
    const denom = a - b * Math.exp(-c * bwKg);
    return denom > 0 ? +(100 * totalKg / denom).toFixed(2) : 0;
  }

  const w  = wilks(bw, total, sex);
  const d  = dots(bw, total, sex);
  const g  = ipfgl(bw, total, sex, equip);

  document.getElementById('scoreTotal').textContent =
    unit === 'lbs' ? `${(squat+bench+deadl).toFixed(1)} lbs (${total.toFixed(1)} kg)` : `${total.toFixed(1)} kg`;
  document.getElementById('scoreWilks').textContent = w;
  document.getElementById('scoreDots').textContent  = d;
  document.getElementById('scoreIpfgl').textContent = g;

  // Tier based on Wilks (rough community benchmarks, raw)
  const tierEl = document.getElementById('scoreTier');
  if (tierEl) {
    const tiers = [
      { min: 500, label: 'Elite',       bg: 'rgba(255,215,0,0.15)',  color: '#f0c040' },
      { min: 400, label: 'Advanced',     bg: 'rgba(82,214,138,0.12)', color: '#52d68a' },
      { min: 300, label: 'Intermediate', bg: 'rgba(82,148,224,0.12)', color: '#5294e0' },
      { min: 200, label: 'Novice',       bg: 'rgba(160,125,192,0.12)',color: '#a07dc0' },
      { min:   0, label: 'Beginner',     bg: 'rgba(99,110,114,0.1)',  color: '#9eabb0' },
    ];
    const tier = tiers.find(t => w >= t.min) || tiers[tiers.length - 1];
    tierEl.textContent     = tier.label;
    tierEl.style.background = tier.bg;
    tierEl.style.color      = tier.color;
    tierEl.style.border     = `1px solid ${tier.color}33`;
  }
}

// MEET PREP TIMELINE — taper plan, weight-cut plan, attempt selection
// Sourced from PowerliftingPTC2025's tapering/weight-class/attempt-
// selection lectures via src/js/powerlifting-peak-week.js (pure, tested
// logic — this file only wires it into the DOM).
// ─────────────────────────────────────────────
function saveMeetDetails() {
  const date = document.getElementById('meetDate')?.value;
  const name = document.getElementById('meetName')?.value || '';
  const fed = document.getElementById('meetFed')?.value || '';
  const weightClass = document.getElementById('meetWeightClass')?.value || '';
  if (!date) { window.showToast?.('Please enter a meet date.', 'warn'); return; }
  localStorage.setItem('plMeetDetails', JSON.stringify({ date, name, fed, weightClass }));
  renderMeetPrep();
  // Lets src/js/archetype-features.js's weigh-in alert (Meet Day tab) refresh —
  // it already listens for this event, nothing was dispatching it before.
  window.dispatchEvent(new Event('traininglog:meet-saved'));
  if (typeof window.showToast === 'function') window.showToast('Meet saved!');
}

function getSavedMeetDetails() {
  try { return JSON.parse(localStorage.getItem('plMeetDetails') || '{}'); }
  catch { return {}; }
}

function renderMeetPrep() {
  const display = document.getElementById('meetPrepDisplay');
  if (!display) return;
  const dateVal = document.getElementById('meetDate')?.value;
  if (!dateVal) { display.innerHTML = ''; return; }

  const meetDateObj = new Date(dateVal + 'T00:00:00');
  const savedMeet = getSavedMeetDetails();
  const meetName = savedMeet.name ? `<div style="font-size:1rem;color:var(--secondary-text);margin-bottom:4px;">${savedMeet.name}</div>` : '';
  const fedChip = savedMeet.fed ? `<span style="background:var(--card-bg);border:1px solid var(--border-color);border-radius:6px;padding:2px 8px;font-size:0.78rem;color:var(--secondary-text);margin-right:6px;">${savedMeet.fed}</span>` : '';
  const wcChip = savedMeet.weightClass ? `<span style="background:var(--card-bg);border:1px solid var(--border-color);border-radius:6px;padding:2px 8px;font-size:0.78rem;color:var(--secondary-text);">${savedMeet.weightClass}</span>` : '';

  const plan = window.PowerliftingPeakWeek?.buildTaperPlan(dateVal, (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10))) || [];
  if (!plan.length) { display.innerHTML = ''; return; }

  const daysOutToday = plan[0].daysOut;
  const headerChip = daysOutToday > 0
    ? `${Math.floor(daysOutToday / 7)}w ${daysOutToday % 7}d out`
    : (daysOutToday === 0 ? 'Meet Day!' : 'Meet complete');

  const dayCards = plan.map(day => {
    const guidance = (day.guidance || []).map(g => `<li>${g}</li>`).join('');
    const liftNoteEntries = day.liftNotes ? Object.entries(day.liftNotes) : [];
    const liftNotes = liftNoteEntries.map(([lift, note]) =>
      `<li><strong>${lift[0].toUpperCase()}${lift.slice(1)}:</strong> ${note}</li>`).join('');
    const dateLabel = day.date ? new Date(day.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
    const isTaperDay = day.isTaper;
    return `
      <div class="pod ${isTaperDay ? 'pod--flat' : ''}" style="margin-bottom:10px;">
        <div class="pod-row" style="margin-bottom:6px;">
          <span class="pod-kicker">${day.title}</span>
          ${dateLabel ? `<span class="pod-meta">${dateLabel}</span>` : ''}
        </div>
        <ul style="margin:0;padding-left:18px;font-size:0.85rem;color:var(--secondary-text);">
          ${guidance}${liftNotes}
        </ul>
      </div>`;
  }).join('');

  display.innerHTML = `
    <div style="text-align:center;margin-bottom:16px;">
      ${meetName}
      <div style="margin-bottom:8px;">${fedChip}${wcChip}</div>
      <div class="meet-week-chip">${headerChip}</div>
      <div style="font-size:0.85rem;color:var(--text-muted);">${meetDateObj.toLocaleDateString('en-US', { weekday:'long', month:'long', day:'numeric', year:'numeric' })}</div>
    </div>
    ${dayCards}`;
}

// ── Weight Class & Cut Plan ──────────────────────────────────────────
function renderCutPlan() {
  const display = document.getElementById('cutPlanDisplay');
  if (!display) return;

  const currentWeight = parseFloat(document.getElementById('cutCurrentWeight')?.value);
  const targetWeight = parseFloat(document.getElementById('cutTargetWeight')?.value);
  const unit = document.getElementById('cutUnit')?.value || 'kg';

  localStorage.setItem('plCutPlanInputs', JSON.stringify({ currentWeight, targetWeight, unit }));

  if (!Number.isFinite(currentWeight) || !Number.isFinite(targetWeight)) {
    display.innerHTML = '';
    renderCaffeinePod();
    return;
  }

  const plan = window.PowerliftingPeakWeek?.planWeightCut({ currentWeight, targetWeight, unit });
  if (!plan) { display.innerHTML = ''; renderCaffeinePod(); return; }

  const scheduleRows = (plan.schedule || []).map(day => `
    <div class="pod pod--flat" style="margin-bottom:8px;">
      <div class="pod-kicker" style="margin-bottom:4px;">${day.label}</div>
      <ul style="margin:0;padding-left:18px;font-size:0.85rem;color:var(--secondary-text);">
        ${day.notes.map(n => `<li>${n}</li>`).join('')}
      </ul>
    </div>`).join('');

  display.innerHTML = `
    <div class="pod">
      <div class="pod-kicker" style="margin-bottom:6px;">${plan.cutPercent.toFixed(1)}% of bodyweight</div>
      <p style="margin:0;font-size:0.88rem;color:var(--secondary-text);">${plan.message}</p>
    </div>
    ${scheduleRows}`;

  renderCaffeinePod();
}

function loadCutPlanInputs() {
  try {
    const saved = JSON.parse(localStorage.getItem('plCutPlanInputs') || 'null');
    if (!saved) return;
    if (Number.isFinite(saved.currentWeight)) document.getElementById('cutCurrentWeight').value = saved.currentWeight;
    if (Number.isFinite(saved.targetWeight)) document.getElementById('cutTargetWeight').value = saved.targetWeight;
    if (saved.unit) document.getElementById('cutUnit').value = saved.unit;
  } catch { /* ignore */ }
}

window.saveMeetDetails = saveMeetDetails;
window.renderMeetPrep = renderMeetPrep;
window.renderCutPlan = renderCutPlan;

// ── Meet Day: race-day caffeine estimate ─────────────────────────────
// The attempt-selection sheet itself (fill/status-cycling/total/weigh-in
// alert) is already implemented in src/js/archetype-features.js — this
// only adds the caffeine-dose card, driven by the weight-cut plan above.
function renderCaffeinePod() {
  const pod = document.getElementById('caffeinePod');
  if (!pod) return;
  let bodyweight = null;
  try {
    const cutInputs = JSON.parse(localStorage.getItem('plCutPlanInputs') || 'null');
    if (cutInputs) {
      const unit = cutInputs.unit || 'kg';
      const w = cutInputs.targetWeight || cutInputs.currentWeight;
      if (Number.isFinite(w)) bodyweight = unit === 'lbs' ? w * 0.453592 : w;
    }
  } catch { /* ignore */ }

  if (!bodyweight) {
    pod.innerHTML = `<p class="pl-hint" style="margin:0;">Set your weight on the Meet Prep tab's cut plan to see a caffeine dosing estimate here.</p>`;
    return;
  }

  const dose = window.PowerliftingPeakWeek?.getCaffeineDose(bodyweight);
  if (!dose) { pod.innerHTML = ''; return; }
  pod.innerHTML = `
    <div class="pod-kicker" style="margin-bottom:6px;">Race-day caffeine (optional)</div>
    <p style="margin:0;font-size:0.88rem;color:var(--secondary-text);">${dose.minMg}–${dose.maxMg} mg, ${dose.timingNote} Individual response varies a lot — go with a dose you've already tested in training.</p>`;
}

window.renderCaffeinePod = renderCaffeinePod;

// Startup timing: the main app script has finished running.
if (window.__pcMark) window.__pcMark('app-main-end');
