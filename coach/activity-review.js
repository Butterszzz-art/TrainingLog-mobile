/* Client file → Training: the client's cardio and daily steps for the same
 * 7 days as the training review.
 *
 * Data: GET /api/coach/activity/:clientId (traininglog-backend
 * src/routes/coachActivity.js), only while the client shares "Cardio and
 * steps" (Settings → Your Coach). coach.js loads it and shows html().
 *
 * How it's counted:
 *   - a day without a step count is "no count", never 0
 *   - a day whose count was sent before it was over is "so far" and left out
 *     of the average
 *   - "usual" is the average of the 4 weeks before; weeks before the client's
 *     first cardio entry are left out
 *
 * No network and no DOM. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ActivityReview = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const WINDOW = 7;
  const AVG_WEEKS = 4;
  const MIN_USUAL_DAYS = 7; // step counts needed before a "usual" is shown
  const TYPES = {
    run: 'Run', running: 'Run', jog: 'Jog', walk: 'Walk', walking: 'Walk', cycle: 'Cycle', cycling: 'Cycle', bike: 'Cycle',
    swim: 'Swim', swimming: 'Swim', row: 'Row', rowing: 'Row', hiit: 'HIIT', hike: 'Hike', hiking: 'Hike', elliptical: 'Elliptical',
    stair: 'Stairs', stairs: 'Stairs', yoga: 'Yoga', other: 'Other cardio',
  };
  const PACED = ['Run', 'Jog', 'Walk', 'Hike'];

  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const fmtDay = (iso, opts) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, opts));
  const int = n => Math.round(n).toLocaleString('en-GB');
  const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  function typeName(type) {
    const t = String(type || '').trim();
    return TYPES[t.toLowerCase()] || (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : 'Cardio');
  }

  function minutesText(min) {
    const m = Math.round(min);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }

  /** "5:30 /km" on foot, "24.0 km/h" otherwise; '' without a distance. */
  function paceText(e) {
    if (!(e.distance > 0) || !(e.duration > 0)) return '';
    if (!PACED.includes(typeName(e.type))) return (e.distance / (e.duration / 60)).toFixed(1) + ' km/h';
    const sec = Math.round((e.duration / e.distance) * 60);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') + ' /km';
  }

  /** The 7 days ending `end`, next to the 4 weeks before. */
  function build({ activity, end, today }) {
    const from = addDays(end, 1 - WINDOW);
    const usualFrom = addDays(from, -AVG_WEEKS * 7);
    const all = activity.cardio || [];
    const cardio = all.filter(e => e.date >= from && e.date <= end).sort((a, b) => a.date.localeCompare(b.date));
    const first = all.reduce((min, e) => (!min || e.date < min ? e.date : min), null);
    const weeks = [];
    for (let i = 1; i <= AVG_WEEKS; i++) {
      const a = addDays(from, -7 * i);
      const b = addDays(a, 6);
      if (a < activity.from || !first || b < first) break;
      weeks.push(all.filter(e => e.date >= a && e.date <= b).reduce((n, e) => n + e.duration, 0));
    }

    const steps = activity.steps || {};
    const partial = d => d >= today || (!!activity.stepsAsOf && d >= activity.stepsAsOf);
    const days = Array.from({ length: WINDOW }, (_, i) => addDays(from, i))
      .map(date => ({ date, steps: steps[date] || null, soFar: !!steps[date] && partial(date) }));
    const full = days.filter(d => d.steps && !d.soFar);
    const before = Object.keys(steps).filter(d => d >= usualFrom && d < from).map(d => steps[d]);
    const goal = activity.stepsGoal || null;
    return {
      from, to: end,
      cardio, minutes: cardio.reduce((n, e) => n + e.duration, 0), usualMinutes: mean(weeks), usualWeeks: weeks.length,
      days, countedDays: full.length, average: mean(full.map(d => d.steps)),
      usualSteps: before.length >= MIN_USUAL_DAYS ? mean(before) : null,
      goal, goalDays: goal ? full.filter(d => d.steps >= goal).length : null,
    };
  }

  function cardioHtml(r, h) {
    const usual = r.usualMinutes === null ? '' : 'Usually ' + minutesText(r.usualMinutes) + ' a week (average of the ' + (r.usualWeeks === 1 ? 'week' : r.usualWeeks + ' weeks') + ' before).';
    if (!r.cardio.length) {
      return '<div class="d-card">' + h.cardHead('Cardio') + '<p class="ws-empty-note">No cardio logged in these 7 days.' + (usual ? ' ' + usual : '') + '</p></div>';
    }
    const rows = r.cardio.map(e => '<tr><td><b>' + esc(typeName(e.type)) + '</b><small>' + esc(fmtDay(e.date, { weekday: 'short', day: 'numeric', month: 'short' })) + '</small></td>'
      + '<td>' + minutesText(e.duration) + (e.calories ? '<small>' + int(e.calories) + ' kcal</small>' : '') + '</td>'
      + '<td>' + (e.distance ? (Math.round(e.distance * 100) / 100) + ' km<small>' + paceText(e) + '</small>' : '—') + '</td>'
      + '<td>' + (e.intensity ? esc(e.intensity.charAt(0).toUpperCase() + e.intensity.slice(1)) : e.fromTracker ? 'From tracker' : '—') + (e.heartRate ? '<small>' + Math.round(e.heartRate) + ' bpm</small>' : '') + '</td></tr>').join('');
    return '<div class="d-card">' + h.cardHead('Cardio', minutesText(r.minutes), ' in ' + plural(r.cardio.length, 'session'))
      + (usual ? '<p class="ws-empty-note">' + usual + '</p>' : '')
      + '<div class="tr-scroll"><table class="tr-table"><thead><tr><th>Session</th><th>Time</th><th>Distance</th><th>Effort</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function stepsHtml(r, h) {
    if (!r.days.some(d => d.steps)) {
      return '<div class="d-card">' + h.cardHead('Steps') + '<p class="ws-empty-note">No step counts for these 7 days. They come from a connected tracker or Apple Health, or are typed in on Home.</p></div>';
    }
    const max = Math.max(r.goal || 0, ...r.days.map(d => d.steps || 0));
    const bars = r.days.map(d => {
      const label = fmtDay(d.date, { weekday: 'short' });
      const title = fmtDay(d.date, { weekday: 'long', day: 'numeric', month: 'long' }) + ': ' + (d.steps ? int(d.steps) + ' steps' + (d.soFar ? ' so far' : '') : 'no count');
      return '<div class="ca-bar' + (d.steps && r.goal && d.steps >= r.goal ? ' is-now' : '') + '" title="' + esc(title) + '">'
        + '<b>' + (d.steps ? (d.steps / 1000).toFixed(1) + 'k' : '–') + '</b><span class="ca-bar-track">' + (d.steps ? '<i style="height:' + Math.max(4, Math.round((d.steps / max) * 100)) + '%"></i>' : '') + '</span>'
        + '<small>' + esc(label) + (d.soFar ? '*' : '') + '</small></div>';
    }).join('');
    const notes = [
      r.goal ? 'Goal ' + int(r.goal) + ' a day' + (r.countedDays ? ': reached on ' + r.goalDays + ' of ' + plural(r.countedDays, 'full day') : '') + '.' : '',
      r.usualSteps !== null ? 'Usually ' + int(r.usualSteps) + ' a day (4 weeks before).' : '',
      r.days.some(d => !d.steps) ? plural(r.days.filter(d => !d.steps).length, 'day') + ' without a count.' : '',
      r.days.some(d => d.soFar) ? '* Count so far, not in the average.' : '',
    ].filter(Boolean).join(' ');
    return '<div class="d-card">' + h.cardHead('Steps', r.average === null ? '—' : int(r.average), ' a day on average')
      + '<div class="ca-bars tr-steps">' + bars + '</div>' + (notes ? '<p class="ws-empty-note">' + notes + '</p>' : '') + '</div>';
  }

  /** o: { activity, end, today, helpers: { cardHead } } */
  function html(o) {
    const r = build(o);
    return '<div class="tr-activity">' + cardioHtml(r, o.helpers) + stepsHtml(r, o.helpers) + '</div>';
  }

  return { build, html, paceText, minutesText, typeName };
});
