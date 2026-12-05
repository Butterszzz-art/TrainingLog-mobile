/**
 * coach-brand.js
 * Per-coach branding (traininglog-backend docs/coach-branding.md). When the
 * server's GET /api/user/plan returns a `brand`, the app takes on the coach's
 * look: accent colour, logo and name. With no `brand` key (the server's
 * branding flag is off) nothing here does anything.
 *
 * Colour: like the app-colour picker (src/js/logbook-cover.js), the whole
 * green ramp in css/tokens.css is swapped, not just --primary. Each Forest
 * shade keeps its OKLCH lightness (so contrast stays what it is today) and
 * takes the coach's hue, with chroma scaled to the coach's colour. The base
 * shade (--green-60, i.e. --primary) is the coach's exact colour; the server
 * already checked it reads on the dark ground. The ramp is written as
 * :root[data-accent="brand"] in a <style> and wins over the user's own
 * colour while the brand is on; theirs comes back when it is removed.
 *
 * Cache: the last brand is kept per account in localStorage
 * (`coachBrand_${user}`) and applied on load, before the plan call, so a
 * branded client never sees a flash of the default look. A plan response
 * with `brand: null` clears it (link paused, revoked or removed).
 *
 * Loaded in <head> after logbook-cover.js so the colour is on <html> before
 * the first paint. Pure helpers are exported for tests.
 */
(function (global) {
  'use strict';

  const KEY_PREFIX = 'coachBrand_';
  const STYLE_ID = 'coach-brand-style';
  const ACCENT = 'brand';
  const FOREST_BASE = '#2f8a63';
  const APP_GROUND = '#050807';

  // The Forest value of every token an accent block in css/tokens.css sets.
  // tests/coachBrand.test.js checks this list against the stylesheet.
  const GREEN_TOKENS = {
    '--green-100': '#8ec2a4', '--green-90': '#6fae8b', '--green-80': '#4f9070', '--green-70': '#3d9d73',
    '--green-65': '#3f7f5f', '--green-60': '#2f8a63', '--green-50': '#236b4e', '--green-40': '#1d5039',
    '--green-35': '#1a5138', '--green-30': '#17472f', '--green-20': '#143c2b',
    '--primary-text': '#42a679', '--nav-label-active-desktop': '#eafaf1',
  };
  const ACC_TOKENS = (
    '060c09 070c0a 060d0a 0b130d 0b1510 0c1511 0e1e16 0f2318 0f2419 16241c 10261b 15291f 142c21 173729 ' +
    '1e382e 143d2c 1c4432 1e4b37 294a3d 23543e 1a5c3f 1f5c43 265c44 245f47 1f6a49 2b6e52 257150 2c7754 ' +
    '347a58 2d7d5b 2e7d5b 247f58 27865d 4a8466 2f8a63 2a8c5f 2f8c63 25935f 569273 2ea043 3d9d73 44a271 ' +
    '38a870 4da87a 5fa87e 5ead83 6fae8b 56b486 4db77b 4ec086 53c284 2ecc71 8ec2a4 6fca9c 80caa4 52d68a ' +
    '8ce6b5 eafaf1 ecfff4'
  ).split(' ');

  // ── Colour maths (OKLab / OKLCH, sRGB) ─────────────────────────────────────

  function normalizeHex(value) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(value == null ? '' : value).trim());
    return m ? '#' + m[1].toLowerCase() : null;
  }
  const hexToRgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const rgbToHex = rgb => '#' + rgb.map(c => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('');
  const toLinear = c => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const fromLinear = c => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

  function hexToOklch(hex) {
    const [r, g, b] = hexToRgb(hex).map(toLinear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return { L, C: Math.hypot(A, B), h: Math.atan2(B, A) };
  }

  // Linear sRGB for an OKLCH colour (may be out of gamut).
  function oklchToLinear({ L, C, h }) {
    const A = C * Math.cos(h);
    const B = C * Math.sin(h);
    const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    const s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }
  const inGamut = lin => lin.every(c => c >= -1e-4 && c <= 1 + 1e-4);

  // OKLCH → hex, lowering chroma until it fits in sRGB (keeps L and hue).
  function oklchToHex(lch) {
    let lo = 0;
    let hi = lch.C;
    if (!inGamut(oklchToLinear(lch))) {
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklchToLinear({ ...lch, C: mid }))) lo = mid; else hi = mid;
      }
      lch = { ...lch, C: lo };
    }
    return rgbToHex(oklchToLinear(lch).map(c => fromLinear(Math.max(0, Math.min(1, c)))));
  }

  function luminance(hex) {
    const [r, g, b] = hexToRgb(hex).map(c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) {
    const la = luminance(a); const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // Every ramp token for an accent colour: { '--green-60': '#…', '--acc-2f8a63': 'r, g, b', … }.
  function buildRamp(accentHex) {
    const accent = normalizeHex(accentHex);
    if (!accent) return null;
    const base = hexToOklch(FOREST_BASE);
    const target = hexToOklch(accent);
    const chromaScale = base.C > 0 ? target.C / base.C : 1;
    const shade = forestHex => {
      const f = hexToOklch(forestHex);
      return oklchToHex({ L: f.L, C: Math.min(f.C * chromaScale, 0.37), h: target.h });
    };
    const out = {};
    Object.entries(GREEN_TOKENS).forEach(([token, hex]) => { out[token] = shade(hex); });
    ACC_TOKENS.forEach(hex => { out['--acc-' + hex] = hexToRgb(shade('#' + hex)).join(', '); });
    // The base is the coach's exact colour.
    out['--green-60'] = accent;
    out['--acc-2f8a63'] = hexToRgb(accent).join(', ');
    return out;
  }

  function rampCss(ramp) {
    const body = Object.entries(ramp).map(([k, v]) => `  ${k}: ${v};`).join('\n');
    return `:root[data-accent="${ACCENT}"] {\n${body}\n}`;
  }

  // ── Brand data ─────────────────────────────────────────────────────────────

  const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

  // Only the fields we use, cleaned; null if it isn't a usable brand.
  function sanitize(brand) {
    if (!brand || typeof brand !== 'object') return null;
    const accentColor = normalizeHex(brand.accentColor);
    const displayName = clean(brand.displayName, 40).replace(/\s+/g, ' ');
    if (!accentColor || !displayName) return null;
    const logoPath = typeof brand.logoPath === 'string' && /^\/api\/brand\/logo\/[A-Za-z0-9_-]{6,40}\?v=\d{1,9}$/.test(brand.logoPath)
      ? brand.logoPath : null;
    return {
      displayName,
      accentColor,
      welcomeText: clean(brand.welcomeText, 280),
      slug: typeof brand.slug === 'string' && /^[a-z0-9-]{3,40}$/.test(brand.slug) ? brand.slug : null,
      logoPath,
      role: brand.role === 'coach' ? 'coach' : 'client',
    };
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ── State ──────────────────────────────────────────────────────────────────

  let current = null;

  function _user() {
    // The coach dashboard keeps its signed-in user under another key.
    if (typeof global.coachBrandUser === 'function') return global.coachBrandUser() || null;
    return global.currentUser || (typeof localStorage !== 'undefined' && localStorage.getItem('fitnessAppUser')) || null;
  }
  function _key(user) { return user ? KEY_PREFIX + user : null; }

  function readCache(user = _user()) {
    const key = _key(user);
    if (!key) return null;
    try { return sanitize(JSON.parse(localStorage.getItem(key) || 'null')); } catch { return null; }
  }
  function writeCache(brand, user = _user()) {
    const key = _key(user);
    if (!key) return;
    try {
      if (brand) localStorage.setItem(key, JSON.stringify(brand));
      else localStorage.removeItem(key);
    } catch { /* quota */ }
  }

  function serverUrl() {
    return global.SERVER_URL || '';
  }
  function logoUrl(brand = current) {
    return brand && brand.logoPath ? serverUrl() + brand.logoPath : null;
  }

  // Page bits that depend on the brand: the "Powered by Pocket Coach" line in
  // Settings and the Home header (which re-renders with the badge).
  function syncPage() {
    const doc = global.document;
    if (!doc) return;
    const powered = doc.getElementById('coachBrandPowered');
    if (powered) powered.hidden = !current;
    if (typeof global.renderHomeGreeting === 'function' && doc.getElementById('homeGreetingRow')) {
      try { global.renderHomeGreeting(); } catch { /* Home not ready yet */ }
    }
  }

  function emit() {
    syncPage();
    try { global.dispatchEvent(new global.CustomEvent('coachbrand:change', { detail: current })); } catch { /* old browsers */ }
  }

  function applyTheme(brand) {
    const doc = global.document;
    if (!doc || !doc.documentElement) return;
    const root = doc.documentElement;
    let style = doc.getElementById(STYLE_ID);
    if (!brand) {
      if (style) style.remove();
      root.removeAttribute('data-brand');
      if (root.getAttribute('data-accent') === ACCENT) {
        root.removeAttribute('data-accent');
        // The user's own app colour comes back.
        if (global.LogbookCover && typeof global.LogbookCover.applyAppAccent === 'function') global.LogbookCover.applyAppAccent();
      }
      return;
    }
    const ramp = buildRamp(brand.accentColor);
    if (!ramp) return;
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
      (doc.head || root).appendChild(style);
    }
    style.textContent = rampCss(ramp);
    root.setAttribute('data-accent', ACCENT);
    root.setAttribute('data-brand', brand.role);
  }

  // Turns the brand on (or off with null), caches it and tells the page.
  function apply(brand, { persist = true } = {}) {
    const next = sanitize(brand);
    const same = JSON.stringify(next) === JSON.stringify(current);
    current = next;
    applyTheme(current);
    if (persist) writeCache(current);
    if (!same) emit();
    return current;
  }

  function clear() { return apply(null); }

  // GET /api/user/plan response. A missing `brand` key means the server has
  // branding off or the lookup failed: keep whatever is cached. Only an
  // explicit null removes the brand.
  function fromPlan(data) {
    if (!data || typeof data !== 'object' || !('brand' in data)) return current;
    return apply(data.brand);
  }

  // Applies the cached brand for whoever is signed in (or clears it).
  function init() {
    current = readCache();
    applyTheme(current);
    return current;
  }

  // ── UI helpers ─────────────────────────────────────────────────────────────

  // Initials for the fallback mark when there's no logo or it fails to load.
  function monogram(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((words[0] || '?')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }

  // Logo (or monogram) + name, for the Home header. '' when not branded.
  function badgeHtml({ size = 28 } = {}) {
    if (!current) return '';
    const name = escapeHtml(current.displayName);
    const url = logoUrl();
    const mark = url
      ? `<img class="cb-logo" src="${escapeHtml(url)}" alt="" width="${size}" height="${size}" data-cb-fallback="${escapeHtml(monogram(current.displayName))}">`
      : `<span class="cb-logo cb-logo--mono" aria-hidden="true">${escapeHtml(monogram(current.displayName))}</span>`;
    return `<div class="cb-badge" data-cb-badge>${mark}<span class="cb-name">${name}</span></div>`;
  }

  // A logo that fails to load becomes the monogram instead of a broken image.
  function swapBrokenLogo(img) {
    if (!img || !img.classList || !img.classList.contains('cb-logo') || img.tagName !== 'IMG') return;
    const span = img.ownerDocument.createElement('span');
    span.className = 'cb-logo cb-logo--mono';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = img.getAttribute('data-cb-fallback') || '?';
    img.replaceWith(span);
  }

  // "Coach" everywhere the AI coach names itself, or the coach's brand name.
  function coachLabel(fallback = 'Coach') {
    return current ? current.displayName : fallback;
  }

  const api = {
    init, apply, clear, fromPlan, syncPage,
    isActive: () => !!current,
    current: () => current,
    logoUrl, badgeHtml, coachLabel, monogram, swapBrokenLogo,
    // exported for tests
    _buildRamp: buildRamp, _rampCss: rampCss, _sanitize: sanitize, _contrast: contrast,
    _hexToOklch: hexToOklch, GREEN_TOKENS, ACC_TOKENS, APP_GROUND,
  };
  global.CoachBrand = api;

  if (global.document) {
    global.document.addEventListener('error', e => swapBrokenLogo(e.target), true);
    init();
    if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', syncPage);
    else syncPage();
  }
})(typeof window !== 'undefined' ? window : globalThis);
