// Genera i confini provinciali per la mappa, un file GeoJSON per regione in data/confini/<regione>.json.
// Non fa parte della raccolta giornaliera: si esegue a mano quando cambiano le province.
// Fonte: ISTAT, confini delle unità amministrative a fini statistici al 1° gennaio 2024, versione generalizzata
// (licenza CC BY 4.0). Si usa il 2024 perché le sue 107 unità sovracomunali coincidono con le province NUTS3 2021
// usate da TED e dal sito; dal 2025 la Sardegna ha una ripartizione diversa.
// Uso: node scripts/tabelle/confini.mjs [Limiti01012024_g.zip]   senza argomento scarica l'archivio.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { REGIONI, PROVINCE, chiave } from '../comune.mjs';

export const ANNO = 2024;
export const URL_CONFINI = `https://www.istat.it/storage/cartografia/confini_amministrativi/generalizzati/${ANNO}/Limiti0101${ANNO}_g.zip`;
export const FONTE = `ISTAT, confini delle unità amministrative a fini statistici al 1° gennaio ${ANNO}, versione generalizzata, CC BY 4.0`;
const TOLLERANZA = 250;        // metri: semplificazione delle linee, adatta alla vista regionale
const AREA_MINIMA = 3e6;       // metri quadrati: isole più piccole di 3 km² tralasciate
const DECIMALI = 4;            // circa 10 metri

/** voce di un archivio zip → contenuto */
export function leggiZip(buf, nome) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('archivio zip non valido');
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0, n = buf.readUInt16LE(e + 10); i < n; i++) {
    const metodo = buf.readUInt16LE(p + 10), dim = buf.readUInt32LE(p + 20), ln = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30), comm = buf.readUInt16LE(p + 32), loc = buf.readUInt32LE(p + 42);
    const n2 = buf.toString('latin1', p + 46, p + 46 + ln);
    if (n2.endsWith(nome)) {
      const inizio = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28), dati = buf.subarray(inizio, inizio + dim);
      return metodo === 0 ? dati : zlib.inflateRawSync(dati);
    }
    p += 46 + ln + extra + comm;
  }
  throw new Error('voce non trovata nell\'archivio: ' + nome);
}

/** dbf → righe { campo: valore } */
export function leggiDbf(buf) {
  const n = buf.readUInt32LE(4), testa = buf.readUInt16LE(8), lung = buf.readUInt16LE(10), campi = [];
  for (let i = 32; buf[i] !== 0x0d; i += 32) campi.push([buf.toString('latin1', i, i + 11).replace(/\0.*$/s, ''), buf[i + 16]]);
  const righe = [];
  for (let r = 0; r < n; r++) {
    let o = testa + r * lung + 1; const riga = {};
    for (const [nome, l] of campi) { riga[nome] = buf.toString('latin1', o, o + l).trim(); o += l; }
    righe.push(riga);
  }
  return righe;
}

/** shp di poligoni (tipo 5) → per ogni record l'elenco degli anelli [[x, y], ...] */
export function leggiShp(buf) {
  const out = [];
  for (let o = 100; o < buf.length;) {
    const len = buf.readInt32BE(o + 4) * 2, c = o + 8, tipo = buf.readInt32LE(c);
    if (tipo === 0) { out.push([]); o = c + len; continue; }
    if (tipo !== 5) throw new Error('tipo di geometria non previsto: ' + tipo);
    const np = buf.readInt32LE(c + 36), npt = buf.readInt32LE(c + 40), parti = [];
    for (let i = 0; i < np; i++) parti.push(buf.readInt32LE(c + 44 + 4 * i));
    const pt = c + 44 + 4 * np, anelli = [];
    for (let i = 0; i < np; i++) {
      const a = [];
      for (let j = parti[i]; j < (i + 1 < np ? parti[i + 1] : npt); j++) a.push([buf.readDoubleLE(pt + 16 * j), buf.readDoubleLE(pt + 16 * j + 8)]);
      anelli.push(a);
    }
    out.push(anelli); o = c + len;
  }
  return out;
}

/** UTM fuso 32 nord (WGS84) → [longitudine, latitudine] */
export function daUtm32([E, N]) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const x = E - 500000, mu = N / k0 / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const f1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(f1), c = Math.cos(f1), t = Math.tan(f1), C = ep2 * c * c, T = t * t;
  const Nn = a / Math.sqrt(1 - e2 * s * s), R = a * (1 - e2) / (1 - e2 * s * s) ** 1.5, D = x / (Nn * k0);
  const lat = f1 - (Nn * t / R) * (D ** 2 / 2 - (5 + 3 * T + 10 * C - 4 * C * C - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T + 298 * C + 45 * T * T - 252 * ep2 - 3 * C * C) * D ** 6 / 720);
  const lon = 9 * Math.PI / 180 + (D - (1 + 2 * T + C) * D ** 3 / 6 + (5 - 2 * C + 28 * T - 3 * C * C + 8 * ep2 + 24 * T * T) * D ** 5 / 120) / c;
  return [lon * 180 / Math.PI, lat * 180 / Math.PI];
}

/** area con segno (positiva se antioraria) */
export const area = r => r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x * y2 - x2 * y; }, 0) / 2;

/** Douglas-Peucker su un anello chiuso */
export function semplifica(r, tol) {
  if (r.length < 5) return r;
  const tieni = new Uint8Array(r.length); tieni[0] = tieni[r.length - 1] = 1;
  const pila = [[0, r.length - 1]];
  while (pila.length) {
    const [i, j] = pila.pop(); const [x1, y1] = r[i], [x2, y2] = r[j], dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
    let max = 0, k = -1;
    for (let m = i + 1; m < j; m++) {
      const d = l ? Math.abs(dy * r[m][0] - dx * r[m][1] + x2 * y1 - y2 * x1) / l : Math.hypot(r[m][0] - x1, r[m][1] - y1);
      if (d > max) { max = d; k = m; }
    }
    if (max > tol) { tieni[k] = 1; pila.push([i, k], [k, j]); }
  }
  // anello chiuso: primo e ultimo punto coincidono, sicché la prima suddivisione misura la distanza dal primo punto
  const out = r.filter((_, i) => tieni[i]);
  return out.length >= 4 ? out : r;
}

const dentro = ([x, y], r) => { let s = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) s = !s; } return s; };
const arrot = v => Math.round(v * 10 ** DECIMALI) / 10 ** DECIMALI;

/** anelli di una provincia in metri → coordinate di un MultiPolygon GeoJSON in gradi */
export function multipoligono(anelli) {
  const s = anelli.map(r => semplifica(r, TOLLERANZA)).filter(r => r.length >= 4 && Math.abs(area(r)) >= AREA_MINIMA);
  const esterni = s.filter(r => area(r) < 0), buchi = s.filter(r => area(r) > 0);   // nello shapefile l'esterno è orario
  const poli = esterni.map(r => [r]);
  for (const b of buchi) { const p = poli.find(([e]) => dentro(b[0], e)); if (p) p.push(b); }
  // GeoJSON vuole il verso opposto: esterno antiorario, buchi orari
  return poli.map(p => p.map(r => r.map(pt => daUtm32(pt).map(arrot)).reverse()));
}

// denominazioni ISTAT delle unità sovracomunali che differiscono dal nome breve della tabella PROVINCE
const ALTRI_NOMI = { "Reggio nell'Emilia": 'ITH53', 'Reggio di Calabria': 'ITF65', Aosta: 'ITC20' };
const NUTS_DA_NOME = new Map([...Object.entries(PROVINCE).map(([k, v]) => [chiave(v), k]), ...Object.entries(ALTRI_NOMI).map(([n, k]) => [chiave(n), k])]);

/** archivio ISTAT → { slug della regione: FeatureCollection } */
export function confini(zip) {
  const base = `ProvCM0101${ANNO}_g/ProvCM0101${ANNO}_g_WGS84`;
  const righe = leggiDbf(leggiZip(zip, base + '.dbf')), forme = leggiShp(leggiZip(zip, base + '.shp'));
  if (righe.length !== forme.length) throw new Error('dbf e shp non corrispondono');
  const prov = new Map();
  righe.forEach((r, i) => {
    const nome = Buffer.from(r.DEN_UTS, 'latin1').toString('utf8');
    const nuts = NUTS_DA_NOME.get(chiave(nome));
    if (!nuts) throw new Error('provincia ISTAT senza codice NUTS: ' + nome);
    prov.set(nuts, { type: 'Feature', properties: { nuts, nome: PROVINCE[nuts] }, geometry: { type: 'MultiPolygon', coordinates: multipoligono(forme[i]) } });
  });
  const mancanti = Object.keys(PROVINCE).filter(k => !prov.has(k));
  if (mancanti.length) throw new Error('province senza confini: ' + mancanti.join(', '));
  const out = {};
  for (const [slug, , nuts] of REGIONI) {
    const features = [...prov.values()].filter(f => nuts.some(n => f.properties.nuts.startsWith(n))).sort((a, b) => a.properties.nuts.localeCompare(b.properties.nuts));
    out[slug] = { type: 'FeatureCollection', fonte: FONTE, features };
  }
  return out;
}

async function main() {
  const radice = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const zip = process.argv[2] ? fs.readFileSync(process.argv[2]) : Buffer.from(await (await fetch(URL_CONFINI)).arrayBuffer());
  const dir = path.join(radice, 'data', 'confini'); fs.mkdirSync(dir, { recursive: true });
  for (const [slug, fc] of Object.entries(confini(zip))) {
    const t = JSON.stringify(fc); fs.writeFileSync(path.join(dir, slug + '.json'), t + '\n');
    console.log(`${slug}: ${fc.features.length} province, ${Math.round(t.length / 1024)} KB`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
