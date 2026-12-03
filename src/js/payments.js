// Payment rails.
//
//   iOS (iPhone/iPad) — Apple In-App Purchase, in every storefront. Apple
//     Guideline 3.1.1 requires digital subscriptions unlocked in the app to
//     use StoreKit, and the EU/UK have no general exemption. The app shows
//     Apple's localized prices (EUR in the EU), never ours, and never
//     mentions or links to the website's checkout.
//   Web and Android — Stripe checkout and billing portal (index.html's
//     checkoutWithStripe / openManageBilling).
//
// StoreKit is reached through the @capgo/native-purchases plugin. This app has
// no bundler, so instead of importing the plugin's JS wrapper it calls the
// native side directly with Capacitor.nativePromise('NativePurchases', …).
//
// Purchase flow (backend: traininglog-backend src/routes/appleIap.js):
//   1. GET  /api/iap/apple/account-token → a UUID tied to this account
//   2. StoreKit purchase with that UUID as appAccountToken
//   3. POST /api/iap/apple/verify with the signed transaction → plan granted
// Renewals/expiries/refunds reach the backend as App Store Server
// Notifications, matched to the account by the same token.
//
// One-time products (STORE-6): Meet Pass and Prep Pass (non-renewing
// subscriptions) and Founder Lifetime (non-consumable). In
// @capgo/native-purchases 8.8.1 PURCHASE_TYPE is { INAPP: 'inapp', SUBS:
// 'subs' } and only Android reads it; on iOS every type goes through
// StoreKit 2 (Product.products(for:), product.purchase(),
// Transaction.all/currentEntitlements), non-renewing included. So one-time
// products load and buy as 'inapp', subscriptions as 'subs'. StoreKit keeps
// no expiry for a pass: the backend computes it, keyed by transactionId, so
// a restore never adds time again.
(function () {
  'use strict';

  // Must match PRODUCT_PLAN_MAP in the backend and the products created in
  // App Store Connect (one subscription group).
  // annualOffseason (PAY2-10 D): Pro annual at the same level in the same
  // group, whose introductory offer (pay up front, 1 year) is the off-season
  // price. Sold in place of Pro annual only to pass holders the backend says
  // are eligible (src/js/offseason-offer.js) and who can still get Apple's
  // introductory offer; otherwise the normal Pro annual.
  const APPLE_PRODUCTS = {
    pro:   { monthly: 'com.pocketcoach.app.pro.monthly',   annual: 'com.pocketcoach.app.pro.annual',
             annualOffseason: 'com.pocketcoach.app.pro.annual.offseason' },
    coach: { monthly: 'com.pocketcoach.app.coach.monthly', annual: 'com.pocketcoach.app.coach.annual' },
    // Founding Coach: Coach at the founding price, in the same group. Sold
    // in place of Coach monthly while the backend says it isn't sold out.
    foundingCoach: { monthly: 'com.pocketcoach.app.coach.founding.monthly' },
  };
  const APPLE_ONE_TIME_PRODUCTS = {
    meetPass: 'com.pocketcoach.app.pass.meet',
    prepPass: 'com.pocketcoach.app.pass.prep',
    lifetime: 'com.pocketcoach.app.lifetime',
  };
  // Offer ids (payments-config.js) → APPLE_ONE_TIME_PRODUCTS keys.
  const ONE_TIME_OFFERS = { 'meet-pass': 'meetPass', 'prep-pass': 'prepPass', lifetime: 'lifetime' };
  // Auto-renewable subscriptions (one group). Also the trial-eligibility
  // history: one-time purchases don't use up Apple's introductory offer.
  const ALL_PRODUCT_IDS = Object.values(APPLE_PRODUCTS).flatMap(p => Object.values(p));
  const ONE_TIME_IDS = Object.values(APPLE_ONE_TIME_PRODUCTS);
  // SKProductDiscount.paymentMode / SubscriptionPeriod.unit from StoreKit.
  const PAYMENT_MODE_PAY_UP_FRONT = 1;
  const PAYMENT_MODE_FREE_TRIAL = 2;
  const PERIOD_UNITS = ['day', 'week', 'month', 'year'];

  function getPlatform() {
    if (typeof window.Capacitor !== 'undefined' && typeof window.Capacitor.getPlatform === 'function') {
      return window.Capacitor.getPlatform();
    }
    return 'web';
  }

  function usesAppleIAP() {
    return getPlatform() === 'ios';
  }

  function toast(message, type) {
    if (typeof window.showToast === 'function') window.showToast(message, type);
  }

  function native(method, options) {
    const cap = window.Capacitor;
    if (!cap || typeof cap.nativePromise !== 'function') {
      return Promise.reject(new Error('In-app purchases are only available in the iOS app.'));
    }
    return cap.nativePromise('NativePurchases', method, options || {});
  }

  async function api(method, path, body) {
    const headers = Object.assign({ 'Content-Type': 'application/json' },
      typeof window.getAuthHeaders === 'function' ? window.getAuthHeaders() : {});
    const res = await fetch((window.SERVER_URL || '') + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !data || data.success === false) {
      const err = new Error((data && data.error && data.error.message) || 'Something went wrong. Please try again.');
      err.code = data && data.error && data.error.code;
      throw err;
    }
    return data;
  }

  async function refreshPlan() {
    if (typeof window.loadUserPlan === 'function') await window.loadUserPlan();
    if (typeof window.renderSubscriptionPanel === 'function') window.renderSubscriptionPanel();
    document.dispatchEvent(new CustomEvent('pc:plan-changed', { detail: { plan: window.currentUserPlan } }));
  }

  /* ── Apple products & prices ─────────────────────────────── */

  let appleProducts = null; // productId -> StoreKit product
  let productsLoading = null;

  function loadAppleProducts() {
    if (!usesAppleIAP()) return Promise.resolve(null);
    if (appleProducts && trialEligible !== null) return Promise.resolve(appleProducts);
    if (!productsLoading) {
      productsLoading = Promise.all([
        appleProducts ? { products: Object.values(appleProducts) } : native('getProducts', { productIdentifiers: ALL_PRODUCT_IDS, productType: 'subs' }),
        loadTrialEligibility(),
        // One-time products on their own: missing or failing, the
        // subscriptions still load (the offers just stay hidden).
        appleProducts ? { products: [] } : native('getProducts', { productIdentifiers: ONE_TIME_IDS, productType: 'inapp' })
          .catch(err => {
            console.warn('[payments] Could not load one-time App Store products:', err && err.message);
            return { products: [] };
          }),
      ])
        .then(([{ products }, , oneTime]) => {
          const byId = {};
          (products || []).concat((oneTime && oneTime.products) || []).forEach(p => { if (p && p.identifier) byId[p.identifier] = p; });
          if (Object.keys(byId).length) appleProducts = byId;
          return appleProducts;
        })
        .catch(err => {
          console.warn('[payments] Could not load App Store products:', err && err.message);
          return null;
        })
        .finally(() => { productsLoading = null; });
    }
    return productsLoading;
  }

  // Apple gives the free trial once per Apple ID per subscription group: any
  // earlier transaction for one of our products (all in one group) means no
  // trial. StoreKit's Transaction.all is that history. true / false, or null
  // until checked. A failed check counts as not eligible, so the sheet never
  // promises a trial that Apple won't give.
  let trialEligible = null;

  function loadTrialEligibility() {
    if (trialEligible !== null) return Promise.resolve(trialEligible);
    return native('getPurchases', { productType: 'subs', onlyCurrentEntitlements: false })
      .then(({ purchases }) => {
        trialEligible = !(purchases || []).some(p => ALL_PRODUCT_IDS.includes(p.productIdentifier));
        return trialEligible;
      })
      .catch(err => {
        console.warn('[payments] Could not check trial eligibility:', err && err.message);
        return false; // not cached: checked again next time the sheet opens
      });
  }

  function appleTrialEligible() {
    return trialEligible === true;
  }

  function trialText(product) {
    if (!appleTrialEligible()) return '';
    const intro = product && product.introductoryPrice;
    if (!intro || intro.paymentMode !== PAYMENT_MODE_FREE_TRIAL) return '';
    const period = intro.subscriptionPeriod || {};
    const unit = PERIOD_UNITS[period.unit] || period.unitString || 'day';
    const count = (period.numberOfUnits || 1) * (intro.numberOfPeriods || 1);
    const days = unit === 'week' ? count * 7 : unit === 'day' ? count : 0;
    return days ? days + '-day free trial' : count + '-' + unit + ' free trial';
  }

  // Display price for a plan in the App Store's currency, or null until the
  // products have loaded (or if they're missing from App Store Connect).
  // The billed amount is the headline — Apple requires it to be the most
  // prominent price, so annual plans aren't shown as a per-month figure.
  function applePrice(plan, billing) {
    const founding = plan === 'coach' && billing === 'monthly' && foundingCoachProduct();
    const id = founding ? APPLE_PRODUCTS.foundingCoach.monthly : APPLE_PRODUCTS[plan] && APPLE_PRODUCTS[plan][billing];
    const product = appleProducts && appleProducts[id];
    if (!product) return null;
    const per = billing === 'annual' ? 'year' : 'month';
    const price = {
      headline: product.priceString,
      per: '/' + per,
      note: '',
      billed: product.priceString + ' per ' + per,
      trial: trialText(product),
    };
    if (founding) Object.assign(price, { founding: true, note: 'Founding Coach' });
    return price;
  }

  // The server's apple.products entry for an offer (payments config).
  function appleOffer(key) {
    const cfg = window.paymentsConfig && window.paymentsConfig.apple;
    return (cfg && cfg.enabled && cfg.products && cfg.products[key]) || null;
  }

  // StoreKit product for a one-time offer ('meet-pass' | 'prep-pass' |
  // 'lifetime') when it can be sold now, else null: the server lists it as
  // available and not sold out, and StoreKit loaded it.
  function oneTimeProduct(offerId) {
    const key = ONE_TIME_OFFERS[offerId];
    if (!key || !usesAppleIAP()) return null;
    const entry = appleOffer(key);
    if (!entry || !entry.available || entry.soldOut) return null;
    return (appleProducts && appleProducts[APPLE_ONE_TIME_PRODUCTS[key]]) || null;
  }

  // Founding Coach in place of Coach monthly while it's on sale. An existing
  // Founding Coach subscriber keeps seeing (and paying) the founding price
  // after it sells out; a regular Coach subscriber keeps the regular one.
  function foundingCoachProduct() {
    if (!usesAppleIAP()) return null;
    const product = appleProducts && appleProducts[APPLE_PRODUCTS.foundingCoach.monthly];
    if (!product) return null;
    const sub = window.currentSubscription;
    if (sub && sub.plan === 'coach') return sub.founding ? product : null;
    const entry = appleOffer('foundingCoach');
    return entry && entry.available && !entry.soldOut ? product : null;
  }

  // Display price for a one-time offer, from StoreKit's localized string.
  function appleOneTimePrice(offerId) {
    const product = oneTimeProduct(offerId);
    return product ? { headline: product.priceString, per: ' one-time', note: '', billed: product.priceString + ' one-time', trial: '' } : null;
  }

  // The off-season product when it should be sold now, else null: the
  // backend says eligible, this Apple ID can still get an introductory offer,
  // and the product loaded with its pay-up-front intro price.
  function offseasonProduct() {
    const off = window.PocketCoachOffseason;
    if (!off || typeof off.isEligible !== 'function' || !off.isEligible()) return null;
    if (!appleTrialEligible()) return null;
    const product = appleProducts && appleProducts[APPLE_PRODUCTS.pro.annualOffseason];
    const intro = product && product.introductoryPrice;
    if (!intro || intro.paymentMode !== PAYMENT_MODE_PAY_UP_FRONT || !intro.priceString) return null;
    return product;
  }

  // The off-season price in the App Store's currency, or null.
  function appleOffseasonPrice() {
    const product = offseasonProduct();
    if (!product) return null;
    const first = product.introductoryPrice.priceString;
    return {
      headline: first, per: ' first year', note: 'Off-season price · then ' + product.priceString + '/year',
      billed: first + ' for the first year, then ' + product.priceString + ' per year',
      renewal: product.priceString + ' per year after the first year',
      trial: '', offer: 'offseason', firstYearText: first,
    };
  }

  /* ── Purchase / restore / manage ─────────────────────────── */

  let busy = false;

  async function purchaseViaApple(plan, billing) {
    if (busy) return { busy: true };
    let productIdentifier = APPLE_PRODUCTS[plan] && APPLE_PRODUCTS[plan][billing];
    if (!productIdentifier) throw new Error('Unknown plan.');
    // Off-season offer in place of Pro annual; quietly the normal one if not.
    if (plan === 'pro' && billing === 'annual' && offseasonProduct()) productIdentifier = APPLE_PRODUCTS.pro.annualOffseason;
    // Founding Coach in place of Coach monthly while it's on sale.
    if (plan === 'coach' && billing === 'monthly' && foundingCoachProduct()) productIdentifier = APPLE_PRODUCTS.foundingCoach.monthly;
    busy = true;
    try {
      const { appAccountToken } = await api('GET', '/api/iap/apple/account-token');
      let transaction;
      try {
        transaction = await native('purchaseProduct', { productIdentifier, productType: 'subs', appAccountToken });
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (/cancel/i.test(msg)) return { cancelled: true };
        if (/pending/i.test(msg)) {
          toast('Your purchase is waiting for approval. Your plan unlocks as soon as it’s approved.');
          return { pending: true };
        }
        throw err;
      }
      if (!transaction || !transaction.jwsRepresentation) {
        throw new Error('The App Store didn’t return a receipt. Try Restore Purchases.');
      }
      trialEligible = false; // this Apple ID has now had a subscription
      const result = await api('POST', '/api/iap/apple/verify', { signedTransaction: transaction.jwsRepresentation });
      await refreshPlan();
      if (result.active) toast('Welcome to ' + (plan === 'coach' ? 'Coach' : 'Pro') + '!', 'success');
      return result;
    } finally {
      busy = false;
    }
  }

  // Entry point for every "buy" button.
  async function purchase(plan, billing, opts) {
    if (usesAppleIAP()) {
      try {
        return await purchaseViaApple(plan, billing);
      } catch (err) {
        toast(err.message || 'Purchase failed. Please try again.', 'error');
        return { error: err };
      }
    }
    if (typeof window.checkoutWithStripe !== 'function') {
      throw new Error('Stripe checkout is not available.');
    }
    return window.checkoutWithStripe(plan, billing, opts);
  }

  // A live auto-renewing subscription on either store (GET /api/user/plan).
  function hasAutoRenewingSubscription() {
    const sub = window.currentSubscription;
    return !!(sub && sub.store && sub.status && sub.status !== 'canceled');
  }

  // Lifetime doesn't end a running subscription. Resolves 'continue',
  // 'manage' or 'cancel'.
  function confirmLifetimeOverSubscription() {
    return new Promise(resolve => {
      document.getElementById('lifetimeSubNotice')?.remove();
      const modal = document.createElement('div');
      modal.className = 'payment-method-modal';
      modal.id = 'lifetimeSubNotice';
      modal.innerHTML = `
        <div class="payment-method-inner" role="dialog" aria-modal="true" aria-labelledby="lifetimeSubTitle">
          <h3 id="lifetimeSubTitle">You have a subscription</h3>
          <p class="payment-sub">Lifetime doesn’t cancel your current subscription. Cancel it in App Store settings so you aren’t charged again.</p>
          <div class="lifetime-sub-actions">
            <button type="button" class="mx-cta" data-act="manage">Open App Store settings</button>
            <button type="button" class="mx-cta secondary" data-act="continue">Buy Lifetime</button>
          </div>
          <button class="close-payment-modal" aria-label="Close" data-act="cancel">
            <span class="ui-icon">${(window.ICONS && window.ICONS.x) || '✕'}</span>
          </button>
        </div>`;
      modal.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        modal.remove();
        resolve(btn.getAttribute('data-act'));
      });
      document.body.appendChild(modal);
    });
  }

  // Buys a one-time offer ('meet-pass' | 'prep-pass' | 'lifetime') on iOS:
  // account token → StoreKit purchase → POST /verify → plan re-read. Same
  // error and receipt handling as subscriptions.
  async function purchaseOneTime(offerId) {
    if (!usesAppleIAP()) return { error: new Error('Not available here.') };
    if (busy) return { busy: true };
    const key = ONE_TIME_OFFERS[offerId];
    if (!key || !oneTimeProduct(offerId)) {
      toast('This isn’t available right now.', 'error');
      return { unavailable: true };
    }
    if (key === 'lifetime' && hasAutoRenewingSubscription()) {
      const choice = await confirmLifetimeOverSubscription();
      if (choice === 'manage') { await manage(); return { cancelled: true, manage: true }; }
      if (choice !== 'continue') return { cancelled: true };
    }
    busy = true;
    try {
      const { appAccountToken } = await api('GET', '/api/iap/apple/account-token');
      let transaction;
      try {
        transaction = await native('purchaseProduct', { productIdentifier: APPLE_ONE_TIME_PRODUCTS[key], productType: 'inapp', appAccountToken });
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (/cancel/i.test(msg)) return { cancelled: true };
        if (/pending/i.test(msg)) {
          toast('Your purchase is waiting for approval. Pro unlocks as soon as it’s approved.');
          return { pending: true };
        }
        throw err;
      }
      if (!transaction || !transaction.jwsRepresentation) {
        throw new Error('The App Store didn’t return a receipt. Try Restore Purchases.');
      }
      const result = await api('POST', '/api/iap/apple/verify', { signedTransaction: transaction.jwsRepresentation });
      await refreshPlan();
      if (result.active) toast(key === 'lifetime' ? 'Welcome, Founder! Pro is yours for good.' : 'Pro is unlocked.', 'success');
      return result;
    } catch (err) {
      toast(err.message || 'Purchase failed. Please try again.', 'error');
      return { error: err };
    } finally {
      busy = false;
    }
  }

  // Apple requires a Restore Purchases option for subscriptions. Re-sends
  // every current App Store entitlement to the backend. (Stripe subscriptions
  // belong to the account, so there's nothing to restore off iOS.)
  async function restore() {
    if (!usesAppleIAP()) return { restored: false, reason: 'not_applicable' };
    if (busy) return { restored: false, reason: 'busy' };
    busy = true;
    try {
      try { await native('restorePurchases'); } catch { /* sync is best-effort; entitlements below are still current */ }
      const { purchases } = await native('getPurchases', { productType: 'subs', onlyCurrentEntitlements: true });
      const ours = (purchases || []).filter(p => p.jwsRepresentation && ALL_PRODUCT_IDS.includes(p.productIdentifier));
      // Passes and Lifetime: the whole history (StoreKit's current
      // entitlements hold only the latest transaction per pass product). The
      // backend grants each transaction once, from its purchase date.
      try {
        const all = await native('getPurchases', { productType: 'inapp', onlyCurrentEntitlements: false });
        const seen = new Set(ours.map(p => p.transactionId).filter(Boolean));
        (all.purchases || []).forEach(p => {
          if (!p.jwsRepresentation || !ONE_TIME_IDS.includes(p.productIdentifier) || p.revocationDate) return;
          if (p.transactionId && seen.has(p.transactionId)) return;
          if (p.transactionId) seen.add(p.transactionId);
          ours.push(p);
        });
      } catch (err) {
        console.warn('[payments] Could not read one-time purchases:', err && err.message);
      }
      if (!ours.length) {
        toast('No active App Store subscription found for this Apple ID.');
        return { restored: false, reason: 'none' };
      }
      let restored = false;
      let mismatch = null;
      for (const p of ours) {
        try {
          const result = await api('POST', '/api/iap/apple/verify', { signedTransaction: p.jwsRepresentation });
          if (result.active) restored = true;
        } catch (err) {
          if (err.code === 'iap.account_mismatch') mismatch = err;
          else throw err;
        }
      }
      await refreshPlan();
      if (restored) toast('Your purchases have been restored.', 'success');
      else if (mismatch) toast(mismatch.message, 'error');
      else toast('Your App Store subscription has expired.');
      return { restored };
    } catch (err) {
      toast(err.message || 'Could not restore purchases.', 'error');
      return { restored: false, error: err };
    } finally {
      busy = false;
    }
  }

  function showStripeManagedNotice() {
    document.getElementById('stripeManagedNotice')?.remove();
    const modal = document.createElement('div');
    modal.className = 'payment-method-modal';
    modal.id = 'stripeManagedNotice';
    modal.innerHTML = `
      <div class="payment-method-inner" role="dialog" aria-modal="true" aria-labelledby="stripeManagedTitle">
        <h3 id="stripeManagedTitle">Subscription</h3>
        <p class="payment-sub">You subscribed outside the App Store, so this subscription isn’t
          managed through your Apple ID. To change or cancel it, sign in to Pocket Coach in a web
          browser and open Settings → Account → Pocket Coach.</p>
        <button class="close-payment-modal" aria-label="Close" onclick="this.closest('.payment-method-modal').remove()">
          <span class="ui-icon">${(window.ICONS && window.ICONS.x) || '✕'}</span>
        </button>
      </div>`;
    document.body.appendChild(modal);
  }

  // Opens wherever this subscription is managed.
  async function manage() {
    if (!usesAppleIAP()) {
      if (typeof window.openManageBilling === 'function') window.openManageBilling();
      return;
    }
    if (window.currentSubSource === 'stripe') {
      showStripeManagedNotice();
      return;
    }
    try {
      await native('manageSubscriptions');
    } catch (err) {
      toast(err.message || 'Could not open subscription settings.', 'error');
      return;
    }
    // Changes made in Apple's sheet reach the backend as server
    // notifications; re-read the plan when the app is foregrounded again.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      refreshPlan();
    };
    document.addEventListener('visibilitychange', onVisible);
  }

  if (usesAppleIAP()) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => loadAppleProducts());
    else loadAppleProducts();
  }

  window.pocketCoachPayments = {
    getPlatform,
    usesAppleIAP,
    loadAppleProducts,
    applePrice,
    appleOffseasonPrice,
    appleOneTimePrice,
    appleTrialEligible,
    oneTimeProduct,
    foundingCoachProduct,
    hasAutoRenewingSubscription,
    purchase,
    purchaseOneTime,
    restore,
    manage,
    APPLE_PRODUCTS,
    APPLE_ONE_TIME_PRODUCTS,
  };
})();
