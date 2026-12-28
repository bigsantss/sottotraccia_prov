// Prepara le canzoni in coda, una alla volta: separa gli strumenti e fa le cinque tracce.
// La chiamano le pagine aperte quando vedono che c'è una canzone in attesa e nessuno ci lavora.

import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { waitUntil } from '@vercel/functions';
import { prepara } from '../server/audio/prepara.mjs';
import * as canzoni from '../server/catalogo.mjs';
import { mancanze } from '../server/config.mjs';
import { leggi, metti } from '../server/deposito.mjs';

const ANCORA = 100_000; // dopo una canzone breve ne comincia un'altra, se resta tempo a sufficienza

let occupata = false; // una canzone alla volta anche qui: due insieme non stanno in memoria

export default {
  async fetch(request) {
    if (request.method !== 'POST' || mancanze().length) return Response.json({}, { status: 405 });
    const lavoro = occupata ? null : await canzoni.prendiLavoro();
    // Si risponde subito: la preparazione va avanti anche se chi l'ha chiesta chiude la pagina.
    if (lavoro) {
      occupata = true;
      waitUntil(lavora(lavoro).finally(() => (occupata = false)));
    }
    return Response.json({ inizia: !!lavoro }, { headers: { 'Cache-Control': 'no-store' } });
  },
};

async function lavora(lavoro) {
  const partenza = Date.now();
  try {
    while (lavoro) {
      await una(lavoro);
      await canzoni.lascia(lavoro.prestito);
      if (Date.now() - partenza > ANCORA) break;
      lavoro = await canzoni.prendiLavoro();
    }
  } catch (errore) {
    console.error(errore);
  }
}

async function una({ prestito, scheda }) {
  const cartella = await mkdtemp('/tmp/officina-');
  try {
    const { id } = scheda;
    const sorgente = path.join(cartella, `sorgente${scheda.sorgente?.estensione ?? '.mp3'}`);
    // La prima volta c'è ancora il file originale; poi si riparte dalla canzone intera.
    const pezzi = scheda.sorgente ? Array.from({ length: scheda.sorgente.pezzi }, (_, n) => canzoni.pezzoArrivato(id, n)) : [`${canzoni.cartella(id)}intera.mp3`];
    for (const p of pezzi) {
      const r = await leggi(p);
      if (!r) throw new Error('il file della canzone non c\'è più, eliminala e inseriscila di nuovo');
      await appendFile(sorgente, r.byte);
    }
    const { mp3, ...esito } = await prepara(
      { sorgente, cartella, inizi: scheda.daRifare != null ? [scheda.daRifare] : (scheda.candidati ?? [scheda.inizio]), lunghezza: scheda.lunghezza },
      cronista(prestito, id),
    );
    const pacco = Buffer.concat(mp3);
    await metti(`${canzoni.cartella(id)}tracce-${canzoni.versioneNuova(scheda)}.bin`, pacco, 'application/octet-stream');
    await canzoni.riesce(scheda, { ...esito, pesi: mp3.map((x) => x.length), byteTracce: pacco.length });
  } catch (errore) {
    console.error(`Preparazione di "${scheda.titolo}" non riuscita`, errore, errore.tecnico ?? '');
    await canzoni.fallisce(scheda, errore.tecnico || errore.code || errore.name !== 'Error' ? `${errore.tecnico ? errore.message : 'qualcosa si è interrotto su Vercel, riprova'}` : errore.message);
  } finally {
    await rm(cartella, { recursive: true, force: true });
  }
}

// Racconta a che punto è, senza scrivere a ogni passo.
function cronista(prestito, id) {
  let prima = '';
  let quando = 0;
  return (fase, quota, giro = 0) => {
    const ora = Date.now();
    if (`${fase}${giro}` === prima && ora - quando < 1500) return undefined;
    prima = `${fase}${giro}`;
    quando = ora;
    // Il passo dopo aspetta che sia partita: poi il processore è occupato e non c'è modo di dirlo.
    return canzoni.avanza(prestito, { id, fase, quota: Math.round(quota * 100) / 100, giro }).catch(() => {});
  };
}
