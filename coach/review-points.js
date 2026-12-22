/* Client file → Training: "What to raise", suggested check-in points for the
 * 7 days on screen.
 *
 * Fixed rules over what training-review.js and activity-review.js already
 * worked out; no AI and no network. Each point carries the numbers it comes
 * from and a line the coach can use. The lines ask, they don't diagnose: a
 * missing log isn't proof that a session was missed.
 *
 * What makes a point:
 *   - planned training days that weren't logged
 *   - lifts down 3% or more (training-review.js LOOK). Left out in a deload
 *     week. If they stopped further from failure than last time and that
 *     covers the drop, it is an effort point instead.
 *   - muscles under 80% of the planned sets, not counting days that weren't
 *     logged at all
 *   - 2 or more sessions rated 4/5 or 5/5 for fatigue
 *   - cardio under half of their usual week
 *   - steps 20% under usual, or under 80% of their goal
 *   - going well: every planned session done, best lift of the block, step goal
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ReviewPoints = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MAX_RAISE = 5;
  const LOW_CARDIO = 0.5;
  const MIN_USUAL_CARDIO = 30;  // minutes a week before a drop means anything
  const LOW_STEPS = 0.8;
  const MIN_STEP_DAYS = 4;
  const TIRED = 4;              // of 5
  const BAD_SLEEP = 4;          // of 10, or lower
  const HIGH_STRESS = 7;        // of 10, or higher

  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
  const int = n => Math.round(n).toLocaleString('en-GB');
  const pct = n => Math.abs(Math.round(n * 10) / 10) + '%';
  const day = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const list = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const some = (names, max) => list(names.length > max ? names.slice(0, max).concat((names.length - max) + ' more') : names);
  const uniq = a => [...new Set(a)];

  /**
   * o: { review (TrainingReview.build() or null), activity
   * (ActivityReview.build() or null), checkIn (the latest check-in or null) }
   * → [{ id, good, title, why, say }], most important first.
   */
  function build(o) {
    const r = o.review;
    const a = o.activity;
    const raise = [];
    const good = [];
    if (r) {
      const t = r.totals;
      if (t.plannedSessions && !t.sessions) {
        raise.push({ id: 'missed', title: 'No sessions logged', why: t.plannedSessions + ' planned in these 7 days.',
          say: 'I don’t see any sessions logged for these 7 days. Did you train, or did something get in the way?' });
      } else if (r.missed.length) {
        raise.push({ id: 'missed', title: some(r.missed, 3) + ' not logged', why: t.sessions + ' of ' + t.plannedSessions + ' planned sessions logged.',
          say: 'I can’t see ' + some(r.missed, 3) + ' in your log. Did you do it and not log it, or did something get in the way?' });
      }

      const down = r.position && r.position.deload ? [] : r.lifts.filter(l => l.look);
      const eased = down.filter(l => l.easier);
      const real = down.filter(l => !l.easier).sort((x, y) => (y.again ? 1 : 0) - (x.again ? 1 : 0) || x.pct - y.pct);
      if (real.length) {
        const ci = o.checkIn;
        const near = ci && ci.date >= r.from && ci.date <= r.to;
        const low = near ? [ci.sleep != null && ci.sleep <= BAD_SLEEP ? 'sleep ' + ci.sleep + '/10' : '', ci.stress != null && ci.stress >= HIGH_STRESS ? 'stress ' + ci.stress + '/10' : ''].filter(Boolean) : [];
        const names = uniq(real.map(l => l.lift.name));
        raise.push({ id: 'down', title: some(names, 3) + ' down',
          why: real.slice(0, 3).map(l => l.lift.name + ' −' + pct(l.pct) + ' on ' + day(l.session.date) + (l.again ? ', second drop in a row' : '')).join('; ') + '.'
            + (low.length ? ' Their check-in on ' + day(ci.date) + ' had ' + list(low) + '.' : ''),
          say: some(names, 3) + ' came in lower than last time. How did ' + (names.length > 1 ? 'those' : 'that') + ' feel, and was anything different: sleep, food, setup, any pain?' });
      }

      const short = r.muscles.filter(m => m.short && m.muscle !== 'other' && !m.missedDays);
      if (short.length) {
        raise.push({ id: 'sets', title: 'Fewer sets than planned: ' + some(short.map(m => m.muscle), 3),
          why: short.slice(0, 3).map(m => m.muscle.charAt(0).toUpperCase() + m.muscle.slice(1) + ' ' + m.sets + ' of ' + m.planned).join('; ') + ' sets.',
          say: 'You did fewer ' + some(short.map(m => m.muscle), 3) + ' sets than planned. Was that time, equipment or how it felt?' });
      }

      const rated = r.sessions.filter(s => s.session.rating && s.session.rating.fatigue);
      const tired = rated.filter(s => s.session.rating.fatigue >= TIRED);
      if (tired.length >= 2) {
        raise.push({ id: 'fatigue', title: 'High fatigue ratings', why: tired.length + ' of ' + rated.length + ' rated sessions at 4/5 or more for fatigue.',
          say: 'You rated ' + tired.length + ' sessions high for fatigue. How are you recovering between sessions?' });
      }
      if (eased.length) {
        const names = uniq(eased.map(l => l.lift.name));
        raise.push({ id: 'effort', title: 'Stopped further from failure: ' + some(names, 3),
          why: eased.slice(0, 3).map(l => l.lift.name + ' ' + l.best.rir + ' RIR, last time ' + l.lastBest.rir).join('; ') + '. That covers the drop in load or reps.',
          say: 'On ' + some(names, 3) + ' you left more in reserve than last time. Was that on purpose?' });
      }

      if (t.plannedSessions && t.sessions >= t.plannedSessions && !r.missed.length) {
        good.push({ id: 'done', good: true, title: 'All planned sessions done', why: t.sessions + ' logged, ' + t.plannedSessions + ' planned.', say: 'You got every planned session in. Nice work.' });
      }
      if (r.top) {
        good.push({ id: 'top', good: true, title: r.top.lift.name + ' up ' + pct(r.top.blockPct), why: 'Since the block started on ' + day(r.blockFrom) + ', as an estimated 1RM.',
          say: r.top.lift.name + ' is up about ' + pct(r.top.blockPct) + ' since the block started.' });
      }
    }
    if (a) {
      if (a.usualWeeks >= 2 && a.usualMinutes >= MIN_USUAL_CARDIO && a.minutes < a.usualMinutes * LOW_CARDIO) {
        raise.push({ id: 'cardio', title: a.minutes ? 'Less cardio than usual' : 'No cardio logged', why: Math.round(a.minutes) + ' min, usually ' + Math.round(a.usualMinutes) + ' min a week.',
          say: 'Your cardio was at ' + Math.round(a.minutes) + ' minutes, against about ' + Math.round(a.usualMinutes) + ' in a usual week. What got in the way?' });
      }
      if (a.average !== null && a.countedDays >= MIN_STEP_DAYS) {
        const under = a.usualSteps !== null && a.average < a.usualSteps * LOW_STEPS;
        if (under || (a.goal && a.average < a.goal * LOW_STEPS)) {
          const than = under ? int(a.usualSteps) + ' usually' : 'a goal of ' + int(a.goal);
          raise.push({ id: 'steps', title: under ? 'Fewer steps than usual' : 'Steps under their goal', why: int(a.average) + ' a day over ' + a.countedDays + ' full days, against ' + than + '.',
            say: 'Your steps averaged ' + int(a.average) + ' a day, against ' + than + '. Was it a busier week than normal?' });
        } else if (a.goal && a.goalDays === a.countedDays) {
          good.push({ id: 'stepGoal', good: true, title: 'Step goal reached every counted day', why: int(a.average) + ' a day over ' + a.countedDays + ' full days, goal ' + int(a.goal) + '.', say: 'You reached your step goal on every day I can see.' });
        }
      }
    }
    return raise.slice(0, MAX_RAISE).concat(good);
  }

  /** The draft: what went well first, then the questions. */
  function message(points, o) {
    const line = p => '• ' + p.say;
    return 'Hi ' + o.first + ', I went through your log for ' + day(o.from) + ' to ' + day(o.to) + '.\n\n'
      + points.filter(p => p.good).concat(points.filter(p => !p.good)).map(line).join('\n');
  }

  /** o: { points, off (ids the coach unticked), helpers: { cardHead } } */
  function html(o) {
    const off = o.off || [];
    const row = p => '<label class="tr-point"><input type="checkbox" data-tr-point="' + p.id + '"' + (off.includes(p.id) ? '' : ' checked') + '>'
      + '<span><b>' + esc(p.title) + '</b><small>' + esc(p.why) + '</small><q>' + esc(p.say) + '</q></span></label>';
    const raise = o.points.filter(p => !p.good);
    const good = o.points.filter(p => p.good);
    const chip = raise.length ? '<span class="ca-chip ca-chip--brass">' + raise.length + ' to raise</span>' : '';
    return '<div class="d-card">' + o.helpers.cardHead('What to raise', null, null, chip)
      + (raise.length ? raise.map(row).join('') : '<p class="ws-empty-note">Nothing stands out in these 7 days.</p>')
      + (good.length ? '<div class="ca-kicker tr-point-head">Going well</div>' + good.map(row).join('') : '')
      + (o.points.length ? '<div class="ca-actions tr-point-actions"><button type="button" class="bulk-action-btn" data-tr="message"' + (o.points.every(p => off.includes(p.id)) ? ' disabled' : '') + '>Write message</button>'
        + '<p class="ws-empty-note">Puts the ticked points in a draft for you to edit. Nothing is sent until you press Send.</p></div>' : '') + '</div>';
  }

  return { build, message, html };
});
