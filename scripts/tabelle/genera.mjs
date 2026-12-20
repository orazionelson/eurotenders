// Genera le tabelle di corrispondenza usate per ANAC, che indica CPV e luoghi per nome invece che per codice.
// Non fa parte della raccolta giornaliera: si esegue a mano quando escono nuove versioni delle fonti ufficiali.
//   cpv.json     nome italiano del CPV → codice, dall'elenco CPV 2008 dell'Ufficio delle pubblicazioni dell'UE
//                (codelist dell'eForms SDK, https://github.com/OP-TED/eForms-SDK)
//   comuni.json  nome del comune → codice NUTS3 2021, dall'elenco dei comuni italiani dell'ISTAT
// Uso: node scripts/tabelle/genera.mjs [cpv.gc] [Elenco-comuni-italiani.csv]
//      senza argomenti scarica i file dalle fonti.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chiave, PROVINCE } from '../comune.mjs';

export const SDK = '1.16.1';
export const URL_CPV = `https://raw.githubusercontent.com/OP-TED/eForms-SDK/${SDK}/codelists/cpv.gc`;
export const URL_COMUNI = 'https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.csv';

const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** genericode CPV → { chiave del nome italiano: codice | [codici] } */
export function tabellaCpv(xml) {
  const out = {};
  for (const r of xml.split('<Row>').slice(1)) {
    const code = r.match(/ColumnRef="code">\s*<SimpleValue>([^<]*)/)?.[1]?.trim();
    const ita = r.match(/ColumnRef="ita_label">\s*<SimpleValue>([^<]*)/)?.[1];
    if (!code || !ita) continue;
    const k = chiave(dec(ita));
    out[k] = out[k] == null ? code : [...new Set([out[k], code].flat())].sort();
  }
  return out;
}

/** CSV ISTAT (separatore ;, campi tra virgolette con a capo) → righe */
export function righeCsv(t) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ';') { row.push(f); f = ''; }
    else if (ch === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** elenco ISTAT → { chiave del nome (italiano, straniero o bilingue): NUTS3 2021 | [NUTS3, ...] se il nome è ambiguo } */
export function tabellaComuni(csv) {
  const [h, ...rows] = righeCsv(csv);
  const col = re => { const i = h.findIndex(x => re.test(x.replace(/\s+/g, ' '))); if (i < 0) throw new Error('colonna mancante nell\'elenco ISTAT: ' + re); return i; };
  const nomi = [col(/^Denominazione \(Italiana e straniera\)/), col(/^Denominazione in italiano/), col(/^Denominazione altra lingua/)];
  const nuts = col(/^Codice NUTS3 2021/);
  const out = {};
  for (const r of rows) {
    const n3 = r[nuts]?.trim();
    if (!n3) continue;
    if (!PROVINCE[n3]) throw new Error(`NUTS3 ${n3} assente dalla tabella delle province`);
    for (const nome of new Set(nomi.flatMap(i => (r[i] || '').split('/')).concat(nomi.map(i => r[i] || '')))) {
      const k = chiave(nome);
      if (!k) continue;
      out[k] = out[k] == null || out[k] === n3 ? n3 : [...new Set([out[k], n3].flat())].sort();
    }
  }
  return out;
}

async function scarica(url, enc) {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new TextDecoder(enc).decode(await r.arrayBuffer());
}

async function main() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const [fileCpv, fileComuni] = process.argv.slice(2);
  const oggi = new Date().toISOString().slice(0, 10);
  const xml = fileCpv ? fs.readFileSync(fileCpv, 'utf8') : await scarica(URL_CPV, 'utf-8');
  const csv = fileComuni ? new TextDecoder('latin1').decode(fs.readFileSync(fileComuni)) : await scarica(URL_COMUNI, 'latin1');
  const cpv = tabellaCpv(xml), comuni = tabellaComuni(csv);
  const scrivi = (nome, fonte, dati) => {
    const righe = Object.keys(dati).sort().map(k => `  ${JSON.stringify(k)}: ${JSON.stringify(dati[k])}`);
    fs.writeFileSync(path.join(dir, nome), `{"fonte": ${JSON.stringify(fonte)}, "generato": "${oggi}", "voci": {\n${righe.join(',\n')}\n}}\n`);
    console.log(`${nome}: ${righe.length} voci, ${righe.filter(r => r.includes('[')).length} ambigue`);
  };
  scrivi('cpv.json', `CPV 2008, etichette italiane, eForms SDK ${SDK} (Ufficio delle pubblicazioni dell'UE)`, cpv);
  scrivi('comuni.json', 'ISTAT, Elenco dei comuni italiani, colonna NUTS3 2021', comuni);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
