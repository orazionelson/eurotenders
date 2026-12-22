// Prove unitarie: raccolta TED su avvisi reali, verifiche della raccolta con risposte simulate, unione e ripartizione,
// funzioni della pagina (script#core di index.html). Nessuna richiesta di rete. Esecuzione: node --test unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ted from '../scripts/ted.mjs';
import { costruisci, ripartisci, unisciFonti, oggiRoma, statoFonte } from '../scripts/unisci.mjs';
import { testo, link, importo, regioniDa, settoriDa, scriviJson, ErroreRaccolta, REGIONI, PROVINCE } from '../scripts/comune.mjs';
import { daUtm32, semplifica, area } from '../scripts/tabelle/confini.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const AVVISI = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'ted-avvisi.json'), 'utf8')).notices;
const PARTENZA = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'ted-richiesta-di-partenza.json'), 'utf8'));
const avviso = n => { const a = AVVISI.find(x => x['publication-number'] === n); assert.ok(a, 'manca nei dati di prova: ' + n); return a; };
const gara = n => ted.normalizza(structuredClone(avviso(n)));
const NOW = Date.UTC(2026, 11, 20, 8, 0);   // 20 dicembre 2026, 9:00 a Roma

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
new Function(html.match(/<script id="core">([\s\S]*?)<\/script>/)[1])();
const G = globalThis.GARE;

// ---------- casi reali di TED

test('entità HTML e fuso incoerente con la stagione: 876278-2026', () => {
  const g = gara('876278-2026');
  assert.match(g.titolo, /DELL’ART\. 71/);
  assert.doesNotMatch(JSON.stringify(g), /&#\d+;/);
  assert.equal(g.lotti[0].scad, '2027-02-03T12:00', 'ora come dichiarata');
  assert.equal(g.lotti[0].fuso, '+02:00', 'fuso dichiarato conservato, anche se a febbraio in Italia vale +01:00');
  assert.equal(G.dataLunga(g.lotti[0].scad), '3 febbraio 2027 alle 12:00');
  assert.deepEqual(g.prov, [{ nuts: 'ITH52', nome: 'Parma' }]);
  assert.deepEqual(g.settori, ['ambiente']);
});

test('importo assente: nessun importo, mai 0', () => {
  for (const n of ['848312-2026', '832899-2026', '880123-2026']) {
    const g = gara(n);
    assert.equal(g.importo, undefined, n); assert.equal(g.valuta, undefined, n);
    assert.ok(g.lotti.every(l => l.importo === undefined), n);
  }
  assert.equal(importo('0'), null); assert.equal(importo('0.00'), null); assert.equal(importo(''), null); assert.equal(importo('1479200.00'), 1479200);
  assert.equal(G.importoPieno(null), null);
});

test('importo della procedura e dei lotti', () => {
  const g = gara('876278-2026');
  assert.equal(g.importo, 1479200); assert.equal(g.valuta, 'EUR');
  assert.equal(G.importoBreve(1820382.69, 'EUR'), '1,82 mln €');
  assert.equal(G.importoBreve(462033, 'EUR'), '462.033 €');
  assert.equal(G.importoPieno(1479200, 'EUR'), '1.479.200,00 €');
});

test('più lotti con scadenze diverse: prima scadenza ancora aperta e altre segnalate', () => {
  const g = gara('803764-2025');            // 9 lotti: 8 scaduti a gennaio 2026, uno al 23 dicembre 2026
  assert.equal(g.lotti.length, 9);
  const pa = G.primaAperta(g, NOW);
  assert.equal(pa.lotto.scad, '2026-12-23T13:00'); assert.equal(pa.lotto.id, 'LOT-0004'); assert.equal(pa.altre, 0); assert.equal(pa.aperti, 1);
  const h = gara('630545-2026');            // due lotti: 6/10/2026 (scaduto) e 6/10/2027
  assert.equal(G.primaAperta(h, NOW).lotto.scad.slice(0, 10), '2027-10-06');
  assert.equal(G.primaAperta(h, Date.UTC(2026, 8, 1)).altre, 1, 'a settembre entrambi i lotti erano aperti');
});

test('date palesemente errate restano come dichiarate', () => {
  const g = gara('569870-2025');
  assert.deepEqual(g.lotti.map(l => l.scad.slice(0, 4)), ['2099', '2017', '2017']);
  assert.equal(G.primaAperta(g, NOW).lotto.scad.slice(0, 4), '2099');
});

test('testi multilingua: italiano, altrimenti la lingua originale', () => {
  const pol = gara('832899-2026');
  assert.equal(pol.lingua, 'pol'); assert.match(pol.titolo, /^Zapewnienie/);
  const bil = ted.normalizza(structuredClone(AVVISI.find(n => n['title-proc'].deu && n['title-proc'].ita)));
  assert.equal(bil.lingua, 'ita');
  assert.deepEqual(ted.inLingua({ eng: ['a', 'b'] }, 1), { t: 'b', l: 'eng' });
  assert.deepEqual(ted.inLingua(undefined), { t: '', l: null });
});

test('titolo assente: si usa la descrizione', () => {
  const a = structuredClone(avviso('876278-2026')); delete a['title-proc'];
  const g = ted.normalizza(a);
  assert.match(g.titolo, /^GESTIONE E MANUTENZIONE AREE VERDI/); assert.equal(g.descr, undefined, 'descrizione non ripetuta');
});

test('luoghi: regioni, province, estero, solo Italia, extra-regio', () => {
  assert.deepEqual(regioniDa(avviso('832899-2026')['place-of-performance']), ['emilia-romagna'], '"anyw" e GBR non sono regioni');
  assert.deepEqual(regioniDa(['ITA']), []); assert.deepEqual(regioniDa(['ITZZZ', 'ITA']), []);
  assert.deepEqual(regioniDa(['ITH10', 'ITH20', 'ITA']), ['trentino-alto-adige']);
  const soloIta = AVVISI.find(n => n['place-of-performance'].every(p => p === 'ITA' || !p.startsWith('IT')));
  const perRegione = ripartisci([ted.normalizza(structuredClone(soloIta))], '2026-01-01');
  assert.equal(perRegione['senza-regione'].length, 1);
  const multi = AVVISI.find(n => new Set(n['place-of-performance'].filter(p => /^IT[A-Z]\d/.test(p)).map(p => p.slice(0, 4))).size > 1);
  const rs = regioniDa(multi['place-of-performance']); assert.ok(rs.length >= 2);
  const r2 = ripartisci([ted.normalizza(structuredClone(multi))], '2026-01-01');
  for (const r of rs) assert.equal(r2[r].length, 1, 'compare in ogni regione: ' + r);
  assert.equal(r2[rs[0]][0].luoghi, undefined, 'i codici grezzi non vanno nei file della pagina');
});

test('settori dalle prime due cifre di tutti i CPV', () => {
  assert.deepEqual(settoriDa(['71631450', '77312000']), ['progettazione', 'ambiente']);
  assert.deepEqual(settoriDa(['48000000', '72000000']), ['informatica']);
  assert.deepEqual(settoriDa(['50110000']), ['altro']);
  assert.deepEqual(settoriDa([]), ['altro']);
});

test('procedure ristrette con la sola scadenza per le domande; sistemi dinamici', () => {
  const g = gara('280459-2025');
  assert.equal(g.procedura, 'restricted');
  assert.ok(g.lotti.every(l => l.tipo === 'domande'));
  assert.equal(g.lotti[0].scad, '2028-09-16T23:59');
  assert.equal(g.dps, true);
  assert.equal(gara('876278-2026').lotti[0].tipo, 'offerte');
});

test('sospensione per ricorso e modifiche', () => {
  assert.equal(gara('828046-2026').sospesa, true);
  assert.equal(gara('828046-2026').modifica, undefined);
  const mod = AVVISI.find(n => n['change-reason-code'] === 'update-add');
  assert.equal(ted.normalizza(structuredClone(mod)).modifica, 'update-add');
});

test('annullamenti esclusi nella query', () => {
  assert.match(ted.CONDIZIONE, /AND NOT change-reason-code=cancel$/);
  assert.equal(ted.QUERY_NAZIONALE, `(place-of-performance IN (ITA) OR (buyer-country IN (ITA) AND place-of-performance IN (anyw anyw-eea 00))) AND ${ted.CONDIZIONE} SORT BY publication-number`);
  assert.equal(ted.QUERY_NON_INDICATO, `buyer-country IN (ITA) AND place-of-performance IN (anyw anyw-eea 00) AND NOT place-of-performance IN (ITA) AND ${ted.CONDIZIONE}`);
  assert.equal(ted.query(['ITH1', 'ITH2']).startsWith('place-of-performance IN (ITH1 ITH2) AND'), true);
  assert.ok(ted.FIELDS.length * 250 <= 10000, 'limite di 10.000 campi per pagina');
});

test('versioni superate: resta la più recente; avvisi distinti della stessa procedura restano', () => {
  const out = new Set(ted.senzaVersioniSuperate(AVVISI).map(n => n['publication-number']));
  // 834145 (scadenza 28/12) superato da 864283 (14/01); 869031 superato da 883079
  assert.ok(!out.has('834145-2026') && out.has('864283-2026'));
  assert.ok(!out.has('869031-2026') && out.has('883079-2026'));
  // Comune di Arenzano: due avvisi distinti (lotti diversi) con lo stesso procedure-identifier
  assert.ok(out.has('778964-2026') && out.has('794269-2026'));
  assert.equal(AVVISI.length - out.size, 2);
  // catena con rimando per identificativo e versione ("uuid-01") invece che per numero
  const base = avviso('876278-2026');
  const v1 = { ...base, 'publication-number': '1-2026', 'notice-identifier': 'aaaa', 'publication-date': '2026-10-01+02:00', 'change-notice-version-identifier': undefined };
  const v2 = { ...base, 'publication-number': '2-2026', 'notice-identifier': 'bbbb', 'publication-date': '2026-10-05+02:00', 'change-notice-version-identifier': 'aaaa-01' };
  const v3 = { ...base, 'publication-number': '3-2026', 'notice-identifier': 'cccc', 'publication-date': '2026-10-09+02:00', 'change-notice-version-identifier': 'aaaa-01' };
  assert.deepEqual(ted.senzaVersioniSuperate([v1, v2, v3]).map(n => n['publication-number']), ['3-2026']);
  // i numeri superati restano come alias, senza modificare gli avvisi letti
  const tenuto = ted.senzaVersioniSuperate(AVVISI).find(n => n['publication-number'] === '864283-2026');
  assert.deepEqual(ted.normalizza(tenuto).alias, ['ted:864283-2026', 'ted:834145-2026']);
  assert.equal(avviso('864283-2026').superati, undefined);
  assert.deepEqual(ted.senzaVersioniSuperate([v1, v2, v3])[0].superati, ['1-2026', '2-2026']);
});

test('enti italiani con luogo «ovunque» o non indicato: senza regione', () => {
  const n = { ...structuredClone(avviso('876278-2026')), 'publication-number': '900001-2026', 'place-of-performance': ['anyw', 'anyw'] };
  const g = ted.normalizza(n);
  assert.deepEqual(g.luoghi, []); assert.equal(g.prov.length, 0);
  assert.equal(ripartisci([g], '2026-12-20')['senza-regione'].length, 1);
  assert.equal(ted.conteggiLocali([n, avviso('876278-2026')])[ted.LUOGO_NON_INDICATO], 1);
});

test('link: solo http e https; nomi di dominio senza schema completati', () => {
  assert.equal(link('www.start.toscana.it'), 'https://www.start.toscana.it/');
  assert.equal(link('WWW.START.TOSCANA.IT'), 'https://www.start.toscana.it/');
  assert.equal(link('HTTPS://Example.it/a?b=1'), 'https://example.it/a?b=1');
  assert.equal(link('javascript:alert(1)'), null);
  assert.equal(link('data:text/html,x'), null);
  assert.equal(link('mailto:x@y.it'), null);
  assert.equal(link('vedi il bando'), null);
  assert.equal(link(undefined), null);
  const senza = AVVISI.find(n => [...(n['document-url-lot'] || []), ...(n['submission-url-lot'] || [])].some(u => !/^https?:/i.test(u)));
  const g = ted.normalizza(structuredClone(senza));
  assert.ok(g.lotti.some(l => l.invio || l.doc));
  assert.ok(g.lotti.every(l => (!l.doc || /^https?:\/\//.test(l.doc)) && (!l.invio || /^https?:\/\//.test(l.invio))));
});

test('testi: entità doppie, caratteri di controllo, spazi', () => {
  assert.equal(testo('L&amp;#8217;ente &egrave; &#x20AC;'), 'L’ente è €');
  assert.equal(testo('a\u0007b   c\r\n\r\n\r\n\r\nd'), 'ab c\n\nd');
  assert.equal(testo('<b>non è HTML da interpretare</b>'), '<b>non è HTML da interpretare</b>', 'resta testo: la pagina usa textContent');
  assert.equal(testo(null), '');
});

test('la risposta reale della richiesta di partenza si normalizza tutta', () => {
  assert.equal(PARTENZA.notices.length, 99);
  const gare = PARTENZA.notices.map(n => ted.normalizza(structuredClone(n)));
  assert.ok(gare.every(g => g.id.startsWith('ted:') && g.alias[0] === g.id && g.ted.url.startsWith('https://ted.europa.eu/it/notice/-/detail/')));
  assert.ok(gare.every(g => g.lotti.length && g.lotti.every(l => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(l.scad))));
  assert.equal(gare.filter(g => g.importo === undefined).length, 3);
  assert.ok(gare.every(g => regioniDa(g.luoghi).includes('emilia-romagna')));
});

// ---------- verifiche della raccolta, con risposte simulate

function finto(rispondi) {
  const chiamate = [];
  const f = async (url, opt) => { const body = JSON.parse(opt.body); chiamate.push(body); const r = await rispondi(body, chiamate.length);
    if (r instanceof Error) throw r;
    return { ok: r.status === 200, status: r.status, text: async () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }; };
  f.chiamate = chiamate; return f;
}
const pagina = (notices, total) => ({ status: 200, body: { notices, totalNoticeCount: total, timedOut: false } });
const opz = f => ({ fetch: f, attesa: 0, pausa: 0, attesaRipetizione: 0 });

test('pagine che si sovrappongono: la raccolta fallisce', async () => {
  const a = Array.from({ length: 300 }, (_, i) => ({ ...AVVISI[0], 'publication-number': `${i + 1}-2026` }));
  const f = finto(b => b.page === 1 ? pagina(a.slice(0, 250), 300) : pagina(a.slice(200, 250), 300));
  await assert.rejects(ted.leggiTutto('q', opz(f)), e => e instanceof ErroreRaccolta && /letti 250 avvisi distinti su 300/.test(e.message));
});

test('errori temporanei: nuovi tentativi; errori definitivi: stop', async () => {
  let f = finto((b, n) => n < 3 ? { status: 503, body: 'no' } : pagina([], 0));
  assert.equal((await ted.cerca({}, opz(f))).totalNoticeCount, 0); assert.equal(f.chiamate.length, 3);
  f = finto(() => new TypeError('fetch failed'));
  await assert.rejects(ted.cerca({}, opz(f)), /TED non risponde dopo 4 tentativi/);
  f = finto(() => ({ status: 400, body: '{"message":"QUERY_SYNTAX_ERROR"}' }));
  await assert.rejects(ted.cerca({}, opz(f)), /HTTP 400/); assert.equal(f.chiamate.length, 1);
  f = finto(() => ({ status: 200, body: '{"risultati":[]}' }));
  await assert.rejects(ted.cerca({}, opz(f)), /formato della risposta di TED cambiato/);
  f = finto(() => ({ status: 200, body: '<html>manutenzione</html>' }));
  await assert.rejects(ted.cerca({}, opz(f)), /non in JSON/);
});

/** TED simulato: la query nazionale restituisce gli avvisi; le query di conteggio contano per prefisso NUTS */
function tedFinto(avvisi, { sbaglia = () => 0 } = {}) {
  let giro = 0;
  return finto(b => {
    if (/SORT BY/.test(b.query)) { if (b.page === 1) giro++; const s = avvisi.slice((b.page - 1) * b.limit, b.page * b.limit); return pagina(s, avvisi.length); }
    if (b.query === ted.QUERY_NON_INDICATO) return pagina([], avvisi.filter(a => !a['place-of-performance'].some(p => p.startsWith('IT'))).length);
    const codici = /IN \(([^)]+)\)/.exec(b.query)[1].split(' ');
    const n = avvisi.filter(a => a['place-of-performance'].some(p => codici.some(c => p.startsWith(c)))).length;
    return pagina([], n + (codici[0] === 'ITH5' ? sbaglia(giro) : 0));
  });
}

test('raccolta completa: conteggi per regione coincidenti', async () => {
  const ovunque = { ...structuredClone(avviso('876278-2026')), 'publication-number': '900001-2026', 'notice-identifier': 'zzzz', 'procedure-identifier': 'zzzz', 'place-of-performance': ['anyw'] };
  const tutti = [...AVVISI, ovunque];
  const f = tedFinto(tutti);
  const out = await ted.raccogli(opz(f));
  assert.equal(out.totale, tutti.length); assert.equal(out.gare.length, tutti.length - 2); assert.equal(out.versioniSuperate, 2);
  assert.equal(out.conteggi[ted.LUOGO_NON_INDICATO], 1);
  assert.equal(out.conteggi['emilia-romagna'], AVVISI.filter(a => a['place-of-performance'].some(p => p.startsWith('ITH5'))).length);
  assert.equal(f.chiamate.filter(c => c.limit === 1).length, 21, 'un conteggio per regione e uno per il luogo non indicato');
  assert.ok(out.gare.every((g, i, a) => !i || a[i - 1].lotti.map(l => l.scad).sort()[0] <= g.lotti.map(l => l.scad).sort()[0]), 'ordinate per scadenza');
});

test('conteggi diversi da TED: si ripete; se restano diversi la raccolta fallisce', async () => {
  const una = tedFinto(AVVISI, { sbaglia: giro => giro === 1 ? 1 : 0 });
  assert.equal((await ted.raccogli(opz(una))).totale, AVVISI.length);
  const sempre = tedFinto(AVVISI, { sbaglia: () => 1 });
  await assert.rejects(ted.raccogli(opz(sempre)), /emilia-romagna: TED \d+, raccolte \d+/);
});

test('numero di gare anomalo rispetto all\'ultima raccolta valida', async () => {
  await assert.rejects(ted.raccogli({ ...opz(tedFinto(AVVISI.slice(0, 50))), precedente: { totale: 1443 } }), /numero di gare anomalo: 50 contro 1443/);
  await assert.rejects(ted.raccogli({ ...opz(tedFinto([])) }), /non restituisce alcuna gara/);
});

// ---------- guasto della raccolta: i file restano e la pagina continua ad avere dati

test('guasto di TED: ted.json intatto; unisci pubblica gli ultimi dati validi segnalando l\'errore', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eurotenders-'));
  const prima = { v: 2, fonte: 'ted', aggiornato: '2026-12-19T05:00:00.000Z', query: 'q', totale: 3, conteggi: { 'emilia-romagna': 1 },
    gare: [gara('876278-2026'), gara('832899-2026'), gara('803764-2025')] };
  scriviJson(path.join(dir, 'fonti', 'ted.json'), prima);
  const testoPrima = fs.readFileSync(path.join(dir, 'fonti', 'ted.json'), 'utf8');
  const stub = path.join(dir, 'stub.mjs');
  fs.writeFileSync(stub, 'globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => "Bad Request" });');
  const r = spawnSync(process.execPath, ['--import', 'file://' + stub, path.join(root, 'scripts', 'ted.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir }, encoding: 'utf8' });
  assert.equal(r.status, 1); assert.match(r.stdout, /::error::Raccolta TED non riuscita, restano i dati precedenti: TED ha risposto HTTP 400/);
  assert.equal(fs.readFileSync(path.join(dir, 'fonti', 'ted.json'), 'utf8'), testoPrima);
  const u = spawnSync(process.execPath, [path.join(root, 'scripts', 'unisci.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir, TED_ESITO: 'failure' }, encoding: 'utf8' });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const er = JSON.parse(fs.readFileSync(path.join(dir, 'emilia-romagna.json'), 'utf8'));
  assert.ok(er.gare.length >= 1); assert.equal(er.fonti.ted.stato, 'errore'); assert.equal(er.fonti.ted.aggiornato, prima.aggiornato);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  assert.equal(meta.fonti.ted.stato, 'errore'); assert.ok(meta.fonti.ted.erroreDal); assert.deepEqual(meta.fonti.anac, { attiva: false });
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.json')).length, 22, '21 zone e meta.json');
});

test('unione: senza ted.json nessun file; ANAC disattivata ignorata', () => {
  assert.throws(() => costruisci({ ted: null }), /manca data\/fonti\/ted.json/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eurotenders-'));
  const u = spawnSync(process.execPath, [path.join(root, 'scripts', 'unisci.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir }, encoding: 'utf8' });
  assert.equal(u.status, 1); assert.deepEqual(fs.readdirSync(dir), []);
  const t = { v: 2, fonte: 'ted', aggiornato: '2026-12-19T05:00:00Z', totale: 1, conteggi: {}, gare: [gara('876278-2026')] };
  const out = costruisci({ ted: t, anac: null, now: NOW });
  assert.deepEqual(Object.keys(out['emilia-romagna.json'].fonti), ['ted']);
});

test('stato della fonte: errore, ripresa, raccolta non eseguita', () => {
  const f = { fonte: 'ted', aggiornato: '2026-12-18T05:00:00Z', totale: 10 };
  const t1 = Date.UTC(2026, 11, 19), t2 = Date.UTC(2026, 11, 20);
  const e1 = statoFonte(f, 'failure', null, t1);
  assert.equal(e1.stato, 'errore');
  const meta = { fonti: { ted: e1 } };
  assert.equal(statoFonte(f, 'failure', meta, t2).erroreDal, e1.erroreDal, 'l\'errore conserva la data d\'inizio');
  assert.equal(statoFonte(f, 'skipped', meta, t2).stato, 'errore', 'un push in main non cancella l\'errore');
  assert.equal(statoFonte(f, 'skipped', meta, t2).erroreDal, e1.erroreDal);
  assert.equal(statoFonte(f, 'success', meta, t2).stato, 'ok');
  assert.equal(statoFonte(f, 'skipped', { fonti: { ted: { stato: 'ok' } } }, t2).stato, 'ok');
});

test('unione con una scheda ANAC che rimanda a TED: un\'unica gara, identificativo stabile', () => {
  const t = gara('876278-2026');
  const a = { id: 'anac:X1', alias: ['anac:X1'], fonti: ['anac'], ted: { numero: '876278-2026' }, anac: { idAvviso: 'X1', url: 'https://example.org/X1' }, lotti: [] };
  const solo = { id: 'anac:X2', alias: ['anac:X2'], fonti: ['anac'], anac: { idAvviso: 'X2', url: 'https://example.org/X2' }, lotti: [] };
  const out = unisciFonti([t], [a, solo]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].fonti, ['ted', 'anac']); assert.equal(out[0].id, 'anac:X1'); assert.deepEqual(out[0].alias.sort(), ['anac:X1', 'ted:876278-2026']);
  assert.equal(out[0].ted.numero, '876278-2026'); assert.equal(t.id, 'ted:876278-2026', 'la gara di partenza non è modificata');
  assert.equal(G.trova(out, 'ted:876278-2026'), out[0], 'un preferito salvato con l\'identificativo TED si ritrova');
});

test('ripartizione: scarta le gare con tutti i termini passati', () => {
  const g = gara('630545-2026');
  assert.equal(ripartisci([g], '2027-10-07').piemonte.length, 0);
  assert.equal(ripartisci([g], '2027-10-06').piemonte.length, 1, 'il giorno della scadenza resta: l\'ora la valuta la pagina');
  assert.equal(oggiRoma(Date.UTC(2026, 11, 19, 23, 30)), '2026-12-20');
});

// ---------- funzioni della pagina

test('scadenza letta come ora italiana, anche al cambio d\'ora', () => {
  assert.equal(new Date(G.istante('2027-02-03T12:00')).toISOString(), '2027-02-03T11:00:00.000Z');
  assert.equal(new Date(G.istante('2026-07-01T12:00')).toISOString(), '2026-07-01T10:00:00.000Z');
  assert.equal(new Date(G.istante('2027-03-28T03:30')).toISOString(), '2027-03-28T01:30:00.000Z', 'giorno del passaggio all\'ora legale');
  assert.equal(new Date(G.istante('2026-12-21')).toISOString(), '2026-12-21T22:59:00.000Z', 'senza ora: fino a fine giornata');
  assert.ok(Number.isNaN(G.istante('domani')));
});

test('giorni rimanenti a calendario, a Roma', () => {
  const sera = Date.UTC(2026, 11, 20, 22, 30);   // 23:30 a Roma
  assert.equal(G.giorni('2026-12-20T23:59', sera), 0); assert.equal(G.giorniTesto(0), 'Oggi');
  assert.equal(G.giorni('2026-12-21T00:10', sera), 1); assert.equal(G.giorniTesto(1), 'Domani');
  assert.equal(G.giorni('2026-12-21T09:00', Date.UTC(2026, 11, 20, 23, 30)), 0, 'dopo mezzanotte a Roma è già il 21');
  assert.equal(G.giorniTesto(12), '12 giorni');
});

test('una gara scaduta dopo l\'ultimo aggiornamento non ha scadenze aperte', () => {
  const g = gara('876278-2026');
  assert.ok(G.primaAperta(g, G.istante('2027-02-03T11:59')));
  assert.equal(G.primaAperta(g, G.istante('2027-02-03T12:00')), null);
});

test('filtri: testo senza accenti, provincia, fascia d\'importo, settori, fonte', () => {
  const gare = ['876278-2026', '848312-2026', '832899-2026', '858789-2026'].map(gara);
  gare[3].fonti = ['ted', 'anac'];
  const f = o => G.filtra(gare, { q: '', prov: '', imp: '', fonte: '', settori: [], ...o }).map(g => g.ted.numero);
  assert.deepEqual(f({ q: 'forli' }), ['858789-2026'], 'Forlì senza accento');
  assert.deepEqual(f({ q: 'pertinenziali edifici' }), ['876278-2026']);
  assert.deepEqual(f({ q: '77310000' }), ['876278-2026'], 'codice CPV');
  assert.deepEqual(f({ prov: 'ITH52' }), ['876278-2026', '848312-2026']);
  assert.deepEqual(f({ prov: 'ITH58' }), ['858789-2026']);
  assert.deepEqual(f({ imp: 'na' }), ['848312-2026', '832899-2026']);
  assert.deepEqual(f({ imp: '1000000-5000000' }), ['876278-2026', '858789-2026']);
  assert.deepEqual(f({ settori: ['progettazione'] }), ['848312-2026', '858789-2026']);
  assert.deepEqual(f({ settori: ['ambiente', 'arredi'] }), ['876278-2026', '832899-2026', '858789-2026'], 'CPV 39154000: arredi');
  assert.deepEqual(f({ fonte: 'entrambe' }), ['858789-2026']);
  assert.deepEqual(f({ fonte: 'anac' }), ['858789-2026']);
});

test('estremi cronologici: prima scadenza aperta o data di pubblicazione, estremi inclusi', () => {
  const gare = ['876278-2026', '848312-2026', '832899-2026', '858789-2026'].map(gara);
  // scadenze 3/2/2027, 29/1/2027, 5/1/2027, 21/12/2026; pubblicazione 17/12, 7/12, 1/12, 10/12/2026
  const f = o => G.filtra(gare, { q: '', prov: '', imp: '', fonte: '', settori: [], data: 'scad', dal: '', al: '', now: NOW, ...o }).map(g => g.ted.numero);
  assert.deepEqual(f({ dal: '2027-01-05', al: '2027-01-29' }), ['848312-2026', '832899-2026'], 'estremi inclusi');
  assert.deepEqual(f({ dal: '2027-01-29', al: '2027-01-05' }), ['848312-2026', '832899-2026'], 'estremi invertiti');
  assert.deepEqual(f({ al: '2026-12-31' }), ['858789-2026']);
  assert.deepEqual(f({ dal: '2027-02-01' }), ['876278-2026']);
  assert.deepEqual(f({ data: 'pub', dal: '2026-12-07', al: '2026-12-10' }), ['848312-2026', '858789-2026']);
  assert.deepEqual(f({ data: 'pub', al: '2026-12-01' }), ['832899-2026']);
  // la scadenza che conta è la prima ancora aperta: dopo il 21/12 alle 10 la gara 858789 non ha più termini aperti
  assert.deepEqual(f({ al: '2026-12-31', now: Date.UTC(2026, 11, 21, 10, 0) }), []);
});

test('mappa: gare per provincia della regione e classi di colore', () => {
  const gare = ['809806-2026', '839947-2026', '858789-2026', '876278-2026'].map(gara);   // Ravenna+Venezia; cinque regioni; Forlì-Cesena; Parma
  const senzaProv = { ...gara('858789-2026'), prov: [{ nuts: 'ITH36', nome: 'Padova' }] };
  const { conteggi, senza } = G.perProvincia([...gare, senzaProv], ['ITH5']);
  assert.deepEqual(conteggi, { ITH57: 1, ITH54: 1, ITH58: 1, ITH52: 1 }, 'Venezia e le province delle altre regioni non contano');
  assert.equal(senza, 1);
  assert.deepEqual([0, 1, 2, 3, 7, 10].map(n => G.classe(n, 10)), [0, 1, 1, 2, 4, 5]);
  assert.deepEqual([1, 2].map(n => G.classe(n, 2)), [3, 5], 'con due valori le classi restano distinte');
  assert.equal(G.classe(3, 0), 0);
});

test('confini provinciali: tutte le province NUTS3, ciascuna nella sua regione, coordinate in Italia', () => {
  const [lon, lat] = daUtm32([500000, 4982950.4]);
  assert.ok(Math.abs(lon - 9) < 1e-9 && Math.abs(lat - 45) < 1e-5, 'meridiano centrale del fuso 32 a 45° di latitudine');
  const quadrato = [[0, 0], [0, 1000], [1, 1001], [0, 2000], [2000, 2000], [2000, 0], [0, 0]];
  assert.deepEqual(semplifica(quadrato, 50), [[0, 0], [0, 2000], [2000, 2000], [2000, 0], [0, 0]]);
  assert.ok(area(quadrato) < 0, 'anello orario: area negativa');
  const viste = new Set();
  for (const [slug, , nuts] of REGIONI) {
    const fc = JSON.parse(fs.readFileSync(path.join(root, 'data', 'confini', slug + '.json'), 'utf8'));
    const attese = Object.keys(PROVINCE).filter(k => nuts.some(n => k.startsWith(n))).sort();
    assert.deepEqual(fc.features.map(f => f.properties.nuts), attese, slug);
    for (const f of fc.features) {
      viste.add(f.properties.nuts); assert.equal(f.properties.nome, PROVINCE[f.properties.nuts]);
      assert.equal(f.geometry.type, 'MultiPolygon'); assert.ok(f.geometry.coordinates.length > 0, f.properties.nome);
      for (const poly of f.geometry.coordinates) for (const r of poly) {
        assert.ok(r.length >= 4); assert.deepEqual(r[0], r.at(-1), 'anello chiuso');
        for (const [x, y] of r) assert.ok(x > 6.5 && x < 18.6 && y > 35.4 && y < 47.1, `${f.properties.nome}: ${x},${y}`);
      }
    }
  }
  assert.equal(viste.size, Object.keys(PROVINCE).length);
});

test('filtro per provincia: solo le province della regione mostrata', () => {
  const gare = ['809806-2026', '839947-2026', '858789-2026'].map(gara);     // Ravenna+Venezia; cinque regioni; Forlì-Cesena
  const f = o => G.filtra(gare, { q: '', prov: '', imp: '', fonte: '', settori: [], nuts: ['ITH5'], ...o }).map(g => g.ted.numero);
  assert.deepEqual(f({ prov: 'ITH57' }), ['809806-2026']);
  assert.deepEqual(f({ prov: 'ITH36' }), [], 'Venezia non è una provincia dell\'Emilia-Romagna');
  assert.deepEqual(G.provIn(gare[1], ['ITH5']).map(p => p.nuts), ['ITH54']);
  assert.deepEqual(G.provIn(gare[1], []).length, 5, 'senza codici di regione: tutte');
  // gara elencata in regione per un codice NUTS2 o NUTS1, senza province della regione: «Provincia non indicata»
  const soloAltre = { ...gara('809806-2026'), prov: [{ nuts: 'ITH36', nome: 'Padova' }] };
  assert.deepEqual(G.filtra([soloAltre, gare[2]], { q: '', prov: '-', imp: '', fonte: '', settori: [], nuts: ['ITH5'] }).map(g => g.prov[0].nuts), ['ITH36']);
});

test('gare nuove e ricerca per alias', () => {
  const g = { id: 'anac:X', alias: ['anac:X', 'ted:1-2026'] };
  assert.equal(G.nuova(g, null), false, 'alla prima visita nessuna gara è nuova');
  assert.equal(G.nuova(g, new Set(['ted:1-2026'])), false, 'già vista con l\'identificativo TED');
  assert.equal(G.nuova(g, new Set(['ted:2-2026'])), true);
  assert.equal(G.fonteTesto({ fonti: ['ted', 'anac'] }), 'TED e ANAC'); assert.equal(G.fonteTesto({ fonti: ['anac'] }), 'ANAC');
});

test('file .ics: fuso di Roma, testo protetto, righe piegate a 75 byte', () => {
  const g = gara('876278-2026');
  const s = G.ics(g, g.lotti[0], g.ted.url, '20261220T080000Z');
  assert.ok(s.includes('\r\nDTSTART;TZID=Europe/Rome:20270203T120000\r\n'));
  assert.ok(s.includes('UID:ted-876278-2026-LOT-0001@eurotenders'));
  assert.ok(s.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75));
  const unito = s.replace(/\r\n /g, '');
  assert.match(unito, /SUMMARY:Scadenza offerte: PROCEDURA DI GARA APERTA AI SENSI DELL’ART\. 71 DEL D\.LGS\. 36\/2023 TRAMITE PIATTAFORMA TELEMATICA\\, PER/);
  assert.match(unito, /URL:https:\/\/ted\.europa\.eu\/it\/notice\/-\/detail\/876278-2026/);
  assert.match(unito, /TRIGGER:-P1D/);
  assert.ok(s.endsWith('END:VCALENDAR\r\n'));
});
