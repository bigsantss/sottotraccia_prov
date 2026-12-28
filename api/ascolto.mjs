// Ascolta una canzone appena arrivata e propone il pezzo da usare. Con cosa: 'importa' riceve
// invece una canzone già preparata sul computer, con le sue tracce.

import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as canzoni from '../server/catalogo.mjs';
import { mancanze } from '../server/config.mjs';
import { analizza } from '../server/audio/analizza.mjs';
import { convertiMp3 } from '../server/audio/ffmpeg.mjs';
import { leggi, metti, togli } from '../server/deposito.mjs';
import { posto } from '../server/stanze.mjs';

const rispondi = (dati, status = 200) => Response.json(dati, { status, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request) {
    if (request.method !== 'POST' || mancanze().length) return rispondi({ errore: 'Richiesta non ammessa.' }, 405);
    const d = await request.json().catch(() => ({}));
    if (!posto('').porta(await posto('').leggi()).valida(d.chiave, d.visita)) return rispondi({ errore: 'non sei più dentro la piattaforma, rientra e riprova' }, 401);
    const id = String(d.id);
    const a = await canzoni.arrivo(id);
    if (!a) return rispondi({ errore: 'il caricamento è scaduto, scegli di nuovo il file' }, 400);
    const cartella = await mkdtemp('/tmp/canzone-');
    try {
      const sorgente = path.join(cartella, `sorgente${a.estensione}`);
      for (let n = 0; n < a.pezzi; n++) {
        const r = await leggi(canzoni.pezzoArrivato(id, n));
        if (!r) throw new Error('non è arrivata tutta, riprova');
        await appendFile(sorgente, r.byte);
      }
      return rispondi(await (d.cosa === 'importa' ? importa : ascolta)(id, a, sorgente, cartella));
    } catch (errore) {
      console.error(errore, errore.tecnico ?? '');
      await canzoni.scarta(id).catch(() => {});
      return rispondi({ errore: errore.message }, 400);
    } finally {
      await rm(cartella, { recursive: true, force: true });
    }
  },
};

async function ascolta(id, a, sorgente, cartella) {
  const analisi = await analizza({ sorgente, cartella });
  const intera = await readFile(path.join(cartella, 'intera.mp3'));
  // Prima si segna, poi si mette via: se qualcosa si interrompe il file finisce nel cestino.
  await canzoni.segnaArrivo(id, { ...a, analisi, copertina: analisi.copertina, byteIntera: intera.length });
  await metti(`${canzoni.cartella(id)}intera.mp3`, intera, 'audio/mpeg');
  if (analisi.copertina) await metti(`${canzoni.cartella(id)}copertina.jpg`, await readFile(path.join(cartella, 'copertina.jpg')), 'image/jpeg');
  return { id, ...analisi };
}

// Il pacchetto: quanto è lunga la descrizione (4 byte), la descrizione, poi i file uno dopo l'altro.
async function importa(id, a, sorgente, cartella) {
  const tutto = await readFile(sorgente);
  const lungo = tutto.readUInt32LE(0);
  const { scheda, onda, file } = JSON.parse(tutto.subarray(4, 4 + lungo).toString('utf8'));
  let da = 4 + lungo;
  const dentro = {};
  for (const { nome, byte } of file) {
    dentro[nome] = tutto.subarray(da, da + byte);
    da += byte;
  }
  if (da !== tutto.length || !dentro.intera || !scheda.tracce?.length) throw new Error('la cartella di questa canzone è incompleta');
  const inMp3 = async (nome) => {
    const [prima, dopo] = [path.join(cartella, `${nome}.mp3`), path.join(cartella, `${nome}-web.mp3`)];
    await writeFile(prima, dentro[nome]);
    await convertiMp3(prima, dopo);
    return readFile(dopo);
  };
  const intera = await inMp3('intera');
  const tracce = [];
  for (let i = 1; i <= 5; i++) tracce.push(await inMp3(`traccia${i}`));
  const sua = canzoni.cartella(id);
  const pacco = Buffer.concat(tracce);
  await metti(`${sua}intera.mp3`, intera, 'audio/mpeg');
  await metti(`${sua}tracce-1.bin`, pacco, 'application/octet-stream');
  if (dentro.copertina) await metti(`${sua}copertina.jpg`, dentro.copertina, 'image/jpeg');
  const { titolo, artista, indizi, durata, lunghezza, inizio, livelli, livelloIntera, voce, metodo, aggiunta } = scheda;
  try {
    await canzoni.aggiungiPronta({
      id, titolo, artista, indizi, durata, lunghezza, inizio, livelli, livelloIntera, voce, metodo,
      tracce: scheda.tracce.map(({ tipo, nome, dettaglio }) => ({ tipo, nome, dettaglio })),
      copertina: dentro.copertina ? 'copertina.jpg' : null,
      versione: 1,
      pesi: tracce.map((t) => t.length),
      byte: pacco.length + intera.length,
      byteIntera: intera.length,
      aggiunta: aggiunta ?? new Date().toISOString(),
    }, onda);
  } catch (errore) {
    await togli([`${sua}intera.mp3`, `${sua}tracce-1.bin`, `${sua}copertina.jpg`]);
    throw errore;
  }
  await canzoni.inserita(id, a);
  return { fatto: true };
}
