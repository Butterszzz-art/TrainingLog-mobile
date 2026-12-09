// Startup timings row in Settings (#perfTimingsRow). Hidden unless
// localStorage pcPerfDebug = '1'. Lists the __pcMark() marks set in the
// <head> bootstrap (ms since navigation start), plus the browser's own
// first-contentful-paint and load-event times when it reports them.
// How to read and record them: docs/perf-baseline.md.
(function () {
  function enabled() {
    try { return localStorage.getItem('pcPerfDebug') === '1'; } catch (e) { return false; }
  }
  if (!enabled()) return;

  function browserTimes() {
    var out = [];
    try {
      var fcp = performance.getEntriesByName('first-contentful-paint')[0];
      if (fcp) out.push({ name: 'first-contentful-paint (browser)', t: fcp.startTime });
      var nav = performance.getEntriesByType('navigation')[0];
      if (nav && nav.domContentLoadedEventEnd) out.push({ name: 'DOMContentLoaded (browser)', t: nav.domContentLoadedEventEnd });
      if (nav && nav.loadEventEnd) out.push({ name: 'load (browser)', t: nav.loadEventEnd });
    } catch (e) {}
    return out;
  }

  function render() {
    var row = document.getElementById('perfTimingsRow');
    if (!row) return;
    var rows = (window.__pcMarks || []).concat(browserTimes())
      .slice().sort(function (a, b) { return a.t - b.t; });
    var html = '<h3 class="pod-title">Startup timings</h3>';
    html += '<table style="width:100%;font-size:13px;border-collapse:collapse;">';
    rows.forEach(function (m) {
      html += '<tr><td style="padding:3px 0;">' + String(m.name).replace(/[<>&]/g, '') +
        '</td><td style="padding:3px 0;text-align:right;font-variant-numeric:tabular-nums;">' +
        Math.round(m.t) + ' ms</td></tr>';
    });
    html += '</table>';
    row.innerHTML = html;
    row.hidden = false;
  }

  window.renderPerfTimings = render;

  document.addEventListener('DOMContentLoaded', function () {
    render();
    // Later marks (home-rendered, load) land after this; refresh whenever
    // Settings is opened.
    var tab = document.getElementById('settingsTab');
    if (tab && window.MutationObserver) {
      new MutationObserver(function () {
        if (tab.classList.contains('active')) render();
      }).observe(tab, { attributes: true, attributeFilter: ['class'] });
    }
  });
  window.addEventListener('load', function () { setTimeout(render, 0); });
})();
