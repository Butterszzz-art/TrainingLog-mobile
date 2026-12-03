// Off-season offer (PAY2-10 D): when a Meet/Prep Pass ends, Pro annual at
// the off-season price for the first year (€59), then the standard annual
// price. The backend decides eligibility (traininglog-backend
// src/offseason.js) and sends it in GET /api/user/plan as
//   offers.offseason { eligible, endsAt }
// (window.currentOffers). This file never decides it on its own.
//
//   Web/Android  Pro annual + the server's coupon. The first-year price is
//                Stripe's Pro annual price minus the coupon
//                (paymentsConfig.stripe.coupons.offseason).
//   iOS          com.pocketcoach.app.pro.annual.offseason and its
//                introductory offer (src/js/payments.js).
// Anything missing (no coupon, no StoreKit product) → the normal Pro annual,
// with no card and no message.
//
// Home card: from passEnd − 7d to passEnd + 7d, dismissable, back at most
// once every 3 days. It sits inline on Home, so it never covers a logging
// screen.
(function (root) {
  'use strict';

  var DISMISS_KEY = 'pc.offseason.dismissedAt';
  var REAPPEAR_MS = 3 * 86400000;
  var CARD_ID = 'offseasonCard';

  function offerOf(offers) {
    var o = offers && offers.offseason;
    return o && typeof o === 'object' ? o : null;
  }

  // Pure: is the server's offer still open at `now`?
  function isOpen(offer, now) {
    if (!offer || offer.eligible !== true) return false;
    if (!offer.endsAt) return true;
    var end = new Date(offer.endsAt);
    return isNaN(end.getTime()) || (now || new Date()) <= end;
  }

  // Pure: should the Home card show? dismissedAt: ms or null.
  function cardDue(opts) {
    var o = opts || {};
    var now = o.now || new Date();
    if (!isOpen(o.offer, now)) return false;
    var d = Number(o.dismissedAt) || 0;
    return !d || now.getTime() - d >= REAPPEAR_MS;
  }

  // Pure: the web first-year price from Stripe's Pro annual price and the
  // coupon. null when either is missing or they don't match.
  //   price  { amount (minor units), currency }
  //   coupon { amountOff, percentOff, currency }
  function webFirstYear(price, coupon) {
    if (!price || typeof price.amount !== 'number' || !coupon) return null;
    var first = null;
    if (coupon.amountOff && String(coupon.currency || '').toLowerCase() === String(price.currency || '').toLowerCase()) {
      first = price.amount - coupon.amountOff;
    } else if (coupon.percentOff) {
      first = Math.round(price.amount * (100 - coupon.percentOff) / 100);
    }
    if (first == null || first <= 0 || first >= price.amount) return null;
    return { firstYear: first, standard: price.amount, currency: price.currency };
  }

  // Pure: the price object the upgrade sheet shows for Pro annual.
  // fmt(amountMinor, currency) → "€59".
  function webPrice(fy, fmt) {
    if (!fy) return null;
    var first = fmt(fy.firstYear, fy.currency);
    var std = fmt(fy.standard, fy.currency);
    return {
      headline: first, per: ' first year', note: 'Off-season price · then ' + std + '/yr',
      billed: first + ' for the first year, then ' + std + ' per year',
      renewal: std + ' per year after the first year',
      trial: '', offer: 'offseason', firstYearText: first,
    };
  }

  function cardText(firstYearText) {
    return 'Show’s done. Keep your data working in the off-season: Pro annual for '
      + firstYearText + ' (first year).';
  }

  /* ── Browser glue ─────────────────────────────────────────── */

  function current() {
    return offerOf(root && root.currentOffers);
  }

  function usesApple() {
    return !!(root && root.pocketCoachPayments && root.pocketCoachPayments.usesAppleIAP && root.pocketCoachPayments.usesAppleIAP());
  }

  function isEligible() {
    return isOpen(current(), new Date());
  }

  // The off-season price for Pro annual on this platform, or null (→ show
  // the normal Pro annual).
  function price() {
    if (!isEligible()) return null;
    if (usesApple()) {
      var pay = root.pocketCoachPayments;
      return pay && typeof pay.appleOffseasonPrice === 'function' ? pay.appleOffseasonPrice() : null;
    }
    var cfg = root.PaymentsConfig;
    var stripe = root.paymentsConfig && root.paymentsConfig.stripe;
    if (!cfg || !stripe || !stripe.enabled) return null;
    var fy = webFirstYear(cfg.stripePrice('pro-annual'), stripe.coupons && stripe.coupons.offseason);
    return webPrice(fy, cfg.formatMoney);
  }

  function readDismissed() {
    try { return Number(root.localStorage.getItem(DISMISS_KEY)) || 0; } catch (e) { return 0; }
  }

  function removeCard() {
    var el = root.document && root.document.getElementById(CARD_ID);
    if (el) el.remove();
  }

  function renderCard() {
    var doc = root && root.document;
    if (!doc) return;
    var home = doc.getElementById('homeTab');
    var p = price();
    if (!home || !p || !cardDue({ offer: current(), now: new Date(), dismissedAt: readDismissed() })) { removeCard(); return; }
    var el = doc.getElementById(CARD_ID);
    if (!el) {
      el = doc.createElement('section');
      el.id = CARD_ID;
      el.className = 'home-zone pod mx-pod offseason-card';
      el.setAttribute('aria-label', 'Off-season offer');
      var anchor = doc.getElementById('homeTodoZone');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
      else home.insertBefore(el, home.firstChild);
    }
    el.innerHTML = '<p class="offseason-text"></p>'
      + '<div class="offseason-actions">'
      + '<button type="button" class="mx-cta offseason-cta">See Pro annual</button>'
      + '<button type="button" class="offseason-dismiss" aria-label="Dismiss">×</button>'
      + '</div>';
    el.querySelector('.offseason-text').textContent = cardText(p.firstYearText || p.headline);
    el.querySelector('.offseason-cta').addEventListener('click', function () {
      if (typeof root.openUpgradeModal === 'function') root.openUpgradeModal('pro', { annual: true });
    });
    el.querySelector('.offseason-dismiss').addEventListener('click', function () {
      try { root.localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (e) { /* shows again next load */ }
      removeCard();
    });
  }

  var api = {
    isOpen: isOpen, cardDue: cardDue, webFirstYear: webFirstYear, webPrice: webPrice, cardText: cardText,
    isEligible: isEligible, price: price, renderCard: renderCard, REAPPEAR_MS: REAPPEAR_MS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) {
    root.PocketCoachOffseason = api;
    root.addEventListener('pc:plan-loaded', function () {
      // StoreKit and Stripe prices may still be loading: try again shortly.
      renderCard();
      setTimeout(renderCard, 2500);
    });
  }
})(typeof window !== 'undefined' ? window : null);
