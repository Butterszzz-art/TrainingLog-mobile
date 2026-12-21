/* Scheduled coach messages (FEAT-6, coach console).
 *
 * A clock button next to Send in a client's message thread opens "Send
 * later": write the message, then send it before their next check-in,
 * before their next training day, or at a picked date and time, read in
 * their time or yours, optionally every week. Pending messages show at the
 * end of the thread as dashed bubbles ("Scheduled · Thu 07:00 their time")
 * with Edit / Send now / Cancel, and a "Scheduled (n)" row at the top.
 *
 * Server: POST|GET /api/coach/clients/:id/messages/scheduled,
 * PATCH|DELETE /api/coach/messages/scheduled/:id, POST …/:id/send-now. If
 * the server doesn't have these yet (404), the clock button stays hidden.
 *
 * ScheduledMessagesCore is the time maths (no DOM), tested in
 * tests/scheduledMessages.test.js.
 */
(function (global) {
  'use strict';

  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const TEXT_MAX = 2000;
  const MAX_AHEAD_DAYS = 60;
  const SESSION_HOUR = 7;
  const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // ── Core ──────────────────────────────────────────────────────────────────

  function isValidTimeZone(tz) {
    if (typeof tz !== 'string' || !tz) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0); return true; } catch (_) { return false; }
  }

  function deviceTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
  }

  function localParts(date, tz) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const out = {};
    for (const p of fmt.formatToParts(date)) if (p.type !== 'literal') out[p.type] = p.value;
    return {
      year: Number(out.year), month: Number(out.month), day: Number(out.day),
      hour: Number(out.hour) % 24, minute: Number(out.minute), second: Number(out.second),
      weekday: WEEKDAY_NAMES.indexOf(out.weekday) + 1, // ISO 1 = Mon … 7 = Sun
    };
  }

  function offsetAt(ms, tz) {
    const p = localParts(new Date(ms), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }

  // Wall-clock time in tz → Date. A time skipped by DST lands just after.
  function zonedToUtc(parts, tz) {
    const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second || 0);
    let ms = guess - offsetAt(guess, tz);
    const again = guess - offsetAt(ms, tz);
    if (again !== ms) ms = Math.max(ms, again);
    return new Date(ms);
  }

  const pad = n => String(n).padStart(2, '0');

  // ISO → "2026-03-05T07:00" in tz (for <input type="datetime-local">).
  function toLocalInput(iso, tz) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const p = localParts(new Date(ms), tz);
    return p.year + '-' + pad(p.month) + '-' + pad(p.day) + 'T' + pad(p.hour) + ':' + pad(p.minute);
  }

  // "2026-03-05T07:00" read in tz → ISO, or '' when it doesn't parse.
  function fromLocalInput(value, tz) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
    if (!m) return '';
    return zonedToUtc({ year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] }, tz).toISOString();
  }

  // "Thu 07:00" in tz.
  function formatWhen(iso, tz) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const p = localParts(new Date(ms), tz);
    return WEEKDAY_NAMES[p.weekday - 1] + ' ' + pad(p.hour) + ':' + pad(p.minute);
  }

  // "Thu 5 Mar 07:00" when it's more than a week out, else "Thu 07:00".
  function formatWhenLong(iso, tz, now) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    if (ms - (now ? now.getTime() : Date.now()) < 6 * DAY) return formatWhen(iso, tz);
    const p = localParts(new Date(ms), tz);
    const month = new Date(Date.UTC(p.year, p.month - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    return WEEKDAY_NAMES[p.weekday - 1] + ' ' + p.day + ' ' + month + ' ' + pad(p.hour) + ':' + pad(p.minute);
  }

  // "Europe/Amsterdam" → "Amsterdam", "America/Argentina/Buenos_Aires" → "Buenos Aires".
  function cityOf(tz) {
    if (!tz || tz === 'UTC') return 'UTC';
    return String(tz).split('/').pop().replace(/_/g, ' ');
  }

  // "Before their check-in": 1 hour before the next check-in is due
  // (last check-in + their check-in frequency), rolled forward if that has
  // already passed. null when they have never checked in.
  function beforeCheckIn({ lastCheckIn, everyDays, now }) {
    const last = Date.parse(lastCheckIn || '');
    if (!Number.isFinite(last)) return null;
    const every = Number.isInteger(everyDays) && everyDays >= 1 ? everyDays : 7;
    const nowMs = (now || new Date()).getTime();
    let due = last + every * DAY;
    while (due - HOUR <= nowMs) due += every * DAY;
    return new Date(due - HOUR).toISOString();
  }

  // "Before next session": 07:00 their time on their next planned training
  // day (ISO weekdays 1–7), after now. null with no training days.
  function beforeSession({ weekdays, tz, now, hour = SESSION_HOUR }) {
    const days = new Set((weekdays || []).map(Number).filter(d => d >= 1 && d <= 7));
    if (!days.size) return null;
    const zone = isValidTimeZone(tz) ? tz : 'UTC';
    const nowMs = (now || new Date()).getTime();
    for (let i = 0; i <= 8; i++) {
      const p = localParts(new Date(nowMs + i * DAY), zone);
      if (!days.has(p.weekday)) continue;
      const at = zonedToUtc({ year: p.year, month: p.month, day: p.day, hour, minute: 0 }, zone);
      if (at.getTime() > nowMs) return at.toISOString();
    }
    return null;
  }

  // Same checks as the server, so the sheet can say what's wrong first.
  function validate({ text, sendAt, now }) {
    const t = String(text || '').trim();
    if (!t) return 'Write a message first.';
    if (t.length > TEXT_MAX) return 'Messages are limited to ' + TEXT_MAX + ' characters.';
    const ms = Date.parse(sendAt || '');
    if (!Number.isFinite(ms)) return 'Pick a date and time.';
    const nowMs = (now || new Date()).getTime();
    if (ms <= nowMs) return 'Pick a time in the future.';
    if (ms - nowMs > MAX_AHEAD_DAYS * DAY) return 'Messages can be scheduled up to 60 days ahead.';
    return '';
  }

  // "Scheduled · Thu 07:00 their time" (or "my time" when shown in the
  // coach's zone because the client's isn't known).
  function bubbleLabel(msg, { clientTz, coachTz, now } = {}) {
    const theirs = isValidTimeZone(clientTz);
    const tz = theirs ? clientTz : (coachTz || deviceTimeZone());
    const sameZone = theirs && clientTz === (coachTz || deviceTimeZone());
    return 'Scheduled · ' + formatWhenLong(msg.sendAt, tz, now) + (sameZone ? '' : theirs ? ' their time' : ' my time')
      + (msg.repeatWeekly ? ' · every week' : '');
  }

  const Core = {
    TEXT_MAX, isValidTimeZone, deviceTimeZone, localParts, zonedToUtc, toLocalInput, fromLocalInput,
    formatWhen, formatWhenLong, cityOf, beforeCheckIn, beforeSession, validate, bubbleLabel,
  };
  global.ScheduledMessagesCore = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  if (typeof document === 'undefined') return;

  // ── UI ────────────────────────────────────────────────────────────────────

  // coach.js keeps these as top-level `let`/`const`, which other classic
  // scripts see by name but not as window properties.
  /* global SERVER_URL, _clients, _programs, _msgClientId */
  const g = name => {
    if (name === 'SERVER_URL') return typeof SERVER_URL !== 'undefined' ? SERVER_URL : global.SERVER_URL;
    if (name === '_clients') return typeof _clients !== 'undefined' ? _clients : undefined;
    if (name === '_programs') return typeof _programs !== 'undefined' ? _programs : undefined;
    if (name === '_msgClientId') return typeof _msgClientId !== 'undefined' ? _msgClientId : undefined;
    return undefined;
  };
  const esc = s => (typeof global.escapeHtml === 'function' ? global.escapeHtml(s) : String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const icon = name => (global.coachIcon ? global.coachIcon(name) : '');
  const base = () => (g('SERVER_URL') || '') + '/api/coach';
  const headers = () => (typeof global.authHeaders === 'function' ? global.authHeaders() : { 'Content-Type': 'application/json' });
  const doFetch = (url, opts) => (typeof global.coachFetch === 'function' ? global.coachFetch(url, opts) : fetch(url, opts));
  const clients = () => g('_clients') || [];
  const coachTz = () => deviceTimeZone();

  let available = null; // null = unknown, false = server has no endpoints
  const state = {}; // clientId → { messages, clientTz, loaded, loading }

  async function call(method, path, body) {
    const res = await doFetch(base() + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.success === false) {
      const err = new Error((data && data.error && data.error.message) || (res.status === 404 ? 'Not found' : 'Request failed'));
      err.status = res.status;
      err.code = data && data.error && data.error.code;
      throw err;
    }
    return data;
  }

  async function load(clientId) {
    const st = state[clientId] || (state[clientId] = { messages: [], clientTz: null, loaded: false });
    if (st.loading) return st.loading;
    st.loading = call('GET', '/clients/' + encodeURIComponent(clientId) + '/messages/scheduled')
      .then(data => {
        available = true;
        st.messages = data.messages || [];
        st.clientTz = isValidTimeZone(data.clientTz) ? data.clientTz : null;
        st.loaded = true;
        return st;
      })
      .catch(err => {
        // A 404 that isn't "not on your roster" means the route isn't there.
        if (err.status === 404 && err.code !== 'coach.not_linked') available = false;
        st.loaded = true;
        return st;
      })
      .finally(() => { st.loading = null; });
    return st.loading;
  }

  function clientWeekdays(c) {
    const M = global.ProgramModel;
    const program = (g('_programs') || []).find(p => p.id === c.currentProgramId);
    if (!M || !program) return [];
    try {
      const v2 = M.readProgram(program);
      return v2 ? M.stats(v2).weekdays || [] : [];
    } catch (_) {
      return [];
    }
  }

  function everyDays(c) {
    return typeof global.checkInEvery === 'function' ? global.checkInEvery(c) : 7;
  }

  function rerenderThread(clientId) {
    if (g('_msgClientId') === clientId && typeof global.renderMessageThread === 'function') global.renderMessageThread();
  }

  // Called at the end of renderMessageThread: clock button, the pending
  // bubbles and the "Scheduled (n)" row.
  function decorateThread(el, c) {
    if (!el || !c || available === false) return;
    const st = state[c.id];
    if (!st || !st.loaded) {
      load(c.id).then(() => rerenderThread(c.id));
      return;
    }
    if (available === false) return;

    const row = el.querySelector('.ci-compose-row');
    const send = row && row.querySelector('[type="submit"]');
    if (send && !row.querySelector('.sm-later-btn')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bulk-action-btn bulk-action-btn--ghost sm-later-btn';
      b.title = 'Send later';
      b.setAttribute('aria-label', 'Send later');
      b.innerHTML = icon('clock') || '◷';
      b.addEventListener('click', () => openSheet({ clientIds: [c.id], text: el.querySelector('textarea')?.value || '' }));
      row.insertBefore(b, send);
    }

    const pending = st.messages.filter(m => m.status === 'scheduled');
    if (!pending.length) return;
    const head = el.querySelector('.pod-row');
    const summary = document.createElement('button');
    summary.type = 'button';
    summary.className = 'sm-summary';
    summary.innerHTML = (icon('clock') || '') + '<span>Scheduled (' + pending.length + ')</span><span class="sm-summary-next">Next: '
      + esc(bubbleLabel(pending[0], { clientTz: st.clientTz, coachTz: coachTz() }).replace(/^Scheduled · /, '')) + '</span>';
    summary.addEventListener('click', () => {
      const first = el.querySelector('.sm-bubble');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    if (head) head.insertAdjacentElement('afterend', summary);

    let list = el.querySelector('.ci-msgs');
    if (!list) {
      list = document.createElement('div');
      list.className = 'ci-msgs msg-scroll';
      const compose = el.querySelector('#msgCompose');
      el.insertBefore(list, compose);
      const empty = el.querySelector('.ws-empty-note');
      if (empty) empty.remove();
    }
    pending.forEach(m => {
      const b = document.createElement('div');
      b.className = 'ci-msg ci-msg--coach sm-bubble';
      b.dataset.scheduledId = m.id;
      b.innerHTML = '<div class="ci-msg-meta"><b>' + (icon('clock') || '') + ' ' + esc(bubbleLabel(m, { clientTz: st.clientTz, coachTz: coachTz() })) + '</b></div>'
        + '<div class="ci-msg-text">' + esc(m.text) + '</div>'
        + '<div class="sm-bubble-actions">'
        + '<button type="button" class="sm-link" data-sm="edit">Edit</button>'
        + '<button type="button" class="sm-link" data-sm="now">Send now</button>'
        + '<button type="button" class="sm-link sm-link--danger" data-sm="cancel">Cancel</button></div>';
      b.addEventListener('click', e => {
        const a = e.target.closest('[data-sm]');
        if (!a) return;
        const act = a.getAttribute('data-sm');
        if (act === 'edit') openSheet({ clientIds: [c.id], edit: m });
        if (act === 'now') sendNow(c.id, m, a);
        if (act === 'cancel') cancel(c.id, m, a);
      });
      list.appendChild(b);
    });
    list.scrollTop = list.scrollHeight;
  }

  async function sendNow(clientId, m, btn) {
    if (btn) btn.disabled = true;
    try {
      await call('POST', '/messages/scheduled/' + encodeURIComponent(m.id) + '/send-now');
      // The note is now a normal message in the thread: reload both.
      delete state[clientId];
      if (typeof global.openMessages === 'function' && g('_msgClientId') === clientId) global.openMessages(clientId);
    } catch (err) {
      if (btn) btn.disabled = false;
      alert(err.message || 'Could not send it. Try again.');
    }
  }

  async function cancel(clientId, m, btn) {
    if (!confirm('Cancel this scheduled message? It will not be sent.')) return;
    if (btn) btn.disabled = true;
    try {
      await call('DELETE', '/messages/scheduled/' + encodeURIComponent(m.id));
      const st = state[clientId];
      if (st) st.messages = st.messages.filter(x => x.id !== m.id);
      rerenderThread(clientId);
    } catch (err) {
      if (btn) btn.disabled = false;
      alert(err.message || 'Could not cancel it. Try again.');
    }
  }

  // ── Send later sheet ──────────────────────────────────────────────────────

  function close() {
    document.querySelectorAll('.sm-backdrop').forEach(n => n.remove());
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  // opts: { clientIds, text?, edit? (a scheduled message) }
  async function openSheet(opts) {
    const ids = (opts.clientIds || []).filter(Boolean);
    const list = ids.map(id => clients().find(c => c.id === id)).filter(Boolean);
    if (!list.length) return;
    const bulk = list.length > 1;
    const edit = opts.edit || null;
    await Promise.all(list.map(c => (state[c.id] && state[c.id].loaded ? null : load(c.id))));
    if (available === false) { alert('Scheduled messages aren\'t available yet.'); return; }

    const one = list[0];
    const theirTz = bulk ? null : (state[one.id] && state[one.id].clientTz);
    const myTz = coachTz();
    const now = new Date();
    const checkinAt = bulk ? null : beforeCheckIn({ lastCheckIn: one.lastCheckIn, everyDays: everyDays(one), now });
    const sessionAt = bulk ? null : beforeSession({ weekdays: clientWeekdays(one), tz: theirTz || myTz, now });
    const tzKnown = bulk ? list.some(c => state[c.id] && state[c.id].clientTz) : !!theirTz;

    // Editing always shows the picker, set to the message's current time.
    const s = {
      anchor: edit ? 'custom' : (checkinAt ? 'checkin' : sessionAt ? 'session' : 'custom'),
      zone: tzKnown ? 'theirs' : 'mine',
      repeat: edit ? !!edit.repeatWeekly : false,
    };
    const viewTz = () => (s.zone === 'theirs' && theirTz ? theirTz : myTz);
    const first = (one.clientName || 'your client').split(' ')[0];
    const whenText = iso => (iso ? formatWhenLong(iso, theirTz || myTz, now) + (theirTz && theirTz !== myTz ? ' their time' : '') : '');
    // Default for the picker: tomorrow 07:00 on the clock it opens in.
    const tomorrow = () => {
      const p = localParts(new Date(now.getTime() + DAY), theirTz || myTz);
      return zonedToUtc({ year: p.year, month: p.month, day: p.day, hour: SESSION_HOUR, minute: 0 }, theirTz || myTz).toISOString();
    };
    const defaultPick = edit ? edit.sendAt : (sessionAt || tomorrow());

    const option = (key, title, sub, disabled) => '<label class="sm-option' + (disabled ? ' is-disabled' : '') + '">'
      + '<input type="radio" name="smAnchor" value="' + key + '"' + (s.anchor === key ? ' checked' : '') + (disabled ? ' disabled' : '') + '>'
      + '<span><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></span></label>';

    const wrap = document.createElement('div');
    wrap.className = 'sm-backdrop';
    wrap.innerHTML = '<div class="sm-sheet" role="dialog" aria-modal="true" aria-labelledby="smTitle">'
      + '<h2 class="sm-title" id="smTitle">' + (edit ? 'Edit scheduled message' : 'Send later') + '</h2>'
      + '<p class="sm-sub">' + (bulk
        ? 'One message to each of ' + list.length + ' clients, at the same time on their own clock.'
        : 'To ' + esc(one.clientName || 'your client') + (theirTz ? ' · it\'s <span class="sm-their-now"></span> in ' + esc(cityOf(theirTz)) + ' now' : '')) + '</p>'
      + '<textarea class="d-input ci-compose-input sm-text" rows="4" maxlength="' + TEXT_MAX + '" aria-label="Message" placeholder="Write to ' + esc(bulk ? 'your clients' : first) + '…"></textarea>'
      + '<div class="sm-options" role="radiogroup" aria-label="When">'
      + (bulk || edit ? '' : option('checkin', 'Before their check-in', checkinAt ? whenText(checkinAt) + ' · 1 hour before it\'s due' : 'No check-in yet to count from', !checkinAt))
      + (bulk || edit ? '' : option('session', 'Before next session', sessionAt ? whenText(sessionAt) + ' · 07:00 on their next training day' : 'No training days in their program', !sessionAt))
      + option('custom', 'Pick a date and time', 'Any time in the next 60 days', false)
      + '</div>'
      + '<div class="sm-pick">'
      + '<input type="datetime-local" class="coach-input sm-when" aria-label="Date and time">'
      + '<div class="sm-zone" role="group" aria-label="Time zone">'
      + '<button type="button" data-zone="theirs"' + (tzKnown ? '' : ' disabled') + '>Their time</button>'
      + '<button type="button" data-zone="mine">My time</button></div>'
      + '<small class="sm-zone-note"></small></div>'
      + '<label class="sm-repeat"><input type="checkbox" class="sm-repeat-box"' + (s.repeat ? ' checked' : '') + '> Repeat every week</label>'
      + '<div class="sm-actions"><span class="ci-compose-status sm-status" role="status"></span>'
      + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-sm-act="close">Cancel</button>'
      + '<button type="button" class="bulk-action-btn" data-sm-act="save">' + (edit ? 'Save' : 'Schedule') + '</button></div>'
      + '</div>';
    close();
    document.body.appendChild(wrap);
    document.addEventListener('keydown', onKey);

    const $ = sel => wrap.querySelector(sel);
    const text = $('.sm-text');
    text.value = edit ? edit.text : (opts.text || '');
    const when = $('.sm-when');
    const status = $('.sm-status');
    when.value = toLocalInput(defaultPick, viewTz());
    when.min = toLocalInput(now.toISOString(), viewTz());

    const paint = () => {
      wrap.querySelectorAll('.sm-zone [data-zone]').forEach(b => b.classList.toggle('is-on', b.getAttribute('data-zone') === s.zone));
      $('.sm-pick').hidden = s.anchor !== 'custom';
      const nowEl = $('.sm-their-now');
      if (nowEl && theirTz) nowEl.textContent = formatWhen(new Date().toISOString(), theirTz).split(' ')[1];
      const iso = fromLocalInput(when.value, viewTz());
      const note = $('.sm-zone-note');
      if (bulk) {
        note.textContent = s.zone === 'theirs'
          ? 'Each client gets it at this time where they are' + (list.every(c => state[c.id] && state[c.id].clientTz) ? '.' : ' (your time for anyone whose zone isn\'t known yet).')
          : 'Everyone gets it at this time in ' + cityOf(myTz) + '.';
      } else if (!iso) {
        note.textContent = '';
      } else if (s.zone === 'theirs' && theirTz) {
        note.textContent = theirTz === myTz ? 'Same time zone as you (' + cityOf(myTz) + ').' : 'That\'s ' + formatWhenLong(iso, myTz, now) + ' your time (' + cityOf(myTz) + ').';
      } else {
        note.textContent = theirTz && theirTz !== myTz
          ? 'That\'s ' + formatWhenLong(iso, theirTz, now) + ' for ' + first + ' (' + cityOf(theirTz) + ').'
          : tzKnown ? 'In ' + cityOf(myTz) + '.' : first + '\'s time zone isn\'t known yet, so this is your time (' + cityOf(myTz) + ').';
      }
    };
    paint();

    wrap.addEventListener('change', e => {
      if (e.target.name === 'smAnchor') { s.anchor = e.target.value; paint(); }
      if (e.target.classList.contains('sm-repeat-box')) s.repeat = e.target.checked;
    });
    when.addEventListener('input', paint);
    wrap.addEventListener('click', async e => {
      if (e.target === wrap) return close();
      const z = e.target.closest('[data-zone]');
      if (z && !z.disabled) {
        const iso = fromLocalInput(when.value, viewTz());
        s.zone = z.getAttribute('data-zone');
        // Keep the same moment when switching which clock it's shown in.
        if (!bulk && iso) when.value = toLocalInput(iso, viewTz());
        when.min = toLocalInput(new Date().toISOString(), viewTz());
        paint();
        return;
      }
      const act = e.target.closest('[data-sm-act]');
      if (!act) return;
      if (act.getAttribute('data-sm-act') === 'close') return close();
      act.disabled = true;
      const ok = await save();
      if (!ok) act.disabled = false;
    });
    setTimeout(() => text.focus(), 30);

    async function save() {
      status.classList.remove('is-error');
      const msg = text.value.trim();
      const fail = m => { status.textContent = m; status.classList.add('is-error'); return false; };
      const sendAtFor = c => {
        if (s.anchor === 'checkin') return checkinAt;
        if (s.anchor === 'session') return sessionAt;
        const tz = s.zone === 'theirs' ? ((state[c.id] && state[c.id].clientTz) || myTz) : myTz;
        return fromLocalInput(when.value, tz);
      };
      const tzFor = c => (s.zone === 'theirs' || s.anchor !== 'custom' ? ((state[c.id] && state[c.id].clientTz) || myTz) : myTz);
      for (const c of list) {
        const problem = validate({ text: msg, sendAt: sendAtFor(c), now: new Date() });
        if (problem) return fail(bulk ? (c.clientName || 'A client') + ': ' + problem : problem);
      }
      status.textContent = 'Saving…';
      try {
        if (edit) {
          const data = await call('PATCH', '/messages/scheduled/' + encodeURIComponent(edit.id), { text: msg, sendAt: sendAtFor(one), tz: tzFor(one), repeatWeekly: s.repeat });
          const st = state[one.id];
          if (st) st.messages = st.messages.map(m => (m.id === edit.id ? data.message : m)).sort((a, b) => String(a.sendAt).localeCompare(String(b.sendAt)));
        } else {
          const results = await Promise.all(list.map(c => call('POST', '/clients/' + encodeURIComponent(c.id) + '/messages/scheduled', {
            text: msg, sendAt: sendAtFor(c), tz: tzFor(c), anchor: s.anchor, repeatWeekly: s.repeat,
          }).then(d => ({ c, m: d.message })).catch(err => ({ c, err }))));
          results.forEach(r => {
            if (!r.m) return;
            const st = state[r.c.id] || (state[r.c.id] = { messages: [], clientTz: null, loaded: true });
            st.messages = st.messages.concat(r.m).sort((a, b) => String(a.sendAt).localeCompare(String(b.sendAt)));
          });
          const failed = results.filter(r => r.err);
          if (failed.length === results.length) return fail(failed[0].err.message || 'Could not schedule it. Try again.');
          if (failed.length) alert((results.length - failed.length) + ' of ' + results.length + ' scheduled. Not scheduled: ' + failed.map(r => r.c.clientName || 'client').join(', ') + ' (' + failed[0].err.message + ').');
          if (!bulk) {
            const input = document.querySelector('#msgThread textarea');
            if (input && input.value.trim() === msg) input.value = '';
          }
        }
        close();
        if (bulk && typeof opts.onDone === 'function') opts.onDone();
        list.forEach(c => rerenderThread(c.id));
        return true;
      } catch (err) {
        return fail(err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message || 'Could not save. Try again.');
      }
    }
  }

  // The bulk bar's "Send later": hidden when the server has no endpoints.
  async function probe(clientId) {
    if (available !== null || !clientId) return available;
    await load(clientId);
    return available;
  }

  global.ScheduledMessages = {
    decorateThread, openSheet, load, probe,
    isAvailable: () => available !== false,
    _state: state,
    _setAvailable: v => { available = v; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
