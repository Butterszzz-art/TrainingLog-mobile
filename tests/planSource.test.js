const { describePlanSource } = require('../src/js/plan-source');

const NOW = '2026-10-29T12:00:00Z';
const d = (opts) => describePlanSource({ now: NOW, locale: 'en-GB', ...opts });

describe('describePlanSource', () => {
  test('free account', () => {
    expect(d({ plan: 'free' })).toEqual({ status: 'No active subscription', isSubscription: false });
  });

  test('subscriptions keep their old wording (and old servers with no source)', () => {
    expect(d({ plan: 'pro', source: 'stripe_sub', subStatus: 'active' }).status).toBe('Active subscription');
    expect(d({ plan: 'pro', source: 'apple_sub', subStatus: 'trialing' }).status).toBe('Free trial active');
    expect(d({ plan: 'coach', source: 'stripe_sub', subStatus: 'past_due' }).status).toBe('Payment issue');
    expect(d({ plan: 'pro', source: null, subStatus: 'active' })).toEqual({ status: 'Active subscription', isSubscription: true });
  });

  test('passes show the end date, with the year', () => {
    expect(d({ plan: 'pro', source: 'prep_pass', expiresAt: '2027-02-14T00:00:00Z' }))
      .toEqual({ status: 'Pro (Prep Pass) until 14 Feb 2027', isSubscription: false });
    expect(d({ plan: 'pro', source: 'meet_pass', expiresAt: '2026-12-24T00:00:00Z' }).status).toBe('Pro (Meet Pass) until 24 Dec 2026');
    // Stacked passes: the end of all pass time.
    expect(d({ plan: 'pro', source: 'meet_pass', expiresAt: '2026-12-24T00:00:00Z', passUntil: '2027-02-18T00:00:00Z' }).status)
      .toBe('Pro (Meet Pass) until 18 Feb 2027');
  });

  test('Founding Coach subscription', () => {
    expect(d({ plan: 'coach', source: 'apple_sub', subStatus: 'active', founding: true }))
      .toEqual({ status: 'Coach (Founding) (renews monthly)', isSubscription: true });
    expect(d({ plan: 'coach', source: 'stripe_sub', subStatus: 'past_due', founding: true }).status).toBe('Payment issue');
  });

  test('trials count days left', () => {
    expect(d({ plan: 'pro', source: 'reverse_trial', expiresAt: '2026-11-07T12:00:00Z' }).status).toBe('Pro trial, 9 days left');
    expect(d({ plan: 'pro', source: 'moment_trial', expiresAt: '2026-10-30T06:00:00Z' }).status).toBe('Pro trial, 1 day left');
  });

  test('lifetime, referral, coach client', () => {
    expect(d({ plan: 'pro', source: 'founder_lifetime' }).status).toBe('Pro (Lifetime)');
    expect(d({ plan: 'pro', source: 'referral', expiresAt: '2026-11-05T00:00:00Z' }).status).toBe('Pro from referrals, until 5 Nov');
    expect(d({ plan: 'pro', source: 'coach_client' }).status).toBe('Pro, included by your coach');
  });

  test('coach code names the coach', () => {
    expect(d({ plan: 'pro', source: 'coach_code', coachUsername: 'gael' }).status).toBe('Included by @gael');
    expect(d({ plan: 'pro', source: 'coach_code' }).status).toBe('Pro, included by your coach');
  });

  test('admin access', () => {
    expect(d({ plan: 'coach', source: 'admin' })).toEqual({ status: 'Coach (admin access)', isSubscription: false });
  });

  test('a bad date is ignored rather than shown as "Invalid Date"', () => {
    expect(d({ plan: 'pro', source: 'prep_pass', expiresAt: 'nope' }).status).toBe('Pro (Prep Pass)');
  });
});
