const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const meta = html.match(/<meta name="viewport"[^>]*>/)[0];
const script = html.match(/<script id="ios-no-focus-zoom">([\s\S]*?)<\/script>/)[1];

function viewportFor(userAgent, maxTouchPoints) {
  const { document } = new JSDOM(meta).window;
  new Function('document', 'navigator', script)(document, { userAgent, maxTouchPoints });
  return document.querySelector('meta[name="viewport"]').content;
}

const BASE = 'width=device-width, initial-scale=1, viewport-fit=cover';

test.each([
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5],
  ['iPad (desktop user agent)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5],
])('%s: scale is capped so focusing a field cannot zoom the app', (_, ua, touch) => {
  expect(viewportFor(ua, touch)).toBe(BASE + ', maximum-scale=1');
});

test.each([
  ['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 9)', 5],
  ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0],
])('%s: pinch zoom stays available', (_, ua, touch) => {
  expect(viewportFor(ua, touch)).toBe(BASE);
});
