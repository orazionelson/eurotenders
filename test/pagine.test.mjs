// Prove delle pagine statiche per regione e di sitemap.xml (scripts/pagine.mjs), sui dati di prova di lib/server.mjs.
// Nessuna richiesta di rete. Esecuzione: node --test pagine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paginaRegione, sitemap, aperte, esc, REGIONI, SITO } from '../scripts/pagine.mjs';
import { NOW, datiDiProva } from './lib/server.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ER = () => JSON.parse(datiDiProva()['emilia-romagna.json']);
const conta = (s, re) => (s.match(re) || []).length;

test('pagina di regione: titolo, descrizione, indirizzo canonico, elenco ordinato e collegamenti all\'applicazione', () => {
  const d = ER(), n = aperte(d.gare, NOW).length;
  assert.ok(n > 5, 'ci sono gare aperte nei dati di prova');
  const h = paginaRegione(d, { now: NOW });
  assert.match(h, /<title>Gare d&#39;appalto aperte in Emilia-Romagna · eurotenders<\/title>/);
  assert.match(h, new RegExp(`<meta name="description" content="Le ${n} gare d&#39;appalto pubbliche ancora aperte in Emilia-Romagna, dalla scadenza più vicina, con oggetto, ente, provincia, importo e avviso ufficiale\\. Dati TED e ANAC aggiornati il \\d+ dicembre 2026\\.">`));
  assert.match(h, new RegExp(`<link rel="canonical" href="${SITO}gare/emilia-romagna/">`));
  assert.match(h, /<h1>Gare d'appalto aperte in Emilia-Romagna<\/h1>/);
  assert.match(h, new RegExp(`risultano ${n} gare con termine ancora aperto, pubblicate su TED e sulla Piattaforma di pubblicità legale dell'ANAC\\.`));
  assert.match(h, /<a href="\.\.\/\.\.\/#gare\/emilia-romagna">apri l'elenco interattivo<\/a>/);
  assert.equal(conta(h, /<li><h2><a href="\.\.\/\.\.\/#gara\/emilia-romagna\//g), n);
  // ordine per scadenza: le date in pagina seguono quelle calcolate
  const prime = aperte(d.gare, NOW).slice(0, 3).map(x => x.g.id);
  const pos = prime.map(id => h.indexOf(`#gara/emilia-romagna/${encodeURIComponent(id)}"`));
  assert.ok(pos.every(p => p > 0) && pos[0] < pos[1] && pos[1] < pos[2]);
  // tutte le regioni collegate, quella corrente segnata
  assert.equal(conta(h, /<li><a href="\.\.\/[a-z-]+\/">/g), REGIONI.length - 1);
  assert.match(h, /<a href="\.\/" aria-current="page">Emilia-Romagna<\/a>/);
  assert.ok(!/fonts\.googleapis|https?:\/\/(?!ted\.europa\.eu|orazionelson\.github\.io|pubblicitalegale\.anticorruzione\.it)[a-z.-]+\/[^"]*\.(css|js|woff2)/.test(h), 'nessuna risorsa esterna');
});

test('pagina di regione: testi ostili neutralizzati, solo collegamenti http o https, gare scadute escluse', () => {
  const d = ER();
  const [a, b, c] = aperte(d.gare, NOW).map(x => x.g);
  a.titolo = '<img src=x onerror=alert(1)>"Gara"'; a.ente = '<script>alert(2)</script>';
  b.ted = { numero: '1-2026', url: 'javascript:alert(3)' }; b.anac = null;
  c.lotti = c.lotti.map(l => ({ ...l, scad: '2026-12-01T12:00' }));
  const h = paginaRegione(d, { now: NOW });
  assert.ok(!h.includes('<img src=x') && !h.includes('<script>alert'), 'nessun elemento iniettato');
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;&quot;Gara&quot;/);
  assert.ok(!h.includes('javascript:'), 'collegamento non http scartato');
  assert.ok(!h.includes(`#gara/emilia-romagna/${encodeURIComponent(c.id)}"`), 'gara scaduta esclusa');
  assert.equal(esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
});

test('pagina di regione: una gara, nessuna gara, ANAC disattivata', () => {
  const d = ER(); const una = aperte(d.gare, NOW)[0].g;
  const h1 = paginaRegione({ ...d, gare: [una] }, { now: NOW });
  assert.match(h1, /L&#39;unica gara d&#39;appalto pubblica ancora aperta in Emilia-Romagna/);
  assert.match(h1, /risulta 1 gara con termine ancora aperto, pubblicata su TED/);
  const h0 = paginaRegione({ ...d, gare: [] }, { now: NOW, anac: false });
  assert.match(h0, /Al momento non risultano gare d&#39;appalto pubbliche aperte in Emilia-Romagna\. Dati TED aggiornati il/);
  assert.ok(!h0.includes('<ol class="gare">') && !h0.includes('ANAC'), 'senza elenco e senza ANAC');
});

test('sitemap.xml e generazione completa nella cartella del sito', () => {
  const x = sitemap([{ url: SITO, lastmod: '2026-12-20' }, { url: SITO + 'gare/molise/', lastmod: null }]);
  assert.match(x, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(x, /<url><loc>https:\/\/orazionelson\.github\.io\/eurotenders\/<\/loc><lastmod>2026-12-20<\/lastmod><\/url>/);
  assert.match(x, /<url><loc>https:\/\/orazionelson\.github\.io\/eurotenders\/gare\/molise\/<\/loc><\/url>/);
  // lo script scrive una pagina per regione presente nei dati e la sitemap
  const dati = fs.mkdtempSync(path.join(os.tmpdir(), 'et-dati-')), out = fs.mkdtempSync(path.join(os.tmpdir(), 'et-sito-'));
  for (const [f, s] of Object.entries(datiDiProva({ anac: true }))) fs.writeFileSync(path.join(dati, f), s);
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'pagine.mjs'), out], { env: { ...process.env, EUROTENDERS_DATI: dati }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const pagine = fs.readdirSync(path.join(out, 'gare'));
  assert.ok(pagine.includes('emilia-romagna') && !pagine.includes('senza-regione'));
  const sm = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  assert.equal(conta(sm, /<url>/g), pagine.length + 1);
  for (const p of pagine) assert.ok(fs.existsSync(path.join(out, 'gare', p, 'index.html')));
});
