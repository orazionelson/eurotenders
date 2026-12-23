// Server di prova: serve index.html e, sotto /data/, i file costruiti da scripts/unisci.mjs a partire dagli avvisi
// reali di test/fixtures/ted-avvisi.json, con data di aggiornamento fissa. Permette di simulare dati vecchi,
// file mancanti e testi ostili.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizza, senzaVersioniSuperate, conteggiLocali } from '../../scripts/ted.mjs';
import { costruisci } from '../../scripts/unisci.mjs';
import { aggiorna } from '../../scripts/anac.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

/** 20 dicembre 2026, 9:00 a Roma: il "momento" delle prove end-to-end */
export const NOW = Date.UTC(2026, 11, 20, 8, 0);
export const AGGIORNATO = '2026-12-20T05:20:00.000Z';

const fixture = f => JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', f), 'utf8'));

/** anac: true per pubblicare anche le schede ANAC salvate (come con ANAC_ATTIVA=true) */
export function datiDiProva({ aggiornato = AGGIORNATO, extra = [], anac = false } = {}) {
  const avvisi = fixture('ted-avvisi.json').notices;
  const gare = senzaVersioniSuperate(avvisi).map(normalizza);
  const ted = { v: 2, fonte: 'ted', aggiornato, query: 'prova', totale: avvisi.length, conteggi: conteggiLocali(avvisi), gare: [...gare, ...extra] };
  const schede = anac ? ['anac-2026-12-18-pagina0.json', 'anac-2026-12-02-pagina0.json'].flatMap(f => fixture(f).content) : [];
  const fonteAnac = anac ? { v: 2, fonte: 'anac', aggiornato, letti: { primo: '2026-12-01', ultimo: '2026-12-19' }, totale: 0, gare: aggiorna([], schede, '2026-12-20') } : null;
  const out = {};
  for (const [nome, obj] of Object.entries(costruisci({ ted, anac: fonteAnac, tedEsito: 'success', anacEsito: 'success', now: NOW }))) out[nome] = JSON.stringify(obj);
  return out;
}

export async function startServer() {
  let file = datiDiProva(), guasti = new Set();
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(root, 'index.html')));
    }
    // libreria della mappa e confini provinciali: file statici del repository
    const st = /^\/(vendor\/leaflet\/leaflet\.(?:js|css)|data\/confini\/[a-z-]+\.json|img\/[a-z0-9-]+\.(?:png|svg)|fonts\/[a-z-]+\.woff2)$/.exec(p);
    if (st && !guasti.has(st[1])) {
      const f = path.join(root, st[1]);
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': { js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2' }[f.split('.').pop()] }); return res.end(fs.readFileSync(f)); }
    }
    if (st) { res.writeHead(st && guasti.has(st[1]) ? 500 : 404); return res.end(); }
    const m = /^\/data\/([a-z-]+\.json)$/.exec(p);
    if (m && guasti.has(m[1])) { res.writeHead(500); return res.end('errore'); }
    if (m && file[m[1]]) { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(file[m[1]]); }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://localhost:${server.address().port}/`,
    /** ricostruisce i file (per esempio con dati vecchi o con gare aggiunte) */
    setDati: opz => { file = datiDiProva(opz); },
    /** il file indicato risponde 500 */
    setGuasto: (...nomi) => { guasti = new Set(nomi); },
    close: () => new Promise(r => server.close(r)),
  };
}
