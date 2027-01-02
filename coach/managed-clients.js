/* Clients without an account yet (backend: src/managedClients.js).
 *
 * The coach adds someone by name and works on them like on any client:
 * program, macros, plans, notes, photos, groups. Their roster row has
 * status 'managed' and a one-time connect code. When they make an account
 * and open the connect link (or enter the code), everything moves to that
 * account and the row turns into a normal active client.
 *
 * Their name is free text, not a username, so it never goes into
 * data-avatar-user (that would show a stranger's photo): use avatarAttr().
 *
 * Uses coach.js globals: coachJson, escapeHtml, _clients, _leads,
 * loadClients, selectClient, renderDetailHeader, renderOverview,
 * sendCoachInvite. */

const isManaged = c => !!c && c.status === 'managed';
const firstNameOf = c => String(c?.clientName || 'They').split(' ')[0];

// The avatar photo belongs to a username; a managed client has none.
function avatarAttr(c) {
  return isManaged(c) ? '' : ' data-avatar-user="' + escapeHtml(c.clientName || '') + '"';
}

// Why this client got no notification (delivery 'not_linked').
function notReachedText(c) {
  return isManaged(c) ? firstNameOf(c) + ' gets it once they connect their account.'
    : 'Their invite is still pending; they get it when they accept.';
}

// What the coach sends the client, next to copying just the link.
function connectMessage(c) {
  return 'Hi ' + firstNameOf(c) + ', your coaching is ready in Pocket Coach. Open this link, make your account and tap Connect:\n'
    + c.connectUrl + '\nInstalling the app first? Open the link again on your phone afterwards.';
}

// On top of the client file until they connect.
function connectCard(c) {
  if (!isManaged(c)) return '';
  const first = escapeHtml(firstNameOf(c));
  return '<div class="d-card mc-card"><div class="d-card-title">Not connected yet</div>'
    + '<p class="ws-empty-note">' + first + ' doesn\'t have an account linked to this file. Set everything up now; it all moves to their account when they open this link and tap Connect.</p>'
    + '<div class="mc-link"><span class="mc-code">' + escapeHtml(c.connectCode || '') + '</span><span class="mc-url">' + escapeHtml(c.connectUrl || '') + '</span></div>'
    + '<div class="ca-actions">'
    + '<button class="bulk-action-btn" onclick="copyConnect(\'message\')">Copy message for ' + first + '</button>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="copyConnect(\'link\')">Copy link</button>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="showInviteModal({ editId: _selectedClientId })">Edit name or email</button>'
    + '<button class="bulk-action-btn bulk-action-btn--ghost" onclick="newConnectCode()">New code</button>'
    + '</div><span class="ci-compose-status" id="mcStatus" role="status">The code works once, for one account.</span></div>';
}

function mcSay(text, isError) {
  const el = document.getElementById('mcStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-error', !!isError);
}

async function copyConnect(what) {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (!isManaged(c)) return;
  const text = what === 'link' ? c.connectUrl : connectMessage(c);
  try {
    await navigator.clipboard.writeText(text);
    mcSay(what === 'link' ? 'Link copied.' : 'Message copied. Send it to ' + firstNameOf(c) + ' by text or email.');
  } catch {
    prompt('Copy this:', text);
  }
}

async function newConnectCode() {
  const c = _clients.find(x => x.id === _selectedClientId);
  if (!isManaged(c) || !confirm('Make a new code for ' + c.clientName + '? The link and code you sent before stop working.')) return;
  try {
    const data = await coachJson('/api/coach/managed-clients/' + encodeURIComponent(c.id) + '/code', { method: 'POST' });
    Object.assign(c, data.client);
    if (_selectedClientId === c.id) renderOverview(c);
    mcSay('New code ready. Send ' + firstNameOf(c) + ' the new link.');
  } catch (err) {
    mcSay(mcError(err), true);
  }
}

const mcError = err => (err.message === 'Failed to fetch' ? 'Connection error. Try again.' : err.message);

// Add a client (with or without an account), or edit a managed one.
//   { leadId }  from a prospect: name and email filled in, prospect converted
//   { editId }  change the name or email of a client without an account
function showInviteModal({ leadId = '', editId = '' } = {}) {
  const lead = leadId ? _leads.find(l => l.id === leadId) : null;
  const edit = editId ? _clients.find(c => c.id === editId) : null;
  const person = lead?.intake?.persoonsgegevens || {};
  const name = edit ? edit.clientName : lead?.naam || person.naam || '';
  const email = edit ? edit.email : person.email || '';
  document.getElementById('inviteOverlay')?.remove();
  const box = document.createElement('div');
  box.id = 'inviteOverlay';
  box.className = 'ci-add-overlay';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'inviteTitle');
  box.innerHTML = '<form class="ci-add-dialog" novalidate>'
    + '<h3 id="inviteTitle">' + (edit ? 'Edit ' + escapeHtml(edit.clientName) : 'Add a client') + '</h3>'
    + (edit || lead ? '' : '<div class="sidebar-filters mc-choice" role="group" aria-label="Do they have an account?">'
      + '<button type="button" class="filter-tab active" data-mc-mode="new" aria-pressed="true">No account yet</button>'
      + '<button type="button" class="filter-tab" data-mc-mode="invite" aria-pressed="false">Has an account</button></div>')
    + '<div data-mc-panel="new">'
    + (edit ? '' : '<p class="ws-empty-note">Start coaching right away. You get a link for them; when they open it and make an account, everything you set up moves there.</p>')
    + '<label class="ci-settings-label" for="mcName">Name</label>'
    + '<input id="mcName" class="coach-input" maxlength="60" autocomplete="off" value="' + escapeHtml(name) + '">'
    + '<label class="ci-settings-label" for="mcEmail">Email (optional, only you see it)</label>'
    + '<input id="mcEmail" class="coach-input" type="email" maxlength="200" autocomplete="off" value="' + escapeHtml(email || '') + '"></div>'
    + '<div data-mc-panel="invite" hidden>'
    + '<p class="ws-empty-note">They get an invite in the app under Settings → Your Coach. You can start once they accept.</p>'
    + '<label class="ci-settings-label" for="inviteClientUsername">Their Pocket Coach username</label>'
    + '<input id="inviteClientUsername" class="coach-input" autocomplete="off" autocapitalize="none" spellcheck="false"></div>'
    + '<div class="ci-compose-row"><span class="ci-compose-status is-error" id="inviteModalError" role="alert"></span>'
    + '<button type="button" class="bulk-action-btn bulk-action-btn--ghost" data-mc-cancel>Cancel</button>'
    + '<button type="submit" class="bulk-action-btn" id="inviteModalSendBtn">' + (edit ? 'Save' : 'Create client') + '</button></div></form>';
  document.body.appendChild(box);

  let mode = 'new';
  const btn = box.querySelector('#inviteModalSendBtn');
  const error = text => { box.querySelector('#inviteModalError').textContent = text || ''; };
  const field = id => box.querySelector('#' + id);
  const setMode = next => {
    mode = next;
    error('');
    box.querySelectorAll('[data-mc-panel]').forEach(p => { p.hidden = p.dataset.mcPanel !== mode; });
    box.querySelectorAll('[data-mc-mode]').forEach(b => {
      b.classList.toggle('active', b.dataset.mcMode === mode);
      b.setAttribute('aria-pressed', String(b.dataset.mcMode === mode));
    });
    btn.textContent = mode === 'new' ? 'Create client' : 'Send invite';
    field(mode === 'new' ? 'mcName' : 'inviteClientUsername').focus();
  };
  box.addEventListener('click', e => {
    if (e.target === box || e.target.closest('[data-mc-cancel]')) { box.remove(); return; }
    const tab = e.target.closest('[data-mc-mode]');
    if (tab) setMode(tab.dataset.mcMode);
  });
  box.addEventListener('keydown', e => { if (e.key === 'Escape') box.remove(); });
  box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    error('');
    if (mode === 'invite') { sendCoachInvite(); return; }
    const body = { name: field('mcName').value.trim(), email: field('mcEmail').value.trim() };
    if (!body.name) { error('Enter their name.'); field('mcName').focus(); return; }
    btn.disabled = true;
    try {
      if (edit) {
        const data = await coachJson('/api/coach/managed-clients/' + encodeURIComponent(edit.id), { method: 'PATCH', body: JSON.stringify(body) });
        Object.assign(edit, data.client);
        box.remove();
        renderClientList();
        if (_selectedClientId === edit.id) { renderDetailHeader(edit); renderOverview(edit); }
        return;
      }
      if (leadId) body.leadId = leadId;
      const data = await coachJson('/api/coach/managed-clients', { method: 'POST', body: JSON.stringify(body) });
      box.remove();
      if (lead) { lead.status = 'converted'; renderLeadList(); }
      await loadClients();
      selectClient(data.client.id);
    } catch (err) {
      error(mcError(err));
      btn.disabled = false;
    }
  });
  field('mcName').focus();
}
