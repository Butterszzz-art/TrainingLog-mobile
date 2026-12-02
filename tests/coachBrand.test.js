const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const BRAND_SRC = fs.readFileSync(path.join(__dirname, '../src/js/coach-brand.js'), 'utf8');
const COVER_SRC = fs.readFileSync(path.join(__dirname, '../src/js/logbook-cover.js'), 'utf8');
const TOKENS = fs.readFileSync(path.join(__dirname, '../css/tokens.css'), 'utf8');

const BRAND = {
  displayName: 'Iron Coaching', accentColor: '#E85D75', welcomeText: 'Welcome!',
  slug: 'iron', logoPath: '/api/brand/logo/abcDEF123_-x?v=2', role: 'client',
};

function setup({ user = 'amy', cached = null, cover = null } = {}) {
  const dom = new JSDOM(`<!doctype html><head></head><body>
    <div id="homeGreetingRow"></div>
    <p id="coachBrandPowered" hidden>Powered by Pocket Coach</p></body>`,
  { runScripts: 'outside-only', url: 'https://app.test/' });
  const w = dom.window;
  if (user) w.localStorage.setItem('fitnessAppUser', user);
  if (cached) w.localStorage.setItem('coachBrand_' + user, JSON.stringify(cached));
  if (cover) w.localStorage.setItem('logbookCover_' + user, JSON.stringify(cover));
  w.SERVER_URL = 'https://api.test';
  w.eval(COVER_SRC);
  w.LogbookCover.applyAppAccent();
  w.eval(BRAND_SRC);
  return { w, doc: w.document, root: w.document.documentElement };
}

// The token names one accent block in css/tokens.css sets.
function blockTokens(name) {
  const m = new RegExp(`:root\\[data-accent="${name}"\\]\\s*\\{([^}]*)\\}`).exec(TOKENS);
  return [...m[1].matchAll(/(--[\w-]+)\s*:/g)].map(x => x[1]);
}

describe('coach brand: colour ramp', () => {
  const { w } = setup({ user: null });
  const CB = w.CoachBrand;

  test('covers every token the app-colour blocks in tokens.css set', () => {
    const ours = new Set(Object.keys(CB._buildRamp('#3d9d73')));
    for (const accent of ['teal', 'ocean', 'indigo', 'plum', 'copper']) {
      const missing = blockTokens(accent).filter(t => !ours.has(t));
      expect({ accent, missing }).toEqual({ accent, missing: [] });
    }
  });

  test('base shade is the coach’s exact colour; others keep Forest lightness', () => {
    const ramp = CB._buildRamp('#E85D75');
    expect(ramp['--green-60']).toBe('#e85d75');
    expect(ramp['--acc-2f8a63']).toBe('232, 93, 117');
    for (const [token, forest] of Object.entries(CB.GREEN_TOKENS)) {
      if (token === '--green-60') continue;
      expect(ramp[token]).toMatch(/^#[0-9a-f]{6}$/);
      const dL = Math.abs(CB._hexToOklch(ramp[token]).L - CB._hexToOklch(forest).L);
      expect({ token, ok: dL < 0.02 }).toEqual({ token, ok: true });
    }
    for (const hex of CB.ACC_TOKENS) expect(ramp['--acc-' + hex]).toMatch(/^\d{1,3}, \d{1,3}, \d{1,3}$/);
  });

  test('text shades stay readable on the dark ground for very different hues', () => {
    for (const accent of ['#3d9d73', '#e85d75', '#4a90e2', '#f5a623', '#9b59b6', '#aaaaaa']) {
      const ramp = CB._buildRamp(accent);
      expect({ accent, ok: CB._contrast(ramp['--primary-text'], CB.APP_GROUND) >= 4.5 }).toEqual({ accent, ok: true });
    }
  });

  test('a grey brand gives a grey ramp, not a green one', () => {
    const { C } = CB._hexToOklch(CB._buildRamp('#9a9a9a')['--green-70']);
    expect(C).toBeLessThan(0.01);
  });

  test('bad input gives no ramp', () => {
    expect(CB._buildRamp('green')).toBeNull();
    expect(CB._buildRamp('#123')).toBeNull();
  });
});

describe('coach brand: applying and clearing', () => {
  test('a plan with a brand sets the theme, the cache and the page bits', () => {
    const { w, doc, root } = setup();
    const changes = [];
    w.addEventListener('coachbrand:change', e => changes.push(e.detail));
    w.CoachBrand.fromPlan({ plan: 'pro', brand: BRAND });
    expect(root.getAttribute('data-accent')).toBe('brand');
    expect(root.getAttribute('data-brand')).toBe('client');
    const css = doc.getElementById('coach-brand-style').textContent;
    expect(css).toContain(':root[data-accent="brand"]');
    expect(css).toContain('--green-60: #e85d75;');
    expect(JSON.parse(w.localStorage.getItem('coachBrand_amy')).displayName).toBe('Iron Coaching');
    expect(doc.getElementById('coachBrandPowered').hidden).toBe(false);
    expect(changes).toHaveLength(1);
    w.CoachBrand.fromPlan({ brand: BRAND });
    expect(changes).toHaveLength(1); // same brand → no event
  });

  test('brand: null clears everything and gives the user their own colour back', () => {
    const { w, doc, root } = setup({ cover: { color: 'ocean' } });
    expect(root.getAttribute('data-accent')).toBe('ocean');
    w.CoachBrand.fromPlan({ brand: BRAND });
    expect(root.getAttribute('data-accent')).toBe('brand');
    w.CoachBrand.fromPlan({ brand: null });
    expect(root.getAttribute('data-accent')).toBe('ocean');
    expect(root.hasAttribute('data-brand')).toBe(false);
    expect(doc.getElementById('coach-brand-style')).toBeNull();
    expect(w.localStorage.getItem('coachBrand_amy')).toBeNull();
    expect(doc.getElementById('coachBrandPowered').hidden).toBe(true);
  });

  test('clearing with the default colour leaves no data-accent', () => {
    const { w, root } = setup();
    w.CoachBrand.apply(BRAND);
    w.CoachBrand.clear();
    expect(root.hasAttribute('data-accent')).toBe(false);
  });

  test('no brand key (flag off or failed lookup) changes nothing', () => {
    const { w, root } = setup({ cached: BRAND });
    expect(root.getAttribute('data-accent')).toBe('brand');
    w.CoachBrand.fromPlan({ plan: 'pro', coachPro: null });
    expect(root.getAttribute('data-accent')).toBe('brand');
    expect(w.CoachBrand.isActive()).toBe(true);
    const plain = setup();
    plain.w.CoachBrand.fromPlan({ plan: 'free' });
    expect(plain.root.hasAttribute('data-accent')).toBe(false);
    expect(plain.doc.getElementById('coach-brand-style')).toBeNull();
  });

  test('the cached brand applies on load, before any network call', () => {
    const { w, root } = setup({ cached: BRAND });
    expect(root.getAttribute('data-accent')).toBe('brand');
    expect(w.CoachBrand.current().displayName).toBe('Iron Coaching');
  });

  test('another account on the same device does not get the brand', () => {
    const { root } = setup({ user: 'ben', cached: null });
    expect(root.hasAttribute('data-accent')).toBe(false);
  });

  test('picking an app colour while branded does not override the brand', () => {
    const { w, root } = setup();
    w.CoachBrand.apply(BRAND);
    w.LogbookCover.applyAppAccent('plum');
    expect(root.getAttribute('data-accent')).toBe('brand');
  });
});

describe('coach brand: logo, name and safety', () => {
  test('badge shows the logo from the server, with the name escaped', () => {
    const { w } = setup();
    w.CoachBrand.apply({ ...BRAND, displayName: '<b>Iron</b> & Co' });
    const html = w.CoachBrand.badgeHtml();
    expect(html).toContain('src="https://api.test/api/brand/logo/abcDEF123_-x?v=2"');
    expect(html).toContain('&lt;b&gt;Iron&lt;/b&gt; &amp; Co');
    expect(html).not.toContain('<b>');
  });

  test('a logo that fails to load becomes the monogram', () => {
    const { w, doc } = setup();
    w.CoachBrand.apply(BRAND);
    const box = doc.createElement('div');
    box.innerHTML = w.CoachBrand.badgeHtml();
    doc.body.appendChild(box);
    const img = box.querySelector('img.cb-logo');
    img.dispatchEvent(new w.Event('error'));
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('.cb-logo--mono').textContent).toBe('IC');
  });

  test('no logo → monogram straight away', () => {
    const { w } = setup();
    w.CoachBrand.apply({ ...BRAND, logoPath: null });
    expect(w.CoachBrand.badgeHtml()).toContain('cb-logo--mono');
    expect(w.CoachBrand.logoUrl()).toBeNull();
  });

  test('only server logo paths are accepted; bad brands are ignored', () => {
    const { w } = setup();
    expect(w.CoachBrand._sanitize({ ...BRAND, logoPath: 'javascript:alert(1)' }).logoPath).toBeNull();
    expect(w.CoachBrand._sanitize({ ...BRAND, logoPath: 'https://evil.test/x.png' }).logoPath).toBeNull();
    expect(w.CoachBrand._sanitize({ ...BRAND, accentColor: 'red' })).toBeNull();
    expect(w.CoachBrand._sanitize({ ...BRAND, displayName: '' })).toBeNull();
    expect(w.CoachBrand.apply({ accentColor: 'nope' })).toBeNull();
    expect(w.document.documentElement.hasAttribute('data-accent')).toBe(false);
  });

  test('a corrupt cache is ignored', () => {
    const { w, root } = setup({ cached: null });
    w.localStorage.setItem('coachBrand_amy', '{not json');
    expect(w.CoachBrand.init()).toBeNull();
    expect(root.hasAttribute('data-accent')).toBe(false);
  });

  test('the AI coach label uses the brand name only while branded', () => {
    const { w } = setup();
    expect(w.CoachBrand.coachLabel()).toBe('Coach');
    w.CoachBrand.apply(BRAND);
    expect(w.CoachBrand.coachLabel()).toBe('Iron Coaching');
  });
});
