/**
 * @jest-environment node
 */
// Startup timing bootstrap (PERF-1): the first thing in <head> defines
// window.__pcMark, which records each mark once and logs it only when
// localStorage pcPerfDebug = '1'.
const fs = require('fs');
const vm = require('vm');

const html = fs.readFileSync('index.html', 'utf8');

function bootstrap() {
  const head = html.slice(html.indexOf('<head>') + '<head>'.length);
  const first = head.match(/^\s*<script>([\s\S]*?)<\/script>/);
  if (!first) throw new Error('no inline script at the start of <head>');
  return first[1];
}

function run(debug) {
  let now = 0;
  const logs = [];
  const marks = [];
  const store = debug ? { pcPerfDebug: '1' } : {};
  const window = {};
  const ctx = {
    window,
    performance: { now: () => (now += 10), mark: name => marks.push(name) },
    localStorage: { getItem: k => (k in store ? store[k] : null) },
    console: { log: msg => logs.push(msg) },
  };
  vm.createContext(ctx);
  vm.runInContext(bootstrap(), ctx);
  return { window, logs, marks };
}

test('the timing bootstrap is the first script in <head>', () => {
  expect(bootstrap()).toContain('window.__pcT0 = performance.now()');
});

test('records each mark once, as a performance mark', () => {
  const { window, marks } = run(false);
  window.__pcMark('shell-painted');
  window.__pcMark('home-rendered');
  window.__pcMark('shell-painted');
  expect(window.__pcMarks.map(m => m.name)).toEqual(['shell-painted', 'home-rendered']);
  expect(marks).toEqual(['shell-painted', 'home-rendered']);
});

test('logs only with pcPerfDebug = 1', () => {
  const quiet = run(false);
  quiet.window.__pcMark('app-main-end');
  expect(quiet.logs).toEqual([]);

  const loud = run(true);
  loud.window.__pcMark('app-main-end');
  expect(loud.logs).toEqual(['[perf] app-main-end: 20ms']);
});

test('the app marks auth restored, Home rendered and the end of the main script', () => {
  const appMain = fs.readFileSync('js/app-main.js', 'utf8');
  for (const name of ['auth-restored', 'home-rendered', 'app-main-end']) {
    expect(appMain).toContain(`window.__pcMark('${name}')`);
  }
  expect(html).toContain("window.__pcMark('shell-painted')");
  expect(html).toMatch(/<div id="perfTimingsRow"[^>]*hidden/);
});
