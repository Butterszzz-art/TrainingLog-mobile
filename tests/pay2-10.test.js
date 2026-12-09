// PAY2-10: Client Pro seats on the coach dashboard, coach AI 80% notice,
// Lifetime copy, off-season offer (web price, iOS product, Home card).
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const seats = require('../src/js/client-pro-seats');
const off = require('../src/js/offseason-offer');
const usage = require('../src/js/ai-usage');

const ROOT = path.join(__dirname, '..');
const NOW = new Date('2026-11-17T10:00:00Z');
const DAY = 86400000;

describe('Client Pro seats (coach dashboard)', () => {
  test('meter and badges', () => {
    expect(seats.meterText({ used: 7, limit: 10 })).toBe('Client Pro seats: 7 / 10');
    expect(seats.meterText({ used: 12, limit: null })).toBe('Client Pro seats: 12 · unlimited');
    expect(seats.meterText(null)).toBe('');
    expect(seats.badgeLabel({ status: 'active', clientPro: 'active' })).toBe('Pro (from coach)');
    expect(seats.badgeLabel({ status: 'active', clientPro: 'client' })).toBe('Client');
    expect(seats.badgeLabel({ status: 'active', clientPro: 'off' })).toBe('Client');
    expect(seats.badgeLabel({ status: 'active', clientPro: 'own_pro' })).toBe('Pro (own plan)');
    expect(seats.badgeLabel({ status: 'pending' })).toBe('');
  });

  test('at the limit the grant toggle is disabled with the waitlist text', () => {
    const full = { used: 10, limit: 10 };
    const t = seats.toggleState({ id: 'a11', status: 'active', clientPro: 'client' }, full);
    expect(t).toMatchObject({ show: true, checked: false, disabled: true, waitlist: true });
    expect(t.note).toBe('All 10 Client Pro seats in use. Your clients still get everything you assign. Coach Business (unlimited seats) is coming.');
    const html = seats.toggleHtml({ id: 'a11', status: 'active', clientPro: 'client' }, full);
    expect(html).toContain('disabled');
    expect(html).toContain('Join the waitlist');
    expect(html).toContain('Client Pro seats: 10 / 10');
    // A seat holder can still switch theirs off; an own-Pro client doesn't use one.
    expect(seats.toggleState({ status: 'active', clientPro: 'active' }, full)).toMatchObject({ checked: true, disabled: false });
    expect(seats.toggleState({ status: 'active', clientPro: 'own_pro' }, full).disabled).toBe(false);
    expect(seats.toggleState({ status: 'active', clientPro: 'client' }, { used: 9, limit: 10 }).disabled).toBe(false);
    expect(seats.toggleState({ status: 'pending' }, full).show).toBe(false);
  });

  test('client names are escaped in the toggle', () => {
    expect(seats.toggleHtml({ id: '"><img>', status: 'active', clientPro: 'client' }, { used: 0, limit: 10 })).not.toContain('"><img>');
  });
});

describe('Coach AI 80% notice', () => {
  const reset = '2026-12-01T00:00:00.000Z';
  test('due once per month at 80%', () => {
    expect(usage.coachBannerDue({ used: 319, limit: 400, resetsAt: reset }, null)).toBeNull();
    expect(usage.coachBannerDue({ used: 320, limit: 400, resetsAt: reset }, null)).toBe('2026-11');
    expect(usage.coachBannerDue({ used: 390, limit: 400, resetsAt: reset }, '2026-11')).toBeNull();
    expect(usage.coachBannerDue({ used: 330, limit: 400, resetsAt: '2027-01-01T00:00:00.000Z' }, '2026-11')).toBe('2026-12');
    expect(usage.COACH_BANNER_TEXT).toBe('You’ve used 80% of this month’s AI credits.');
  });

  test('shows on the coach dashboard once, never over a logging screen', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/js/ai-usage.js'), 'utf8');
    const load = html => {
      const dom = new JSDOM('<!doctype html><body>' + html + '</body>', { runScripts: 'outside-only', url: 'https://app.test/' });
      dom.window.eval(src);
      return dom.window;
    };
    const u = { used: 330, limit: 400, resetsAt: '2026-12-01T00:00:00.000Z' };
    let w = load('');
    w.PocketCoachAiUsage.set(u, { coach: true });
    expect(w.document.querySelectorAll('.ai-allowance-banner')).toHaveLength(1);
    w.PocketCoachAiUsage.set(u, { coach: true });
    expect(w.document.querySelectorAll('.ai-allowance-banner')).toHaveLength(1); // once per month
    // Not a coach: nothing.
    w = load('');
    w.PocketCoachAiUsage.set(u);
    expect(w.document.querySelector('.ai-allowance-banner')).toBeNull();
    // Coach on the phone, mid-log: waits.
    w = load('<div id="logTab" class="tab-content active"></div>');
    w.currentUserPlan = 'coach';
    w.PocketCoachAiUsage.set(u);
    expect(w.document.querySelector('.ai-allowance-banner')).toBeNull();
  });
});

describe('Founder Lifetime €199 copy', () => {
  test('paywall copy comes from the Stripe price, no hardcoded 149 anywhere', () => {
    const html = fs.readFileSync(path.join(ROOT, 'js', 'app-main.js'), 'utf8');
    expect(html).toContain("desc: 'Pro forever · Founder edition: limited to 100', per: ' one-time'");
    const hits = [];
    (function walk(dir) {
      for (const name of fs.readdirSync(dir)) {
        if (['node_modules', '.git', 'vendor', 'ios', 'android', 'public', 'assets', 'css'].includes(name)) continue;
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (/\.(js|html|md|json)$/.test(name) && p !== __filename) {
          if (/€\s?149|149\s?(€|EUR|eur)\b|\b14900\b/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p));
        }
      }
    })(ROOT);
    expect(hits).toEqual([]);
  });
});

describe('Off-season offer', () => {
  const offer = { eligible: true, endsAt: new Date(NOW.getTime() + 2 * DAY).toISOString() };

  test('open while the server says eligible and before endsAt', () => {
    expect(off.isOpen(offer, NOW)).toBe(true);
    expect(off.isOpen(offer, new Date(NOW.getTime() + 3 * DAY))).toBe(false);
    expect(off.isOpen({ eligible: false }, NOW)).toBe(false);
    expect(off.isOpen(null, NOW)).toBe(false);
  });

  test('Home card: dismissable, back at most every 3 days', () => {
    expect(off.cardDue({ offer, now: NOW, dismissedAt: null })).toBe(true);
    expect(off.cardDue({ offer, now: NOW, dismissedAt: NOW.getTime() - 2 * DAY })).toBe(false);
    expect(off.cardDue({ offer, now: NOW, dismissedAt: NOW.getTime() - 3 * DAY })).toBe(true);
    expect(off.cardDue({ offer: { eligible: false }, now: NOW })).toBe(false);
  });

  test('web price: Pro annual minus the coupon, with the renewal at the standard price', () => {
    const fy = off.webFirstYear({ amount: 7900, currency: 'eur' }, { amountOff: 2000, currency: 'eur' });
    expect(fy).toEqual({ firstYear: 5900, standard: 7900, currency: 'eur' });
    const fmt = a => '€' + a / 100;
    const p = off.webPrice(fy, fmt);
    expect(p).toMatchObject({ headline: '€59', offer: 'offseason', renewal: '€79 per year after the first year', trial: '' });
    expect(p.billed).toBe('€59 for the first year, then €79 per year');
    expect(off.cardText('€59')).toBe('Show’s done. Keep your data working in the off-season: Pro annual for €59 (first year).');
    // Missing or mismatched coupon → normal Pro annual.
    expect(off.webFirstYear({ amount: 7900, currency: 'eur' }, null)).toBeNull();
    expect(off.webFirstYear({ amount: 7900, currency: 'eur' }, { amountOff: 2000, currency: 'usd' })).toBeNull();
    expect(off.webPrice(null, fmt)).toBeNull();
  });

  // payments.js with a fake StoreKit.
  function iosSetup({ withProduct = true, eligible = true, history = [] } = {}) {
    const src = fs.readFileSync(path.join(ROOT, 'src/js/payments.js'), 'utf8');
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://app.test/' });
    const w = dom.window;
    const products = [
      { identifier: 'com.pocketcoach.app.pro.annual', priceString: '€79.99', introductoryPrice: { paymentMode: 2, numberOfPeriods: 1, subscriptionPeriod: { numberOfUnits: 1, unit: 1 } } },
      ...(withProduct ? [{ identifier: 'com.pocketcoach.app.pro.annual.offseason', priceString: '€79.99',
        introductoryPrice: { paymentMode: 1, priceString: '€59.99', numberOfPeriods: 1, subscriptionPeriod: { numberOfUnits: 1, unit: 3 } } }] : []),
    ];
    const bought = [];
    const impl = {
      getProducts: async () => ({ products }),
      getPurchases: async () => ({ purchases: history }),
      purchaseProduct: async o => { bought.push(o.productIdentifier); return { jwsRepresentation: 'jws' }; },
    };
    w.Capacitor = { getPlatform: () => 'ios', nativePromise: (_p, m, o) => impl[m](o) };
    w.SERVER_URL = 'https://api.test';
    w.fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.includes('account-token') ? { success: true, appAccountToken: 'u' } : { success: true, active: true, plan: 'pro' }) });
    w.PocketCoachOffseason = { isEligible: () => eligible };
    w.eval(src);
    return { w, pay: w.pocketCoachPayments, bought };
  }

  test('iOS: eligible pass holder buys the off-season product with its intro price', async () => {
    const { pay, bought } = iosSetup();
    expect(pay.APPLE_PRODUCTS.pro.annualOffseason).toBe('com.pocketcoach.app.pro.annual.offseason');
    await pay.loadAppleProducts();
    expect(pay.appleOffseasonPrice()).toMatchObject({ headline: '€59.99', renewal: '€79.99 per year after the first year', offer: 'offseason' });
    await pay.purchase('pro', 'annual');
    expect(bought).toEqual(['com.pocketcoach.app.pro.annual.offseason']);
  });

  test('iOS: falls back quietly to normal Pro annual', async () => {
    for (const opts of [{ withProduct: false }, { eligible: false },
      { history: [{ productIdentifier: 'com.pocketcoach.app.pro.monthly' }] }]) {
      const { pay, bought } = iosSetup(opts);
      await pay.loadAppleProducts();
      expect(pay.appleOffseasonPrice()).toBeNull();
      await pay.purchase('pro', 'annual');
      expect(bought).toEqual(['com.pocketcoach.app.pro.annual']);
    }
  });
});
