# tap4gare

Pagina web per telefono che mostra le gare d'appalto ancora aperte nella regione scelta, ordinate per scadenza più vicina. Si apre dal browser, senza installazioni né account, ed è pensata per piccole imprese e professionisti. Nome provvisorio.

## Come funziona

L'API di ricerca di TED (`api.ted.europa.eu`) non consente richieste dirette dal browser, perché non invia intestazioni CORS. Per questo un workflow di GitHub Actions esegue ogni mattina uno script Node senza dipendenze, che interroga TED e scrive in `data/` un file JSON per regione; la pagina legge soltanto quei file.

| File | Compito |
| --- | --- |
| `index.html` | Pagina completa: HTML, CSS e JavaScript, senza framework né compilazione |
| `scripts/ted.mjs` | Raccolta da TED: avvisi di gara in Italia con almeno un termine non scaduto, esclusi gli annullamenti; scrive `data/fonti/ted.json` |
| `scripts/unisci.mjs` | Unisce le fonti, elimina le gare scadute e scrive `data/<regione>.json` e `data/meta.json` |
| `scripts/comune.mjs` | Regioni, province NUTS 2021, settori CPV e funzioni comuni |
| `.github/workflows/aggiorna.yml` | Raccolta giornaliera, commit dei dati e pubblicazione su GitHub Pages |
| `.github/workflows/test.yml` | Prove unitarie ed end-to-end |

Il file `data/fonti/ted.json` viene sostituito soltanto se la raccolta riesce, cioè se tutte le pagine sono state lette senza duplicati, se il totale non è nullo né inferiore alla metà del precedente e se i conteggi per regione coincidono con quelli che TED restituisce per la stessa interrogazione. In caso contrario restano i dati del giorno prima, il sito viene pubblicato con l'avviso dell'errore in `meta.json` e il workflow termina in errore.

Lo stesso workflow pubblica anche il sito, poiché i commit eseguiti con `GITHUB_TOKEN` non avviano altri workflow. Su ogni push in `main` il workflow ripete l'unione e la pubblicazione senza interrogare TED.

## Esecuzione in locale

Serve Node 22 o successivo.

```sh
node scripts/ted.mjs        # raccolta da TED, circa 20 secondi
node scripts/unisci.mjs     # file per regione in data/
python3 -m http.server 8000 # poi aprire http://localhost:8000
```

Dietro un proxy aziendale Node usa il proxy di sistema soltanto con `NODE_USE_ENV_PROXY=1`. La variabile `TAP4GARE_DATI` indica una cartella dei dati diversa da `data/`.

## Prove

Le prove non fanno richieste di rete: usano risposte reali di TED salvate in `test/fixtures/`.

```sh
cd test
npm install
npx playwright install chromium
npm test           # prove unitarie
npm run test:e2e   # prove nel browser
```

Le prove end-to-end controllano il primo avvio e quelli successivi, i filtri, il dettaglio con il file .ics, le gare nuove e i preferiti, l'avviso sui dati vecchi, gli errori di caricamento, i testi ostili e, a 375 pixel nei due temi, l'assenza di scorrimento orizzontale, le dimensioni dei controlli e il contrasto WCAG AA.

## Pubblicazione su GitHub Pages

1. In *Settings → Pages* scegliere *GitHub Actions* come origine.
2. In *Settings → Actions → General* consentire ai workflow la scrittura nel repository.
3. Avviare *Aggiorna e pubblica* da *Actions* oppure attendere l'esecuzione delle 5:17 (ora di Roma, solare).

## Fonti e limiti

TED pubblica soprattutto gare di importo superiore alle soglie europee, sicché l'elenco non è completo e l'avviso ufficiale prevale sempre sui dati mostrati. La raccolta da ANAC (Pubblicità legale) è prevista ma resta disattivata finché non saranno chiarite le condizioni d'uso del servizio.

Dati © European Union, https://ted.europa.eu, riutilizzati secondo le condizioni pubblicate su https://ted.europa.eu/en/legal-notice. Progetto indipendente, non affiliato all'Unione europea. La pagina non raccoglie dati sui visitatori e non registra nomi o recapiti dei referenti delle gare; i caratteri Inter e Space Grotesk sono caricati da Google Fonts.
