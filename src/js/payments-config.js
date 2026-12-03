// What the app may sell, and where (backend GET /api/payments/config).
//
//   window.paymentsConfig  { stripe: { enabled, mode, products },
//                            apple: { enabled, products: { meetPass, prepPass, lifetime, foundingCoach } } }
//                          — the last good answer (also kept in localStorage),
//                          or a disabled stand-in. Never throws; a failed fetch
//                          never blocks the rest of the app.
//   PaymentsConfig.isOfferVisible(offerId)
//                          the one switch for which offers a platform shows.
//                          iOS (STORE-6): the four subscriptions always; a
//                          pass or Lifetime only when the server lists it
//                          (apple.products: available, not sold out) AND
//                          StoreKit loaded it, and never on top of a live
//                          auto-renewing subscription. Founding Coach shows in
//                          place of Coach monthly (payments.js), not as an
//                          extra. Anything missing → hidden, no dead buttons.
//   PaymentsConfig.offerState(offerId)  'available' | 'sold_out' | 'coming_soon'
//   PaymentsConfig.stripePrice(offerId) { amount, currency, interval } or null
//
// Offer ids: pro-monthly, pro-annual, coach-monthly, coach-annual,
// founding-coach, prep-pass, meet-pass, lifetime.
//
// Also re-reads the user's plan when the app comes back to the foreground
// (Capacitor App 'resume', or a page restored from the back/forward cache
// after Stripe checkout), so a purchase or cancellation made elsewhere shows.
(function (global) {
  'use strict';

  const CACHE_KEY = 'paymentsConfig';
  const MAX_AGE_MS = 10 * 60 * 1000;
  const SUBSCRIPTION_OFFERS = ['pro-monthly', 'pro-annual', 'coach-monthly', 'coach-annual'];
  const EXTRA_OFFERS = ['founding-coach', 'prep-pass', 'meet-pass', 'lifetime'];
  // iOS: the App Store subscriptions; one-time offers per iosOneTimeVisible.
  const IOS_OFFERS = new Set(SUBSCRIPTION_OFFERS);
  const IOS_ONE_TIME = new Set(['prep-pass', 'meet-pass', 'lifetime']);

  function iosOneTimeVisible(offerId) {
    const pay = global.pocketCoachPayments;
    if (!pay || typeof pay.oneTimeProduct !== 'function') return false;
    if (!pay.oneTimeProduct(offerId)) return false;
    // No point buying pass time or Lifetime on top of a subscription.
    return !(typeof pay.hasAutoRenewingSubscription === 'function' && pay.hasAutoRenewingSubscription());
  }

  const DISABLED = Object.freeze({ stripe: { enabled: false, mode: null, products: {} }, apple: { enabled: false, products: {} } });

  function platform() {
    const cap = global.Capacitor;
    return cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web';
  }

  function readCache() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.config ? parsed : null;
    } catch { return null; }
  }

  let state = readCache();
  global.paymentsConfig = (state && state.config) || DISABLED;
  let inFlight = null;

  // Fetches at most once per 10 minutes unless forced. Resolves to the config
  // in use (fresh, cached, or disabled).
  function refresh(opts) {
    const force = !!(opts && opts.force);
    if (!force && state && Date.now() - state.at < MAX_AGE_MS) return Promise.resolve(global.paymentsConfig);
    if (inFlight) return inFlight;
    if (typeof fetch !== 'function' || !global.SERVER_URL) return Promise.resolve(global.paymentsConfig);
    inFlight = fetch(global.SERVER_URL + '/api/payments/config', { headers: { Accept: 'application/json' } })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('payments config ' + res.status))))
      .then(config => {
        if (!config || typeof config !== 'object' || !config.stripe) throw new Error('payments config malformed');
        state = { at: Date.now(), config };
        global.paymentsConfig = config;
        try { global.localStorage.setItem(CACHE_KEY, JSON.stringify(state)); } catch { /* quota */ }
        return config;
      })
      .catch(err => {
        console.warn('[payments-config]', err && err.message);
        return global.paymentsConfig;
      })
      .finally(() => { inFlight = null; });
    return inFlight;
  }

  // products.pro.monthly / products.prepPass / … for an offer id.
  function productEntry(offerId) {
    const p = (global.paymentsConfig && global.paymentsConfig.stripe && global.paymentsConfig.stripe.products) || {};
    const [plan, billing] = offerId.split('-');
    if ((plan === 'pro' || plan === 'coach') && (billing === 'monthly' || billing === 'annual')) {
      return (p[plan] && p[plan][billing]) || null;
    }
    const key = { 'founding-coach': 'foundingCoach', 'prep-pass': 'prepPass', 'meet-pass': 'meetPass', lifetime: 'lifetime' }[offerId];
    return (key && p[key]) || null;
  }

  function isOfferVisible(offerId) {
    if (platform() === 'ios') return IOS_OFFERS.has(offerId) || (IOS_ONE_TIME.has(offerId) && iosOneTimeVisible(offerId));
    if (SUBSCRIPTION_OFFERS.includes(offerId)) return true; // shown even when sales are off ("coming soon")
    const entry = productEntry(offerId);
    return !!(entry && entry.available);
  }

  // Web/Android sales state. iOS sells through the App Store (payments.js).
  function offerState(offerId) {
    const stripe = global.paymentsConfig && global.paymentsConfig.stripe;
    if (!stripe || !stripe.enabled) return 'coming_soon';
    const entry = productEntry(offerId);
    if (!entry || !entry.available) return 'coming_soon';
    if (entry.soldOut) return 'sold_out';
    return 'available';
  }

  function stripePrice(offerId) {
    const entry = productEntry(offerId);
    const price = entry && entry.price;
    return price && typeof price.amount === 'number' && price.currency ? price : null;
  }

  // "€9.99" from { amount: 999, currency: 'eur' } (minor units).
  function formatMoney(amountMinor, currency) {
    const value = amountMinor / 100;
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: String(currency).toUpperCase(),
        minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2,
      }).format(value);
    } catch {
      return value.toFixed(2) + ' ' + String(currency).toUpperCase();
    }
  }

  /* ── Plan refresh on resume ──────────────────────────────── */

  let lastPlanRefresh = 0;
  function refreshPlanSoon() {
    if (Date.now() - lastPlanRefresh < 30000) return;
    lastPlanRefresh = Date.now();
    const user = global.currentUser || (global.localStorage && global.localStorage.getItem('fitnessAppUser'));
    if (!user || typeof global.loadUserPlan !== 'function') return;
    Promise.resolve(global.loadUserPlan())
      .then(() => {
        if (typeof global.renderSubscriptionPanel === 'function') global.renderSubscriptionPanel();
        document.dispatchEvent(new CustomEvent('pc:plan-changed', { detail: { plan: global.currentUserPlan } }));
      })
      .catch(err => console.warn('[payments-config] plan refresh failed:', err && err.message));
  }

  function listenForResume() {
    const App = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.App;
    if (App && typeof App.addListener === 'function') {
      try { App.addListener('resume', () => { refreshPlanSoon(); refresh(); }); } catch { /* plugin missing */ }
    }
    // Back from Stripe Checkout / the billing portal via the browser's back button.
    global.addEventListener('pageshow', e => { if (e.persisted) refreshPlanSoon(); });
  }

  function start() {
    refresh();
    listenForResume();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  global.PaymentsConfig = {
    refresh, isOfferVisible, offerState, stripePrice, formatMoney, refreshPlanSoon,
    SUBSCRIPTION_OFFERS, EXTRA_OFFERS,
  };
})(window);
