// Raccolta da TED (Search API v3): gare italiane con termine aperto, normalizzate nel formato comune.
// Uso: node scripts/ted.mjs   → scrive data/fonti/ted.json solo se tutte le verifiche passano.
// In caso di errore il file precedente resta intatto e il processo termina con codice 1.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONI, PROVINCE, settoriDa, regioniDa, testo, link, importo, primaScadenza, scriviJson, leggiJson, ErroreRaccolta, segnala } from './comune.mjs';

export const API = 'https://api.ted.europa.eu/v3/notices/search';
export const FIELDS = ['publication-number', 'publication-date', 'notice-type', 'procedure-type', 'title-proc', 'description-proc',
  'buyer-name', 'buyer-city', 'contract-nature', 'classification-cpv', 'place-of-performance',
  'estimated-value-proc', 'estimated-value-cur-proc', 'estimated-value-lot', 'estimated-value-cur-lot',
  'deadline-receipt-tender-date-lot', 'deadline-receipt-tender-time-lot', 'deadline-receipt-request-date-lot', 'deadline-receipt-request-time-lot',
  'title-lot', 'identifier-lot', 'document-url-lot', 'submission-url-lot',
  'procedure-identifier', 'notice-identifier', 'notice-version', 'change-notice-version-identifier', 'change-reason-code', 'dps-usage-lot'];
const LIMIT = 250;            // massimo per pagina; FIELDS.length * LIMIT deve restare entro 10.000
const MAX_AVVISI = 15000;     // limite della paginazione PAGE_NUMBER
// Termine per le offerte o, nelle procedure ristrette, per le domande di partecipazione; esclusi gli annullamenti.
export const CONDIZIONE = 'form-type IN (competition) AND (deadline-receipt-tender-date-lot>=today() OR deadline-receipt-request-date-lot>=today()) AND NOT change-reason-code=cancel';
export const query = luoghi => `place-of-performance IN (${luoghi.join(' ')}) AND ${CONDIZIONE}`;
// Enti italiani che indicano come luogo «ovunque», «ovunque nello SEE» o nessun luogo: finiscono in «Senza regione specificata».
// Restano escluse le gare di enti italiani da eseguire all'estero.
export const NON_INDICATO = ['anyw', 'anyw-eea', '00'];
export const QUERY_NON_INDICATO = `buyer-country IN (ITA) AND place-of-performance IN (${NON_INDICATO.join(' ')}) AND NOT place-of-performance IN (ITA) AND ${CONDIZIONE}`;
// L'ordinamento per scadenza non è stabile fra le pagine (scadenze a pari merito): si ordina per numero e si riordina qui.
export const QUERY_NAZIONALE = `(place-of-performance IN (ITA) OR (buyer-country IN (ITA) AND place-of-performance IN (${NON_INDICATO.join(' ')}))) AND ${CONDIZIONE} SORT BY publication-number`;
export const LUOGO_NON_INDICATO = 'luogo-non-indicato';

const pausa = ms => new Promise(r => setTimeout(r, ms));

/** una chiamata alla Search API, con nuovi tentativi per errori di rete, 429 e 5xx */
export async function cerca(body, { fetch = globalThis.fetch, tentativi = 4, attesa = 2000 } = {}) {
  let ultimo;
  for (let i = 0; i < tentativi; i++) {
    if (i) await pausa(attesa * 2 ** (i - 1));
    let r;
    try {
      r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    } catch (e) { ultimo = `rete: ${e.cause?.code || e.message}`; continue; }
    const txt = await r.text();
    if (r.status === 429 || r.status >= 500) { ultimo = `HTTP ${r.status}`; continue; }
    if (!r.ok) throw new ErroreRaccolta(`TED ha risposto HTTP ${r.status}: ${txt.slice(0, 300)}`);
    let j; try { j = JSON.parse(txt); } catch { throw new ErroreRaccolta('risposta di TED non in JSON: ' + txt.slice(0, 200)); }
    if (!Array.isArray(j.notices) || !Number.isInteger(j.totalNoticeCount)) throw new ErroreRaccolta('formato della risposta di TED cambiato: ' + txt.slice(0, 200));
    if (j.timedOut) { ultimo = 'ricerca interrotta da TED (timedOut)'; continue; }
    return j;
  }
  throw new ErroreRaccolta(`TED non risponde dopo ${tentativi} tentativi (${ultimo})`);
}

/** tutte le pagine di una ricerca; verifica che gli avvisi distinti siano quanti TED dichiara */
export async function leggiTutto(q, opz = {}) {
  const avvisi = new Map(); let totale = null;
  for (let page = 1; ; page++) {
    const j = await cerca({ query: q, fields: FIELDS, page, limit: LIMIT, scope: 'ACTIVE', paginationMode: 'PAGE_NUMBER', onlyLatestVersions: true }, opz);
    if (totale == null) { totale = j.totalNoticeCount; if (totale > MAX_AVVISI) throw new ErroreRaccolta(`${totale} avvisi: oltre il limite di ${MAX_AVVISI} della paginazione`); }
    for (const n of j.notices) avvisi.set(n['publication-number'], n);
    if (!j.notices.length || page * LIMIT >= totale) break;
    await pausa(opz.pausa ?? 500);
  }
  if (avvisi.size !== totale) throw new ErroreRaccolta(`letti ${avvisi.size} avvisi distinti su ${totale} dichiarati da TED`);
  return { totale, avvisi: [...avvisi.values()] };
}

/** numero di avvisi per regione secondo TED, e di quelli senza luogo in Italia, con la stessa condizione della query nazionale */
export async function conteggiTed(opz = {}) {
  const out = {};
  for (const [slug, q] of [...REGIONI.map(([slug, , nuts]) => [slug, query(nuts)]), [LUOGO_NON_INDICATO, QUERY_NON_INDICATO]]) {
    const j = await cerca({ query: q, fields: ['publication-number'], page: 1, limit: 1, scope: 'ACTIVE', paginationMode: 'PAGE_NUMBER', onlyLatestVersions: true }, opz);
    out[slug] = j.totalNoticeCount;
    await pausa(opz.pausa ?? 300);
  }
  return out;
}

export function conteggiLocali(avvisi) {
  const out = Object.fromEntries([...REGIONI.map(r => r[0]), LUOGO_NON_INDICATO].map(k => [k, 0]));
  for (const n of avvisi) {
    const luoghi = n['place-of-performance'] || [];
    for (const r of regioniDa(luoghi)) out[r]++;
    if (!luoghi.some(p => p.startsWith('IT'))) out[LUOGO_NON_INDICATO]++;
  }
  return out;
}

/**
 * Versioni superate. onlyLatestVersions scarta solo una versione precedente: quando un ente pubblica ogni modifica
 * con un nuovo notice-identifier restano attive anche le versioni più vecchie, con le scadenze di prima.
 * Si raggruppa per procedura e per avviso originario (ricavato da change-notice-version-identifier, che indica
 * il numero di pubblicazione o l'identificativo con la versione) e si tiene la pubblicazione più recente.
 * Avvisi distinti della stessa procedura, senza rimandi fra loro, restano tutti.
 */
export function senzaVersioniSuperate(avvisi) {
  const alias = new Map();
  for (const n of avvisi) { alias.set(n['publication-number'], n); if (n['notice-identifier']) alias.set(n['notice-identifier'], n); }
  const radice = (n, visti = new Set()) => {
    const r = n['change-notice-version-identifier'];
    if (!r || visti.has(n)) return n['publication-number'];
    visti.add(n);
    const k = /^\d+-\d{4}$/.test(r) ? r : r.replace(/-\d+$/, '');
    const o = alias.get(k);
    return o && o !== n ? radice(o, visti) : k;
  };
  const gruppi = new Map(), chiave = new Map();
  for (const n of avvisi) {
    const k = (n['procedure-identifier'] || n['publication-number']) + '|' + radice(n);
    chiave.set(n, k);
    const p = gruppi.get(k);
    const piuRecente = !p || n['publication-date'] > p['publication-date'] ||
      (n['publication-date'] === p['publication-date'] && ((n['notice-version'] || 0) > (p['notice-version'] || 0) ||
        ((n['notice-version'] || 0) === (p['notice-version'] || 0) && n['publication-number'] > p['publication-number'])));
    if (piuRecente) gruppi.set(k, n);
  }
  // i numeri delle versioni superate restano come alias della versione tenuta (ANAC può rimandare a una di esse)
  const superati = new Map();
  for (const n of avvisi) {
    const t = gruppi.get(chiave.get(n));
    if (t !== n) superati.set(t, [...(superati.get(t) || []), n['publication-number']]);
  }
  return [...gruppi.values()].map(n => superati.has(n) ? { ...n, superati: superati.get(n).sort() } : n);
}

/** testo multilingua: italiano, altrimenti la prima lingua dell'avviso */
export function inLingua(o, i = 0) {
  if (!o || typeof o !== 'object') return { t: '', l: null };
  const l = o.ita ? 'ita' : Object.keys(o)[0];
  if (!l) return { t: '', l: null };
  const v = o[l];
  return { t: testo(Array.isArray(v) ? (v[i] ?? '') : v), l };
}

/** "2027-02-03+02:00" e "12:00:00+02:00" → { scad: "2027-02-03T12:00", fuso: "+02:00" }; ora e data come dichiarate */
export function scadenza(d, t) {
  if (typeof d !== 'string') return null;
  const giorno = d.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(giorno)) return null;
  const hm = typeof t === 'string' && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null;
  const fuso = (typeof t === 'string' && t.slice(8)) || d.slice(10) || null;
  return { scad: hm ? `${giorno}T${hm}` : giorno, fuso };
}

export const urlTed = numero => 'https://ted.europa.eu/it/notice/-/detail/' + encodeURIComponent(numero);

/** un avviso TED nel formato comune */
export function normalizza(n) {
  const numero = n['publication-number'];
  const ids = n['identifier-lot'] || [];
  const off = n['deadline-receipt-tender-date-lot'] || [], dom = n['deadline-receipt-request-date-lot'] || [];
  const quanti = Math.max(ids.length, off.length, dom.length, 1);
  const lotti = [];
  for (let i = 0; i < quanti; i++) {
    const o = scadenza(off[i], n['deadline-receipt-tender-time-lot']?.[i]);
    const d = scadenza(dom[i], n['deadline-receipt-request-time-lot']?.[i]);
    const s = o || d;
    const l = { id: ids[i] || null, titolo: inLingua(n['title-lot'], i).t, importo: importo(n['estimated-value-lot']?.[i]),
      scad: s?.scad || null, fuso: s?.fuso || null, tipo: o ? 'offerte' : d ? 'domande' : null,
      doc: link(n['document-url-lot']?.[i]), invio: link(n['submission-url-lot']?.[i]) };
    lotti.push(l);
  }
  const tit = inLingua(n['title-proc']), descr = inLingua(n['description-proc']);
  let imp = importo(n['estimated-value-proc']);
  if (imp == null && lotti.some(l => l.importo)) imp = importo(lotti.reduce((a, l) => a + (l.importo || 0), 0));
  const luoghi = [...new Set((n['place-of-performance'] || []).filter(p => /^IT[A-Z]\d/.test(p)))];
  const cpv = [...new Set(n['classification-cpv'] || [])];
  const motivo = n['change-reason-code'];
  const g = {
    id: 'ted:' + numero, alias: ['ted:' + numero, ...(n.superati || []).map(x => 'ted:' + x)], fonti: ['ted'],
    ted: { numero, url: urlTed(numero) },
    pub: (n['publication-date'] || '').slice(0, 10),
    avviso: n['notice-type'] || null, procedura: n['procedure-type'] || null,
    titolo: tit.t || descr.t, lingua: tit.l || descr.l, descr: descr.t,
    ente: inLingua(n['buyer-name']).t, citta: inLingua(n['buyer-city']).t,
    natura: [...new Set(n['contract-nature'] || [])], cpv, settori: settoriDa(cpv),
    luoghi, prov: luoghi.filter(p => PROVINCE[p]).map(p => ({ nuts: p, nome: PROVINCE[p] })),
    importo: imp, valuta: imp != null ? (n['estimated-value-cur-proc'] || n['estimated-value-cur-lot']?.[0] || 'EUR') : null,
    dps: (n['dps-usage-lot'] || []).some(x => x && x !== 'none'),
    modifica: motivo && motivo !== 'susp-review' ? motivo : null,
    sospesa: motivo === 'susp-review',
    lotti,
  };
  return compatta(g);
}

/** toglie i campi vuoti per ridurre i file; la pagina tratta un campo assente come null */
export function compatta(g) {
  for (const l of g.lotti) {
    if (l.titolo && l.titolo === g.titolo) l.titolo = '';
    for (const k of Object.keys(l)) if (l[k] === null || l[k] === '') delete l[k];
  }
  if (g.descr === g.titolo) g.descr = '';
  for (const k of Object.keys(g)) if (g[k] === null || g[k] === '' || g[k] === false) delete g[k];
  return g;
}

/**
 * Ciclo completo: lettura nazionale, conteggi per regione, confronto. Se i conteggi non coincidono
 * (l'indice di TED è cambiato fra le chiamate) si ripete; al terzo esito diverso la raccolta fallisce.
 * precedente: il file ted.json in uso, per riconoscere un numero di gare anomalo.
 */
export async function raccogli({ precedente = null, tentativi = 3, attesaRipetizione = 60000, ...opz } = {}) {
  let ultimo;
  for (let i = 0; i < tentativi; i++) {
    if (i) await pausa(attesaRipetizione);
    const { totale, avvisi } = await leggiTutto(QUERY_NAZIONALE, opz);
    if (totale === 0) throw new ErroreRaccolta('TED non restituisce alcuna gara per l\'Italia');
    if (precedente?.totale && totale < precedente.totale * 0.5)
      throw new ErroreRaccolta(`numero di gare anomalo: ${totale} contro ${precedente.totale} dell'ultima raccolta valida`);
    const ted = await conteggiTed(opz), locali = conteggiLocali(avvisi);
    const diversi = Object.keys(ted).filter(k => ted[k] !== locali[k]);
    if (diversi.length) { ultimo = diversi.map(k => `${k}: TED ${ted[k]}, raccolte ${locali[k]}`).join('; '); segnala('warning', 'conteggi diversi, nuovo tentativo: ' + ultimo); continue; }
    const valide = senzaVersioniSuperate(avvisi);
    const gare = valide.map(normalizza).sort((a, b) => primaScadenza(a).localeCompare(primaScadenza(b)) || a.id.localeCompare(b.id));
    return {
      v: 2, fonte: 'ted', aggiornato: new Date().toISOString(), query: QUERY_NAZIONALE.replace(' SORT BY publication-number', ''),
      totale, conteggi: ted, versioniSuperate: avvisi.length - valide.length, gare,
    };
  }
  throw new ErroreRaccolta('i conteggi per regione non coincidono con quelli di TED: ' + ultimo);
}

async function main() {
  const radice = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = path.join(process.env.EUROTENDERS_DATI || path.join(radice, 'data'), 'fonti', 'ted.json');
  const precedente = leggiJson(file);
  try {
    const out = await raccogli({ precedente });
    scriviJson(file, out);
    const msg = `TED: ${out.totale} avvisi, ${out.gare.length} gare dopo ${out.versioniSuperate} versioni superate; conteggi per regione coincidenti`;
    console.log(msg);
    if (process.env.GITHUB_STEP_SUMMARY) (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, msg + '\n');
  } catch (e) {
    segnala('error', 'Raccolta TED non riuscita, restano i dati precedenti: ' + e.message);
    if (!(e instanceof ErroreRaccolta)) console.error(e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
