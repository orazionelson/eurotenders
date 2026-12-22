// Prove del modulo ANAC e dell'unione con TED. Nessuna richiesta di rete: risposte reali salvate in fixtures/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as anac from '../scripts/anac.mjs';
import * as ted from '../scripts/ted.mjs';
import { costruisci, unisciFonti, ripartisci } from '../scripts/unisci.mjs';
import { testo, scriviJson, ErroreRaccolta } from '../scripts/comune.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const leggi = f => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', f), 'utf8'));
const G18 = leggi('anac-2026-12-18-pagina0.json'), G02 = leggi('anac-2026-12-02-pagina0.json');
const TUTTI = [...G18.content, ...G02.content];
const AVVISI_TED = leggi('ted-avvisi.json').notices;
const scheda = id => { const a = TUTTI.find(x => x.idAvviso.startsWith(id)); assert.ok(a, 'manca nei dati di prova: ' + id); return structuredClone(a); };
const garaTed = n => ted.normalizza(structuredClone(AVVISI_TED.find(x => x['publication-number'] === n)));
const lotti = a => a.templates[0].template.sections.find(s => s.name.startsWith('SEZ. C')).items;
const OGGI = '2026-12-20';
const NOW = Date.UTC(2026, 11, 20, 8, 0);

// ---------- formato reale

test('risposte reali: le schede attive si normalizzano senza nomi sconosciuti', () => {
  assert.equal(G18.totalElements, 193); assert.equal(G18.content.length, 100);
  assert.doesNotThrow(() => anac.validaPagina(G18)); assert.doesNotThrow(() => anac.validaPagina(G02));
  const ignoti = new Set();
  const gare = anac.aggiorna([], TUTTI, OGGI, { ignoti });
  assert.deepEqual([...ignoti], []);
  assert.ok(gare.length > 150);
  for (const g of gare) {
    assert.match(g.id, /^anac:[0-9a-f-]{36}$/); assert.ok(g.titolo); assert.deepEqual(g.fonti, ['anac']);
    assert.match(g.anac.url, /^https:\/\/pubblicitalegale\.anticorruzione\.it\/bandi\/[0-9a-f-]{36}$/);
    assert.ok(g.lotti.some(l => l.scad >= OGGI)); assert.ok(g.lotti.every(l => !l.doc || /^https?:\/\//.test(l.doc)));
    assert.ok(g.importo == null || g.importo > 0, 'mai importo 0');
    assert.equal(g.sottoSoglia === true, /^P2_/.test(g.anac.scheda));
  }
  // schede P1: sopra soglia, sempre con il rimando a TED; P2: sotto soglia, mai
  assert.ok(gare.filter(g => !g.sottoSoglia).every(g => g.ted?.numero));
  assert.ok(gare.filter(g => g.sottoSoglia).every(g => !g.ted));
});

test('formato cambiato o risposta non valida: la raccolta si ferma', async () => {
  assert.throws(() => anac.validaPagina({ risultati: [] }), e => e instanceof ErroreRaccolta && /formato della risposta di ANAC cambiato/.test(e.message));
  const senzaLotti = structuredClone(G18); senzaLotti.content[0].templates[0].template.sections.pop();
  assert.throws(() => anac.validaPagina(senzaLotti), /senza la sezione C/);
  const senzaId = structuredClone(G18); delete senzaId.content[3].idAppalto;
  assert.throws(() => anac.validaPagina(senzaId), /senza idAvviso, idAppalto/);
  await assert.rejects(anac.richiesta('u', opz(finto(() => ({ status: 200, body: '<html>manutenzione</html>' })))), /non in JSON/);
});

// ---------- gara presente in entrambe le fonti, solo in ANAC

test('gara in TED e in ANAC: una sola scheda, testi da TED, collegamenti a entrambe', () => {
  const a = anac.normalizza(scheda('1bc34b98')), t = garaTed('876278-2026');
  assert.equal(a.ted.numero, '876278-2026');
  const [g, ...altre] = unisciFonti([t], [a]);
  assert.equal(altre.length, 0);
  assert.deepEqual(g.fonti, ['ted', 'anac']);
  assert.equal(g.titolo, t.titolo); assert.deepEqual(g.cpv, t.cpv); assert.equal(g.importo, t.importo);
  assert.equal(g.ted.url, 'https://ted.europa.eu/it/notice/-/detail/876278-2026'); assert.equal(g.anac.url, a.anac.url);
  assert.deepEqual(g.alias.sort(), [a.id, 'ted:876278-2026'].sort());
  assert.equal(g.lotti[0].scad, '2027-02-03T12:00', 'stesso giorno: resta la scadenza di TED con l\'ora dichiarata');
  assert.equal(g.scadDiscordante, undefined);
});

test('ANAC rimanda a una versione TED superata: si fonde con la versione in vigore', () => {
  const a = scheda('4b7a5aea'); a.attivo = true; a.nuovoAvviso = null;     // nei dati reali è già sostituita da una rettifica
  const g = anac.normalizza(a);
  assert.equal(g.ted.numero, '834145-2026');
  const tenuto = ted.senzaVersioniSuperate(AVVISI_TED).find(n => n['publication-number'] === '864283-2026');
  const out = unisciFonti([ted.normalizza(tenuto)], [g]);
  assert.equal(out.length, 1); assert.deepEqual(out[0].fonti, ['ted', 'anac']); assert.equal(out[0].ted.numero, '864283-2026');
});

test('scadenze diverse fra le fonti: vale la pubblicazione più recente e la gara lo segnala', () => {
  const t = garaTed('876278-2026');
  const a = anac.normalizza(scheda('1bc34b98'));
  const proroga = { ...a, pub: '2026-12-28', lotti: [{ ...a.lotti[0], scad: '2027-02-17T12:00' }] };
  const [g1] = unisciFonti([t], [proroga]);
  assert.deepEqual(g1.scadDiscordante, { ted: '2027-02-03', anac: '2027-02-17' }); assert.equal(g1.lotti[0].scad, '2027-02-17T12:00');
  const vecchia = { ...proroga, pub: '2026-12-01' };
  const [g2] = unisciFonti([t], [vecchia]);
  assert.deepEqual(g2.scadDiscordante, { ted: '2027-02-03', anac: '2027-02-17' }); assert.equal(g2.lotti[0].scad, '2027-02-03T12:00');
});

test('gara solo ANAC, sotto soglia e senza titolo: titolo dalla descrizione', () => {
  const a = scheda('b3f1bd92');
  assert.equal(a.templates[0].template.metadata.titolo, null);
  const g = anac.normalizza(a);
  assert.equal(g.titolo, testo(a.templates[0].template.metadata.descrizione)); assert.equal(g.descr, undefined, 'descrizione uguale al titolo non ripetuta');
  assert.equal(g.sottoSoglia, true); assert.equal(g.ted, undefined);
  const out = unisciFonti([garaTed('876278-2026')], [g]);
  assert.equal(out.length, 2); assert.deepEqual(out[1].fonti, ['anac']);
  // un rimando a un avviso TED fuori dalla raccolta resta come riferimento, senza fondere né dichiarare TED come fonte
  const rif = anac.normalizza(scheda('9187be41'));
  const [solo] = unisciFonti([], [rif]);
  assert.deepEqual(solo.fonti, ['anac']); assert.equal(solo.ted, undefined); assert.equal(solo.tedRif.numero, '877137-2026');
});

// ---------- luoghi

test('luogo: provincia, comune se manca, ITALIA o nulla → senza regione, mai dal nome dell\'ente', () => {
  assert.deepEqual(anac.luogo({ luogo_nuts: 'Ravenna', luogo_istat: 'RAVENNA' }), ['ITH57']);
  assert.deepEqual(anac.luogo({ luogo_istat: 'CERIALE' }), ['ITC32']);
  assert.deepEqual(anac.luogo({ luogo_nuts: 'Latina', luogo_istat: 'ROMA' }), ['ITI44'], 'prevale la provincia');
  assert.deepEqual(anac.luogo({ luogo_nuts: 'Bolzano/Bozen' }), ['ITH10']);
  assert.deepEqual(anac.luogo({ luogo_nuts: "Valle d'Aosta/Vallée d'Aoste" }), ['ITC20']);
  assert.deepEqual(anac.luogo({ luogo_istat: 'SAMONE' }), [], 'comune omonimo in due province');
  assert.deepEqual(anac.luogo({ luogo_nuts: 'Torino', luogo_istat: 'SAMONE' }), ['ITC11']);
  assert.deepEqual(anac.luogo({ luogo_nuts: 'ITALIA' }), []);
  assert.deepEqual(anac.luogo({}), []);
  // caso reale: ITALIA con il comune indicato
  assert.deepEqual(anac.normalizza(scheda('14991f15')).luoghi, ['ITC13']);
  // nessun luogo: la gara va in «Senza regione specificata» anche se il nome dell'ente contiene una città
  const a = scheda('b3f1bd92');
  for (const l of lotti(a)) { l.luogo_nuts = 'ITALIA'; delete l.luogo_istat; }
  const g = anac.normalizza(a);
  assert.match(g.titolo, /LATINA/); assert.deepEqual(g.luoghi, []);
  const r = ripartisci([g], OGGI);
  assert.equal(r['senza-regione'].length, 1); assert.equal(r.lazio.length, 0);
  const ignoti = new Set(); anac.luogo({ luogo_nuts: 'Atlantide' }, ignoti); assert.deepEqual([...ignoti], ['luogo_nuts: Atlantide']);
  // all'estero: il lotto non ha un luogo italiano; la gara solo estera è esclusa, come in TED
  const est = new Set(); assert.deepEqual(anac.luogo({ luogo_nuts: 'Paris', luogo_istat: 'Stato Estero' }, est), [anac.ESTERO]); assert.equal(est.size, 0);
  assert.deepEqual(anac.luogo({ luogo_nuts: "Reggio nell'Emilia" }), ['ITH53'], 'denominazione ufficiale ISTAT');
  assert.deepEqual(anac.luogo({ luogo_nuts: 'Reggio di Calabria' }), ['ITF65']);
  const estera = scheda('1bc34b98'); for (const l of lotti(estera)) { l.luogo_nuts = 'Paris'; l.luogo_istat = 'Stato Estero'; }
  assert.equal(anac.normalizza(estera), null);
  const mista = scheda('ac54ac1a'); lotti(mista)[0].luogo_istat = 'Stato Estero'; delete lotti(mista)[0].luogo_nuts;
  assert.deepEqual(anac.normalizza(mista).luoghi, ['ITC32'], 'gli altri lotti restano in Italia');
});

test('CPV dal nome italiano ufficiale', () => {
  assert.deepEqual(anac.cpvDa('Lavori edili'), ['45262522']);
  assert.deepEqual(anac.cpvDa('  LAVORI   EDILI '), ['45262522']);
  assert.deepEqual(anac.cpvDa('Fotocopiatrici'), ['30121100', '30121200']);
  const ignoti = new Set(); assert.deepEqual(anac.cpvDa('Servizi inesistenti', ignoti), []); assert.equal(ignoti.size, 1);
  const g = anac.normalizza(scheda('50237d55'));
  assert.deepEqual(g.settori, ['trasporti']); assert.deepEqual(g.cpv, ['34630000']);
});

test('termini: ora dichiarata; senza ora si ricava da dataScadenza se cade nello stesso giorno', () => {
  assert.deepEqual(anac.termine('2027-01-22T10:00:00+01:00', '2027-01-22T09:00:00.000+00:00'), { scad: '2027-01-22T10:00', fuso: '+01:00' });
  assert.deepEqual(anac.termine('2027-01-17T11:00:00Z', '2027-01-17T11:00:00.000+00:00'), { scad: '2027-01-17T11:00', fuso: 'Z' });
  assert.deepEqual(anac.termine('2027-02-12+01:00', '2027-02-12T12:00:00.000+00:00'), { scad: '2027-02-12T13:00', fuso: '+01:00' });
  assert.deepEqual(anac.termine('2027-07-12+02:00', '2027-07-12T08:00:00.000+00:00'), { scad: '2027-07-12T10:00', fuso: '+02:00' });
  assert.deepEqual(anac.termine('2027-02-12+01:00', '2027-02-20T12:00:00.000+00:00'), { scad: '2027-02-12', fuso: '+01:00' });
  assert.equal(anac.termine('entro febbraio', null), null);
  const g = anac.normalizza(scheda('9187be41'));          // procedura con termine per gli inviti: domande di partecipazione
  assert.equal(g.lotti[0].tipo, 'domande');
});

// ---------- sostituzioni

test('avviso sostituito da una rettifica: resta la più recente, in qualunque ordine di lettura', () => {
  const orig = scheda('aea7433d'), rett = scheda('7b44aea3');
  assert.equal(orig.attivo, false); assert.equal(orig.nuovoAvviso, rett.idAvviso); assert.equal(orig.idAppalto, rett.idAppalto);
  assert.equal(rett.tipo, 'rettifica');
  for (const ordine of [[orig, rett], [rett, orig]]) {
    const gare = anac.aggiorna([], ordine, OGGI);
    const stesse = gare.filter(g => g.anac.idAppalto === rett.idAppalto);
    assert.equal(stesse.length, 1); assert.equal(stesse[0].id, 'anac:' + rett.idAvviso); assert.equal(stesse[0].modifica, 'rettifica');
  }
  // l'originale letto prima che uscisse la rettifica (allora attivo) viene sostituito, e il suo id resta come alias
  const primaVersione = { ...orig, attivo: true, nuovoAvviso: null };
  const [vecchia] = anac.aggiorna([], [primaVersione], OGGI);
  const [nuova] = anac.aggiorna([vecchia], [rett], OGGI);
  assert.equal(nuova.id, 'anac:' + rett.idAvviso); assert.ok(nuova.alias.includes('anac:' + orig.idAvviso));
  // il recupero che rilegge un giorno più vecchio non riporta indietro la gara
  const [ancora] = anac.aggiorna([nuova], [primaVersione], OGGI);
  assert.equal(ancora.id, 'anac:' + rett.idAvviso);
});

test('avvisi oscurati, non attivi o di tipo sconosciuto non restano', () => {
  const a = scheda('1bc34b98');
  const [g] = anac.aggiorna([], [a], OGGI);
  assert.deepEqual(anac.aggiorna([g], [{ ...a, oscurato: true }], OGGI), []);
  assert.deepEqual(anac.aggiorna([], [{ ...a, attivo: false }], OGGI), []);
  const tipi = new Set();
  assert.deepEqual(anac.aggiorna([g], [{ ...a, idAvviso: 'nuovo', tipo: 'annullamento', dataPubblicazione: '2026-12-19T07:00:00.000+00:00' }], OGGI, { avvisiTipo: tipi }), []);
  assert.deepEqual([...tipi], ['annullamento']);
  assert.deepEqual(anac.aggiorna([g], [], '2027-02-04'), [], 'scaduta: tolta');
});

// ---------- richieste e calendario

function finto(risposta) {
  const chiamate = [];
  const f = async url => {
    chiamate.push(url);
    const r = risposta(url, chiamate.length);
    if (r instanceof Error) throw r;
    return { ok: r.status === 200, status: r.status, text: async () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body) };
  };
  f.chiamate = chiamate; return f;
}
const opz = f => ({ fetch: f, attesa: 0, pausa: 0 });
const pagina = (content, totalElements, totalPages = 1) => ({ status: 200, body: { content, totalElements, totalPages } });
const parametri = u => Object.fromEntries(new URL(u).searchParams);

test('richieste: parametri, ordinamento stabile, nuovi tentativi, errori definitivi', async () => {
  const p = parametri(anac.urlGiorno('2026-12-18', 1));
  assert.deepEqual(p, { dataPubblicazioneStart: '18/12/2026', dataPubblicazioneEnd: '18/12/2026', page: '1', size: '100', codiceScheda: '2,4', sortField: 'idAvviso', sortDirection: 'asc' });
  let f = finto((u, n) => n < 3 ? { status: 503, body: 'no' } : pagina([], 0));
  assert.equal((await anac.richiesta('u', opz(f))).totalElements, 0); assert.equal(f.chiamate.length, 3);
  f = finto(() => new TypeError('fetch failed'));
  await assert.rejects(anac.richiesta('u', opz(f)), /ANAC non risponde dopo 3 tentativi/);
  f = finto(() => ({ status: 404, body: 'Not Found' }));
  await assert.rejects(anac.richiesta('u', opz(f)), /HTTP 404/); assert.equal(f.chiamate.length, 1);
});

test('un giorno su più pagine; pagine che si sovrappongono fanno fallire la lettura', async () => {
  const c = G18.content;
  let f = finto(u => { const n = +parametri(u).page; return pagina(c.slice(n * 60, n * 60 + 60), 100, 2); });
  const r = await anac.leggiGiorno('2026-12-18', opz(f));
  assert.equal(r.avvisi.length, 100); assert.equal(r.richieste, 2);
  f = finto(u => { const n = +parametri(u).page; return pagina(c.slice(n * 30, n * 30 + 30), 100, 2); });
  await assert.rejects(anac.leggiGiorno('2026-12-18', opz(f)), /letti 60 avvisi distinti su 100/);
});

test('giorni da leggere: i nuovi fino a ieri, poi dieci giorni di recupero fino a tre mesi fa', () => {
  let d = anac.giorniDaLeggere(null, OGGI);
  assert.deepEqual(d.nuovi, ['2026-12-19']); assert.equal(d.recupero.length, 10);
  assert.equal(d.recupero[0], '2026-12-18'); assert.equal(d.recupero.at(-1), '2026-12-09'); assert.equal(d.limite, '2026-09-20');
  d = anac.giorniDaLeggere({ primo: '2026-12-09', ultimo: '2026-12-19' }, OGGI);
  assert.deepEqual(d.nuovi, []); assert.equal(d.recupero[0], '2026-12-08');
  d = anac.giorniDaLeggere({ primo: '2026-09-24', ultimo: '2026-12-17' }, OGGI);
  assert.deepEqual(d.nuovi, ['2026-12-18', '2026-12-19']); assert.deepEqual(d.recupero, ['2026-09-23', '2026-09-22', '2026-09-21', '2026-09-20']);
  d = anac.giorniDaLeggere({ primo: '2026-09-20', ultimo: '2026-10-01' }, OGGI);
  assert.equal(d.nuovi.length, 31); assert.equal(d.nuovi[0], '2026-10-02'); assert.deepEqual(d.recupero, []);
});

test('raccolta completa con ANAC simulato: giorni letti, gare scadute tolte, stato del recupero', async () => {
  const perGiorno = { '19/12/2026': G18.content, '02/12/2026': G02.content };
  const f = finto(u => { const c = perGiorno[parametri(u).dataPubblicazioneStart] || []; return pagina(c, c.length); });
  const scaduta = { ...anac.normalizza(scheda('1bc34b98')), id: 'anac:vecchia', anac: { idAppalto: 'vecchio', idAvviso: 'vecchia', pubblicato: '2026-10-01T07:00:00Z' }, lotti: [{ scad: '2026-12-01' }] };
  const out = await anac.raccogli({ ...opz(f), oggi: OGGI, precedente: { v: 2, fonte: 'anac', letti: { primo: '2026-12-05', ultimo: '2026-12-18' }, gare: [scaduta] } });
  assert.equal(f.chiamate.length, 11, 'un giorno nuovo e dieci di recupero, una pagina ciascuno');
  assert.deepEqual(out.letti, { primo: '2026-11-25', ultimo: '2026-12-19' }); assert.equal(out.recuperoCompleto, false);
  assert.equal(out.letture.avvisi, 200); assert.ok(!out.gare.some(g => g.id === 'anac:vecchia'));
  assert.equal(out.totale, out.gare.length); assert.deepEqual(out.ignoti, []);
  await assert.rejects(anac.raccogli({ ...opz(f), oggi: OGGI, precedente: { v: 1 } }), /formato non riconosciuto/);
});

// ---------- servizio non raggiungibile, unione con ANAC attiva o spenta

test('una sola lettura al giorno: un\'esecuzione ripetuta lo stesso giorno non fa richieste', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eurotenders-'));
  scriviJson(path.join(dir, 'fonti', 'anac.json'), { v: 2, fonte: 'anac', aggiornato: new Date().toISOString(), letti: { primo: '2026-12-01', ultimo: '2026-12-18' }, totale: 0, gare: [] });
  const prima = fs.readFileSync(path.join(dir, 'fonti', 'anac.json'), 'utf8');
  const stub = path.join(dir, 'stub.mjs');
  fs.writeFileSync(stub, 'globalThis.fetch = async () => { throw new Error("richiesta non attesa"); };');
  const r = spawnSync(process.execPath, ['--import', 'file://' + stub, path.join(root, 'scripts', 'anac.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir, ANAC_FORZA: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /già letta oggi/);
  assert.equal(fs.readFileSync(path.join(dir, 'fonti', 'anac.json'), 'utf8'), prima);
  const f = spawnSync(process.execPath, ['--import', 'file://' + stub, path.join(root, 'scripts', 'anac.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir, ANAC_FORZA: '1' }, encoding: 'utf8' });
  assert.equal(f.status, 1, 'con ANAC_FORZA=1 la lettura parte (e qui fallisce sullo stub)');
});

test('ANAC non raggiungibile: anac.json intatto; con ANAC attiva si pubblicano le ultime gare valide segnalando l\'errore', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eurotenders-'));
  const gareAnac = anac.aggiorna([], TUTTI, OGGI);
  scriviJson(path.join(dir, 'fonti', 'anac.json'), { v: 2, fonte: 'anac', aggiornato: '2026-12-19T05:00:00.000Z', letti: { primo: '2026-12-01', ultimo: '2026-12-18' }, totale: gareAnac.length, gare: gareAnac });
  scriviJson(path.join(dir, 'fonti', 'ted.json'), { v: 2, fonte: 'ted', aggiornato: '2026-12-20T05:00:00.000Z', query: 'q', totale: 1, conteggi: {}, gare: [garaTed('876278-2026')] });
  const prima = fs.readFileSync(path.join(dir, 'fonti', 'anac.json'), 'utf8');
  const stub = path.join(dir, 'stub.mjs');
  fs.writeFileSync(stub, 'globalThis.fetch = async () => ({ ok: false, status: 403, text: async () => "Forbidden" });');
  const r = spawnSync(process.execPath, ['--import', 'file://' + stub, path.join(root, 'scripts', 'anac.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir }, encoding: 'utf8' });
  assert.equal(r.status, 1); assert.match(r.stdout, /::error::Raccolta ANAC non riuscita, restano i dati precedenti: ANAC ha risposto HTTP 403/);
  assert.equal(fs.readFileSync(path.join(dir, 'fonti', 'anac.json'), 'utf8'), prima);
  const u = spawnSync(process.execPath, [path.join(root, 'scripts', 'unisci.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir, TED_ESITO: 'success', ANAC_ESITO: 'failure', ANAC_ATTIVA: 'true' }, encoding: 'utf8' });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const er = JSON.parse(fs.readFileSync(path.join(dir, 'emilia-romagna.json'), 'utf8'));
  assert.deepEqual(Object.keys(er.fonti), ['ted', 'anac']); assert.equal(er.fonti.anac.stato, 'errore'); assert.equal(er.fonti.ted.stato, 'ok');
  assert.ok(er.gare.some(g => g.fonti.length === 2), 'gara fusa'); assert.ok(er.gare.some(g => g.fonti[0] === 'anac' && g.fonti.length === 1), 'gara solo ANAC');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  assert.equal(meta.fonti.anac.stato, 'errore'); assert.deepEqual(meta.fonti.anac.letti, { primo: '2026-12-01', ultimo: '2026-12-18' });
  // ANAC spenta: il file c'è ma non entra nei dati pubblicati
  const s = spawnSync(process.execPath, [path.join(root, 'scripts', 'unisci.mjs')], { env: { ...process.env, EUROTENDERS_DATI: dir, TED_ESITO: 'success', ANAC_ATTIVA: '' }, encoding: 'utf8' });
  assert.equal(s.status, 0); assert.match(s.stdout, /ANAC disattivata/);
  const er2 = JSON.parse(fs.readFileSync(path.join(dir, 'emilia-romagna.json'), 'utf8'));
  assert.deepEqual(Object.keys(er2.fonti), ['ted']); assert.ok(er2.gare.every(g => g.fonti.join() === 'ted' && !g.anac));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).fonti.anac, { attiva: false });
});

test('unione: con ANAC attiva le gare sotto soglia e solo ANAC entrano nelle regioni', () => {
  const t = { v: 2, fonte: 'ted', aggiornato: '2026-12-20T05:00:00Z', totale: 1, conteggi: {}, gare: [garaTed('876278-2026')] };
  const a = { v: 2, fonte: 'anac', aggiornato: '2026-12-20T05:10:00Z', totale: 0, letti: {}, gare: anac.aggiorna([], TUTTI, OGGI) };
  const out = costruisci({ ted: t, anac: a, tedEsito: 'success', anacEsito: 'success', now: NOW });
  const tutte = Object.entries(out).filter(([k]) => k !== 'meta.json').flatMap(([, f]) => f.gare);
  assert.ok(tutte.some(g => g.sottoSoglia)); assert.ok(tutte.every(g => !('luoghi' in g)));
  assert.equal(out['meta.json'].fonti.anac.attiva, true);
  const senzaLuogo = { ...a.gare[0], id: 'anac:senza', alias: ['anac:senza'], ted: undefined, luoghi: [], prov: [], anac: { ...a.gare[0].anac, idAppalto: 'x' } };
  const out2 = costruisci({ ted: t, anac: { ...a, gare: [senzaLuogo] }, tedEsito: 'success', anacEsito: 'success', now: NOW });
  assert.deepEqual(out2['senza-regione.json'].gare.map(g => g.id), ['anac:senza']);
});
