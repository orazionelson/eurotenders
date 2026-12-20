// Tabelle e funzioni comuni alle fonti (TED, poi ANAC) e all'unione dei dati. Nessuna dipendenza.
import fs from 'node:fs';
import path from 'node:path';

/** regioni: identificativo del file, nome, codici NUTS 2 (Trentino-Alto Adige unisce le due province autonome) */
export const REGIONI = [
  ['piemonte', 'Piemonte', ['ITC1']], ['valle-d-aosta', "Valle d'Aosta", ['ITC2']], ['liguria', 'Liguria', ['ITC3']],
  ['lombardia', 'Lombardia', ['ITC4']], ['trentino-alto-adige', 'Trentino-Alto Adige', ['ITH1', 'ITH2']],
  ['veneto', 'Veneto', ['ITH3']], ['friuli-venezia-giulia', 'Friuli-Venezia Giulia', ['ITH4']],
  ['emilia-romagna', 'Emilia-Romagna', ['ITH5']], ['toscana', 'Toscana', ['ITI1']], ['umbria', 'Umbria', ['ITI2']],
  ['marche', 'Marche', ['ITI3']], ['lazio', 'Lazio', ['ITI4']], ['abruzzo', 'Abruzzo', ['ITF1']], ['molise', 'Molise', ['ITF2']],
  ['campania', 'Campania', ['ITF3']], ['puglia', 'Puglia', ['ITF4']], ['basilicata', 'Basilicata', ['ITF5']],
  ['calabria', 'Calabria', ['ITF6']], ['sicilia', 'Sicilia', ['ITG1']], ['sardegna', 'Sardegna', ['ITG2']],
];
export const SENZA_REGIONE = ['senza-regione', 'Senza regione specificata', []];

/** province: codici NUTS 3 della versione 2021, quella usata da TED */
export const PROVINCE = {
  ITC11: 'Torino', ITC12: 'Vercelli', ITC13: 'Biella', ITC14: 'Verbano-Cusio-Ossola', ITC15: 'Novara', ITC16: 'Cuneo', ITC17: 'Asti', ITC18: 'Alessandria',
  ITC20: "Valle d'Aosta", ITC31: 'Imperia', ITC32: 'Savona', ITC33: 'Genova', ITC34: 'La Spezia',
  ITC41: 'Varese', ITC42: 'Como', ITC43: 'Lecco', ITC44: 'Sondrio', ITC46: 'Bergamo', ITC47: 'Brescia', ITC48: 'Pavia', ITC49: 'Lodi',
  ITC4A: 'Cremona', ITC4B: 'Mantova', ITC4C: 'Milano', ITC4D: 'Monza e della Brianza',
  ITF11: "L'Aquila", ITF12: 'Teramo', ITF13: 'Pescara', ITF14: 'Chieti', ITF21: 'Isernia', ITF22: 'Campobasso',
  ITF31: 'Caserta', ITF32: 'Benevento', ITF33: 'Napoli', ITF34: 'Avellino', ITF35: 'Salerno',
  ITF43: 'Taranto', ITF44: 'Brindisi', ITF45: 'Lecce', ITF46: 'Foggia', ITF47: 'Bari', ITF48: 'Barletta-Andria-Trani',
  ITF51: 'Potenza', ITF52: 'Matera', ITF61: 'Cosenza', ITF62: 'Crotone', ITF63: 'Catanzaro', ITF64: 'Vibo Valentia', ITF65: 'Reggio Calabria',
  ITG11: 'Trapani', ITG12: 'Palermo', ITG13: 'Messina', ITG14: 'Agrigento', ITG15: 'Caltanissetta', ITG16: 'Enna', ITG17: 'Catania', ITG18: 'Ragusa', ITG19: 'Siracusa',
  ITG2D: 'Sassari', ITG2E: 'Nuoro', ITG2F: 'Cagliari', ITG2G: 'Oristano', ITG2H: 'Sud Sardegna',
  ITH10: 'Bolzano', ITH20: 'Trento', ITH31: 'Verona', ITH32: 'Vicenza', ITH33: 'Belluno', ITH34: 'Treviso', ITH35: 'Venezia', ITH36: 'Padova', ITH37: 'Rovigo',
  ITH41: 'Pordenone', ITH42: 'Udine', ITH43: 'Gorizia', ITH44: 'Trieste',
  ITH51: 'Piacenza', ITH52: 'Parma', ITH53: 'Reggio Emilia', ITH54: 'Modena', ITH55: 'Bologna', ITH56: 'Ferrara', ITH57: 'Ravenna', ITH58: 'Forlì-Cesena', ITH59: 'Rimini',
  ITI11: 'Massa-Carrara', ITI12: 'Lucca', ITI13: 'Pistoia', ITI14: 'Firenze', ITI15: 'Prato', ITI16: 'Livorno', ITI17: 'Pisa', ITI18: 'Arezzo', ITI19: 'Siena', ITI1A: 'Grosseto',
  ITI21: 'Perugia', ITI22: 'Terni', ITI31: 'Pesaro e Urbino', ITI32: 'Ancona', ITI33: 'Macerata', ITI34: 'Ascoli Piceno', ITI35: 'Fermo',
  ITI41: 'Viterbo', ITI42: 'Rieti', ITI43: 'Roma', ITI44: 'Latina', ITI45: 'Frosinone',
};

/** settori: prime due cifre dei codici CPV; il resto è "altro" */
export const SETTORI = [
  ['lavori', 'Lavori', ['45']], ['progettazione', 'Progettazione', ['71']], ['informatica', 'Informatica', ['48', '72']],
  ['ambiente', 'Verde, pulizie e ambiente', ['77', '90']], ['ristorazione', 'Ristorazione e alimentari', ['15', '55']],
  ['trasporti', 'Trasporti', ['34', '60']], ['sanita', 'Sanità e sociale', ['33', '85']], ['formazione', 'Formazione', ['80']],
  ['arredi', 'Arredi', ['39']], ['imprese', 'Servizi alle imprese', ['79']],
];

export function settoriDa(cpv) {
  const s = new Set();
  for (const c of cpv || []) { const k = SETTORI.find(x => x[2].includes(String(c).slice(0, 2))); s.add(k ? k[0] : 'altro'); }
  return s.size ? [...s] : ['altro'];
}

/** regioni a cui appartengono i codici NUTS di un luogo; vuoto se c'è solo il paese o un codice extra-regio */
export function regioniDa(luoghi) {
  const out = new Set();
  for (const p of luoghi || []) { const r = REGIONI.find(x => x[2].some(c => String(p).startsWith(c))); if (r) out.add(r[0]); }
  return [...out];
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', egrave: 'è', eacute: 'é', agrave: 'à', aacute: 'á', ograve: 'ò', oacute: 'ó',
  ugrave: 'ù', uacute: 'ú', igrave: 'ì', iacute: 'í', Egrave: 'È', Eacute: 'É', Agrave: 'À', Ograve: 'Ò', Ugrave: 'Ù', Igrave: 'Ì', euro: '€',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', deg: '°', laquo: '«', raquo: '»', hellip: '…', bull: '•', middot: '·' };
const ENT = /&(#\d+|#x[0-9a-f]+|[a-z]+);/gi;
/** decodifica le entità HTML (anche doppie, come &amp;#8217;) e normalizza gli spazi; il risultato resta testo semplice */
export function testo(s) {
  if (typeof s !== 'string') return '';
  for (let i = 0; i < 3 && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(s); i++)
    s = s.replace(ENT, (m, e) => {
      if (e[0] === '#') { const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; }
      return NAMED[e] ?? NAMED[e.toLowerCase()] ?? m;
    });
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** chiave di confronto per nomi scritti in modi diversi: senza accenti, maiuscole, solo lettere e cifre */
export function chiave(s) {
  return typeof s === 'string' ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

/** solo http e https; un nome di dominio senza schema riceve https:// */
export function link(u) {
  if (typeof u !== 'string') return null;
  u = u.trim();
  if (!/^https?:\/\//i.test(u)) {
    if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(u)) u = 'https://' + u; else return null;
  }
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch { return null; }
}

/** importo positivo o null: mai 0 al posto di un importo assente */
export function importo(v) { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; }

/** prima scadenza (stringa ordinabile "AAAA-MM-GGTHH:MM") fra i lotti di una gara */
export function primaScadenza(g) { return g.lotti.map(l => l.scad).filter(Boolean).sort()[0] || '9999'; }

/** scrive JSON con una gara per riga (diff leggibili e compressione migliore nella storia di git), passando da un file temporaneo */
export function scriviJson(file, obj, chiaveElenco = 'gare') {
  const { [chiaveElenco]: elenco, ...testa } = obj;
  let out = JSON.stringify(testa, null, 1);
  if (Array.isArray(elenco)) out = out.replace(/\n}$/, (Object.keys(testa).length ? ',' : '') + `\n "${chiaveElenco}": [` + (elenco.length ? '\n' + elenco.map(x => '  ' + JSON.stringify(x)).join(',\n') + '\n ' : '') + ']\n}');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, out + '\n');
  fs.renameSync(tmp, file);
}

export function leggiJson(file, predefinito = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return predefinito; throw e; }
}

/** errore che deve fermare la raccolta lasciando intatti i file precedenti */
export class ErroreRaccolta extends Error { constructor(msg) { super(msg); this.name = 'ErroreRaccolta'; } }

/** annotazione visibile nel riepilogo di GitHub Actions */
export function segnala(tipo, msg) { console.log(`::${tipo}::${msg.replace(/\n/g, '%0A')}`); }

/** data di oggi a Roma, "AAAA-MM-GG" */
export function oggiRoma(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** istante → data e ora a Roma { giorno: "AAAA-MM-GG", ora: "HH:MM", fuso: "+01:00" | "+02:00" } */
export function oraRoma(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(ms).map(x => [x.type, x.value]));
  return { giorno: `${p.year}-${p.month}-${p.day}`, ora: `${p.hour}:${p.minute}`, fuso: p.timeZoneName.replace('GMT', '') || '+00:00' };
}

/** "AAAA-MM-GG" spostata di n giorni */
export function piuGiorni(giorno, n) { const d = new Date(giorno + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
