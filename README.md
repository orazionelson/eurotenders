# eurotenders

eurotenders è una pagina web che raccoglie le gare d'appalto pubbliche ancora aperte in una regione italiana e le ordina per scadenza. Si consulta dal browser del telefono o del computer, senza installazioni né account, ed è pensata soprattutto per piccole imprese e professionisti che vogliono sapere a quali bandi del proprio territorio possono ancora partecipare.

Ogni mattina una raccolta automatica legge due fonti: TED, il supplemento alla Gazzetta ufficiale dell'Unione europea dedicato agli appalti, e la Piattaforma di pubblicità legale dell'ANAC, che dal 2024 pubblica anche i bandi italiani sotto la soglia europea. La raccolta unisce gli avvisi che descrivono la stessa gara, scarta quelli scaduti e prepara un file per regione. Scelta la regione, la pagina permette di filtrare le gare per provincia, settore, importo, fonte e periodo, di vederle su una mappa delle province e di salvarle fra i preferiti, che restano soltanto sul dispositivo. Ogni scheda rimanda all'avviso ufficiale, che resta il riferimento per termini e documenti.

Il sito è pubblicato su GitHub Pages all'indirizzo [orazionelson.github.io/eurotenders](https://orazionelson.github.io/eurotenders/).

## Come funziona

L'API di ricerca di TED (`api.ted.europa.eu`) non consente richieste dirette dal browser, perché non invia intestazioni CORS. Per questo un workflow di GitHub Actions esegue ogni mattina uno script Node senza dipendenze, che interroga TED e scrive in `data/` un file JSON per regione; la pagina legge soltanto quei file.

| File | Compito |
| --- | --- |
| `index.html` | Pagina completa: HTML, CSS e JavaScript, senza framework né compilazione |
| `scripts/ted.mjs` | Raccolta da TED: avvisi di gara in Italia, o di enti italiani senza luogo indicato, con almeno un termine non scaduto, esclusi gli annullamenti; scrive `data/fonti/ted.json` |
| `scripts/anac.mjs` | Raccolta da ANAC; scrive `data/fonti/anac.json` |
| `scripts/pagine.mjs` | Pagine statiche per regione (`gare/<regione>/`) e `sitemap.xml`, generate alla pubblicazione per i motori di ricerca |
| `scripts/tabelle/` | Corrispondenze ufficiali fra nomi e codici (CPV, comuni → NUTS3) e lo script che le rigenera; `confini.mjs` genera i confini provinciali della mappa, `carta.mjs` ne ricava la carta d'Italia della pagina iniziale |
| `data/confini/` | Confini delle province per regione (GeoJSON), dai confini generalizzati ISTAT al 1° gennaio 2024, e `italia.json`, la carta delle regioni della pagina iniziale |
| `vendor/leaflet/` | Leaflet 1.9.4 (licenza BSD-2), caricato solo quando si apre la mappa |
| `vendor/lucide/` | Licenza (ISC) delle icone Lucide usate per i settori, incluse in `index.html` |
| `vendor/octicons/` | Licenza (MIT) del marchio GitHub usato nella barra, incluso in `index.html` |
| `img/` | Icona del sito (SVG e PNG) e immagine di anteprima per chat e social |
| `fonts/` | Caratteri Inter e Space Grotesk (licenza SIL Open Font License), inclusi nel sito |
| `scripts/unisci.mjs` | Unisce le fonti, elimina le gare scadute e scrive `data/<regione>.json` e `data/meta.json` |
| `scripts/comune.mjs` | Regioni, province NUTS 2021, settori CPV e funzioni comuni |
| `.github/workflows/aggiorna.yml` | Raccolta giornaliera, commit dei dati e pubblicazione su GitHub Pages |
| `.github/workflows/test.yml` | Prove unitarie ed end-to-end |

Il file `data/fonti/ted.json` viene sostituito soltanto se la raccolta riesce, cioè se tutte le pagine sono state lette senza duplicati, se il totale non è nullo né inferiore alla metà del precedente e se i conteggi per regione coincidono con quelli che TED restituisce per la stessa interrogazione. Gli avvisi di enti italiani che indicano come luogo «ovunque» o nessun luogo finiscono in «Senza regione specificata» e hanno un conteggio di verifica a parte. Se una verifica non riesce restano i dati del giorno prima, il sito viene pubblicato con l'avviso dell'errore in `meta.json` e il workflow termina in errore.

Lo stesso workflow pubblica anche il sito, poiché i commit eseguiti con `GITHUB_TOKEN` non avviano altri workflow. Su ogni push in `main` il workflow ripete l'unione e la pubblicazione senza interrogare TED.

## Esecuzione in locale

Serve Node 22 o successivo.

```sh
node scripts/ted.mjs        # raccolta da TED, circa 20 secondi
node scripts/unisci.mjs     # file per regione in data/
python3 -m http.server 8000 # poi aprire http://localhost:8000
```

Per provare anche ANAC: `node scripts/anac.mjs`, poi `ANAC_ATTIVA=true node scripts/unisci.mjs`.

Dietro un proxy aziendale Node usa il proxy di sistema soltanto con `NODE_USE_ENV_PROXY=1`. La variabile `EUROTENDERS_DATI` indica una cartella dei dati diversa da `data/`.

## Prove

Le prove non fanno richieste di rete: usano risposte reali di TED e di ANAC salvate in `test/fixtures/`.

```sh
cd test
npm install
npx playwright install chromium
npm test           # prove unitarie, TED, ANAC e pagine per regione
npm run test:e2e   # prove nel browser
```

Le prove end-to-end controllano il primo avvio e quelli successivi, i filtri, il dettaglio con il file .ics, le gare nuove e i preferiti, l'avviso sui dati vecchi, gli errori di caricamento, i testi ostili e, a 375 pixel nei due temi, l'assenza di scorrimento orizzontale, le dimensioni dei controlli e il contrasto WCAG AA.

## ANAC

La raccolta dalla Piattaforma di pubblicità a valore legale di ANAC è attiva. La piattaforma non pubblica condizioni d'uso proprie; la pagina Copyright di ANAC (https://www.anticorruzione.it/copyright) mette a disposizione i dati del sito istituzionale con licenza CC BY 4.0. Il workflow legge ANAC al più una volta al giorno (ora di Roma): un'esecuzione ripetuta lo stesso giorno usa i dati già letti. Si disattiva creando la variabile del repository `ANAC_ATTIVA` con valore `false`: il workflow non fa più richieste ad ANAC e il sito non contiene dati ANAC.

Il servizio interrogato (`/api/v0/avvisi`) è interno e non documentato. Ogni esecuzione legge per data di pubblicazione, una richiesta dopo l'altra, i giorni nuovi fino a ieri e al massimo dieci giorni precedenti, finché non ha coperto gli ultimi tre mesi. Una rettifica sostituisce l'avviso con lo stesso `idAppalto`; gli avvisi non attivi o oscurati non entrano. Le schede che rimandano a un avviso TED già raccolto vengono fuse con esso; le schede P2 sono le gare sotto la soglia europea. Poiché ANAC indica CPV e luoghi per nome, la corrispondenza con i codici usa l'elenco CPV dell'Ufficio delle pubblicazioni dell'UE e l'elenco dei comuni dell'ISTAT, salvati in `scripts/tabelle/` e rigenerabili con `node scripts/tabelle/genera.mjs`.

## Fonti e limiti

TED pubblica soprattutto gare di importo superiore alle soglie europee, sicché l'elenco non è completo e l'avviso ufficiale prevale sempre sui dati mostrati. Con ANAC attiva l'elenco comprende anche le gare nazionali sotto soglia, ma non gli affidamenti diretti senza bando.

Dati © European Union, https://ted.europa.eu, riutilizzati secondo le condizioni pubblicate su https://ted.europa.eu/en/legal-notice. Progetto indipendente, non affiliato all'Unione europea. La pagina non raccoglie dati sui visitatori e non registra nomi o recapiti dei referenti delle gare; i caratteri Inter e Space Grotesk sono inclusi nel sito, senza richieste a servizi esterni. La vista a mappa usa le tessere di OpenStreetMap (© OpenStreetMap contributors), richieste ai server di OpenStreetMap solo quando la si apre, e i confini provinciali dell'ISTAT (licenza CC BY 4.0).

## Licenza

Il codice è distribuito con licenza MIT (file `LICENSE`). Le librerie, le icone e i caratteri inclusi mantengono le proprie licenze: Leaflet (BSD-2), Lucide (ISC), il marchio GitHub tratto dalle Octicons (MIT), Inter e Space Grotesk (SIL Open Font License 1.1). I dati pubblicati restano soggetti alle condizioni delle rispettive fonti, cioè TED, ANAC e ISTAT.
