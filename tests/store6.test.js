// STORE-6: Meet Pass, Prep Pass, Founder Lifetime and Founding Coach on iOS.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const offers = require('../src/js/one-time-offers');

const ROOT = path.join(__dirname, '..');
const PAYMENTS = fs.readFileSync(path.join(ROOT, 'src/js/payments.js'), 'utf8');
const CONFIG = fs.readFileSync(path.join(ROOT, 'src/js/payments-config.js'), 'utf8');
const NOW = new Date('2026-12-03T10:00:00Z');
const WEEK = 7 * 86400000;

const SUBS = [
  { identifier: 'com.pocketcoach.app.pro.monthly', priceString: '€9.99' },
  { identifier: 'com.pocketcoach.app.pro.annual', priceString: '€79.99' },
  { identifier: 'com.pocketcoach.app.coach.monthly', priceString: '€17.99' },
  { identifier: 'com.pocketcoach.app.coach.annual', priceString: '€139.99' },
  { identifier: 'com.pocketcoach.app.coach.founding.monthly', priceString: '€12.99' },
];
const ONE_TIME = [
  { identifier: 'com.pocketcoach.app.pass.meet', priceString: '€24.99' },
  { identifier: 'com.pocketcoach.app.pass.prep', priceString: '€39.99' },
  { identifier: 'com.pocketcoach.app.lifetime', priceString: '€199.99' },
];
const APPLE_ON = {
  enabled: true,
  products: {
    meetPass: { available: true }, prepPass: { available: true },
    lifetime: { available: true, soldOut: false }, foundingCoach: { available: true, soldOut: false },
  },
};

function setup({ subs = SUBS, oneTime = ONE_TIME, apple = APPLE_ON, subscription = null, history = [], current = [], verify } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://app.test/' });
  const w = dom.window;
  const nativeCalls = [];
  const apiCalls = [];
  const toasts = [];
  const impl = {
    getProducts: async o => ({ products: o.productType === 'inapp' ? oneTime : subs }),
    getPurchases: async o => ({ purchases: o.onlyCurrentEntitlements ? current : history }),
    purchaseProduct: async o => ({ jwsRepresentation: 'jws-' + o.productIdentifier }),
    restorePurchases: async () => undefined,
    manageSubscriptions: async () => undefined,
  };
  w.Capacitor = {
    getPlatform: () => 'ios',
    nativePromise: (plugin, method, options) => { nativeCalls.push({ method, options }); return impl[method](options); },
  };
  w.SERVER_URL = 'https://api.test';
  w.fetch = async (url, opts = {}) => {
    const key = (opts.method || 'GET') + ' ' + url.replace('https://api.test', '');
    apiCalls.push({ key, body: opts.body ? JSON.parse(opts.body) : null });
    if (key.endsWith('/account-token')) return { ok: true, status: 200, json: async () => ({ success: true, appAccountToken: 'tok-1' }) };
    if (key.endsWith('/verify')) return { ok: true, status: 200, json: async () => (verify ? verify(opts) : { success: true, active: true, plan: 'pro', kind: 'pass' }) };
    // payments config
    return { ok: true, status: 200, json: async () => ({ stripe: { enabled: false, products: {} }, apple }) };
  };
  w.showToast = (m, t) => toasts.push([m, t]);
  w.loadUserPlan = jest.fn(async () => {});
  w.currentSubscription = subscription;
  w.paymentsConfig = { stripe: { enabled: false, products: {} }, apple };
  w.eval(PAYMENTS);
  w.eval(CONFIG);
  w.paymentsConfig = { stripe: { enabled: false, products: {} }, apple };
  return { w, pay: w.pocketCoachPayments, cfg: w.PaymentsConfig, nativeCalls, apiCalls, toasts };
}

describe('catalog and loading', () => {
  test('one-time products load as in-app products, subscriptions as subs', async () => {
    const { pay, nativeCalls } = setup();
    await pay.loadAppleProducts();
    const loads = nativeCalls.filter(c => c.method === 'getProducts');
    expect(loads[0].options).toMatchObject({ productType: 'subs' });
    expect(loads[0].options.productIdentifiers).toContain('com.pocketcoach.app.coach.founding.monthly');
    expect(loads[1].options).toEqual({
      productType: 'inapp',
      productIdentifiers: ['com.pocketcoach.app.pass.meet', 'com.pocketcoach.app.pass.prep', 'com.pocketcoach.app.lifetime'],
    });
    expect(pay.APPLE_ONE_TIME_PRODUCTS).toEqual({
      meetPass: 'com.pocketcoach.app.pass.meet', prepPass: 'com.pocketcoach.app.pass.prep', lifetime: 'com.pocketcoach.app.lifetime',
    });
    expect(pay.APPLE_PRODUCTS.foundingCoach).toEqual({ monthly: 'com.pocketcoach.app.coach.founding.monthly' });
  });

  test('the 4 new products missing from App Store Connect: offers hidden, subscriptions as before', async () => {
    const { pay, cfg } = setup({ subs: SUBS.slice(0, 4), oneTime: [] });
    await pay.loadAppleProducts();
    for (const id of ['meet-pass', 'prep-pass', 'lifetime', 'founding-coach']) expect(cfg.isOfferVisible(id)).toBe(false);
    expect(pay.applePrice('coach', 'monthly')).toMatchObject({ headline: '€17.99' });
    expect(pay.applePrice('coach', 'monthly').founding).toBeUndefined();
    for (const id of ['pro-monthly', 'pro-annual', 'coach-monthly', 'coach-annual']) expect(cfg.isOfferVisible(id)).toBe(true);
  });

  test('a failing one-time load never breaks the subscriptions', async () => {
    const { pay, w } = setup();
    const orig = w.Capacitor.nativePromise;
    w.Capacitor.nativePromise = (p, m, o) => (m === 'getProducts' && o.productType === 'inapp' ? Promise.reject(new Error('boom')) : orig(p, m, o));
    await pay.loadAppleProducts();
    expect(pay.applePrice('pro', 'monthly')).toMatchObject({ headline: '€9.99' });
    expect(pay.oneTimeProduct('meet-pass')).toBeNull();
  });
});

describe('visibility on iOS', () => {
  test('server available + not sold out + StoreKit loaded', async () => {
    const { pay, cfg } = setup();
    await pay.loadAppleProducts();
    expect(['meet-pass', 'prep-pass', 'lifetime'].map(cfg.isOfferVisible)).toEqual([true, true, true]);
  });

  test('sold out or not available on the server → hidden', async () => {
    const apple = JSON.parse(JSON.stringify(APPLE_ON));
    apple.products.lifetime.soldOut = true;
    apple.products.meetPass.available = false;
    const { pay, cfg } = setup({ apple });
    await pay.loadAppleProducts();
    expect(cfg.isOfferVisible('lifetime')).toBe(false);
    expect(cfg.isOfferVisible('meet-pass')).toBe(false);
    expect(cfg.isOfferVisible('prep-pass')).toBe(true);
  });

  test('passes and Lifetime are hidden during a live auto-renewing subscription', async () => {
    const { pay, cfg } = setup({ subscription: { store: 'apple', plan: 'pro', billing: 'monthly', status: 'active' } });
    await pay.loadAppleProducts();
    expect(['meet-pass', 'prep-pass', 'lifetime'].map(cfg.isOfferVisible)).toEqual([false, false, false]);
  });

  test('Founding Coach replaces Coach monthly while on sale; regular Coach once sold out', async () => {
    let s = setup();
    await s.pay.loadAppleProducts();
    expect(s.pay.applePrice('coach', 'monthly')).toMatchObject({ headline: '€12.99', founding: true });
    expect(s.pay.applePrice('coach', 'annual').headline).toBe('€139.99');
    await s.pay.purchase('coach', 'monthly');
    expect(s.nativeCalls.find(c => c.method === 'purchaseProduct').options).toMatchObject({
      productIdentifier: 'com.pocketcoach.app.coach.founding.monthly', productType: 'subs', appAccountToken: 'tok-1',
    });

    const apple = JSON.parse(JSON.stringify(APPLE_ON));
    apple.products.foundingCoach.soldOut = true;
    s = setup({ apple });
    await s.pay.loadAppleProducts();
    expect(s.pay.applePrice('coach', 'monthly')).toMatchObject({ headline: '€17.99' });
    await s.pay.purchase('coach', 'monthly');
    expect(s.nativeCalls.find(c => c.method === 'purchaseProduct').options.productIdentifier).toBe('com.pocketcoach.app.coach.monthly');

    // Existing Founding Coach subscribers keep their price after it sells out.
    s = setup({ apple, subscription: { store: 'apple', plan: 'coach', billing: 'monthly', status: 'active', founding: true } });
    await s.pay.loadAppleProducts();
    expect(s.pay.applePrice('coach', 'monthly').headline).toBe('€12.99');
  });
});

describe('purchaseOneTime', () => {
  test('account token → in-app purchase with appAccountToken → verify → plan re-read', async () => {
    const { pay, w, nativeCalls, apiCalls, toasts } = setup();
    await pay.loadAppleProducts();
    const r = await pay.purchaseOneTime('meet-pass');
    expect(r.active).toBe(true);
    expect(nativeCalls.find(c => c.method === 'purchaseProduct').options).toEqual({
      productIdentifier: 'com.pocketcoach.app.pass.meet', productType: 'inapp', appAccountToken: 'tok-1',
    });
    expect(apiCalls.map(c => c.key)).toEqual(expect.arrayContaining(['GET /api/iap/apple/account-token', 'POST /api/iap/apple/verify']));
    expect(apiCalls.find(c => c.key.endsWith('/verify')).body).toEqual({ signedTransaction: 'jws-com.pocketcoach.app.pass.meet' });
    expect(w.loadUserPlan).toHaveBeenCalled();
    expect(toasts.at(-1)).toEqual(['Pro is unlocked.', 'success']);
  });

  test('cancel, pending and unavailable', async () => {
    let s = setup();
    await s.pay.loadAppleProducts();
    s.w.Capacitor.nativePromise = (p, m, o) => (m === 'purchaseProduct' ? Promise.reject(new Error('User cancelled')) : Promise.resolve({}));
    expect(await s.pay.purchaseOneTime('prep-pass')).toEqual({ cancelled: true });
    s = setup({ oneTime: [] });
    await s.pay.loadAppleProducts();
    expect(await s.pay.purchaseOneTime('lifetime')).toEqual({ unavailable: true });
    expect(s.nativeCalls.some(c => c.method === 'purchaseProduct')).toBe(false);
  });

  test('Lifetime over a running subscription: warns first, can open App Store settings', async () => {
    const sub = { store: 'apple', plan: 'pro', billing: 'monthly', status: 'active' };
    let s = setup({ subscription: sub });
    await s.pay.loadAppleProducts();
    // Visible-or-not aside, a direct buy still warns.
    let p = s.pay.purchaseOneTime('lifetime');
    await new Promise(r => setTimeout(r, 0));
    const notice = s.w.document.getElementById('lifetimeSubNotice');
    expect(notice.textContent).toContain('Lifetime doesn’t cancel your current subscription. Cancel it in App Store settings so you aren’t charged again.');
    notice.querySelector('[data-act="manage"]').click();
    expect(await p).toMatchObject({ cancelled: true, manage: true });
    expect(s.nativeCalls.some(c => c.method === 'manageSubscriptions')).toBe(true);
    expect(s.nativeCalls.some(c => c.method === 'purchaseProduct')).toBe(false);

    s = setup({ subscription: sub });
    await s.pay.loadAppleProducts();
    p = s.pay.purchaseOneTime('lifetime');
    await new Promise(r => setTimeout(r, 0));
    s.w.document.querySelector('#lifetimeSubNotice [data-act="continue"]').click();
    expect((await p).active).toBe(true);
    expect(s.nativeCalls.find(c => c.method === 'purchaseProduct').options.productIdentifier).toBe('com.pocketcoach.app.lifetime');
  });
});

describe('restore', () => {
  test('sends subscriptions plus every pass and Lifetime transaction, once each', async () => {
    const current = [
      { productIdentifier: 'com.pocketcoach.app.pro.monthly', transactionId: '1', jwsRepresentation: 'jws-sub' },
      { productIdentifier: 'com.pocketcoach.app.pass.meet', transactionId: '3', jwsRepresentation: 'jws-meet-2' },
    ];
    const history = [
      { productIdentifier: 'com.pocketcoach.app.pro.monthly', transactionId: '1', jwsRepresentation: 'jws-sub' },
      { productIdentifier: 'com.pocketcoach.app.pass.meet', transactionId: '2', jwsRepresentation: 'jws-meet-1' },
      { productIdentifier: 'com.pocketcoach.app.pass.meet', transactionId: '3', jwsRepresentation: 'jws-meet-2' },
      { productIdentifier: 'com.pocketcoach.app.lifetime', transactionId: '4', jwsRepresentation: 'jws-life' },
      { productIdentifier: 'com.pocketcoach.app.pass.prep', transactionId: '5', jwsRepresentation: 'jws-refunded', revocationDate: 1 },
      { productIdentifier: 'com.other.app', transactionId: '6', jwsRepresentation: 'jws-x' },
    ];
    const { pay, apiCalls, nativeCalls, toasts } = setup({ current, history });
    expect(await pay.restore()).toEqual({ restored: true });
    expect(nativeCalls.filter(c => c.method === 'getPurchases').map(c => c.options)).toEqual(expect.arrayContaining([
      { productType: 'subs', onlyCurrentEntitlements: true },
      { productType: 'inapp', onlyCurrentEntitlements: false },
    ]));
    expect(apiCalls.filter(c => c.key.endsWith('/verify')).map(c => c.body.signedTransaction).sort())
      .toEqual(['jws-life', 'jws-meet-1', 'jws-meet-2', 'jws-sub']);
    expect(toasts.at(-1)[0]).toMatch(/restored/);
  });

  test('a Lifetime alone restores on a fresh install', async () => {
    const life = [{ productIdentifier: 'com.pocketcoach.app.lifetime', transactionId: '9', jwsRepresentation: 'jws-life' }];
    const { pay } = setup({ current: life, history: life, verify: () => ({ success: true, active: true, plan: 'pro', kind: 'lifetime' }) });
    expect(await pay.restore()).toEqual({ restored: true });
  });
});

describe('paywall copy', () => {
  test('passes: localized price, one-time, weeks, does not renew', () => {
    expect(offers.copyFor('meet-pass', '€24.99', { now: NOW })).toEqual({
      name: 'Meet Pass', line: '€24.99 · one-time · Pro for 8 weeks · does not renew', note: '',
    });
    expect(offers.copyFor('prep-pass', '$39.99', { now: NOW }).line).toBe('$39.99 · one-time · Pro for 16 weeks · does not renew');
  });

  test('passes: with pass time left, the date it will run to', () => {
    const passUntil = new Date(NOW.getTime() + 3 * WEEK).toISOString();
    expect(offers.passRunsTo('meet-pass', passUntil, NOW).getTime()).toBe(NOW.getTime() + 11 * WEEK);
    expect(offers.copyFor('meet-pass', '€24.99', { now: NOW, passUntil, locale: 'en-GB' }).note)
      .toBe('You already have pass time. After buying, Pro runs to 18 Feb 2027.');
    // Ended pass time: no note.
    expect(offers.copyFor('meet-pass', '€24.99', { now: NOW, passUntil: '2026-01-01T00:00:00Z' }).note).toBe('');
  });

  test('Lifetime and Founding Coach', () => {
    expect(offers.copyFor('lifetime', '€199.99').line).toBe('€199.99 · one-time · Pro forever · Founder edition: limited to 100');
    expect(offers.FOUNDING_LINE).toBe('Founding price, locked in while you stay subscribed · limited to 50 coaches');
    expect(offers.copyFor('lifetime', null)).toBeNull();
  });

  test('no hardcoded prices in the iOS copy', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/js/one-time-offers.js'), 'utf8');
    expect(src).not.toMatch(/[€$£]\s?\d/);
  });
});
