/* =============================================================
   COACH DASHBOARD — JavaScript
   Auth, client roster, detail panels, program assignment,
   macro editor, notes, invites, AI assistant.
   ============================================================= */

const SERVER_URL = 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';
// Firebase's public Web API key (safe to ship client-side — it just
// identifies the project, real access control is server-side rules/auth).
// Used only for the "Forgot password?" flow below, which calls Google's
// Identity Toolkit REST API directly rather than pulling in the whole
// Firebase client SDK for one endpoint.
const FIREBASE_API_KEY = 'AIzaSyCgZTztfMhwQdRfc4no_ZduDEfOv30gMcY';

// Session token lives under the same 'token' key firebase-auth.js's
// hourly auto-refresh (watchTokenRefresh) writes to — this page shares one
// Firebase session per browser/origin with the main app, same as every
// other fetch in the codebase already does. '_username' stays coach-scoped
// under its own key since it's just for display.
let _token = localStorage.getItem('token') || null;
let _username = localStorage.getItem('coachUser') || null;
let _clients = [];
// Client Pro seats { used, limit } from the roster (src/js/client-pro-seats.js).
let _clientProSeats = null;
let _activeFilter = 'all';
let _searchQuery = '';
let _selectedClientId = null;
let _bulkSelected = new Set();
let _leads = [];
let _leadFilter = 'open';
let _selectedLeadId = null;
let _clientsLoadError = false;

function authHeaders() {
  // Read localStorage fresh each call rather than the in-memory `_token`
  // captured at login: firebase-auth.js's watchTokenRefresh silently
  // rewrites this key roughly hourly (Firebase ID tokens expire that
  // often) without notifying this module, so `_token` alone would go
  // stale mid-session.
  const token = localStorage.getItem('token') || _token;
  // Every request in every coach module builds its headers here, so this is
  // the one place that sees each token before it goes out.
  const other = sessionAccountMismatch(token);
  if (other) showAccountSwitchedGate(other);
  return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
}

// ── Shared-session account switches ──────────────────────────
// The dashboard shares one Firebase session (the 'token' key) with the main
// app on the same origin. Signing into the app as someone else (e.g. the App
// Review demo account) silently swaps that token, while '_username' — kept
// only for display — still shows the coach. Every request then goes out as
// the other account, the server answers 403 plan.coach_required, and the
// coach sees an empty workspace as if their data were gone. So: read the
// username claim from the token itself and stop when it isn't the coach.

// The `username` custom claim of a Firebase ID token (set by the backend at
// signup), or null if the token can't be read. No signature check is needed:
// this only decides what to show; the server still verifies every request.
function tokenUsername(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(Array.from(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)),
      ch => '%' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
    const name = JSON.parse(json).username;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

// The other account's username when `token` belongs to someone other than
// the coach this page signed in as; null when it matches or can't be told.
function sessionAccountMismatch(token) {
  if (!_username || !token) return null;
  const owner = tokenUsername(token);
  if (!owner || owner.toLowerCase() === String(_username).toLowerCase()) return null;
  return owner;
}

let _accountSwitchShown = false;

function showAccountSwitchedGate(other) {
  if (_accountSwitchShown) return;
  _accountSwitchShown = true;
  const coach = _username;
  _token = null;
  document.getElementById('appShell').style.display = 'none';
  document.getElementById('loginGate').style.display = '';
  const userEl = document.getElementById('loginUsername');
  if (userEl && coach) userEl.value = coach;
  const errorEl = document.getElementById('loginError');
  if (errorEl) {
    errorEl.className = 'login-error';
    errorEl.textContent = 'This browser is now signed in to Pocket Coach as ' + other
      + ', so your coaching data can\'t load. Sign in again as ' + (coach || 'your coach account')
      + ' — nothing has been lost.';
  }
  document.getElementById('loginPassword')?.focus();
}

// Another tab (usually the main app) signing in writes a new 'token'; catch
// it straight away instead of waiting for the next request.
window.addEventListener('storage', e => {
  if (e.key !== 'token' || !e.newValue) return;
  const other = sessionAccountMismatch(e.newValue);
  if (other && document.getElementById('appShell').style.display !== 'none') showAccountSwitchedGate(other);
});

// fetch() for the backend's protected routes. A 401 usually means the
// Firebase token expired before watchTokenRefresh replaced it, so mint a new
// one and retry once; if that still fails the session is gone — back to login.
async function coachFetch(url, options = {}) {
  if (!options.method || options.method === 'GET') return coachRequest(url, options);
  // Counted before and after, so a background refresh that overlaps a save
  // never puts older data back (refreshRoster).
  _localWrites++;
  try { return await coachRequest(url, options); } finally { _localWrites++; }
}

let _localWrites = 0;

async function coachRequest(url, options) {
  const res = await fetch(url, { ...options, headers: { ...options.headers, ...authHeaders() } });
  if (res.status !== 401) return res;
  const token = await window.firebaseAuth?.currentToken?.({ forceRefresh: true }).catch(() => null);
  if (!token) { showLoginGate(); return res; }
  const retry = await fetch(url, { ...options, headers: { ...options.headers, ...authHeaders() } });
  if (retry.status === 401) showLoginGate();
  return retry;
}

function showLoginGate() {
  _token = null;
  localStorage.removeItem('coachUser');
  document.getElementById('appShell').style.display = 'none';
  document.getElementById('loginGate').style.display = '';
  const errorEl = document.getElementById('loginError');
  if (errorEl) errorEl.textContent = 'Your session expired. Sign in again.';
}

// ── Auth ──────────────────────────────────────────────────────

async function checkAuth() {
  if (!_username) return;
  // The stored token is an hour-old Firebase ID token at most page loads;
  // wait for Firebase to restore the session and hand out a fresh one before
  // any request goes out, instead of sending the stale one and getting 401s.
  const token = await window.firebaseAuth?.currentToken?.().catch(() => null);
  if (token) _token = token;
  else if (window.firebaseAuth?.isAvailable()) _token = null; // no Firebase session left
  const other = sessionAccountMismatch(_token);
  if (other) { showAccountSwitchedGate(other); return; }
  if (_token && _username) {
    document.getElementById('loginGate').style.display = 'none';
    document.getElementById('appShell').style.display = '';
    document.getElementById('headerUser').textContent = _username;
    loadClients();
    loadLeads();
    loadFormChecks().then(renderWorkspace);
    loadPrograms().then(renderWorkspace);
    loadWorkouts().catch(() => {});
    loadNutritionPlans().catch(() => {});
  }
}

async function doCoachLogin() {
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errorEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');

  if (!username || !password) { errorEl.textContent = 'Enter username and password.'; return; }

  if (!window.firebaseAuth?.isAvailable()) {
    errorEl.textContent = 'Sign-in is not available right now (Firebase not configured in this build).';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Connecting…';
  errorEl.textContent = '';

  try {
    const fb = await window.firebaseAuth.login({ usernameOrEmail: username, password });

    if (fb.needsVerification) {
      errorEl.textContent = 'This account’s email isn’t verified yet — check your inbox for the verification link.';
      return;
    }

    _token = fb.token;
    _username = fb.username || username;
    _accountSwitchShown = false;
    localStorage.setItem('coachUser', _username);

    document.getElementById('loginGate').style.display = 'none';
    document.getElementById('appShell').style.display = '';
    document.getElementById('headerUser').textContent = _username;
    loadClients();
    loadLeads();
    loadFormChecks().then(renderWorkspace);
    loadPrograms().then(renderWorkspace);
    loadWorkouts().catch(() => {});
    loadNutritionPlans().catch(() => {});
  } catch (err) {
    errorEl.textContent = err?.message || 'Invalid credentials.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In';
  }
}

// Asks the backend to send the branded reset email (POST
// /auth/email/password-reset, see traininglog-backend src/authEmail.js). If
// the backend can't send (older deploy, or email not configured) it falls back
// to the old path: resolve the username to an email, then ask Google's
// Identity Toolkit for Firebase's own reset email — the same public REST call
// the Firebase client SDK's sendPasswordResetEmail() makes under the hood.
async function doForgotPassword() {
  const username = document.getElementById('loginUsername').value.trim();
  const errorEl = document.getElementById('loginError');
  const btn = document.getElementById('forgotPasswordBtn');

  if (!username) {
    errorEl.className = 'login-error';
    errorEl.textContent = 'Enter your username above first, then click "Forgot password?".';
    return;
  }

  btn.disabled = true;
  errorEl.className = 'login-error info';
  errorEl.textContent = 'Sending reset link…';

  try {
    const branded = await fetch(SERVER_URL + '/auth/email/password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernameOrEmail: username }),
    }).catch(() => null);
    const brandedData = branded ? await branded.json().catch(() => ({})) : {};
    if (branded?.ok) {
      errorEl.className = 'login-error success';
      errorEl.textContent = 'Reset link sent to ' + (brandedData.email || 'your email') + ' — check your inbox.';
      return;
    }
    // 503: email not configured, 502: send failed, 404 without a JSON error:
    // route not deployed. Anything else (unknown username, rate limit) is final.
    const fallBack = !branded || branded.status === 503 || branded.status === 502 || (branded.status === 404 && !brandedData.error);
    if (!fallBack) {
      errorEl.className = 'login-error';
      errorEl.textContent = brandedData.error?.message || 'Could not send reset email.';
      return;
    }

    const resolveRes = await fetch(SERVER_URL + '/auth/email-for-username', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    });
    const resolveData = await resolveRes.json();
    if (!resolveRes.ok || !resolveData.success || !resolveData.email) {
      errorEl.className = 'login-error';
      errorEl.textContent = resolveData.error?.message || 'No account found for that username.';
      return;
    }

    const resetRes = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=' + FIREBASE_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: resolveData.email }),
    });
    if (!resetRes.ok) {
      const resetData = await resetRes.json().catch(() => ({}));
      errorEl.className = 'login-error';
      errorEl.textContent = resetData.error?.message || 'Could not send reset email.';
      return;
    }

    errorEl.className = 'login-error success';
    errorEl.textContent = 'Reset link sent to ' + resolveData.email + ' — check your inbox.';
  } catch {
    errorEl.className = 'login-error';
    errorEl.textContent = 'Connection error — could not send reset link.';
  } finally {
    btn.disabled = false;
  }
}

function doLogout() {
  _token = null; _username = null;
  window.firebaseAuth?.logout?.();
  localStorage.removeItem('token');
  localStorage.removeItem('authToken');
  localStorage.removeItem('coachUser');
  location.reload();
}

// ── Fetch clients ─────────────────────────────────────────────

async function loadClients() {
  const listEl = document.getElementById('clientList');
  listEl.innerHTML = '<div class="client-list-loading">Loading clients…</div>';
  _clientsLoadError = false;

  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients?coachId=' + encodeURIComponent(_username), {
      headers: authHeaders(),
    });
    const data = await res.json();
    if (data?.error?.code === 'plan.coach_required') {
      // Coach tools are Coach-plan only (enforced by the server).
      _clients = [];
      renderWorkspace();
      listEl.innerHTML = '<div class="client-list-loading">Coaching tools are part of the Coach plan. '
        + 'Upgrade from the Pocket Coach app to manage clients.</div>';
      return;
    }
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
    // A genuinely empty roster is a real, honest state — render it as such
    // (see renderClientList/renderWorkspace) rather than papering over it
    // with fabricated demo clients, which is what this used to do.
    _clients = Array.isArray(data.clients) ? data.clients : [];
    _clientProSeats = data.clientProSeats || null;
    // The coach's own AI allowance: the one-time 80% notice (src/js/ai-usage.js).
    if (window.PocketCoachAiUsage && data.ai) window.PocketCoachAiUsage.set(data.ai, { coach: true });
  } catch {
    _clients = [];
    _clientsLoadError = true;
  }

  renderSeatMeter();
  renderClientList();
  renderWorkspace();
}

// ── Background refresh ────────────────────────────────────────
// New check-ins, messages and form checks show up without a reload: once a
// minute while this tab is visible, and when you come back to it. Nothing is
// redrawn unless something changed, a failed refresh keeps what is on screen,
// and an open client file only offers the update, so typing is never lost.
const REFRESH_MS = 60000;
const REFRESH_MIN_GAP_MS = 10000;
let _refreshing = false;
let _lastRefreshAt = 0;

async function refreshDashboard() {
  if (_refreshing || document.hidden || !_username || document.getElementById('appShell').style.display === 'none') return;
  _refreshing = true;
  _lastRefreshAt = Date.now();
  try {
    const openId = _selectedClientId;
    const openFile = fileActivity(_clients.find(c => c.id === openId));
    const [roster, forms] = await Promise.all([refreshRoster(), refreshFormChecks()]);
    if (roster) { renderSeatMeter(); renderClientList(); }
    if (roster || forms) renderWorkspace();
    if (openFile && openId === _selectedClientId && fileActivity(_clients.find(c => c.id === openId)) !== openFile) {
      document.getElementById('clientFileUpdate').hidden = false;
    }
    await refreshOpenThread();
  } finally { _refreshing = false; }
}

// → true when the roster changed. Updates the client objects in place: open
// editors hold on to them.
async function refreshRoster() {
  const writes = _localWrites;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients?coachId=' + encodeURIComponent(_username), { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.success || !Array.isArray(data.clients) || writes !== _localWrites) return false;
    const before = JSON.stringify(_clients);
    _clients = mergeClients(_clients, data.clients);
    _clientProSeats = data.clientProSeats || null;
    const recovered = _clientsLoadError;
    _clientsLoadError = false;
    return recovered || JSON.stringify(_clients) !== before;
  } catch { return false; }
}

function mergeClients(current, next) {
  const byId = new Map(current.map(c => [c.id, c]));
  return next.map(n => {
    const c = byId.get(n.id);
    if (!c) return n;
    Object.keys(c).forEach(k => { if (!(k in n)) delete c[k]; });
    return Object.assign(c, n);
  });
}

// What makes an open client file out of date.
function fileActivity(c) {
  return c ? JSON.stringify([c.lastCheckIn, c.latestCheckInData, c.photoDates, c.awaitingReplyDates, c.awaitingWorkoutReplies, c.unreadMessages, c.currentBodyweight, c.workoutsLoggedThisWeek]) : '';
}

function reloadClientFile() {
  const tab = document.querySelector('#detailTabs .detail-tab.active')?.dataset.dtab || 'overview';
  if (_selectedClientId) openClientTab(_selectedClientId, tab);
}

// → true when the form checks changed. The open one is redrawn only when it
// changed and no comment is being written.
async function refreshFormChecks() {
  const writes = _localWrites;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/form-checks', { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.success || writes !== _localWrites) return false;
    const next = data.formChecks || [];
    if (_formChecks && JSON.stringify(next) === JSON.stringify(_formChecks)) return false;
    const openOne = list => JSON.stringify((list || []).find(f => f.id === _fcId));
    const openChanged = openOne(next) !== openOne(_formChecks);
    _formChecks = next;
    renderFormCheckList();
    const box = document.querySelector('#fcDetail textarea');
    if (openChanged && box && !box.value && document.activeElement !== box) renderFormCheck();
    return true;
  } catch { return false; }
}

// A reply that arrives while its thread is on screen appears there.
async function refreshOpenThread() {
  const id = _msgClientId;
  const onScreen = () => id === _msgClientId && !document.hidden && _activeWorkspaceSection === 'messages'
    && document.getElementById('clientDetail').style.display === 'none';
  const c = _clients.find(x => x.id === id);
  if (!c || !c.unreadMessages || !onScreen()) return;
  const writes = _localWrites;
  try {
    const messages = await fetchThread(id);
    // Sent something meanwhile: the next refresh has both.
    if (!onScreen() || writes !== _localWrites) return;
    _msgThread = messages;
    markThreadRead(id);
    renderMessageThread('', { keepPlace: true });
  } catch { /* tried again next time */ }
}

setInterval(refreshDashboard, REFRESH_MS);
function refreshOnReturn() {
  if (!document.hidden && Date.now() - _lastRefreshAt > REFRESH_MIN_GAP_MS) refreshDashboard();
}
document.addEventListener('visibilitychange', refreshOnReturn);
window.addEventListener('focus', refreshOnReturn);

// ── Render client list ────────────────────────────────────────

function renderClientList() {
  const listEl = document.getElementById('clientList');
  let filtered = _clients.slice();
  if (_activeFilter === 'pending') filtered = filtered.filter(c => c.status === 'pending');
  else if (_activeFilter !== 'all') filtered = filtered.filter(c => c.status !== 'pending' && c.alertStatus === _activeFilter);
  if (_searchQuery) {
    const q = _searchQuery.toLowerCase();
    filtered = filtered.filter(c => (c.clientName || '').toLowerCase().includes(q) || (c.email || '').toLowerCase().includes(q));
  }

  if (!filtered.length) {
    listEl.innerHTML = '<div class="client-list-loading">'
      + (_clientsLoadError ? 'Couldn\'t load your clients — check your connection and try again.'
        : _clients.length ? 'No clients match.'
        : 'No clients yet. Use + Invite, or convert a prospect.')
      + '</div>';
    updateFilterCounts();
    return;
  }

  listEl.innerHTML = filtered.map(c => {
    const initials = escapeHtml((c.clientName || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase());
    const isActive = c.id === _selectedClientId;
    const isChecked = _bulkSelected.has(c.id);
    const pending = c.status === 'pending';
    const daysSince = daysSinceIso(c.lastCheckIn);
    const meta = pending
      ? 'Invite pending'
      : escapeHtml(c.trainingMode || '—') + ' · ' + (daysSince === null ? 'No check-in' : daysSince + 'd ago');
    const id = escapeHtml(c.id);

    return '<div role="button" tabindex="0" class="client-row' + (isActive ? ' active' : '') + (pending ? ' is-pending' : '') + '" data-id="' + id + '" onclick="selectClient(\'' + id + '\')">'
      + (pending ? '<span class="client-checkbox"></span>' : '<input type="checkbox" class="client-checkbox" ' + (isChecked ? 'checked' : '') + ' onclick="event.stopPropagation(); toggleBulk(\'' + id + '\')" aria-label="Select ' + escapeHtml(c.clientName) + '">')
      + '<div class="client-avatar" data-avatar-user="' + escapeHtml(c.clientName || '') + '">' + initials + '</div>'
      + '<div class="client-info"><div class="client-name">' + escapeHtml(c.clientName || 'Unknown')
      // Client Pro (PAY2-9/10): "Pro (from coach)" for a seat, "Client" otherwise.
      + clientProBadgeHtml(c)
      + '</div>'
      + (c.clientPro === 'paused_inactive' ? '<div class="client-pro-paused">Pro paused, no activity in 30 days</div>' : '')
      + '<div class="client-meta">' + meta + '</div></div>'
      + '<div class="client-alert ' + (pending ? 'pending' : escapeHtml(c.alertStatus || 'ok')) + '"></div></div>';
  }).join('');
  updateFilterCounts();
}

function clientProBadgeHtml(c) {
  const label = window.ClientProSeats ? window.ClientProSeats.badgeLabel(c) : (c.clientPro === 'active' ? 'Pro (from coach)' : '');
  if (!label) return '';
  const pro = c.clientPro === 'active' || c.clientPro === 'own_pro';
  return ' <span class="client-pro-badge' + (pro ? '' : ' client-pro-badge--client') + '">' + escapeHtml(label) + '</span>';
}

// "Client Pro seats: 7 / 10" above the roster.
function renderSeatMeter() {
  const el = document.getElementById('clientProSeatMeter');
  if (!el) return;
  const text = window.ClientProSeats ? window.ClientProSeats.meterText(_clientProSeats) : '';
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('is-full', !!(window.ClientProSeats && window.ClientProSeats.atLimit(_clientProSeats)));
}

// Gives or takes back a client's Client Pro seat (PAY2-10 A). At the limit
// the server says seat_limit and the client keeps Client access.
async function toggleClientPro(id, enabled, input) {
  if (input) input.disabled = true;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(id) + '/client-pro', {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Could not update Client Pro.');
    if (data.seats) _clientProSeats = data.seats;
    const client = _clients.find(c => c.id === id);
    if (client && data.clientPro) client.clientPro = data.clientPro;
    if (data.reason === 'seat_limit') alert(window.ClientProSeats ? window.ClientProSeats.fullText(_clientProSeats) : 'All Client Pro seats are in use.');
  } catch (err) {
    alert(err.message || 'Connection error — try again.');
  }
  renderSeatMeter();
  renderClientList();
  const client = _clients.find(c => c.id === id);
  if (client && _selectedClientId === id) renderOverview(client);
}

// Coach Business waitlist (unlimited seats and AI).
async function joinBusinessWaitlist(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/business-waitlist', {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'client_pro_seats' }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Could not join the waitlist.');
    if (btn) btn.outerHTML = '<span class="cp-waitlist-done">You’re on the waitlist.</span>';
  } catch (err) {
    if (btn) btn.disabled = false;
    alert(err.message || 'Connection error — try again.');
  }
}

// Whole days between an ISO date (YYYY-MM-DD) and today; null if missing.
function daysSinceIso(value) {
  if (!value) return null;
  const t = Date.parse(String(value).slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(t)) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today.getTime() - t) / 86400000));
}

function activeClients() {
  return _clients.filter(c => c.status !== 'pending');
}

function updateFilterCounts() {
  const counts = { all: _clients.length, action: 0, watch: 0, ok: 0, pending: 0 };
  _clients.forEach(c => {
    if (c.status === 'pending') counts.pending++;
    else if (counts[c.alertStatus] !== undefined) counts[c.alertStatus]++;
  });
  // Scoped to #statusFilters — .filter-tab is a shared class.
  document.querySelectorAll('#statusFilters .filter-tab').forEach(tab => {
    const f = tab.dataset.filter;
    const labels = { all: 'All', action: 'Needs Action', watch: 'Watch', ok: 'Stable', pending: 'Pending' };
    tab.textContent = labels[f] + ' (' + (counts[f] || 0) + ')';
  });
}

document.getElementById('statusFilters')?.addEventListener('click', e => {
  const tab = e.target.closest('.filter-tab');
  if (!tab) return;
  document.querySelectorAll('#statusFilters .filter-tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
  _activeFilter = tab.dataset.filter;
  renderClientList();
});

function filterClients() {
  _searchQuery = document.getElementById('clientSearch')?.value || '';
  renderClientList();
}

document.getElementById('leadFilters')?.addEventListener('click', e => {
  const tab = e.target.closest('.filter-tab');
  if (!tab) return;
  document.querySelectorAll('#leadFilters .filter-tab').forEach(t => t.classList.toggle('active', t === tab));
  _leadFilter = tab.dataset.leadFilter;
  renderLeadList();
});

// ── Workspace (triage-first landing view) ───────────────────────
// Stat row / priority client / roster table are derived from the real
// _clients array already loaded by loadClients().

function renderWorkspace() {
  const view = document.getElementById('workspaceView');
  if (!view) return;
  // Setup checklist + first-visit tour (coach-guide-desktop.js).
  if (window.CoachGuideDesktop) setTimeout(window.CoachGuideDesktop.refresh, 0);

  const linked = activeClients();
  const counts = { all: linked.length, action: 0, watch: 0, ok: 0 };
  linked.forEach(c => { if (counts[c.alertStatus] !== undefined) counts[c.alertStatus]++; });
  const pendingCount = _clients.length - linked.length;

  const rosterSummaryText =
    linked.length + ' client' + (linked.length === 1 ? '' : 's') +
    (pendingCount ? ' · ' + pendingCount + ' pending' : '') +
    (counts.action ? ' · ' + counts.action + ' need attention' : '');
  const greetEl = document.getElementById('wsGreeting');
  if (greetEl) greetEl.textContent = timeOfDayGreeting() + ', ' + (_username || 'coach');
  document.getElementById('wsHeaderSub').textContent =
    new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + rosterSummaryText;
  const headerSummaryEl = document.getElementById('headerRosterSummary');
  if (headerSummaryEl) headerSummaryEl.textContent = rosterSummaryText;

  const comp = linked.map(c => c.compliancePercent).filter(v => v != null);
  const avgComp = comp.length ? Math.round(comp.reduce((a, b) => a + b, 0) / comp.length) : null;
  const share = n => (linked.length ? (n / linked.length) * 100 : 0);
  document.getElementById('wsStatRow').innerHTML =
    bigTile({ label: 'Active clients', value: counts.all, icon: 'users',
      sub: counts.ok + ' on track' + (pendingCount ? ' · ' + pendingCount + ' pending' : '') })
    + bigTile({ label: 'Needs action', value: counts.action, icon: 'alertTriangle', tone: counts.action ? 'red' : '',
      meterPct: share(counts.action), meterTone: 'red', sub: counts.action ? 'Open these first' : 'Nothing urgent' })
    + bigTile({ label: 'Watch', value: counts.watch, icon: 'eye', tone: counts.watch ? 'brass' : '',
      meterPct: share(counts.watch), meterTone: 'brass', sub: counts.watch ? 'Keep an eye on them' : 'All clear' })
    + bigTile({ label: 'Avg compliance', value: avgComp ?? '—', unit: avgComp != null ? '%' : '', icon: 'target',
      meterPct: avgComp, meterTone: complianceTone(avgComp),
      sub: comp.length ? 'Across ' + comp.length + ' client' + (comp.length === 1 ? '' : 's') + ' on a program' : 'No programs running yet' });

  // "Do this now": every flagged client, most urgent first — the same
  // to-do row pattern as the phone app's Home.
  // Anything a client is waiting on you for is on the list too, and opens
  // where you answer it.
  const rank = c => (c.alertStatus === 'action' ? 0 : c.alertStatus === 'watch' ? 1 : 2);
  const flagged = linked
    .filter(onToday)
    .sort((a, b) => rank(a) - rank(b) || (a.clientName || '').localeCompare(b.clientName || ''));
  const todoRow = c => {
    const ci = c.latestCheckInData || {};
    const days = daysSinceIso(c.lastCheckIn);
    const alerts = c.alerts || [];
    const waiting = waitingOnCoach(c);
    const isAlert = c.alertStatus === 'action' || c.alertStatus === 'watch';
    const why = [...alerts.slice(0, 2).map(a => a.label), ...waiting.map(w => w.why)].map(escapeHtml).join(' · ') || STATUS_LABEL[c.alertStatus];
    const open = 'openTodayRow(\'' + escapeHtml(c.id) + '\')';
    const facts = [
      ['Sleep', ci.sleep != null ? ci.sleep + '/10' : null],
      ['Energy', ci.energy != null ? ci.energy + '/10' : null],
      ['Compliance', c.compliancePercent != null ? c.compliancePercent + '%' : null],
      ['Check-in', days === null ? 'Never' : days === 0 ? 'Today' : days + 'd ago'],
    ].filter(([, v]) => v != null);
    return '<button type="button" class="ca-todo is-' + (isAlert ? escapeHtml(c.alertStatus) : 'review') + '" onclick="' + open + '">'
      + '<span class="ca-avatar">' + initialsOf(c.clientName) + '</span>'
      + '<span class="ca-todo-text"><strong>' + escapeHtml(c.clientName || 'Unknown') + '</strong>'
      + '<span class="ca-todo-why">' + why + '</span>'
      + (alerts[0] ? '<span class="ca-todo-detail">' + escapeHtml(alerts[0].reason) + '</span>'
        : waiting.length ? '<span class="ca-todo-detail">' + escapeHtml(waiting[0].detail) + '</span>' : '') + '</span>'
      + '<span class="ca-todo-facts">' + facts.map(([l, v]) => '<span><b>' + v + '</b>' + l + '</span>').join('') + '</span>'
      + '<span class="ca-todo-cta">Open</span></button>';
  };
  const doneText = _clientsLoadError ? ['Couldn\'t load your clients', 'Check your connection and try again.']
    : linked.length && !_formChecks ? ['Nothing else waiting', _formChecksError ? 'Form checks couldn\'t be loaded. Trying again shortly.' : 'Checking form checks…']
    : linked.length ? ['Everyone\'s on track', 'No alerts, unread messages, check-ins or form checks waiting.']
    : ['No clients yet', 'Use + Invite, or convert a lead.'];
  document.getElementById('wsPriorityCard').innerHTML =
    '<section class="ca-zone"><div class="ca-zone-head"><span class="ca-kicker">' + (flagged.length ? 'Do this now' : 'Done for today') + '</span>'
    + (flagged.length ? '<span class="ca-zone-note">' + flagged.length + ' client' + (flagged.length === 1 ? '' : 's') + ' · most urgent first</span>' : '')
    + '</div>'
    + (flagged.length
      ? '<div class="ca-todo-list">' + flagged.map(todoRow).join('') + '</div>'
      : '<div class="ca-todo ca-todo--done"><span class="ca-well">' + ic(_clientsLoadError ? 'alertTriangle' : 'check') + '</span>'
        + '<span class="ca-todo-text"><strong>' + doneText[0] + '</strong><span class="ca-todo-detail">' + doneText[1] + '</span></span></div>')
    + '</section>';

  // Roster table — every linked client, sorted by alert severity then name.
  const severity = { action: 0, watch: 1, ok: 2 };
  const sorted = linked.slice().sort((a, b) =>
    (severity[a.alertStatus] ?? 3) - (severity[b.alertStatus] ?? 3) ||
    (a.clientName || '').localeCompare(b.clientName || '')
  );
  document.getElementById('wsRosterCount').textContent = linked.length;
  // Everything here comes from what each client shares (see the mobile
  // app's Settings → Your Coach); anything not shared shows "—".
  const rosterHeader =
    '<div class="ws-roster-row ws-roster-row--header">' +
      '<span>Client</span><span>Program</span><span class="ws-roster-cell--right">Weight</span>' +
      '<span class="ws-roster-cell--right">Rate/wk</span><span class="ws-roster-cell--right">Compliance</span>' +
      '<span class="ws-roster-cell--right">Last check-in</span><span>Next action</span>' +
    '</div>';
  document.getElementById('wsRosterTable').innerHTML = rosterHeader + (sorted.map(c => {
    const days = daysSinceIso(c.lastCheckIn);
    const rate = c.weeklyWeightChangePercent;
    const next = (c.alerts || [])[0];
    return '<div role="button" tabindex="0" class="ws-roster-row" onclick="selectClient(\'' + escapeHtml(c.id) + '\')">' +
      '<span class="ws-roster-name"><span class="ca-avatar ca-avatar--sm">' + initialsOf(c.clientName) + '</span>' + escapeHtml(c.clientName || 'Unknown') + '</span>' +
      '<span class="ws-roster-cell">' + escapeHtml(c.currentProgram || c.activeProgramName || '—') + '</span>' +
      '<span class="ws-roster-cell ws-roster-cell--right tabular-nums">' + (c.currentBodyweight != null ? c.currentBodyweight + ' kg' : '—') + '</span>' +
      '<span class="ws-roster-cell ws-roster-cell--right tabular-nums">' + (rate != null ? (rate > 0 ? '+' : '') + Number(rate).toFixed(2) + '%' : '—') + '</span>' +
      '<span class="ws-roster-cell ws-roster-cell--right ws-roster-comp tabular-nums">' + (c.compliancePercent != null ? '<b>' + c.compliancePercent + '%</b>' + meter(c.compliancePercent, complianceTone(c.compliancePercent)) : '—') + '</span>' +
      '<span class="ws-roster-cell ws-roster-cell--right tabular-nums">' + (days === null ? '—' : days + 'd') + '</span>' +
      '<span class="ws-roster-alert ' + escapeHtml(c.alertStatus || 'ok') + '">' + escapeHtml(next ? next.label : 'On track') + '</span>' +
      '</div>';
  }).join('') || '<p class="ws-empty-note">No clients yet.</p>');

  // Programs: the shared program library, with how many clients have each.
  const templatesEl = document.getElementById('wsTemplatesList');
  if (!_programs.length) {
    templatesEl.innerHTML = '<p class="ws-empty-note">No programs in your library yet. Use + New program, or import a file.</p>';
  } else {
    templatesEl.innerHTML = _programs.map(p => {
      const assigned = linked.filter(c => c.currentProgramId === p.id).length;
      return '<div class="ws-list-row"><span class="ws-list-name">' + escapeHtml(programLabel(p)) + '</span>'
        + '<span class="ws-side-note">' + assigned + ' client' + (assigned === 1 ? '' : 's') + '</span>'
        + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="editLibraryProgram(\'' + escapeHtml(p.id) + '\')">Edit</button></div>';
    }).join('');
  }

  renderExamplePrograms();

  railNavUpdateCounts(counts, _programs.length);
  if (_activeWorkspaceSection === 'checkins') renderCheckinsList();
  if (_activeWorkspaceSection === 'messages') renderMessageList();
}

// What this client is waiting on the coach for, most pressing first:
// [{ kind, why, detail, id? }]. Used by Today.
function waitingOnCoach(c) {
  const out = [];
  if (c.unreadMessages) {
    out.push({ kind: 'message', why: c.unreadMessages === 1 ? 'New message' : c.unreadMessages + ' new messages', detail: c.lastMessageText || 'Waiting for your reply' });
  }
  const r = photoReview(c);
  if (r.replies.length) out.push({ kind: 'checkin', why: 'Replied on their check-in', detail: 'On the check-in of ' + shortDate(r.replies[0]) });
  const lifts = c.awaitingWorkoutReplies || [];
  if (lifts.length) {
    out.push({ kind: 'workout', why: lifts.length === 1 ? 'Commented on a workout' : 'Commented on ' + lifts.length + ' workouts',
      detail: (lifts[0].title || 'Workout') + ' · ' + shortDate(lifts[0].date), workout: lifts[0] });
  }
  const last = String(c.lastCheckIn || '').slice(0, 10);
  if (r.newPhotos.length) {
    out.push({ kind: 'checkin', why: r.newPhotos.length === 1 ? 'New photos to review' : r.newPhotos.length + ' check-ins with new photos',
      detail: 'Check-in of ' + shortDate(r.newPhotos[0]) + ' · no comment from you yet' });
  }
  if (isUnreviewed(c) && !r.newPhotos.includes(last)) out.push({ kind: 'checkin', why: 'Check-in to review', detail: 'Checked in ' + shortDate(last) });
  const forms = (_formChecks || []).filter(f => f.clientUid === c.id && f.status === 'pending');
  if (forms.length) {
    out.push({ kind: 'form', why: forms.length === 1 ? 'Form check to review' : forms.length + ' form checks to review', detail: forms[0].exercise || '', id: forms[0].id });
  }
  return out;
}

const onToday = c => c.alertStatus === 'action' || c.alertStatus === 'watch' || waitingOnCoach(c).length > 0;

// A Today row: alerts open the client file, the rest where you answer it.
function openTodayRow(id) {
  const c = _clients.find(x => x.id === id);
  if (!c) return;
  const first = waitingOnCoach(c)[0];
  if (c.alertStatus === 'action' || c.alertStatus === 'watch' || !first) { selectClient(id); return; }
  if (first.kind === 'message') openMessages(id);
  else if (first.kind === 'form') { railNavGo('formchecks'); openFormCheck(first.id); }
  else if (first.kind === 'workout') openWorkoutThread(id, first.workout);
  else openClientTab(id, 'checkin');
}

// ── Rail nav (left sidebar) ──────────────────────────────────────
// One .ws-panel visible at a time. Destinations that aren't built yet
// (SOON_PAGES) share one panel that says what is planned and where to do
// it today, instead of a dead button.

let _activeWorkspaceSection = 'queue';

function railNavUpdateCounts(counts, templateCount) {
  const el = (id) => document.getElementById(id);
  if (el('railCountQueue')) el('railCountQueue').textContent = activeClients().filter(onToday).length;
  if (el('railCountClients')) el('railCountClients').textContent = counts.all;
  if (el('railCountTemplates')) el('railCountTemplates').textContent = templateCount;
  if (el('railCountCheckins')) el('railCountCheckins').textContent = getUnreviewedClients().length + getStaleCheckinClients().length;
  if (el('railCountFormChecks')) el('railCountFormChecks').textContent = (_formChecks || []).filter(f => f.status === 'pending').length;
  if (el('railCountMessages')) el('railCountMessages').textContent = activeClients().reduce((n, c) => n + (c.unreadMessages || 0), 0);
  updateLeadsBadge();
}

// How often this client is expected to check in (their coach's setting).
function checkInEvery(c) {
  const n = Number(c?.checkInSettings?.everyDays);
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : 7;
}

// Clients with no check-in at all, or none within their frequency — most
// overdue first.
function getStaleCheckinClients() {
  return activeClients()
    .map(c => ({
      client: c,
      days: c.lastCheckIn ? (Date.now() - new Date(c.lastCheckIn).getTime()) / 86400000 : Infinity
    }))
    .filter(x => x.days >= checkInEvery(x.client))
    .sort((a, b) => b.days - a.days);
}

// Newest check-in neither marked reviewed nor commented on.
function isUnreviewed(c) {
  const last = String(c.lastCheckIn || '').slice(0, 10);
  return !!last && (!c.reviewedCheckInDate || last > c.reviewedCheckInDate) && !(c.coachCommentDates || []).includes(last);
}

// Clients whose newest check-in the coach hasn't marked reviewed yet.
function getUnreviewedClients() {
  return activeClients()
    .filter(isUnreviewed)
    .sort((a, b) => String(b.lastCheckIn).localeCompare(String(a.lastCheckIn)));
}

function renderCheckinsList() {
  const el = document.getElementById('wsCheckinsList');
  if (!el) return;
  const todo = getUnreviewedClients();
  document.getElementById('wsReviewList').innerHTML = todo.length
    ? todo.map(c => '<div role="button" tabindex="0" class="ws-roster-row" onclick="openClientTab(\'' + escapeHtml(c.id) + '\', \'checkin\')">'
      + '<span class="ws-roster-name">' + escapeHtml(c.clientName || 'Unknown') + '</span>'
      + '<span class="ws-roster-cell">Checked in ' + escapeHtml(shortDate(c.lastCheckIn) || c.lastCheckIn) + '</span>'
      + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="event.stopPropagation(); markCheckInReviewed(\'' + escapeHtml(c.id) + '\', \'' + escapeHtml(String(c.lastCheckIn).slice(0, 10)) + '\')">Mark reviewed</button>'
      + '</div>').join('')
    : '<p class="ws-empty-note">Nothing waiting. New check-ins show up here until you mark them reviewed.</p>';
  const stale = getStaleCheckinClients();
  el.innerHTML = stale.length
    ? stale.map(({ client: c, days }) => {
        const label = Number.isFinite(days) ? Math.floor(days) + 'd since last check-in' : 'No check-in shared yet';
        return '<div role="button" tabindex="0" class="ws-roster-row" onclick="selectClient(\'' + escapeHtml(c.id) + '\')">'
          + '<span class="ws-roster-name">' + escapeHtml(c.clientName || 'Unknown') + '</span>'
          + '<span class="ws-roster-cell">' + escapeHtml(label) + '</span>'
          + '<button class="bulk-action-btn bulk-action-btn--ghost"' + (checkInRequestOpen(c) ? ' disabled' : '') + ' onclick="event.stopPropagation(); requestCheckIn(\'' + escapeHtml(c.id) + '\')">'
          + (checkInRequestOpen(c) ? 'Requested ' + escapeHtml(shortDate(c.checkInRequestedAt.slice(0, 10))) : 'Request check-in') + '</button>'
          + '</div>';
      }).join('')
    : '<p class="ws-empty-note">Everyone is within their check-in frequency.</p>';
}

const SOON_PAGES = {
  settings: { icon: 'settings', title: 'Settings', plan: 'Settings for the coach console.',
    today: 'Use the Settings tab in the phone app for now.' },
};

// Sections that keep the roster summary tiles above them.
const STAT_ROW_SECTIONS = ['queue', 'clients', 'checkins'];

function renderSoonPage(section) {
  const page = SOON_PAGES[section];
  document.getElementById('wsSoonCard').innerHTML =
    '<div class="ws-soon-head">' + coachIcon(page.icon) + '<span class="ws-soon-title">' + escapeHtml(page.title) + '</span><span class="rail-nav-soon">Soon</span></div>'
    + '<p class="ws-soon-plan">' + escapeHtml(page.plan) + '</p>'
    + '<p class="ws-empty-note">' + escapeHtml(page.today) + '</p>'
    + (page.go ? '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="railNavGo(\'' + page.go + '\')">' + escapeHtml(page.goLabel) + '</button>' : '');
}

function railNavGo(section) {
  const panel = SOON_PAGES[section] ? 'soon' : section;
  document.querySelectorAll('.rail-nav-item').forEach(b => b.classList.toggle('active', b.dataset.rail === section));
  document.querySelectorAll('.ws-panel').forEach(p => p.classList.toggle('active', p.id === 'wsPanel-' + panel));
  document.getElementById('wsStatRow').style.display = STAT_ROW_SECTIONS.includes(section) ? '' : 'none';
  _activeWorkspaceSection = section;

  // Any rail destination returns to the workspace view first, in case a
  // client file is currently open.
  if (document.getElementById('clientDetail').style.display !== 'none') backToWorkspace();

  if (section === 'queue') renderWorkspace();
  if (panel === 'soon') renderSoonPage(section);
  if (section === 'checkins') renderCheckinsList();
  if (section === 'prospects') renderLeadList();
  if (section === 'formchecks') loadFormChecks();
  if (section === 'messages') { renderMessageList(); refreshDashboard(); }
  if (section === 'videos') renderCoachVideos();
  if (section === 'exercises') loadCoachExerciseVideos().then(renderTechniqueVideos);
  if (section === 'workouts') renderWorkoutsPage();
  if (section === 'meals') renderMealsPage();
  if (section === 'vault') renderVaultPage();
  if (section === 'calendar') renderCalendarPage();
  if (section === 'groups') renderGroupsPage();
  if (section === 'automations') renderAutomationsPage();
  if (section === 'roadmaps') { renderRoadmapList(); if (_rmEdit) renderRoadmapEditor(); }
  if (section === 'foods') renderFoodsLibrary();
  if (section === 'nutritionplans') renderNutritionPlansPage();
}

function toggleBulk(id) {
  if (_bulkSelected.has(id)) _bulkSelected.delete(id);
  else _bulkSelected.add(id);
  const bar = document.getElementById('bulkBar');
  bar.style.display = _bulkSelected.size > 0 ? '' : 'none';
  document.getElementById('bulkCount').textContent = _bulkSelected.size + ' selected';
  const later = document.getElementById('bulkLaterBtn');
  if (later && window.ScheduledMessages) {
    later.hidden = !window.ScheduledMessages.isAvailable();
    if (_bulkSelected.size) window.ScheduledMessages.probe([..._bulkSelected][0]).then(ok => { later.hidden = ok === false; });
  }
  renderClientList();
}

async function bulkMessage() {
  const clients = activeClients().filter(c => _bulkSelected.has(c.id));
  const names = clients.map(c => c.clientName).join(', ');
  const msg = prompt('Message to send to ' + clients.length + ' clients:\n(' + names + ')');
  if (!msg) return;

  const results = await Promise.all(clients.map(c =>
    coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(c.id) + '/notes', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ text: msg })
    }).then(r => r.json()).then(d => d.success).catch(() => false)
  ));
  const sent = results.filter(Boolean).length;
  alert(sent === clients.length
    ? 'Message sent to ' + sent + ' client' + (sent === 1 ? '' : 's') + '.'
    : sent + ' of ' + clients.length + ' sent — some failed, try those individually.');
  _bulkSelected.clear();
  document.getElementById('bulkBar').style.display = 'none';
  renderClientList();
}

// The bulk bar's "Send later": one scheduled message per selected client,
// at the same local time for each (coach/scheduled-messages.js).
function bulkMessageLater() {
  const clients = activeClients().filter(c => _bulkSelected.has(c.id));
  if (!clients.length || !window.ScheduledMessages) return;
  window.ScheduledMessages.openSheet({
    clientIds: clients.map(c => c.id),
    onDone: () => {
      _bulkSelected.clear();
      document.getElementById('bulkBar').style.display = 'none';
      renderClientList();
    },
  });
}

// ── Select client ─────────────────────────────────────────────

function backToWorkspace() {
  _selectedClientId = null;
  renderClientList();
  document.getElementById('clientDetail').style.display = 'none';
  document.getElementById('emptyState').style.display = 'none';
  document.getElementById('workspaceView').style.display = '';
  document.querySelector('.app-shell')?.classList.remove('is-rail-collapsed');
  if (_activeWorkspaceSection === 'queue') renderWorkspace();
}

// Full history (check-ins, bodyweight series, weekly sessions) for the
// open client, from GET /api/coach/clients/:id.
let _clientDetails = {};

async function loadClientDetail(id) {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(id), { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
    _clientDetails[id] = data.client;
  } catch {
    _clientDetails[id] = null;
  }
  return _clientDetails[id];
}

function renderClientFile(client) {
  renderDetailHeader(client);
  paintRequestCheckIn(client);
  renderOverview(client);
  renderTraining(client);
  if (window.renderWalkthrough) window.renderWalkthrough(client);
  renderCheckIn(client);
  renderProgram(client);
  renderNutrition(client);
  if (client.status !== 'pending') renderNotes(client);
  else document.getElementById('dtab_notes').innerHTML = '<div class="d-card"><p class="ws-empty-note">You can send notes once they accept.</p></div>';
}

// From a Today row: the client's file, on a given tab.
async function openClientTab(id, tab) {
  const done = selectClient(id);
  switchDetailTab(tab);
  await done;
  if (_selectedClientId === id) switchDetailTab(tab);
}

async function selectClient(id) {
  _selectedClientId = id;
  renderClientList();
  const client = _clients.find(c => c.id === id);
  if (!client) return;

  document.getElementById('workspaceView').style.display = 'none';
  document.getElementById('emptyState').style.display = 'none';
  document.getElementById('clientDetail').style.display = '';
  document.getElementById('clientFileUpdate').hidden = true;
  // Rail collapses to icon-only while viewing a client file (spec: 72px).
  document.querySelector('.app-shell')?.classList.add('is-rail-collapsed');

  renderClientFile(client);
  switchDetailTab('overview');
  if (client.status === 'pending') return;
  // The library plan gives the Overview this week's nutrition targets.
  if (client.nutritionPlan && typeof loadNutritionPlans === 'function') {
    loadNutritionPlans().then(() => refreshOverviewNutrition(client)).catch(() => {});
  }
  await Promise.all([loadClientDetail(id), loadPrograms()]);
  if (_selectedClientId === id) renderClientFile(client);
}

// ── Detail tabs ───────────────────────────────────────────────

document.getElementById('detailTabs')?.addEventListener('click', e => {
  const tab = e.target.closest('.detail-tab');
  if (tab) switchDetailTab(tab.dataset.dtab);
});

function switchDetailTab(name) {
  document.querySelectorAll('.detail-tab').forEach(t => t.classList.toggle('active', t.dataset.dtab === name));
  document.querySelectorAll('.detail-panel').forEach(p => p.classList.toggle('active', p.id === 'dtab_' + name));
  if (name === 'training') openTraining();
}

// ── Helpers ───────────────────────────────────────────────────
// (escapeHtml lives further down, alongside the leads section that needs it)

function stat(label, value) {
  return '<div class="d-stat"><div class="d-stat-val">' + value + '</div><div class="d-stat-lbl">' + label + '</div></div>';
}

// ── Visual helpers (same building blocks as the phone app) ─────
const ic = name => (window.coachIcon ? window.coachIcon(name) : '');
const STATUS_TONE = { action: 'red', watch: 'brass', ok: 'green', pending: 'brass' };
const STATUS_LABEL = { action: 'Needs action', watch: 'Watch', ok: 'On track', pending: 'Pending' };

function initialsOf(name) {
  return escapeHtml((name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase());
}

function statusChip(status) {
  const s = STATUS_TONE[status] ? status : 'ok';
  return '<span class="ca-chip ca-chip--' + STATUS_TONE[s] + '">' + STATUS_LABEL[s] + '</span>';
}

function meter(pct, tone) {
  const w = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  return '<span class="ca-meter' + (tone ? ' ca-meter--' + tone : '') + '"><i style="width:' + w + '%"></i></span>';
}

function complianceTone(p) {
  return p == null ? '' : p >= 85 ? 'green' : p >= 65 ? 'brass' : 'red';
}

function signed(n, digits) {
  const v = Number(n);
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(digits);
}

function timeOfDayGreeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

function shortDate(iso) {
  const t = Date.parse(String(iso || '').slice(0, 10) + 'T00:00:00');
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Big-number tile: kicker label, icon well, Anton value, optional meter + sub line.
function bigTile(o) {
  return '<div class="ca-tile' + (o.tone ? ' ca-tile--' + o.tone : '') + '">'
    + '<div class="ca-tile-top"><span class="ca-kicker">' + o.label + '</span>'
    + (o.icon ? '<span class="ca-well">' + ic(o.icon) + '</span>' : '') + '</div>'
    + '<div class="ca-num">' + o.value + (o.unit ? '<small>' + o.unit + '</small>' : '') + '</div>'
    + (o.meterPct != null ? meter(o.meterPct, o.meterTone) : '')
    + (o.sub ? '<div class="ca-sub">' + o.sub + '</div>' : '')
    + '</div>';
}

// One 1–10 check-in score: meter coloured good/ok/low, plus the change
// since the previous check-in when there is one.
function scoreBar(label, value, max, inverse, prev) {
  const v = Math.round((Number(value) || 0) * 10) / 10;
  const good = inverse ? v <= 3 : v >= 7;
  const okay = inverse ? v <= 6 : v >= 4;
  let delta = '';
  if (prev != null && Number.isFinite(Number(prev))) {
    const d = Math.round((v - Number(prev)) * 10) / 10;
    const better = inverse ? d < 0 : d > 0;
    delta = d
      ? '<span class="ca-delta ' + (better ? 'is-better' : 'is-worse') + '" title="Since previous check-in">' + (d > 0 ? '▲' : '▼') + Math.abs(d) + '</span>'
      : '<span class="ca-delta" title="Same as previous check-in">=</span>';
  }
  return '<div class="checkin-score-row">'
    + '<span class="checkin-score-label">' + label + '</span>'
    + meter((v / max) * 100, good ? 'green' : okay ? 'brass' : 'red')
    + '<span class="checkin-score-val"><b>' + v + '</b>/' + max + '</span>'
    + '<span class="ca-delta-slot">' + delta + '</span></div>';
}

// ── Detail: Header ────────────────────────────────────────────

function renderDetailHeader(c) {
  const initials = escapeHtml((c.clientName || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase());
  const pending = c.status === 'pending';
  const days = daysSinceIso(c.lastCheckIn);
  const sharingOff = c.sharing ? Object.entries({ checkIns: 'check-ins', bodyweight: 'bodyweight', workouts: 'workouts' })
    .filter(([k]) => c.sharing[k] === false).map(([, label]) => label) : [];

  const kicker = pending ? 'Invite pending'
    : escapeHtml(c.trainingMode || 'Client') + ' · ' + (days === null ? 'No check-in yet' : days === 0 ? 'Checked in today' : 'Checked in ' + days + 'd ago');
  const sub = pending
    ? 'Invite sent — waiting for them to accept in the app (Settings → Your Coach)'
    : [c.currentProgram ? 'On ' + escapeHtml(c.currentProgram) : '', c.email ? escapeHtml(c.email) : '',
      sharingOff.length ? 'Not sharing: ' + escapeHtml(sharingOff.join(', ')) : ''].filter(Boolean).join(' · ');

  document.getElementById('detailHeader').innerHTML =
    '<div class="detail-avatar" data-avatar-user="' + escapeHtml(c.clientName || '') + '">' + initials + '</div>'
    + '<div class="detail-info"><div class="ca-kicker">' + kicker + '</div>'
    + '<div class="detail-name">' + escapeHtml(c.clientName || 'Unknown') + '</div>'
    + (sub ? '<div class="detail-meta">' + sub + '</div>' : '') + '</div>'
    + statusChip(pending ? 'pending' : c.alertStatus)
    + '<button class="capsule-chip capsule-chip--warn" onclick="removeClient()">' + (pending ? 'Cancel invite' : 'Remove client') + '</button>';
}

async function removeClient() {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const pending = client.status === 'pending';
  const ok = confirm(pending
    ? 'Cancel the invite to ' + client.clientName + '?'
    : 'Remove ' + client.clientName + '? The link ends and everything they shared with you is deleted. This can\'t be undone.');
  if (!ok) return;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(client.id), { method: 'DELETE', headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.success) { alert(data?.error?.message || 'Could not remove.'); return; }
    delete _clientDetails[client.id];
    backToWorkspace();
    loadClients();
  } catch {
    alert('Connection error — try again.');
  }
}

// ── Detail: Overview ──────────────────────────────────────────

// Bodyweight trend: gradient area + line, three labelled guides and the
// latest weigh-in marked. Labels are HTML so the stretched SVG never
// distorts the text.
function weightChart(points) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const W = 600, H = 160;
  const ys = points.map(p => Number(p.weight));
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = Math.max(0.4, (hi - lo) * 0.18);
  const min = lo - pad, span = (hi + pad) - min;
  const X = i => (i / (points.length - 1)) * W;
  const Y = v => (1 - (v - min) / span) * H;
  const line = points.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.weight).toFixed(1)).join(' ');
  const guides = [hi, (hi + lo) / 2, lo];
  const last = points[points.length - 1];
  return '<div class="ca-chart">'
    + '<svg class="ca-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Bodyweight ' + lo + ' to ' + hi + ' kg">'
    + '<defs><linearGradient id="caWeightFill" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" style="stop-color:var(--green-70);stop-opacity:.34"/><stop offset="1" style="stop-color:var(--green-70);stop-opacity:0"/></linearGradient></defs>'
    + guides.map(g => '<line class="ca-chart-guide" x1="0" x2="' + W + '" y1="' + Y(g).toFixed(1) + '" y2="' + Y(g).toFixed(1) + '" vector-effect="non-scaling-stroke"/>').join('')
    + '<path d="' + line + ' L' + W + ' ' + H + ' L0 ' + H + ' Z" fill="url(#caWeightFill)"/>'
    + '<path class="ca-chart-line" d="' + line + '" vector-effect="non-scaling-stroke"/></svg>'
    + guides.map(g => '<span class="ca-chart-y" style="top:' + (Y(g) / H * 100).toFixed(1) + '%">' + g.toFixed(1) + '</span>').join('')
    + '<span class="ca-chart-dot" style="top:' + (Y(last.weight) / H * 100).toFixed(1) + '%"></span>'
    + '</div>'
    + '<div class="ca-chart-x"><span>' + shortDate(points[0].date) + '</span><span>' + shortDate(points[Math.floor((points.length - 1) / 2)].date) + '</span><span>' + shortDate(last.date) + '</span></div>';
}

function weekBars(weeks) {
  if (!Array.isArray(weeks) || !weeks.length) return '';
  const max = Math.max(1, ...weeks.map(w => w.count));
  return '<div class="ca-bars">' + weeks.map((w, i) => {
    const now = i === weeks.length - 1;
    return '<div class="ca-bar' + (now ? ' is-now' : '') + '" title="Week of ' + escapeHtml(w.weekStart) + ': ' + w.count + ' sessions">'
      + '<b>' + w.count + '</b><span class="ca-bar-track"><i style="height:' + Math.max(4, Math.round((w.count / max) * 100)) + '%"></i></span>'
      + '<small>' + (now ? 'This wk' : shortDate(w.weekStart)) + '</small></div>';
  }).join('') + '</div>';
}

function cardHead(kicker, value, unit, chip) {
  return '<div class="ca-card-head"><div><div class="d-card-title">' + kicker + '</div>'
    + (value != null ? '<div class="ca-num ca-num--md">' + value + (unit ? '<small>' + unit + '</small>' : '') + '</div>' : '') + '</div>'
    + (chip || '') + '</div>';
}

function renderOverview(c) {
  const el = document.getElementById('dtab_overview');
  if (c.status === 'pending') {
    el.innerHTML = '<div class="d-card"><p class="ws-empty-note">Nothing to show until ' + escapeHtml(c.clientName) + ' accepts your invite.</p></div>';
    return;
  }
  const d = _clientDetails[c.id];
  const loading = d === undefined;
  const checkIns = d?.checkIns || [];
  const ci = checkIns[0] || c.latestCheckInData || {};
  const bw = d?.bodyweight || [];
  const weeks = d?.weeklyWorkouts || [];
  const rate = c.weeklyWeightChangePercent;
  const days = daysSinceIso(c.lastCheckIn);
  const empty = (text) => '<p class="ws-empty-note">' + (loading ? 'Loading…' : text) + '</p>';
  const avgSessions = weeks.length ? Math.round((weeks.reduce((a, w) => a + w.count, 0) / weeks.length) * 10) / 10 : null;
  const alertTone = c.alertStatus === 'action' ? 'red' : 'brass';

  let weightCard = cardHead('Bodyweight trend') + empty('Not enough weigh-ins shared for a trend.');
  if (bw.length >= 2) {
    const first = bw[0], last = bw[bw.length - 1];
    const wk = Math.max(1, Math.round((Date.parse(last.date) - Date.parse(first.date)) / 604800000));
    weightCard = cardHead('Bodyweight trend', last.weight, 'kg',
      '<span class="ca-chip">' + signed(last.weight - first.weight, 1) + ' kg · ' + wk + ' wk</span>') + weightChart(bw);
  }

  // New photos / a reply on a check-in: a chip that opens the Check-in tab.
  const review = photoReview(c);
  const toCheckIn = 'switchDetailTab(\'checkin\')';
  const reviewBar = review.newPhotos.length || review.replies.length
    ? '<div class="ca-review-bar">'
      + (review.newPhotos.length ? '<button type="button" class="ca-chip ca-chip--green ca-chip--btn" onclick="' + toCheckIn + '">' + ic('camera') + ' New photos · '
        + escapeHtml(shortDate(review.newPhotos[0])) + (review.newPhotos.length > 1 ? ' +' + (review.newPhotos.length - 1) : '') + '</button>' : '')
      + (review.replies.length ? '<button type="button" class="ca-chip ca-chip--brass ca-chip--btn" onclick="' + toCheckIn + '">' + ic('message') + ' Replied on '
        + escapeHtml(shortDate(review.replies[0])) + '</button>' : '')
      + '</div>'
    : '';

  const seatCard = window.ClientProSeats ? window.ClientProSeats.toggleHtml(c, _clientProSeats) : '';
  el.innerHTML = seatCard + reviewBar
    + '<div class="ca-tiles">'
    + bigTile({ label: 'Bodyweight', value: c.currentBodyweight ?? '—', unit: c.currentBodyweight != null ? 'kg' : '', icon: 'scale',
      sub: rate != null ? signed(rate, 2) + '% per week' : 'No rate yet' })
    + bigTile({ label: 'Compliance', value: c.compliancePercent ?? '—', unit: c.compliancePercent != null ? '%' : '', icon: 'target',
      meterPct: c.compliancePercent, meterTone: complianceTone(c.compliancePercent),
      sub: c.compliancePercent != null ? 'Sessions vs. planned days' : 'No program running' })
    + bigTile({ label: 'Sessions this week', value: c.workoutsLoggedThisWeek ?? '—', icon: 'dumbbell',
      sub: avgSessions != null ? avgSessions + ' a week on average' : (loading ? 'Loading…' : 'No workouts shared') })
    + bigTile({ label: 'Last check-in', value: days === null ? '—' : days, unit: days === null ? '' : 'd ago', icon: 'calendar',
      tone: days !== null && days >= 7 ? 'brass' : '', sub: ci.date ? shortDate(ci.date) : 'None shared yet' })
    + '</div>'
    + '<div class="ov-grid">'
    // Program and nutrition at a glance, for running a check-in from here
    // (coach/client-overview-cards.js).
    + (window.ClientOverviewCards
      ? window.ClientOverviewCards.programCard(c) + '<div id="ovNutritionHost">' + window.ClientOverviewCards.nutritionCard(c) + '</div>'
      : '')
    // Your private notes on this check-in (coach/checkin-records.js).
    + (window.ClientCheckInRecords ? '<div id="ovRecordHost"></div>' : '')
    + '<div class="d-card d-card--wide">' + weightCard + '</div>'
    + '<div class="d-card">' + cardHead('Alerts', (c.alerts || []).length ? c.alerts.length : null)
    + ((c.alerts || []).length
      ? c.alerts.map(a => '<div class="ca-alert"><span class="ca-well ca-well--' + alertTone + '">' + ic('alertTriangle') + '</span>'
        + '<span class="ca-alert-text"><strong>' + escapeHtml(a.label) + '</strong><span>' + escapeHtml(a.reason) + '</span></span></div>').join('')
      : '<div class="ca-alert"><span class="ca-well">' + ic('check') + '</span><span class="ca-alert-text"><strong>'
        + (c.lastSharedAt ? 'On track' : 'Nothing shared yet') + '</strong><span>'
        + (c.lastSharedAt ? 'No alerts right now.' : 'It appears after the client next opens the app.') + '</span></span></div>')
    + '</div>'
    + '<div class="d-card">' + cardHead('Sessions per week', avgSessions, avgSessions != null ? 'avg' : '')
    + (weeks.length ? weekBars(weeks) + '<p class="ws-empty-note">Last ' + weeks.length + ' weeks' + (c.activeProgramName ? ' · following ' + escapeHtml(c.activeProgramName) : '') + '</p>'
      : empty('No workouts shared yet.'))
    + '</div>'
    // Session length vs. target and sets per muscle (coach/time-efficiency.js).
    + (window.CoachTimeEfficiency ? '<div class="d-card">' + window.CoachTimeEfficiency.sessionTimeCard(d || {}, { loading, cardHead }) + '</div>' : '')
    + '<div class="d-card">' + cardHead('Latest check-in', null, null, ci.date ? '<span class="ca-chip">' + escapeHtml(shortDate(ci.date)) + '</span>' : '')
    + (ci.date ? scoreRows(ci, checkIns[1]) : empty('No check-ins shared yet.'))
    + '</div>'
    + '<div class="d-card d-card--wide ca-ai">' + cardHead('AI coach')
    + '<div class="ca-actions">'
    + '<button class="bulk-action-btn" onclick="aiAnalyse()"' + (ci.date ? '' : ' disabled title="Needs a shared check-in"') + '>' + ic('brain') + ' Analyse check-in</button>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="aiDraft()">' + ic('pencil') + ' Draft message</button>'
    + '</div><div id="aiResultBox" style="margin-top:10px;"></div></div>'
    + '</div>';
  if (window.ClientCheckInRecords) window.ClientCheckInRecords.mount(document.getElementById('ovRecordHost'), c);
}

function scoreRows(ci, prev) {
  return [['Sleep', 'sleep'], ['Energy', 'energy'], ['Stress', 'stress', true], ['Hunger', 'hunger'], ['Training', 'trainingPerformance'], ['Cardio', 'cardioAdherence']]
    .filter(([, k]) => ci[k] != null)
    .map(([label, k, inverse]) => scoreBar(label, ci[k], 10, inverse, prev ? prev[k] : null))
    .join('');
}

// ── Detail: Check-In ──────────────────────────────────────────

function renderCheckIn(c) {
  const el = document.getElementById('dtab_checkin');
  const d = _clientDetails[c.id];
  const list = checkInEntries(d);
  if (c.status === 'pending' || !list.length) {
    el.innerHTML = (c.status === 'pending' ? '' : checkInSettingsCard(c) + addPhotosBar(c))
      + '<div class="d-card"><p class="ws-empty-note" style="text-align:center;padding:24px 0;">'
      + (d === undefined && c.status !== 'pending' ? 'Loading…' : 'No check-ins shared yet.') + '</p></div>';
    return;
  }
  // Progress photos come with a check-in once the client switched on photo
  // sharing in the app (front/side/back plus any posing photos they added).
  // The strip and the comment thread load when the card scrolls into view.
  const sharesPhotos = c.sharing ? c.sharing.photos === true : null;
  const review = photoReview(c);
  const reviewed = c.reviewedCheckInDate || '';
  const checkIns = list.filter(e => !e.photoOnly);
  el.innerHTML = checkInSettingsCard(c) + addPhotosBar(c) + quickAdjustCheckInCard(c) + (sharesPhotos === false && !list.some(ci => ci.photoCount)
    ? '<p class="ws-empty-note ci-photo-off">' + ic('camera') + ' ' + escapeHtml(c.clientName || 'This client') + ' hasn\'t switched on photo sharing, so check-ins arrive without photos. You can add photos yourself.</p>' : '')
    + '<div class="ov-grid">' + list.map((ci, i) => {
      const prev = list.slice(i + 1).find(p => p.photoCount || p.coachPhotoCount);
      const total = (ci.photoCount || 0) + (ci.coachPhotoCount || 0);
      // A date with only photos you added: no scores, review or thread.
      if (ci.photoOnly) {
        return '<div class="d-card ci-card' + (i === 0 ? ' d-card--wide' : '') + '" data-ci-card="' + escapeHtml(ci.date) + '"'
          + (prev ? ' data-ci-prev="' + escapeHtml(prev.date) + '"' : '') + '>'
          + cardHead('Progress photos', null, null, '<span class="ci-card-chips"><span class="ca-chip">' + escapeHtml(shortDate(ci.date) || ci.date) + '</span></span>')
          + '<p class="ws-empty-note">Added by you. Only you can see these.</p>'
          + photoStrip(ci.date, total) + addPhotosButton(c.id, ci.date)
          + '</div>';
      }
      // The newest shared check-in (photo-only dates don't count) gets the
      // wide card and the review button; scores compare with the one before.
      const ri = checkIns.indexOf(ci);
      const latest = ri === 0;
      const flags = (review.newPhotos.includes(ci.date) ? '<span class="ca-chip ca-chip--green ci-flag">New photos</span>' : '')
        + (review.replies.includes(ci.date) ? '<span class="ca-chip ca-chip--brass ci-flag">Client replied</span>' : '');
      return '<div class="d-card ci-card' + (latest ? ' d-card--wide' : '') + '" data-ci-card="' + escapeHtml(ci.date) + '"'
        + (prev ? ' data-ci-prev="' + escapeHtml(prev.date) + '"' : '') + '>'
        + cardHead(latest ? 'Latest check-in' : 'Check-in', null, null,
          '<span class="ci-card-chips">' + flags + '<span class="ca-chip' + (latest ? ' ca-chip--green' : '') + '">' + escapeHtml(shortDate(ci.date) || ci.date) + (ci.bodyweight ? ' · ' + ci.bodyweight + ' kg' : '') + '</span></span>')
        + scoreRows(ci, checkIns[ri + 1])
        + (ci.summary ? '<p class="ws-empty-note">' + escapeHtml(ci.summary) + '</p>' : '')
        + (ci.notes ? '<p class="checkin-client-quote">&ldquo;' + escapeHtml(ci.notes) + '&rdquo;</p>' : '')
        + (ci.answers || []).map(x => '<div class="ci-answer"><span class="ci-answer-q">' + escapeHtml(x.q) + '</span><span class="ci-answer-a">' + escapeHtml(x.a) + '</span></div>').join('')
        + checkInDetailBlock(ci.detail, latest)
        + (latest ? '<div class="ci-review-row">' + (ci.date > reviewed
          ? '<button class="bulk-action-btn" onclick="markCheckInReviewed(\'' + escapeHtml(c.id) + '\', \'' + escapeHtml(ci.date) + '\')">' + ic('check') + ' Mark reviewed</button>'
          : '<span class="ca-chip ca-chip--green">' + ic('check') + ' Reviewed</span>') + '</div>' : '')
        + photoStrip(ci.date, total) + addPhotosButton(c.id, ci.date)
        + '<div class="ci-thread" data-ci-thread="' + escapeHtml(ci.date) + '"><span class="ws-empty-note">Loading comments…</span></div>'
        + '</div>';
    }).join('') + '</div>';
  watchCheckInCards(c.id, el);
  mountQuickAdjust(c, 'qaCheckinArea', checkIns[0] && checkIns[0].detail);
}

// ── Quick adjust (coach/quick-adjust.js) ──────────────────────────────────
// The phone app's Quick adjust for the client's assigned program, on the
// Program tab and above the check-ins (with suggestions from the latest
// check-in's soreness and workload answers). Saves the library program, so
// every client on it gets the change as an update.
function quickAdjustCheckInCard(c) {
  const current = (_programs || []).find(p => p.id === c.currentProgramId);
  if (!current || !window.CoachQuickAdjust) return '';
  return '<details class="d-card qa-card" open><summary class="d-card-title">Adjust ' + escapeHtml(current.name || 'program') + '</summary>'
    + '<div id="qaCheckinArea"></div></details>';
}

// Where the client is in one of your programs, or null when they aren't
// following it: { program (v2), name, startDate, weekdays, locate(Date) }.
function clientProgramContext(c, program) {
  const PT = window.ProgramTimeline;
  const M = window.ProgramModel;
  if (!PT || !M || !program || !c.activeProgramStartDate) return null;
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const shared = String(c.activeProgramId || '');
  if (!shared || !(shared === c.currentProgramId || shared.endsWith('-' + slug(c.currentProgramId)))) return null;
  const v2 = M.readProgram(program);
  if (!v2) return null;
  const schedule = c.programSchedule && (!c.programSchedule.programId || c.programSchedule.programId === c.currentProgramId) ? c.programSchedule : null;
  const library = M.toLibrary(v2);
  const weekdays = M.stats(v2).weekdays;
  return {
    program: v2, name: program.name || v2.name, startDate: c.activeProgramStartDate, weekdays,
    locate: today => PT.locate({ program: library, weekCount: v2.weeks.length, schedule, startDate: c.activeProgramStartDate, weekdays, today }),
  };
}

// The program week the client is in today, when they follow this program.
function clientProgramWeek(c, program) {
  const ctx = clientProgramContext(c, program);
  if (!ctx) return 1;
  try {
    const at = ctx.locate(new Date());
    if (!at || at.before) return 1;
    if (at.finished) return ctx.program.weeks.length;
    let w = at.programWeek;
    for (let i = at.slotIndex; !w && i >= 0; i--) w = at.slots[i] && at.slots[i].week;
    return w || 1;
  } catch {
    return 1;
  }
}

function mountQuickAdjust(c, hostId, detail) {
  const host = document.getElementById(hostId);
  const current = (_programs || []).find(p => p.id === c.currentProgramId);
  if (!host || !current || !window.CoachQuickAdjust) return;
  const QA = window.CoachQuickAdjust;
  const week = clientProgramWeek(c, current);
  const save = async v2 => {
    await saveCoachProgram(current.id, Object.assign({}, v2, { name: current.name || v2.name }));
  };
  QA.mount(host, {
    program: current,
    currentWeek: week,
    sharedWith: _clients.filter(x => x.id !== c.id && x.currentProgramId === c.currentProgramId).map(x => x.clientName || x.username),
    suggestions: detail ? QA.suggest(window.checkInDetail ? window.checkInDetail.cleanDetail(detail) : detail, current, { from: week }) : [],
    onApply: save,
    onUndo: save,
  });
}

// The detailed answers on a check-in (src/js/checkin-detail.js): flags to
// look at first, then every answer by section. Open on the latest check-in.
function checkInDetailBlock(detail, open) {
  const api = window.checkInDetail;
  const d = api && api.cleanDetail(detail);
  if (!d) return '';
  const t = d.training || {}, n = d.nutrition || {}, l = d.lifestyle || {};
  const row = (q, a) => a == null || a === '' ? '' : '<div class="ci-answer"><span class="ci-answer-q">' + escapeHtml(q) + '</span><span class="ci-answer-a">' + escapeHtml(String(a)) + '</span></div>';
  const tone = { none: '', day: 'ca-chip--green', justInTime: 'ca-chip--brass', stillSore: 'ca-chip--red',
    easy: 'ca-chip--brass', good: 'ca-chip--green', limit: 'ca-chip--green', tooMuch: 'ca-chip--red' };
  const chip = (label, value, list) => '<span class="ca-chip ' + (tone[value] || '') + '">' + escapeHtml(label) + ': ' + escapeHtml(api.labelOf(list, value)) + '</span>';
  const head = h => '<div class="ci-detail-head">' + escapeHtml(h) + '</div>';
  const flags = api.detailFlags(d);
  const warns = flags.filter(f => f.level === 'warn').length;
  const training = (t.programWeek ? row('Week / day', t.programWeek) : '')
    + (t.recovery ? '<div class="ci-detail-chips">' + api.MUSCLES.filter(([k]) => t.recovery[k]).map(([k, label]) => chip(label, t.recovery[k], api.RECOVERY)).join('') + '</div>' : '')
    + (t.workload ? '<div class="ci-detail-chips">' + t.workload.map(w => chip(w.day, w.rating, api.WORKLOAD)).join('') + '</div>' : '')
    + row('Workload & soreness', t.workloadNotes) + row('Joint pain', t.jointPain) + row('Performance', t.performance)
    + row('Pumps', t.pump != null ? t.pump + '/5' + (t.pumpNotes ? ' · ' + t.pumpNotes : '') : t.pumpNotes)
    + row('Cardio / steps', t.cardioAdherence != null ? t.cardioAdherence + '/5' + (t.cardioNotes ? ' · ' + t.cardioNotes : '') : t.cardioNotes);
  const nutrition = (n.ratings ? row('Ratings (5 = easy)', api.NUTRITION.filter(([k]) => n.ratings[k] != null).map(([k, label]) => label + ' ' + n.ratings[k]).join(' · ')) : '')
    + row('Off-plan meals', n.offPlanMeals) + row('Water target', n.water ? api.labelOf(api.WATER, n.water) : '');
  const lifestyle = row('Physical fatigue', l.physicalFatigue != null ? l.physicalFatigue + '/10' : '')
    + row('Energy in training', l.trainingEnergy != null ? l.trainingEnergy + '/10' : '')
    + row('Low scores', l.markerNotes) + row('Mental struggles', l.mentalStruggles) + row('Sleep insights', l.sleepInsights)
    + row('Caffeine', l.caffeineMg != null ? l.caffeineMg + ' mg/day' : '')
    + row('Supplements', l.supplementAdherence != null ? l.supplementAdherence + '/5' : '')
    + row('Medications', l.medications)
    + row('PEDs on plan', l.peds ? api.labelOf(api.PEDS, l.peds) + (l.pedNotes ? ' · ' + l.pedNotes : '') : l.pedNotes)
    + row('Other feedback', l.otherFeedback);
  return '<details class="ci-detail"' + (open ? ' open' : '') + '><summary>Full check-in'
    + (warns ? ' <span class="ca-chip ca-chip--red">' + warns + ' to look at</span>' : '') + '</summary>'
    + (flags.length ? '<ul class="ci-detail-flags">' + flags.map(f => '<li class="ci-detail-flag ci-detail-flag--' + f.level + '">' + escapeHtml(f.text) + '</li>').join('') + '</ul>' : '')
    + (training ? head('Training') + training : '')
    + (nutrition ? head('Nutrition') + nutrition : '')
    + (lifestyle ? head('Lifestyle & health') + lifestyle : '')
    + '</details>';
}

// Shared check-ins plus dates that only have photos you added, newest
// first. Each entry carries coachPhotoCount (photos you added on that date).
function checkInEntries(d) {
  const counts = d?.coachPhotoCounts || {};
  const list = (d?.checkIns || []).map(ci => ({ ...ci, coachPhotoCount: counts[ci.date] || 0 }));
  const have = new Set(list.map(ci => ci.date));
  for (const [date, n] of Object.entries(counts)) {
    if (!have.has(date) && n > 0) list.push({ date, photoOnly: true, coachPhotoCount: n });
  }
  return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function photoStrip(date, count) {
  if (!count) return '';
  return '<div class="ci-photo-strip" data-ci-photos="' + escapeHtml(date) + '" aria-label="' + count + ' check-in photos">'
    + Array.from({ length: count }, () => '<span class="ci-photo-thumb ci-photo-thumb--skeleton" aria-hidden="true"></span>').join('') + '</div>';
}

function addPhotosButton(clientId, date) {
  return '<div class="ci-add-photos-row"><button type="button" class="bulk-action-btn bulk-action-btn--ghost" onclick="openAddCheckInPhotos(\''
    + escapeHtml(clientId) + '\', \'' + escapeHtml(date) + '\')">' + ic('camera') + ' Add photos</button></div>';
}

// Above the cards: add progress photos on any date (e.g. photos the client
// sent by message, or an in-person check-in).
function addPhotosBar(c) {
  return '<div class="ci-add-photos-bar"><span class="ws-empty-note">Got progress photos another way? Add them to a check-in to track ' + escapeHtml(c.clientName || 'your client') + '\'s progress here.</span>'
    + '<button type="button" class="bulk-action-btn" onclick="openAddCheckInPhotos(\'' + escapeHtml(c.id) + '\', \'\')">' + ic('camera') + ' Add progress photos</button></div>';
}

// ── Adding check-in photos (POST/DELETE /api/coach/clients/:id/checkin-photos/:date) ──
// Photos are shrunk in the browser to a JPEG under the backend's 450 KB cap
// and sent one per request. Only the coach sees them.

const COACH_PHOTO_MAX_BYTES = 440 * 1024;
const COACH_PHOTO_POSES = ['Front', 'Side', 'Back', 'Front double biceps', 'Back double biceps', 'Side chest', 'Abs and thigh', 'Most muscular'];

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    img.src = url;
  });
}

// A JPEG data URL of the image, long edge ≤ 1600 px, under COACH_PHOTO_MAX_BYTES.
async function shrinkPhoto(file) {
  const img = await loadImageFile(file);
  let edge = 1600;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.75, 0.65]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4) <= COACH_PHOTO_MAX_BYTES) return url;
    }
    edge = Math.round(edge * 0.8);
  }
  throw new Error('too_large');
}

function openAddCheckInPhotos(clientId, date) {
  const c = _clients.find(x => x.id === clientId);
  if (!c) return;
  const entries = checkInEntries(_clientDetails[clientId]);
  const today = new Date();
  const todayIso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const items = []; // { file, image (data URL) | null, pose, error }
  document.getElementById('ciAddPhotos')?.remove();
  const box = document.createElement('div');
  box.id = 'ciAddPhotos';
  box.className = 'ci-add-overlay';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'ciAddPhotosTitle');
  box.innerHTML = '<form class="ci-add-dialog">'
    + '<h3 id="ciAddPhotosTitle">Add check-in photos</h3>'
    + '<p class="ws-empty-note">For ' + escapeHtml(c.clientName || 'this client') + '. Only you can see photos you add; they show with the check-in and in Compare.</p>'
    + '<label class="ci-settings-label" for="ciAddDate">Check-in</label>'
    + '<select id="ciAddDate" class="coach-input">'
    + (entries.some(e => e.date === todayIso) ? '' : '<option value="' + todayIso + '">Today (' + escapeHtml(shortDate(todayIso) || todayIso) + ')</option>')
    + entries.map(e => '<option value="' + escapeHtml(e.date) + '">' + escapeHtml(shortDate(e.date) || e.date) + (e.photoOnly ? ' · photos only' : ' · check-in') + '</option>').join('')
    + '<option value="other">Another date…</option></select>'
    + '<input type="date" id="ciAddOtherDate" class="coach-input" max="' + todayIso + '" hidden aria-label="Photo date">'
    + '<label class="ci-add-drop" tabindex="0"><input type="file" id="ciAddFiles" accept="image/jpeg,image/png,image/webp" multiple hidden>'
    + ic('camera') + '<span>Choose photos or drop them here</span><small>JPEG, PNG or WebP · up to 10 per check-in</small></label>'
    + '<div class="ci-add-list" id="ciAddList"></div>'
    + '<datalist id="ciPoseList">' + COACH_PHOTO_POSES.map(p => '<option value="' + escapeHtml(p) + '">').join('') + '</datalist>'
    + '<div class="ci-compose-row"><span class="ci-compose-status" id="ciAddStatus"></span>'
    + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-ci-add="cancel">Cancel</button>'
    + '<button type="submit" class="bulk-action-btn" id="ciAddSave" disabled>Add photos</button></div>'
    + '</form>';
  document.body.appendChild(box);

  const q = id => box.querySelector('#' + id);
  const dateSel = q('ciAddDate');
  if (date && [...dateSel.options].some(o => o.value === date)) dateSel.value = date;
  dateSel.onchange = () => { q('ciAddOtherDate').hidden = dateSel.value !== 'other'; };
  const status = (text, isError) => { q('ciAddStatus').textContent = text || ''; q('ciAddStatus').classList.toggle('is-error', !!isError); };
  const paint = () => {
    q('ciAddList').innerHTML = items.map((it, i) => '<div class="ci-add-item">'
      + (it.image ? '<img src="' + escapeHtml(it.image) + '" alt="">' : '<span class="ci-add-item-ph">' + (it.error ? '!' : '…') + '</span>')
      + '<div class="ci-add-item-body"><span class="ci-add-item-name">' + escapeHtml(it.file.name) + '</span>'
      + (it.error ? '<span class="ci-compose-status is-error">' + escapeHtml(it.error) + '</span>'
        : '<input class="coach-input" list="ciPoseList" maxlength="60" placeholder="Pose (optional), e.g. Front" data-pose="' + i + '" value="' + escapeHtml(it.pose) + '">')
      + '</div><button type="button" class="ci-add-item-x" data-remove="' + i + '" aria-label="Remove ' + escapeHtml(it.file.name) + '">&times;</button></div>').join('');
    q('ciAddSave').disabled = !items.some(it => it.image);
  };
  const addFiles = async files => {
    const list = [...files].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (items.length + list.length > 10) status('Up to 10 photos at a time.', true);
    for (const file of list.slice(0, Math.max(0, 10 - items.length))) {
      const it = { file, image: null, pose: guessPose(file.name), error: '' };
      items.push(it);
      paint();
      try { it.image = await shrinkPhoto(file); } catch (err) {
        it.error = err.message === 'too_large' ? 'This photo is too large.' : 'This file can\'t be read. Use JPEG, PNG or WebP.';
      }
      if (box.isConnected) paint();
    }
  };
  const shut = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = e => { if (e.key === 'Escape') shut(); };
  document.addEventListener('keydown', onKey);
  q('ciAddFiles').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  const drop = box.querySelector('.ci-add-drop');
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); q('ciAddFiles').click(); } };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('is-over'); };
  drop.ondragleave = () => drop.classList.remove('is-over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('is-over'); addFiles(e.dataTransfer.files); };
  box.addEventListener('input', e => { const i = e.target.dataset.pose; if (i != null && items[i]) items[i].pose = e.target.value; });
  box.addEventListener('click', e => {
    if (e.target === box || e.target.closest('[data-ci-add="cancel"]')) { shut(); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm) { items.splice(Number(rm.dataset.remove), 1); paint(); }
  });
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const target = dateSel.value === 'other' ? q('ciAddOtherDate').value : dateSel.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(target || '')) { status('Pick a date.', true); return; }
    const ready = items.filter(it => it.image);
    q('ciAddSave').disabled = true;
    let sent = 0;
    try {
      for (const it of ready) {
        status('Uploading ' + (sent + 1) + ' of ' + ready.length + '…');
        const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkin-photos/' + encodeURIComponent(target), {
          method: 'POST', headers: authHeaders(), body: JSON.stringify({ image: it.image, pose: it.pose.trim() }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Upload failed.');
        sent += 1;
        items.splice(items.indexOf(it), 1);
      }
    } catch (err) {
      status((sent ? sent + ' added. ' : '') + (err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message), true);
      paint();
    }
    if (sent) await refreshCheckInPhotos(clientId, target);
    // Done once nothing uploadable is left (unreadable files don't hold it open).
    if (!items.some(it => it.image) && box.isConnected) shut();
  };
}

// "IMG_front.jpg" → "Front", so the Compare view can pair poses.
function guessPose(name) {
  const n = String(name || '').toLowerCase();
  return COACH_PHOTO_POSES.slice().reverse().find(p => n.includes(p.toLowerCase())) || '';
}

// After adding or removing photos: drop the cached photos for that date and
// reload the client's counts.
async function refreshCheckInPhotos(clientId, date) {
  delete _checkInPhotos[clientId + '|' + date];
  await loadClientDetail(clientId);
  const c = _clients.find(x => x.id === clientId);
  if (c && _selectedClientId === clientId) renderCheckIn(c);
}

async function removeCoachPhoto(clientId, date, photoId) {
  if (!confirm('Remove this photo? This can\'t be undone.')) return false;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkin-photos/' + encodeURIComponent(date) + '/' + encodeURIComponent(photoId), { method: 'DELETE', headers: authHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not remove the photo.');
  } catch (err) {
    alert(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
    return false;
  }
  await refreshCheckInPhotos(clientId, date);
  return true;
}

// What the coach still has to look at, from the roster row: check-ins with
// photos and no comment from the coach yet, and threads where the client
// wrote last. Dates are YYYY-MM-DD, newest first.
function photoReview(c) {
  const commented = new Set(c.coachCommentDates || []);
  return {
    newPhotos: (c.photoDates || []).filter(d => !commented.has(d)),
    replies: c.awaitingReplyDates || [],
  };
}

// Photos and comments for a card load when it nears the viewport.
let _ciObserver = null;
function watchCheckInCards(clientId, root) {
  if (_ciObserver) _ciObserver.disconnect();
  const load = card => {
    const strip = card.querySelector('[data-ci-photos]');
    if (strip) loadCheckInPhotos(clientId, strip);
    const thread = card.querySelector('[data-ci-thread]');
    if (thread) loadThread(clientId, thread);
  };
  const cards = root.querySelectorAll('[data-ci-card]');
  if (!('IntersectionObserver' in window)) { cards.forEach(load); return; }
  _ciObserver = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    _ciObserver.unobserve(e.target);
    load(e.target);
  }), { rootMargin: '400px 0px' });
  cards.forEach(card => _ciObserver.observe(card));
}

// Check-in photos: GET /api/coach/clients/:id/checkin-photos/:date, cached
// per client and date while the portal is open. The response holds the
// images; they're never put in a URL.
const _checkInPhotos = {};

function fetchCheckInPhotos(clientId, date) {
  const key = clientId + '|' + date;
  if (!_checkInPhotos[key]) {
    _checkInPhotos[key] = coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkin-photos/' + encodeURIComponent(date), { headers: authHeaders() })
      .then(res => res.json().then(data => {
        if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
        // The client's photos first (comments pin to their index), then the
        // ones you added (addedBy: 'coach').
        return [...(data.photos || []), ...(data.coachPhotos || []).map(p => ({ ...p, addedBy: 'coach' }))];
      }))
      .catch(err => { delete _checkInPhotos[key]; throw err; });
  }
  return _checkInPhotos[key];
}

function photoName(p, i) {
  return p && p.pose ? p.pose : 'Photo ' + (i + 1);
}

async function loadCheckInPhotos(clientId, strip) {
  const date = strip.dataset.ciPhotos;
  const card = strip.closest('[data-ci-card]');
  try {
    const photos = await fetchCheckInPhotos(clientId, date);
    if (!strip.isConnected) return;
    if (!photos.length) { strip.innerHTML = '<span class="ws-empty-note">Photos are no longer shared.</span>'; return; }
    strip.innerHTML = photos.map((p, i) =>
      '<button type="button" class="ci-photo-thumb" data-photo="' + i + '" aria-label="Open ' + escapeHtml(photoName(p, i)) + (p.addedBy === 'coach' ? ' (added by you)' : '') + '">'
      + '<img src="' + escapeHtml(p.image) + '" alt="" loading="lazy">'
      + (p.addedBy === 'coach' ? '<em class="ci-photo-mine">You</em>' : '')
      + (p.pose ? '<span>' + escapeHtml(p.pose) + '</span>' : '') + '</button>').join('');
    strip.onclick = e => {
      const btn = e.target.closest('[data-photo]');
      if (btn) openCheckInPhoto(photos, Number(btn.dataset.photo), date, { clientId, prevDate: card?.dataset.ciPrev || '', canComment: !!card?.querySelector('[data-ci-thread]') });
    };
    // The composer can pin a comment to one of these photos.
    const pin = card?.querySelector('[data-ci-pin]');
    if (pin) fillPinSelect(pin, photos);
  } catch {
    if (strip.isConnected) strip.innerHTML = '<span class="ws-empty-note">Photos could not be loaded.</span>';
  }
}

function fillPinSelect(select, photos) {
  const keep = select.value;
  // Only the client's own photos: they can't see the ones you added.
  photos = photos.filter(p => p.addedBy !== 'coach');
  select.innerHTML = '<option value="">Whole check-in</option>'
    + photos.map((p, i) => '<option value="' + i + '">' + escapeHtml(photoName(p, i)) + ' photo</option>').join('');
  select.hidden = false;
  if (keep !== '' && Number(keep) < photos.length) select.value = keep;
}

// The previous check-in's photo to compare with: same pose label, else the
// same position.
function matchingPhoto(prevPhotos, photo, i) {
  if (!prevPhotos || !prevPhotos.length) return null;
  const pose = String(photo?.pose || '').trim().toLowerCase();
  return (pose && prevPhotos.find(p => String(p.pose || '').trim().toLowerCase() === pose)) || prevPhotos[i] || null;
}

function openCheckInPhoto(photos, start, date, ctx = {}) {
  let i = start;
  let compare = false;
  let prevPhotos = null;
  const box = document.createElement('div');
  box.className = 'ci-photo-viewer';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.innerHTML = '<div class="ci-photo-viewer-stage">'
    + '<figure class="ci-photo-fig" data-v="prevfig" hidden><img alt="" data-v="previmg"><figcaption data-v="prevcap"></figcaption></figure>'
    + '<figure class="ci-photo-fig"><img alt="" data-v="img"><figcaption data-v="cap"></figcaption></figure></div>'
    + '<div class="ci-photo-viewer-bar">'
    + '<button type="button" data-v="prev" aria-label="Previous photo">&lsaquo;</button>'
    + '<span data-v="label"></span>'
    + '<button type="button" data-v="next" aria-label="Next photo">&rsaquo;</button>'
    + (ctx.prevDate ? '<button type="button" class="ci-photo-viewer-pill" data-v="compare" aria-pressed="false">Compare with ' + escapeHtml(shortDate(ctx.prevDate) || ctx.prevDate) + '</button>' : '')
    + (ctx.clientId ? '<button type="button" class="ci-photo-viewer-pill" data-v="comment">Comment on this photo</button>' : '')
    + (ctx.clientId ? '<button type="button" class="ci-photo-viewer-pill" data-v="remove">Remove photo</button>' : '')
    + '</div>'
    + '<button type="button" class="ci-photo-viewer-close" data-v="close" aria-label="Close">&times;</button>';
  const q = sel => box.querySelector('[data-v="' + sel + '"]');
  const show = () => {
    const p = photos[i];
    q('img').src = p.image;
    q('cap').textContent = compare ? (shortDate(date) || date) + ' · ' + photoName(p, i) : '';
    q('label').textContent = (shortDate(date) || date) + ' · ' + (i + 1) + ' / ' + photos.length + (p.pose ? ' · ' + p.pose : '') + (p.addedBy === 'coach' ? ' · added by you' : '');
    // Comments go to the client, so only on their own photos; only the
    // photos you added can be removed here.
    if (q('comment')) q('comment').hidden = p.addedBy === 'coach' || ctx.canComment === false;
    if (q('remove')) q('remove').hidden = p.addedBy !== 'coach';
    const fig = q('prevfig');
    fig.hidden = !compare;
    box.classList.toggle('is-compare', compare);
    if (compare) {
      const old = matchingPhoto(prevPhotos, p, i);
      q('previmg').src = old ? old.image : '';
      q('previmg').style.visibility = old ? '' : 'hidden';
      q('prevcap').textContent = old ? (shortDate(ctx.prevDate) || ctx.prevDate) + ' · ' + photoName(old, prevPhotos.indexOf(old)) : (prevPhotos ? 'No matching photo' : 'Loading…');
    }
  };
  const step = d => { i = (i + d + photos.length) % photos.length; show(); };
  const shut = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = e => {
    if (e.key === 'Escape') shut();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  };
  box.addEventListener('click', async e => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (v === 'prev') step(-1);
    else if (v === 'next') step(1);
    else if (v === 'compare') {
      compare = !compare;
      e.target.closest('[data-v]').setAttribute('aria-pressed', String(compare));
      show();
      if (compare && !prevPhotos) {
        try { prevPhotos = await fetchCheckInPhotos(ctx.clientId, ctx.prevDate); } catch { prevPhotos = []; }
        if (box.isConnected) show();
      }
    } else if (v === 'comment') {
      shut();
      focusComposer(date, i);
    } else if (v === 'remove') {
      const p = photos[i];
      if (p?.addedBy === 'coach' && p.id && await removeCoachPhoto(ctx.clientId, date, p.id)) shut();
    } else if (v === 'close' || e.target === box) shut();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
  show();
}

// ── Check-in comments ────────────────────────────────────────────
// GET/POST /api/coach/clients/:id/checkins/:date/comments. The client is
// notified of each comment and can reply from the app; their replies show
// here and flag the client on Today.

const _threads = {};

async function loadThread(clientId, slot, force) {
  const date = slot.dataset.ciThread;
  const key = clientId + '|' + date;
  try {
    if (force || !_threads[key]) {
      const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkins/' + encodeURIComponent(date) + '/comments', { headers: authHeaders() });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
      _threads[key] = data.comments || [];
    }
    if (slot.isConnected) renderThread(clientId, slot, _threads[key]);
  } catch {
    if (slot.isConnected) slot.innerHTML = '<span class="ws-empty-note">Comments could not be loaded.</span>';
  }
}

function commentTime(iso) {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function renderThread(clientId, slot, comments) {
  const date = slot.dataset.ciThread;
  const client = _clients.find(x => x.id === clientId) || {};
  const card = slot.closest('[data-ci-card]');
  const strip = card?.querySelector('[data-ci-photos]');
  slot.innerHTML = '<div class="ci-thread-head"><span class="d-card-title">Comments</span>'
    + (comments.length ? '<span class="ca-chip">' + comments.length + '</span>' : '') + '</div>'
    + (comments.length
      ? '<div class="ci-msgs">' + comments.map(m => '<div class="ci-msg ci-msg--' + (m.author === 'coach' ? 'coach' : 'client') + '">'
        + '<div class="ci-msg-meta"><b>' + (m.author === 'coach' ? 'You' : escapeHtml(client.clientName || m.authorName || 'Client')) + '</b>'
        + (Number.isInteger(m.photoIndex) ? '<button type="button" class="ca-chip ci-msg-pin" data-ci-open-photo="' + m.photoIndex + '">' + ic('camera') + ' ' + escapeHtml(m.photoLabel || 'Photo ' + (m.photoIndex + 1)) + '</button>' : '')
        + '<span>' + escapeHtml(commentTime(m.createdAt)) + '</span></div>'
        + '<div class="ci-msg-text">' + escapeHtml(m.text) + '</div></div>').join('') + '</div>'
      : '<p class="ws-empty-note">No comments yet. ' + escapeHtml(client.clientName || 'Your client') + ' gets a notification when you write one and can reply in the app.</p>')
    + '<form class="ci-compose" data-ci-compose="' + escapeHtml(date) + '">'
    + '<textarea class="d-input ci-compose-input" rows="2" maxlength="1000" placeholder="Comment on this check-in…" aria-label="Comment on the check-in of ' + escapeHtml(shortDate(date) || date) + '"></textarea>'
    + '<div class="ci-compose-row">'
    + '<label class="ci-compose-pin"><span>On</span><select class="d-input" data-ci-pin hidden aria-label="Pin the comment to a photo"><option value="">Whole check-in</option></select></label>'
    + '<button type="submit" class="bulk-action-btn">' + ic('send') + ' Send</button></div></form>';
  // Photos already loaded for this card fill the pin list straight away.
  const cached = _checkInPhotos[clientId + '|' + date];
  if (strip && cached) cached.then(photos => { const pin = slot.querySelector('[data-ci-pin]'); if (pin && photos.length) fillPinSelect(pin, photos); }).catch(() => {});
  slot.onsubmit = e => { e.preventDefault(); sendComment(clientId, slot); };
  slot.onclick = e => {
    const chip = e.target.closest('[data-ci-open-photo]');
    if (!chip || !cached) return;
    cached.then(photos => {
      const idx = Number(chip.dataset.ciOpenPhoto);
      if (photos[idx]) openCheckInPhoto(photos, idx, date, { clientId, prevDate: card?.dataset.ciPrev || '' });
    }).catch(() => {});
  };
}

function focusComposer(date, photoIndex) {
  const slot = document.querySelector('#dtab_checkin [data-ci-thread="' + CSS.escape(date) + '"]');
  if (!slot) return;
  const pin = slot.querySelector('[data-ci-pin]');
  if (pin && photoIndex != null && pin.querySelector('option[value="' + photoIndex + '"]')) pin.value = String(photoIndex);
  slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
  slot.querySelector('textarea')?.focus();
}

async function sendComment(clientId, slot) {
  const date = slot.dataset.ciThread;
  const form = slot.querySelector('[data-ci-compose]');
  const input = form.querySelector('textarea');
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  const btn = form.querySelector('[type="submit"]');
  const pin = form.querySelector('[data-ci-pin]');
  const body = { text };
  if (pin && !pin.hidden && pin.value !== '') body.photoIndex = Number(pin.value);
  btn.disabled = true;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkins/' + encodeURIComponent(date) + '/comments', {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
    const key = clientId + '|' + date;
    _threads[key] = [...(_threads[key] || []), data.comment];
    // The roster row's flags change too: this date is now commented on.
    const c = _clients.find(x => x.id === clientId);
    if (c) {
      c.coachCommentDates = [date, ...(c.coachCommentDates || []).filter(x => x !== date)];
      c.awaitingReplyDates = (c.awaitingReplyDates || []).filter(x => x !== date);
      const chips = slot.closest('[data-ci-card]')?.querySelector('.ci-card-chips');
      chips?.querySelectorAll('.ci-flag').forEach(ch => ch.remove());
      renderWorkspace();
      renderDetailHeader(c);
    }
    renderThread(clientId, slot, _threads[key]);
    composeStatus(slot, 'Sent. ' + (c?.clientName || 'Your client') + ' gets a notification.');
  } catch (err) {
    btn.disabled = false;
    composeStatus(slot, err.message || 'Could not send the comment. Try again.', true);
  }
}

function composeStatus(slot, text, isError) {
  const row = slot.querySelector('.ci-compose-row');
  if (!row) return;
  let el = row.querySelector('.ci-compose-status');
  if (!el) { el = document.createElement('span'); el.className = 'ci-compose-status'; el.setAttribute('role', 'status'); row.insertBefore(el, row.lastElementChild); }
  el.textContent = text;
  el.classList.toggle('is-error', !!isError);
}

// ══════════════════════════════════════════════════════════════
// COACH-4: Program library + assignment, macro targets
// ══════════════════════════════════════════════════════════════
// Programs live on the server (/api/coach/programs), shared with the
// mobile Coach Ops builder. Assigning one sends its full content to the
// client, who gets a Start button in Settings → Your Coach.

let _programs = [];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

async function loadPrograms() {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/programs', { headers: authHeaders() });
    const data = await res.json();
    if (res.ok && data.success) _programs = data.programs || [];
  } catch { /* keep the last list */ }
  return _programs;
}

// Library entry → "X-frame (4 wk · 4 days)". Programs come back from the
// server as pocketcoach.program/2 (src/js/program-model.js).
function programLabel(p) {
  const s = window.ProgramModel.stats(window.ProgramModel.readProgram(p) || { weeks: [] });
  return p.name + ' (' + s.weekCount + ' wk · ' + s.dayCount + ' day' + (s.dayCount === 1 ? '' : 's') + ')';
}

// One week of a program as weekday rows: "Mon · Lower A — Hack squat 2×6–10 · RIR 3 …".
function programWeekPreview(program, week) {
  const M = window.ProgramModel;
  const p = M.readProgram(program);
  if (!p) return '';
  return M.weekDays(p, week).map(d =>
    '<div class="checkin-score-row"><span class="checkin-score-label">' + escapeHtml((d.weekday ? M.WEEKDAYS[d.weekday - 1] : '—') + ' · ' + d.label) + '</span>'
    + '<span class="checkin-score-val" style="text-align:left;flex:1;">' + escapeHtml(d.exercises.map(M.formatRow).join(' · ')) + '</span></div>').join('');
}

function renderProgram(c) {
  const el = document.getElementById('dtab_program');
  if (c.status === 'pending') {
    el.innerHTML = '<div class="d-card"><p class="ws-empty-note">You can assign a program once they accept.</p></div>';
    return;
  }
  const current = _programs.find(p => p.id === c.currentProgramId);
  const options = '<option value="">— Choose a program —</option>' + _programs.map(p =>
    '<option value="' + escapeHtml(p.id) + '"' + (p.id === c.currentProgramId ? ' selected' : '') + '>' + escapeHtml(programLabel(p)) + '</option>'
  ).join('');

  const weeks = current ? window.ProgramModel.stats(window.ProgramModel.readProgram(current) || { weeks: [] }).weekCount : 0;
  const preview = current
    ? (weeks > 1 ? '<p class="ws-empty-note">' + weeks + ' weeks · week 1 shown</p>' : '') + programWeekPreview(current, 1)
    : '<p class="ws-empty-note">' + (c.currentProgram ? escapeHtml(c.currentProgram) + ' (no longer in your library)' : 'No program assigned.') + '</p>';

  el.innerHTML = masterPlanCard(c)
    + '<div class="d-card"><div class="d-card-title">Assign Program</div>'
    + '<select id="coachProgramSelect" class="coach-input">' + options + '</select>'
    + '<textarea id="coachProgramNote" class="coach-input" rows="2" maxlength="500" style="margin-top:8px;" placeholder="Note with this program (optional), e.g. Start with the lower days."></textarea>'
    + '<div class="detail-breadcrumb-actions" style="margin-top:10px;">'
    + '<button class="bulk-action-btn" onclick="assignProgram()">Assign</button>'
    + (c.currentProgramId ? '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="unassignProgram()">Remove</button>' : '')
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="editSelectedProgram()">Edit selected</button>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="chooseProgramFile()">Import file</button>'
    + '<button class="bulk-action-btn bulk-action-btn--brass" onclick="showProgramBuilder()">+ New program</button>'
    + '</div>'
    + '<div id="programBuilderArea" style="margin-top:12px;"></div></div>'
    + '<div class="d-card"><div class="d-card-title">Assigned: ' + escapeHtml(c.currentProgram || 'none') + '</div>' + preview
    + (c.activeProgramName && c.activeProgramName !== c.currentProgram ? '<p class="ws-empty-note">Client is currently following: ' + escapeHtml(c.activeProgramName) + '</p>' : '')
    + '</div>'
    + (current && window.CoachQuickAdjust ? '<div class="d-card"><div class="d-card-title">Quick adjust</div>'
      + '<p class="ws-empty-note">Small changes without opening the builder: sets, weekly volume, effort, a swap, a deload or a week off, from the client’s current week on.</p>'
      + '<div id="qaProgramArea"></div></div>' : '')
    + (current && window.ScheduleEditor ? '<div class="d-card"><div class="d-card-title">Weeks for ' + escapeHtml(c.clientName || 'this client') + '</div>'
      + '<p class="ws-empty-note">Repeat a week or put in a week off for this client only. Dates and the current week follow the start date.</p>'
      + '<div id="scheduleEditorArea"></div></div>' : '')
    + '<div class="d-card"><div class="d-card-title">Technique videos</div><div id="techniqueVideosArea"><p class="ws-empty-note">Loading videos…</p></div></div>';
  initMasterPlan(c);
  if (current) mountScheduleEditor(c, current);
  if (current) mountQuickAdjust(c, 'qaProgramArea');
  loadCoachExerciseVideos().then(renderTechniqueVideos);
}

// This client's repeat / pause weeks and start date (coach/schedule-editor.js).
function mountScheduleEditor(c, program) {
  const area = document.getElementById('scheduleEditorArea');
  if (!area || !window.ScheduleEditor) return;
  const shared = String(c.activeProgramId || '');
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const sameProgram = !!shared && (shared === c.currentProgramId || shared.endsWith('-' + slug(c.currentProgramId)));
  const schedule = c.programSchedule && (!c.programSchedule.programId || c.programSchedule.programId === c.currentProgramId) ? c.programSchedule : null;
  window.ScheduleEditor.mount(area, {
    clientName: c.clientName,
    program,
    schedule,
    clientStart: c.activeProgramStartDate ? { date: c.activeProgramStartDate, sameProgram } : null,
    onSave: async next => {
      if (!(await patchClient(c.id, { programSchedule: next }))) throw new Error('Could not save.');
      c.programSchedule = next ? Object.assign({ programId: c.currentProgramId }, next) : null;
    },
  });
}

// ── Technique videos per exercise (coach/technique-videos.js) ─────────────
// Saved per exercise name with the same endpoints the phone's Coach Ops →
// Videos screen uses, so both stay in step. The list covers every exercise
// in your program library; clients get a ▶ next to the exercise.
window.coachExerciseVideos = [];
let _tvState = { filter: 'missing', message: '', rows: [] };

async function loadCoachExerciseVideos() {
  try {
    const res = await coachFetch(SERVER_URL + '/coach/exercise-videos', { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(data.items)) window.coachExerciseVideos = data.items;
  } catch { /* keep the last list */ }
  return window.coachExerciseVideos;
}

// The builder and the technique-video table each have two homes: inside an
// open client's Program tab, and on the Programs / Videos library pages.
// Returns whichever is on screen and empties the other.
function visibleArea(clientAreaId, libraryAreaId) {
  const inClient = document.getElementById('clientDetail').style.display !== 'none';
  const other = document.getElementById(inClient ? libraryAreaId : clientAreaId);
  if (other) other.innerHTML = '';
  return document.getElementById(inClient ? clientAreaId : libraryAreaId);
}

function renderTechniqueVideos() {
  const area = visibleArea('techniqueVideosArea', 'libTechniqueVideosArea');
  if (!area || !window.TechniqueVideos) return;
  _tvState.rows = window.TechniqueVideos.rows(_programs, window.coachExerciseVideos);
  area.innerHTML = window.TechniqueVideos.html(_tvState.rows, _tvState)
    + '<datalist id="tvExerciseNames">' + _tvState.rows.map(r => '<option value="' + escapeHtml(r.name) + '">').join('') + '</datalist>';
  if (!area.__tvHooked) {
    area.__tvHooked = true;
    area.addEventListener('change', e => {
      if (e.target.matches('[data-tv-filter]')) { _tvState.filter = e.target.checked ? 'all' : 'missing'; _tvState.message = ''; renderTechniqueVideos(); }
    });
    area.addEventListener('click', e => {
      const btn = e.target.closest('[data-tv-act]');
      if (btn) techniqueVideoAction(btn.dataset.tvAct, Number(btn.dataset.tv), area);
    });
  }
}

async function techniqueVideoAction(act, i, area) {
  const row = _tvState.rows[i];
  const say = msg => { _tvState.message = msg; renderTechniqueVideos(); };
  if (act === 'watch' && row) { window.ExerciseVideos.play(row.name, window.coachExerciseVideos); return; }
  let exerciseName, videoUrl, notes;
  if (act === 'add') {
    exerciseName = area.querySelector('.tv-add-name')?.value.trim();
    videoUrl = area.querySelector('.tv-add-url')?.value.trim();
    notes = area.querySelector('.tv-add-cue')?.value.trim();
    if (!exerciseName) { say('Type the exercise name.'); return; }
  } else if (act === 'save' && row) {
    const tr = area.querySelector('tr[data-tv="' + i + '"]');
    exerciseName = row.name;
    videoUrl = tr?.querySelector('.tv-url')?.value.trim();
    notes = tr?.querySelector('.tv-cue')?.value.trim();
  }
  try {
    if (act === 'delete' && row?.own && row.video?.id) {
      if (!confirm('Remove the video for ' + row.name + '? Clients stop seeing it.')) return;
      const res = await coachFetch(SERVER_URL + '/coach/exercise-videos/' + encodeURIComponent(row.video.id), { method: 'DELETE', headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error?.message || 'Could not remove it.');
      await loadCoachExerciseVideos();
      say('Removed the video for ' + row.name + '.');
      return;
    }
    if (act !== 'save' && act !== 'add') return;
    if (!/^https?:\/\//i.test(videoUrl || '')) { say('Paste the full video link (starting with https://).'); return; }
    const res = await coachFetch(SERVER_URL + '/coach/exercise-videos', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ exerciseName, videoUrl, notes: notes || '' }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error?.message || 'Could not save it.');
    await loadCoachExerciseVideos();
    say('Saved. Clients see ▶ next to ' + exerciseName + '.');
  } catch (err) {
    say(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
  }
}

// ── Master plan (generate → preview → draft → approve → publish) ───────────
// The backend generates the plan from one of your intake leads and a package
// (src/plan/generator.js there). Nothing reaches the client until you
// approve AND publish it; the preview below is exactly what they will see,
// plus the rule behind each number and any red flags.
let _planMeta = null;
let _planState = { clientId: null, plan: null };

function nextMondayIso() {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Which intake a client's plan is built from. Leads aren't linked to clients
// when converted, so pick: the lead this client's plan already came from, the
// coach's last pick for this client, then a lead whose email or name matches
// the client. Otherwise nothing is preselected (it used to silently take the
// first lead in the list).
const planLeadKey = clientId => 'coachPlanLead_' + clientId;

function leadMatchesClient(l, c) {
  const norm = s => String(s || '').trim().toLowerCase();
  const email = norm(l.intake?.persoonsgegevens?.email);
  const name = norm(l.naam || l.intake?.persoonsgegevens?.naam);
  return (email && email === norm(c.email)) || (name && name === norm(c.clientName));
}

function defaultLeadFor(c, planLeadId) {
  const exists = id => id && _leads.some(l => l.id === id);
  if (exists(planLeadId)) return planLeadId;
  let saved = null;
  try { saved = localStorage.getItem(planLeadKey(c.id)); } catch { /* storage blocked */ }
  if (exists(saved)) return saved;
  const matches = _leads.filter(l => l.status !== 'dismissed' && leadMatchesClient(l, c));
  return matches.length === 1 ? matches[0].id : '';
}

// An intake that never became a lead (e.g. a ClientIntake export such as
// <client>-intake.json) can be loaded from a file. It's sent with the plan
// request (the plans API takes `intake` instead of `leadId`) and kept in
// memory only: it holds health data, so it isn't written to localStorage.
const INTAKE_FILE = '__file';
const CHOOSE_INTAKE_FILE = '__choose_file';
let _planIntakeFile = null; // { clientId, name, intake, instellingen }

/** A ClientIntake export ({ client: { intake, instellingen } }), { intake, instellingen }, or a bare intake. */
function parseIntakeFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file isn’t JSON. Export the intake from ClientIntake as .json.'); }
  const src = data && data.client && data.client.intake ? data.client : data;
  const intake = src && src.intake ? src.intake : src;
  const p = intake && intake.persoonsgegevens;
  if (!p || typeof p.gewicht !== 'number' || typeof p.vetpercentage !== 'number') {
    throw new Error('No intake found in that file (it needs persoonsgegevens with gewicht and vetpercentage).');
  }
  const instellingen = src && src.instellingen && typeof src.instellingen === 'object' ? src.instellingen : {};
  return { intake, instellingen, naam: p.naam || (src && src.naam) || '' };
}

function leadOptionsHtml(c, selected) {
  const shown = _leads.filter(l => l.status !== 'dismissed' || l.id === selected)
    .sort((a, b) => (leadMatchesClient(b, c) - leadMatchesClient(a, c)) || String(a.naam || '').localeCompare(String(b.naam || '')));
  const file = _planIntakeFile && _planIntakeFile.clientId === c.id ? _planIntakeFile : null;
  return '<option value="">— Choose ' + escapeHtml(c.clientName || 'the client') + '’s intake —</option>'
    + (file ? '<option value="' + INTAKE_FILE + '"' + (selected === INTAKE_FILE ? ' selected' : '') + '>From file: ' + escapeHtml(file.name) + '</option>' : '')
    + shown.map(l => '<option value="' + escapeHtml(l.id) + '"' + (l.id === selected ? ' selected' : '') + '>'
      + escapeHtml(l.naam || 'Unnamed') + (l.intake?.persoonsgegevens?.email ? ' · ' + escapeHtml(l.intake.persoonsgegevens.email) : '')
      + (l.status === 'converted' ? ' (converted)' : '') + '</option>').join('')
    + '<option value="' + CHOOSE_INTAKE_FILE + '">Use intake file (.json)…</option>';
}

function rememberPlanLead(sel) {
  if (sel.value === CHOOSE_INTAKE_FILE) {
    sel.value = _planIntakeFile && _planIntakeFile.clientId === _planState.clientId ? INTAKE_FILE : '';
    chooseIntakeFile();
    return;
  }
  if (sel.value === INTAKE_FILE) return;
  try { if (_planState.clientId) localStorage.setItem(planLeadKey(_planState.clientId), sel.value); } catch { /* storage blocked */ }
}

function chooseIntakeFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const parsed = parseIntakeFile(await file.text());
      _planIntakeFile = { clientId: _planState.clientId, name: parsed.naam ? parsed.naam + ' (' + file.name + ')' : file.name, intake: parsed.intake, instellingen: parsed.instellingen };
      const client = _clients.find(x => x.id === _planState.clientId);
      const sel = document.getElementById('planLead');
      if (sel && client) sel.innerHTML = leadOptionsHtml(client, INTAKE_FILE);
      planMsg('Intake loaded from ' + file.name + '. Preview or Save as draft builds the plan from it.');
    } catch (err) {
      planMsg(err.message);
    }
  });
  input.click();
}

function masterPlanCard(c) {
  const leadOptions = leadOptionsHtml(c, defaultLeadFor(c));
  return '<div class="d-card"><div class="d-card-title">Master Plan</div>'
    + '<div id="planCurrent"><p class="ws-empty-note">Loading plans…</p></div>'
    + '<div class="mp-form">'
    + '<label class="mp-field"><span class="mp-field-label">Intake</span><select id="planLead" class="mp-input" onchange="rememberPlanLead(this)">' + leadOptions + '</select></label>'
    + '<label class="mp-field"><span class="mp-field-label">Package</span><select id="planPackage" class="mp-input"></select></label>'
    + '<label class="mp-field"><span class="mp-field-label">Start date</span><input id="planStart" type="date" class="mp-input" value="' + nextMondayIso() + '"></label>'
    + '<label class="mp-field"><span class="mp-field-label">Tier</span><select id="planTier" class="mp-input"><option value="basis">Basis</option><option value="medium" selected>Medium</option><option value="premium">Premium</option></select></label>'
    + '</div>'
    + '<div class="mp-adjust-actions">'
    + '<button type="button" class="mp-btn" onclick="previewMasterPlan()">Preview</button>'
    + '<button type="button" class="mp-btn mp-btn--gold" onclick="saveMasterPlanDraft()">Save as draft</button>'
    + '<button type="button" class="pb-link" onclick="saveMasterPlanDraft(true)" title="Phases from the package; you fill in nutrition">Start blank (no intake)</button>'
    + '<button type="button" class="mp-btn" onclick="choosePlanFile()" title="Your own plan document: PDF, Word, Excel or a photo">Import plan file</button>'
    + '</div>'
    + '<div id="planMsg" class="ws-empty-note" style="margin-top:8px;"></div>'
    + '<div id="planPreviewArea" style="margin-top:12px;"></div></div>';
}

// ── Import the coach's own master plan file (coach/plan-import.js) ─────────
// Read → review (suggested values marked) → Create draft → the normal editor.
// Package, intake and tier above are not used for an imported plan except the
// start date and tier.
let _planImport = null; // { clientId, fileName, data, result }

function choosePlanFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = window.PlanImport.ACCEPT;
  input.addEventListener('change', () => { const f = input.files && input.files[0]; if (f) importPlanFile(f); });
  input.click();
}

async function importPlanFile(file) {
  const IC = window.ProgramImportCore;
  const problem = IC.checkFile(file);
  if (problem) { planMsg(problem); return; }
  const clientId = _planState.clientId;
  planMsg('Reading ' + file.name + '… this can take a minute.');
  try {
    const data = await IC.readAsBase64(file);
    const job = IC.start(file, { serverUrl: SERVER_URL, headers: authHeaders(), fetchFn: coachFetch, path: '/api/ai/coach/import-plan', data });
    const result = await job.promise;
    if (_planState.clientId !== clientId) return; // switched client meanwhile
    _planImport = { clientId, fileName: file.name, data, result };
    if (result.plan.startDate) { const s = document.getElementById('planStart'); if (s) s.value = result.plan.startDate; }
    const client = _clients.find(x => x.id === clientId);
    const area = document.getElementById('planPreviewArea');
    if (area) area.innerHTML = window.PlanImport.reviewHtml(result, { fileName: file.name, clientName: client?.clientName });
    planMsg('Check what was read, set the start date above, then Create draft. Nothing is saved yet.');
  } catch (err) {
    planMsg(IC.friendlyError(err, navigator.onLine));
  }
}

function cancelPlanImport() {
  _planImport = null;
  const area = document.getElementById('planPreviewArea');
  if (area) area.innerHTML = '';
  planMsg('');
  if (_planState.plan) showPlan(_planState.plan);
}

async function createDraftFromImport() {
  const imp = _planImport;
  if (!imp || imp.clientId !== _planState.clientId) return;
  const body = window.PlanImport.draftBody({
    result: imp.result, fileName: imp.fileName, data: imp.data, clientUid: imp.clientId,
    startDate: document.getElementById('planStart')?.value,
    tier: document.getElementById('planTier')?.value,
    attach: !!document.getElementById('planImportAttach')?.checked,
  });
  planMsg('Creating draft…');
  try {
    const { plan } = await planApi('/', { method: 'POST', body: JSON.stringify(body) });
    _planImport = null;
    planMsg('Draft created from ' + imp.fileName + '. Marked values were filled in; check them in Edit plan, link the program, then approve and publish.');
    showPlan(plan);
  } catch (err) { planMsg('Could not create the draft: ' + err.message); }
}

async function planApi(path, options = {}) {
  const res = await coachFetch(SERVER_URL + '/api/coach/plans' + path, { ...options, headers: authHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data?.error?.message || ('HTTP ' + res.status));
  return data;
}

function planMsg(text) {
  const el = document.getElementById('planMsg');
  if (el) el.textContent = text || '';
}

function planFormBody(clientId) {
  const lead = document.getElementById('planLead')?.value || '';
  const file = lead === INTAKE_FILE && _planIntakeFile && _planIntakeFile.clientId === clientId ? _planIntakeFile : null;
  return {
    clientUid: clientId,
    leadId: file || lead === CHOOSE_INTAKE_FILE ? undefined : (lead || undefined),
    ...(file ? { intake: file.intake, instellingen: file.instellingen } : {}),
    packageId: document.getElementById('planPackage')?.value,
    startDate: document.getElementById('planStart')?.value,
    tier: document.getElementById('planTier')?.value,
  };
}

async function initMasterPlan(c) {
  _planState = { clientId: c.id, plan: null };
  if (window.PlanPreview) window.PlanPreview.ensureStyles();
  try {
    if (!_planMeta) _planMeta = await planApi('/meta');
    const sel = document.getElementById('planPackage');
    if (sel) {
      sel.innerHTML = _planMeta.packages.map(p => '<option value="' + escapeHtml(p.id) + '">'
        + escapeHtml(p.name) + ' (' + p.phases.map(ph => ph.type + ' ' + ph.weeks).join(' → ') + ')</option>').join('');
    }
    const { plans } = await planApi('/?clientUid=' + encodeURIComponent(c.id));
    if (_planState.clientId !== c.id) return; // switched client meanwhile
    const latest = plans.find(p => p.status !== 'superseded');
    if (latest) await openMasterPlan(latest.planId);
    else document.getElementById('planCurrent').innerHTML = '<p class="ws-empty-note">No plan yet. Pick an intake and a package, then preview.</p>';
  } catch (err) {
    const cur = document.getElementById('planCurrent');
    if (cur) cur.innerHTML = '<p class="ws-empty-note">Plans unavailable: ' + escapeHtml(err.message) + '</p>';
  }
}

function renderPlanActions(plan) {
  const cur = document.getElementById('planCurrent');
  if (!cur) return;
  const actions = plan.status === 'draft'
    ? '<button type="button" class="mp-btn" onclick="approveMasterPlan()">Approve</button>'
    : plan.status === 'approved'
      ? '<label class="mp-field mp-field--wide ann-note"><span class="mp-field-label">Note for the client (optional)</span>'
        + '<textarea id="planPublishNote" class="coach-input" rows="2" maxlength="500" placeholder="e.g. Start Monday. Weigh in every morning; message me if anything hurts."></textarea></label>'
        + '<button type="button" class="mp-btn mp-btn--gold" onclick="publishMasterPlan()">Publish to client</button>'
      : plan.status === 'published'
        ? '<button type="button" class="mp-btn" onclick="reviseMasterPlan()">Make new version</button>'
        : '';
  const statusText = plan.status === 'published' && plan.approval?.publishedAt
    ? 'published ' + plan.approval.publishedAt.slice(0, 10)
    : plan.status;
  cur.innerHTML = '<p style="margin:0 0 6px;"><strong>' + escapeHtml(plan.package.name) + '</strong> · v' + escapeHtml(plan.version || 1) + ' · '
    + escapeHtml(statusText) + (plan.supersedes && plan.status !== 'published' ? ' · replaces the current version once published' : '') + '</p>'
    + (actions ? '<div class="mp-adjust-actions">' + actions + '</div>' : '');
}

// Plan editor (coach/plan-editor.js): phases, programs per phase and
// training/rest-day nutrition, saved as one logged batch with your reason.
function showPlan(plan) {
  _planState.plan = plan;
  const leadSel = document.getElementById('planLead');
  const client = _clients.find(x => x.id === _planState.clientId);
  if (leadSel && client && plan.client?.leadId && _leads.some(l => l.id === plan.client.leadId)) {
    leadSel.innerHTML = leadOptionsHtml(client, plan.client.leadId);
  }
  const area = document.getElementById('planPreviewArea');
  if (!area || !window.PlanPreview) return;
  const saved = plan._saved !== false;
  area.innerHTML = window.PlanPreview.render(plan, { coachView: true, programs: _programs })
    + (saved && window.PlanEditor ? '<details class="mp-adjust" open><summary class="mp-adjust-summary"><span class="mp-adjust-title">Edit plan</span>'
      + '<span class="mp-adjust-hint">Phases, programs and nutrition · every change is logged with your reason</span></summary>'
      + '<div class="mp-adjust-body" id="planEditorArea"></div></details>' : '');
  const editorArea = document.getElementById('planEditorArea');
  if (editorArea) {
    window.PlanEditor.mount(editorArea, plan, {
      programs: _programs,
      onSave: async ({ ops, changes }, reason) => {
        const body = { reason };
        if (ops.length) body.ops = ops;
        if (changes.length) body.changes = changes;
        const { plan: updated } = await planApi('/' + encodeURIComponent(plan.planId), { method: 'PATCH', body: JSON.stringify(body) });
        const n = ops.length + changes.length;
        planMsg(n + ' change' + (n === 1 ? '' : 's') + ' saved' + (plan.status === 'approved' ? ' — approve again before publishing.' : '.'));
        showPlan(updated);
      },
    });
  }
  if (plan.status && saved) renderPlanActions(plan);
}

async function openMasterPlan(planId) {
  const { plan } = await planApi('/' + encodeURIComponent(planId));
  showPlan(plan);
}

function needsLead() {
  const v = document.getElementById('planLead')?.value;
  if (v && v !== CHOOSE_INTAKE_FILE && (v !== INTAKE_FILE || _planIntakeFile)) return false;
  planMsg('Choose the client’s intake (a lead, or Use intake file…) first, or use Start blank (no intake).');
  document.getElementById('planLead')?.focus();
  return true;
}

async function previewMasterPlan() {
  if (needsLead()) return;
  planMsg('Generating preview…');
  try {
    const { plan } = await planApi('/preview', { method: 'POST', body: JSON.stringify(planFormBody(_planState.clientId)) });
    planMsg('Preview only — not saved. Save it as a draft to edit, approve and publish it.');
    showPlan({ ...plan, _saved: false });
  } catch (err) { planMsg('Could not generate: ' + err.message); }
}

async function saveMasterPlanDraft(blank) {
  if (blank !== true && needsLead()) return;
  planMsg('Saving draft…');
  try {
    const body = planFormBody(_planState.clientId);
    if (blank === true) { body.blank = true; delete body.leadId; }
    const { plan } = await planApi('/', { method: 'POST', body: JSON.stringify(body) });
    planMsg(blank === true ? 'Blank draft saved. Fill in nutrition per phase, then approve and publish.' : 'Draft saved. Review it, then approve and publish.');
    showPlan(plan);
  } catch (err) { planMsg('Could not save: ' + err.message); }
}

async function approveMasterPlan() {
  try {
    const { plan } = await planApi('/' + encodeURIComponent(_planState.plan.planId) + '/approve', { method: 'POST' });
    planMsg('Approved. Publish it to send it to the client.');
    showPlan(plan);
  } catch (err) { planMsg('Could not approve: ' + err.message); }
}

// A new draft version of the published plan; publishing it replaces the
// current one for the client (the old version is kept as superseded).
async function reviseMasterPlan() {
  try {
    const { plan } = await planApi('/' + encodeURIComponent(_planState.plan.planId) + '/revise', { method: 'POST' });
    planMsg('Version ' + plan.version + ' created as a draft. Edit it, approve it and publish it; the client keeps the current version until then.');
    showPlan(plan);
  } catch (err) { planMsg('Could not make a new version: ' + err.message); }
}

async function publishMasterPlan() {
  if (!confirm('Publish this plan? The client will see it in their app and be notified.')) return;
  const message = document.getElementById('planPublishNote')?.value.trim() || '';
  try {
    const { plan } = await planApi('/' + encodeURIComponent(_planState.plan.planId) + '/publish', { method: 'POST', body: JSON.stringify({ message }) });
    planMsg('Published. The client gets a notification' + (message ? ' with your note' : '') + ', and the app walks them through where everything is.');
    showPlan(plan);
  } catch (err) { planMsg('Could not publish: ' + err.message); }
}

// Writes real fields on the client's Firestore doc (PATCH /api/coach/clients/:id)
// — mirrored server-side onto the client's own coachAssignment view.
async function patchClient(clientId, fields) {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId), {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(fields)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      alert(data?.error?.message || 'Could not save — try again.');
      return false;
    }
    return true;
  } catch {
    alert('Connection error — try again.');
    return false;
  }
}

async function assignProgram() {
  const sel = document.getElementById('coachProgramSelect');
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!sel || !client) return;
  if (!sel.value) { alert('Choose a program first.'); return; }
  const message = document.getElementById('coachProgramNote')?.value.trim() || '';
  if (!(await patchClient(client.id, { programId: sel.value, ...(message ? { message } : {}) }))) return;
  const prog = _programs.find(p => p.id === sel.value);
  // Another program starts without repeat / pause weeks (the server clears them too).
  if (client.currentProgramId !== sel.value) client.programSchedule = null;
  client.currentProgramId = sel.value;
  client.currentProgram = prog ? prog.name : client.currentProgram;
  alert('"' + client.currentProgram + '" sent to ' + client.clientName + '. They can start it from Settings → Your Coach.');
  renderProgram(client);
  renderWorkspace();
}

async function unassignProgram() {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client || !(await patchClient(client.id, { programId: '' }))) return;
  client.currentProgramId = '';
  client.currentProgram = '';
  renderProgram(client);
}

// Exercise names the coach already uses (library programs and saved
// workouts), suggested first in the builder's name fields.
function coachExerciseNames() {
  const out = [];
  (_programs || []).forEach(p => (p.weeks || []).forEach(w => (w.days || []).forEach(d => (d.exercises || []).forEach(e => { if (e && e.name) out.push(e.name); }))));
  (_workouts || []).forEach(w => (w.exercises || []).forEach(e => { if (e && e.name) out.push(e.name); }));
  return out;
}

// Builder (coach/program-builder.js): week tabs, day cards, row fields,
// copy week → next, quick entry. `program` is a library entry to edit, or
// none for a new one (one empty Monday to start from).
function showProgramBuilder(program) {
  const area = visibleArea('programBuilderArea', 'libProgramBuilderArea');
  if (!area || !window.ProgramBuilder) return;
  const id = program?.id || ('prog_' + Date.now().toString(36));
  const start = program || { schema: 'pocketcoach.program/2', name: 'New program', weeks: [{ days: [{ dayId: 'd1', weekday: 1, label: 'Day 1', exercises: [] }] }] };
  const builder = window.ProgramBuilder.mount(area, start, {
    onSave: v2 => saveCoachProgram(id, v2),
    onCancel: () => { area.innerHTML = ''; },
    // Saved workouts (coach/libraries.js): insert one into a day, or save a day as one.
    workouts: () => _workouts || [],
    onSaveWorkout: day => saveDayAsWorkout(day),
    exerciseNames: coachExerciseNames,
  });
  if (!_workouts) loadWorkouts().then(list => { if (list.length && area.contains(area.querySelector('.pb'))) builder.refresh(); }).catch(() => {});
  area.querySelector('[data-pf="name"]')?.focus();
}

// ── Import a program file into the library ────────────────────────────────
// Same upload as the athlete app's Import sheet (src/js/program-import-core.js).
// A Week | Day | Exercise | Sets | Reps | RIR | Rest | Notes sheet is read
// exactly; other files go through the AI. Either way the result opens in the
// builder to check and fix before it's saved.
function chooseProgramFile() {
  let input = document.getElementById('coachProgramFile');
  if (!input) {
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'coachProgramFile';
    input.hidden = true;
    input.accept = window.ProgramImportCore.ACCEPT;
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (file) importProgramFile(file);
    });
    document.body.appendChild(input);
  }
  input.click();
}

let _importJob = null;

async function importProgramFile(file) {
  const area = visibleArea('programBuilderArea', 'libProgramBuilderArea');
  if (!area) return;
  const IC = window.ProgramImportCore;
  const problem = IC.checkFile(file);
  if (problem) { area.innerHTML = '<div class="pi-banner pi-banner--error">' + escapeHtml(problem) + '</div>'; return; }
  if (_importJob) _importJob.abort();
  area.innerHTML = '<div class="pi-banner">Reading <strong>' + escapeHtml(file.name) + '</strong>… A sheet with Week / Day / Exercise columns takes a second; other files go through the AI and can take a few minutes.</div>';
  const job = IC.start(file, { serverUrl: SERVER_URL, headers: authHeaders(), target: 'coach', fetchFn: coachFetch });
  _importJob = job;
  let result;
  try {
    result = await job.promise;
  } catch (err) {
    if (_importJob === job) area.innerHTML = '<div class="pi-banner pi-banner--error">' + escapeHtml(IC.friendlyError(err, navigator.onLine)) + '</div>';
    return;
  } finally {
    if (_importJob === job) _importJob = null;
  }
  showImportedProgram(area, file.name, result);
}

function showImportedProgram(area, fileName, result) {
  const rows = (result.rowWarnings || []).filter(w => w.row);
  const notes = (result.warnings || []).concat(rows.map(w => 'Sheet row ' + w.row + ': ' + w.message));
  const source = result.source === 'table'
    ? 'Read directly from the sheet.'
    : 'Converted by the AI. Check every week before saving.';
  area.innerHTML = '<div class="pi-banner"><strong>Imported from ' + escapeHtml(fileName) + '.</strong> ' + source
    + ' Fix anything below, then Save to library.'
    + (notes.length ? '<ul>' + notes.slice(0, 30).map(n => '<li>' + escapeHtml(n) + '</li>').join('') + (notes.length > 30 ? '<li>…and ' + (notes.length - 30) + ' more</li>' : '') + '</ul>' : '')
    + '</div><div id="programImportBuilder"></div>';
  const id = 'prog_' + Date.now().toString(36);
  window.ProgramBuilder.mount(document.getElementById('programImportBuilder'), result.program, {
    onSave: v2 => saveCoachProgram(id, v2),
    onCancel: () => { area.innerHTML = ''; },
  });
}

// Programs page: build or edit a library program without opening a client.
function newLibraryProgram() {
  railNavGo('programs');
  showProgramBuilder();
}

// Example programs (coach/example-programs.js): open one in the builder to
// show a prospect; it only lands in the library if the coach presses Save.
function renderExamplePrograms() {
  const el = document.getElementById('wsExamplePrograms');
  const ex = window.CoachExamplePrograms;
  if (!el || !ex) return;
  el.innerHTML = ex.list.map(e => '<div class="ws-list-row"><span class="ws-list-name">' + escapeHtml(e.title)
    + '<br><span class="ws-side-note">' + escapeHtml(e.summary) + '</span></span>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="openExampleProgram(\'' + escapeHtml(e.id) + '\')">Open</button></div>').join('');
}

function openExampleProgram(id) {
  const program = window.CoachExamplePrograms && window.CoachExamplePrograms.build(id);
  if (!program) return;
  railNavGo('programs');
  showProgramBuilder(program);
  document.getElementById('libProgramBuilderArea')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function editLibraryProgram(id) {
  const program = _programs.find(p => p.id === id);
  if (program) showProgramBuilder(program);
}

function editSelectedProgram() {
  const id = document.getElementById('coachProgramSelect')?.value;
  const program = _programs.find(p => p.id === id);
  if (!program) { alert('Choose a program to edit first.'); return; }
  showProgramBuilder(program);
}

// Saves a program/2 to the library. Throws on failure (the builder shows it).
async function saveCoachProgram(id, program) {
  let data;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/programs/' + encodeURIComponent(id), { method: 'PUT', headers: authHeaders(), body: JSON.stringify(program) });
    data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Could not save.');
  } catch (err) {
    throw new Error(err.message && err.message !== 'Failed to fetch' ? err.message : 'Connection error — try again.');
  }
  await loadPrograms();
  const sel = document.getElementById('coachProgramSelect');
  if (sel) {
    sel.innerHTML = '<option value="">— Choose a program —</option>' + _programs.map(p => '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(programLabel(p)) + '</option>').join('');
    sel.value = id;
  }
  renderWorkspace();
}

// ── Macro targets ─────────────────────────────────────────────

function renderNutrition(c) {
  const el = document.getElementById('dtab_nutrition');
  if (c.status === 'pending') {
    el.innerHTML = nutritionPlanCard(c) + '<div class="d-card"><p class="ws-empty-note">You can send macro targets once they accept.</p></div>';
    return;
  }
  const m = c.macroTargets || {};
  const mode = _macroModeByClient[c.id] || (c.macroPlan ? 'days' : 'single');
  const note = c.macroPlan ? (c.macroPlan.note || '') : noteFromSummary(c.currentNutritionSummary);
  el.innerHTML = nutritionPlanCard(c) + '<div class="d-card"><div class="d-card-title">Macro targets</div>'
    + (c.nutritionPlan ? '<p class="ws-empty-note">While the nutrition plan runs, their Macros tab follows the plan’s week, not these targets.</p>' : '')
    + '<div class="mt-mode" role="radiogroup" aria-label="How targets are set">'
    + '<button type="button" role="radio" aria-checked="' + (mode === 'single') + '" class="mt-mode-btn' + (mode === 'single' ? ' is-on' : '') + '" onclick="setMacroMode(\'single\')">Same every day</button>'
    + '<button type="button" role="radio" aria-checked="' + (mode === 'days') + '" class="mt-mode-btn' + (mode === 'days' ? ' is-on' : '') + '" onclick="setMacroMode(\'days\')">By day type</button>'
    + '</div>'
    + (mode === 'days' ? macroPlanEditor(c.macroPlan, m) : (
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">'
      + macroField('Calories', 'macroCalories', m.calories)
      + macroField('Protein (g)', 'macroProtein', m.protein)
      + macroField('Carbs (g)', 'macroCarbs', m.carbs)
      + macroField('Fat (g)', 'macroFat', m.fat)
      + '</div>'))
    + '<textarea id="macroNotes" class="coach-input" placeholder="Short note shown with the targets (optional), e.g. refeed on Saturdays">' + escapeHtml(note) + '</textarea>'
    + '<button class="bulk-action-btn" style="margin-top:10px;" onclick="' + (mode === 'days' ? 'saveClientMacroPlan()' : 'saveClientMacros()') + '">Send targets</button>'
    + '<p class="ws-empty-note">' + (mode === 'days'
      ? escapeHtml(c.clientName) + '’s Macros tab switches to these right away and picks today’s target from the weekly pattern. They can still switch the day type by hand.'
      : escapeHtml(c.clientName) + ' reviews and applies them from Settings → Your Coach.') + '</p>'
    + '</div>'
    + '<div class="d-card"><div class="d-card-title">Current</div>'
    + '<p style="color:var(--text-sec);">' + escapeHtml(c.currentNutritionSummary || 'No nutrition plan set.') + '</p></div>'
    + '<div class="d-card"><div class="d-card-title">Meal plan</div><div id="mealPlanArea"><p class="ws-empty-note">Loading…</p></div></div>'
    + '<div id="coachFoodLog"><div class="d-card"><div class="d-card-title">Food log</div><p class="ws-empty-note">Loading…</p></div></div>';
  loadFoodLog(c);
  mountMealPlanner(c);
}

// ── Meal plans (coach/meal-planner.js) ─────────────────────────
// Meals live in your library (/api/coach/meals); the plan goes to the client
// with PATCH /api/coach/clients/:id { mealPlan, message }.
async function coachJson(path, options = {}) {
  const res = await coachFetch(SERVER_URL + path, { ...options, headers: authHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data?.error?.message || 'Something went wrong. Try again.');
  return data;
}

// Targets per day type for the totals line: the day-type macro plan, else the single targets.
function mealPlanTargets(c) {
  const t = d => d && { kcal: d.calories, protein: d.protein, carbs: d.carbs, fat: d.fat };
  const days = c.macroPlan?.days;
  if (days?.training) return { training: t(days.training), rest: t(days.rest || days.training) };
  return c.macroTargets?.calories ? { training: t(c.macroTargets), rest: t(c.macroTargets) } : null;
}

async function mountMealPlanner(c) {
  const area = document.getElementById('mealPlanArea');
  if (!area || !window.MealPlanner) return;
  const detail = _clientDetails[c.id] === undefined ? await loadClientDetail(c.id) : _clientDetails[c.id];
  if (_selectedClientId !== c.id || !document.getElementById('mealPlanArea')) return;
  window.MealPlanner.mount(area, {
    clientName: c.clientName,
    plan: detail?.mealPlan || null,
    targets: mealPlanTargets(c),
    api: {
      meals: () => coachJson('/api/coach/meals').then(d => d.meals || []),
      coachFoods: () => coachJson('/api/coach/foods').then(d => d.foods || []).catch(() => []),
      search: q => coachJson('/api/food/search?q=' + encodeURIComponent(q) + '&limit=20').then(d => d.foods || []),
      saveMeal: meal => coachJson('/api/coach/meals/' + encodeURIComponent(meal.id), { method: 'PUT', body: JSON.stringify(meal) }).then(d => d.meal),
      send: async (plan, message) => {
        const res = await coachJson('/api/coach/clients/' + encodeURIComponent(c.id), { method: 'PATCH', body: JSON.stringify({ mealPlan: plan, message }) });
        if (res.mealPlan && _clientDetails[c.id]) _clientDetails[c.id].mealPlan = { ...plan, note: message, sentAt: new Date().toISOString() };
        return res;
      },
      clear: async () => {
        await coachJson('/api/coach/clients/' + encodeURIComponent(c.id), { method: 'PATCH', body: JSON.stringify({ mealPlan: null }) });
        if (_clientDetails[c.id]) _clientDetails[c.id].mealPlan = null;
      },
    },
  });
}

// ── Training review ───────────────────────────────────────────
// The client's full workouts (GET /api/coach/workout-log/:clientId) and
// cardio and steps (GET /api/coach/activity/:clientId), loaded when the
// Training tab is opened. The server only answers while they share them
// (Settings → Your Coach). The page itself is built in training-review.js
// and activity-review.js.
const TRAINING_LOG_DAYS = 112;
const TRAINING_LOG_FRESH_MS = 5 * 60 * 1000;
let _workoutLogCache = {}; // clientId -> { workouts, activity, comments, at }, the first two { data } | { code, message }
let _trainingView = {};    // clientId -> { end, filter, off (unticked points), draft, open (workout id), replies (unsent, by workout id) }

function openTraining() {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (!c || c.status === 'pending') return;
  const cached = _workoutLogCache[c.id];
  if (cached && Date.now() - cached.at < TRAINING_LOG_FRESH_MS && !workoutCommentsBehind(c, cached)) return renderTraining(c);
  loadWorkoutLog(c);
}

// The roster says a client wrote last on a workout and the loaded comments
// don't show it yet.
function workoutCommentsBehind(c, cached) {
  return (c.awaitingWorkoutReplies || []).some(w => (cached.comments || []).filter(m => m.workoutId === w.workoutId).pop()?.author !== 'client');
}

// A Today row: the week of that workout, with it open.
async function openWorkoutThread(id, workout) {
  const TR = window.TrainingReview;
  const today = TR.localIso(new Date());
  const view = _trainingView[id] = _trainingView[id] || {};
  view.end = workout.date > TR.addDays(today, -TR.WINDOW) ? null : workout.date;
  view.open = workout.workoutId;
  view.scroll = true;
  await openClientTab(id, 'training');
  showWorkoutThread(id);
}

async function loadWorkoutLog(c) {
  delete _workoutLogCache[c.id];
  renderTraining(c);
  const read = async (path, key, failed) => {
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/' + path + '/' + encodeURIComponent(c.id) + '?days=' + TRAINING_LOG_DAYS, { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      return res.ok && data && data.success && data[key]
        ? { data: data[key] }
        : { code: data?.error?.code || 'error', message: data?.error?.message || failed };
    } catch {
      return { code: 'network', message: 'Could not reach the server.' };
    }
  };
  // null: an older server, or it could not be loaded. Then nothing about
  // comments is shown.
  const readComments = async () => {
    try {
      const res = await coachFetch(workoutCommentsUrl(c.id), { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      return res.ok && data?.success && Array.isArray(data.comments) ? data.comments : null;
    } catch { return null; }
  };
  const [workouts, activity, comments] = await Promise.all([
    read('workout-log', 'log', 'Could not load the workouts.'),
    read('activity', 'activity', 'Could not load cardio and steps.'),
    readComments(),
  ]);
  _workoutLogCache[c.id] = { workouts, activity, comments, at: Date.now() };
  if (_selectedClientId !== c.id) return;
  renderTraining(c);
  showWorkoutThread(c.id);
}

// Once, after opening a workout from Today.
function showWorkoutThread(id) {
  const view = _trainingView[id];
  if (!view?.scroll) return;
  const slot = document.querySelector('#dtab_training [data-wc-thread="' + CSS.escape(view.open) + '"]');
  if (!slot) return;
  view.scroll = false;
  slot.scrollIntoView({ block: 'center' });
}

const workoutCommentsUrl = clientId => SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/workout-comments';

// The comments under one workout ({ id, date, title }) in the Training tab.
function workoutThreadHtml(c, w) {
  const comments = _workoutLogCache[c.id]?.comments;
  if (!comments) return '';
  const list = comments.filter(m => m.workoutId === w.id);
  const waiting = (c.awaitingWorkoutReplies || []).some(x => x.workoutId === w.id);
  const draft = _trainingView[c.id]?.replies?.[w.id] || '';
  return '<div class="ci-thread" data-wc-thread="' + escapeHtml(w.id) + '" data-date="' + escapeHtml(w.date) + '" data-title="' + escapeHtml(w.title || '') + '">'
    + '<div class="ci-thread-head"><span class="d-card-title">Comments</span>' + (list.length ? '<span class="ca-chip">' + list.length + '</span>' : '') + '</div>'
    + (list.length ? '<div class="ci-msgs">' + list.map(m => '<div class="ci-msg ci-msg--' + (m.author === 'coach' ? 'coach' : 'client') + '"><div class="ci-msg-meta"><b>'
      + (m.author === 'coach' ? 'You' : escapeHtml(c.clientName || m.authorName || 'Client')) + '</b><span>' + escapeHtml(commentTime(m.createdAt)) + '</span></div>'
      + '<div class="ci-msg-text">' + escapeHtml(m.text) + '</div></div>').join('') + '</div>' : '')
    + '<form class="ci-compose"><textarea class="d-input ci-compose-input" rows="2" maxlength="1000" placeholder="Comment on this workout…" aria-label="Comment on the workout of ' + escapeHtml(shortDate(w.date) || w.date) + '">' + escapeHtml(draft) + '</textarea>'
    + '<div class="ci-compose-row">' + (waiting ? '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-wc-done>No reply needed</button>' : '')
    + '<button type="submit" class="bulk-action-btn">' + ic('send') + ' Send</button></div></form></div>';
}

// Sends the comment in `slot`, or with `done` takes the workout off Today.
async function answerWorkoutThread(c, slot, done) {
  const w = { id: slot.dataset.wcThread, date: slot.dataset.date, title: slot.dataset.title };
  const input = slot.querySelector('textarea');
  const text = input.value.trim();
  if (!done && !text) { input.focus(); return; }
  slot.querySelectorAll('button').forEach(b => { b.disabled = true; });
  try {
    const res = await coachFetch(workoutCommentsUrl(c.id) + (done ? '/done' : ''), {
      method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(done ? { workoutId: w.id } : { workoutId: w.id, date: w.date, title: w.title, text }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not send the comment.');
    c.awaitingWorkoutReplies = data.awaiting || [];
    const cached = _workoutLogCache[c.id];
    if (!done) {
      if (cached?.comments) cached.comments = [...cached.comments, data.comment];
      delete _trainingView[c.id]?.replies?.[w.id];
    }
    renderWorkspace();
    if (!slot.isConnected) return;
    slot.outerHTML = workoutThreadHtml(c, w);
    const fresh = document.querySelector('#dtab_training [data-wc-thread="' + CSS.escape(w.id) + '"]');
    if (fresh) composeStatus(fresh, done ? 'Off your Today list.' : 'Sent. ' + (c.clientName || 'Your client') + ' gets a notification.');
  } catch (err) {
    slot.querySelectorAll('button').forEach(b => { b.disabled = false; });
    composeStatus(slot, err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message, true);
  }
}

// Comments on workouts that aren't in the loaded log (older, deleted, or no
// longer shared), so a waiting reply can still be answered.
function otherWorkoutThreads(c, sessions) {
  const comments = _workoutLogCache[c.id]?.comments || [];
  const have = new Set((sessions || []).map(s => s.id));
  const rest = new Map();
  comments.forEach(m => { if (!have.has(m.workoutId)) rest.set(m.workoutId, { id: m.workoutId, date: m.workoutDate, title: m.workoutTitle }); });
  if (!rest.size) return '';
  const waiting = new Set((c.awaitingWorkoutReplies || []).map(x => x.workoutId));
  return '<div class="d-card">' + cardHead('Comments on other workouts')
    + [...rest.values()].sort((a, b) => b.date.localeCompare(a.date)).map(w => '<details class="fl-day"' + (waiting.has(w.id) ? ' open' : '') + '><summary><span class="fl-date">' + escapeHtml(shortDate(w.date)) + '</span><b>' + escapeHtml(w.title || 'Workout') + '</b></summary>'
      + workoutThreadHtml(c, w) + '</details>').join('')
    + '<p class="ws-empty-note">These workouts are older, deleted or no longer shared.</p></div>';
}

function renderTraining(c) {
  const el = document.getElementById('dtab_training');
  const TR = window.TrainingReview;
  if (!el || !TR) return;
  const note = (text, retry) => {
    el.innerHTML = '<div class="d-card"><p class="ws-empty-note">' + escapeHtml(text) + '</p>'
      + (retry ? '<button type="button" class="bulk-action-btn" data-tr="refresh">Try again</button>' : '') + '</div>';
  };
  el.onsubmit = e => {
    const slot = e.target.closest('[data-wc-thread]');
    if (!slot) return;
    e.preventDefault();
    answerWorkoutThread(c, slot);
  };
  // What's being written survives a redraw (another filter or week).
  el.oninput = e => {
    const slot = e.target.closest('[data-wc-thread]');
    if (!slot) return;
    const view = _trainingView[c.id] = _trainingView[c.id] || {};
    (view.replies = view.replies || {})[slot.dataset.wcThread] = e.target.value;
  };
  el.onclick = e => {
    const doneBtn = e.target.closest('[data-wc-done]');
    if (doneBtn) return void answerWorkoutThread(c, doneBtn.closest('[data-wc-thread]'), true);
    const b = e.target.closest('[data-tr],[data-tr-filter],[data-tr-point]');
    if (!b || b.disabled) return;
    const view = _trainingView[c.id] = _trainingView[c.id] || {};
    if (b.dataset.trPoint) {
      view.off = (view.off || []).filter(id => id !== b.dataset.trPoint).concat(b.checked ? [] : b.dataset.trPoint);
      el.querySelector('[data-tr="message"]').disabled = !el.querySelector('[data-tr-point]:checked');
      return;
    }
    if (b.dataset.tr === 'message') return void draftFromPoints(c, view);
    if (b.dataset.tr === 'report') return void openTrainingReport(c, view);
    if (!b.dataset.trFilter) view.off = [];
    const today = TR.localIso(new Date());
    const end = view.end || today;
    if (b.dataset.trFilter) view.filter = b.dataset.trFilter;
    else if (b.dataset.tr === 'refresh') return void loadWorkoutLog(c);
    else if (b.dataset.tr === 'prev') view.end = TR.addDays(end, -TR.WINDOW);
    else if (b.dataset.tr === 'next') { const next = TR.addDays(end, TR.WINDOW); view.end = next >= today ? null : next; }
    else view.end = null;
    const again = b.dataset.trFilter ? '[data-tr-filter="' + b.dataset.trFilter + '"]' : '[data-tr="' + b.dataset.tr + '"]';
    renderTraining(c);
    el.querySelector(again)?.focus({ preventScroll: true });
  };
  const first = (c.clientName || 'This client').split(' ')[0];
  if (c.status === 'pending') return note('Nothing to show until ' + (c.clientName || 'they') + ' accepts your invite.');
  const cached = _workoutLogCache[c.id];
  if (!cached) return note('Loading…');
  const { workouts, activity } = cached;
  const noWorkouts = workouts.code === 'coach.workout_log_not_shared';
  const noActivity = activity.code === 'coach.activity_not_shared';
  const others = otherWorkoutThreads(c, workouts.data?.sessions);
  if (noWorkouts && noActivity && !others) {
    return note(first + ' hasn’t shared their full workouts, cardio or steps with you yet. The app asks them once on Home; they can also turn them on in Settings → Your Coach.', true);
  }
  if (workouts.code && activity.code && !noWorkouts && !noActivity) return note(workouts.message, true);

  const card = text => '<div class="d-card"><p class="ws-empty-note">' + escapeHtml(text) + '</p></div>';
  const view = _trainingView[c.id] = _trainingView[c.id] || {};
  const today = TR.localIso(new Date());
  const end = view.end || today;
  const program = (_programs || []).find(p => p.id === c.currentProgramId);
  const helpers = { cardHead, bigTile, meter, openId: view.open, thread: s => workoutThreadHtml(c, { id: s.id, date: s.date, title: s.day || s.title }) };
  const log = workouts.data && workouts.data.sessions.length ? workouts.data : null;
  el.innerHTML = TR.html({
    log, client: c, today, end, filter: view.filter,
    plan: log ? TR.makePlan(clientProgramContext(c, program)) : null,
    muscleOf: window.getMuscleGroup,
    helpers,
    earliest: (workouts.data || activity.data || {}).from,
    points: review => {
      const act = activity.data ? window.ActivityReview.build({ activity: activity.data, end, today }) : null;
      if (!review && !act) return '';
      const points = window.ReviewPoints.build({ review, activity: act, checkIn: c.latestCheckInData });
      view.report = { review, activity: act };
      view.draft = { points, first, from: (review || act).from, to: (review || act).to };
      return window.ReviewPoints.html({ points, off: view.off, helpers });
    },
    logNote: card(noWorkouts ? first + ' hasn’t shared their full workouts with you. They can turn it on in Settings → Your Coach → Full workouts.'
      : workouts.code ? workouts.message
        : first + ' hasn’t logged any workouts in the last ' + Math.round(TRAINING_LOG_DAYS / 7) + ' weeks.'),
    activity: activity.data ? window.ActivityReview.html({ activity: activity.data, end, today, helpers })
      : card(noActivity ? first + ' hasn’t shared their cardio and steps with you. They can turn it on in Settings → Your Coach → Cardio and steps.' : activity.message),
  }) + others;
}

// The 7 days on screen as a page to save as PDF (review-report.js), with the
// ticked points as the coach's notes.
function openTrainingReport(c, view) {
  if (!view.report || !view.draft) return;
  const opened = window.ReviewReport.open({
    ...view.report,
    name: c.clientName || 'Client',
    context: view.report.review ? window.TrainingReview.context(view.report.review, c) : [],
    points: view.draft.points.filter(p => !(view.off || []).includes(p.id)),
  });
  if (!opened) alert('Your browser blocked the report. Allow pop-ups for this site and try again.');
}

// The ticked points as a message draft in Messages; the coach edits and sends.
async function draftFromPoints(c, view) {
  const d = view.draft;
  const picked = d ? d.points.filter(p => !(view.off || []).includes(p.id)) : [];
  if (!picked.length) return;
  const text = window.ReviewPoints.message(picked, d);
  await openMessages(c.id);
  if (_msgClientId !== c.id) return;
  const input = document.querySelector('#msgThread textarea');
  if (!input) return;
  // Anything already being written stays, above the points.
  input.value = input.value.trim() ? input.value.trimEnd() + '\n\n' + text : text;
  input.style.height = Math.min(input.scrollHeight + 4, 360) + 'px';
  input.focus();
}

// ── Food log (GET /api/coach/nutrition/:clientId) ─────────────
// Food-level entries the client logged, with daily totals vs target and
// 7/28-day averages. The server only answers while the client shares
// their food log with you (Settings → Your Coach → Food log).
let _foodLogCache = {}; // clientId -> { nutrition } | { code, message }

async function loadFoodLog(c, { force = false } = {}) {
  if (!force && _foodLogCache[c.id]) return renderFoodLog(c);
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/nutrition/' + encodeURIComponent(c.id) + '?days=28', { headers: authHeaders() });
    const data = await res.json().catch(() => null);
    _foodLogCache[c.id] = res.ok && data && data.success
      ? { nutrition: data.nutrition }
      : { code: data?.error?.code || 'error', message: data?.error?.message || 'Could not load the food log.' };
  } catch {
    _foodLogCache[c.id] = { code: 'network', message: 'Could not reach the server.' };
  }
  if (_selectedClientId === c.id) { renderFoodLog(c); refreshOverviewNutrition(c); }
}

// Repaint only the Overview's Nutrition card (keeps an AI result on the page).
function refreshOverviewNutrition(c) {
  const host = document.getElementById('ovNutritionHost');
  if (host && window.ClientOverviewCards && _selectedClientId === c.id) host.innerHTML = window.ClientOverviewCards.nutritionCard(c);
}

const MEAL_LABELS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks' };
const ADHERENCE = {
  green: ['On track', 'fl-adh--green'], amber: ['Partly on track', 'fl-adh--amber'], red: ['Off track', 'fl-adh--red'],
  logging: ['Logging well (no target)', 'fl-adh--green'], partial: ['Logging some days', 'fl-adh--amber'], low: ['Rarely logs', 'fl-adh--red'],
  unknown: ['No data', ''],
};

function pctText(p) {
  if (p === null || p === undefined) return '';
  return (p > 0 ? '+' : '') + p + '% vs target';
}

function macroLine(t) {
  if (!t) return '—';
  return fmt(t.kcal) + ' kcal · ' + fmt(t.protein) + 'P / ' + fmt(t.carbs) + 'C / ' + fmt(t.fat) + 'F';
}

function renderFoodLog(c) {
  const el = document.getElementById('coachFoodLog');
  if (!el) return;
  const cached = _foodLogCache[c.id];
  const first = (c.clientName || 'This client').split(' ')[0];
  if (!cached || cached.code) {
    const notShared = cached && cached.code === 'coach.nutrition_not_shared';
    el.innerHTML = '<div class="d-card"><div class="d-card-title">Food log</div><p class="ws-empty-note">'
      + (notShared
        ? escapeHtml(first) + ' hasn’t shared their food log with you. They can turn it on in the app: Settings → Your Coach → Food log.'
        : escapeHtml(cached ? cached.message : 'Loading…'))
      + '</p>' + (cached && !notShared ? '<button class="bulk-action-btn" onclick="retryFoodLog()">Try again</button>' : '') + '</div>';
    return;
  }
  const n = cached.nutrition;
  const t = n.target;
  const s7 = n.last7, s28 = n.last28;
  const [adhLabel, adhCls] = ADHERENCE[s28.adherence] || ADHERENCE.unknown;
  const avgRow = (label, k, unit) => '<tr><td>' + label + '</td><td>' + (t && t[k] ? fmt(t[k]) + unit : '—') + '</td>'
    + '<td>' + (s7.average[k] == null ? '—' : fmt(s7.average[k]) + unit) + '<small> ' + escapeHtml(s7.vsTargetPercent ? pctText(s7.vsTargetPercent[k]) : '') + '</small></td>'
    + '<td>' + (s28.average[k] == null ? '—' : fmt(s28.average[k]) + unit) + '<small> ' + escapeHtml(s28.vsTargetPercent ? pctText(s28.vsTargetPercent[k]) : '') + '</small></td></tr>';

  const days = n.days.map(d => {
    const intake = d.intake;
    const dot = d.onTarget === true ? 'is-on' : d.onTarget === false ? 'is-off' : '';
    const label = new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) + (d.today ? ' (today)' : '');
    const byMeal = {};
    d.entries.forEach(e => { (byMeal[e.meal] = byMeal[e.meal] || []).push(e); });
    const body = d.entries.length
      ? Object.keys(MEAL_LABELS).filter(m => byMeal[m]).map(m => '<div class="fl-meal">' + MEAL_LABELS[m] + '</div>'
        + byMeal[m].map(e => '<div class="fl-entry' + (e.flag ? ' is-flagged' : '') + '">'
          + '<span class="fl-name">' + escapeHtml(e.name) + (e.brand ? ' <small>' + escapeHtml(e.brand) + '</small>' : '')
          + (e.fromCoach ? ' <span class="fl-plan' + (e.confirmed ? ' is-eaten' : '') + '" title="From your meal plan: ' + escapeHtml(e.fromCoach.meal) + '">'
            + (e.fromCoach.plannedGrams != null && Math.abs((e.grams || 0) - e.fromCoach.plannedGrams) > 0.5 ? 'plan · changed from ' + Math.round(e.fromCoach.plannedGrams) + ' g' : e.confirmed ? 'plan · eaten' : 'plan · not confirmed')
            + '</span>' : '')
          + (e.amount ? ' <small>· ' + escapeHtml(e.amount) + ' ' + escapeHtml(e.unit || 'g') + '</small>' : '')
          + (e.flag ? ' <span class="fl-flag" title="Calories don’t match the macros (4P + 4C + 9F) — check this food">⚠ check</span>' : '') + '</span>'
          + '<span class="fl-src">' + escapeHtml(String(e.source || '').toUpperCase()) + '</span>'
          + (e.grams > 0 && e.source !== 'coach' ? '<button class="fl-approve" data-approve="' + escapeHtml(d.date + '|' + e.id) + '" title="Add to the foods you approve for clients">Approve</button>' : '<span></span>')
          + '<span class="fl-macros">' + fmt(e.kcal) + ' kcal · ' + fmt(e.protein, 1) + 'P ' + fmt(e.carbs, 1) + 'C ' + fmt(e.fat, 1) + 'F</span></div>').join('')).join('')
      : '';
    const extra = d.notFromFoodsKcal > 20 ? '<p class="fl-note">+' + fmt(d.notFromFoodsKcal) + ' kcal logged as quick macros, not as foods.</p>' : '';
    return '<details class="fl-day"' + (d.today ? ' open' : '') + '><summary>'
      + '<span class="fl-dot ' + dot + '" aria-hidden="true"></span>'
      + '<span class="fl-date">' + escapeHtml(label) + '</span>'
      + '<span class="fl-total">' + (d.logged ? escapeHtml(macroLine(intake)) : 'Not logged') + '</span></summary>'
      + (body || extra ? body + extra : '<p class="fl-note">Nothing logged.</p>') + '</details>';
  }).join('');

  el.innerHTML = '<div class="d-card"><div class="d-card-title">Food log · last 28 days'
    + ' <span class="fl-adh ' + adhCls + '">' + escapeHtml(adhLabel) + '</span>'
    + ' <span class="fl-actions"><button class="capsule-chip" onclick="exportFoodLogCsv()">Export CSV</button>'
    + ' <button class="capsule-chip" onclick="retryFoodLog()">Refresh</button></span></div>'
    + '<label class="fl-hide"><input type="checkbox" id="flHideNumbers"' + (c.hideNutritionNumbers ? ' checked' : '') + '> '
    + 'Log only: hide calorie and macro numbers in ' + escapeHtml(first) + '’s app (they still log foods; you still see everything)</label>'
    + '<div class="d-stat-grid">'
    + stat('Days logged (7d)', s7.daysLogged + '/' + s7.days)
    + stat('Days logged (28d)', s28.daysLogged + '/' + s28.days)
    + stat('On target (28d)', s28.onTargetDays == null ? '—' : s28.onTargetDays + '/' + s28.daysLogged)
    + stat('Avg kcal (7d)', s7.average.kcal == null ? '—' : fmt(s7.average.kcal))
    + '</div>'
    + '<table class="fl-avg"><thead><tr><th></th><th>Target</th><th>7-day avg</th><th>28-day avg</th></tr></thead><tbody>'
    + avgRow('Calories', 'kcal', '') + avgRow('Protein', 'protein', 'g') + avgRow('Carbs', 'carbs', 'g') + avgRow('Fat', 'fat', 'g')
    + '</tbody></table>'
    + '<p class="ws-empty-note">Averages cover logged days only and leave out today. “On target” = calories within ±10% and protein at least 90% of target.'
    + (t ? '' : ' No macro target set yet, so adherence is based on logging only.') + '</p>'
    + '</div><div class="d-card"><div class="d-card-title">Days</div>' + days + '</div>'
    + '<div id="coachFoodsCard"></div>';
  el.querySelectorAll('[data-approve]').forEach(b => b.addEventListener('click', () => approveEntry(c, b.dataset.approve)));
  document.getElementById('flHideNumbers')?.addEventListener('change', async e => {
    const on = e.target.checked;
    e.target.disabled = true;
    if (await patchClient(c.id, { hideNutritionNumbers: on })) c.hideNutritionNumbers = on;
    else e.target.checked = !on;
    e.target.disabled = false;
  });
  loadCoachFoods(c);
}

// ── Coach-approved foods (/api/coach/foods) ───────────────────
// Foods you checked and recommend. They rank first in the client's food
// search, marked "Coach". Approving a logged food copies its per-100 g
// numbers (worked out from the amount logged).
let _coachFoods = null;

const COACH_FOOD_NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'sodiumMg', 'ironMg', 'calciumMg', 'potassiumMg', 'magnesiumMg', 'vitDUg', 'b12Ug'];

function entryToCoachFood(e) {
  const per100 = {};
  COACH_FOOD_NUTRIENTS.forEach(k => { if (typeof e[k] === 'number') per100[k] = Math.round((e[k] * 100 / e.grams) * 10) / 10; });
  per100.kcal = Math.round(per100.kcal || 0);
  const servings = e.unit && e.unit !== 'g' && e.unit !== 'ml' && e.amount > 0
    ? [{ label: e.unit, grams: Math.round((e.grams / e.amount) * 10) / 10 }] : [];
  return { name: e.name, brand: e.brand || '', per100, servings };
}

async function approveEntry(c, key) {
  const [date, id] = key.split('|');
  const day = (_foodLogCache[c.id]?.nutrition?.days || []).find(d => d.date === date);
  const e = day && day.entries.find(x => x.id === id);
  if (!e) return;
  const food = entryToCoachFood(e);
  const first = (c.clientName || 'this client').split(' ')[0];
  const forAll = confirm('Approve "' + e.name + '" (' + food.per100.kcal + ' kcal · ' + food.per100.protein + 'P / ' + food.per100.carbs + 'C / ' + food.per100.fat + 'F per 100 g)?\n\nOK = share with all your clients\nCancel = only ' + first);
  await saveCoachFood(slugId(e.name), { ...food, audience: forAll ? 'all' : 'selected', clientUids: forAll ? [] : [c.id] }, c);
}

function slugId(name) {
  const base = String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'food';
  return base + '-' + Math.random().toString(36).slice(2, 6);
}

async function saveCoachFood(id, body, c) {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/foods/' + encodeURIComponent(id), { method: 'PUT', headers: authHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not save the food.');
    _coachFoods = null;
    loadCoachFoods(c);
  } catch (err) {
    alert(err.message);
  }
}

async function loadCoachFoods(c) {
  const el = document.getElementById('coachFoodsCard');
  if (!el) return;
  if (!_coachFoods) {
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/foods', { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      _coachFoods = res.ok && data?.success ? data.foods : [];
    } catch { _coachFoods = []; }
  }
  if (_selectedClientId !== c.id) return;
  const mine = _coachFoods.filter(f => f.audience !== 'selected' || (f.clientUids || []).includes(c.id));
  el.innerHTML = '<div class="d-card"><div class="d-card-title">Approved foods ' + escapeHtml((c.clientName || '').split(' ')[0]) + ' sees first</div>'
    + (mine.length ? mine.map(f => '<div class="fl-entry"><span class="fl-name">' + escapeHtml(f.name) + (f.brand ? ' <small>' + escapeHtml(f.brand) + '</small>' : '') + '</span>'
      + '<span class="fl-src">' + (f.audience === 'all' ? 'ALL' : 'THIS CLIENT') + '</span>'
      + '<span class="fl-macros">' + fmt(f.per100.kcal) + ' kcal · ' + fmt(f.per100.protein, 1) + 'P ' + fmt(f.per100.carbs, 1) + 'C ' + fmt(f.per100.fat, 1) + 'F /100' + escapeHtml(f.basis || 'g') + '</span>'
      + '<button class="fl-approve" data-remove-food="' + escapeHtml(f.id) + '">Remove</button></div>').join('')
      : '<p class="ws-empty-note">None yet. Use "Approve" on a logged food, or add one below.</p>')
    + '<details class="fl-add"><summary>Add a food</summary>'
    + '<div class="fl-add-grid fl-add-grid--2">'
    + '<input id="cfName" class="coach-input" placeholder="Name, e.g. Skyr naturel" maxlength="120">'
    + '<input id="cfBrand" class="coach-input" placeholder="Brand (optional)" maxlength="80"></div>'
    + '<div class="fl-add-grid fl-add-grid--4">'
    + ['kcal', 'protein', 'carbs', 'fat'].map(k => '<input id="cf_' + k + '" class="coach-input" type="number" min="0" step="any" placeholder="' + k + ' / 100 g">').join('')
    + '</div><div class="fl-add-grid fl-add-grid--2">'
    + '<input id="cfServing" class="coach-input" placeholder="Serving (optional), e.g. 1 beker">'
    + '<input id="cfServingG" class="coach-input" type="number" min="0" step="any" placeholder="grams"></div>'
    + '<label class="fl-add-all"><input type="checkbox" id="cfAll"> Share with all clients (otherwise only this client)</label>'
    + '<button class="bulk-action-btn" id="cfSave">Save food</button></details></div>';
  el.querySelectorAll('[data-remove-food]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Remove this food from your approved list? Clients stop seeing it.')) return;
    await coachFetch(SERVER_URL + '/api/coach/foods/' + encodeURIComponent(b.dataset.removeFood), { method: 'DELETE', headers: authHeaders() });
    _coachFoods = null;
    loadCoachFoods(c);
  }));
  document.getElementById('cfSave')?.addEventListener('click', () => {
    const v = id => document.getElementById(id)?.value?.trim() || '';
    const per100 = {};
    ['kcal', 'protein', 'carbs', 'fat'].forEach(k => { if (v('cf_' + k) !== '') per100[k] = Number(v('cf_' + k)); });
    const forAll = document.getElementById('cfAll')?.checked;
    const servings = v('cfServing') && Number(v('cfServingG')) > 0 ? [{ label: v('cfServing'), grams: Number(v('cfServingG')) }] : [];
    saveCoachFood(slugId(v('cfName')), { name: v('cfName'), brand: v('cfBrand'), per100, servings, audience: forAll ? 'all' : 'selected', clientUids: forAll ? [] : [c.id] }, c);
  });
}

// CSV of the client's food log (last 90 days) and weekly averages, built
// in the browser from the same endpoint (same access checks).
async function exportFoodLogCsv() {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (!c || !window.FoodCore) return;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/nutrition/' + encodeURIComponent(c.id) + '?days=90', { headers: authHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not load the food log.');
    const n = data.nutrition;
    const entries = n.days.flatMap(d => d.entries);
    const rows = [
      ...window.FoodCore.foodLogRows(entries),
      [],
      ['Daily totals'],
      ['Date', 'Logged', 'kcal', 'Protein (g)', 'Carbs (g)', 'Fat (g)', 'Not from foods (kcal)', 'On target'],
      ...n.days.slice().reverse().map(d => [d.date, d.logged ? 'yes' : 'no', d.intake?.kcal ?? '', d.intake?.protein ?? '', d.intake?.carbs ?? '', d.intake?.fat ?? '',
        d.notFromFoodsKcal || '', d.onTarget === null ? '' : (d.onTarget ? 'yes' : 'no')]),
      [],
      ['Weekly averages'],
      ...window.FoodCore.weeklyAverages(n.days, n.target),
    ];
    const blob = new Blob(['\ufeff' + window.FoodCore.toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'food-log_' + String(c.clientName || c.id).replace(/[^A-Za-z0-9_-]+/g, '-') + '_' + n.today + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (err) {
    alert(err.message);
  }
}

function retryFoodLog() {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (c) { delete _foodLogCache[c.id]; loadFoodLog(c, { force: true }); }
}

function macroField(label, id, value) {
  return '<label style="display:flex;flex-direction:column;gap:3px;font-size:0.72rem;color:var(--text-muted);font-weight:600;">'
    + label + '<input type="number" min="0" id="' + id + '" value="' + (value ?? '') + '" class="coach-input" style="margin:0;">'
    + '</label>';
}

// The summary is "2400 kcal · 180P / 250C / 70F" plus an optional " — note".
function noteFromSummary(summary) {
  const i = String(summary || '').indexOf(' — ');
  return i >= 0 ? summary.slice(i + 3) : '';
}

async function saveClientMacros() {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const read = id => Number(document.getElementById(id)?.value);
  const targets = { calories: read('macroCalories'), protein: read('macroProtein'), carbs: read('macroCarbs'), fat: read('macroFat') };
  if (!Object.values(targets).every(v => Number.isFinite(v) && v > 0)) { alert('Fill in calories, protein, carbs and fat.'); return; }
  const note = document.getElementById('macroNotes')?.value?.trim() || '';
  const summary = targets.calories + ' kcal · ' + targets.protein + 'P / ' + targets.carbs + 'C / ' + targets.fat + 'F' + (note ? ' — ' + note : '');
  // Sending one set of targets replaces any day-type plan, so the client's
  // Macros tab stops following the old one.
  if (!(await patchClient(client.id, { macroTargets: targets, macroPlan: null, nutritionSummary: summary }))) return;
  client.macroTargets = targets;
  client.macroPlan = null;
  client.currentNutritionSummary = summary;
  alert('Targets sent to ' + client.clientName + '.');
  renderNutrition(client);
  renderOverview(client);
}

// ── Macro targets by day type ─────────────────────────────────
// Grams per day type (calories follow from them) plus a weekly pattern of
// which day type each weekday is. Stored as macroPlan on the client's
// assignment; the client's Macros tab uses it straight away.
const MACRO_DAY_TYPES = [
  { key: 'training', label: 'Training', hint: 'required' },
  { key: 'rest', label: 'Rest' },
  { key: 'high', label: 'High carb' },
  { key: 'low', label: 'Low carb' },
];
const MACRO_WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
let _macroModeByClient = {}; // clientId -> 'single' | 'days' (unsent choice)

function setMacroMode(mode) {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  _macroModeByClient[client.id] = mode;
  renderNutrition(client);
}

function macroKcal(p, c, f) {
  return (Number(p) || 0) * 4 + (Number(c) || 0) * 4 + (Number(f) || 0) * 9;
}

function macroPlanEditor(plan, single) {
  // Starting point: the saved plan, else the single targets as the training day.
  const days = plan?.days || (single?.protein ? { training: single } : {});
  const schedule = plan?.schedule || {};
  const cell = (type, macro) => '<input type="number" min="0" inputmode="numeric" class="coach-input mt-num" id="mp_' + type + '_' + macro + '"'
    + ' value="' + (days[type]?.[macro] ?? '') + '" aria-label="' + type + ' ' + macro + ' (g)" oninput="updateMacroPlanKcal(\'' + type + '\')">';
  const rows = MACRO_DAY_TYPES.map(t => {
    const d = days[t.key] || {};
    const kcal = d.protein != null ? macroKcal(d.protein, d.carbs, d.fat) : '';
    return '<div class="mt-row"><span class="mt-day">' + t.label + (t.hint ? '<small>' + t.hint + '</small>' : '') + '</span>'
      + cell(t.key, 'protein') + cell(t.key, 'carbs') + cell(t.key, 'fat')
      + '<span class="mt-kcal" id="mp_' + t.key + '_kcal">' + (kcal ? kcal + '' : '—') + '</span></div>';
  }).join('');
  const options = sel => '<option value="">Client picks</option>' + MACRO_DAY_TYPES.map(t =>
    '<option value="' + t.key + '"' + (sel === t.key ? ' selected' : '') + '>' + t.label + '</option>').join('');
  const week = MACRO_WEEKDAY_KEYS.map((k, i) => '<label class="mt-wd"><span>' + WEEKDAYS[i] + '</span>'
    + '<select class="coach-input" id="mp_wd_' + k + '">' + options(schedule[k] || '') + '</select></label>').join('');
  return '<div class="mt-grid" role="group" aria-label="Grams per day type">'
    + '<div class="mt-row mt-head"><span></span><span>Protein g</span><span>Carbs g</span><span>Fat g</span><span>kcal</span></div>'
    + rows + '</div>'
    + '<p class="ws-empty-note">Leave a row empty if you don’t use that day type.</p>'
    + '<div class="d-card-subtitle">Weekly pattern</div>'
    + '<div class="mt-week">' + week + '</div>';
}

function updateMacroPlanKcal(type) {
  const v = m => document.getElementById('mp_' + type + '_' + m)?.value;
  const out = document.getElementById('mp_' + type + '_kcal');
  const any = ['protein', 'carbs', 'fat'].some(m => v(m) !== '');
  if (out) out.textContent = any ? String(Math.round(macroKcal(v('protein'), v('carbs'), v('fat')))) : '—';
}

// Reads the editor. Returns { plan } or { error }.
function readMacroPlanEditor() {
  const days = {};
  for (const t of MACRO_DAY_TYPES) {
    const raw = ['protein', 'carbs', 'fat'].map(m => document.getElementById('mp_' + t.key + '_' + m)?.value.trim() ?? '');
    if (raw.every(x => x === '')) continue;
    const [protein, carbs, fat] = raw.map(Number);
    if (raw.some(x => x === '') || ![protein, carbs, fat].every(n => Number.isFinite(n) && n >= 0) || !macroKcal(protein, carbs, fat)) {
      return { error: 'Fill in protein, carbs and fat for ' + t.label.toLowerCase() + ' days (or leave the whole row empty).' };
    }
    days[t.key] = { protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat) };
  }
  if (!days.training) return { error: 'Fill in the training day — it’s the fallback for any day type you leave empty.' };
  const schedule = {};
  for (const k of MACRO_WEEKDAY_KEYS) {
    const type = document.getElementById('mp_wd_' + k)?.value || '';
    if (type && !days[type]) {
      const label = MACRO_DAY_TYPES.find(t => t.key === type).label;
      return { error: WEEKDAYS[MACRO_WEEKDAY_KEYS.indexOf(k)] + ' is set to ' + label.toLowerCase() + ', but that row is empty.' };
    }
    schedule[k] = type || null;
  }
  return { plan: { days, schedule, note: document.getElementById('macroNotes')?.value?.trim() || '' } };
}

function macroPlanSummary(plan) {
  const parts = MACRO_DAY_TYPES.filter(t => plan.days[t.key]).map(t => {
    const d = plan.days[t.key];
    return t.label + ' ' + macroKcal(d.protein, d.carbs, d.fat) + ' kcal (' + d.protein + 'P / ' + d.carbs + 'C / ' + d.fat + 'F)';
  });
  return parts.join(' · ') + (plan.note ? ' — ' + plan.note : '');
}

async function saveClientMacroPlan() {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const { plan, error } = readMacroPlanEditor();
  if (error) { alert(error); return; }
  const summary = macroPlanSummary(plan);
  if (!(await patchClient(client.id, { macroPlan: plan, nutritionSummary: summary }))) return;
  // Mirror what the server stores (calories derived, training as the single target).
  for (const d of Object.values(plan.days)) d.calories = macroKcal(d.protein, d.carbs, d.fat);
  client.macroPlan = plan;
  client.macroTargets = { ...plan.days.training };
  client.currentNutritionSummary = summary;
  delete _macroModeByClient[client.id];
  alert('Day targets sent to ' + client.clientName + '.');
  renderNutrition(client);
  renderOverview(client);
}

// ══════════════════════════════════════════════════════════════
// COACH-5: Notes to Client
// ══════════════════════════════════════════════════════════════

// Notes now actually reach the client: POST/GET /api/coach/clients/:id/notes
// (server mirrors each note onto the client's own users/{uid}/coachNotes so
// their app can read it — see traininglog-backend-sync). This used to be
// pure localStorage on the coach's own browser with UI copy claiming
// otherwise; that's gone.
let _clientNotesCache = {}; // clientId -> notes[] | null (null = load error)

function renderNotes(c) {
  const el = document.getElementById('dtab_notes');
  el.innerHTML = '<div class="d-card"><div class="d-card-title">Send Note to ' + (c.clientName?.split(' ')[0] || 'Client') + '</div>'
    + '<textarea id="coachNoteInput" style="width:100%;min-height:100px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-family:inherit;font-size:0.88rem;resize:vertical;margin-bottom:10px;" placeholder="Write a note — the athlete will see this in their app…"></textarea>'
    + '<div style="display:flex;gap:8px;align-items:center;">'
    + '<button class="bulk-action-btn" onclick="saveNote()">' + ic('send') + ' Send note</button>'
    + '<button class="bulk-action-btn bulk-action-btn--brass" onclick="aiDraftIntoNotes()">' + ic('sparkles') + ' AI draft</button>'
    + '<span class="checkin-photo-label" style="margin-left:auto;">&#8984;&crarr; to send</span>'
    + '</div></div>'
    + '<div class="d-card"><div class="d-card-title">Note History</div><div id="noteHistoryBody">'
    + '<p style="color:var(--text-muted);font-size:0.85rem;">Loading…</p></div></div>';
  document.getElementById('coachNoteInput')?.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); saveNote(); }
  });
  loadClientNotes(c.id);
}

async function loadClientNotes(clientId) {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/notes', { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
    _clientNotesCache[clientId] = Array.isArray(data.notes) ? data.notes : [];
  } catch {
    _clientNotesCache[clientId] = null;
  }
  if (_selectedClientId === clientId) renderNoteHistory(clientId);
}

function renderNoteHistory(clientId) {
  const el = document.getElementById('noteHistoryBody');
  if (!el) return;
  const notes = _clientNotesCache[clientId];
  if (notes === null) {
    el.innerHTML = '<p style="color:var(--danger);font-size:0.85rem;">Couldn\'t load note history — check your connection.</p>';
    return;
  }
  el.innerHTML = notes.length ? notes.map(n => {
    const ms = n.createdAt?._seconds ? n.createdAt._seconds * 1000 : n.createdAt;
    const d = ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
    return '<div style="padding:10px 0;border-bottom:1px solid rgba(132,157,144,0.1);">'
      + '<div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:4px;">' + escapeHtml(d) + '</div>'
      + '<div style="font-size:0.85rem;color:var(--text-sec);line-height:1.5;">' + escapeHtml(n.text) + '</div></div>';
  }).join('') : '<p style="color:var(--text-muted);font-size:0.85rem;">No notes yet.</p>';
}

async function saveNote() {
  const textarea = document.getElementById('coachNoteInput');
  const text = textarea?.value?.trim();
  if (!text) { alert('Write a note first.'); return; }
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;

  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(client.id) + '/notes', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      alert(data?.error?.message || 'Could not send note — try again.');
      return;
    }
    if (textarea) textarea.value = '';
    alert('Note sent to ' + client.clientName);
    loadClientNotes(client.id);
  } catch {
    alert('Connection error — try again.');
  }
}

// ══════════════════════════════════════════════════════════════
// COACH-6: Client Invite Flow
// ══════════════════════════════════════════════════════════════
// Used to generate a fake local "PC-XXXX-XXXX" code (localStorage only,
// under coachInvites_{username}) that told the athlete to enter it under
// a "Settings → Connect to Coach" screen that never existed anywhere in
// the app — nothing was ever real here. Replaced with the same real
// invite endpoint convertLead() already uses: the coach enters the
// client's existing Pocket Coach username, a real invite is sent, and it
// shows up for the client to accept in their own app's Settings → Your
// Coach (this is now the desktop-side entry point for what used to also
// be available, just as fake, from the mobile app's Add Client button).

function showInviteModal() {
  let overlay = document.getElementById('inviteOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'inviteOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:5000;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:24px;';
    document.body.appendChild(overlay);
  }

  overlay.innerHTML = '<div style="background:var(--card);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:420px;width:100%;">'
    + '<h3 style="margin:0 0 16px;color:var(--text);">Invite a Client</h3>'
    + '<p style="font-size:0.85rem;color:var(--text-sec);margin-bottom:16px;">They must already have a Pocket Coach account. This sends a real invite — they\'ll see it under Settings → Your Coach in their own app.</p>'
    + '<input type="text" id="inviteClientUsername" placeholder="Their Pocket Coach username" style="width:100%;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-size:0.95rem;margin-bottom:16px;">'
    + '<div id="inviteModalError" style="color:var(--danger);font-size:0.82rem;margin-bottom:10px;min-height:1.1em;"></div>'
    + '<button id="inviteModalSendBtn" onclick="sendCoachInvite()" style="width:100%;padding:12px;border-radius:10px;border:none;background:var(--primary);color:#fff;font-weight:700;cursor:pointer;margin-bottom:8px;">Send Invite</button>'
    + '<button onclick="document.getElementById(\'inviteOverlay\').remove()" style="width:100%;padding:10px;border-radius:10px;border:1px solid var(--border);background:transparent;color:var(--text-muted);cursor:pointer;">Cancel</button>'
    + '</div>';
  document.getElementById('inviteClientUsername')?.focus();
}

async function sendCoachInvite() {
  const input = document.getElementById('inviteClientUsername');
  const errorEl = document.getElementById('inviteModalError');
  const btn = document.getElementById('inviteModalSendBtn');
  const username = input?.value?.trim();
  if (!username) { if (errorEl) errorEl.textContent = 'Enter a username.'; return; }

  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  if (errorEl) errorEl.textContent = '';

  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/invite', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ clientUsername: username })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      if (errorEl) errorEl.textContent = data?.error?.message || 'Could not send invite.';
      if (btn) { btn.disabled = false; btn.textContent = 'Send Invite'; }
      return;
    }
    document.getElementById('inviteOverlay')?.remove();
    alert('Invite sent to ' + username + ' — they\'ll appear in your roster once they accept.');
    loadClients();
  } catch {
    if (errorEl) errorEl.textContent = 'Connection error — try again.';
    if (btn) { btn.disabled = false; btn.textContent = 'Send Invite'; }
  }
}


// ══════════════════════════════════════════════════════════════
// COACH-7: AI Coach Assistant
// ══════════════════════════════════════════════════════════════

// Only real, shared data goes to the AI. Anything the client hasn't shared
// is left out rather than filled with a plausible-looking default.
function aiClientContext(client) {
  const d = _clientDetails[client.id] || {};
  const checkIns = d.checkIns || [];
  const ci = checkIns[0] || client.latestCheckInData || null;
  const bw = d.bodyweight || [];
  return { d, checkIns, ci, bw };
}

function aiBox(title, body, color) {
  return '<div style="background:var(--surface);border-left:3px solid ' + color + ';border-radius:0 10px 10px 0;padding:12px;margin-top:8px;">'
    + '<div style="font-size:0.72rem;font-weight:700;color:' + color + ';text-transform:uppercase;margin-bottom:6px;">' + title + '</div>'
    + '<div style="font-size:0.85rem;color:var(--text-sec);line-height:1.5;white-space:pre-wrap;">' + escapeHtml(body) + '</div></div>';
}

async function aiAnalyse() {
  if (typeof window.markAiUserAction === 'function') window.markAiUserAction('checkin-summary');
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const { checkIns, ci, bw } = aiClientContext(client);
  const box = document.getElementById('aiResultBox');
  if (!ci || ci.sleep == null || ci.energy == null || ci.stress == null) {
    if (box) box.innerHTML = '<p class="ws-empty-note">Needs a shared check-in with sleep, energy and stress scores.</p>';
    return;
  }
  const thisWeek = ci.bodyweight ?? client.currentBodyweight;
  if (thisWeek == null || client.compliancePercent == null) {
    if (box) box.innerHTML = '<p class="ws-empty-note">Needs shared bodyweight and compliance (the client has one of these switched off or not logged yet).</p>';
    return;
  }
  const lastWeekEntry = bw.length >= 2 ? bw[bw.length - 2] : null;
  if (box) box.innerHTML = '<p style="color:var(--text-muted);font-size:0.82rem;">Analysing check-in…</p>';

  try {
    const res = await coachFetch(SERVER_URL + '/api/ai/checkin-summary', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        sleep: ci.sleep, energy: ci.energy, stress: ci.stress,
        hunger: ci.hunger, trainingPerformance: ci.trainingPerformance,
        bodyweightThisWeek: thisWeek,
        bodyweightLastWeek: lastWeekEntry ? lastWeekEntry.weight : (checkIns[1]?.bodyweight ?? null),
        compliancePercent: client.compliancePercent,
        goal: client.currentProgram || 'current phase',
        archetype: client.trainingMode || 'general',
        adjustmentNotes: ci.notes || '',
        detail: window.checkInDetail ? window.checkInDetail.detailToText(ci.detail) : ''
      })
    });
    const data = await res.json();
    if (box) box.innerHTML = res.ok ? aiBox('AI Analysis', data.summary || 'No analysis available.', 'var(--primary)')
      : '<p style="color:var(--danger);font-size:0.82rem;">' + escapeHtml(data.error || 'Analysis failed.') + '</p>';
  } catch {
    if (box) box.innerHTML = '<p style="color:var(--danger);font-size:0.82rem;">Failed to analyse — check connection.</p>';
  }
}

function draftPayload(client) {
  const { ci } = aiClientContext(client);
  return {
    clientName: client.clientName,
    archetype: client.trainingMode || 'general',
    currentPhase: client.currentProgram || client.activeProgramName || '',
    compliancePercent: client.compliancePercent,
    checkIn: ci,
    checkInDetail: window.checkInDetail ? window.checkInDetail.detailToText(ci && ci.detail) : '',
    bodyweightChange: client.weeklyWeightChangePercent,
    alerts: (client.alerts || []).map(a => ({ label: a.label, reason: a.reason })),
    currentProgramSummary: client.currentProgram || '',
    currentNutritionSummary: client.currentNutritionSummary || ''
  };
}

let _lastDraft = '';

async function aiDraft() {
  if (typeof window.markAiUserAction === 'function') window.markAiUserAction('coach-draft-message');
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const box = document.getElementById('aiResultBox');
  if (box) box.innerHTML = '<p style="color:var(--text-muted);font-size:0.82rem;">Drafting message…</p>';
  try {
    const res = await coachFetch(SERVER_URL + '/api/ai/coach-draft-message', { method: 'POST', headers: authHeaders(), body: JSON.stringify(draftPayload(client)) });
    const data = await res.json();
    _lastDraft = data.draft || '';
    if (box) box.innerHTML = aiBox('AI Draft Message', _lastDraft || 'No draft available.', 'var(--highlight)')
      + (_lastDraft ? '<button class="bulk-action-btn" style="margin-top:10px;" onclick="useAiDraft()">Use in Notes</button>' : '');
  } catch {
    if (box) box.innerHTML = '<p style="color:var(--danger);font-size:0.82rem;">Failed to draft — check connection.</p>';
  }
}

function aiDraftIntoNotes() {
  const client = _clients.find(c => c.id === _selectedClientId);
  if (!client) return;
  const textarea = document.getElementById('coachNoteInput');
  if (textarea) textarea.value = 'Generating AI draft…';
  coachFetch(SERVER_URL + '/api/ai/coach-draft-message', { method: 'POST', headers: authHeaders(), body: JSON.stringify(draftPayload(client)) })
    .then(r => r.json())
    .then(data => { if (textarea) textarea.value = data.draft || 'Could not generate draft.'; })
    .catch(() => { if (textarea) textarea.value = 'Failed to generate — check connection.'; });
}

function useAiDraft() {
  if (!_lastDraft) return;
  switchDetailTab('notes');
  const textarea = document.getElementById('coachNoteInput');
  if (textarea) { textarea.value = _lastDraft; textarea.focus(); }
}

// ══════════════════════════════════════════════════════════════
// COACH-8: Leads (Client Intake)
// ══════════════════════════════════════════════════════════════
// A "lead" is a pre-signup intake submission (POST /api/intake, no auth
// required on that side) — the person hasn't necessarily created a Pocket
// Coach account yet, so they can't appear in the real client roster above.
// This mirrors ClientIntake's calculation-review screen, ported into this
// dashboard's existing d-card/d-stat visual language instead of its own.

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(n, decimals = 0) {
  if (n == null || Number.isNaN(n)) return '—';
  return Number(n).toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

async function loadLeads() {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/leads', { headers: authHeaders() });
    const data = await res.json();
    _leads = (data.success && Array.isArray(data.leads)) ? data.leads : [];
  } catch {
    _leads = [];
  }
  updateLeadsBadge();
  renderLeadList();
}

function leadIsOpen(l) {
  return l.status !== 'converted' && l.status !== 'dismissed';
}

function updateLeadsBadge() {
  const badge = document.getElementById('railCountProspects');
  if (badge) badge.textContent = String(_leads.filter(leadIsOpen).length);
}

function renderLeadList() {
  const listEl = document.getElementById('leadList');
  if (!listEl) return;
  let filtered = _leads.filter(l => _leadFilter === 'open' ? leadIsOpen(l) : l.status === _leadFilter);
  const q = (document.getElementById('leadSearch')?.value || '').toLowerCase();
  if (q) filtered = filtered.filter(l => (l.naam || '').toLowerCase().includes(q));

  if (!filtered.length) {
    listEl.innerHTML = '<div class="client-list-loading">'
      + (_leads.length ? 'No prospects here.' : 'No prospects yet. They appear when someone fills in your intake form.') + '</div>';
    return;
  }

  listEl.innerHTML = filtered.map(l => {
    const initials = (l.naam || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const isActive = l.id === _selectedLeadId;
    const createdMs = l.createdAt?._seconds ? l.createdAt._seconds * 1000 : l.createdAt;
    const created = createdMs ? new Date(createdMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—';

    return '<div role="button" tabindex="0" class="client-row' + (isActive ? ' active' : '') + '" onclick="selectLead(\'' + escapeHtml(l.id) + '\')">'
      + '<div class="client-avatar">' + escapeHtml(initials) + '</div>'
      + '<div class="client-info"><div class="client-name">' + escapeHtml(l.naam || 'Unnamed') + '</div>'
      + '<div class="client-meta">' + escapeHtml(created) + ' · ' + escapeHtml(l.status || 'new') + '</div></div>'
      + '</div>';
  }).join('');
}

function selectLead(id) {
  _selectedLeadId = id;
  renderLeadList();
  const lead = _leads.find(l => l.id === id);
  if (!lead) return;

  document.getElementById('leadEmpty').style.display = 'none';
  document.getElementById('leadDetail').style.display = '';

  renderLeadDetail(lead);
}

function kerncijfer(label, value, unit, sub) {
  return '<div class="d-stat"><div class="d-stat-val">' + value + (unit ? ' <span style="font-size:0.6em;">' + escapeHtml(unit) + '</span>' : '') + '</div>'
    + '<div class="d-stat-lbl">' + escapeHtml(label) + '</div>'
    + (sub ? '<div class="d-stat-sub">' + escapeHtml(sub) + '</div>' : '') + '</div>';
}

function mealTable(meals) {
  const rows = (meals || []).map(m => '<tr' + (m.postTraining ? ' class="post-training"' : '') + '>'
    + '<td>Meal ' + m.maaltijd + (m.postTraining ? ' (post-training)' : '') + '</td>'
    + '<td>' + fmt(m.eiwit, 1) + ' g</td><td>' + fmt(m.vet, 1) + ' g</td><td>' + fmt(m.koolhydraten, 1) + ' g</td><td>' + fmt(m.kcal) + ' kcal</td></tr>').join('');
  return '<table class="lead-table"><thead><tr><th>Meal</th><th>Protein</th><th>Fat</th><th>Carbs</th><th>Kcal</th></tr></thead><tbody>'
    + (rows || '<tr><td colspan="5" style="color:var(--text-muted);">No data.</td></tr>') + '</tbody></table>';
}

function renderLeadDetail(lead) {
  const i = lead.intake || {};
  const c = lead.calculations || {};
  const p = i.persoonsgegevens || {};

  const initials = (lead.naam || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const statusBadge = lead.status === 'converted' ? '<span class="detail-status ok">CONVERTED</span>'
    : lead.status === 'dismissed' ? '<span class="detail-status action">DISMISSED</span>'
    : '<span class="detail-status new">LEAD</span>';

  document.getElementById('leadDetailHeader').innerHTML =
    '<div class="detail-avatar">' + escapeHtml(initials) + '</div>'
    + '<div class="detail-info"><div class="detail-name">' + escapeHtml(lead.naam || 'Unnamed') + '</div>'
    + '<div class="detail-meta">' + (p.leeftijd ?? '—') + ' yrs · ' + (p.gewicht ?? '—') + ' kg · ' + (p.vetpercentage ?? '—') + '% body fat · Goal: '
    + escapeHtml(i.doel?.categorie || '—') + (p.email ? ' · ' + escapeHtml(p.email) : '') + '</div></div>'
    + statusBadge;

  const flags = (c.rodeVlaggen || []).length
    ? c.rodeVlaggen.map(v => '<div class="lead-flag lead-flag--' + escapeHtml(v.niveau) + '">' + escapeHtml(v.bericht) + '</div>').join('')
    : '<p style="color:var(--text-muted);font-size:0.85rem;">No flags detected.</p>';

  const motivatie = i.motivatieMindset?.motivatie;
  const mentaleInstelling = i.motivatieMindset?.mentaleInstelling;

  const blessureBlokken = [];
  if (i.blessures?.tekst) blessureBlokken.push('<p><strong>Reported:</strong> ' + escapeHtml(i.blessures.tekst) + '</p>');
  for (const oef of (i.blessures?.vermijdenOefeningen || [])) blessureBlokken.push('<p><strong>Avoid:</strong> ' + escapeHtml(oef) + '</p>');
  for (const conflict of (c.advies?.blessureConflicten || [])) blessureBlokken.push('<p><strong>' + escapeHtml(conflict.oefening) + ':</strong> ' + escapeHtml(conflict.reden) + '</p>');

  const rmRows = (c.rm || []).map(r => '<tr><td>' + escapeHtml(r.oefening) + '</td><td>' + fmt(r.kg, 1) + ' kg</td><td>' + r.herhalingen + '</td><td>' + r.sets + '</td><td>' + fmt(r.geschat1RM, 1) + ' kg</td></tr>').join('');

  const convertCard = lead.status === 'converted'
    ? '<div class="d-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">'
      + '<div style="font-size:0.85rem;color:var(--text-sec);">This lead has been linked to a Pocket Coach account and now appears in your Clients list.</div></div>'
    : lead.status === 'dismissed'
    ? '<div class="d-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">'
      + '<div style="font-size:0.85rem;color:var(--text-sec);">Dismissed — hidden from your active queue, but kept here for reference.</div>'
      + '<button class="sidebar-invite-btn sidebar-invite-btn--ghost" onclick="dismissLead(\'' + lead.id + '\', false)">Restore</button></div>'
    : '<div class="d-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">'
      + '<div style="font-size:0.85rem;color:var(--text-sec);">Once they\'ve created a Pocket Coach account, link them here as a real client.</div>'
      + '<div style="display:flex;gap:8px;">'
      + '<button class="sidebar-invite-btn sidebar-invite-btn--ghost" onclick="dismissLead(\'' + lead.id + '\', true)">Dismiss</button>'
      + '<button class="sidebar-invite-btn" onclick="convertLead(\'' + lead.id + '\')">Convert to Client</button>'
      + '</div></div>';

  document.getElementById('leadDetailBody').innerHTML =
    convertCard
    + '<div class="d-card"><div class="d-card-title">Key Numbers</div><div class="d-stat-grid">'
    + kerncijfer('BMR', fmt(c.bmr), 'kcal')
    + kerncijfer('Maintenance/day', fmt(c.onderhoudPerDag), 'kcal')
    + kerncijfer('Target — rest day', fmt(c.beoogdeInnameRustdag), 'kcal', c.bereiken ? 'range ' + fmt(c.bereiken.beoogdeInname.min) + '–' + fmt(c.bereiken.beoogdeInname.max) + ' kcal' : '')
    + kerncijfer('Target — training day', fmt(c.beoogdeInnameTrainingsdag), 'kcal')
    + kerncijfer('Protein', fmt(c.macros?.eiwit, 1), 'g', c.bereiken ? 'range ' + fmt(c.bereiken.eiwit.min) + '–' + fmt(c.bereiken.eiwit.maxSlank) + ' g' : '')
    + kerncijfer('Fat', fmt(c.macros?.vet, 1), 'g', c.bereiken ? 'range ' + fmt(c.bereiken.vet.min) + '–' + fmt(c.bereiken.vet.max) + ' g' : '')
    + kerncijfer('Carbs — rest day', fmt(c.macros?.koolhydratenRustdag, 1), 'g')
    + kerncijfer('Carbs — training day', fmt(c.macros?.koolhydratenTrainingsdag, 1), 'g')
    + '</div></div>'

    + '<div class="d-card"><div class="d-card-title">Flags</div>' + flags + '</div>'

    + ((motivatie || mentaleInstelling) ? '<div class="d-card"><div class="d-card-title">Motivation &amp; Mindset</div>'
      + (motivatie ? '<p><strong>Motivation:</strong> ' + escapeHtml(motivatie) + '</p>' : '')
      + (mentaleInstelling ? '<p><strong>Mentality:</strong> ' + escapeHtml(mentaleInstelling) + '</p>' : '')
      + '</div>' : '')

    + (c.advies?.splitsdagen ? '<div class="d-card"><div class="d-card-title">Training Advice</div>'
      + '<p><strong>Suggested split (' + (c.instellingenGebruikt?.trainingsdagenPerWeek ?? '—') + 'x/week):</strong> ' + escapeHtml(c.advies.splitsdagen.naam) + '</p>'
      + '<p>' + c.advies.splitsdagen.dagen.map(escapeHtml).join(' → ') + '</p></div>' : '')

    + '<div class="d-card"><div class="d-card-title">Nutrition — Rest Day vs. Training Day</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">'
    + '<div><p style="font-weight:600;margin-bottom:6px;">Rest day</p>' + mealTable(c.maaltijdVerdeling?.rustdag) + '</div>'
    + '<div><p style="font-weight:600;margin-bottom:6px;">Training day</p>' + mealTable(c.maaltijdVerdeling?.trainingsdag) + '</div>'
    + '</div></div>'

    + '<div class="d-card"><div class="d-card-title">Injuries &amp; Notes</div>'
    + (blessureBlokken.join('') || '<p style="color:var(--text-muted);font-size:0.85rem;">No injuries reported.</p>') + '</div>'

    + '<div class="d-card"><div class="d-card-title">Strength (' + fmt(c.frameSize?.enkelomtrek, 1) + ' cm ankle — '
    + (c.frameSize?.binnenNorm ? 'within norm' : 'outside norm') + ')</div>'
    + '<table class="lead-table"><thead><tr><th>Exercise</th><th>Kg</th><th>Reps</th><th>Sets</th><th>Est. 1RM</th></tr></thead>'
    + '<tbody>' + (rmRows || '<tr><td colspan="5" style="color:var(--text-muted);">No strength data.</td></tr>') + '</tbody></table></div>';
}

// Converts a lead into a real roster client by calling the actual
// coach-client invite endpoint (POST /api/coach/clients/invite) — this is
// the real, server-verified relationship, not the local invite-code demo
// above (COACH-6). Requires the prospect to already have a Pocket Coach
// account; the coach asks them for their username directly (e.g. via the
// email/WhatsApp thread the intake generated).
async function convertLead(leadId) {
  const lead = _leads.find(l => l.id === leadId);
  if (!lead) return;

  const username = prompt("Enter the client's Pocket Coach username (they must already have an account):");
  if (!username?.trim()) return;

  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/invite', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ clientUsername: username.trim() })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      alert(data?.error?.message || 'Could not send invite.');
      return;
    }

    await coachFetch(SERVER_URL + '/api/coach/leads/' + encodeURIComponent(leadId), {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status: 'converted' })
    }).catch(() => {});

    lead.status = 'converted';
    alert('Invite sent to ' + username.trim() + '. They\'ll appear in your Clients list once they accept it.');
    loadClients();
    renderLeadList();
    renderLeadDetail(lead);
  } catch {
    alert('Connection error — try again.');
  }
}

// Dismiss (or restore) a lead — for spam/test/not-interested submissions
// that don't warrant converting to a client but shouldn't clutter the
// active queue either. Soft state only (PATCH status), same as convertLead
// above: the underlying Firestore document is never deleted, so nothing
// here is a one-way action — a dismissed lead can always be restored.
async function dismissLead(leadId, dismiss) {
  const lead = _leads.find(l => l.id === leadId);
  if (!lead) return;

  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/leads/' + encodeURIComponent(leadId), {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status: dismiss ? 'dismissed' : 'new' })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      alert(data?.error?.message || 'Could not update this lead.');
      return;
    }

    lead.status = dismiss ? 'dismissed' : 'new';
    renderLeadList();
    renderLeadDetail(lead);
  } catch {
    alert('Connection error — try again.');
  }
}

// ── Messages page ────────────────────────────────────────────────────────
// One thread per client: the notes you send (POST …/notes, same as the
// Notes tab) and the client's replies from the app, read together from
// GET /api/coach/clients/:id/messages. Opening a thread marks it read. The
// inbox list comes from the roster (lastMessage*, unreadMessages).
let _msgClientId = null;
let _msgThread = [];

function renderMessageList() {
  const el = document.getElementById('msgThreadList');
  if (!el) return;
  const clients = activeClients().slice().sort((a, b) =>
    String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')) || String(a.clientName || '').localeCompare(String(b.clientName || '')));
  const unread = clients.reduce((n, c) => n + (c.unreadMessages || 0), 0);
  document.getElementById('msgInboxNote').textContent = unread ? unread + ' unread' : 'all read';
  el.innerHTML = clients.length ? clients.map(c => {
    const id = escapeHtml(c.id);
    const last = c.lastMessageText ? (c.lastMessageAuthor === 'coach' ? 'You: ' : '') + c.lastMessageText : 'No messages yet';
    return '<div role="button" tabindex="0" class="client-row' + (c.id === _msgClientId ? ' active' : '') + '" onclick="openMessages(\'' + id + '\')">'
      + '<div class="client-avatar" data-avatar-user="' + escapeHtml(c.clientName || '') + '">' + escapeHtml(initialsOf(c.clientName)) + '</div>'
      + '<div class="client-info"><div class="client-name">' + escapeHtml(c.clientName || 'Unknown') + '</div>'
      + '<div class="msg-preview">' + escapeHtml(last) + '</div></div>'
      + (c.unreadMessages ? '<span class="rail-nav-count msg-unread">' + c.unreadMessages + '</span>' : '') + '</div>';
  }).join('') : '<div class="client-list-loading">No active clients yet.</div>';
}

// keepPlace: redrawn under the coach's hands, so the cursor and scroll stay.
function renderMessageThread(status, { keepPlace = false } = {}) {
  const el = document.getElementById('msgThread');
  const c = _clients.find(x => x.id === _msgClientId);
  if (!el || !c) return;
  const old = el.querySelector('textarea');
  const draft = old?.value || '';
  const cursor = keepPlace && old && document.activeElement === old ? [old.selectionStart, old.selectionEnd] : null;
  const oldScroll = el.querySelector('.msg-scroll');
  const readingAt = keepPlace && oldScroll && oldScroll.scrollHeight - oldScroll.scrollTop - oldScroll.clientHeight > 40 ? oldScroll.scrollTop : null;
  el.innerHTML = '<div class="pod-row"><span class="ws-list-name">' + escapeHtml(c.clientName || 'Client') + '</span>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="selectClient(\'' + escapeHtml(c.id) + '\')">Open client</button></div>'
    + (_msgThread.length
      ? '<div class="ci-msgs msg-scroll">' + _msgThread.map(m => '<div class="ci-msg ci-msg--' + (m.author === 'coach' ? 'coach' : 'client') + '">'
        + '<div class="ci-msg-meta"><b>' + (m.author === 'coach' ? 'You' : escapeHtml(c.clientName || m.authorName || 'Client')) + '</b>'
        + '<span>' + escapeHtml(commentTime(m.createdAt)) + '</span></div>'
        + '<div class="ci-msg-text">' + escapeHtml(m.text) + '</div></div>').join('') + '</div>'
      : '<p class="ws-empty-note">' + escapeHtml(status && !_msgThread.length ? status : 'No messages yet. ' + (c.clientName || 'Your client') + ' gets a notification when you write, and can reply in the app.') + '</p>')
    + '<form class="ci-compose" id="msgCompose">'
    + '<textarea class="d-input ci-compose-input" rows="2" maxlength="4000" placeholder="Write to ' + escapeHtml((c.clientName || 'your client').split(' ')[0]) + '… (Ctrl+Enter to send)" aria-label="Message"></textarea>'
    + '<div class="ci-compose-row"><span class="ci-compose-status' + (status && _msgThread.length ? ' is-error' : '') + '">' + escapeHtml(_msgThread.length ? status || '' : '') + '</span>'
    + '<button type="submit" class="bulk-action-btn">' + ic('send') + ' Send</button></div></form>';
  const input = el.querySelector('textarea');
  input.value = draft;
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMessage(); } });
  el.querySelector('#msgCompose').addEventListener('submit', e => { e.preventDefault(); sendMessage(); });
  // Send later: clock button, pending scheduled bubbles (coach/scheduled-messages.js).
  // Before the scroll is restored, so the bubbles don't move the reading place.
  if (window.ScheduledMessages) window.ScheduledMessages.decorateThread(el, c);
  const list = el.querySelector('.msg-scroll');
  if (list) list.scrollTop = readingAt ?? list.scrollHeight;
  if (cursor) { input.focus({ preventScroll: true }); input.setSelectionRange(cursor[0], cursor[1]); }
}

// Loading a thread also marks it read on the server.
async function fetchThread(clientId) {
  const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/messages', { headers: authHeaders() });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not load the messages.');
  return data.messages || [];
}

function markThreadRead(clientId) {
  _localWrites++; // a roster fetched before this still counts them as unread
  const c = _clients.find(x => x.id === clientId);
  if (c) c.unreadMessages = 0;
  renderMessageList();
  railNavUpdateCounts(alertCounts(), _programs.length);
}

// From the rail, a client's "Message" button, or an inbox row.
async function openMessages(clientId) {
  if (_activeWorkspaceSection !== 'messages' || document.getElementById('clientDetail').style.display !== 'none') railNavGo('messages');
  const c = _clients.find(x => x.id === clientId && x.status !== 'pending');
  if (!c) return;
  _msgClientId = clientId;
  _msgThread = [];
  renderMessageList();
  renderMessageThread('Loading…');
  try {
    const messages = await fetchThread(clientId);
    markThreadRead(clientId);
    if (_msgClientId !== clientId) return;
    _msgThread = messages;
    renderMessageThread();
  } catch (err) {
    if (_msgClientId === clientId) renderMessageThread(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
  }
}

function alertCounts() {
  const linked = activeClients();
  const counts = { all: linked.length, action: 0, watch: 0, ok: 0 };
  linked.forEach(c => { if (counts[c.alertStatus] !== undefined) counts[c.alertStatus]++; });
  return counts;
}

async function sendMessage() {
  const el = document.getElementById('msgThread');
  const input = el.querySelector('textarea');
  const clientId = _msgClientId;
  const c = _clients.find(x => x.id === clientId);
  const text = input.value.trim();
  if (!c || !text) { input.focus(); return; }
  const btn = el.querySelector('[type="submit"]');
  btn.disabled = true;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/notes', {
      method: 'POST', headers: authHeaders(), body: JSON.stringify({ text }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not send the message.');
    const at = new Date().toISOString();
    Object.assign(c, { lastMessageAt: at, lastMessageText: text.replace(/\s+/g, ' ').slice(0, 140), lastMessageAuthor: 'coach' });
    delete _clientNotesCache[clientId];
    if (_msgClientId !== clientId) return;
    _msgThread.push({ id: data.noteId || at, author: 'coach', text, createdAt: at });
    input.value = '';
    renderMessageThread();
    renderMessageList();
    el.querySelector('textarea').focus();
  } catch (err) {
    btn.disabled = false;
    const status = el.querySelector('.ci-compose-status');
    status.classList.add('is-error');
    status.textContent = err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message;
  }
}

// ── Check-in settings and review ─────────────────────────────────────────
// Per client: how often a check-in is expected, and up to 8 questions of
// your own that the client answers with each check-in (PATCH
// /api/coach/clients/:id { checkInSettings }). The app shows the questions
// in the client's Check-in tab.
function checkInSettingsCard(c) {
  const st = c.checkInSettings || {};
  const every = checkInEvery(c);
  const options = [[1, 'Every day'], [3, 'Every 3 days'], [7, 'Every week'], [14, 'Every 2 weeks'], [28, 'Every 4 weeks']];
  if (!options.some(o => o[0] === every)) options.push([every, 'Every ' + every + ' days']);
  return '<details class="d-card ci-settings"' + ((st.questions || []).length ? '' : '') + '><summary class="d-card-title">Check-in settings · '
    + escapeHtml(options.find(o => o[0] === every)[1].toLowerCase()) + ' · ' + (st.questions || []).length + ' question' + ((st.questions || []).length === 1 ? '' : 's') + '</summary>'
    + '<label class="ci-settings-label">How often</label>'
    + '<select id="ciEvery" class="coach-input">' + options.map(o => '<option value="' + o[0] + '"' + (o[0] === every ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>'
    + '<label class="ci-settings-label">Your questions (one per line, up to 8)</label>'
    + '<textarea id="ciQuestions" class="coach-input" rows="4" placeholder="e.g. Any pain or niggles this week?">' + escapeHtml((st.questions || []).join('\n')) + '</textarea>'
    + '<div class="ci-compose-row"><span class="ci-compose-status" id="ciSettingsStatus"></span>'
    + '<button class="bulk-action-btn" onclick="saveCheckInSettings()">Save</button></div></details>';
}

async function saveCheckInSettings() {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (!c) return;
  const questions = document.getElementById('ciQuestions').value.split('\n').map(q => q.trim()).filter(Boolean);
  const status = document.getElementById('ciSettingsStatus');
  if (questions.length > 8) { status.textContent = 'Keep it to 8 questions.'; status.classList.add('is-error'); return; }
  const checkInSettings = { everyDays: Number(document.getElementById('ciEvery').value), questions };
  const ok = await patchClient(c.id, { checkInSettings });
  if (!ok) { status.textContent = 'Could not save. Try again.'; status.classList.add('is-error'); return; }
  c.checkInSettings = checkInSettings;
  renderCheckIn(c);
  railNavUpdateCounts(alertCounts(), _programs.length);
}

async function markCheckInReviewed(clientId, date) {
  const c = _clients.find(x => x.id === clientId);
  if (!c) return;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkins/' + encodeURIComponent(date) + '/reviewed', { method: 'POST', headers: authHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not mark it reviewed.');
    c.reviewedCheckInDate = data.reviewedCheckInDate || date;
  } catch (err) {
    alert(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
    return;
  }
  if (_selectedClientId === clientId && document.getElementById('clientDetail').style.display !== 'none') renderCheckIn(c);
  if (_activeWorkspaceSection === 'checkins') renderCheckinsList();
  railNavUpdateCounts(alertCounts(), _programs.length);
}

// ── Form Checks page (/api/coach/form-checks) ────────────────────────────
// Clients send a video link of a lift from the app. You comment, optionally
// at a moment in the video (seconds or m:ss); the first comment marks it
// reviewed and notifies the client, who can write back.
let _formChecks = null;
let _formChecksError = false;
let _fcId = null;

async function loadFormChecks() {
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/form-checks', { headers: authHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not load the form checks.');
    _formChecks = data.formChecks || [];
    _formChecksError = false;
  } catch (err) {
    _formChecksError = true;
    if (!_formChecks) {
      document.getElementById('fcList').innerHTML = '<div class="client-list-loading">' + escapeHtml(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message) + '</div>';
      return;
    }
  }
  renderFormCheckList();
  if (_fcId) renderFormCheck();
  railNavUpdateCounts(alertCounts(), _programs.length);
}

function fcTime(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// The link with a start time, where the host supports one in the URL.
function fcLinkAt(url, seconds) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    if (seconds != null && /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|loom\.com)$/.test(u.hostname)) {
      if (/vimeo\.com$/.test(u.hostname)) u.hash = 't=' + seconds + 's';
      else u.searchParams.set('t', String(seconds));
    }
    return u.toString();
  } catch { return ''; }
}

function renderFormCheckList() {
  const el = document.getElementById('fcList');
  if (!el || !_formChecks) return;
  const waiting = _formChecks.filter(f => f.status === 'pending').length;
  document.getElementById('fcListNote').textContent = waiting ? waiting + ' waiting' : 'all reviewed';
  el.innerHTML = _formChecks.length ? _formChecks.map(f =>
    '<div role="button" tabindex="0" class="client-row' + (f.id === _fcId ? ' active' : '') + '" onclick="openFormCheck(\'' + escapeHtml(f.id) + '\')">'
    + '<div class="client-avatar">' + escapeHtml(initialsOf(f.clientName)) + '</div>'
    + '<div class="client-info"><div class="client-name">' + escapeHtml(f.exercise) + '</div>'
    + '<div class="msg-preview">' + escapeHtml(f.clientName || 'Client') + ' · ' + escapeHtml(shortDate(f.createdAt)) + '</div></div>'
    + (f.status === 'pending' ? '<span class="rail-nav-count msg-unread">New</span>' : '') + '</div>').join('')
    : '<div class="client-list-loading">No form checks yet. Clients send them from Settings › Your Coach in the app.</div>';
}

function openFormCheck(id) {
  _fcId = id;
  renderFormCheckList();
  renderFormCheck();
}

function renderFormCheck(status) {
  const el = document.getElementById('fcDetail');
  const f = (_formChecks || []).find(x => x.id === _fcId);
  if (!el || !f) return;
  const link = fcLinkAt(f.videoUrl);
  const draft = el.querySelector('textarea')?.value || '';
  el.innerHTML = '<div class="pod-row"><span class="ws-list-name">' + escapeHtml(f.exercise) + ' · ' + escapeHtml(f.clientName || 'Client') + '</span>'
    + (link ? '<a class="bulk-action-btn bulk-action-btn--brass" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">' + ic('video') + ' Watch video</a>' : '') + '</div>'
    + (f.note ? '<p class="checkin-client-quote">&ldquo;' + escapeHtml(f.note) + '&rdquo;</p>' : '')
    + (f.comments.length
      ? '<div class="ci-msgs msg-scroll">' + f.comments.map(m => '<div class="ci-msg ci-msg--' + (m.author === 'coach' ? 'coach' : 'client') + '">'
        + '<div class="ci-msg-meta"><b>' + (m.author === 'coach' ? 'You' : escapeHtml(f.clientName || 'Client')) + '</b>'
        + (Number.isInteger(m.atSeconds) ? '<a class="ca-chip ci-msg-pin" href="' + escapeHtml(fcLinkAt(f.videoUrl, m.atSeconds)) + '" target="_blank" rel="noopener noreferrer">' + ic('clock') + ' ' + fcTime(m.atSeconds) + '</a>' : '')
        + '<span>' + escapeHtml(commentTime(m.createdAt)) + '</span></div>'
        + '<div class="ci-msg-text">' + escapeHtml(m.text) + '</div></div>').join('') + '</div>'
      : '<p class="ws-empty-note">No comments yet. Your first comment marks this reviewed and notifies ' + escapeHtml(f.clientName || 'the client') + '.</p>')
    + '<form class="ci-compose" id="fcCompose">'
    + '<textarea class="d-input ci-compose-input" rows="2" maxlength="1000" placeholder="What should they change?" aria-label="Comment"></textarea>'
    + '<div class="ci-compose-row"><label class="ci-compose-pin"><span>At</span><input id="fcAt" class="d-input fc-at" placeholder="m:ss" inputmode="numeric" aria-label="Moment in the video (optional)"></label>'
    + '<span class="ci-compose-status' + (status ? ' is-error' : '') + '">' + escapeHtml(status || '') + '</span>'
    + '<button type="submit" class="bulk-action-btn">' + ic('send') + ' Send</button></div></form>';
  el.querySelector('textarea').value = draft;
  el.querySelector('#fcCompose').addEventListener('submit', e => { e.preventDefault(); sendFormCheckComment(); });
  const scroller = el.querySelector('.msg-scroll');
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

async function sendFormCheckComment() {
  const el = document.getElementById('fcDetail');
  const id = _fcId;
  const text = el.querySelector('textarea').value.trim();
  const at = document.getElementById('fcAt').value.trim();
  if (!text) { el.querySelector('textarea').focus(); return; }
  if (at && !/^(\d{1,3}:[0-5]\d|\d{1,5})$/.test(at)) { renderFormCheck('Give the moment as seconds or m:ss.'); return; }
  el.querySelector('[type="submit"]').disabled = true;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/form-checks/' + encodeURIComponent(id) + '/comments', {
      method: 'POST', headers: authHeaders(), body: JSON.stringify(at ? { text, atSeconds: at } : { text }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not send the comment.');
    _formChecks = _formChecks.map(f => (f.id === id ? data.formCheck : f));
    el.querySelector('textarea').value = '';
    renderFormCheckList();
    if (_fcId === id) renderFormCheck();
    railNavUpdateCounts(alertCounts(), _programs.length);
  } catch (err) {
    if (_fcId === id) renderFormCheck(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
  }
}

// ── Request a check-in ───────────────────────────────────────────────────
// POST /api/coach/clients/:id/checkin-request notifies the client (at most
// once per 12 hours). The request counts as open until they check in.
function checkInRequestOpen(c) {
  const asked = Date.parse(c?.checkInRequestedAt || '');
  if (!Number.isFinite(asked)) return false;
  const last = Date.parse(c.lastCheckIn || '');
  return !Number.isFinite(last) || last < asked;
}

function paintRequestCheckIn(c) {
  const btn = document.getElementById('requestCheckInBtn');
  if (!btn) return;
  const open = checkInRequestOpen(c);
  btn.disabled = c.status === 'pending' || open;
  btn.textContent = open ? 'Check-in requested ' + shortDate(c.checkInRequestedAt.slice(0, 10)) : 'Request check-in';
  btn.title = c.status === 'pending' ? 'Available once they accept your invite' : open ? 'They have been asked. This clears when they check in.' : 'Sends a notification asking for a check-in';
}

async function requestCheckIn(clientId) {
  const c = _clients.find(x => x.id === clientId);
  if (!c || c.status === 'pending') return;
  try {
    const res = await coachFetch(SERVER_URL + '/api/coach/clients/' + encodeURIComponent(clientId) + '/checkin-request', { method: 'POST', headers: authHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not send the request.');
    c.checkInRequestedAt = data.checkInRequestedAt || new Date().toISOString();
  } catch (err) {
    alert(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);
    return;
  }
  if (_selectedClientId === clientId) paintRequestCheckIn(c);
  if (_activeWorkspaceSection === 'checkins') renderCheckinsList();
}

// ── Videos page: videos shared with clients (/api/coach/videos) ──────────
// Same library as the phone's Coach Ops → Videos. Links only (Loom,
// YouTube, Vimeo, Drive or a video file); clients play them in the app.
const COACH_VIDEO_CATEGORIES = { program: 'Program', diet: 'Diet', cardio: 'Cardio', technique: 'Technique', general: 'General' };
let _coachVideos = null;
let _coachVideoMsg = '';

async function renderCoachVideos() {
  const el = document.getElementById('wsCoachVideos');
  if (!el) return;
  if (!_coachVideos) {
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/videos', { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not load your videos.');
      _coachVideos = data.videos || [];
    } catch (err) {
      el.innerHTML = '<p class="ws-empty-note">' + escapeHtml(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message) + '</p>';
      return;
    }
  }
  const clients = activeClients();
  const audienceText = v => v.audience === 'selected'
    ? (v.clientUids || []).length + ' client' + ((v.clientUids || []).length === 1 ? '' : 's') : 'All clients';
  el.innerHTML = (_coachVideoMsg ? '<p class="ws-empty-note">' + escapeHtml(_coachVideoMsg) + '</p>' : '')
    + (_coachVideos.length ? _coachVideos.map(v =>
      '<div class="ws-list-row"><span class="ws-list-name">' + escapeHtml(v.title) + '</span>'
      + '<span class="ws-side-note">' + escapeHtml(COACH_VIDEO_CATEGORIES[v.category] || 'General') + ' · ' + audienceText(v) + '</span>'
      + (/^https?:\/\//i.test(v.videoUrl || '') ? '<a class="bulk-action-btn bulk-action-btn--ghost" href="' + escapeHtml(v.videoUrl) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '')
      + '<button class="bulk-action-btn bulk-action-btn--ghost" data-remove-video="' + escapeHtml(v.id) + '">Remove</button></div>').join('')
      : '<p class="ws-empty-note">No videos yet. Add a link below and your clients get it in the app.</p>')
    + '<details class="fl-add"><summary>Add a video</summary>'
    + '<div class="fl-add-grid fl-add-grid--2">'
    + '<input id="cvTitle" class="coach-input" placeholder="Title, e.g. How to read your program" maxlength="120">'
    + '<select id="cvCategory" class="coach-input">' + Object.keys(COACH_VIDEO_CATEGORIES).map(k => '<option value="' + k + '">' + COACH_VIDEO_CATEGORIES[k] + '</option>').join('') + '</select></div>'
    + '<input id="cvUrl" class="coach-input" placeholder="Video link (https://…)" maxlength="2000">'
    + '<textarea id="cvMessage" class="coach-input" rows="2" maxlength="2000" style="margin-top:8px;" placeholder="Message with the video (optional)"></textarea>'
    + '<label class="fl-add-all"><input type="checkbox" id="cvAll" checked> Share with all clients</label>'
    + '<div id="cvClients" class="ws-check-grid" hidden>' + (clients.length ? clients.map(c =>
      '<label><input type="checkbox" value="' + escapeHtml(c.id) + '"> ' + escapeHtml(c.clientName || 'Unknown') + '</label>').join('')
      : '<span class="ws-empty-note">No active clients yet.</span>') + '</div>'
    + '<button class="bulk-action-btn" id="cvSave">Save video</button></details>';

  const say = msg => { _coachVideoMsg = msg; renderCoachVideos(); };
  document.getElementById('cvAll').addEventListener('change', e => { document.getElementById('cvClients').hidden = e.target.checked; });
  el.querySelectorAll('[data-remove-video]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Remove this video? Clients stop seeing it.')) return;
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/videos/' + encodeURIComponent(b.dataset.removeVideo), { method: 'DELETE', headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message || 'Could not remove it.');
      _coachVideos = null;
      say('Removed.');
    } catch (err) { say(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message); }
  }));
  document.getElementById('cvSave').addEventListener('click', async () => {
    const v = id => document.getElementById(id).value.trim();
    const forAll = document.getElementById('cvAll').checked;
    const clientUids = forAll ? [] : Array.from(document.querySelectorAll('#cvClients input:checked')).map(i => i.value);
    const status = msg => { el.querySelector('.cv-status')?.remove(); document.getElementById('cvSave').insertAdjacentHTML('afterend', ' <span class="ws-empty-note cv-status">' + escapeHtml(msg) + '</span>'); };
    if (!v('cvTitle')) { status('Give the video a title.'); return; }
    if (!/^https?:\/\//i.test(v('cvUrl'))) { status('Paste the full video link (starting with https://).'); return; }
    if (!forAll && !clientUids.length) { status('Pick at least one client.'); return; }
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/videos', { method: 'POST', headers: authHeaders(),
        body: JSON.stringify({ title: v('cvTitle'), category: v('cvCategory'), videoUrl: v('cvUrl'), message: v('cvMessage'), audience: forAll ? 'all' : 'selected', clientUids }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error?.message || 'Could not save the video.');
      _coachVideos = null;
      say('Saved. Your clients can watch it in the app.');
    } catch (err) { status(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message); }
  });
}

// ── Foods page: every approved food (/api/coach/foods) ───────────────────
// The per-client view of the same list is in a client's Nutrition tab
// (loadCoachFoods), which is also where a food is approved for one client.
async function renderFoodsLibrary(message) {
  const el = document.getElementById('wsFoodsList');
  if (!el) return;
  if (!_coachFoods) {
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/foods', { headers: authHeaders() });
      const data = await res.json().catch(() => null);
      _coachFoods = res.ok && data?.success ? data.foods : [];
    } catch { _coachFoods = []; }
  }
  const nameOf = uid => (_clients.find(c => c.id === uid)?.clientName || 'a client').split(' ')[0];
  const audienceText = f => f.audience !== 'selected' ? 'ALL'
    : (f.clientUids || []).length === 1 ? nameOf(f.clientUids[0]).toUpperCase() : (f.clientUids || []).length + ' CLIENTS';
  el.innerHTML = (message ? '<p class="ws-empty-note">' + escapeHtml(message) + '</p>' : '')
    + (_coachFoods.length ? _coachFoods.map(f => '<div class="fl-entry"><span class="fl-name">' + escapeHtml(f.name) + (f.brand ? ' <small>' + escapeHtml(f.brand) + '</small>' : '') + '</span>'
      + '<span class="fl-src">' + escapeHtml(audienceText(f)) + '</span>'
      + '<span class="fl-macros">' + fmt(f.per100.kcal) + ' kcal · ' + fmt(f.per100.protein, 1) + 'P ' + fmt(f.per100.carbs, 1) + 'C ' + fmt(f.per100.fat, 1) + 'F /100' + escapeHtml(f.basis || 'g') + '</span>'
      + '<button class="fl-approve" data-remove-food="' + escapeHtml(f.id) + '">Remove</button></div>').join('')
      : '<p class="ws-empty-note">None yet. Add one below, or use "Approve" on a food in a client\'s food log.</p>')
    + '<details class="fl-add"><summary>Add a food for all clients</summary>'
    + '<div class="fl-add-grid fl-add-grid--2">'
    + '<input id="lfName" class="coach-input" placeholder="Name, e.g. Skyr naturel" maxlength="120">'
    + '<input id="lfBrand" class="coach-input" placeholder="Brand (optional)" maxlength="80"></div>'
    + '<div class="fl-add-grid fl-add-grid--4">'
    + ['kcal', 'protein', 'carbs', 'fat'].map(k => '<input id="lf_' + k + '" class="coach-input" type="number" min="0" step="any" placeholder="' + k + ' / 100 g">').join('')
    + '</div><div class="fl-add-grid fl-add-grid--2">'
    + '<input id="lfServing" class="coach-input" placeholder="Serving (optional), e.g. 1 beker">'
    + '<input id="lfServingG" class="coach-input" type="number" min="0" step="any" placeholder="grams"></div>'
    + '<p class="ws-empty-note">To approve a food for one client only, use their Nutrition tab.</p>'
    + '<button class="bulk-action-btn" id="lfSave">Save food</button></details>';

  const foodApi = async (id, options, failText) => {
    try {
      const res = await coachFetch(SERVER_URL + '/api/coach/foods/' + encodeURIComponent(id), { headers: authHeaders(), ...options });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success === false) throw new Error(data?.error?.message || failText);
      _coachFoods = null;
      return '';
    } catch (err) { return err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message; }
  };
  el.querySelectorAll('[data-remove-food]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Remove this food from your approved list? Clients stop seeing it.')) return;
    renderFoodsLibrary(await foodApi(b.dataset.removeFood, { method: 'DELETE' }, 'Could not remove the food.') || 'Removed.');
  }));
  document.getElementById('lfSave').addEventListener('click', async () => {
    const v = id => document.getElementById(id).value.trim();
    if (!v('lfName')) { renderFoodsLibrary('Give the food a name.'); return; }
    const per100 = {};
    ['kcal', 'protein', 'carbs', 'fat'].forEach(k => { if (v('lf_' + k) !== '') per100[k] = Number(v('lf_' + k)); });
    const servings = v('lfServing') && Number(v('lfServingG')) > 0 ? [{ label: v('lfServing'), grams: Number(v('lfServingG')) }] : [];
    const body = { name: v('lfName'), brand: v('lfBrand'), per100, servings, audience: 'all', clientUids: [] };
    renderFoodsLibrary(await foodApi(slugId(body.name), { method: 'PUT', body: JSON.stringify(body) }, 'Could not save the food.') || 'Saved. Clients see it first in their food search.');
  });
}

// ── Boot ──────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', checkAuth);
document.getElementById('loginPassword')?.addEventListener('keydown', e => {
  if (e.key === 'Enter') doCoachLogin();
});
