// Prove end-to-end di index.html in Chromium con Playwright, sui dati costruiti da lib/server.mjs con avvisi reali.
// Orologio fisso al 20/12/2026 alle 9:00 di Roma; font sostituiti: nessuna richiesta di rete.
// Esecuzione: node --test e2e.test.mjs   (variabili facoltative: CHROME_PATH, PLAYWRIGHT_MODULE)
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, NOW, datiDiProva } from './lib/server.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
let server, browser;
test.before(async () => {
  server = await startServer();
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
});
test.after(async () => { await browser?.close(); await server?.close(); });

const ER = JSON.parse(datiDiProva()['emilia-romagna.json']);

/** contesto nuovo (localStorage vuoto), telefono da 375 px, ora fissa; restituisce la pagina */
const TESSERA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function apri(t, { hash = '', width = 375, height = 812, scheme = 'light', ora = NOW, ctx: esistente } = {}) {
  const ctx = esistente || await browser.newContext({ viewport: { width, height }, colorScheme: scheme, locale: 'it-IT', timezoneId: 'Europe/Rome', permissions: ['clipboard-read', 'clipboard-write'] });
  if (!esistente) {
    t.after(() => ctx.close());
    await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    // tessere di OpenStreetMap: nessuna richiesta di rete, si risponde con un'immagine vuota
    await ctx.route('https://tile.openstreetmap.org/**', r => r.fulfill({ contentType: 'image/png', body: TESSERA }));
  }
  const p = await ctx.newPage(), errors = [];
  await p.clock.setFixedTime(new Date(ora));
  p.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, [], 'errori JavaScript nella pagina'));
  await p.goto(server.url + hash);
  return { p, ctx };
}
const avvia = async (p, regione = 'emilia-romagna') => {
  await p.waitForSelector('#p-avvio:not([hidden])');
  await p.selectOption('#avvioRegione', regione); await p.click('#avvioForm [type=submit]');
  await p.waitForSelector('#cards li');
};
const testi = (p, sel) => p.$$eval(sel, n => n.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
const ids = p => p.$$eval('#cards a[data-id]', n => n.map(a => a.dataset.id));

test('primo avvio da tastiera; dalla seconda apertura l\'elenco compare senza altri tocchi', async t => {
  server.setGuasto(); server.setDati();
  const { p, ctx } = await apri(t);
  await p.waitForSelector('#p-avvio:not([hidden])');
  assert.equal(await p.$eval('#avvioRegione', s => s.value), 'emilia-romagna', 'regione predefinita');
  // Tab fino al primo settore, Spazio per sceglierlo, poi fino al pulsante e Invio
  for (let i = 0; i < 30 && !(await p.evaluate(() => document.activeElement.dataset?.s === 'lavori')); i++) await p.keyboard.press('Tab');
  await p.keyboard.press('Space');
  for (let i = 0; i < 30 && !(await p.evaluate(() => document.activeElement.matches('#avvioForm [type=submit]'))); i++) await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#cards li');
  assert.match(await p.textContent('#count'), /^\d+ di \d+ gare$/, 'filtro di settore applicato');
  assert.deepEqual(await testi(p, '#active .chip'), ['Lavori']);
  assert.equal(await p.textContent('#regName'), 'Emilia-Romagna');
  assert.equal(await p.textContent('#upd'), 'Dati TED aggiornati il 20 dicembre 2026 alle 06:20');
  // seconda apertura: nuova scheda dello stesso browser
  const { p: q } = await apri(t, { ctx });
  await q.waitForSelector('#cards li', { timeout: 5000 });
  assert.equal(await q.isHidden('#p-avvio'), true);
  assert.deepEqual(await testi(q, '#active .chip'), ['Lavori'], 'settori ricordati');
});

test('elenco: dalla scadenza più vicina, conteggio coerente, gare scadute nascoste', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  const aperte = await p.evaluate(gare => gare.filter(g => globalThis.GARE.primaAperta(g, Date.now())).length, ER.gare);
  assert.equal(await p.textContent('#count'), `${aperte} gare aperte`);
  assert.equal((await ids(p)).length, aperte);
  const ordine = await p.evaluate(gare => { const G = globalThis.GARE; return [...document.querySelectorAll('#cards a[data-id]')].map(a => G.istante(G.primaAperta(gare.find(g => g.id === a.dataset.id), Date.now()).lotto.scad)); }, ER.gare);
  assert.deepEqual(ordine, [...ordine].sort((a, b) => a - b));
  const prima = await testi(p, '#cards li:first-child .ctop .days');
  assert.deepEqual(prima, ['Domani']);
  // il 21 dicembre alle 10:30 la gara 858789-2026 (scadenza 21/12 ore 10:00) è scaduta dopo l'ultimo aggiornamento
  assert.ok((await ids(p)).includes('ted:858789-2026'));
  const { p: dopo } = await apri(t, { ora: Date.UTC(2026, 11, 21, 9, 30) }); await avvia(dopo);
  assert.ok(!(await ids(dopo)).includes('ted:858789-2026'));
  const aperteDopo = await dopo.evaluate(gare => gare.filter(g => globalThis.GARE.primaAperta(g, Date.now())).length, ER.gare);
  assert.ok(aperteDopo < aperte); assert.equal(await dopo.textContent('#count'), `${aperteDopo} gare aperte`);
});

test('scheda: oggetto, ente, importo, giorni, scadenza con ora, settore, provincia, fonte con link', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  const card = p.locator('#cards li', { has: p.locator('a[data-id="ted:876278-2026"]') });
  const s = (await card.innerText()).replace(/\s+/g, ' ');
  assert.match(s, /45 giorni/); assert.match(s, /Verde, pulizie e ambiente/);
  assert.match(s, /PROCEDURA DI GARA APERTA AI SENSI DELL’ART\. 71/);
  assert.match(s, /PARMA INFRASTRUTTURE S\.P\.A · Parma/);
  assert.match(s, /Scadenza 3 feb, 12:00/); assert.match(s, /Importo 1,48 mln €/);
  assert.equal(await card.locator('.src a').getAttribute('href'), 'https://ted.europa.eu/it/notice/-/detail/876278-2026');
  assert.equal(await card.locator('.src a').textContent(), 'TED 876278-2026');
  const senza = p.locator('#cards li', { has: p.locator('a[data-id="ted:848312-2026"]') });
  assert.match(await senza.textContent(), /Importo non indicato/);
});

test('filtri: provincia, fascia d\'importo, testo libero, settori', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  const tutte = (await ids(p)).length;
  await p.click('#fBtn');
  const opzioni = await p.$$eval('#fProv option', o => o.map(x => x.value).filter(v => v && v !== '-'));
  assert.ok(opzioni.length >= 5 && opzioni.every(v => v.startsWith('ITH5')), 'solo province dell\'Emilia-Romagna: ' + opzioni.join(' '));
  assert.ok(ER.gare.some(g => g.prov.some(x => !x.nuts.startsWith('ITH5'))), 'i dati di prova contengono gare su più regioni');
  await p.selectOption('#fProv', 'ITH52');
  const parma = await ids(p);
  assert.ok(parma.length > 0 && parma.length < tutte);
  assert.ok(parma.every(id => ER.gare.find(g => g.id === id).prov.some(x => x.nuts === 'ITH52')));
  await p.selectOption('#fImp', 'na');
  assert.deepEqual(await ids(p), ['ted:848312-2026']);
  await p.click('#active .chip >> text=Importo non indicato');
  assert.deepEqual(await ids(p), parma);
  await p.selectOption('#fProv', '');
  await p.fill('#q', 'forli');
  assert.ok((await ids(p)).includes('ted:858789-2026'));
  await p.fill('#q', '');
  await p.click('#fSet [data-s=informatica]');
  assert.ok((await ids(p)).every(id => ER.gare.find(g => g.id === id).settori.includes('informatica')));
  await p.click('#fReset');
  assert.equal((await ids(p)).length, tutte);
  // estremi cronologici: scadenza fra il 5 e il 31 gennaio 2027, poi pubblicazione
  assert.equal(await p.getAttribute('#fDal', 'min'), '2026-12-20', 'per la scadenza il calendario parte da oggi');
  await p.fill('#fDal', '2027-01-05'); await p.fill('#fAl', '2027-01-31');
  const gennaio = await ids(p);
  assert.ok(gennaio.length > 0 && gennaio.length < tutte);
  const primaScad = id => ER.gare.find(g => g.id === id).lotti.map(l => l.scad).filter(x => x >= '2026-12-20').sort()[0].slice(0, 10);
  assert.ok(gennaio.every(id => primaScad(id) >= '2027-01-05' && primaScad(id) <= '2027-01-31'));
  assert.match((await testi(p, '#active')).join(' '), /Scadenza dal 5 gen 2027 al 31 gen 2027/);
  await p.selectOption('#fData', 'pub');
  assert.equal(await p.getAttribute('#fDal', 'min'), '');
  await p.fill('#fDal', '2026-12-01'); await p.fill('#fAl', '2026-12-10');
  const pubblicate = await ids(p);
  assert.ok(pubblicate.length > 0 && pubblicate.every(id => { const d = ER.gare.find(g => g.id === id).pub; return d >= '2026-12-01' && d <= '2026-12-10'; }));
  await p.click('#active .chip >> text=Pubblicate dal 1 dic 2026 al 10 dic 2026');
  assert.equal((await ids(p)).length, tutte); assert.equal(await p.inputValue('#fDal'), '');
  await p.fill('#fAl', '2026-12-31'); await p.click('#fReset');
  assert.equal((await ids(p)).length, tutte); assert.equal(await p.inputValue('#fData'), 'scad');
  assert.equal(await p.isHidden('#fFonteBox'), true, 'filtro per fonte nascosto con la sola fonte TED');
});

test('dettaglio: lotti, link, calendario, condivisione, ritorno all\'elenco', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  await p.focus('#cards li:nth-child(2) a'); const id = await p.$eval('#cards li:nth-child(2) a', a => a.dataset.id);
  await p.keyboard.press('Enter'); await p.waitForSelector('#p-gara:not([hidden])');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'h-gara');
  await p.goBack(); await p.waitForSelector('#p-gare:not([hidden])');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.id), id, 'il focus torna sulla gara di partenza');
  // gara siciliana con 9 lotti, 8 scaduti: indirizzo condiviso, regione diversa da quella scelta
  await p.evaluate(() => location.hash = '#gara/sicilia/ted%3A803764-2025'); await p.waitForSelector('.lots');
  assert.equal(await p.$$eval('.lots li', n => n.length), 9);
  assert.equal(await p.$$eval('.lots .ls.x', n => n.length), 8);
  assert.match(await p.textContent('.kv'), /Scadenza per le offerte23 dicembre 2026 alle 13:00/);
  assert.equal(await p.getAttribute('.links a.pri', 'href'), 'https://ted.europa.eu/it/notice/-/detail/803764-2025');
  assert.ok((await p.$$eval('.links a', n => n.map(a => a.href))).every(h => /^https?:\/\//.test(h)));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Aggiungi al calendario')]);
  assert.equal(dl.suggestedFilename(), 'scadenza-ted-803764-2025.ics');
  const ics = await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8');
  assert.match(ics, /DTSTART;TZID=Europe\/Rome:20261223T130000/);
  await p.click('text=Condividi');
  await p.waitForSelector('#toast:not([hidden])');
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), server.url + '#gara/sicilia/ted%3A803764-2025');
  // gara inesistente
  await p.evaluate(() => location.hash = '#gara/lazio/ted%3A1-2026'); await p.waitForFunction(() => document.querySelector('#h-gara')?.textContent === 'Gara non trovata');
  assert.equal(await p.getAttribute('#detail a', 'href'), 'https://ted.europa.eu/it/notice/-/detail/1-2026');
});

test('gare nuove dopo l\'ultima visita; preferiti salvati sul dispositivo', async t => {
  server.setGuasto(); server.setDati();
  const { p, ctx } = await apri(t); await avvia(p);
  assert.equal(await p.$$eval('.tag.new', n => n.length), 0, 'alla prima visita nessuna gara è nuova');
  // visita precedente senza due gare
  await p.evaluate(() => { const k = 'gare.viste.emilia-romagna'; const v = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v.filter(x => x !== 'ted:876278-2026' && x !== 'ted:858789-2026'))); });
  await p.click('#cards li:first-child .star');
  const { p: q } = await apri(t, { ctx }); await q.waitForSelector('#cards li');
  assert.equal(await q.$$eval('.tag.new', n => n.length), 2);
  assert.match(await q.textContent('#count'), / · 2 nuove$/);
  assert.equal(await q.textContent('#favN'), '1');
  await q.click('#tab-preferiti'); await q.waitForSelector('#favCards li');
  assert.equal(await q.$$eval('#favCards li', n => n.length), 1);
  // dopo la scadenza il preferito resta, con il rimando all'avviso
  const { p: r } = await apri(t, { ctx, ora: Date.UTC(2026, 11, 22), hash: '#preferiti' }); await r.waitForSelector('#favCards li');
  assert.match(await r.textContent('#favCards li'), /Non più in elenco/);
  assert.match(await r.getAttribute('#favCards li a', 'href'), /^https:\/\/ted\.europa\.eu\//);
});

test('dati più vecchi di tre giorni: avviso visibile', async t => {
  server.setGuasto(); server.setDati({ aggiornato: '2026-12-16T05:00:00.000Z' });
  const { p } = await apri(t); await avvia(p);
  assert.equal(await p.isVisible('#stale'), true);
  assert.match(await p.textContent('#stale'), /Dati non aggiornati\. L'ultimo aggiornamento risale a 4 giorni fa/);
  server.setDati({ aggiornato: '2026-12-17T09:00:00.000Z' });
  const { p: q } = await apri(t); await avvia(q);
  assert.equal(await q.isHidden('#stale'), true, 'tre giorni esatti: nessun avviso');
  server.setDati();
});

test('file dei dati non raggiungibile: messaggio e nuovo tentativo, pagina non vuota', async t => {
  server.setDati(); server.setGuasto('emilia-romagna.json');
  const { p } = await apri(t);
  await p.waitForSelector('#p-avvio:not([hidden])'); await p.click('#avvioForm [type=submit]');
  await p.waitForSelector('#loadErr:not([hidden])');
  assert.match(await p.textContent('#loadErr'), /Non riesco a caricare l'elenco \(HTTP 500\)/);
  assert.equal(await p.textContent('#regName'), 'Emilia-Romagna');
  server.setGuasto();
  await p.click('#retry'); await p.waitForSelector('#cards li');
  assert.equal(await p.isHidden('#loadErr'), true);
});

test('testi e link dei dati non attendibili: niente HTML iniettato, solo http e https', async t => {
  const ostile = { id: 'ted:999999-2026', alias: ['ted:999999-2026'], fonti: ['ted'], ted: { numero: '999999-2026', url: 'javascript:window.__x=1' },
    titolo: '<img src=x onerror="window.__x=1">Gara ostile', ente: '<script>window.__x=1</script>', settori: ['altro'], luoghi: ['ITH55'], prov: [{ nuts: 'ITH55', nome: '<b>Bologna</b>' }],
    descr: '<a href="javascript:window.__x=1">clic</a>', lotti: [{ scad: '2026-12-30T12:00', doc: 'javascript:window.__x=1', invio: 'data:text/html,x' }] };
  server.setGuasto(); server.setDati({ extra: [ostile] });
  const { p } = await apri(t); await avvia(p);
  await p.fill('#q', 'ostile');
  assert.equal((await ids(p)).length, 1);
  await p.click('#cards li a'); await p.waitForSelector('#p-gara:not([hidden])');
  assert.equal(await p.$$eval('img, #detail script, #cards script', n => n.length), 0);
  assert.equal(await p.evaluate(() => window.__x), undefined);
  assert.equal(await p.$$eval('a[href]', n => n.filter(a => !/^(https?:|#|gare\/[a-z-]+\/$)/.test(a.getAttribute('href')) && !a.getAttribute('href').startsWith('data:image')).length), 0);
  assert.match(await p.textContent('#h-gara'), /^<img src=x onerror="window.__x=1">Gara ostile$/);
  server.setDati();
});

test('senza regione specificata e Trentino-Alto Adige', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p, 'senza-regione');
  assert.equal(await p.textContent('#regName'), 'Senza regione specificata');
  assert.ok((await ids(p)).length >= 1);
  await p.click('#fBtn');
  assert.deepEqual(await p.$$eval('#fProv option', o => o.map(x => x.value)), ['', '-']);
});

/** rapporto di contrasto WCAG fra il colore del testo e lo sfondo effettivo, per ogni elemento con testo visibile */
const CONTRASTO = () => {
  // rgb(…) con valori 0-255; color(srgb …), che il browser restituisce per color-mix, con valori 0-1
  const rgb = s => { const m = s.replace(/^color\(srgb/, '').match(/[\d.]+/g).map(Number), k = s.startsWith('color(srgb') ? 255 : 1;
    return { r: m[0] * k, g: m[1] * k, b: m[2] * k, a: m[3] ?? 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const sfondo = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return c; } return rgb(getComputedStyle(document.documentElement).backgroundColor); };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue;
    const a = lum(rgb(cs.color)), b = lum(sfondo(el)); const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const grande = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700);
    if (r < (grande ? 3 : 4.5)) out.push(`${el.tagName}.${el.className} "${el.textContent.trim().slice(0, 30)}" ${r.toFixed(2)}`);
  }
  return out;
};
const PICCOLI = () => [...document.querySelectorAll('button, input, select, a.btn, .lnk, .src a, .links a, .tab, .radios label')]
  .filter(e => e.offsetParent && e.getBoundingClientRect().height < 44 && !(e.type === 'radio'))
  .map(e => `${e.tagName}#${e.id}.${e.className} ${Math.round(e.getBoundingClientRect().height)}px`);

for (const scheme of ['light', 'dark']) {
  test(`375 px, tema ${scheme === 'light' ? 'chiaro' : 'scuro'}: niente scorrimento orizzontale, controlli da 44 px, contrasto AA`, async t => {
    server.setGuasto(); server.setDati();
    const { p } = await apri(t, { scheme }); await avvia(p);
    await p.evaluate(() => { const k = 'gare.viste.emilia-romagna'; localStorage.setItem(k, JSON.stringify(JSON.parse(localStorage.getItem(k)).slice(3))); });
    const { p: q } = await apri(t, { scheme, ctx: p.context() }); await q.waitForSelector('#cards li');
    await q.click('#fBtn'); await q.click('#fSet [data-s=lavori]');
    for (const pagina of ['elenco', 'dettaglio', 'info']) {
      if (pagina === 'dettaglio') { await q.evaluate(() => location.hash = '#gara/sicilia/ted%3A803764-2025'); await q.waitForSelector('.lots'); }
      if (pagina === 'info') { await q.click('#tab-info'); await q.waitForSelector('#p-info:not([hidden])'); }
      assert.equal(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'scorrimento orizzontale: ' + pagina);
      assert.deepEqual(await q.evaluate(PICCOLI), [], 'controlli sotto i 44 px: ' + pagina);
      assert.deepEqual(await q.evaluate(CONTRASTO), [], 'contrasto insufficiente: ' + pagina);
    }
  });
}

test('schede con le frecce e tema scelto in Info', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  await p.focus('#tab-gare'); await p.keyboard.press('ArrowRight');
  assert.equal(await p.evaluate(() => location.hash), '#preferiti');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'tab-preferiti');
  await p.keyboard.press('End'); assert.equal(await p.evaluate(() => location.hash), '#info');
  await p.check('input[name=tema][value=dark]');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await p.reload(); await p.waitForSelector('#p-info:not([hidden])');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark', 'tema ricordato');
});

test('schermo largo: filtri in colonna laterale, schede su due colonne, barra allineata al contenuto', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t, { width: 1440, height: 900 }); await avvia(p);
  assert.equal(await p.isVisible('#filters'), true, 'filtri aperti senza toccare nulla'); assert.equal(await p.isHidden('#fBtn'), true);
  const r = await p.evaluate(() => { const b = s => document.querySelector(s).getBoundingClientRect();
    const schede = [...document.querySelectorAll('#cards li')].slice(0, 2).map(x => x.getBoundingClientRect());
    return { sw: document.documentElement.scrollWidth, marchio: b('#brand').left, ricerca: b('.search').left, tema: b('#temaBtn').right, conta: b('#count').right,
      filtri: b('#filters').right, primaScheda: schede[0].left, stessaRiga: schede[0].top === schede[1].top, colonne: schede[1].left > schede[0].right }; });
  assert.equal(r.sw, 1440);
  assert.ok(Math.abs(r.marchio - r.ricerca) < 1 && Math.abs(r.tema - r.conta) < 1, 'barra allineata ai bordi del contenuto: ' + JSON.stringify(r));
  assert.ok(r.primaScheda > r.filtri && r.stessaRiga && r.colonne, 'schede su due colonne accanto ai filtri');
  await p.click('#fSet [data-s=lavori]');
  assert.ok((await ids(p)).every(id => ER.gare.find(g => g.id === id).settori.includes('lavori')));
  // il dettaglio usa una colonna più stretta e la barra la segue
  await p.click('#cards li a'); await p.waitForSelector('#h-gara');
  const d = await p.evaluate(() => [document.querySelector('#brand').getBoundingClientRect().left, document.querySelector('#h-gara').getBoundingClientRect().left]);
  assert.ok(Math.abs(d[0] - d[1]) < 1, 'barra allineata al dettaglio: ' + d);
  // tornando a uno schermo stretto i filtri si richiudono dietro il pulsante
  await p.goBack(); await p.waitForSelector('#cards li'); await p.setViewportSize({ width: 375, height: 812 });
  await p.waitForSelector('#filters', { state: 'hidden', timeout: 3000 }); assert.equal(await p.isVisible('#fBtn'), true);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 375);
});

test('pagine per regione: collegamenti dalla pagina d\'avvio, #gare/<regione> apre l\'elenco; caratteri dal sito, nessun servizio esterno', async t => {
  server.setGuasto(); server.setDati();
  const { p, ctx } = await apri(t);
  const esterni = []; p.on('request', r => { if (!r.url().startsWith(server.url)) esterni.push(r.url()); });
  await p.waitForSelector('#p-avvio:not([hidden])');
  const link = await p.$$eval('.perRegione a[href^="gare/"]', a => a.map(x => [x.getAttribute('href'), x.querySelector('.pn').textContent]));
  const attese = (await p.evaluate(() => GARE.REGIONI)).filter(r => r[0] !== 'senza-regione').map(([s, n]) => ['gare/' + s + '/', n]);
  assert.deepEqual(link, attese);
  for (const b of await p.$$('.perRegione a')) assert.ok((await b.boundingBox()).height >= 44);
  // caratteri inclusi nel sito
  await p.evaluate(() => document.fonts.ready);
  const caricati = await p.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family));
  assert.ok(caricati.includes('Inter') && caricati.includes('Space Grotesk'), caricati.join());
  // indirizzo usato dalle pagine statiche
  await p.goto(server.url + '#gare/toscana'); await p.waitForSelector('#cards li');
  assert.equal(await p.textContent('#regName'), 'Toscana'); assert.ok(p.url().endsWith('#gare'));
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('gare.regione'))), 'toscana', 'regione ricordata');
  await p.goto(server.url + '#gare/inesistente'); await p.waitForSelector('#cards li');
  assert.equal(await p.textContent('#regName'), 'Toscana', 'regione sconosciuta ignorata');
  assert.deepEqual(esterni.filter(u => !u.startsWith('https://tile.openstreetmap.org')), []);
});

test('pagina iniziale: numeri, carta e pannelli da meta.json; scheda Home e marchio la riaprono dalle pagine interne', async t => {
  server.setGuasto(); server.setDati({ anac: true });
  const { p } = await apri(t); await p.waitForSelector('#p-avvio:not([hidden])');
  const meta = await p.evaluate(() => fetch('data/meta.json').then(r => r.json()));
  await p.waitForSelector('#carta:not([hidden])'); await p.waitForSelector('#stats:not([hidden])');
  const tot = Object.values(meta.regioni).reduce((t, r) => t + r.gare, 0);
  assert.equal(await p.textContent('#stTot'), new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(tot));
  assert.equal(await p.textContent('#stFonti'), '2 fonti'); assert.equal(await p.textContent('#stFontiL'), 'TED e ANAC');
  assert.match(await p.textContent('#stOra'), /^ore \d\d:\d\d$/);
  // un pannello per regione più «senza regione», con il numero di meta.json; 20 regioni nella carta, fuori dalla tabulazione
  const pan = await p.$$eval('.pan', a => a.map(x => [x.dataset.r, x.querySelector('.pc').textContent]));
  assert.equal(pan.length, 21);
  for (const [r, n] of pan) assert.equal(n, String(meta.regioni[r]?.gare ?? ''), r);
  assert.equal(await p.$$eval('#cartaSvg a[data-r]', a => a.filter(x => x.getAttribute('tabindex') === '-1' && x.querySelector('path').getAttribute('d').length > 50).length), 20);
  assert.match(await p.$eval('#cartaSvg a[data-r=lazio] title', x => x.textContent), /^Lazio: \d+ gare aperte$/);
  // la scheda Home è selezionata; un pannello apre l'elenco interattivo della regione
  assert.equal(await p.getAttribute('#tab-avvio', 'aria-selected'), 'true');
  await p.click('.pan[data-r=emilia-romagna]'); await p.waitForSelector('#cards li');
  assert.equal(await p.textContent('#regName'), 'Emilia-Romagna'); assert.ok(p.url().endsWith('#gare'));
  assert.equal(await p.getAttribute('#tab-gare', 'aria-selected'), 'true');
  // dalle pagine interne si torna alla pagina iniziale con la scheda Home o con il marchio
  await p.click('#tab-avvio'); await p.waitForSelector('#p-avvio:not([hidden])');
  await p.click('#tab-info'); await p.waitForSelector('#p-info:not([hidden])');
  assert.equal(await p.getAttribute('#brand', 'href'), '#avvio');
  await p.click('#brand'); await p.waitForSelector('#p-avvio:not([hidden])');
  // sulla carta un clic apre la regione
  await p.click('#cartaSvg a[data-r=toscana]', { force: true }); await p.waitForSelector('#cards li');
  assert.equal(await p.textContent('#regName'), 'Toscana');
  server.setDati();
});

test('pagina iniziale senza meta.json né carta: restano modulo e nomi delle regioni', async t => {
  server.setGuasto('meta.json'); server.setDati();
  const { ctx } = await apri(t, {}); await ctx.route('**/data/confini/italia.json', r => r.fulfill({ status: 404, body: '' }));
  const { p } = await apri(t, { ctx }); await p.waitForSelector('#p-avvio:not([hidden])');
  await p.waitForTimeout(300);
  assert.equal(await p.isHidden('#stats'), true); assert.equal(await p.isHidden('#carta'), true);
  assert.equal(await p.$$eval('.pan .pc', a => a.filter(x => x.textContent).length), 0);
  assert.equal(await p.$$eval('.pan .pn', a => a.length), 21);
  server.setGuasto();
});

test('elenco: il modulo nella testata cambia regione senza tornare alla pagina iniziale', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  assert.equal(await p.$eval('#cambiaRegione', s => s.value), 'emilia-romagna');
  assert.equal(await p.textContent('#cambiaForm label'), 'Regione');
  await p.selectOption('#cambiaRegione', 'toscana'); await p.click('#cambiaForm [type=submit]');
  await p.waitForFunction(() => document.querySelector('#regName').textContent === 'Toscana');
  assert.ok(p.url().endsWith('#gare')); assert.equal(await p.isHidden('#p-avvio'), true);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('gare.regione'))), 'toscana');
  assert.equal(await p.$eval('#cambiaRegione', s => s.value), 'toscana');
});

test('pagina d\'avvio alla prima visita: la nota sulle fonti segue meta.json prima della scelta della regione', async t => {
  server.setGuasto(); server.setDati({ anac: true });
  const { p } = await apri(t); await p.waitForSelector('#p-avvio:not([hidden])');
  await p.waitForFunction(() => /ANAC/.test(document.querySelector('#p-avvio .trasp').textContent));
  assert.match(await p.textContent('#p-avvio .trasp'), /^L'elenco unisce gli avvisi di TED e di ANAC/);
  assert.match(await p.textContent('#p-avvio .fontiAvvio'), /su TED e sulla Piattaforma di pubblicità legale dell'ANAC, unisce/);
  const { p: q } = await apri(t, {}); server.setDati(); await q.reload(); await q.waitForSelector('#p-avvio:not([hidden])');
  await q.waitForFunction(() => /^TED pubblica/.test(document.querySelector('#p-avvio .trasp').textContent));
  server.setDati();
});

test('anteprima nelle chat: metadati Open Graph con indirizzi assoluti, immagine e icone esistenti', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t);
  const meta = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property], meta[name]')].map(m => [m.getAttribute('property') || m.name, m.content])));
  const SITO = 'https://orazionelson.github.io/eurotenders/';
  assert.equal(meta['og:url'], SITO); assert.equal(meta['og:image'], SITO + 'img/og.png');
  assert.equal(meta['og:title'], "eurotenders: gare d'appalto e bandi aperti, regione per regione"); assert.equal(await p.title(), meta['og:title']); assert.equal(meta['og:locale'], 'it_IT'); assert.equal(meta['twitter:card'], 'summary_large_image');
  assert.equal(meta['og:description'], meta.description); assert.match(meta.description, /TED e ANAC/);
  // le immagini indicate esistono e hanno le misure dichiarate
  const misura = async u => { const r = await p.request.get(new URL(u, server.url).href); assert.equal(r.status(), 200, u); const b = await r.body(); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(await misura('img/og.png'), [Number(meta['og:image:width']), Number(meta['og:image:height'])]);
  const icone = await p.evaluate(() => [...document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon]')].map(l => [l.getAttribute('href'), l.sizes.value]));
  assert.deepEqual(icone.map(i => i[0]), ['img/icona.svg', 'img/icona-32.png', 'img/icona-180.png']);
  assert.deepEqual(await misura('img/icona-32.png'), [32, 32]); assert.deepEqual(await misura('img/icona-180.png'), [180, 180]);
  assert.equal((await p.request.get(server.url + 'img/icona.svg')).status(), 200);
  const ld = JSON.parse(await p.textContent('script[type="application/ld+json"]'));
  assert.equal(ld['@type'], 'WebSite'); assert.equal(ld.url, SITO); assert.equal(ld.description, meta.description);
});

test('barra: collegamento al repository GitHub; sui telefoni «Preferiti» è una stella e conserva il nome', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  const gh = p.locator('#ghBtn');
  assert.equal(await gh.getAttribute('href'), 'https://github.com/orazionelson/eurotenders');
  assert.equal(await gh.getAttribute('aria-label'), 'Codice sorgente su GitHub (si apre in una nuova scheda)');
  assert.equal(await gh.getAttribute('target'), '_blank'); assert.equal(await gh.getAttribute('rel'), 'noopener noreferrer');
  const box = await gh.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
  await p.focus('#ghBtn'); assert.equal(await p.evaluate(() => document.activeElement.id), 'ghBtn', 'raggiungibile da tastiera');
  for (const w of [320, 375, 414]) {
    await p.setViewportSize({ width: w, height: 700 });
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), w, 'barra senza scorrimento a ' + w);
    assert.equal(await p.isVisible('#tab-preferiti .favIco'), true);
    assert.equal((await p.getByRole('tab', { name: 'Preferiti' }).count()), 1, 'nome accessibile a ' + w);
  }
  await p.setViewportSize({ width: 1024, height: 700 });
  assert.equal(await p.isVisible('#tab-preferiti .favIco'), false); assert.equal(await p.isVisible('#tab-preferiti .lbl'), true);
});

test('pulsante del tema nella barra: passa al tema opposto, resta alla riapertura, concorda con Info', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t, { scheme: 'dark' }); await avvia(p);
  const stato = () => p.evaluate(() => ({ tema: document.documentElement.dataset.theme || 'auto', etichetta: document.querySelector('#temaBtn').getAttribute('aria-label'),
    icona: document.querySelector('#temaBtn use').getAttribute('href'), sfondo: getComputedStyle(document.body).backgroundColor }));
  assert.deepEqual(await stato(), { tema: 'auto', etichetta: 'Passa al tema chiaro', icona: '#i-sole', sfondo: 'rgb(14, 17, 20)' }, 'sistema scuro: si offre il chiaro');
  const box = await p.locator('#temaBtn').boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
  await p.focus('#temaBtn'); await p.keyboard.press('Enter');
  assert.deepEqual(await stato(), { tema: 'light', etichetta: 'Passa al tema scuro', icona: '#i-luna', sfondo: 'rgb(255, 255, 255)' });
  await p.reload(); await p.waitForSelector('#cards li');
  assert.equal((await stato()).tema, 'light', 'scelta ricordata');
  await p.click('#tab-info'); assert.equal(await p.isChecked('input[name=tema][value=light]'), true);
  await p.click('#temaBtn'); assert.equal(await p.isChecked('input[name=tema][value=dark]'), true);
  await p.check('input[name=tema][value=auto]');
  assert.deepEqual(await stato(), { tema: 'auto', etichetta: 'Passa al tema chiaro', icona: '#i-sole', sfondo: 'rgb(14, 17, 20)' }, 'Automatico da Info aggiorna il pulsante');
});

test('settori: un colore e un\'icona diversi per ciascuno, nelle schede, nei filtri e nel dettaglio', async t => {
  server.setGuasto(); server.setDati();
  for (const scheme of ['light', 'dark']) {
    const { p } = await apri(t, { scheme }); await avvia(p);
    await p.click('#fBtn');
    const chip = await p.$$eval('#fSet [data-s]', b => b.map(x => ({ s: x.dataset.s, icona: x.querySelector('svg.ico use')?.getAttribute('href'),
      simbolo: !!document.querySelector(x.querySelector('svg.ico use')?.getAttribute('href') || 'x'), colore: getComputedStyle(x.querySelector('svg.ico')).color })));
    assert.equal(chip.length, 11);
    assert.ok(chip.every(c => c.icona === '#i-' + c.s && c.simbolo), 'ogni settore ha la sua icona');
    assert.equal(new Set(chip.map(c => c.colore)).size, 11, scheme + ': colori tutti diversi');
    assert.equal(new Set(chip.map(c => c.icona)).size, 11);
    // schede: bordo e etichetta del primo settore
    const schede = await p.$$eval('#cards li.card', l => l.map(x => ({ id: x.querySelector('a[data-id]').dataset.id, s: x.dataset.settore, tag: x.querySelector('.tag.set')?.dataset.settore,
      icona: x.querySelector('.tag.set use')?.getAttribute('href'), bordo: getComputedStyle(x).borderLeftColor })));
    assert.ok(schede.length > 0 && schede.every(c => c.s === ER.gare.find(g => g.id === c.id).settori[0] && c.tag === c.s && c.icona === '#i-' + c.s));
    assert.equal(schede.find(c => c.s === 'lavori').bordo, chip.find(c => c.s === 'lavori').colore, 'bordo della scheda nel colore del settore');
    if (scheme === 'dark') continue;
    // filtro attivo con icona
    await p.click('#fSet [data-s=lavori]');
    assert.equal(await p.getAttribute('#active .chip[data-settore=lavori] use', 'href'), '#i-lavori');
    await p.click('#fReset'); await p.click('#fBtn');
    // dettaglio: tutti i settori della gara, nessun testo spurio
    const piu = ER.gare.find(g => g.settori.length > 1 && g.lotti.some(l => l.scad >= '2026-12-21'));
    await p.goto(server.url + '#gara/emilia-romagna/' + encodeURIComponent(piu.id)); await p.waitForSelector('#h-gara');
    assert.deepEqual(await p.$$eval('#detail .setv .tag.set', n => n.map(x => x.dataset.settore)), piu.settori);
    assert.doesNotMatch(await p.innerText('#detail'), /\bnull\b|undefined/);
  }
});

test('mappa: province colorate su OpenStreetMap, numeri coerenti con i filtri, scelta di una provincia', async t => {
  server.setGuasto(); server.setDati();
  const { p } = await apri(t); await avvia(p);
  const tutte = (await ids(p)).length;
  const tessere = []; p.on('request', r => r.url().startsWith('https://tile.openstreetmap.org/') && tessere.push(r.url()));
  assert.equal(await p.isHidden('#mapBox'), true);
  await p.click('.vista [data-vista=mappa]');
  await p.waitForSelector('#map path.prov'); await p.waitForSelector('.leaflet-tooltip.mapNum');
  assert.equal(await p.isHidden('#cards'), true); assert.equal(await p.getAttribute('.vista [data-vista=mappa]', 'aria-pressed'), 'true');
  assert.equal(await p.locator('#map path.prov').count(), 9, 'nove province dell\'Emilia-Romagna');
  assert.ok(tessere.length > 0, 'tessere richieste a OpenStreetMap');
  assert.match(await p.innerText('.leaflet-control-attribution'), /OpenStreetMap.*ISTAT/s);
  assert.match(await p.$eval('#p-info', n => n.textContent), /cartografia di OpenStreetMap[\s\S]*server di OpenStreetMap, che ricevono l'indirizzo IP/);
  // numeri delle province uguali ai conteggi dei dati
  const attesi = {}; for (const g of ER.gare.filter(g => g.lotti.some(l => l.scad >= '2026-12-20T09:01'))) for (const x of g.prov.filter(x => x.nuts.startsWith('ITH5'))) attesi[x.nome] = (attesi[x.nome] || 0) + 1;
  const voci = Object.fromEntries((await p.$$eval('#provList button', b => b.map(x => [x.firstChild.textContent.trim(), +x.querySelector('small').textContent]))));
  delete voci['Provincia non indicata']; assert.deepEqual(voci, attesi);
  assert.equal((await testi(p, '.leaflet-tooltip.mapNum')).map(Number).sort((a, b) => a - b).join(), [...Object.values(attesi), ...Array(9 - Object.keys(attesi).length).fill(0)].sort((a, b) => a - b).join());
  const max = Math.max(...Object.values(attesi));
  assert.equal(await p.locator('#map path.prov.c5').count(), Object.values(attesi).filter(n => n === max).length, 'la provincia con più gare ha il colore più intenso');
  // un filtro cambia i numeri
  await p.click('#fBtn'); await p.click('#fSet [data-s=lavori]');
  const conLavori = await p.$$eval('#provList button small', n => n.reduce((s, x) => s + +x.textContent, 0));
  assert.ok(conLavori < Object.values(attesi).reduce((a, b) => a + b, 0));
  await p.click('#fReset'); await p.click('#fBtn');
  // tocco su una provincia: scheda con il numero e passaggio all'elenco filtrato
  await p.locator('#map path.prov.c5').first().click();
  await p.waitForSelector('.leaflet-popup-content button');
  assert.match(await p.innerText('.leaflet-popup-content'), /Bologna\s+\d+ gare aperte con i filtri attivi/);
  await p.click('.leaflet-popup-content button');
  assert.equal(await p.isVisible('#cards'), true); assert.equal(await p.getAttribute('.vista [data-vista=elenco]', 'aria-pressed'), 'true');
  const bologna = await ids(p);
  assert.ok(bologna.length === attesi.Bologna && bologna.every(id => ER.gare.find(g => g.id === id).prov.some(x => x.nuts === 'ITH55')));
  assert.match((await testi(p, '#active')).join(' '), /Bologna/);
  // elenco delle province sotto la mappa, da tastiera
  await p.click('#active .chip >> text=Bologna'); assert.equal((await ids(p)).length, tutte);
  await p.click('.vista [data-vista=mappa]'); await p.waitForSelector('#provList button');
  await p.focus('#provList button >> text=Parma'); await p.keyboard.press('Enter');
  assert.ok((await ids(p)).every(id => ER.gare.find(g => g.id === id).prov.some(x => x.nuts === 'ITH52')));
  // la vista scelta resta alla riapertura
  await p.click('.vista [data-vista=mappa]'); await p.reload(); await p.waitForSelector('#map path.prov');
  assert.equal(await p.isHidden('#cards'), true);
  await p.click('.vista [data-vista=elenco]');
});

test('mappa non disponibile: messaggio, l\'elenco delle province funziona', async t => {
  server.setDati(); server.setGuasto('vendor/leaflet/leaflet.js');
  t.after(() => server.setGuasto());
  const { p } = await apri(t); await avvia(p);
  await p.click('.vista [data-vista=mappa]');
  await p.waitForSelector('#mapErr:not([hidden])');
  assert.match(await p.innerText('#mapErr'), /Mappa non disponibile.*province qui sotto/);
  assert.equal(await p.isHidden('#map'), true);
  await p.click('#provList button >> text=Parma');
  assert.ok((await ids(p)).length > 0); assert.equal(await p.isVisible('#cards'), true);
});

test('ANAC attiva: fonti e soglia nei filtri, collegamenti a entrambe, avviso di trasparenza; spenta: nessuna traccia', async t => {
  server.setDati({ anac: true });
  t.after(() => server.setDati());
  const { p, ctx } = await apri(t);
  await avvia(p);
  assert.match(await p.textContent('#upd'), /^Dati TED e ANAC aggiornati il 20 dicembre 2026/);
  const trasp = await p.textContent('#p-gare .trasp');
  assert.match(trasp, /unisce gli avvisi di TED e di ANAC/); assert.match(trasp, /non comprende gli affidamenti diretti senza bando/);
  await p.click('#fBtn');
  assert.equal(await p.isVisible('#fFonteBox'), true); assert.equal(await p.isVisible('#fSogliaBox'), true);
  const tutte = (await ids(p)).length;
  await p.selectOption('#fSoglia', 'sotto');
  const sotto = await p.$$eval('#cards li', n => n.map(li => li.innerText));
  assert.ok(sotto.length > 0 && sotto.length < tutte);
  assert.ok(sotto.every(x => /Sotto soglia europea/.test(x) && /Fonte: ANAC/.test(x) && !/TED \d/.test(x)), 'solo schede ANAC sotto soglia');
  assert.match((await testi(p, '#active')).join(' '), /Sotto soglia europea/, 'filtro attivo mostrato');
  await p.selectOption('#fSoglia', '');
  await p.selectOption('#fFonte', 'entrambe');
  const fuse = await p.$$eval('#cards li .src', n => n.map(x => [...x.querySelectorAll('a')].map(a => a.textContent)));
  assert.ok(fuse.length > 0 && fuse.every(l => l.length === 2 && /^TED \d+-\d{4}$/.test(l[0]) && l[1] === 'ANAC'));
  // dettaglio di una gara solo ANAC
  await p.selectOption('#fFonte', 'anac');
  await p.click('#cards li a[data-id]');
  await p.waitForSelector('#p-gara:not([hidden]) h1');
  const link = await p.$$eval('#detail .links a', n => n.map(a => [a.textContent, a.className, a.getAttribute('href')]));
  assert.equal(link[0][0], 'Avviso su ANACPubblicità a valore legale'); assert.equal(link[0][1], 'pri');
  assert.match(link[0][2], /^https:\/\/pubblicitalegale\.anticorruzione\.it\/bandi\/[0-9a-f-]{36}$/);
  assert.match(await p.textContent('#detail'), /Fonte: ANAC, Piattaforma di pubblicità a valore legale/);
  assert.doesNotMatch(await p.textContent('#detail .note'), /European Union/);
  await p.goto(server.url + '#info');
  assert.equal(await p.isVisible('#p-info .conAnac'), true);
  assert.match(await p.innerText('#p-info'), /affidamenti diretti senza bando[\s\S]*non affiliato all'Unione europea né ad ANAC\./);
  // ANAC spenta: stessi testi e filtri della versione solo TED, anche dopo una visita con ANAC
  server.setDati();
  const q = await ctx.newPage(); await q.clock.setFixedTime(new Date(NOW)); await q.goto(server.url + '#gare'); await q.waitForSelector('#cards li');
  await q.click('#fBtn');
  assert.equal(await q.isVisible('#fSogliaBox'), false); assert.equal(await q.isVisible('#fFonteBox'), false);
  assert.match(await q.textContent('#p-gare .trasp'), /^TED pubblica soprattutto le gare sopra le soglie europee/);
  assert.match(await q.textContent('#upd'), /^Dati TED aggiornati/);
  await q.goto(server.url + '#info');
  assert.equal(await q.isVisible('#p-info .conAnac'), false);
  assert.doesNotMatch(await q.innerText('#p-info'), /ANAC/, 'nessun testo visibile su ANAC');
});
