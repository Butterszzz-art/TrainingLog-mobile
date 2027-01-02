/* Free split checker (split-check.html): pasted text → SplitText →
 * ProgramAuditCore → gaps, body map and sets per region. Runs in the page;
 * nothing is sent or stored. The fixes are part of the app (Pro). */
(function () {
  'use strict';

  const EXAMPLE = 'Push\nBench Press 4x8\nOverhead Press 3x8\nTriceps Pushdown 3x12\n\nPull\nDeadlift 3x5\nBarbell Row 4x8\nBarbell Curl 3x10\n\nLegs\nBack Squat 4x6\nLeg Press 3x10\nStanding Calf Raise 4x12';
  const $ = id => document.getElementById(id);
  const A = window.ProgramAuditCore;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => String(Math.round(n * 10) / 10);
  const list = names => { const u = [...new Set(names)]; return esc(u.slice(0, 6).join(', ')) + (u.length > 6 ? ' and ' + (u.length - 6) + ' more' : ''); };

  function resultHtml(r, parsed) {
    const total = r.gaps.length + r.moreGaps;
    const shown = r.muscles.filter(m => m.sets > 0);
    return `<h2 id="scResultTitle">${total ? total + (total === 1 ? ' gap' : ' gaps') + ' in your week' : 'No gaps found'}</h2>
      <p class="sc-sub">${r.days} ${r.days === 1 ? 'day' : 'days'} read, ${r.weeklySets} sets a week.</p>
      ${total ? `<ul class="sc-gaps">${r.gaps.map(g => `<li><strong>${esc(g.label)}</strong><span>${esc(A.gapText(g))}</span></li>`).join('')}</ul>` : '<p>Every main muscle and region gets work.</p>'}
      ${r.moreGaps ? `<p class="sc-sub">${r.moreGaps} more after these.</p>` : ''}
      ${window.RegionMap.render(window.RegionMap.fromMuscles(r.muscles))}
      <details class="sc-table"><summary>Sets for every region</summary><table><thead><tr><th scope="col">Region</th><th scope="col">Sets a week</th></tr></thead><tbody>
        ${shown.map(m => `<tr class="sc-muscle"><th scope="row">${esc(m.label)}</th><td>${num(m.sets)}</td></tr>${m.regions.length > 1 ? m.regions.map(x => `<tr><td>${esc(x.label)}</td><td>${num(x.sets)}</td></tr>`).join('') : ''}`).join('')}
      </tbody></table></details>
      ${parsed.assumed.length ? `<p class="sc-sub">No set count given, so counted as ${window.SplitText.DEFAULT_SETS}: ${list(parsed.assumed)}.</p>` : ''}
      ${r.unmapped.length ? `<p class="sc-sub">Not counted, because we don't know the exercise: ${list(r.unmapped)}.</p>` : ''}
      <div class="sc-cta"><h3>${total ? 'Fix them in the app' : 'Train it in the app'}</h3>
        <p>${total ? 'Pocket Coach Pro suggests exercises and sets for each gap, for the equipment you have, and adds them to your program in one tap.' : 'Build this split in Pocket Coach, log every set and see which regions you really train.'}</p>
        <div class="sc-acts"><a class="sc-btn" href="index.html">Open Pocket Coach</a><a class="sc-link" href="pricing.html">See plans</a></div></div>`;
  }

  function check() {
    const parsed = window.SplitText.parse($('scText').value);
    const factor = Number(document.querySelector('input[name="freq"]:checked').value);
    const r = parsed.days.length ? A.auditDays(parsed.days, { factor, fixes: false }) : null;
    const counted = r && r.muscles.some(m => m.sets > 0);
    const out = $('scResult');
    if (!counted) {
      out.hidden = true;
      $('scError').textContent = parsed.days.length
        ? 'We didn\'t recognise any of these exercises. Try their common names, like "Bench Press 4x8".'
        : 'Add at least one exercise, like "Bench Press 4x8".';
      $('scText').focus();
      return;
    }
    $('scError').textContent = '';
    out.innerHTML = resultHtml(r, parsed);
    out.hidden = false;
    out.focus({ preventScroll: true });
    if (out.getBoundingClientRect().top > window.innerHeight * 0.6) out.scrollIntoView({ block: 'start' });
  }

  $('scForm').addEventListener('submit', e => { e.preventDefault(); check(); });
  $('scExample').addEventListener('click', () => { $('scText').value = EXAMPLE; check(); });
  document.querySelectorAll('input[name="freq"]').forEach(i => i.addEventListener('change', () => { if (!$('scResult').hidden) check(); }));
})();
