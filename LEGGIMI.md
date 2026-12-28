# Sottotraccia online

Il gioco si apre su una TV, i telefoni entrano da qualsiasi connessione.

## Pubblicarlo la prima volta

**1. GitHub.** Crea un repository nuovo e **privato**. Premi *uploading an existing file* e trascina tutto il **contenuto** di questa cartella (non la cartella intera). Aspetta che i file finiscano di caricarsi, poi conferma.

**2. Vercel.** *Add New*, *Project*, scegli il repository e *Import*. Non cambiare le impostazioni e premi *Deploy*. La prima pubblicazione dura qualche minuto.

**3. I due archivi.** Nel progetto apri *Storage* e crea, uno dopo l'altro, collegandoli entrambi al progetto senza cambiare i nomi proposti:

- **Blob**, accesso **Private**, regione Frankfurt: tiene le canzoni.
- **Upstash for Redis**, piano **Free**, regione Frankfurt: tiene la partita in corso.

**4. Ripubblica.** *Deployments*, tre puntini sull'ultimo, *Redeploy*. Serve perché il sito si accorga degli archivi.

**5. Apri il sito.** L'indirizzo è quello sotto *Domains*, del tipo `nome-progetto.vercel.app`. Se manca qualcosa, la pagina scrive che cosa.

## Aggiornarlo

Su GitHub, nel repository: *Add file*, *Upload files*, trascina il contenuto della cartella dell'aggiornamento e conferma. I file con lo stesso nome vengono sostituiti, e Vercel ripubblica da solo in un paio di minuti.

## Giocare

1. Sulla TV apri il browser e scrivi l'indirizzo.
2. Premi play. Il codice grande è per giocare, quello piccolo per inserire le canzoni.

In lobby la musica parte con una traccia sola e ne aggiunge una per ogni giocatore che entra. Musica d'attesa ed effetti si spengono con l'altoparlante in alto a destra.

Se la TV ha un browser troppo vecchio (prima del 2019 circa) usa un computer o una chiavetta collegati alla TV.

**Non c'è password**: chi conosce l'indirizzo può aprire il gioco e anche cambiare le canzoni. Dallo solo a chi gioca con te.

## Le canzoni

- **Dal telefono**: il codice piccolo sulla TV.
- **Dal computer**: apri `/canzoni` in fondo all'indirizzo. Da qui puoi portare online anche le canzoni del gioco di casa, con le tracce già fatte: scegli la cartella `canzoni`.

Si entra uno alla volta, e mai durante una partita. Ogni canzone è pronta in un paio di minuti e si prepara finché è aperta la pagina delle canzoni oppure il gioco sulla TV.

**Non caricare mai le canzoni su GitHub.** Stanno nel Blob, che è privato.

## Quanto ci sta nel piano gratuito

Circa 120 canzoni in archivio, circa 100 canzoni preparate al mese, alcune decine di ore di gioco al mese. Il sito si ferma da solo prima di riempire l'archivio, perché oltre il limite Vercel lo blocca per 30 giorni.

## Se qualcosa non va

- **La pagina dice che manca qualcosa**: torna al punto 3, poi rifai il 4.
- **Gli errori**: su Vercel, nel progetto, *Logs*.

## Com'è fatto

- `api/`: le funzioni. `gioco` risponde alle pagine, `ascolto` legge una canzone appena arrivata, `officina` ne separa le tracce, `cura` fa le pulizie una volta al giorno.
- `server/`: le regole della partita, le stanze, l'elenco delle canzoni, il lavoro sull'audio.
- `pagine/`: TV, telefoni e canzoni. `costruisci.mjs` le mette in `public/`.
- `modello/`: le reti che separano e riconoscono gli strumenti.
