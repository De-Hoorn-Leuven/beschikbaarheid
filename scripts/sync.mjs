// Haalt events op uit MICE Operations (ENKEL LEZEN) en maakt:
//   _site/data/beschikbaarheid.json  -> openbaar: per zaal, per datum, per dagdeel enkel vrij / optie / bezet
//   _site/data/beheer.enc.json       -> versleuteld met het beheerwachtwoord: verlopen opties en aandachtspunten
//
// Dit script doet uitsluitend GET-verzoeken naar MICE. Er wordt nooit iets aangemaakt, gewijzigd of verwijderd.
//
// Omgevingsvariabelen:
//   MICE_API_KEY        (verplicht, tenzij MICE_MOCK_FILE)  API-sleutel uit MICE (Beheer > Integraties > API keys)
//   BEHEER_WACHTWOORD   (verplicht)                         wachtwoord voor de beheerpagina
//   MICE_MOCK_FILE      (optioneel)                         JSON-bestand met testevents i.p.v. de echte API
//   VANDAAG             (optioneel)                         YYYY-MM-DD, enkel om te testen

import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { webcrypto as crypto } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.miceoperations.com/api/v1';
const cfg = JSON.parse(await readFile(path.join(ROOT, 'config.json'), 'utf8'));
const TZ = cfg.tijdzone;

// ---------- tijd: alles rekenen in "lokale wandklok-minuten" (Brussel) ----------
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function lokaal(date) {
  const p = Object.fromEntries(fmt.formatToParts(date).map(x => [x.type, x.value]));
  return { d: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
// minuten sinds 1970 op de lokale wandklok (zomertijd maakt hier niet uit: we vergelijken wandkloktijden)
const dagMin = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 60000;
const hmMin = hm => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);
const wand = (d, hm) => dagMin(d) + hmMin(hm);
const dagStr = m => new Date(m * 60000).toISOString().slice(0, 10);
const uur = m => { const r = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`; };
const plusDagen = (d, n) => dagStr(dagMin(d) + n * 1440);
function plusMaanden(d, n) {
  const dt = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, +d.slice(8, 10)));
  return dt.toISOString().slice(0, 10);
}

// MICE-tijd -> lokale wandklok-minuten. "2026-05-01 14:00:00" zonder zone = al lokale tijd.
function naarWand(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { min: dagMin(s), alleenDatum: true };
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) { const dt = new Date(s); if (isNaN(dt)) return null; const l = lokaal(dt); return { min: wand(l.d, l.hm) }; }
  if (!m[5]) return { min: wand(m[1], m[2]) };
  const l = lokaal(new Date(s));
  return { min: wand(l.d, l.hm) };
}

// ---------- normaliseren ----------
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
const statusSets = Object.fromEntries(Object.entries(cfg.status).map(([k, v]) => [k, new Set(v.map(norm))]));

function tekst(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object') return v.name ?? v.label ?? v.title ?? v.key ?? v.value ?? v.code ?? '';
  return '';
}
const eerste = (o, ...keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== '') return o[k]; return null; };

function statusVan(ev) {
  const ruw = tekst(eerste(ev, 'status', 'status_name', 'state', 'event_status'));
  const n = norm(ruw);
  if (statusSets.negeren.has(n)) return { ruw, soort: 'negeren' };
  if (statusSets.optie.has(n)) return { ruw, soort: 'optie', verlopen: statusSets.optie_verlopen.has(n) };
  if (statusSets.bezet.has(n)) return { ruw, soort: 'bezet' };
  return { ruw, soort: 'onbekend' }; // veilig: telt als bezet
}

function locatieNamen(o) {
  const uit = [];
  const voeg = l => { const t = tekst(l); if (t) uit.push(t); };
  for (const k of ['location', 'space', 'room']) if (o?.[k]) voeg(o[k]);
  for (const k of ['locations', 'spaces', 'rooms']) if (Array.isArray(o?.[k])) o[k].forEach(voeg);
  for (const k of ['location_name', 'space_name']) if (o?.[k]) uit.push(String(o[k]));
  return uit;
}

// welke zaal-ids worden geraakt door een MICE-locatienaam (combinatiezalen raken er meerdere)
function zalenVoor(namen) {
  const ids = new Set();
  for (const n of namen.map(norm)) {
    for (const z of cfg.zalen) {
      if (z.mice_namen.some(mn => {
        const m = norm(mn);
        return n === m || new RegExp(`(^|[^a-z0-9])${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(n);
      })) ids.add(z.id);
    }
  }
  return ids;
}

function tijdvak(o, fallback) {
  const s = naarWand(eerste(o, 'datetime_start', 'start', 'start_datetime', 'starts_at', 'date_start', 'start_date', 'date'));
  const e = naarWand(eerste(o, 'datetime_end', 'end', 'end_datetime', 'ends_at', 'date_end', 'end_date'));
  if (!s) return fallback ?? null;
  let start = s.min, eind = e ? e.min : null, heleDag = !!s.alleenDatum;
  if (s.alleenDatum) { eind = (e ? e.min : start) + 1440; }
  if (eind == null || eind <= start) {
    if (eind != null && eind <= start && !s.alleenDatum) eind += 1440; // over middernacht zonder datum
    else eind = start + 240;
  }
  return { start, eind, heleDag };
}

// ---------- MICE ophalen (enkel GET) ----------
async function miceGet(pad, params) {
  const url = new URL(API + pad);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let poging = 1; ; poging++) {
    const r = await fetch(url, { method: 'GET', headers: { Authorization: `Basic ${process.env.MICE_API_KEY}`, Accept: 'application/json' } });
    if (r.ok) return r.json();
    if ((r.status === 429 || r.status >= 500) && poging < 4) { await new Promise(res => setTimeout(res, 2000 * poging)); continue; }
    throw new Error(`MICE antwoordde ${r.status} op ${pad} (${(await r.text()).slice(0, 200)})`);
  }
}
const lijst = j => Array.isArray(j) ? j : (j?.data ?? j?.items ?? j?.results ?? j?.events ?? []);

async function haalEvents(van, tot) {
  if (process.env.MICE_MOCK_FILE) return JSON.parse(await readFile(process.env.MICE_MOCK_FILE, 'utf8'));
  if (!process.env.MICE_API_KEY) throw new Error('MICE_API_KEY ontbreekt');
  const alle = [];
  const perPagina = 100;
  for (let page = 1; page <= 200; page++) {
    const j = await miceGet('/events', {
      event_date_after: van, event_date_before: tot,
      include_activities: 'true', include_location: 'true', include_client: 'true',
      items_per_page: perPagina, page, sort_by: 'datetime_start',
    });
    const l = lijst(j);
    alle.push(...l);
    const laatste = j?.meta?.last_page ?? j?.last_page ?? j?.pagination?.total_pages;
    if (l.length < perPagina || (laatste && page >= laatste)) break;
  }
  return alle;
}

// ---------- versleuteling beheerdata (AES-GCM, sleutel via PBKDF2 uit wachtwoord) ----------
const b64 = u => Buffer.from(u).toString('base64');
async function versleutel(obj, wachtwoord) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(wachtwoord), 'PBKDF2', false, ['deriveKey']);
  const iteraties = 310000;
  const sleutel = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iteraties, hash: 'SHA-256' }, basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sleutel, new TextEncoder().encode(JSON.stringify(obj)));
  return { v: 1, iteraties, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) };
}

// ---------- hoofdlogica ----------
const vandaag = process.env.VANDAAG || lokaal(new Date()).d;
const tot = plusMaanden(vandaag, cfg.maanden_vooruit);
const ruweEvents = await haalEvents(plusDagen(vandaag, -2), plusDagen(tot, 1));

// Verkenning in de log: enkel structuur en tellingen, NOOIT namen van klanten of events (de log kan openbaar zijn)
const statusTelling = {}, locTelling = {};
for (const ev of ruweEvents) {
  const s = tekst(eerste(ev, 'status', 'status_name', 'state', 'event_status')) || '(leeg)';
  statusTelling[s] = (statusTelling[s] || 0) + 1;
  const namen = [...locatieNamen(ev), ...(ev.activities ?? []).flatMap(locatieNamen)];
  for (const n of new Set(namen)) locTelling[n] = (locTelling[n] || 0) + 1;
}
console.log(`Opgehaald: ${ruweEvents.length} events (${plusDagen(vandaag, -2)} t/m ${tot})`);
if (ruweEvents[0]) console.log('Velden event:', Object.keys(ruweEvents[0]).join(', '));
const act0 = ruweEvents.find(e => e.activities?.length)?.activities[0];
if (act0) console.log('Velden activiteit:', Object.keys(act0).join(', '));
console.log('Statussen:', JSON.stringify(statusTelling));
console.log('Ruimtes:', JSON.stringify(locTelling));

const speling = cfg.speling_minuten;
const dagdelen = cfg.dagdelen.map(d => {
  const van = hmMin(d.van); let tot = hmMin(d.tot); if (tot <= van) tot += 1440;
  return { ...d, vanMin: van, totMin: tot };
});
const kenmerk = norm(cfg.hele_dag_kenmerk);

// Elke "bezetting": zaal, tijdvak (met speling), soort (optie/bezet), heleDag
const bezettingen = [];
const verlopen = [], onbekend = [], zonderTijd = [];
for (const ev of ruweEvents) {
  if (ev.deleted_at || ev.is_deleted) continue;
  const st = statusVan(ev);
  if (st.soort === 'negeren') continue;
  const heleDag = kenmerk && norm(JSON.stringify(ev)).includes(kenmerk);
  const evVak = tijdvak(ev);
  // Activiteiten met eigen ruimte en tijd zijn het nauwkeurigst; anders het event zelf.
  const delen = [];
  for (const a of ev.activities ?? []) {
    const z = zalenVoor(locatieNamen(a));
    if (z.size) delen.push({ zalen: z, vak: tijdvak(a, evVak) });
  }
  const evZalen = zalenVoor(locatieNamen(ev));
  if (!delen.length && evZalen.size) delen.push({ zalen: evZalen, vak: evVak });
  if (!delen.length) continue; // niet in een van onze vier zalen
  const soort = st.soort === 'optie' ? 'optie' : 'bezet';
  const zaalNamen = new Set();
  for (const d of delen) {
    if (!d.vak) { zonderTijd.push(ev); continue; }
    for (const id of d.zalen) {
      zaalNamen.add(cfg.zalen.find(z => z.id === id).naam);
      bezettingen.push({ zaal: id, start: d.vak.start, eind: d.vak.eind, heleDag: heleDag || d.vak.heleDag, soort, evId: ev.id, naam: tekst(eerste(ev, 'name', 'title')) || '(zonder naam)' });
    }
  }
  const info = () => ({
    id: ev.id ?? null,
    naam: tekst(eerste(ev, 'name', 'title')) || '(zonder naam)',
    klant: tekst(ev.client) || tekst(eerste(ev, 'client_name', 'company_name')) || '',
    datum: evVak ? dagStr(evVak.start) : '',
    status: st.ruw,
    zalen: [...zaalNamen],
  });
  if (st.verlopen && evVak && dagStr(evVak.start) >= vandaag) verlopen.push(info());
  if (st.soort === 'onbekend') onbekend.push(info());
}

// Per zaal, per dag, per dagdeel: v (vrij) / o (optie) / b (bezet)
const rang = { v: 0, o: 1, b: 2 };
const dagen = {};
const conflicten = [];
for (let d = vandaag; d <= tot; d = plusDagen(d, 1)) {
  const dm = dagMin(d);
  for (const z of cfg.zalen) {
    const codes = dagdelen.map(dd => {
      const s = dm + dd.vanMin, e = dm + dd.totMin;
      let c = 'v';
      for (const b of bezettingen) {
        if (b.zaal !== z.id) continue;
        let raakt;
        if (b.heleDag) {
          // hele dag: alle dagdelen van elke kalenderdag waarop het event plaatsvindt
          const eersteDag = dagStr(b.start), laatsteDag = dagStr(b.eind - 1);
          raakt = d >= eersteDag && d <= laatsteDag;
        } else {
          raakt = b.start - speling < e && b.eind + speling > s;
        }
        if (raakt && rang[b.soort[0]] > rang[c]) c = b.soort[0];
      }
      return c;
    }).join('');
    if (codes !== 'v'.repeat(dagdelen.length)) (dagen[d] ??= {})[z.id] = codes;
    // dubbele bevestigde boekingen in dezelfde zaal signaleren
    const bevestigd = bezettingen.filter(b => b.zaal === z.id && b.soort === 'bezet' && b.start < dm + 1440 && b.eind > dm && dagStr(b.start) === d);
    for (let i = 0; i < bevestigd.length; i++) for (let j = i + 1; j < bevestigd.length; j++) {
      const a = bevestigd[i], b = bevestigd[j];
      if (a.evId !== b.evId && a.start - speling < b.eind && a.eind + speling > b.start) conflicten.push({ datum: d, zaal: z.naam, events: [a, b].map(x => ({ id: x.evId ?? null, naam: x.naam, tijd: `${uur(x.start)}–${uur(x.eind)}` })) });
    }
  }
}

const nu = new Date();
const openbaar = {
  bijgewerkt: nu.toISOString(),
  van: vandaag, tot,
  dagdelen: cfg.dagdelen.map(({ id, naam, van, tot }) => ({ id, naam, van, tot })),
  zalen: cfg.zalen.map(({ id, naam }) => ({ id, naam })),
  links: cfg.links,
  dagen,
};

const beheer = {
  bijgewerkt: nu.toISOString(),
  aantal_events: ruweEvents.length,
  statussen: statusTelling,
  ruimtes: locTelling,
  verlopen_opties: verlopen.sort((a, b) => a.datum.localeCompare(b.datum)),
  onbekende_status: onbekend,
  zonder_tijd: zonderTijd.map(ev => ({ id: ev.id ?? null, naam: tekst(eerste(ev, 'name', 'title')) })),
  conflicten,
  dagen, zalen: openbaar.zalen, dagdelen: openbaar.dagdelen, van: vandaag, tot,
};

const out = path.join(ROOT, '_site');
await mkdir(path.join(out, 'data'), { recursive: true });
await cp(path.join(ROOT, 'public'), out, { recursive: true });
await writeFile(path.join(out, 'data', 'beschikbaarheid.json'), JSON.stringify(openbaar));
if (!process.env.BEHEER_WACHTWOORD) throw new Error('BEHEER_WACHTWOORD ontbreekt');
await writeFile(path.join(out, 'data', 'beheer.enc.json'), JSON.stringify(await versleutel(beheer, process.env.BEHEER_WACHTWOORD)));
console.log(`Klaar: ${Object.keys(dagen).length} dagen met bezetting, ${verlopen.length} verlopen opties, ${onbekend.length} onbekende statussen, ${conflicten.length} mogelijke conflicten.`);
