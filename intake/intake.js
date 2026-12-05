import { downloadJson } from './utils.js?v=1';
import {
  maakLeegClient, initTagInputs, vulIntakeFormIn, leesIntakeForm, maakKrachtRij, renderApparatuurChecklist,
} from './intake-form.js?v=1';
import { TALEN, vertaal, apparatuurLabel } from './i18n.js?v=2';

// This page never talks to the coach dashboard directly: no client list, no
// calculations shown here, no localStorage key shared with coach.js. It only
// ever reads this one draft key, so nothing here can expose another client's
// data. The actual write goes through the Pocket Coach backend (same origin
// as coach.js talks to) rather than a separate Firebase project.
const SERVER_URL = 'https://us-central1-pocketcoach-280c4.cloudfunctions.net/api';
const DRAFT_KEY = 'pt-intake:client-draft:v1';
const TAAL_KEY = 'pt-intake:client-taal:v1';
// Stored with the lead as the record of which consent wording was agreed to;
// bump it when the consent text or the privacy policy's prospect section changes.
const CONSENT_VERSION = 'intake-2026-10-04';

let huidigClient = null;
let huidigeTaal = 'nl';
let huidigeStatusSleutel = 'status.bezig';
let laatsteBestandsnaam = '';
let conceptTimer = null;
// The coach's public brand when the page was opened with ?c=<slug> and that
// slug is live (GET /api/brand/:slug); null for the normal intake.
let merk = null;

function toonView(naam) {
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  document.getElementById(`view-${naam}`).classList.add('active');
}

function bestandsnaamVoor(client) {
  const naam = (client.intake.persoonsgegevens.naam || 'intake').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return `${naam}-intake.json`;
}

function slaConceptOp() {
  try {
    huidigClient.intake = leesIntakeForm();
    localStorage.setItem(DRAFT_KEY, JSON.stringify(huidigClient));
  } catch {
    // Form not in a readable state yet (e.g. mid-edit) — skip this autosave tick.
  }
}

// ---------- Taal (i18n) ----------

function bepaalStartTaal() {
  const opgeslagen = localStorage.getItem(TAAL_KEY);
  if (opgeslagen && TALEN.includes(opgeslagen)) return opgeslagen;
  const browserTaal = (navigator.language || 'nl').slice(0, 2).toLowerCase();
  return TALEN.includes(browserTaal) ? browserTaal : 'nl';
}

function herrenderApparatuur() {
  const geselecteerd = [...document.querySelectorAll('#apparatuur-checklist input:checked')].map((i) => i.value);
  renderApparatuurChecklist(geselecteerd, (key) => apparatuurLabel(huidigeTaal, key));
}

function pasVertalingToe(taal) {
  huidigeTaal = taal;
  document.documentElement.lang = taal;
  document.title = vertaal(taal, 'meta.title');

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = vertaal(taal, el.dataset.i18n);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const tekst = vertaal(taal, el.dataset.i18nPlaceholder);
    if (el.classList.contains('tag-input')) {
      el.dataset.placeholder = tekst;
      el.setTags?.(el.getTags?.() ?? []);
    } else {
      el.placeholder = tekst;
    }
  });

  herrenderApparatuur();

  if (merk) pasMerkTekstToe(taal);

  // The generic loop above just reset the status line to its default
  // ("saving...") text — restore whatever it actually says right now.
  document.getElementById('verzend-status').textContent = vertaal(taal, huidigeStatusSleutel);

  document.getElementById('taal-keuze').value = taal;
  localStorage.setItem(TAAL_KEY, taal);
}

// ---------- Coach brand (intake/?c=<slug>) ----------

const HEX = /^#[0-9a-f]{6}$/i;

async function laadMerk() {
  const slug = (new URLSearchParams(location.search).get('c') || '').trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 40) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${SERVER_URL}/api/brand/${encodeURIComponent(slug)}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const b = data && data.brand;
    if (!b || typeof b.displayName !== 'string' || !b.displayName.trim() || !HEX.test(b.accentColor || '')) return null;
    return { ...b, slug };
  } catch {
    return null;
  }
}

// "#e85d75" → a darker shade for --accent-dim.
function donkerder(hex, factor = 0.62) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * factor).toString(16).padStart(2, '0'));
  return `#${c.join('')}`;
}

function initialen(naam) {
  const woorden = naam.trim().split(/\s+/);
  return ((woorden[0] || '?')[0] + (woorden[1] ? woorden[1][0] : '')).toUpperCase();
}

function pasMerkToe() {
  const root = document.documentElement;
  root.style.setProperty('--accent', merk.accentColor);
  root.style.setProperty('--accent-dim', donkerder(merk.accentColor));
  const mark = document.querySelector('.app-header__mark');
  mark.textContent = initialen(merk.displayName);
  if (merk.logoPath && /^\/api\/brand\/logo\//.test(merk.logoPath)) {
    const img = document.createElement('img');
    img.className = 'app-header__logo';
    img.alt = '';
    img.src = SERVER_URL + merk.logoPath;
    img.addEventListener('load', () => { mark.replaceWith(img); }, { once: true });
  }
  const welkom = document.getElementById('merk-welkom');
  welkom.textContent = merk.welcomeText || '';
  welkom.hidden = !merk.welcomeText;
  document.getElementById('merk-powered').hidden = false;
  // No coach email here, so the mailto backup would go to the wrong person.
  document.getElementById('btn-mail-backup').hidden = true;
}

function pasMerkTekstToe(taal) {
  const coach = merk.displayName;
  document.title = `${vertaal(taal, 'header.brand')} — ${coach}`;
  document.getElementById('form-intro').textContent = vertaal(taal, 'merk.intro').replaceAll('{coach}', coach);
  document.getElementById('bedankt-hint').textContent = vertaal(taal, 'merk.hint').replaceAll('{coach}', coach);
}

// Independent of the backend write entirely — a real client submission could
// in principle report success but the write silently fail server-side, so
// this always-visible mailto link gives a second channel that doesn't depend
// on the network round-trip at all.
function mailtoLink(client, bestandsnaam) {
  const onderwerp = `${vertaal(huidigeTaal, 'header.brand')} — ${client.naam || 'Naamloos'}`;
  const body = vertaal(huidigeTaal, 'mailto.body')
    .replace('{bestand}', bestandsnaam)
    .replace('{naam}', client.naam || '');
  return `mailto:armanbahali@pocketcoachcoms.org?subject=${encodeURIComponent(onderwerp)}&body=${encodeURIComponent(body)}`;
}

function zetVerzendStatus(sleutel, variant) {
  huidigeStatusSleutel = sleutel;
  const el = document.getElementById('verzend-status');
  el.textContent = vertaal(huidigeTaal, sleutel);
  el.className = `verzend-status verzend-status--${variant}`;
}

async function verstuur() {
  huidigClient.intake = leesIntakeForm();
  huidigClient.naam = huidigClient.intake.persoonsgegevens.naam;
  laatsteBestandsnaam = bestandsnaamVoor(huidigClient);

  downloadJson(laatsteBestandsnaam, { client: huidigClient });
  localStorage.removeItem(DRAFT_KEY);

  document.getElementById('bedankt-naam').textContent = huidigClient.naam || 'daar';
  document.getElementById('bedankt-bestandsnaam').textContent = laatsteBestandsnaam;
  document.getElementById('btn-mail-backup').href = mailtoLink(huidigClient, laatsteBestandsnaam);
  zetVerzendStatus('status.bezig', 'bezig');
  toonView('bedankt');

  try {
    const res = await fetch(SERVER_URL + '/api/intake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intake: huidigClient.intake,
        consents: {
          healthData: document.getElementById('f-toestemming-gezondheid').checked,
          version: CONSENT_VERSION,
        },
        // Sends the lead to this coach (only when their brand is showing).
        ...(merk ? { brand: merk.slug } : {}),
      }),
    });
    const data = await res.json();
    if (merk && res.status === 404 && data?.error?.code === 'intake.brand_not_found') {
      zetVerzendStatus('merk.verlopen', 'fout');
      return;
    }
    if (!res.ok || !data.success) throw new Error(data?.error?.message || 'Request failed');
    zetVerzendStatus('status.ok', 'ok');
  } catch {
    zetVerzendStatus('status.fout', 'fout');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  pasVertalingToe(bepaalStartTaal());
  if (document.documentElement.classList.contains('merk-laden')) {
    laadMerk().then((gevonden) => {
      merk = gevonden;
      if (merk) { pasMerkToe(); pasVertalingToe(huidigeTaal); }
      // Unknown slug: the normal intake, as if there were no ?c=.
      document.documentElement.classList.remove('merk-laden');
    });
  }
  initTagInputs();

  const opgeslagenConcept = localStorage.getItem(DRAFT_KEY);
  if (opgeslagenConcept) {
    try {
      const concept = JSON.parse(opgeslagenConcept);
      if (concept?.intake && confirm(vertaal(huidigeTaal, 'confirm.eerderFormulier'))) {
        huidigClient = concept;
      }
    } catch {
      // Corrupt draft — ignore and start fresh below.
    }
  }
  if (!huidigClient) huidigClient = maakLeegClient();
  vulIntakeFormIn(huidigClient, (key) => apparatuurLabel(huidigeTaal, key));

  document.getElementById('taal-keuze').addEventListener('change', (e) => {
    pasVertalingToe(e.target.value);
  });

  document.getElementById('intake-form').addEventListener('submit', (e) => {
    e.preventDefault();
    verstuur();
  });

  document.getElementById('intake-form').addEventListener('input', () => {
    clearTimeout(conceptTimer);
    conceptTimer = setTimeout(slaConceptOp, 500);
  });

  document.getElementById('btn-kracht-rij-toevoegen').addEventListener('click', () => {
    document.getElementById('kracht-tbody').appendChild(maakKrachtRij({ oefening: '', kg: 0, herhalingen: 0, sets: 0 }));
  });

  document.getElementById('btn-opnieuw-downloaden').addEventListener('click', () => {
    downloadJson(laatsteBestandsnaam, { client: huidigClient });
  });

  document.getElementById('btn-nieuw-formulier').addEventListener('click', () => {
    localStorage.removeItem(DRAFT_KEY);
    huidigClient = maakLeegClient();
    vulIntakeFormIn(huidigClient, (key) => apparatuurLabel(huidigeTaal, key));
    toonView('form');
  });
});
