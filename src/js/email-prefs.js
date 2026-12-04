/* =============================================================
   EMAIL PREFERENCES (Settings › Reminders › Emails)
   Weekly recap, monthly summary, come-back reminders and coach
   new-client emails. Stored on the server (users/{uid}.emailPrefs via
   GET/PUT /api/email-preferences) because the emails are sent from
   there, and the unsubscribe links in each email change the same
   values. Marketing emails are opt-in: everything starts off unless
   the box was ticked at signup.
   ============================================================= */

(function () {
  'use strict';

  const SELECTOR = 'input[data-email-pref]';

  function _authHeaders() {
    const token = localStorage.getItem('token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  function _note(root, text) {
    const note = root.querySelector('#stEmailPrefsNote');
    if (!note) return;
    note.textContent = text || '';
    note.hidden = !text;
  }

  /** Put server prefs on the switches; unknown keys are ignored. */
  function applyPrefs(root, prefs) {
    root.querySelectorAll(SELECTOR).forEach(input => {
      const key = input.getAttribute('data-email-pref');
      input.checked = !!(prefs && prefs[key]);
      input.disabled = false;
    });
  }

  async function _request(method, body) {
    const res = await fetch(`${window.SERVER_URL}/api/email-preferences`, {
      method,
      headers: _authHeaders(),
      body: body ? JSON.stringify(body) : undefined,
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.error?.message || `Server returned ${res.status}`);
    return data.data.prefs;
  }

  async function _save(root, input) {
    const key = input.getAttribute('data-email-pref');
    const wanted = input.checked;
    input.disabled = true;
    try {
      applyPrefs(root, await _request('PUT', { [key]: wanted }));
      _note(root, '');
    } catch (err) {
      input.checked = !wanted; // put the switch back: nothing changed
      input.disabled = false;
      _note(root, 'Couldn’t save that change. Check your connection and try again.');
    }
  }

  function _bind(root) {
    if (root.dataset.emailPrefsBound) return;
    root.dataset.emailPrefsBound = '1';
    root.addEventListener('change', e => {
      const input = e.target.closest && e.target.closest(SELECTOR);
      if (input) _save(root, input);
    });
  }

  async function renderEmailPrefs() {
    const root = document.getElementById('stEmailPrefs');
    if (!root) return;
    _bind(root);
    if (!window.SERVER_URL || !localStorage.getItem('token')) {
      _note(root, 'Sign in to choose which emails you get.');
      return;
    }
    try {
      applyPrefs(root, await _request('GET'));
      _note(root, '');
    } catch (err) {
      root.querySelectorAll(SELECTOR).forEach(i => { i.disabled = true; });
      _note(root, 'Couldn’t load your email settings. Check your connection and open this page again.');
    }
  }

  if (typeof window !== 'undefined') window.renderEmailPrefs = renderEmailPrefs;
  if (typeof module !== 'undefined' && module.exports) module.exports = { applyPrefs, renderEmailPrefs };
})();
