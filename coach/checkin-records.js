/* Client file → Overview: Check-in notes. The coach's own record of each
 * check-in (what you talked about, what you changed), private to you and
 * stored with a one-line snapshot of the program, nutrition, bodyweight and
 * food log at the time. "Also send as a note" posts the same text to the
 * client through the normal notes.
 *
 * API: /api/coach/clients/:id/checkin-records (traininglog-backend
 * src/coachCheckInRecords.js).
 *
 * Uses coach.js globals: coachJson, escapeHtml, ic, shortDate, cardHead,
 * _clientDetails, _selectedClientId, loadClientNotes; and
 * window.ClientOverviewCards.summary.
 */
(function () {
  'use strict';

  const CONTEXT_LABELS = { program: 'Program', nutrition: 'Nutrition', bodyweight: 'Bodyweight', food: 'Food log' };
  const state = {}; // clientId -> { records: [] | null | undefined, error, draft: { date, text, send }, editing, busy, msg }
  const nodes = {}; // clientId -> the card element (kept across Overview repaints so typing isn't lost)

  const st = id => (state[id] = state[id] || { records: undefined, draft: null, editing: null, busy: false, msg: '' });
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const api = id => '/api/coach/clients/' + encodeURIComponent(id) + '/checkin-records';
  const errText = err => (err && err.message === 'Failed to fetch' ? 'Connection error. Try again.' : (err && err.message) || 'Something went wrong. Try again.');

  // Default date: the latest shared check-in when it is from the last 3 days, else today.
  function defaultDate(c) {
    const d = typeof _clientDetails !== 'undefined' ? _clientDetails[c.id] : null;
    const latest = (d && d.checkIns && d.checkIns[0] && d.checkIns[0].date) || c.lastCheckIn || '';
    const t = today();
    const iso = String(latest).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && iso <= t && Date.parse(t) - Date.parse(iso) <= 3 * 86400000) return iso;
    return t;
  }

  async function load(c, force) {
    const s = st(c.id);
    if (s.records !== undefined && !force) return;
    try {
      s.records = (await coachJson(api(c.id))).records || [];
      s.error = '';
    } catch (err) {
      s.records = null;
      s.error = errText(err);
    }
    paint(c);
  }

  function contextHtml(ctx) {
    const keys = Object.keys(CONTEXT_LABELS).filter(k => ctx && ctx[k]);
    if (!keys.length) return '';
    return '<div class="cr-context">' + keys.map(k => '<span><b>' + CONTEXT_LABELS[k] + '</b> ' + escapeHtml(ctx[k]) + '</span>').join('') + '</div>';
  }

  function historyHtml(c, s) {
    if (s.records === undefined) return '<p class="ws-empty-note">Loading…</p>';
    if (s.records === null) return '<p class="ws-empty-note">' + escapeHtml(s.error || 'Could not load your records.') + ' <button type="button" class="pb-link" data-cr="retry">Try again</button></p>';
    if (!s.records.length) return '<p class="ws-empty-note">No check-ins recorded yet. Only you see these.</p>';
    return s.records.map(r => {
      if (s.editing === r.id) {
        return '<div class="cr-item is-editing" data-id="' + escapeHtml(r.id) + '">'
          + '<input type="date" class="coach-input cr-edit-date" value="' + escapeHtml(r.date) + '">'
          + '<textarea class="coach-input cr-edit-text" rows="4" maxlength="4000">' + escapeHtml(r.text) + '</textarea>'
          + '<div class="cr-row"><button type="button" class="bulk-action-btn" data-cr="save-edit">Save</button>'
          + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-cr="cancel-edit">Cancel</button></div></div>';
      }
      return '<div class="cr-item" data-id="' + escapeHtml(r.id) + '">'
        + '<div class="cr-item-head"><span class="ca-chip">' + escapeHtml(shortDate(r.date) || r.date) + '</span>'
        + '<span class="cr-item-actions"><button type="button" class="pb-link" data-cr="edit">Edit</button>'
        + '<button type="button" class="pb-link" data-cr="delete">Delete</button></span></div>'
        + '<p class="cr-text">' + escapeHtml(r.text) + '</p>' + contextHtml(r.context) + '</div>';
    }).join('');
  }

  function build(c) {
    const s = st(c.id);
    if (!s.draft) s.draft = { date: defaultDate(c), text: '', send: false };
    const first = escapeHtml((c.clientName || 'the client').split(' ')[0]);
    const el = document.createElement('div');
    el.className = 'd-card d-card--wide cr-card';
    el.innerHTML = cardHead('Check-in notes', null, null, '<span class="ca-chip">Only you see these</span>')
      + '<div class="cr-form">'
      + '<label class="cr-date">Check-in <input type="date" class="coach-input" data-cr-field="date" value="' + escapeHtml(s.draft.date) + '"></label>'
      + '<textarea class="coach-input" data-cr-field="text" rows="4" maxlength="4000" placeholder="What you went over, what changed, what to watch next week…">' + escapeHtml(s.draft.text) + '</textarea>'
      + '<div class="cr-row">'
      + '<label class="cr-send"><input type="checkbox" data-cr-field="send"' + (s.draft.send ? ' checked' : '') + ' ' + (c.status === 'pending' ? 'disabled' : '') + '> Also send to ' + first + ' as a note</label>'
      + '<span class="cr-msg" role="status"></span>'
      + '<button type="button" class="bulk-action-btn" data-cr="save">' + ic('check') + ' Save</button>'
      + '</div>'
      + '<p class="ws-empty-note">Saved with this week’s program, nutrition, bodyweight and food log, as shown above.</p>'
      + '</div>'
      + '<div class="cr-history"></div>';

    el.addEventListener('input', e => {
      const f = e.target.dataset.crField;
      if (f) st(c.id).draft[f] = f === 'send' ? e.target.checked : e.target.value;
    });
    el.addEventListener('change', e => {
      const f = e.target.dataset.crField;
      if (f) st(c.id).draft[f] = f === 'send' ? e.target.checked : e.target.value;
    });
    el.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && e.target.dataset.crField === 'text') { e.preventDefault(); save(c); }
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-cr]');
      if (!b) return;
      const id = b.closest('.cr-item')?.dataset.id;
      const act = b.dataset.cr;
      if (act === 'save') save(c);
      else if (act === 'retry') { st(c.id).records = undefined; paint(c); load(c, true); }
      else if (act === 'edit') { st(c.id).editing = id; paint(c); }
      else if (act === 'cancel-edit') { st(c.id).editing = null; paint(c); }
      else if (act === 'save-edit') saveEdit(c, id, b.closest('.cr-item'));
      else if (act === 'delete') remove(c, id);
    });
    return el;
  }

  function paint(c) {
    const el = nodes[c.id];
    if (!el) return;
    const s = st(c.id);
    el.querySelector('.cr-history').innerHTML = historyHtml(c, s);
    const msg = el.querySelector('.cr-msg');
    msg.textContent = s.msg || '';
    msg.classList.toggle('is-error', !!s.msgError);
    el.querySelector('[data-cr="save"]').disabled = s.busy;
  }

  function say(c, text, isError) {
    const s = st(c.id);
    s.msg = text;
    s.msgError = !!isError;
    paint(c);
  }

  async function save(c) {
    const s = st(c.id);
    const text = (s.draft.text || '').trim();
    if (!text) return say(c, 'Write something first.', true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.draft.date || '')) return say(c, 'Pick the check-in date.', true);
    s.busy = true;
    say(c, 'Saving…');
    const context = window.ClientOverviewCards && window.ClientOverviewCards.summary ? window.ClientOverviewCards.summary(c) : {};
    let sentNote = false;
    try {
      const res = await coachJson(api(c.id), { method: 'POST', body: JSON.stringify({ date: s.draft.date, text, context }) });
      s.records = [res.record].concat(Array.isArray(s.records) ? s.records : [])
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      if (s.draft.send) {
        try {
          await coachJson('/api/coach/clients/' + encodeURIComponent(c.id) + '/notes', { method: 'POST', body: JSON.stringify({ text }) });
          sentNote = true;
          if (typeof loadClientNotes === 'function') loadClientNotes(c.id);
        } catch (err) {
          s.busy = false;
          s.draft = { date: defaultDate(c), text: '', send: false };
          resetForm(c);
          return say(c, 'Saved, but the note to the client didn’t send: ' + errText(err), true);
        }
      }
      s.draft = { date: defaultDate(c), text: '', send: false };
      resetForm(c);
      s.busy = false;
      say(c, sentNote ? 'Saved and sent as a note.' : 'Saved.');
    } catch (err) {
      s.busy = false;
      say(c, errText(err), true);
    }
  }

  function resetForm(c) {
    const el = nodes[c.id];
    if (!el) return;
    const d = st(c.id).draft;
    el.querySelector('[data-cr-field="date"]').value = d.date;
    el.querySelector('[data-cr-field="text"]').value = '';
    el.querySelector('[data-cr-field="send"]').checked = false;
  }

  async function saveEdit(c, id, item) {
    const text = item.querySelector('.cr-edit-text').value.trim();
    const date = item.querySelector('.cr-edit-date').value;
    if (!text) return say(c, 'Write something first.', true);
    try {
      const res = await coachJson(api(c.id) + '/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ date, text }) });
      const s = st(c.id);
      s.records = s.records.map(r => (r.id === id ? res.record : r))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      s.editing = null;
      say(c, 'Saved.');
    } catch (err) {
      say(c, errText(err), true);
    }
  }

  async function remove(c, id) {
    if (!confirm('Delete this check-in record? This can’t be undone.')) return;
    try {
      await coachJson(api(c.id) + '/' + encodeURIComponent(id), { method: 'DELETE' });
      const s = st(c.id);
      s.records = s.records.filter(r => r.id !== id);
      say(c, 'Deleted.');
    } catch (err) {
      say(c, errText(err), true);
    }
  }

  /** Put the card in `host` (reusing the same element for this client) and load the history. */
  function mount(host, c) {
    if (!host) return;
    if (!nodes[c.id]) nodes[c.id] = build(c);
    host.replaceWith(nodes[c.id]);
    paint(c);
    load(c);
  }

  window.ClientCheckInRecords = { mount };
})();
