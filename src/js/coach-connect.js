/* =============================================================
   COACH CONNECT — a client joins the file their coach already made
   The coach can set someone up before they have an account
   (coach/managed-clients.js) and sends them
     https://pocketcoachcoms.org/invite/?client=CODE
   app-links.js keeps the code through sign-up and login. Once signed
   in, this asks "Connect to your coach?" and then moves everything to
   this account (backend src/managedClients.js):
     GET  /api/client/connect/:code   who is behind the code
     POST /api/client/connect         connect
   Nothing is linked before the client says yes. Works the same on
   iPhone: like accepting a coach's invite, there is no code to type.
   ============================================================= */
(function (root) {
  'use strict';

  async function api(method, path, body) {
    const res = await fetch(String(root.SERVER_URL || '').replace(/\/$/, '') + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(typeof root.getAuthHeaders === 'function' ? root.getAuthHeaders() : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.success === false) {
      const err = new Error((data && data.error && data.error.message) || 'Could not connect you to your coach. Try again.');
      err.status = res.status;
      // Used, replaced or someone's own code: asking again won't help.
      err.final = res.status === 404 || res.status === 422;
      throw err;
    }
    return data;
  }

  function toast(msg, kind) {
    const t = root.nativeToast || root.showToast;
    if (typeof t === 'function') t(msg, kind);
  }

  async function finish(code) {
    const data = await api('POST', '/api/client/connect', { code });
    await afterConnect();
    return data;
  }

  // The new coach, their plan and (if they gave a seat) Pro show right away.
  async function afterConnect() {
    if (typeof root.loadUserPlan === 'function') await Promise.resolve(root.loadUserPlan()).catch(() => {});
    if (typeof root.refreshYourCoachAfterLink === 'function') await root.refreshYourCoachAfterLink().catch(() => {});
    root.document.dispatchEvent(new root.CustomEvent('tl:habit-changed'));
  }

  let asking = false;
  // Called at start, after every sign-in and when a link opens the app.
  async function offer() {
    const links = root.AppLinks;
    const code = links && links.pendingClient ? links.pendingClient() : '';
    if (!code || asking || !root.localStorage.getItem('token')) return;
    asking = true;
    try {
      const found = await api('GET', '/api/client/connect/' + encodeURIComponent(code));
      if (found.own) {
        links.clearClient();
        toast('This link is for your client. Send it to them.');
        return;
      }
      const coach = '@' + found.coachUsername;
      const yes = await root.showConfirm(
        `Connect with ${coach}? They already set up your coaching${found.name ? ` as “${found.name}”` : ''}. It moves to your account, and they'll see your check-ins, bodyweight and weekly workout counts. You can change that, or leave, in Settings › Your Coach.`,
        { confirmText: 'Connect', cancelText: 'Not now' });
      if (!yes) {
        links.clearClient();
        toast('Not connected. Open the link from your coach again whenever you want to.');
        return;
      }
      await finish(code);
      links.clearClient();
      toast(`You're connected with ${coach}.`, 'success');
      const onboarding = root.document.querySelector('#onboardingOverlay:not([hidden])');
      if (!onboarding && typeof root.openYourCoach === 'function') root.openYourCoach();
    } catch (err) {
      if (err.final) links.clearClient();
      // Offline or a server hiccup: the code is kept and asked again next time.
      toast(err.status ? err.message : 'Could not reach your coach\'s setup. It\'s tried again when you next open the app.', 'error');
    } finally {
      asking = false;
    }
  }

  root.offerCoachConnect = offer;
  // Already signed in when the app starts: no sign-in step runs then.
  if (root.document && typeof root.document.addEventListener === 'function') {
    if (root.document.readyState === 'complete') offer();
    else root.addEventListener('load', () => offer());
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { offer };
})(typeof window !== 'undefined' ? window : globalThis);
