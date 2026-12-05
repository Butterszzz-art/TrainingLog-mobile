// Branding screen in the coach dashboard's Settings (docs/coach-branding.md
// in traininglog-backend). Loaded after coach.js; uses its SERVER_URL,
// coachFetch and escapeHtml.
//
// GET /api/coach/brand decides whether this screen exists: while the
// server's branding flag is off (or this coach isn't allow-listed) it answers
// 404 and Settings keeps its "Soon" card, exactly as before.
//
// The logo is resized here on a canvas (max 512×512, ≤ 300 KB) before upload;
// the server checks type, size and dimensions again.
(function (global) {
  'use strict';

  const MAX_PX = 512;
  const MAX_BYTES = 300 * 1024;
  const NAME_MAX = 40;
  const WELCOME_MAX = 280;
  const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  // null = unknown yet, false = not available (404), object = available.
  let state = { available: null, brand: null, logoData: undefined, logoPreview: null, saving: false };

  const $ = id => global.document.getElementById(id);
  const esc = s => (typeof global.escapeHtml === 'function' ? global.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s));
  const CB = () => global.CoachBrand;
  // coach.js declares SERVER_URL with const: a global binding, not a window property.
  const apiBase = () => (typeof SERVER_URL !== 'undefined' ? SERVER_URL : '');
  const siteOrigin = () => (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(global.location.origin) ? 'https://pocketcoachcoms.org' : global.location.origin);

  async function request(method, body) {
    const res = await global.coachFetch(apiBase() + '/api/coach/brand', {
      method,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok && data && data.success !== false, data };
  }

  // Loads the brand once after sign-in and themes the dashboard with it.
  async function load() {
    try {
      const r = await request('GET');
      if (r.status === 404) { state.available = false; return false; }
      if (!r.ok) return null;
      state.available = true;
      state.brand = r.data.brand || null;
      applyToDashboard(state.brand);
      return true;
    } catch (err) {
      console.warn('[brand] load failed:', err.message);
      return null;
    }
  }

  function applyToDashboard(brand) {
    if (!CB()) return;
    if (brand) CB().apply({ ...brand, role: 'coach' });
    else CB().clear();
  }

  // Called by railNavGo('settings'). Shows the branding screen when the
  // server offers it; otherwise the Soon card stays.
  async function open() {
    if (state.available === null) await load();
    if (!state.available) return;
    global.document.querySelectorAll('.ws-panel').forEach(p => p.classList.toggle('active', p.id === 'wsPanel-settings'));
    state.logoData = undefined;
    state.logoPreview = null;
    render();
  }

  // ── Logo resize ──────────────────────────────────────────────────────────

  const dataUrlBytes = url => Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4);

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file isn’t an image we can read.')); };
      img.src = url;
    });
  }

  // A data URL that fits the server's limits, or throws with a message.
  async function prepareLogo(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Use a PNG, JPEG or WebP image.');
    const img = await loadImage(file);
    for (const px of [MAX_PX, 384, 256]) {
      const scale = Math.min(1, px / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = global.document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      // PNG keeps transparency; fall back to WebP, then JPEG, to fit 300 KB.
      for (const [type, q] of [['image/png'], ['image/webp', 0.9], ['image/jpeg', 0.88]]) {
        const url = canvas.toDataURL(type, q);
        if (url.startsWith('data:' + type) && dataUrlBytes(url) <= MAX_BYTES) return url;
      }
    }
    throw new Error('That image is too large even after shrinking it. Try a simpler logo.');
  }

  // ── Form ─────────────────────────────────────────────────────────────────

  function formValues() {
    return {
      displayName: ($('brandName')?.value || '').trim(),
      accentColor: ($('brandColorHex')?.value || '').trim().toLowerCase(),
      welcomeText: ($('brandWelcome')?.value || '').trim(),
      slug: ($('brandSlug')?.value || '').trim().toLowerCase(),
    };
  }

  // Problems to fix before saving, by field ('' when fine).
  function problems(v) {
    const out = {};
    if (!v.displayName) out.displayName = 'Give your brand a name.';
    else if (v.displayName.length > NAME_MAX) out.displayName = `Keep it to ${NAME_MAX} characters.`;
    if (!/^#[0-9a-f]{6}$/.test(v.accentColor)) out.accentColor = 'Use a hex colour like #2f8a63.';
    else if (CB() && CB()._contrast(v.accentColor, CB().APP_GROUND) < 4.5) out.accentColor = 'Too dark to read on the app’s dark background. Pick a lighter shade.';
    if (v.welcomeText.length > WELCOME_MAX) out.welcomeText = `Keep it to ${WELCOME_MAX} characters.`;
    if (v.slug && (v.slug.length < 3 || v.slug.length > 40 || !SLUG_RE.test(v.slug))) out.slug = '3–40 lowercase letters, digits and single hyphens.';
    return out;
  }

  function currentLogoSrc() {
    if (state.logoData === null) return null;
    if (state.logoPreview) return state.logoPreview;
    return state.brand && state.brand.logoPath ? apiBase() + state.brand.logoPath : null;
  }

  function monogram(name) {
    return CB() ? CB().monogram(name) : String(name || '?').slice(0, 1).toUpperCase();
  }

  // A small phone screen in the brand's colours, from the same ramp the app uses.
  function previewHtml(v) {
    const ramp = CB() && /^#[0-9a-f]{6}$/.test(v.accentColor) ? CB()._buildRamp(v.accentColor) : null;
    const c = k => (ramp ? ramp[k] : '');
    const name = v.displayName || 'Your brand';
    const src = currentLogoSrc();
    const mark = src
      ? `<img class="bs-prev-logo" src="${esc(src)}" alt="">`
      : `<span class="bs-prev-logo bs-prev-logo--mono" style="background:${c('--green-60')}">${esc(monogram(name))}</span>`;
    const wash = ramp ? `radial-gradient(120% 70% at 50% 0%, rgba(${c('--acc-347a58')}, 0.55), rgba(${c('--acc-142c21')}, 0.5) 52%, #050807 100%)` : '#050807';
    return `<div class="bs-phone" style="background:${wash}">
        <div class="bs-prev-head">${mark}<span class="bs-prev-name" style="color:${c('--primary-text')}">${esc(name)}</span></div>
        <div class="bs-prev-hello">Morning, Sam</div>
        ${v.welcomeText ? `<div class="bs-prev-welcome">${esc(v.welcomeText)}</div>` : ''}
        <div class="bs-prev-card">
          <div class="bs-prev-kicker" style="color:${c('--primary-text')}">This week</div>
          <div class="bs-prev-bar"><span style="background:${c('--green-70')};width:62%"></span></div>
          <div class="bs-prev-meta">3 of 5 sessions</div>
        </div>
        <button type="button" class="bs-prev-cta" style="background:${c('--green-60')}">Start today’s workout</button>
        <div class="bs-prev-powered">Powered by Pocket Coach</div>
      </div>`;
  }

  function linkHtml(slug) {
    if (!slug) return '<p class="ws-empty-note">Add a link name and save to get your branded links.</p>';
    const intake = `${siteOrigin()}/intake/?c=${encodeURIComponent(slug)}`;
    const invite = `${siteOrigin()}/invite/?c=${encodeURIComponent(slug)}`;
    const row = (label, url) => `<div class="bs-link-row"><span class="bs-link-label">${label}</span>
        <code class="bs-link-url">${esc(url)}</code>
        <button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-bs-copy="${esc(url)}">Copy</button></div>`;
    return row('Intake form', intake) + row('Invite page', invite);
  }

  function render(message) {
    const el = $('wsBrandSettings');
    if (!el) return;
    const b = state.brand || {};
    const accent = b.accentColor || '#3d9d73';
    el.innerHTML = `
      <div class="bs-grid">
        <form class="pod ws-side-card bs-form" id="brandForm" novalidate>
          <div class="pod-row"><span class="pod-kicker">Your brand</span><span class="ws-side-note">your clients see this in the app</span></div>
          <label class="bs-field"><span>Brand name</span>
            <input class="coach-input" id="brandName" maxlength="${NAME_MAX}" value="${esc(b.displayName || '')}" placeholder="Iron Coaching" autocomplete="off">
            <small class="bs-err" data-err="displayName"></small></label>

          <div class="bs-field"><span>Logo</span>
            <div class="bs-logo-row">
              <div class="bs-logo-box" id="brandLogoBox"></div>
              <label class="bulk-action-btn bulk-action-btn--ghost bs-file">Upload<input type="file" id="brandLogoFile" accept="image/png,image/jpeg,image/webp" hidden></label>
              <button type="button" class="bulk-action-btn bulk-action-btn--ghost" id="brandLogoRemove">Remove</button>
            </div>
            <small class="bs-hint">PNG, JPEG or WebP. We shrink it to 512×512 at most.</small>
            <small class="bs-err" data-err="logo"></small></div>

          <div class="bs-field"><span>Accent colour</span>
            <div class="bs-color-row">
              <input type="color" id="brandColor" value="${esc(accent)}" aria-label="Pick a colour">
              <input class="coach-input bs-hex" id="brandColorHex" value="${esc(accent)}" maxlength="7" spellcheck="false" aria-label="Hex colour">
              <span class="bs-contrast" id="brandContrast"></span>
            </div>
            <small class="bs-err" data-err="accentColor"></small></div>

          <label class="bs-field"><span>Welcome text <em class="bs-count" id="brandWelcomeCount"></em></span>
            <textarea class="coach-input" id="brandWelcome" rows="3" maxlength="${WELCOME_MAX}" placeholder="Welcome to the team! Your plan is ready.">${esc(b.welcomeText || '')}</textarea>
            <small class="bs-err" data-err="welcomeText"></small></label>

          <label class="bs-field"><span>Link name</span>
            <div class="bs-slug-row"><span class="bs-slug-prefix">${esc(siteOrigin().replace(/^https?:\/\//, ''))}/intake/?c=</span>
            <input class="coach-input" id="brandSlug" maxlength="40" value="${esc(b.slug || '')}" placeholder="iron-coaching" autocomplete="off" spellcheck="false"></div>
            <small class="bs-err" data-err="slug"></small></label>

          <div class="bs-actions">
            <button type="submit" class="bulk-action-btn" id="brandSave">Save brand</button>
            ${state.brand ? '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" id="brandDelete">Remove brand</button>' : ''}
            <span class="bs-status" id="brandStatus" role="status">${esc(message || '')}</span>
          </div>
        </form>

        <div class="bs-side">
          <div class="pod ws-side-card"><div class="pod-row"><span class="pod-kicker">Preview</span><span class="ws-side-note">a client’s Home screen</span></div>
            <div id="brandPreview"></div></div>
          <div class="pod ws-side-card"><div class="pod-row"><span class="pod-kicker">Branded links</span></div>
            <div id="brandLinks">${linkHtml(b.slug)}</div></div>
        </div>
      </div>`;
    wire();
    refresh();
  }

  function refresh() {
    const v = formValues();
    const errs = problems(v);
    $('brandPreview').innerHTML = previewHtml(v);
    const box = $('brandLogoBox');
    const src = currentLogoSrc();
    box.innerHTML = src ? `<img src="${esc(src)}" alt="Logo preview">` : `<span class="bs-logo-mono">${esc(monogram(v.displayName || '?'))}</span>`;
    $('brandLogoRemove').hidden = !src;
    const contrast = $('brandContrast');
    if (/^#[0-9a-f]{6}$/.test(v.accentColor) && CB()) {
      const ratio = CB()._contrast(v.accentColor, CB().APP_GROUND);
      contrast.textContent = `${ratio.toFixed(1)}:1 ${ratio >= 4.5 ? '✓ readable' : '✗ too dark'}`;
      contrast.className = 'bs-contrast ' + (ratio >= 4.5 ? 'bs-ok' : 'bs-bad');
    } else contrast.textContent = '';
    $('brandWelcomeCount').textContent = `${v.welcomeText.length}/${WELCOME_MAX}`;
    global.document.querySelectorAll('#brandForm [data-err]').forEach(el => {
      const key = el.getAttribute('data-err');
      if (key !== 'logo') el.textContent = errs[key] || '';
    });
    $('brandSave').disabled = state.saving || Object.keys(errs).length > 0;
  }

  function wire() {
    const form = $('brandForm');
    ['brandName', 'brandWelcome', 'brandSlug'].forEach(id => $(id).addEventListener('input', refresh));
    $('brandColor').addEventListener('input', e => { $('brandColorHex').value = e.target.value; refresh(); });
    $('brandColorHex').addEventListener('input', e => {
      const v = e.target.value.trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(v)) $('brandColor').value = v;
      refresh();
    });
    $('brandLogoFile').addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      const errEl = form.querySelector('[data-err="logo"]');
      errEl.textContent = '';
      if (!file) return;
      try {
        state.logoData = await prepareLogo(file);
        state.logoPreview = state.logoData;
      } catch (err) {
        errEl.textContent = err.message;
      }
      refresh();
    });
    $('brandLogoRemove').addEventListener('click', () => { state.logoData = null; state.logoPreview = null; refresh(); });
    form.addEventListener('submit', e => { e.preventDefault(); save(); });
    $('brandDelete')?.addEventListener('click', remove);
    $('brandLinks').addEventListener('click', e => {
      const btn = e.target.closest('[data-bs-copy]');
      if (!btn) return;
      const url = btn.getAttribute('data-bs-copy');
      (global.navigator.clipboard ? global.navigator.clipboard.writeText(url) : Promise.reject())
        .then(() => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1500); })
        .catch(() => global.prompt('Copy this link:', url));
    });
  }

  function showServerError(r) {
    const field = r.data && r.data.error && r.data.error.detail && r.data.error.detail.field;
    const msg = (r.data && r.data.error && r.data.error.message) || 'Could not save your brand. Please try again.';
    const el = field && global.document.querySelector(`#brandForm [data-err="${field}"]`);
    if (el) el.textContent = msg;
    $('brandStatus').textContent = el ? '' : msg;
  }

  async function save() {
    const v = formValues();
    if (Object.keys(problems(v)).length) return;
    const body = { ...v, slug: v.slug || null };
    if (state.logoData !== undefined) body.logo = state.logoData;
    state.saving = true;
    refresh();
    $('brandStatus').textContent = 'Saving…';
    try {
      const r = await request('PUT', body);
      if (!r.ok) { showServerError(r); return; }
      state.brand = r.data.brand;
      state.logoData = undefined;
      state.logoPreview = null;
      applyToDashboard(state.brand);
      render('Saved. Your clients see it the next time their app loads.');
    } catch (err) {
      $('brandStatus').textContent = 'Could not reach the server. Check your connection.';
    } finally {
      state.saving = false;
      if ($('brandSave')) refresh();
    }
  }

  async function remove() {
    if (!global.confirm('Remove your brand? Your clients go back to the standard Pocket Coach look.')) return;
    const r = await request('DELETE').catch(() => null);
    if (!r || !r.ok) { $('brandStatus').textContent = 'Could not remove your brand. Please try again.'; return; }
    state.brand = null;
    applyToDashboard(null);
    render('Brand removed.');
  }

  global.BrandSettings = { load, open, _problems: problems, _state: () => state };
})(window);
