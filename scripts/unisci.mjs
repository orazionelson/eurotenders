// Unione delle fonti e ripartizione per regione: legge data/fonti/*.json, scrive data/<regione>.json e data/meta.json.
// Uso: node scripts/unisci.mjs
//   TED_ESITO   esito del passo di raccolta TED nel workflow (success, failure, skipped): con failure si segnala l'errore
//               nei file e si usano gli ultimi dati validi.
//   ANAC_ATTIVA true per includere data/fonti/anac.json; altrimenti ANAC è ignorata.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONI, SENZA_REGIONE, oggiRoma, regioniDa, primaScadenza, scriviJson, leggiJson, ErroreRaccolta, segnala } from './comune.mjs';

export { oggiRoma };

/**
 * Unisce le gare delle fonti attive. Una scheda ANAC che rimanda a un avviso TED presente (anche a una sua versione
 * superata) viene fusa con esso: testi, codici e importi da TED, collegamenti a entrambe le fonti. Se le prime
 * scadenze differiscono vale la fonte pubblicata più di recente, a parità TED, e la gara riceve scadDiscordante.
 * Una scheda ANAC senza corrispondenza resta una gara solo ANAC; il numero TED citato diventa tedRif.
 */
export function unisciFonti(ted, anac = []) {
  const out = ted.map(g => ({ ...g })), perNumero = new Map();
  for (const g of out) for (const k of g.alias) if (k.startsWith('ted:')) perNumero.set(k.slice(4), g);
  for (const a of anac) {
    const t = a.ted?.numero && perNumero.get(a.ted.numero);
    if (!t) {
      const { ted: rif, ...solo } = a;
      out.push(rif ? { ...solo, tedRif: rif } : solo);
      continue;
    }
    t.id = a.id;
    t.alias = [...new Set([...a.alias, ...t.alias])];
    t.fonti = ['ted', 'anac'];
    t.anac = a.anac;
    if (a.sottoSoglia) t.sottoSoglia = true;
    const st = primaScadenza(t).slice(0, 10), sa = primaScadenza(a).slice(0, 10);
    if (st !== sa) {
      t.scadDiscordante = { ted: st, anac: sa };
      if (a.pub > t.pub) t.lotti = a.lotti;
    }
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
  if (fonte.letti) s.letti = fonte.letti;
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
  const dir = process.env.EUROTENDERS_DATI || path.join(radice, 'data');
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
