/* Program audit sheet: the gaps in a planned program, with one-tap fixes.
 *
 *   ProgramAudit.open({
 *     title: 'My 4-day split',
 *     getProgram: () => program,      // read fresh for every check
 *     apply: (changedProgram) => {},  // save it
 *     undo: () => {},                 // put back what the last apply replaced
 *     onClose: () => {},
 *   })
 *
 * The checking is program-audit-core.js. Pro, like Regional Volume: free
 * accounts see how many gaps there are and the first one, without fixes.
 * Opened from My Programs and the builder's Save step (ProgramTabV2.js).
 * Styles: .pau-* in css/program-ui.css, .rv-* in css/progress.css.
 */
(function () {
  'use strict';

  const Core = () => window.ProgramAuditCore;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = k => '<span class="ui-icon" aria-hidden="true">' + ((typeof ICONS !== 'undefined' && ICONS[k]) || '') + '</span>';
  const num = n => String(Math.round(n * 10) / 10);
  const count = (n, word) => num(n) + ' ' + word + (n === 1 ? '' : 's');

  let overlay = null;
  let opts = null;
  let report = null;
  let undoText = '';
  let returnFocus = null;

  function onKey(e) { if (e.key === 'Escape') close(); }

  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.removeEventListener('keydown', onKey);
    const done = opts && opts.onClose;
    opts = null;
    report = null;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
    returnFocus = null;
    if (typeof done === 'function') done();
  }

  function gapHtml(g, gi, withFixes) {
    return `<li class="pau-gap">
        <strong class="pau-gap-name">${esc(g.label)}</strong>
        <p class="pau-gap-text">${esc(Core().gapText(g))}</p>
        ${withFixes && !g.fixes.length ? '<p class="rv-foot">No good fix with this equipment.</p>' : ''}
        ${withFixes ? g.fixes.map((f, fi) => `
          <button type="button" class="pau-fix" data-gap="${gi}" data-fix="${fi}">
            ${ico(f.type === 'swap' ? 'refresh' : 'plus')}
            <span class="pau-fix-main">${esc(Core().fixText(f))}<small>${esc(f.day)} · ${num(f.before)} → ${count(f.after, 'set')} a week</small></span>
          </button>`).join('') : ''}
      </li>`;
  }

  function detailsHtml(r) {
    const rows = r.muscles.map(m => {
      const max = Math.max(...m.regions.map(x => x.sets), 0.0001);
      return `<details class="bb-row rv-muscle">
          <summary class="bb-row-top"><span class="bb-row-name">${esc(m.label)}</span><span class="chip">${count(m.sets, 'set')}</span></summary>
          <div class="rv-regions">${m.regions.map(x => `<div class="rv-region">
            <span class="rv-region-name">${esc(x.label)}</span>
            <div class="ratio-track rv-track"><div class="ratio-fill" style="width:${Math.round((x.sets / max) * 100)}%"></div></div>
            <span class="rv-region-sets">${num(x.sets)}</span>
          </div>`).join('')}</div>
        </details>`;
    }).join('');
    const guessed = r.exercises.filter(e => e.source === 'muscle').map(e => e.exercise);
    const map = window.RegionMap ? window.RegionMap.render(window.RegionMap.fromMuscles(r.muscles)) : '';
    return `${map}<details class="pau-all"><summary>Sets per muscle and region</summary><div class="bb-list">${rows}</div></details>
      ${guessed.length ? `<p class="rv-foot">Estimated from the muscle only: ${esc(guessed.slice(0, 5).join(', '))}${guessed.length > 5 ? '…' : ''}</p>` : ''}
      ${r.unmapped.length ? `<p class="rv-foot">Not counted (unknown exercise): ${esc(r.unmapped.slice(0, 5).join(', '))}${r.unmapped.length > 5 ? '…' : ''}</p>` : ''}`;
  }

  function bodyHtml() {
    if (!report) return '<div class="mx-empty">Add exercises with sets to this program, then check it here.</div>';
    const r = report;
    const total = r.gaps.length + r.moreGaps;
    const paid = typeof window.hasPaidAccess === 'function' && window.hasPaidAccess();
    const lead = `<p class="mx-sub">${count(r.weeklySets, 'hard set')} a week. ${total ? `<strong>${count(total, 'gap')} found.</strong>` : ''}</p>`;
    const undo = undoText ? `<div class="pqa-undo" role="status"><span>${esc(undoText)}</span><button type="button" class="mx-outline" data-pau-undo>Undo</button></div>` : '';

    if (!paid) {
      return lead
        + (total ? `<ul class="pau-gaps">${gapHtml(r.gaps[0], 0, false)}</ul>` : '<p class="pau-clear">No gaps found. Every main muscle gets work.</p>')
        + (typeof window.renderLockedCard === 'function'
          ? window.renderLockedCard('Program audit', 'pro', 'See every gap in your program, fix it with one tap, and check sets per muscle region.') : '');
    }
    const S = window.ExerciseSwaps;
    const gear = S && total ? `<div class="mx-segs pau-gear" role="group" aria-label="Your equipment">${S.GEAR.map(g =>
      `<button type="button" data-pau-gear="${g.id}" class="${g.id === S.getGear() ? 'active' : ''}" aria-pressed="${g.id === S.getGear()}">${g.label}</button>`).join('')}</div>` : '';
    return lead + undo + gear
      + (total ? `<ul class="pau-gaps">${r.gaps.map((g, i) => gapHtml(g, i, true)).join('')}</ul>` : `<p class="pau-clear">${ico('check')}<span>No gaps found. Every main muscle and region gets work.</span></p>`)
      + (r.moreGaps ? `<p class="rv-foot">${count(r.moreGaps, 'more gap')}. Fix these first, then the rest show here.</p>` : '')
      + (r.multiWeek && total ? '<p class="rv-foot">Checked on the first week. A fix changes every week with that exercise or day, except deload and break weeks.</p>' : '')
      + detailsHtml(r)
      + '<p class="rv-foot">Set counts are estimates for planning. If you leave a muscle out on purpose, ignore its gap.</p>';
  }

  function draw() {
    report = Core().audit(opts.getProgram() || {}, { gear: window.ExerciseSwaps ? window.ExerciseSwaps.getGear() : 'gym' });
    overlay.querySelector('.pau-body').innerHTML = bodyHtml();
  }

  function run(action, done) {
    try { action(); undoText = done; } catch (err) {
      if (window.showToast) window.showToast((err && err.message) || 'Could not save that change.', 'error');
    }
    draw();
    const sheet = overlay.querySelector('.mx-sheet');
    sheet.scrollTop = 0;
    // The button that was tapped is gone after the redraw.
    (overlay.querySelector('[data-pau-undo]') || overlay.querySelector('[data-pau-close]')).focus({ preventScroll: true });
  }

  function open(options) {
    if (!Core() || !options || typeof options.getProgram !== 'function') return;
    close();
    opts = options;
    undoText = '';
    returnFocus = document.activeElement;
    overlay = document.createElement('div');
    overlay.className = 'mx-sheet-backdrop pau-backdrop';
    overlay.innerHTML = `
      <div class="mx-sheet pau-sheet" role="dialog" aria-modal="true" aria-labelledby="pauTitle">
        <div class="mx-sheet-head">
          <h3 class="pod-title mx-h3" id="pauTitle">${esc(options.title || 'Program audit')}</h3>
          <button type="button" class="mx-iconbtn mx-iconbtn--ghost" data-pau-close aria-label="Close">${ico('x')}</button>
        </div>
        <div class="pau-body"></div>
      </div>`;
    overlay.addEventListener('click', e => {
      if (e.target === overlay || e.target.closest('[data-pau-close]')) return close();
      if (e.target.closest('.upgrade-cta-btn')) return close(); // the plans page opens underneath
      if (e.target.closest('[data-pau-undo]')) return run(() => opts.undo(), '');
      const gear = e.target.closest('[data-pau-gear]');
      if (gear) {
        window.ExerciseSwaps.setGear(gear.dataset.pauGear);
        draw();
        overlay.querySelector(`[data-pau-gear="${gear.dataset.pauGear}"]`).focus({ preventScroll: true });
        return undefined;
      }
      const b = e.target.closest('.pau-fix');
      if (!b) return undefined;
      const gap = report.gaps[Number(b.dataset.gap)];
      const fix = gap && gap.fixes[Number(b.dataset.fix)];
      if (!fix) return undefined;
      return run(() => opts.apply(Core().applyFix(opts.getProgram(), fix)),
        fix.type === 'swap' ? `Swapped ${fix.name} for ${fix.to}.` : `Added ${count(fix.sets, 'set')} of ${fix.name}.`);
    });
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey);
    draw();
    overlay.querySelector('[data-pau-close]').focus({ preventScroll: true });
  }

  window.ProgramAudit = { open, close };
})();
