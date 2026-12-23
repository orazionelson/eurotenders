// Carta d'Italia della pagina iniziale: dai confini provinciali in data/confini/<regione>.json ricava
// data/confini/italia.json, con un percorso SVG per regione già proiettato e semplificato.
// Non fa parte della raccolta giornaliera: si esegue a mano dopo scripts/tabelle/confini.mjs.
// Uso: node scripts/tabelle/carta.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONI } from '../comune.mjs';

const LON0 = 6.5, LAT0 = 47.15, LON1 = 18.6, LAT1 = 35.45;   // riquadro dell'Italia
const SCALA = 76;                                             // unità per grado di latitudine
const COS = Math.cos(42 * Math.PI / 180);                     // proiezione equirettangolare a 42° N
const TOLLERANZA = 1.2;                                       // unità: semplificazione delle linee
const AREA_MINIMA = 6;                                        // unità quadrate: isole più piccole tralasciate

const proietta = ([lon, lat]) => [Math.round((lon - LON0) * COS * SCALA), Math.round((LAT0 - lat) * SCALA)];

/** Douglas-Peucker su un anello chiuso */
function semplifica(p, tol) {
  if (p.length < 4) return p;
  const tieni = new Uint8Array(p.length); tieni[0] = tieni[p.length - 1] = 1;
  const pila = [[0, p.length - 1]];
  while (pila.length) {
    const [a, b] = pila.pop(); let max = 0, idx = -1;
    const [ax, ay] = p[a], [bx, by] = p[b], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const d = l ? Math.abs(dy * p[i][0] - dx * p[i][1] + bx * ay - by * ax) / l : Math.hypot(p[i][0] - ax, p[i][1] - ay);
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol) { tieni[idx] = 1; pila.push([a, idx], [idx, b]); }
  }
  return p.filter((_, i) => tieni[i]);
}
const area = p => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;

/** anello → comandi SVG relativi */
function percorso(p) {
  let d = 'M' + p[0][0] + ' ' + p[0][1];
  for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1]; d += 'l' + dx + (dy < 0 ? '' : ' ') + dy; }
  return d + 'z';
}

export function carta(confini) {
  const regioni = {};
  for (const [slug] of REGIONI) {
    let d = '';
    for (const f of confini[slug].features)
      for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates)
        for (const ring of poly) {
          const q = ring.map(proietta).filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0] || v[1] !== a[i - 1][1]);
          const s = semplifica(q, TOLLERANZA); if (s.length < 4 || area(s) < AREA_MINIMA) continue;
          d += percorso(s.slice(0, -1));
        }
    regioni[slug] = d;
  }
  const w = Math.round((LON1 - LON0) * COS * SCALA), h = Math.round((LAT0 - LAT1) * SCALA);
  return { v: 1, fonte: confini[REGIONI[0][0]].fonte, viewBox: `0 0 ${w} ${h}`, regioni };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'confini');
  const confini = Object.fromEntries(REGIONI.map(([s]) => [s, JSON.parse(fs.readFileSync(path.join(dir, s + '.json'), 'utf8'))]));
  const t = JSON.stringify(carta(confini)); fs.writeFileSync(path.join(dir, 'italia.json'), t + '\n');
  console.log(`italia.json: ${Math.round(t.length / 1024)} KB`);
}
