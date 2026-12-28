// Ascolta una canzone appena arrivata: quanto dura, qual è il pezzo più importante, che cosa c'è
// scritto dentro il file.

import path from 'node:path';
import { FREQUENZA, apriAudio, convertiMp3, estraiCopertina, leggiEtichette } from './ffmpeg.mjs';
import { picco } from './livelli.mjs';
import { trovaPezzi } from './ritornello.mjs';

const DURATA_PEZZO = 30;
const DURATA_MINIMA = 15;

export async function analizza({ sorgente, cartella }) {
  const canzone = await apriAudio(sorgente, path.join(cartella, 'appoggio.raw'));
  try {
    const durata = canzone.campioni / FREQUENZA;
    if (durata < DURATA_MINIMA) throw new Error(`dura solo ${Math.round(durata)} secondi, ne servono almeno ${DURATA_MINIMA}`);
    const [sinistra, destra] = await canzone.leggi(0, canzone.campioni);
    if (picco([sinistra, destra]) < 0.003) throw new Error('il file è muto');
    const lunghezza = Math.min(DURATA_PEZZO, durata);
    const candidati = trovaPezzi(sinistra, destra, FREQUENZA, lunghezza).map((p) => p.inizio);
    const onda = disegnaOnda(sinistra, destra, 900);
    const etichette = await leggiEtichette(sorgente);
    const copertina = await estraiCopertina(sorgente, path.join(cartella, 'copertina.jpg'));
    await convertiMp3(sorgente, path.join(cartella, 'intera.mp3'));
    return { durata: Math.round(durata * 100) / 100, lunghezza: Math.round(lunghezza * 100) / 100, candidati, onda, copertina, ...etichette };
  } finally {
    await canzone.chiudi();
  }
}

function disegnaOnda(s, d, punti) {
  const passo = s.length / punti;
  const v = new Float32Array(punti);
  for (let p = 0; p < punti; p++) {
    let e = 0;
    const da = Math.floor(p * passo);
    const a = Math.floor((p + 1) * passo);
    for (let i = da; i < a; i++) e += s[i] * s[i] + d[i] * d[i];
    v[p] = Math.sqrt(e / (2 * (a - da)));
  }
  const cima = Math.max(...v, 1e-6);
  return Array.from(v, (x) => Math.round((x / cima) * 100));
}
