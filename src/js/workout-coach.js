/* =============================================================
   WORKOUT NOTES AND COMMENTS FOR A COACH (client side)
   Only shown to someone with an active coach.
   - On an exercise (⋮ menu): a note, and a reason for skipping it. Both are
     saved on the workout entry (coachNote, skipReason) and sync with it.
     The coach sees them only while "Workout notes" is on in Your Coach
     (coachSharing.workoutNotes, off until the client turns it on).
   - On the "How did it go?" sheet: reasons for what wasn't done, and a
     comment for the coach.
   - Under a logged workout: the comments with the coach
     (GET/POST /api/client/workout-comments). A notification tap opens them.
   Pure helpers are exported for tests (tests/workoutCoach.test.js).
   ============================================================= */

(function (root) {
  'use strict';

  const SKIP_REASONS = [
    { key: 'pain', label: 'Pain' },
    { key: 'time', label: 'No time' },
    { key: 'equipment', label: 'Machine taken' },
    { key: 'tired', label: 'Too tired' },
    { key: 'other', label: 'Other' },
  ];
  const NOTE_MAX = 300;
  const COMMENT_MAX = 1000;
  const TTL_MS = 60 * 1000;

  // ── pure helpers ─────────────────────────────────────────────────

  const arr = v => (Array.isArray(v) ? v : []);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reasonLabel = key => (SKIP_REASONS.find(r => r.key === key) || {}).label || '';
  const anyDone = entry => arr(entry && entry.completedArray).some(Boolean);
  const isPlanned = w => !!(w && w.metadata && (w.metadata.planned === true || w.metadata.source === 'program'));

  // What the card says under an exercise's name, as plain text lines.
  function entryLines(entry) {
    if (!entry) return [];
    const out = [];
    const from = String(entry.replacedFrom || '').trim();
    if (from && from.toLowerCase() !== String(entry.exercise || '').trim().toLowerCase()) out.push('Swapped from ' + from);
    const reason = reasonLabel(entry.skipReason);
    if (reason && !anyDone(entry)) out.push('Skipped: ' + reason.toLowerCase());
    if (entry.coachNote) out.push('Note: ' + entry.coachNote);
    return out;
  }

  // Exercises of a planned workout with no set ticked off, one per name.
  // → [{ name, indexes, reason }]
  function notDone(workout) {
    if (!isPlanned(workout)) return [];
    const byName = new Map();
    arr(workout.log).forEach((entry, i) => {
      const name = String((entry && entry.exercise) || '').trim();
      if (!name || !arr(entry.repsArray).length) return;
      const item = byName.get(name.toLowerCase()) || { name, indexes: [], reason: '', done: false };
      item.indexes.push(i);
      item.done = item.done || anyDone(entry);
      if (reasonLabel(entry.skipReason)) item.reason = entry.skipReason;
      byName.set(name.toLowerCase(), item);
    });
    return [...byName.values()].filter(x => !x.done).map(({ name, indexes, reason }) => ({ name, indexes, reason }));
  }

  // Set or clear ('' ) the reason. With skipSets the sets still open are
  // marked skipped too, so the session moves on; clearing opens them again.
  function setReason(workout, indexes, reason, skipSets) {
    arr(indexes).forEach(i => {
      const entry = arr(workout && workout.log)[i];
      if (!entry) return;
      const had = !!entry.skipReason;
      if (reasonLabel(reason)) entry.skipReason = reason;
      else delete entry.skipReason;
      if (!skipSets || (!had && !entry.skipReason)) return;
      entry.skippedArray = arr(entry.repsArray).map((_, s) => (arr(entry.completedArray)[s] ? false : !!entry.skipReason));
    });
  }

  function setNote(workout, index, text) {
    const entry = arr(workout && workout.log)[index];
    if (!entry) return;
    const note = String(text || '').trim().slice(0, NOTE_MAX);
    if (note) entry.coachNote = note;
    else delete entry.coachNote;
  }

  function groupByWorkout(comments) {
    const out = {};
    arr(comments).forEach(c => { if (c && c.workoutId) (out[c.workoutId] = out[c.workoutId] || []).push(c); });
    return out;
  }
  const unseen = (list, seenAt) => arr(list).filter(c => c.author === 'coach' && Date.parse(c.createdAt || '') > (Number(seenAt) || 0)).length;

  const api = { SKIP_REASONS, reasonLabel, entryLines, notDone, setReason, setNote, groupByWorkout, unseen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  // ── browser side ─────────────────────────────────────────────────

  const doc = root.document;
  // eslint-disable-next-line no-undef
  const icon = name => (typeof ICONS !== 'undefined' && ICONS[name] ? `<span class="ui-icon" aria-hidden="true">${ICONS[name]}</span>` : '');
  const toast = (msg, kind) => { if (root.showToast) root.showToast(msg, kind); };
  const user = () => root.currentUser || root.localStorage.getItem('fitnessAppUser') || root.localStorage.getItem('username') || '';
  const readJSON = (key, fallback) => { try { return JSON.parse(root.localStorage.getItem(key)) || fallback; } catch { return fallback; } };
  const workoutsKey = () => `workouts_${user()}`;
  const seenKey = () => `workoutCommentsSeen_${user()}`;

  /** Has an active coach, is signed in, and isn't logging for a client. */
  function active() {
    return !root.coachLoggingClient && !!root.localStorage.getItem('token') && root.localStorage.getItem(`coachLinked_${user()}`) === 'true';
  }
  const sharing = () => (typeof root.coachWorkoutSharing === 'function' ? root.coachWorkoutSharing() : null) || { known: false };
  const coachName = () => sharing().coachName || 'your coach';
  const Cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  async function call(method, body) {
    const res = await fetch(String(root.SERVER_URL || '').replace(/\/$/, '') + '/api/client/workout-comments', {
      method,
      headers: { 'Content-Type': 'application/json', ...(typeof root.getAuthHeaders === 'function' ? root.getAuthHeaders() : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.success) {
      const err = new Error((data && data.error && data.error.message) || 'Could not reach the server. Try again.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const cache = { user: '', at: 0, data: null, pending: null, failedAt: 0 };
  const drafts = {};

  async function load(force) {
    const who = user();
    if (cache.user !== who) Object.assign(cache, { user: who, at: 0, data: null, pending: null, failedAt: 0 });
    if (!force && cache.data && Date.now() - cache.at < TTL_MS) return cache.data;
    if (cache.pending) return cache.pending;
    const pending = cache.pending = call('GET').then(d => {
      const data = { comments: arr(d.comments), coaches: arr(d.coaches), canStart: d.canStart === true };
      if (cache.user === who) { cache.data = data; cache.at = Date.now(); }
      return data;
    }).finally(() => { if (cache.pending === pending) cache.pending = null; });
    return pending;
  }

  // ── sheet ────────────────────────────────────────────────────────

  let sheet = null;
  let returnFocus = null;
  function onKey(e) { if (e.key === 'Escape') closeSheet(); }
  function closeSheet() {
    if (!sheet) return;
    const el = sheet;
    sheet = null;
    doc.removeEventListener('keydown', onKey);
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 250);
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }
  function openSheet({ kicker, title, sub, body, actions }) {
    if (sheet) { sheet.remove(); sheet = null; }
    returnFocus = doc.activeElement;
    const el = doc.createElement('div');
    el.className = 'tl-sheet-overlay wc-overlay';
    el.innerHTML = `
      <div class="tl-sheet" role="dialog" aria-modal="true" aria-labelledby="wcTitle" tabindex="-1">
        <header class="tl-sheet-head"><div>
          <p class="tl-sheet-kicker">${icon('message')}${esc(kicker)}</p>
          <h2 class="tl-sheet-title" id="wcTitle">${esc(title)}</h2>
          ${sub ? `<p class="tl-sheet-sub">${esc(sub)}</p>` : ''}
        </div><button type="button" class="tl-sheet-close" data-wc-close aria-label="Close">${icon('x') || '✕'}</button></header>
        <div class="tl-sheet-body">${body}</div>
        ${actions ? `<footer class="tl-sheet-actions">${actions}</footer>` : ''}
      </div>`;
    el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-wc-close]')) closeSheet(); });
    doc.addEventListener('keydown', onKey);
    doc.body.appendChild(el);
    sheet = el;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.classList.add('visible');
      if (!el.contains(doc.activeElement)) el.querySelector('.tl-sheet').focus({ preventScroll: true });
    }));
    return el;
  }

  // ── who sees the notes ───────────────────────────────────────────

  // The switch next to the notes: says who sees them and turns it on.
  function shareHtml() {
    const s = sharing();
    if (!s.known) return '<p class="wc-share-sub">Saved with your workout.</p>';
    if (!s.logs) return `<p class="wc-share-sub">Only you see notes and skip reasons. To share them with ${esc(coachName())}, turn on Full workouts and Workout notes in Your Coach.</p>`;
    return `<div class="wc-share"><span class="wc-share-sub" id="wcShareLbl">Share workout notes with ${esc(coachName())}. ${s.notes ? 'They see your notes and skip reasons on every workout.' : 'Off: only you see your notes and skip reasons.'}</span>
      <button type="button" class="mx-switch" role="switch" aria-checked="${s.notes}" aria-labelledby="wcShareLbl" data-wc-share></button></div>`;
  }
  // Redraws the row in `el` after the switch is used; what's typed stays.
  function wireShare(el) {
    const slot = el.querySelector('[data-wc-share-slot]');
    if (!slot) return;
    slot.innerHTML = shareHtml();
    slot.onclick = async e => {
      const b = e.target.closest('[data-wc-share]');
      if (!b || b.disabled) return;
      b.disabled = true;
      try {
        await root.setCoachWorkoutNotes(!sharing().notes);
      } catch (err) { toast(err.message || 'Could not update sharing.', 'error'); }
      slot.innerHTML = shareHtml();
      slot.querySelector('[data-wc-share]')?.focus({ preventScroll: true });
    };
  }

  const reasonChips = (name, on) => `<div class="wc-reasons" role="group" aria-label="Why you skipped ${esc(name)}">${SKIP_REASONS
    .map(r => `<button type="button" class="wc-chip${on === r.key ? ' on' : ''}" aria-pressed="${on === r.key}" data-wc-reason="${r.key}">${r.label}</button>`).join('')}</div>`;

  // Tap a chip to pick it, tap again to clear. onPick(reason or '').
  function wireReasons(group, onPick) {
    group.addEventListener('click', e => {
      const b = e.target.closest('[data-wc-reason]');
      if (!b) return;
      const on = b.getAttribute('aria-pressed') !== 'true';
      group.querySelectorAll('[data-wc-reason]').forEach(x => {
        x.classList.toggle('on', x === b && on);
        x.setAttribute('aria-pressed', String(x === b && on));
      });
      onPick(on ? b.dataset.wcReason : '');
    });
  }

  // ── on an exercise ───────────────────────────────────────────────

  /** Items for an exercise's ⋮ menu. */
  function menuItems(workoutIndex, indexes) {
    if (!active()) return [];
    const workout = readJSON(workoutsKey(), [])[workoutIndex];
    const entries = arr(indexes).map(i => arr(workout && workout.log)[i]).filter(Boolean);
    if (!entries.length) return [];
    const hasNote = entries.some(e => e.coachNote);
    const items = [{ label: hasNote ? 'Edit note for coach' : 'Note for coach', action: () => openExercise(workoutIndex, indexes, false) }];
    if (isPlanned(workout) && !entries.some(anyDone)) {
      items.push({ label: entries.some(e => e.skipReason) ? 'Change skip reason' : 'Skip with a reason', action: () => openExercise(workoutIndex, indexes, true) });
    }
    return items;
  }

  function openExercise(workoutIndex, indexes, skip) {
    const workout = readJSON(workoutsKey(), [])[workoutIndex];
    const entries = arr(indexes).map(i => arr(workout && workout.log)[i]).filter(Boolean);
    if (!entries.length) return;
    const id = workout.id;
    const name = entries[0].exercise || 'Exercise';
    let reason = (entries.find(e => e.skipReason) || {}).skipReason || '';
    const note = (entries.find(e => e.coachNote) || {}).coachNote || '';
    const el = openSheet({
      kicker: skip ? 'Skip exercise' : 'Note',
      title: name,
      body: `${skip ? `<p class="mx-lbl">Why are you skipping it?</p>${reasonChips(name, reason)}` : ''}
        <label class="wc-field"><span class="mx-lbl">${skip ? 'Add a note (optional)' : 'Note'}</span>
          <textarea class="ci-reply-input" rows="3" maxlength="${NOTE_MAX}" placeholder="Anything worth knowing about this exercise">${esc(note)}</textarea></label>
        <div data-wc-share-slot></div>`,
      actions: '<button type="button" class="tl-sheet-btn tl-sheet-btn--ghost" data-wc-close>Cancel</button><button type="button" class="tl-sheet-btn tl-sheet-btn--primary" data-wc-save>Save</button>',
    });
    wireShare(el);
    const group = el.querySelector('.wc-reasons');
    if (group) wireReasons(group, r => { reason = r; });
    const input = el.querySelector('textarea');
    if (!skip) input.focus({ preventScroll: true });
    el.querySelector('[data-wc-save]').addEventListener('click', () => {
      const all = readJSON(workoutsKey(), []);
      // The list can have changed under the sheet (sync): find it again.
      const w = id ? all.find(x => x && x.id === id) : all[workoutIndex];
      if (!w || !arr(w.log)[indexes[0]] || w.log[indexes[0]].exercise !== entries[0].exercise) { closeSheet(); toast('This workout changed meanwhile. Open it again to add a note.', 'error'); return; }
      if (skip) setReason(w, indexes, reason, true);
      indexes.forEach((i, n) => setNote(w, i, n === 0 ? input.value : ''));
      root.localStorage.setItem(workoutsKey(), JSON.stringify(all));
      closeSheet();
      if (typeof root.renderWorkouts === 'function') root.renderWorkouts();
    });
  }

  // ── on the "How did it go?" sheet ────────────────────────────────

  function finishHtml(workout) {
    if (!active() || !workout) return '';
    const left = notDone(workout);
    const s = sharing();
    const canComment = !!workout.id && s.logs === true;
    if (!left.length && !canComment) return '';
    return `<section class="wc-finish">
      ${left.length ? `<p class="mx-lbl">What got in the way?</p>
        ${left.map((x, i) => `<div class="wc-left" data-wc-left="${i}"><span class="wc-left-name">${esc(x.name)}</span>${reasonChips(x.name, x.reason)}</div>`).join('')}
        <div data-wc-share-slot></div>` : ''}
      ${canComment ? `<label class="wc-field"><span class="mx-lbl">Comment for ${esc(coachName())}</span>
        <textarea class="ci-reply-input" rows="2" maxlength="${COMMENT_MAX}" data-wc-comment placeholder="How it felt, questions…">${esc(drafts[workout.id] || '')}</textarea></label>` : ''}
    </section>`;
  }

  function wireFinish(modal, workout) {
    const box = modal.querySelector('.wc-finish');
    if (!box) return;
    wireShare(box);
    const left = notDone(workout);
    const picked = {};
    box._wcPicked = picked;
    box.querySelectorAll('[data-wc-left]').forEach(row => {
      const item = left[Number(row.dataset.wcLeft)];
      wireReasons(row, r => { picked[item.name.toLowerCase()] = r; });
    });
  }

  /** Before the sheet closes: what was filled in. → null when nothing was. */
  function readFinish(modal) {
    const box = modal && modal.querySelector('.wc-finish');
    if (!box) return null;
    const comment = (box.querySelector('[data-wc-comment]')?.value || '').trim();
    const reasons = box._wcPicked || {};
    return comment || Object.keys(reasons).length ? { comment, reasons } : null;
  }

  /** Puts the reasons on `workout` (the caller saves it) and sends the comment. */
  function applyFinish(workout, filled) {
    if (!filled) return;
    notDone(workout).forEach(x => {
      const r = filled.reasons[x.name.toLowerCase()];
      if (r !== undefined) setReason(workout, x.indexes, r, false);
    });
    if (filled.comment) send(ref(workout), filled.comment).then(
      () => toast(`Comment sent to ${coachName()}.`),
      err => { drafts[workout.id] = filled.comment; toast(err.message, 'error'); openThread(workout.id, ref(workout)); });
  }

  // ── comments under a workout ─────────────────────────────────────

  const day = v => {
    const s = String(v || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const ref = w => ({ workoutId: String(w.id), date: day(w.date || w.performedAt || w.createdAt), title: w.title || w.name || 'Workout' });

  async function send(target, text) {
    const body = { ...target, text };
    const data = await load(false).catch(() => null);
    // With more than one coach, write to whoever wrote last on this workout.
    if (data && data.coaches.length > 1) {
      const last = data.comments.filter(c => c.workoutId === target.workoutId && c.author === 'coach').pop();
      body.coachUid = last ? last.coachUid : data.coaches[0].uid;
    }
    const { comment } = await call('POST', body);
    if (cache.data) cache.data.comments = [...cache.data.comments, comment];
    delete drafts[target.workoutId];
    // The coach should find the workout next to the comment.
    if (typeof root.syncRecentWorkouts === 'function') Promise.resolve(root.syncRecentWorkouts({ pull: false })).catch(() => {});
    hydrate();
    return comment;
  }

  /** Placeholder for the comments button of `workout`; hydrate() fills it. */
  function slotHtml(workout) {
    if (!active() || !workout || !workout.id) return '';
    const r = ref(workout);
    return r.date ? `<div class="wc-slot" data-wc-slot="${esc(r.workoutId)}" data-date="${r.date}" data-title="${esc(r.title)}" hidden></div>` : '';
  }

  async function hydrate(force) {
    const slots = [...doc.querySelectorAll('[data-wc-slot]')];
    if (!slots.length || !active()) return;
    let data;
    if (Date.now() - cache.failedAt < TTL_MS && cache.user === user()) return;
    try { data = await load(force === true); } catch { cache.failedAt = Date.now(); return; } // older server, or offline
    const by = groupByWorkout(data.comments);
    const seen = readJSON(seenKey(), {});
    slots.forEach(slot => {
      if (!slot.isConnected) return;
      const list = by[slot.dataset.wcSlot] || [];
      const fresh = unseen(list, seen[slot.dataset.wcSlot]);
      slot.hidden = !list.length && !data.canStart;
      slot.innerHTML = `<button type="button" class="mx-outline wc-open">${icon('message')} ${list.length ? `${list.length} comment${list.length === 1 ? '' : 's'}` : 'Comment for your coach'}</button>${fresh ? `<span class="mx-chip mx-chip--green mx-chip--sm">${fresh} new</span>` : ''}`;
      // The history card around it opens and closes on a tap.
      slot.onclick = e => {
        e.stopPropagation();
        if (e.target.closest('.wc-open')) openThread(slot.dataset.wcSlot, { workoutId: slot.dataset.wcSlot, date: slot.dataset.date, title: slot.dataset.title });
      };
    });
  }

  const fmtTime = iso => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };

  function threadHtml(target, data, seenAt) {
    const list = data.comments.filter(c => c.workoutId === target.workoutId);
    const names = data.coaches.map(c => c.username).filter(Boolean).join(' & ') || 'your coach';
    return `${list.length ? `<div class="ci-msgs">${list.map(c => `
        <div class="ci-msg ci-msg--${c.author === 'coach' ? 'coach' : 'me'}${c.author === 'coach' && Date.parse(c.createdAt || '') > seenAt ? ' is-new' : ''}">
          <div class="ci-msg-meta"><b>${c.author === 'coach' ? esc(c.authorName || 'Coach') : 'You'}</b><span>${esc(fmtTime(c.createdAt))}</span></div>
          <div class="ci-msg-text">${esc(c.text)}</div>
        </div>`).join('')}</div>` : ''}
      ${list.length || data.canStart ? `<form class="ci-reply" data-wc-form>
        <textarea class="ci-reply-input" rows="3" maxlength="${COMMENT_MAX}" aria-label="Comment for ${esc(names)}" placeholder="${list.length ? 'Reply' : 'Write'} to ${esc(names)}…">${esc(drafts[target.workoutId] || '')}</textarea>
        <div class="ci-reply-actions"><button type="submit" class="tl-sheet-btn tl-sheet-btn--primary">${icon('send')}Send</button></div>
      </form>` : '<p class="wc-share-sub">Turn on Full workouts in Your Coach to comment on your workouts.</p>'}`;
  }

  async function openThread(workoutId, known) {
    const id = String(workoutId || '');
    let data;
    try { data = await load(true); } catch (err) { toast(err.message || 'Could not load the comments.', 'error'); return; }
    const list = data.comments.filter(c => c.workoutId === id);
    const first = list[0];
    const target = known || (first && { workoutId: id, date: first.workoutDate, title: first.workoutTitle || 'Workout' });
    if (!target) { toast('These comments are no longer available.'); return; }
    const seen = readJSON(seenKey(), {});
    const seenAt = seen[id] || 0;
    const when = new Date(target.date + 'T12:00:00');
    const el = openSheet({
      kicker: 'Comments', title: target.title || 'Workout',
      sub: Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
      body: '<div class="wc-thread"></div>',
    });
    const box = el.querySelector('.wc-thread');
    const draw = () => { box.innerHTML = threadHtml(target, cache.data || data, seenAt); };
    draw();
    box.addEventListener('input', e => { if (e.target.matches('textarea')) drafts[id] = e.target.value; });
    box.addEventListener('submit', async e => {
      e.preventDefault();
      const input = box.querySelector('textarea');
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      const btn = box.querySelector('[type="submit"]');
      btn.disabled = true;
      try { await send(target, text); draw(); } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    });
    const latest = Math.max(0, ...list.filter(c => c.author === 'coach').map(c => Date.parse(c.createdAt || '') || 0));
    if (latest > seenAt) {
      seen[id] = latest;
      root.localStorage.setItem(seenKey(), JSON.stringify(seen));
      hydrate();
    }
  }

  /** The quiet lines under an exercise's name (Log card, History). */
  const linesHtml = entry => entryLines(entry).map(t => `<span class="wc-line">${esc(t)}</span>`).join('');

  doc.addEventListener('pc:coach-sharing-changed', () => { cache.at = 0; hydrate(); });
  root.WorkoutCoach = { ...api, menuItems, linesHtml, finishHtml, wireFinish, readFinish, applyFinish, slotHtml, hydrate, openThread };
})(typeof window !== 'undefined' ? window : null);
