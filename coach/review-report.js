/* Client file → Training → PDF report: the 7 days on screen as a light, A4
 * page the coach can save as a PDF and send. Opens in its own tab, like the
 * app's progress report, and uses the browser's print dialog.
 *
 * Built from the same review.build() results as the tab, so the numbers can't
 * differ. It is written for the client: the coach's notes hold only the ticked
 * lines of "What to raise" (not the reasons behind them) and can be edited on
 * the page before saving.
 *
 * html() is pure; open() is the only part that touches the browser. */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ReviewReport = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ch]));
  const day = (iso, opts) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short', timeZone: 'UTC' }, opts));
  const int = n => Math.round(n).toLocaleString('en-GB');
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  const CSS = `
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #e9edeb; color: #17201c; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .bar { position: sticky; top: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; padding: 12px 20px; background: #10231b; color: #fff; }
    .bar button { padding: 9px 18px; border: 0; border-radius: 999px; background: #4fb286; color: #07130d; font: inherit; font-weight: 700; cursor: pointer; }
    .bar label { display: inline-flex; gap: 7px; align-items: center; cursor: pointer; }
    .bar span { color: #b9c9c1; }
    main { max-width: 210mm; margin: 20px auto; padding: 14mm; background: #fff; }
    header { display: flex; justify-content: space-between; gap: 20px; padding-bottom: 12px; border-bottom: 2px solid #1f7a55; }
    h1 { margin: 0; font-size: 24px; line-height: 1.15; }
    h2 { margin: 22px 0 8px; font-size: 14px; color: #1f7a55; break-after: avoid; }
    h3 { margin: 14px 0 4px; font-size: 13px; break-after: avoid; }
    h3 small, .muted, td small { color: #5c6a63; font-weight: 400; }
    .range { margin-top: 3px; font-size: 15px; }
    .ctx { text-align: right; }
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-top: 16px; }
    .tile { padding: 10px 12px; border: 1px solid #d5ddd9; border-radius: 8px; break-inside: avoid; }
    .tile b { display: block; font-size: 20px; line-height: 1.2; }
    .tile small { color: #5c6a63; }
    .notes { padding: 10px 14px; border-left: 3px solid #1f7a55; background: #f1f7f4; white-space: pre-wrap; min-height: 42px; }
    .notes:focus { outline: 2px solid #4fb286; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th { padding: 4px 10px 4px 0; text-align: left; font-size: 11px; color: #5c6a63; border-bottom: 1px solid #b8c4be; }
    td { padding: 5px 10px 5px 0; vertical-align: top; border-bottom: 1px solid #e3e9e6; }
    td small { display: block; font-size: 11px; }
    tr { break-inside: avoid; }
    thead { display: table-header-group; }
    td:has(.meter) { width: 55%; }
    .meter { display: block; width: 100%; height: 7px; margin-top: 6px; border-radius: 4px; background: #e3e9e6; }
    .meter i { display: block; height: 100%; border-radius: 4px; background: #2f8f66; }
    .up { color: #1f7a55; font-weight: 600; }
    .down { color: #a4452c; font-weight: 600; }
    .no-sessions .sessions { display: none; }
    @media print { body { background: #fff; } .bar { display: none; } main { max-width: none; margin: 0; padding: 0; } .notes.is-empty, .notes-head.is-empty { display: none; } }
    @media (max-width: 700px) { main { margin: 0; padding: 18px; } header { flex-direction: column; } .ctx { text-align: left; } }`;

  const table = (heads, rows) => '<table><thead><tr>' + heads.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>'
    + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  const tile = (label, value, sub) => '<div class="tile"><small>' + label + '</small><b>' + value + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';

  /**
   * o: { name, review, activity (ActivityReview.build() or null), context
   * ([[label, value]]), points (ticked) }
   */
  function html(o, deps) {
    const T = ((deps && deps.TR) || root.TrainingReview).text;
    const A = (deps && deps.AR) || root.ActivityReview;
    const r = o.review;
    const a = o.activity;
    const from = (r || a).from;
    const to = (r || a).to;
    const range = day(from) + ' – ' + day(to, { year: 'numeric' });
    const changeCell = l => (l.pct === null ? '<span class="muted">' + T.label(l) + '</span>'
      : '<span class="' + (l.kind === 'up' ? 'up' : l.kind === 'down' ? 'down' : '') + '">' + (l.kind === 'held' ? 'Held (' + T.pct(l.pct) + ')' : T.pct(l.pct)) + '</span>');

    const tiles = [];
    if (r) {
      const t = r.totals;
      const compared = t.up + t.held + t.down;
      tiles.push(tile('Sessions', t.sessions + (t.plannedSessions ? ' of ' + t.plannedSessions : ''), t.plannedSessions ? 'planned' : 'logged'));
      tiles.push(tile('Working sets', t.sets + (t.plannedSets ? ' of ' + t.plannedSets : ''), t.plannedSets ? 'planned' : 'logged'));
      if (compared) tiles.push(tile('Lifts up', t.up + ' of ' + compared, t.held + ' held · ' + t.down + ' down'));
    }
    if (a && (a.cardio.length || a.usualMinutes)) tiles.push(tile('Cardio', A.minutesText(a.minutes), a.usualMinutes ? 'usually ' + A.minutesText(a.usualMinutes) + ' a week' : a.cardio.length + (a.cardio.length === 1 ? ' session' : ' sessions')));
    if (a && a.average !== null) tiles.push(tile('Steps a day', int(a.average), a.goal ? 'goal ' + int(a.goal) : 'average of ' + a.countedDays + ' days'));

    const points = o.points || [];
    const notes = points.filter(p => p.good).concat(points.filter(p => !p.good)).map(p => '• ' + p.say).join('\n');
    const parts = [];
    if (r && r.lifts.length) {
      const block = r.lifts.some(l => l.blockPct !== null);
      parts.push('<h2>Progress on each lift</h2>' + table(['Lift', 'Last time', 'This week', 'Change'].concat(block ? 'Since ' + esc(day(r.blockFrom)) : []),
        r.lifts.map(l => ['<b>' + esc(l.lift.name) + '</b><small>' + esc([T.dayName(l.session), day(l.session.date), l.lift.place].filter(Boolean).join(' · ')) + '</small>',
          l.last ? esc(T.set(l.lastBest, l.last.lift.unit)) + '<small>' + esc(day(l.last.session.date)) + '</small>' : '—',
          esc(T.set(l.best, l.lift.unit)) + (l.best && l.best.rir !== null && l.best.rir !== undefined ? '<small>' + esc(l.best.rir) + ' RIR</small>' : ''),
          changeCell(l)].concat(block ? (l.blockPct === null ? '—' : T.pct(l.blockPct)) : [])))
        + '<p class="muted">Best set of each lift, as an estimated one-rep max, against the last time you did the same training day at the same gym and machine. RIR = reps in reserve.</p>');
    }
    if (r && r.muscles.length) {
      const max = Math.max(1, ...r.muscles.map(m => m.sets));
      parts.push('<h2>Sets per muscle</h2>' + table(['Muscle', r.hasPlan ? 'Sets done of planned' : 'Sets done', ''], r.muscles.map(m => [esc(cap(m.muscle)),
        m.sets + (r.hasPlan && m.planned ? ' of ' + m.planned : ''),
        '<span class="meter"><i style="width:' + Math.min(100, Math.round((m.sets / (r.hasPlan && m.planned ? m.planned : r.hasPlan ? m.sets || 1 : max)) * 100)) + '%"></i></span>'])));
    }
    if (a && a.cardio.length) {
      parts.push('<h2>Cardio</h2>' + table(['Session', 'Time', 'Distance', 'Pace'], a.cardio.map(e => ['<b>' + esc(A.typeName(e.type)) + '</b><small>' + esc(day(e.date, { weekday: 'short' })) + '</small>',
        A.minutesText(e.duration), e.distance ? Math.round(e.distance * 100) / 100 + ' km' : '—', A.paceText(e) || '—'])));
    }
    if (a && a.days.some(d => d.steps)) {
      parts.push('<h2>Steps</h2>' + table(a.days.map(d => esc(day(d.date, { weekday: 'short' }))), [a.days.map(d => (d.steps ? int(d.steps) + (d.soFar ? '<small>so far</small>' : '') : '—'))]));
    }
    if (r && r.sessions.length) {
      parts.push('<section class="sessions"><h2>Every session</h2>' + r.sessions.map(s => '<h3>' + esc(s.name) + ' <small>' + esc(day(s.session.date, { weekday: 'short' })) + (s.session.durationMin ? ' · ' + Math.round(s.session.durationMin) + ' min' : '') + '</small></h3>'
        + table(['Lift', 'Sets (weight × reps @ reps in reserve)'], s.rows.map(x => ['<b>' + esc(x.lift.name) + '</b>' + (x.lift.place ? '<small>' + esc(x.lift.place) + '</small>' : ''),
          esc(T.sets(x.lift)) + (x.lift.sets.some(y => y.weight) ? ' <span class="muted">' + esc(x.lift.unit) + '</span>' : '')]))).join('') + '</section>');
    }
    if (!parts.length) parts.push('<p class="muted">Nothing logged in these 7 days.</p>');

    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      // The browser suggests the title as the file name.
      + '<title>' + esc('Training review - ' + o.name + ' - ' + to) + '</title><style>' + CSS + '</style></head><body>'
      + '<div class="bar"><button type="button" id="save">Save as PDF</button>'
      + (r && r.sessions.length ? '<label><input type="checkbox" id="sessions" checked> Every session, set by set</label>' : '')
      + '<span>Click the notes to edit them. In the print window, choose “Save as PDF”.</span></div>'
      + '<main><header><div><h1>' + esc(o.name) + '</h1><div class="range">Training review, ' + esc(range) + '</div></div>'
      + '<div class="ctx">' + (o.context || []).map(([k, v]) => '<div><span class="muted">' + esc(k) + '</span> ' + esc(v) + '</div>').join('') + '</div></header>'
      + (tiles.length ? '<div class="tiles">' + tiles.join('') + '</div>' : '')
      + '<h2 class="notes-head">Notes from your coach</h2><div class="notes" id="notes" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Notes from your coach">' + esc(notes) + '</div>'
      + parts.join('') + '</main></body></html>';
  }

  /** Opens the report in a new tab. False when the browser blocked it. */
  function open(o) {
    const w = root.open('', '_blank');
    if (!w) return false;
    w.document.open();
    w.document.write(html(o));
    w.document.close();
    const $ = id => w.document.getElementById(id);
    const empty = () => w.document.querySelectorAll('.notes, .notes-head').forEach(el => el.classList.toggle('is-empty', !$('notes').textContent.trim()));
    empty();
    $('notes').addEventListener('input', empty);
    $('save').addEventListener('click', () => w.print());
    $('sessions')?.addEventListener('change', e => w.document.body.classList.toggle('no-sessions', !e.target.checked));
    return true;
  }

  return { html, open };
});
