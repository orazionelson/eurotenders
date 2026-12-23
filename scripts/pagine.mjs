// Pagine statiche per regione (gare/<regione>/index.html) e sitemap.xml, generate dai file di data/ al momento della pubblicazione.
// Servono ai motori di ricerca: l'applicazione costruisce l'elenco nel browser e i suoi indirizzi dopo «#» non vengono indicizzati.
// I testi delle gare non sono attendibili: ogni testo passa da esc(), ogni collegamento esterno deve essere http o https.
// Uso: node scripts/pagine.mjs [cartella del sito, predefinita _site]; EUROTENDERS_DATI indica una cartella dei dati diversa da data/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const radice = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITO = 'https://orazionelson.github.io/eurotenders/';

// funzioni della pagina (script#core di index.html), le stesse dell'applicazione
const html = fs.readFileSync(path.join(radice, 'index.html'), 'utf8');
new Function(html.match(/<script id="core">([\s\S]*?)<\/script>/)[1])();
const G = globalThis.GARE;

export const REGIONI = G.REGIONI.filter(([slug]) => slug !== 'senza-regione');

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const httpOk = u => typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u);
const giornoLungo = ts => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'long', year: 'numeric' }).format(ts);
const giornoIso = ts => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts);

const LAT = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF';
const ff = (fam, file, w, ur) => `@font-face{font-family:"${fam}";font-style:normal;font-weight:${w};font-display:swap;src:url(../../fonts/${file}.woff2) format("woff2");unicode-range:${ur}}`;
const CSS = [ff('Inter', 'inter-latin', '100 900', LAT), ff('Inter', 'inter-latin-ext', '100 900', EXT),
  ff('Space Grotesk', 'space-grotesk-latin', '300 700', LAT), ff('Space Grotesk', 'space-grotesk-latin-ext', '300 700', EXT),
  ':root{color-scheme:light dark;--bg:light-dark(#fff,#0e1114);--ink:light-dark(#15181c,#eef1f4);--muted:light-dark(#59626e,#a3acb7);--line:light-dark(#e2e5e9,#262b31);--soft:light-dark(#f3f5f7,#171b20);--acc:light-dark(#0b6b5e,#62d2bf);--focus:light-dark(#0b6b5e,#62d2bf)}',
  'body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif}',
  'a{color:var(--acc)}a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}',
  '.top{display:flex;align-items:center;height:56px;padding:0 16px;border-bottom:1px solid var(--line)}',
  '.top .topnav{margin:0 0 0 auto;border:0;padding:0;display:flex}.top .topnav a{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;font:600 14px Inter,sans-serif;color:var(--muted);text-decoration:none}.top .topnav a:hover{color:var(--ink)}',
  '.brand{font:700 18px/1 "Space Grotesk",sans-serif;background:var(--ink);color:var(--bg);padding:7px 10px;border-radius:8px;text-decoration:none}.brand i{font-style:normal;color:light-dark(#7fe0cf,#0b6b5e)}',
  'main{max-width:760px;margin:0 auto;padding:20px 16px 48px}',
  'h1,h2{font-family:"Space Grotesk",Inter,sans-serif;line-height:1.15;margin:0}h1{font-size:26px}',
  '.intro{color:var(--muted);margin:10px 0 0}',
  '.gare{list-style:none;margin:20px 0 0;padding:0;display:grid;gap:10px}',
  '.gare li{border:1px solid var(--line);border-radius:12px;padding:12px 14px}',
  '.gare h2{font:600 16px/1.3 Inter,sans-serif;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.gare h2 a{color:var(--ink);text-decoration:none}.gare h2 a:hover{text-decoration:underline}',
  '.gare p{margin:4px 0 0;font-size:14px;color:var(--muted);overflow-wrap:anywhere}.gare strong{color:var(--ink);font-weight:600}',
  '.vuoto{margin-top:20px}',
  'nav{margin-top:28px;border-top:1px solid var(--line);padding-top:14px}nav h2{font-size:15px}',
  'nav ul{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-wrap:wrap;column-gap:14px}nav a{display:inline-flex;align-items:center;min-height:44px}',
  'footer{font-size:13px;color:var(--muted);margin-top:16px}footer p{margin:0 0 6px}',
].join('\n');

/** gare con almeno un termine ancora aperto, dalla scadenza più vicina */
export function aperte(gare, now) {
  return gare.map(g => ({ g, pa: G.primaAperta(g, now) })).filter(x => x.pa).sort((a, b) => G.istante(a.pa.lotto.scad) - G.istante(b.pa.lotto.scad));
}

/** HTML della pagina di una regione; d è il file data/<regione>.json, anac dice se la fonte ANAC è attiva */
export function paginaRegione(d, { now = Date.now(), anac = true } = {}) {
  const slug = d.regione, nome = d.nome, url = `${SITO}gare/${slug}/`;
  const lista = aperte(d.gare, now), n = lista.length;
  const agg = G.aggiornamento(d), giorno = giornoLungo(Number.isFinite(agg) ? agg : now);
  const dati = anac ? 'Dati TED e ANAC' : 'Dati TED';
  const fontiFrase = anac ? "su TED e sulla Piattaforma di pubblicità legale dell'ANAC" : 'su TED';
  const titolo = `Gare d'appalto aperte in ${nome} · eurotenders`;
  const descr = n === 0 ? `Al momento non risultano gare d'appalto pubbliche aperte in ${nome}. ${dati} aggiornati il ${giorno}.`
    : n === 1 ? `L'unica gara d'appalto pubblica ancora aperta in ${nome}, con oggetto, ente, provincia, importo e avviso ufficiale. ${dati} aggiornati il ${giorno}.`
    : `Le ${n} gare d'appalto pubbliche ancora aperte in ${nome}, dalla scadenza più vicina, con oggetto, ente, provincia, importo e avviso ufficiale. ${dati} aggiornati il ${giorno}.`;
  const app = `../../#gare/${slug}`;
  const intro = n === 0 ? `Al ${giorno} non risultano gare con termine ancora aperto. Per cercare in altre regioni, <a href="../../">apri l'elenco interattivo</a>.`
    : `Al ${giorno} ${n === 1 ? 'risulta 1 gara' : `risultano ${n} gare`} con termine ancora aperto, ${n === 1 ? 'pubblicata' : 'pubblicate'} ${fontiFrase}. Per filtrarle per provincia, settore e importo, o per vederle sulla mappa, <a href="${app}">apri l'elenco interattivo</a>.`;
  const voci = lista.map(({ g, pa }) => {
    const prov = G.provIn(g, d.nuts).map(p => p.nome).join(', ') || g.citta || '';
    const imp = G.importoBreve(g.importo, g.valuta);
    const avviso = G.urlAvviso(g);
    const etichetta = g.ted?.numero ? `Avviso ufficiale su TED (${g.ted.numero})` : 'Avviso ufficiale su ANAC';
    return `<li><h2><a href="../../#gara/${slug}/${encodeURIComponent(g.id)}">${esc(g.titolo || 'Senza titolo')}</a></h2>`
      + `<p>${esc([g.ente, prov].filter(Boolean).join(' · '))}</p>`
      + `<p>${pa.lotto.tipo === 'domande' ? 'Domande entro' : 'Scadenza'} <strong>${esc(G.dataLunga(pa.lotto.scad))}</strong>${imp ? ` · Importo <strong>${esc(imp)}</strong>` : ''}</p>`
      + (httpOk(avviso) ? `<p><a href="${esc(avviso)}" rel="noopener">${esc(etichetta)}</a></p>` : '')
      + '</li>';
  });
  const altre = REGIONI.map(([s, nm]) => s === slug ? `<li><a href="./" aria-current="page">${esc(nm)}</a></li>` : `<li><a href="../${s}/">${esc(nm)}</a></li>`).join('');
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(titolo)}</title>
<meta name="description" content="${esc(descr)}">
<link rel="canonical" href="${url}">
<link rel="icon" href="../../img/icona.svg" type="image/svg+xml">
<link rel="icon" href="../../img/icona-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="../../img/icona-180.png">
<link rel="preload" href="../../fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta property="og:type" content="website">
<meta property="og:site_name" content="eurotenders">
<meta property="og:locale" content="it_IT">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(titolo)}">
<meta property="og:description" content="${esc(descr)}">
<meta property="og:image" content="${SITO}img/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<style>
${CSS}
</style>
</head>
<body>
<header class="top"><a class="brand" href="../../#avvio" aria-label="eurotenders, pagina iniziale">euro<i>tenders</i></a><nav class="topnav" aria-label="Sezioni"><a href="../../#avvio">Home</a><a href="../../#gare/${esc(slug)}">Gare</a></nav></header>
<main>
<h1>Gare d'appalto aperte in ${esc(nome)}</h1>
<p class="intro">${intro}</p>
${n ? `<ol class="gare">\n${voci.join('\n')}\n</ol>` : ''}
<nav aria-labelledby="h-regioni"><h2 id="h-regioni">Gare per regione</h2><ul>${altre}</ul></nav>
<footer>
<p>Fonti: TED, © European Union, https://ted.europa.eu${anac ? ", e Piattaforma di pubblicità legale dell'ANAC" : ''}. Ogni scheda rimanda all'avviso ufficiale, che resta il riferimento per termini e documenti.</p>
<p>eurotenders è un progetto indipendente, non affiliato all'Unione europea${anac ? ' né ad ANAC' : ''}.</p>
</footer>
</main>
</body>
</html>
`;
}

/** sitemap.xml: pagina principale e pagine delle regioni, con la data dell'ultimo aggiornamento dei dati */
export function sitemap(voci) {
  const righe = voci.map(({ url, lastmod }) => `  <url><loc>${esc(url)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${righe.join('\n')}\n</urlset>\n`;
}

export function main(out = process.argv[2] || '_site', { now = Date.now() } = {}) {
  const dir = process.env.EUROTENDERS_DATI || path.join(radice, 'data');
  let anac = true;
  try { anac = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).fonti?.anac?.attiva !== false; } catch { /* senza meta.json si presume ANAC attiva solo se presente nei file */ }
  const voci = [];
  for (const [slug] of REGIONI) {
    const f = path.join(dir, slug + '.json');
    if (!fs.existsSync(f)) { console.warn(`pagine: manca ${f}, pagina non generata`); continue; }
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (d.v !== 2 || !Array.isArray(d.gare)) { console.warn(`pagine: formato non riconosciuto in ${f}`); continue; }
    const usaAnac = anac && !!d.fonti?.anac;
    fs.mkdirSync(path.join(out, 'gare', slug), { recursive: true });
    fs.writeFileSync(path.join(out, 'gare', slug, 'index.html'), paginaRegione(d, { now, anac: usaAnac }));
    const agg = G.aggiornamento(d);
    voci.push({ url: `${SITO}gare/${slug}/`, lastmod: Number.isFinite(agg) ? giornoIso(agg) : null });
  }
  const ultimo = voci.map(v => v.lastmod).filter(Boolean).sort().pop() || null;
  fs.writeFileSync(path.join(out, 'sitemap.xml'), sitemap([{ url: SITO, lastmod: ultimo }, ...voci]));
  console.log(`pagine: ${voci.length} pagine di regione e sitemap.xml in ${out}`);
  return voci;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
