// Raccolta da ANAC, Piattaforma di pubblicità a valore legale (sezione Bandi, schede 2 e 4).
// Il servizio non è documentato: poche richieste, una dopo l'altra, una volta al giorno.
// Ogni esecuzione legge per data di pubblicazione i giorni nuovi fino a ieri e, finché non arriva a tre mesi fa,
// al massimo dieci giorni precedenti a quelli già letti. Tiene le gare con almeno un termine non scaduto.
// Uso: node scripts/anac.mjs   → aggiorna data/fonti/anac.json solo se tutte le richieste e le verifiche riescono.
// In caso di errore il file precedente resta intatto e il processo termina con codice 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONI, PROVINCE, chiave, settoriDa, testo, link, importo, primaScadenza, oggiRoma, oraRoma, piuGiorni,
  scriviJson, leggiJson, ErroreRaccolta, segnala } from './comune.mjs';
import { compatta, urlTed } from './ted.mjs';

export const API = 'https://pubblicitalegale.anticorruzione.it/api/v0/avvisi';
export const urlAnac = id => 'https://pubblicitalegale.anticorruzione.it/bandi/' + encodeURIComponent(id);
export const MESI_RECUPERO = 3;
export const RECUPERO_PER_ESECUZIONE = 10;
export const NUOVI_PER_ESECUZIONE = 31;
const DIM_PAGINA = 100;
const MAX_PAGINE = 50;

const dir = path.dirname(fileURLToPath(import.meta.url));
const tabella = nome => JSON.parse(fs.readFileSync(path.join(dir, 'tabelle', nome), 'utf8')).voci;
const CPV = tabella('cpv.json'), COMUNI = tabella('comuni.json');
const NOMI_PROVINCE = new Map(Object.entries(PROVINCE).flatMap(([k, v]) => [[chiave(v), k], ...v.split('/').map(p => [chiave(p), k])]));
// denominazioni ufficiali ISTAT che differiscono dal nome breve della tabella PROVINCE
for (const [nome, k] of [["Reggio nell'Emilia", 'ITH53'], ['Reggio di Calabria', 'ITF65'], ['Bolzano/Bozen', 'ITH10'],
  ["Valle d'Aosta/Vallée d'Aoste", 'ITC20'], ['Forli-Cesena', 'ITH58']]) NOMI_PROVINCE.set(chiave(nome), k);
const NOMI_REGIONI = new Map(REGIONI.flatMap(([, nome, nuts]) => [[chiave(nome), nuts], ...nome.split(/[/-]/).map(p => [chiave(p), nuts])]));

const PROCEDURE = { APERTA: 'open', RISTRETTA: 'restricted', NEGOZIATACONPREVIAINDIZIONEDIGARACOMPETITIVACONNEGOZIAZIONE: 'neg-w-call',
  DIALOGOCOMPETITIVO: 'comp-dial', PARTENARIATOPERLINNOVAZIONE: 'innovation', ALTRAPROCEDURAAPIUFASI: 'oth-mult', ALTRAPROCEDURAAFASEUNICA: 'oth-single' };
const NATURA = { LAVORI: 'works', SERVIZI: 'services', FORNITURE: 'supplies' };

const pausa = ms => new Promise(r => setTimeout(r, ms));
const ddmmyyyy = g => g.split('-').reverse().join('/');

export const urlGiorno = (giorno, page) => `${API}?dataPubblicazioneStart=${ddmmyyyy(giorno)}&dataPubblicazioneEnd=${ddmmyyyy(giorno)}` +
  `&page=${page}&size=${DIM_PAGINA}&codiceScheda=2,4&sortField=idAvviso&sortDirection=asc`;

/** verifica la forma della risposta: se cambia, la raccolta si ferma invece di produrre dati sbagliati */
export function validaPagina(j) {
  const no = m => { throw new ErroreRaccolta('formato della risposta di ANAC cambiato: ' + m); };
  if (!j || !Array.isArray(j.content) || !Number.isInteger(j.totalElements) || !Number.isInteger(j.totalPages)) no('mancano content, totalElements o totalPages');
  for (const a of j.content) {
    if (typeof a?.idAvviso !== 'string' || typeof a.idAppalto !== 'string' || typeof a.attivo !== 'boolean' || typeof a.dataPubblicazione !== 'string') no('avviso senza idAvviso, idAppalto, attivo o dataPubblicazione');
    if (!a.attivo || a.oscurato) continue;
    const t = a.templates?.[0]?.template;
    if (!Array.isArray(t?.sections) || !t.metadata) no(`avviso ${a.idAvviso} senza templates[0].template.sections o metadata`);
    const c = t.sections.find(s => /^SEZ\. C/.test(s?.name));
    if (!Array.isArray(c?.items)) no(`avviso ${a.idAvviso} senza la sezione C con i lotti`);
  }
  return j;
}

/** una richiesta GET con nuovi tentativi per errori di rete, 429 e 5xx */
export async function richiesta(url, { fetch = globalThis.fetch, tentativi = 3, attesa = 5000 } = {}) {
  let ultimo;
  for (let i = 0; i < tentativi; i++) {
    if (i) await pausa(attesa * 2 ** (i - 1));
    let r;
    try { r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60000) }); }
    catch (e) { ultimo = `rete: ${e.cause?.code || e.message}`; continue; }
    const txt = await r.text();
    if (r.status === 429 || r.status >= 500) { ultimo = `HTTP ${r.status}`; continue; }
    if (!r.ok) throw new ErroreRaccolta(`ANAC ha risposto HTTP ${r.status}: ${txt.slice(0, 200)}`);
    let j; try { j = JSON.parse(txt); } catch { throw new ErroreRaccolta('risposta di ANAC non in JSON: ' + txt.slice(0, 200)); }
    return validaPagina(j);
  }
  throw new ErroreRaccolta(`ANAC non risponde dopo ${tentativi} tentativi (${ultimo})`);
}

/** tutti gli avvisi pubblicati in un giorno; verifica che quelli distinti siano quanti ANAC dichiara */
export async function leggiGiorno(giorno, opz = {}) {
  const avvisi = new Map(); let totale = null, richieste = 0;
  for (let page = 0; page < MAX_PAGINE; page++) {
    if (richieste) await pausa(opz.pausa ?? 2000);
    const j = await richiesta(urlGiorno(giorno, page), opz); richieste++;
    totale ??= j.totalElements;
    for (const a of j.content) avvisi.set(a.idAvviso, a);
    if (!j.content.length || page + 1 >= j.totalPages) break;
  }
  if (avvisi.size !== totale) throw new ErroreRaccolta(`${giorno}: letti ${avvisi.size} avvisi distinti su ${totale} dichiarati da ANAC`);
  return { avvisi: [...avvisi.values()], richieste };
}

/** giorni da leggere: i nuovi fino a ieri, poi il recupero all'indietro fino a MESI_RECUPERO mesi fa */
export function giorniDaLeggere(letti, oggi) {
  const ieri = piuGiorni(oggi, -1);
  const d = new Date(oggi + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - MESI_RECUPERO);
  const limite = d.toISOString().slice(0, 10);
  const nuovi = [];
  for (let g = letti?.ultimo ? piuGiorni(letti.ultimo, 1) : ieri; g <= ieri && nuovi.length < NUOVI_PER_ESECUZIONE; g = piuGiorni(g, 1)) nuovi.push(g);
  const recupero = [];
  for (let g = piuGiorni(letti?.primo || nuovi[0] || ieri, -1); g >= limite && recupero.length < RECUPERO_PER_ESECUZIONE; g = piuGiorni(g, -1)) recupero.push(g);
  return { nuovi, recupero, limite };
}

const sezione = (a, s) => a.templates?.[0]?.template?.sections?.find(x => x?.name?.startsWith('SEZ. ' + s)) || {};

export const ESTERO = 'estero';
/**
 * Luogo di un lotto. Prevale la provincia o regione di luogo_nuts; il comune di luogo_istat serve quando luogo_nuts
 * manca o vale "ITALIA". Senza l'uno e l'altro, o con un comune omonimo in più province, il lotto non ha luogo.
 * Un lotto con luogo_istat "Stato Estero" è all'estero: [ESTERO].
 */
export function luogo(lotto, ignoti = new Set()) {
  const n = typeof lotto.luogo_nuts === 'string' ? lotto.luogo_nuts.trim() : '';
  if (chiave(lotto.luogo_istat) === 'STATOESTERO') return [ESTERO];
  if (n && chiave(n) !== 'ITALIA') {
    for (const k of [chiave(n), ...n.split('/').map(chiave)]) {
      if (NOMI_PROVINCE.has(k)) return [NOMI_PROVINCE.get(k)];
      if (NOMI_REGIONI.has(k)) return NOMI_REGIONI.get(k);
    }
    ignoti.add('luogo_nuts: ' + n);
  }
  const c = typeof lotto.luogo_istat === 'string' ? lotto.luogo_istat.trim() : '';
  if (c && chiave(c) !== 'ITALIA') {
    const v = COMUNI[chiave(c)] ?? c.split('/').map(p => COMUNI[chiave(p)]).find(x => x);
    if (typeof v === 'string') return [v];
    if (!v) ignoti.add('luogo_istat: ' + c);
  }
  return [];
}

/** codici CPV dal nome italiano; un nome può valere più codici */
export function cpvDa(nome, ignoti = new Set()) {
  if (typeof nome !== 'string' || !nome.trim()) return [];
  const v = CPV[chiave(nome)];
  if (!v) { ignoti.add('cpv: ' + nome); return []; }
  return [v].flat();
}

/**
 * Termine di un lotto. Si mostra l'ora dichiarata, come per TED. Se il lotto riporta solo la data, l'ora si ricava
 * da dataScadenza (istante UTC dell'avviso) quando a Roma cade nello stesso giorno.
 */
export function termine(v, dataScadenza) {
  const m = typeof v === 'string' && /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const [, giorno, hm, fuso] = m;
  if (hm) return { scad: `${giorno}T${hm}`, fuso: fuso || null };
  const ms = Date.parse(dataScadenza);
  if (Number.isFinite(ms)) { const r = oraRoma(ms); if (r.giorno === giorno) return { scad: `${giorno}T${r.ora}`, fuso: r.fuso }; }
  return { scad: giorno, fuso: fuso || null };
}

/** un avviso ANAC nel formato comune; null se non ha alcun termine leggibile o se si esegue solo all'estero */
export function normalizza(a, ignoti = new Set()) {
  const md = a.templates[0].template.metadata || {};
  const B = sezione(a, 'B').fields || {};
  const items = (sezione(a, 'C').items || []).filter(i => i && typeof i === 'object');
  const lotti = items.map(i => {
    const off = termine(i.termine_ricezione, a.dataScadenza), dom = off ? null : termine(i.termine_invito, a.dataScadenza);
    const s = off || dom;
    return { cig: typeof i.cig === 'string' ? i.cig.trim() || null : null, titolo: testo(i.descrizione), importo: importo(i.valore_complessivo_stimato),
      scad: s?.scad || null, fuso: s?.fuso || null, tipo: off ? 'offerte' : dom ? 'domande' : null,
      doc: link(i.documenti_di_gara_link) || link(i.documenti_di_gara_accesso_limitato_link) || link(B.documenti_di_gara_link) || link(B.documenti_di_gara_accesso_limitato_link) };
  });
  if (!lotti.some(l => l.scad)) return null;
  const cpv = [...new Set(items.flatMap(i => cpvDa(i.cpv, ignoti)))];
  const perLotto = items.map(i => luogo(i, ignoti));
  // gare da eseguire solo all'estero: escluse, come nella raccolta TED
  if (perLotto.length && perLotto.every(l => l.length === 1 && l[0] === ESTERO)) return null;
  const luoghi = [...new Set(perLotto.flat().filter(l => l !== ESTERO))];
  const tot = lotti.reduce((s, l) => s + (l.importo || 0), 0);
  const numero = /NOTICE:(\d{1,9}-\d{4})/.exec(md.link_eform_ted || '')?.[1];
  const titolo = testo(md.titolo), descr = testo(md.descrizione);
  const enti = (sezione(a, 'A').fields?.soggetti_sa || []).map(s => testo(s?.denominazione_amministrazione)).filter(Boolean);
  const id = 'anac:' + a.idAvviso;
  return compatta({
    id, alias: [id], fonti: ['anac'],
    anac: { idAvviso: a.idAvviso, idAppalto: a.idAppalto, url: urlAnac(a.idAvviso), scheda: a.codiceScheda || null, pubblicato: a.dataPubblicazione },
    ted: numero ? { numero, url: urlTed(numero) } : null,
    pub: oraRoma(Date.parse(a.dataPubblicazione)).giorno,
    procedura: PROCEDURE[chiave(B.tipo_procedura_aggiudicazione)] || null,
    titolo: titolo || descr, lingua: 'ita', descr,
    ente: [...new Set(enti)].join('; '),
    natura: [...new Set(items.map(i => NATURA[chiave(i.natura_principale)]).filter(Boolean))],
    cpv, settori: settoriDa(cpv),
    luoghi, prov: luoghi.filter(p => PROVINCE[p]).map(p => ({ nuts: p, nome: PROVINCE[p] })),
    importo: tot > 0 ? importo(tot) : null, valuta: tot > 0 ? 'EUR' : null,
    dps: items.some(i => typeof i.sistema_dinamico_acquisizione === 'string' && !/^nessun/i.test(i.sistema_dinamico_acquisizione)),
    modifica: a.tipo === 'rettifica' ? 'rettifica' : null,
    sottoSoglia: /^P2_/.test(a.codiceScheda || ''),
    lotti,
  });
}

/**
 * Applica gli avvisi letti alle gare già note. Una rettifica conserva l'idAppalto dell'avviso che sostituisce:
 * per ogni appalto resta la pubblicazione più recente, anche quando il recupero legge dopo i giorni più vecchi.
 * Gli avvisi non attivi (sostituiti) e oscurati non entrano; un avviso con un tipo sconosciuto toglie l'appalto e si segnala.
 */
export function aggiorna(gare, avvisi, oggi, { ignoti = new Set(), avvisiTipo = new Set() } = {}) {
  const perAppalto = new Map(gare.map(g => [g.anac.idAppalto, g]));
  const ordinati = [...avvisi].sort((x, y) => x.dataPubblicazione.localeCompare(y.dataPubblicazione));
  for (const a of ordinati) {
    const prima = perAppalto.get(a.idAppalto);
    if (prima && prima.anac.pubblicato > a.dataPubblicazione) {
      if (!prima.alias.includes('anac:' + a.idAvviso)) prima.alias.push('anac:' + a.idAvviso);
      continue;
    }
    if (prima?.anac.idAvviso === a.idAvviso && (!a.attivo || a.oscurato)) { perAppalto.delete(a.idAppalto); continue; }
    if (!a.attivo || a.oscurato) continue;
    if (a.tipo !== 'avviso' && a.tipo !== 'rettifica') { avvisiTipo.add(a.tipo); perAppalto.delete(a.idAppalto); continue; }
    const g = normalizza(a, ignoti);
    if (!g) continue;
    if (prima) g.alias = [...new Set([...g.alias, ...prima.alias])];
    perAppalto.set(a.idAppalto, g);
  }
  return [...perAppalto.values()]
    .filter(g => g.lotti.some(l => l.scad && l.scad.slice(0, 10) >= oggi))
    .sort((a, b) => primaScadenza(a).localeCompare(primaScadenza(b)) || a.id.localeCompare(b.id));
}

/** esecuzione completa; precedente: il file anac.json in uso */
export async function raccogli({ precedente = null, oggi = oggiRoma(), ...opz } = {}) {
  if (precedente && (precedente.v !== 2 || !Array.isArray(precedente.gare))) throw new ErroreRaccolta('data/fonti/anac.json in un formato non riconosciuto');
  const letti = { ...(precedente?.letti || {}) };
  const { nuovi, recupero, limite } = giorniDaLeggere(letti, oggi);
  const avvisi = []; let richieste = 0;
  for (const g of [...nuovi, ...recupero]) {
    if (richieste) await pausa(opz.pausa ?? 2000);
    const r = await leggiGiorno(g, opz);
    avvisi.push(...r.avvisi); richieste += r.richieste;
  }
  if (nuovi.length) { letti.ultimo = nuovi.at(-1); letti.primo ??= nuovi[0]; }
  if (recupero.length) letti.primo = recupero.at(-1);
  const ignoti = new Set(), avvisiTipo = new Set();
  const gare = aggiorna(precedente?.gare || [], avvisi, oggi, { ignoti, avvisiTipo });
  return {
    v: 2, fonte: 'anac', aggiornato: new Date().toISOString(), letti, recuperoCompleto: !!letti.primo && letti.primo <= limite,
    totale: gare.length, letture: { giorni: nuovi.length + recupero.length, richieste, avvisi: avvisi.length },
    ignoti: [...ignoti].sort(), tipiSconosciuti: [...avvisiTipo].sort(), gare,
  };
}

async function main() {
  const radice = path.resolve(dir, '..');
  const file = path.join(process.env.EUROTENDERS_DATI || path.join(radice, 'data'), 'fonti', 'anac.json');
  try {
    const precedente = leggiJson(file);
    // una sola lettura al giorno: un'esecuzione ripetuta lo stesso giorno (ora di Roma) non interroga ANAC; ANAC_FORZA=1 la impone
    const ultima = precedente && Date.parse(precedente.aggiornato);
    if (ultima && oggiRoma(ultima) === oggiRoma() && process.env.ANAC_FORZA !== '1') {
      console.log(`ANAC: già letta oggi (${precedente.aggiornato}), nessuna richiesta; restano i dati di quella lettura`);
      return;
    }
    const out = await raccogli({ precedente });
    scriviJson(file, out);
    const l = out.letture;
    const msg = `ANAC: ${l.giorni} giorni letti con ${l.richieste} richieste, ${l.avvisi} avvisi; ${out.totale} gare aperte; ` +
      `pubblicazioni dal ${out.letti.primo} al ${out.letti.ultimo}${out.recuperoCompleto ? '' : ', recupero in corso'}`;
    console.log(msg);
    if (out.ignoti.length) segnala('warning', `ANAC: ${out.ignoti.length} nomi senza corrispondenza nelle tabelle: ${out.ignoti.slice(0, 20).join('; ')}`);
    if (out.tipiSconosciuti.length) segnala('warning', 'ANAC: avvisi di tipo sconosciuto, appalti tolti: ' + out.tipiSconosciuti.join(', '));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, msg + '\n');
  } catch (e) {
    segnala('error', 'Raccolta ANAC non riuscita, restano i dati precedenti: ' + e.message);
    if (!(e instanceof ErroreRaccolta)) console.error(e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
