import { stopWorkoutTimerAndSave } from './workoutTimer.js';
import { loadLogsFromLocalStorage, saveLogToLocalStorage } from './resistanceLogs.js';
import { updatePRs } from './progressUtils.js';

const STORAGE_KEYS = {
  workouts: 'tl_workout_history_v1'
};

function getAuthHeaders() {
  if (typeof localStorage === 'undefined') {
    return {};
  }
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function getCurrentUserId() {
  if (typeof window === 'undefined') {
    return null;
  }

  const userId = typeof window.getActiveUsername === 'function'
    ? window.getActiveUsername()
    : (
      window.currentUser?.username ||
      window.currentUser?.userId ||
      window.currentUser ||
      localStorage.getItem('username') ||
      localStorage.getItem('Username') ||
      null
    );

  console.log('[History] Using username:', userId);
  return userId;
}

function generateLocalId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readHistoryArray() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.workouts);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeHistoryArray(items) {
  localStorage.setItem(STORAGE_KEYS.workouts, JSON.stringify(items));
}

function normaliseWorkoutForStorage(workout) {
  const now = new Date().toISOString();
  const fallbackId = generateLocalId();

  const entry = {
    id: workout?.id ?? fallbackId,
    createdAt: workout?.createdAt ?? now,
    ...workout
  };

  return entry;
}

export function saveWorkoutToLocal(workout) {
  const entry = normaliseWorkoutForStorage(workout);

  const arr = readHistoryArray();

  if (entry.id && typeof entry.id === 'string') {
    const idx = arr.findIndex(item => item.id === entry.id);
    if (idx !== -1) {
      arr.splice(idx, 1);
    }
  }

  arr.unshift(entry);
  writeHistoryArray(arr);
  return entry;
}


function mapToResistanceLog(workout) {
  const date = workout?.performedAt || workout?.date || workout?.createdAt || new Date().toISOString();
  const exercises = Array.isArray(workout?.sets)
    ? workout.sets.map(set => ({
        name: set?.exercise || set?.name || 'Exercise',
        repsArray: Array.isArray(set?.repsArray)
          ? set.repsArray.map(n => Number(n) || 0)
          : [Number(set?.reps ?? set?.repsArray?.[0] ?? 0) || 0],
        weightsArray: Array.isArray(set?.weightsArray)
          ? set.weightsArray.map(n => Number(n) || 0)
          : [Number(set?.weight ?? set?.weightsArray?.[0] ?? 0) || 0],
      }))
    : [];

  return {
    id: workout?.id || null,
    date,
    exercises,
    title: workout?.name || workout?.title || 'Resistance Workout',
    userId: getCurrentUserId(),
    prEvents: Array.isArray(workout?.prEvents) ? workout.prEvents.slice() : []
  };
}

export function loadLocalHistory() {
  return readHistoryArray();
}

function mergeRemoteAndLocal(remoteItems, localItems) {
  const seen = new Set(remoteItems.map(x => (x && (x.id || x.createdAt)) || null).filter(Boolean));
  const merged = [
    ...remoteItems,
    ...localItems.filter(x => {
      const key = x && (x.id || x.createdAt);
      return key ? !seen.has(key) : true;
    })
  ];

  return merged;
}

export async function syncWorkoutToBackend(workout) {
  try {
    if (typeof window === 'undefined' || !window.SERVER_URL) {
      return false;
    }

    const username = workout?.userId
      || workout?.username
      || getCurrentUserId();

    const payload = {
      username,
      date: workout?.date || workout?.createdAt,
      title: workout?.title || workout?.name,
      workout
    };

    const res = await fetch(`${window.SERVER_URL}/workouts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      credentials: 'include',
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      console.warn('[History] Backend sync failed', data);
      return false;
    }

    if (typeof window.invalidateBackendWorkouts === 'function') {
      window.invalidateBackendWorkouts();
    }
    console.log('[History] Synced workout to backend', data);
    return true;
  } catch (error) {
    console.warn('[History] Backend sync error', error);
    return false;
  }
}


async function fetchWorkoutHistoryResponse(username) {
  let token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  if (!token) {
    console.warn('[History] No token yet, skipping backend call.');
    throw new Error('Missing auth token');
  }

  const encodedUsername = encodeURIComponent(username || '');
  const url = `${window.SERVER_URL}/workouts?username=${encodedUsername}`;

  token = (typeof localStorage !== 'undefined' && localStorage.getItem('token')) || '';

  let authHeaders = {};
  try {
    authHeaders = typeof getAuthHeaders === 'function' ? (getAuthHeaders() || {}) : {};
  } catch (e) {
    console.warn('[History] getAuthHeaders() threw:', e);
    authHeaders = {};
  }

  const hasAuth = !!authHeaders.Authorization;
  if (!hasAuth) {
    console.warn('[History] No Authorization header found.');
  }

  if (!username) {
    console.warn('[History] Username missing. Not calling backend.');
    throw new Error('Missing username (not logged in or username not stored)');
  }

  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: {
      ...authHeaders,
      Authorization: `Bearer ${token}`
    },
    signal: AbortSignal.timeout(5000)
  });

  return { response, url, hasAuth };
}

function mapLegacyWorkoutHistoryItems(username, data) {
  const rawWorkouts = Array.isArray(data?.workouts) ? data.workouts : [];
  return rawWorkouts.map((workout, index) => ({
    id: workout?.id || `${username || 'no-user'}-${workout?.date || workout?.createdAt || index}`,
    username,
    date: workout?.date || workout?.createdAt,
    title: workout?.title || workout?.name,
    workout
  }));
}

// Maps a failure from the shared workout-data.js fetch onto the same errors
// (and forced logout on a bad token) as the direct fetch path below.
function throwWorkoutHistoryError(err) {
  const body = err?.body;
  if (typeof window !== 'undefined' && typeof window.isInvalidSignatureError === 'function' && body && window.isInvalidSignatureError(body)) {
    if (typeof window.forceLogoutDueToInvalidToken === 'function') {
      window.forceLogoutDueToInvalidToken();
    }
    throw new Error('Invalid token signature. Please log in again.');
  }
  if (err?.status === 401 || err?.status === 403) {
    throw new Error('Unauthorized (token missing/expired). Please log in again.');
  }
  if (err?.status === 404) {
    throw new Error('Endpoint /workouts not found on backend (not deployed or wrong SERVER_URL).');
  }
  throw err instanceof Error ? err : new Error('Failed to load workouts');
}

async function fetchWorkoutHistoryFromBackend(username) {
  // Prefer the shared, cached fetch (src/js/workout-data.js) so history,
  // overload, badges and exports don't each download the whole collection.
  if (typeof window !== 'undefined' && typeof window.fetchBackendWorkoutItems === 'function') {
    try {
      return await window.fetchBackendWorkoutItems(username);
    } catch (err) {
      throwWorkoutHistoryError(err);
    }
  }

  const { response, url, hasAuth } = await fetchWorkoutHistoryResponse(username);

  const raw = await response.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }

  console.log('[History] /workouts response', {
    url,
    status: response.status,
    ok: response.ok,
    hasAuth,
    bodyPreview: raw?.slice?.(0, 400)
  });

  if (typeof window !== 'undefined' && typeof window.isInvalidSignatureError === 'function' && window.isInvalidSignatureError(data || raw)) {
    if (typeof window.forceLogoutDueToInvalidToken === 'function') {
      window.forceLogoutDueToInvalidToken();
    }
    throw new Error('Invalid token signature. Please log in again.');
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Unauthorized (token missing/expired). Please log in again.');
    }
    if (response.status === 404) {
      throw new Error('Endpoint /workouts not found on backend (not deployed or wrong SERVER_URL).');
    }
    throw new Error(data?.error?.message || raw || 'Failed to load workouts');
  }

  if (!data?.success) {
    throw new Error(data?.error?.message || 'Failed to load workouts');
  }

  return data.items || [];
}

export async function finalizeResistanceWorkout(state) {
  const sets = Array.isArray(state?.sets)
    ? state.sets.map(s => ({
        exercise: s?.exercise,
        weight: s?.weight,
        reps: s?.reps
      }))
    : [];

  const workout = {
    id: generateLocalId(),
    userId: getCurrentUserId(),
    name: state?.name || 'Resistance Workout',
    title: state?.name || 'Resistance Workout',
    notes: state?.notes || '',
    units: state?.units || 'kg',
    date: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    sets,
    exercises: sets.map(set => ({
      name: set.exercise,
      sets: [{ weight: set.weight, reps: set.reps }]
    }))
  };

  try {
    updatePRs(workout.userId || getCurrentUserId(), workout);
  } catch (err) {
    console.warn('Failed to update PRs during finalize flow', err);
  }

  // Persist the completed workout locally for prototyping.
  saveLogToLocalStorage(mapToResistanceLog(workout));

  try {
    await stopWorkoutTimerAndSave({
      name: workout.name,
      notes: workout.notes,
      units: workout.units
    });
  } catch (err) {
    console.warn('Failed to stop workout timer during finalize', err);
  }

  const entry = saveWorkoutToLocal(workout);

  // Non-blocking backend sync so local completion UX is unaffected. (This
  // used to re-download the user's entire backend history afterwards just
  // to find the saved copy — but the backend stores `workout` exactly as
  // sent, so that copy is what's already saved locally.)
  syncWorkoutToBackend(workout).catch(() => {});

  return entry;
}

export async function loadHistory() {
  const local = loadLocalHistory();

  if (typeof window === 'undefined' || !window.SERVER_URL) {
    return { items: local, source: 'local' };
  }

  try {
    const remoteItems = await fetchWorkoutHistoryFromBackend(getCurrentUserId());

    const merged = mergeRemoteAndLocal(remoteItems, local);

    writeHistoryArray(merged);
    return { items: merged, source: 'backend' };
  } catch (e) {
    return { items: local, source: 'local' };
  }
}

export async function loadWorkoutHistory() {
  const { items } = await loadHistory();
  return items;
}

let cachedWorkoutHistory = [];

function formatWorkoutDate(dateValue) {
  if (!dateValue) return 'Unknown date';
  const parsed = new Date(dateValue);
  return Number.isNaN(parsed.getTime()) ? 'Unknown date' : parsed.toLocaleString();
}

function buildExerciseSummary(exercises) {
  if (!Array.isArray(exercises) || !exercises.length) return 'No exercises recorded.';
  const names = exercises.map(ex => ex?.name || 'Exercise').filter(Boolean);
  if (!names.length) return 'No exercises recorded.';
  const unique = Array.from(new Set(names));
  return unique.length > 4 ? `${unique.slice(0, 4).join(', ')} +${unique.length - 4} more` : unique.join(', ');
}

function normalizeHistoryItem(item) {
  const workout = item?.workout || item;
  const rawExercises = Array.isArray(workout?.exercises) ? workout.exercises : [];

  // Exercises arrive in two shapes depending on which store they came from:
  // nested `{ sets: [{ reps, weight }] }` (finalizeResistanceWorkout / legacy
  // archive entries) or flat `{ repsArray, weightsArray }` (resistanceLogs.js
  // logs). Picking only the `sets` shape silently zeroed out the flat one.
  const exercises = rawExercises.length
    ? rawExercises.map(ex => (
        Array.isArray(ex?.sets) && ex.sets.length
          ? {
              name: ex?.name || 'Exercise',
              repsArray: ex.sets.map(set => Number(set?.reps ?? 0)),
              weightsArray: ex.sets.map(set => Number(set?.weight ?? 0))
            }
          : {
              name: ex?.name || 'Exercise',
              repsArray: Array.isArray(ex?.repsArray) ? ex.repsArray.map(n => Number(n) || 0) : [],
              weightsArray: Array.isArray(ex?.weightsArray) ? ex.weightsArray.map(n => Number(n) || 0) : []
            }
      ))
    : mapToResistanceLog(workout).exercises;

  // Older quick-logged sessions stored every set as its own exercise row:
  // show one row per exercise with all of its sets (display only — the
  // volume of the grouped rows is the same sum).
  const grouping = typeof window !== 'undefined' ? window.sessionGrouping : null;
  const groupedExercises = grouping ? grouping.groupHistoryExercises(exercises) : exercises;

  return {
    id: item?.id || workout?.id || generateLocalId(),
    title: item?.title || workout?.title || workout?.name || 'Workout',
    date: item?.date || workout?.date || workout?.createdAt,
    exercises: groupedExercises,
    sessionRating: item?.sessionRating || workout?.sessionRating || null,
    workout
  };
}

const HIST_ICON = (name) => (typeof ICONS !== 'undefined' && ICONS[name]) || '';

function histEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── Alt Gym / Alt Machine tags ─────────────────────────────────────────
   The History stores keep only names, reps and weights, so tags are read
   from the full workout records (`workouts_<user>` and the 7-day archive
   `workoutHistory_<user>`) — the same records the "last time" and PR
   comparisons use, so edits made here change those too. */

const WRENCH_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.8-.6-.6-2.8z"/></svg>';
const PIN_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
const SOURCE_STORES = user => [`workouts_${user}`, `workoutHistory_${user}`];

function readSourceStore(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Read the full workout records once → [{ key, list }]. */
function loadSources(user) {
  return user ? SOURCE_STORES(user).map(key => ({ key, list: readSourceStore(key) })) : [];
}

/** Find the full workout record behind a History item → { key, list, index } or null. */
function findSourceWorkout(sources, log) {
  if (!log) return null;
  const ids = [log.id, log.workout?.id].filter(Boolean);
  const day = String(log.date || '').slice(0, 10);
  let dateMatch = null;
  let dateMatches = 0;
  for (const { key, list } of sources) {
    for (let index = 0; index < list.length; index++) {
      const w = list[index];
      if (!Array.isArray(w?.log)) continue;
      if (w.id && ids.includes(w.id)) return { key, list, index };
      if (day && String(w.date || '').slice(0, 10) === day) {
        dateMatches++;
        dateMatch = { key, list, index };
      }
    }
  }
  // Fall back to the date only when it's unambiguous.
  return dateMatches === 1 ? dateMatch : null;
}

/**
 * Summary of a workout's tags → { gym, gymUnnamed, machine, coach }.
 * machine: Map(lowercased exercise name → saved machine's name, or '').
 */
function workoutTags(workout) {
  const tags = { gym: '', gymUnnamed: false, machine: new Map(), coach: String(workout?.loggedByCoach || '') };
  (workout?.log || []).forEach(e => {
    const ctx = e?.sessionCtx || workout?._sessionCtx;
    if (!ctx) return;
    if (ctx.altGym) {
      const name = String(ctx.gymName || '').trim();
      if (name) tags.gym = tags.gym || name;
      else tags.gymUnnamed = true;
    }
    if (ctx.altMachine) {
      const key = String(e.exercise || '').trim().toLowerCase();
      tags.machine.set(key, String(ctx.machineName || '').trim() || tags.machine.get(key) || '');
    }
  });
  return tags;
}

function sourceTags(sources, log) {
  const src = findSourceWorkout(sources, log);
  return workoutTags(src ? src.list[src.index] : null);
}

function hasAnyTag(tags) {
  return !!(tags.gym || tags.gymUnnamed || tags.machine.size || tags.coach);
}

function tagBadgesHtml(tags) {
  const out = [];
  if (tags.gym || tags.gymUnnamed) {
    out.push(`<span class="hist-tag">${PIN_SVG}${histEsc(tags.gym || 'Other gym')}</span>`);
  }
  if (tags.machine.size) {
    const named = [...new Set([...tags.machine.values()].filter(Boolean))];
    const unnamed = [...tags.machine.values()].filter(v => !v).length;
    named.forEach(n => out.push(`<span class="hist-tag">${WRENCH_SVG}${histEsc(n)}</span>`));
    if (unnamed) out.push(`<span class="hist-tag">${WRENCH_SVG}${unnamed} different machine</span>`);
  }
  if (tags.coach) {
    out.push(`<span class="hist-tag">Logged by ${histEsc(tags.coach)}</span>`);
  }
  return out.length ? `<span class="hist-tags">${out.join('')}</span>` : '';
}

/** Apply `fn(entry, workout)` to every entry of the source workout, then save it. */
function editSourceWorkout(user, log, fn) {
  const src = findSourceWorkout(loadSources(user), log);
  if (!src) return false;
  const workout = src.list[src.index];
  // Fold a legacy whole-workout tag into the entries so edits stick.
  if (workout._sessionCtx) {
    workout.log.forEach(e => { if (!e.sessionCtx) e.sessionCtx = { ...workout._sessionCtx }; });
    delete workout._sessionCtx;
  }
  workout.log.forEach(e => {
    const ctx = { altMachine: false, altGym: false, gymName: '', ...(e.sessionCtx || {}) };
    fn(ctx, e);
    if (ctx.altMachine || ctx.altGym) e.sessionCtx = ctx;
    else delete e.sessionCtx;
    delete e.nextSessionRecommendation;
  });
  localStorage.setItem(src.key, JSON.stringify(src.list));
  return true;
}

/** Total lifted volume (sum of weight × reps) for a list of exercises. */
function historyVolume(exercises) {
  return (Array.isArray(exercises) ? exercises : []).reduce((sum, ex) => {
    const reps = Array.isArray(ex?.repsArray) ? ex.repsArray : [];
    const weights = Array.isArray(ex?.weightsArray) ? ex.weightsArray : [];
    const n = Math.max(reps.length, weights.length);
    const f = (typeof entryLoadFactor === 'function' ? entryLoadFactor(ex, null) : 1);
    let v = 0;
    for (let i = 0; i < n; i++) v += (Number(weights[i]) || 0) * (Number(reps[i]) || 0);
    return sum + v * f;
  }, 0);
}

function historyVolumeHtml(volume) {
  return volume >= 1000
    ? `${(volume / 1000).toFixed(1)}<small>t</small>`
    : `${Math.round(volume).toLocaleString()}<small>kg</small>`;
}

/** Bucket a workout date into "This week" / "Last week" / "Month YYYY" (weeks start Monday). */
function historyGroupLabel(dateValue, now = new Date()) {
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const startOfWeek = (x) => {
    const s = new Date(x);
    s.setHours(0, 0, 0, 0);
    s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
    return s;
  };
  const weeks = Math.round((startOfWeek(now) - startOfWeek(d)) / (7 * 86400000));
  if (weeks <= 0) return 'This week';
  if (weeks === 1) return 'Last week';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function renderHistoryList(containerEl) {
  const now = new Date();
  const sources = loadSources(getCurrentUserId());
  const inMonth = cachedWorkoutHistory.filter(log => {
    const d = new Date(log?.date);
    return !Number.isNaN(d.getTime()) && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
  const monthVolume = inMonth.reduce((sum, log) => sum + historyVolume(log.exercises), 0);
  const monthName = now.toLocaleDateString(undefined, { month: 'long' });

  const groups = [];
  cachedWorkoutHistory.forEach((log, index) => {
    const label = historyGroupLabel(log?.date, now);
    let group = groups[groups.length - 1];
    if (!group || group.label !== label) { group = { label, items: [] }; groups.push(group); }
    group.items.push({ log, index });
  });

  const row = ({ log, index }) => {
    const d = new Date(log?.date);
    const valid = !Number.isNaN(d.getTime());
    const title = log?.title || 'Workout';
    const when = valid
      ? `${d.toLocaleDateString(undefined, { weekday: 'short' })} · ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
      : formatWorkoutDate(log?.date);
    return `
      <li class="hist-item">
        <button type="button" class="hist-open" data-history-index="${index}" aria-label="Open ${histEsc(title)}, ${histEsc(when)}">
          <span class="mx-date"><b>${valid ? d.getDate() : ''}</b><span>${valid ? d.toLocaleDateString(undefined, { month: 'short' }) : ''}</span></span>
          <span class="hist-main">
            <span class="mx-row-title">${histEsc(title)}</span>
            <span class="mx-row-sub">${histEsc(buildExerciseSummary(log?.exercises))}</span>
            <span class="mx-meta">${histEsc(when)}</span>
            ${tagBadgesHtml(sourceTags(sources, log))}
          </span>
          <span class="ui-icon hist-go">${HIST_ICON('chevronRight')}</span>
        </button>
      </li>`;
  };

  containerEl.innerHTML = `
    <section class="pod pod--hero mx-pod hist-hero" aria-label="${histEsc(monthName)} summary">
      <div class="pod-row"><span class="mx-kicker">${histEsc(monthName)}</span></div>
      <div class="mx-tiles mx-tiles--2">
        <div class="mx-stat"><span class="mx-stat-l">Sessions</span><span class="mx-stat-v">${inMonth.length}</span></div>
        <div class="mx-stat"><span class="mx-stat-l">Volume</span><span class="mx-stat-v">${monthVolume > 0 ? historyVolumeHtml(monthVolume) : '—'}</span></div>
      </div>
    </section>
    ${groups.map(g => `
      <div class="hist-group">
        <div class="hist-group-label">${histEsc(g.label)}</div>
        <ul class="hist-list">${g.items.map(row).join('')}</ul>
      </div>`).join('')}
  `;
}

const SESSION_RATING_LABELS = {
  progressive: 'Progressive',
  fatigue: 'Fatigue',
  missedWeightGoal: 'Weight goal',
  missedRepGoal: 'Rep goal'
};

/** Plain-text rating summary (kept for callers that want a one-line string). */
function formatSessionRatingSummary(sessionRating) {
  if (!sessionRating) return '';
  return Object.keys(SESSION_RATING_LABELS)
    .filter(key => sessionRating[key] != null)
    .map(key => `${SESSION_RATING_LABELS[key]} ${sessionRating[key]}/5`)
    .join(' · ');
}

function tagPodHtml(src, tags) {
  if (!src) return '';
  if (tags.gym || tags.gymUnnamed) {
    return `
      <section class="pod mx-pod hist-tag-pod" aria-label="Gym">
        <div class="pod-row"><span class="hist-tag">${PIN_SVG}${histEsc(tags.gym || 'Other gym (no name)')}</span></div>
        <p class="mx-meta hist-tag-copy">${tags.gym
          ? 'Compared only with your other visits there. Not counted for PRs.'
          : 'Not compared with anything until it has a name. Not counted for PRs.'}</p>
        <div class="hist-tag-actions">
          <button type="button" class="hist-tag-btn" data-hist-action="gym-set">${tags.gym ? 'Change gym' : 'Name gym'}</button>
          <button type="button" class="hist-tag-btn" data-hist-action="gym-clear">Count as usual gym</button>
        </div>
      </section>`;
  }
  return `<div class="hist-tag-actions hist-tag-actions--quiet"><button type="button" class="hist-tag-link" data-hist-action="gym-set">${PIN_SVG}Done at another gym?</button></div>`;
}

function machineButtonHtml(on, index, label) {
  return on
    ? `<button type="button" class="hist-machine-btn is-on" data-hist-action="machine" data-ex-index="${index}" aria-pressed="true" title="${label ? histEsc(label) : 'Different machine'} — tap to count it normally">${WRENCH_SVG}<span>${label ? histEsc(label) : 'Different machine'}</span></button>`
    : `<button type="button" class="hist-machine-btn" data-hist-action="machine" data-ex-index="${index}" aria-pressed="false" aria-label="Mark as different machine" title="Mark as different machine">${WRENCH_SVG}</button>`;
}

/**
 * The workout to build a template from: the full record when it's on this
 * device and holds the same sets (it also has set types and supersets), else
 * the exercises shown on the page.
 */
function templateSourceFor(log) {
  const shown = (Array.isArray(log?.exercises) ? log.exercises : []).map(ex => {
    const reps = Array.isArray(ex?.repsArray) ? ex.repsArray : [];
    const weights = Array.isArray(ex?.weightsArray) ? ex.weightsArray : [];
    return { exercise: ex?.name || 'Exercise', sets: Math.max(reps.length, weights.length), repsArray: reps, weightsArray: weights };
  });
  const base = { title: log?.title, date: String(log?.date || '').slice(0, 10) };

  const src = findSourceWorkout(loadSources(getCurrentUserId()), log);
  const full = src ? src.list[src.index] : null;
  const grouping = window.sessionGrouping;
  if (full && grouping) {
    const shape = list => list.map(([name, sets]) => `${grouping.exerciseIdFor(name)}:${sets}`).sort().join('|');
    const same = shape(grouping.groupSessionLog(full.log).map(b => [b.name, b.sets.length]))
      === shape(shown.map(e => [e.exercise, e.sets]));
    if (same) return { ...base, log: full.log };
  }
  return { ...base, log: shown };
}

let currentDetailLog = null;

function renderHistoryDetail(containerEl, log) {
  currentDetailLog = log;
  const src = findSourceWorkout(loadSources(getCurrentUserId()), log);
  const tags = workoutTags(src ? src.list[src.index] : null);
  const title = log?.title || 'Resistance Workout';
  const dateLabel = formatWorkoutDate(log?.date);
  const exercises = Array.isArray(log?.exercises) ? log.exercises : [];
  const totalVolume = historyVolume(exercises);
  const ratings = log?.sessionRating
    ? Object.keys(SESSION_RATING_LABELS).filter(key => log.sessionRating[key] != null)
        .map(key => ({ label: SESSION_RATING_LABELS[key], value: Number(log.sessionRating[key]) || 0 }))
    : [];

  // The full record (when it's still on this device) also has RIR and set
  // tags; group it the same way as the log so each exercise shows once.
  const grouping = typeof window !== 'undefined' ? window.sessionGrouping : null;
  const srcBlocks = src && grouping ? grouping.groupSessionLog(src.list[src.index].log) : [];
  const blockFor = name => {
    if (!grouping) return null;
    const id = grouping.exerciseIdFor(name);
    return srcBlocks.find(b => b.exerciseId === id || grouping.exerciseIdFor(b.name) === id) || null;
  };

  // What was swapped, skipped or noted, and the comments with a coach
  // (src/js/workout-coach.js), from the full record here or on the server.
  const coach = typeof window !== 'undefined' ? window.WorkoutCoach : null;
  const full = src ? src.list[src.index] : (Array.isArray(log?.workout?.log) ? log.workout : null);
  const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const coachLines = name => (coach && full
    ? coach.linesHtml((full.log || []).find(e => sameName(e?.exercise, name) && coach.entryLines(e).length)) : '');

  const exerciseHtml = exercises.map((ex, exIndex) => {
    const reps = Array.isArray(ex?.repsArray) ? ex.repsArray : [];
    const weights = Array.isArray(ex?.weightsArray) ? ex.weightsArray : [];
    const length = Math.max(reps.length, weights.length);
    const vol = historyVolume([ex]);
    const block = blockFor(ex?.name);
    const richSets = block && block.sets.length === length ? block.sets : null;
    const sets = Array.from({ length }, (_, idx) => {
      const repValue = reps[idx] ?? 0;
      const weightValue = weights[idx] ?? 0;
      const rich = richSets ? richSets[idx] : null;
      const extra = rich
        ? [rich.rir != null ? `RIR ${rich.rir}` : '', ...(rich.tags || [])].filter(Boolean)
        : [];
      return `<div class="hist-set"><span class="hist-set-n">${idx + 1}</span><b>${histEsc(weightValue)}<small>kg</small><span class="hist-x">×</span>${histEsc(repValue)}</b>${extra.length ? `<span class="mx-meta hist-set-tags">${histEsc(extra.join(' · '))}</span>` : ''}</div>`;
    });
    return `
      <section class="pod mx-pod history-detail-card" aria-label="${histEsc(ex?.name || 'Exercise')}">
        <div class="pod-row">
          <h4 class="pod-title mx-h3 history-detail-title">${histEsc(ex?.name || 'Exercise')}</h4>
          <span class="hist-card-end">
            ${vol > 0 ? `<span class="mx-meta">${Math.round(vol).toLocaleString()} kg</span>` : ''}
            ${src ? machineButtonHtml(tags.machine.has(String(ex?.name || '').trim().toLowerCase()), exIndex, tags.machine.get(String(ex?.name || '').trim().toLowerCase())) : ''}
          </span>
        </div>
        ${coachLines(ex?.name)}
        <div class="history-detail-sets hist-sets">${sets.length ? sets.join('') : '<div class="history-detail-empty mx-meta">No sets recorded.</div>'}</div>
      </section>`;
  }).join('');

  containerEl.innerHTML = `
    <button type="button" class="hist-back" id="historyBackBtn"><span class="ui-icon">${HIST_ICON('arrowLeft')}</span> History</button>
    <header class="hist-detail-head">
      <div>
        <div class="mx-kicker">${histEsc(dateLabel)}</div>
        <h3 class="hist-title">${histEsc(title)}</h3>
      </div>
      <span class="hist-head-end">
        ${totalVolume > 0 ? `<span class="mx-chip mx-chip--green">${Math.round(totalVolume).toLocaleString()} kg</span>` : ''}
        ${exercises.length ? '<button type="button" class="workout-menu-btn" aria-label="Workout actions" aria-haspopup="menu">&#8942;</button>' : ''}
      </span>
    </header>
    ${ratings.length ? `
      <section class="pod pod--hero mx-pod session-rating-summary" aria-label="Session rating">
        <div class="pod-row"><span class="mx-kicker">Session rating</span><span class="mx-meta">out of 5</span></div>
        <div class="mx-tiles mx-tiles--2">
          ${ratings.map(r => `
            <div class="mx-stat">
              <span class="mx-stat-l">${histEsc(r.label)}</span>
              <span class="mx-stat-v">${r.value}<small>/ 5</small></span>
              <div class="mx-meter mx-meter--thin"><i style="width:${Math.max(0, Math.min(100, r.value * 20))}%"></i></div>
            </div>`).join('')}
        </div>
      </section>` : ''}
    ${tagPodHtml(src, tags)}
    <div class="history-detail-list">${exerciseHtml}</div>
    ${coach && full?.id ? coach.slotHtml({ id: full.id, date: full.date || log.date, title }) : ''}
  `;
  coach?.hydrate();
}

export async function renderWorkoutHistory(containerEl = document.getElementById('logHistoryContainer')) {
  if (!containerEl) {
    console.warn('[History:renderWorkoutHistory] Missing #logHistoryContainer container.');
    return;
  }

  const username = getCurrentUserId();

  containerEl.innerHTML = '<div class="mx-empty">Loading workout history…</div>';

  const currentUserId = username || null;

  // Always read local history so archived workouts still surface
  // even when the backend returns an empty list. Pull from BOTH stores:
  //   - readHistoryArray() reads `tl_workout_history_v1` (entries shaped as
  //     {id, date, title, workout: {...}} — what archive + finalize write).
  //   - loadLogsFromLocalStorage() reads `workoutHistory` (resistance log
  //     shape with top-level exercises), so completion-saved logs appear too.
  const rawLegacy = readHistoryArray()
    .filter(item => {
      const uid = item?.userId || item?.username || item?.workout?.userId;
      if (!currentUserId) return true;
      return !uid || uid === currentUserId;
    });

  const rawResistance = loadLogsFromLocalStorage()
    .filter(log => {
      if (!currentUserId) return true;
      return !log?.userId || log.userId === currentUserId;
    })
    .map(log => ({
      id: log.id || generateLocalId(),
      username: log.userId,
      date: log.date,
      title: log.title,
      workout: log
    }));

  // Dedupe by id so the same workout isn't shown twice when both stores have it.
  const seenLocalIds = new Set();
  const localItems = [...rawLegacy, ...rawResistance].filter(item => {
    const key = item?.id || item?.workout?.id || `${item?.date}|${item?.title}`;
    if (!key) return true;
    if (seenLocalIds.has(key)) return false;
    seenLocalIds.add(key);
    return true;
  });

  let remoteItems = [];
  try {
    if (!window.SERVER_URL || !currentUserId) {
      throw new Error('Backend unavailable for history fetch');
    }
    remoteItems = await fetchWorkoutHistoryFromBackend(currentUserId);
  } catch (error) {
    console.warn('[History] Backend history unavailable, using local only:', error);
  }

  // BUGFIX: merge instead of overriding. Previously a successful-but-empty
  // backend response would wipe out the locally archived workouts.
  const items = mergeRemoteAndLocal(remoteItems, localItems);

  cachedWorkoutHistory = items.map(normalizeHistoryItem)
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  if (!cachedWorkoutHistory.length) {
    containerEl.innerHTML = '<div class="mx-empty">No workouts saved yet.</div>';
    return;
  }

  renderHistoryList(containerEl);

  containerEl.onclick = event => {
    const openButton = event.target.closest('[data-history-index]');
    if (openButton) {
      const index = Number(openButton.dataset.historyIndex);
      const log = cachedWorkoutHistory[index];
      if (log) {
        renderHistoryDetail(containerEl, log);
      }
      return;
    }

    if (event.target.closest('#historyBackBtn')) {
      currentDetailLog = null;
      renderHistoryList(containerEl);
      return;
    }

    if (event.target.closest('.workout-menu-btn') && currentDetailLog) {
      const log = currentDetailLog;
      window.openWorkoutMenu?.(event, [
        { label: 'Save as template', action: () => window.openSaveTemplateModal(templateSourceFor(log)) }
      ]);
      return;
    }

    const actionBtn = event.target.closest('[data-hist-action]');
    if (actionBtn && currentDetailLog) {
      handleTagAction(containerEl, currentDetailLog, actionBtn);
    }
  };
}

async function askGymName(current) {
  const msg = 'Which gym was this at?';
  if (typeof window.showPrompt === 'function') return window.showPrompt(msg, { defaultValue: current || '' });
  return typeof window.prompt === 'function' ? window.prompt(msg, current || '') : null;
}

async function handleTagAction(containerEl, log, button) {
  const user = getCurrentUserId();
  const action = button.dataset.histAction;
  const src = findSourceWorkout(loadSources(user), log);
  if (!src) return;
  const tags = workoutTags(src.list[src.index]);

  // Exercises whose PRs may change: one for a machine toggle, all for a gym change.
  let affected = (src.list[src.index].log || []).map(e => e?.exercise).filter(Boolean);

  if (action === 'machine') {
    const ex = (log.exercises || [])[Number(button.dataset.exIndex)];
    const name = String(ex?.name || '').trim().toLowerCase();
    if (!name) return;
    affected = [ex.name];
    const turnOn = !tags.machine.has(name);
    editSourceWorkout(user, log, (ctx, e) => {
      if (String(e.exercise || '').trim().toLowerCase() !== name) return;
      ctx.altMachine = turnOn;
      if (!turnOn) { delete ctx.machineId; delete ctx.machineName; }
    });
  } else if (action === 'gym-set') {
    const answer = await askGymName(tags.gym);
    if (answer == null) return;
    const gymName = String(answer).trim().slice(0, 40);
    editSourceWorkout(user, log, ctx => { ctx.altGym = true; ctx.gymName = gymName; });
  } else if (action === 'gym-clear') {
    editSourceWorkout(user, log, ctx => { ctx.altGym = false; ctx.gymName = ''; });
  } else {
    return;
  }
  if (typeof window.recalculatePRs === 'function' && window.recalculatePRs(user, affected)) {
    if (typeof window.renderPRs === 'function') window.renderPRs();
    if (typeof window.renderPRBoard === 'function') window.renderPRBoard();
  }
  renderHistoryDetail(containerEl, log);
}

const historyApi = {
  saveWorkoutToLocal,
  loadLocalHistory,
  loadHistory,
  loadWorkoutHistory,
  finalizeResistanceWorkout,
  syncWorkoutToBackend,
  renderWorkoutHistory
};

if (typeof window !== 'undefined') {
  window.historyApi = historyApi;
}

export default historyApi;
