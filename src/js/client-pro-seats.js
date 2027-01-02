// Client Pro seats on the coach dashboard (PAY2-10 A). The backend
// (traininglog-backend src/clientPro.js) gives each coach a number of
// Client Pro seats (10 on Coach; unlimited on Coach Business). Clients
// without a seat stay linked with "Client" access: everything the coach
// assigns plus all Free features, no Pro AI.
//
// Roster (GET /api/coach/clients) sends clientProSeats { used, limit }
// (limit null = unlimited) and, per client, clientPro:
//   'active' (Pro from the coach), 'own_pro' (pays for Pro themselves),
//   'client', 'paused_inactive', 'off'.
// POST /api/coach/clients/:id/client-pro { enabled } gives or takes back a
// seat; at the limit it answers { granted: false, reason: 'seat_limit' }.
(function (root) {
  'use strict';

  // Pure: the roster badge text for a client ('' for pending invites and
  // clients without an account yet).
  function badgeLabel(client) {
    var c = client || {};
    if (c.status === 'pending' || c.status === 'managed') return '';
    if (c.clientPro === 'active') return 'Pro (from coach)';
    if (c.clientPro === 'own_pro') return 'Pro (own plan)';
    return 'Client';
  }

  function isUnlimited(seats) {
    return !!seats && seats.limit == null;
  }

  // Pure: "Client Pro seats: 7 / 10" (or "… 7 · unlimited").
  function meterText(seats) {
    if (!seats || typeof seats.used !== 'number') return '';
    if (isUnlimited(seats)) return 'Client Pro seats: ' + seats.used + ' · unlimited';
    return 'Client Pro seats: ' + seats.used + ' / ' + seats.limit;
  }

  function atLimit(seats) {
    return !!seats && !isUnlimited(seats) && seats.used >= seats.limit;
  }

  function fullText(seats) {
    var n = seats && seats.limit != null ? seats.limit : 10;
    return 'All ' + n + ' Client Pro seats in use. Your clients still get everything you assign. '
      + 'Coach Business (unlimited seats) is coming.';
  }

  // Pure: the Client Pro toggle for one client.
  //   { show, checked, disabled, note, waitlist }
  // A client who already has a seat can always switch it off; a client who
  // pays for Pro themselves doesn't use a seat, so the limit doesn't apply.
  function toggleState(client, seats) {
    var c = client || {};
    if (c.status === 'pending' || c.status === 'managed') return { show: false };
    var has = c.clientPro === 'active' || c.clientPro === 'paused_inactive';
    var own = c.clientPro === 'own_pro';
    var full = atLimit(seats) && !has && !own;
    return {
      show: true,
      checked: has,
      disabled: full,
      note: full ? fullText(seats)
        : own ? 'Pays for Pro themselves, so they don’t use a seat.'
        : c.clientPro === 'paused_inactive' ? 'Pro paused, no activity in 30 days. It comes back when you next coach them.'
        : '',
      waitlist: full,
    };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  // The toggle card for a client file. onclick handlers are global functions
  // in coach/coach.js (toggleClientPro, joinBusinessWaitlist).
  function toggleHtml(client, seats) {
    var t = toggleState(client, seats);
    if (!t.show) return '';
    var id = esc(client.id);
    return '<div class="d-card cp-seat-card">'
      + '<label class="cp-seat-toggle"><input type="checkbox" ' + (t.checked ? 'checked ' : '')
      + (t.disabled ? 'disabled aria-disabled="true" ' : '')
      + 'onchange="toggleClientPro(\'' + id + '\', this.checked, this)"> '
      + '<span><strong>Include Pro</strong> <span class="cp-seat-badge">' + esc(badgeLabel(client)) + '</span></span></label>'
      + (seats ? '<div class="cp-seat-meter-inline">' + esc(meterText(seats)) + '</div>' : '')
      + (t.note ? '<p class="cp-seat-note">' + esc(t.note)
        + (t.waitlist ? ' <button type="button" class="cp-waitlist-link" onclick="joinBusinessWaitlist(this)">Join the waitlist</button>' : '')
        + '</p>' : '')
      + '</div>';
  }

  var api = {
    badgeLabel: badgeLabel, meterText: meterText, atLimit: atLimit, fullText: fullText,
    toggleState: toggleState, toggleHtml: toggleHtml,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ClientProSeats = api;
})(typeof window !== 'undefined' ? window : null);
