// Unione delle fonti e ripartizione per regione: legge data/fonti/*.json, scrive data/<regione>.json e data/meta.json.
// Uso: node scripts/unisci.mjs
//   TED_ESITO   esito del passo di raccolta TED nel workflow (success, failure, skipped): con failure si segnala l'errore
//               nei file e si usano gli ultimi dati validi.
//   ANAC_ATTIVA true per includere data/fonti/anac.json; altrimenti ANAC è ignorata.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONI, SENZA_REGIONE, regioniDa, primaScadenza, scriviJson, leggiJson, ErroreRaccolta, segnala } from './comune.mjs';

/** data di oggi a Roma, "AAAA-MM-GG" */
export function oggiRoma(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * Unisce le gare delle fonti attive. Una scheda ANAC che rimanda a un avviso TED presente viene fusa con esso:
 * identificativo e link ANAC, testi e codici da TED. Le regole di dettaglio si completano con il modulo ANAC.
 */
export function unisciFonti(ted, anac = []) {
  const perNumero = new Map(ted.map(g => [g.ted.numero, { ...g }]));
  const out = [...perNumero.values()];
  for (const a of anac) {
    const t = a.ted?.numero && perNumero.get(a.ted.numero);
    if (!t) { out.push(a); continue; }
    t.id = a.id;
    t.alias = [...new Set([a.id, ...a.alias, ...t.alias])];
    t.fonti = ['ted', 'anac'];
    t.anac = a.anac;
  }
  return out;
}

/** ripartisce per regione; le gare senza una regione italiana vanno in "senza-regione"; scarta le gare già scadute */
export function ripartisci(gare, oggi) {
  const out = Object.fromEntries([...REGIONI, SENZA_REGIONE].map(r => [r[0], []]));
  for (const g of gare) {
    if (!g.lotti.some(l => l.scad && l.scad.slice(0, 10) >= oggi)) continue;
    const { luoghi, ...pubblica } = g;
    const rs = regioniDa(luoghi);
    for (const r of rs.length ? rs : [SENZA_REGIONE[0]]) out[r].push(pubblica);
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => primaScadenza(a).localeCompare(primaScadenza(b)) || a.id.localeCompare(b.id));
  return out;
}

export function statoFonte(fonte, esito, metaPrecedente, now) {
  const prima = metaPrecedente?.fonti?.[fonte.fonte] || {};
  // raccolta non eseguita (push in main): resta lo stato precedente
  const errore = esito === 'failure' || (esito === 'skipped' && prima.stato === 'errore');
  const s = { attiva: true, aggiornato: fonte.aggiornato, totale: fonte.totale, stato: errore ? 'errore' : 'ok' };
  if (s.stato === 'errore') s.erroreDal = prima.stato === 'errore' && prima.erroreDal ? prima.erroreDal : new Date(now).toISOString();
  return s;
}

/** costruisce tutti i file da scrivere; non tocca il disco */
export function costruisci({ ted, anac = null, tedEsito, anacEsito, metaPrecedente = null, now = Date.now() }) {
  if (!ted || !Array.isArray(ted.gare)) throw new ErroreRaccolta('manca data/fonti/ted.json: nessun dato da pubblicare');
  const oggi = oggiRoma(now);
  const fonti = { ted: statoFonte(ted, tedEsito, metaPrecedente, now), anac: anac ? statoFonte(anac, anacEsito, metaPrecedente, now) : { attiva: false } };
  const perRegione = ripartisci(unisciFonti(ted.gare, anac?.gare || []), oggi);
  const fontiPagina = Object.fromEntries(Object.entries(fonti).filter(([, f]) => f.attiva).map(([k, f]) => [k, { aggiornato: f.aggiornato, stato: f.stato }]));
  const file = {};
  const regioni = {};
  for (const [slug, nome, nuts] of [...REGIONI, SENZA_REGIONE]) {
    const conteggi = { ted: slug === SENZA_REGIONE[0] ? null : ted.conteggi?.[slug] ?? null };
    file[slug + '.json'] = { v: 2, regione: slug, nome, nuts, fonti: fontiPagina, conteggi, gare: perRegione[slug] };
    regioni[slug] = { nome, gare: perRegione[slug].length, ...conteggi };
  }
  file['meta.json'] = { v: 2, fonti, query: { ted: ted.query }, regioni };
  return file;
}

async function main() {
  const radice = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = process.env.TAP4GARE_DATI || path.join(radice, 'data');
  try {
    const anacAttiva = process.env.ANAC_ATTIVA === 'true';
    const file = costruisci({
      ted: leggiJson(path.join(dir, 'fonti', 'ted.json')),
      anac: anacAttiva ? leggiJson(path.join(dir, 'fonti', 'anac.json')) : null,
      tedEsito: process.env.TED_ESITO, anacEsito: process.env.ANAC_ESITO,
      metaPrecedente: leggiJson(path.join(dir, 'meta.json')),
    });
    for (const [nome, obj] of Object.entries(file)) nome === 'meta.json' ? scriviJson(path.join(dir, nome), obj, 'nessuno') : scriviJson(path.join(dir, nome), obj);
    const m = file['meta.json'];
    console.log('Gare per regione: ' + Object.entries(m.regioni).map(([k, v]) => `${k} ${v.gare}${v.ted != null ? '/' + v.ted : ''}`).join(', '));
    if (!anacAttiva && fs.existsSync(path.join(dir, 'fonti', 'anac.json'))) segnala('notice', 'ANAC disattivata: data/fonti/anac.json ignorato');
  } catch (e) {
    segnala('error', 'Unione dei dati non riuscita, restano i file precedenti: ' + e.message);
    if (!(e instanceof ErroreRaccolta)) console.error(e);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
