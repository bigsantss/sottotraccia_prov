// Divide il pezzo scelto di una canzone nelle sue cinque tracce.

import fs from 'node:fs/promises';
import path from 'node:path';
import { FREQUENZA, apriAudio, scriviMp3 } from './ffmpeg.mjs';
import { picco, volume } from './livelli.mjs';
import { chiudi } from './reti.mjs';
import { campioniDaSeparare, separa } from './separazione.mjs';
import { assaggia, scegliTracce } from './tracce.mjs';

const ASSAGGIO = 7.8; // secondi: un blocco solo della rete
const ABBASTANZA = 0.35; // per quanta parte del pezzo si deve cantare, o sentire la batteria
const TEMPO = 125_000; // Vercel concede 5 minuti in tutto: dopo questi non si provano altri punti

// inizi: i punti da provare, in ordine di preferenza. Il primo va bene se si canta e c'è la
// batteria. Altrimenti si dà un assaggio agli altri: può darsi che lì ci siano. Se non ci sono
// nemmeno lì, la canzone è fatta così e il primo punto va benissimo.
export async function prepara({ sorgente, cartella, inizi, lunghezza }, avanzamento) {
  const partenza = Date.now();
  const appoggio = path.join(cartella, 'appoggio.raw');
  await avanzamento('leggo', 0);
  const canzone = await apriAudio(sorgente, path.join(cartella, 'canzone.raw'));
  try {
    await avanzamento('leggo', 1);

    // Le sei parti di un pezzo della canzone. La rete lavora a blocchi: quello che avanza si taglia.
    const separaPezzo = async (inizio, quanto, avanza) => {
      const n = Math.round(quanto * FREQUENZA);
      const totale = campioniDaSeparare(n);
      const margine = Math.floor((totale - n) / 2);
      const pezzo = await canzone.leggi(Math.round(inizio * FREQUENZA) - margine, totale);
      const separate = await separa(...pezzo, avanza);
      // Da qui in poi lavorano le altre reti: prima si libera la memoria.
      await chiudi('htdemucs_6s');
      return Object.fromEntries(Object.entries(separate).map(([k, a]) => [k, a.map((c) => c.slice(margine, margine + n))]));
    };
    const prova = async (inizio, giro) => {
      const separate = await separaPezzo(inizio, lunghezza, (q) => avanzamento('separo', q, giro));
      await avanzamento('scelgo', 0, giro);
      const scelta = await scegliTracce(separate, FREQUENZA);
      return { ...scelta, inizio, voto: Math.min(scelta.voceAttiva, 0.4) * 2 + Math.min(scelta.batteriaAttiva, 0.4) };
    };
    let migliore = await prova(inizi[0], 0);
    for (const [i, inizio] of inizi.slice(1).entries()) {
      const canta = migliore.voceAttiva >= ABBASTANZA;
      const batte = migliore.batteriaAttiva >= ABBASTANZA;
      if ((canta && batte) || Date.now() - partenza > TEMPO) break;
      await avanzamento('assaggio', i / inizi.length);
      const corto = Math.min(ASSAGGIO, lunghezza);
      const li = await assaggia(await separaPezzo(inizio + (lunghezza - corto) / 2, corto), FREQUENZA);
      const vale = (li.voceAttiva >= ABBASTANZA && !canta) || (li.batteriaAttiva >= ABBASTANZA && !batte && (!canta || li.voceAttiva >= ABBASTANZA));
      if (!vale || Date.now() - partenza > TEMPO) continue;
      const altra = await prova(inizio, i + 1);
      if (altra.voto > migliore.voto + 0.05) migliore = altra;
    }

    // Un solo fattore per tutte le tracce, così nessuna satura e i rapporti non cambiano.
    const cima = Math.max(...migliore.tracce.map((t) => picco(t.audio)));
    const riduci = cima > 0.98 ? 0.98 / cima : 1;
    const mp3 = [];
    for (const [i, traccia] of migliore.tracce.entries()) {
      await avanzamento('salvo', i / 5);
      ammorbidisci(traccia.audio, riduci);
      const file = path.join(cartella, `traccia-${i + 1}.mp3`);
      await scriviMp3(traccia.audio, file, appoggio);
      mp3.push(await fs.readFile(file));
    }
    const daQui = Math.round(migliore.inizio * FREQUENZA);
    const volumeCanzone = volume(await canzone.leggi(daQui, Math.min(canzone.campioni - daQui, 120 * FREQUENZA)), FREQUENZA);
    return {
      mp3,
      inizio: migliore.inizio,
      tracce: migliore.tracce.map(({ tipo, nome, dettaglio }) => ({ tipo, nome, dettaglio })),
      livelli: migliore.livelli.map((x) => Math.round((x / riduci) * 1000) / 1000),
      livelloIntera: Math.round(Math.min(4, 10 ** ((-15 - volumeCanzone) / 20)) * 1000) / 1000,
      voce: migliore.siCanta,
    };
  } finally {
    await canzone.chiudi();
    await chiudi('htdemucs_6s');
  }
}

function ammorbidisci(audio, fattore) {
  const entra = Math.round(0.01 * FREQUENZA);
  const esce = Math.round(0.35 * FREQUENZA);
  for (const c of audio) {
    const n = c.length;
    for (let i = 0; i < n; i++) c[i] *= fattore * Math.min(1, i / entra, (n - 1 - i) / esce);
  }
}
