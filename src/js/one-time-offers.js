// iOS paywall copy for the one-time App Store products (STORE-6): Meet Pass,
// Prep Pass, Founder Lifetime, and the Founding Coach line on the Coach card.
// Guideline 3.1.2: say plainly what the user gets. Prices are StoreKit's
// localized strings only (src/js/payments.js), never hardcoded here.
(function (root) {
  'use strict';

  var WEEK_MS = 7 * 86400000;
  var OFFERS = {
    'meet-pass': { name: 'Meet Pass', weeks: 8 },
    'prep-pass': { name: 'Prep Pass', weeks: 16 },
    lifetime: { name: 'Founder Lifetime' },
  };
  var FOUNDING_LINE = 'Founding price, locked in while you stay subscribed · limited to 50 coaches';

  function formatDate(date, locale) {
    try {
      return date.toLocaleDateString(locale || undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return date.toISOString().slice(0, 10);
    }
  }

  // Pure: when Pro would run to after buying a pass. A new pass starts when
  // the user's current pass time ends (the backend computes the same).
  // passUntil: ISO or null.
  function passRunsTo(offerId, passUntil, now) {
    var o = OFFERS[offerId];
    if (!o || !o.weeks) return null;
    var start = now || new Date();
    var end = passUntil ? new Date(passUntil) : null;
    if (end && !isNaN(end.getTime()) && end > start) start = end;
    return new Date(start.getTime() + o.weeks * WEEK_MS);
  }

  // Pure: the copy for one offer. priceString: StoreKit's localized price.
  // opts: { passUntil, now, locale }. Returns { name, line, note } or null.
  function copyFor(offerId, priceString, opts) {
    var o = OFFERS[offerId];
    if (!o || !priceString) return null;
    var p = opts || {};
    if (offerId === 'lifetime') {
      return { name: o.name, line: priceString + ' · one-time · Pro forever · Founder edition: limited to 100', note: '' };
    }
    var note = '';
    var now = p.now || new Date();
    var current = p.passUntil ? new Date(p.passUntil) : null;
    if (current && !isNaN(current.getTime()) && current > now) {
      note = 'You already have pass time. After buying, Pro runs to ' + formatDate(passRunsTo(offerId, p.passUntil, now), p.locale) + '.';
    }
    return {
      name: o.name,
      line: priceString + ' · one-time · Pro for ' + o.weeks + ' weeks · does not renew',
      note: note,
    };
  }

  var api = { copyFor: copyFor, passRunsTo: passRunsTo, OFFERS: OFFERS, FOUNDING_LINE: FOUNDING_LINE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.OneTimeOffers = api;
})(typeof window !== 'undefined' ? window : null);
