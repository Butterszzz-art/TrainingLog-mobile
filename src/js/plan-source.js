// Plain-words description of where a user's plan comes from, for the
// Subscription panel: "Pro (Meet Pass) until 12 Feb 2027", "Pro (Lifetime)",
// "Coach (Founding) (renews monthly)", "Pro trial, 9 days left". Source values come from GET /api/user/plan
// (planSource / planExpiresAt) — see src/entitlements.js in the backend.
(function (root) {
  'use strict';

  var SUBSCRIPTION_SOURCES = { stripe_sub: true, apple_sub: true };

  function formatDay(date, locale, withYear) {
    try {
      var o = { day: 'numeric', month: 'short' };
      if (withYear) o.year = 'numeric';
      return date.toLocaleDateString(locale || undefined, o);
    } catch (e) {
      return date.toISOString().slice(0, 10);
    }
  }

  function daysLeft(expires, now) {
    return Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / 86400000));
  }

  // opts: { plan, source, expiresAt (ISO|null), subStatus, founding?,
  //         billing?, passUntil?, coachName?, coachUsername?, now?, locale? }
  // founding: the subscription is Founding Coach. passUntil: the end of all
  // the user's pass time (stacked passes included), shown for passes.
  // Returns { status: string, isSubscription: boolean }.
  function describePlanSource(opts) {
    var o = opts || {};
    var plan = o.plan || 'free';
    var now = o.now ? new Date(o.now) : new Date();
    var expires = o.expiresAt ? new Date(o.expiresAt) : null;
    if (expires && isNaN(expires.getTime())) expires = null;
    var name = plan === 'coach' ? 'Coach' : 'Pro';
    var until = expires ? ', until ' + formatDay(expires, o.locale) : '';
    var source = o.source || null;

    if (plan === 'free') {
      return { status: 'No active subscription', isSubscription: false };
    }
    if (!source || SUBSCRIPTION_SOURCES[source]) {
      var s = o.subStatus || 'none';
      if (o.founding && plan === 'coach' && s === 'active') {
        return { status: 'Coach (Founding) (renews ' + (o.billing === 'annual' ? 'yearly' : 'monthly') + ')', isSubscription: true };
      }
      var text = s === 'trialing' ? 'Free trial active'
        : s === 'past_due' ? 'Payment issue'
        : 'Active subscription';
      return { status: text, isSubscription: true };
    }
    var passEnd = o.passUntil ? new Date(o.passUntil) : null;
    if (!passEnd || isNaN(passEnd.getTime()) || (expires && passEnd < expires)) passEnd = expires;
    var passUntil = passEnd ? ' until ' + formatDay(passEnd, o.locale, true) : '';
    switch (source) {
      case 'prep_pass': return { status: name + ' (Prep Pass)' + passUntil, isSubscription: false };
      case 'meet_pass': return { status: name + ' (Meet Pass)' + passUntil, isSubscription: false };
      case 'founder_lifetime': return { status: 'Pro (Lifetime)', isSubscription: false };
      case 'reverse_trial':
      case 'moment_trial': {
        if (!expires) return { status: name + ' trial', isSubscription: false };
        var n = daysLeft(expires, now);
        return { status: name + ' trial, ' + n + (n === 1 ? ' day' : ' days') + ' left', isSubscription: false };
      }
      case 'referral': return { status: name + ' from referrals' + until, isSubscription: false };
      case 'coach_client':
        return { status: name + ', included by your coach' + (o.coachName ? ' ' + o.coachName : ''), isSubscription: false };
      // Pro from a coach's code (src/js/coach-code.js).
      case 'coach_code':
        return { status: o.coachUsername ? 'Included by @' + o.coachUsername : name + ', included by your coach', isSubscription: false };
      // Admin accounts (ADMIN_USERNAMES on the server) get Coach without paying.
      case 'admin': return { status: name + ' (admin access)', isSubscription: false };
      default: return { status: name + until, isSubscription: false };
    }
  }

  var api = { describePlanSource: describePlanSource };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PlanSource = api;
})(typeof window !== 'undefined' ? window : null);
