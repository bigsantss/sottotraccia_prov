// Legge qualsiasi formato audio e scrive gli mp3, usando ffmpeg.

import { spawn } from 'node:child_process';
import { accessSync, chmodSync, constants, copyFileSync, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BITRATE } from './misure.mjs';

export const FREQUENZA = 44100;

const MASSIMO_SECONDI = 15 * 60;

let eseguibile;
function ffmpeg() {
  if (eseguibile) return eseguibile;
  const suo = fileURLToPath(new URL('../../node_modules/@ffmpeg-installer/linux-x64/ffmpeg', import.meta.url));
  try {
    accessSync(suo, constants.X_OK);
    return (eseguibile = suo);
  } catch {
    // Nel viaggio verso Vercel ha perso il permesso di partire: se ne usa una copia.
    const copia = '/tmp/ffmpeg';
    if (!existsSync(copia)) copyFileSync(suo, copia);
    chmodSync(copia, 0o755);
    return (eseguibile = copia);
  }
}

function lancia(argomenti) {
  return new Promise((risolvi, rifiuta) => {
    const processo = spawn(ffmpeg(), ['-hide_banner', '-nostdin', '-y', ...argomenti], { stdio: ['ignore', 'ignore', 'pipe'] });
    const errori = [];
    processo.stderr.on('data', (d) => errori.push(d));
    processo.on('error', rifiuta);
    processo.on('close', (codice) => risolvi({ codice, testo: Buffer.concat(errori).toString('utf8') }));
  });
}

async function pretendi(argomenti) {
  const { codice, testo } = await lancia(argomenti);
  if (codice !== 0) throw Object.assign(new Error('la conversione dell\'audio non è riuscita'), { tecnico: `ffmpeg ${codice}: ${testo.trim().slice(-600)}` });
}

// La canzone decodificata in due canali, 44100 campioni al secondo, sul disco provvisorio: se ne
// tiene in memoria soltanto il pezzo che serve.
export async function apriAudio(file, appoggio) {
  const { codice, testo } = await lancia([
    '-v', 'error', '-t', String(MASSIMO_SECONDI), '-i', file,
    '-map', '0:a:0', '-ac', '2', '-ar', String(FREQUENZA), '-f', 's16le', appoggio,
  ]);
  const { size } = await fs.stat(appoggio).catch(() => ({ size: 0 }));
  if (!size) {
    throw Object.assign(new Error(
      /matches no streams|does not contain any stream/i.test(testo)
        ? 'nel file non c\'è audio'
        : 'il file non si riesce a leggere: forse è rovinato, protetto o non è un file audio',
    ), { tecnico: `ffmpeg ${codice}: ${testo.trim().slice(-600)}` });
  }
  const manico = await fs.open(appoggio);
  const campioni = Math.floor(size / 4);
  return {
    campioni,
    // Fuori dalla canzone c'è silenzio.
    async leggi(da, quanti) {
      const canali = [new Float32Array(quanti), new Float32Array(quanti)];
      const primo = Math.max(0, da);
      const ultimo = Math.min(campioni, da + quanti);
      if (ultimo <= primo) return canali;
      const byte = Buffer.alloc((ultimo - primo) * 4);
      await manico.read(byte, 0, byte.length, primo * 4);
      const x = new Int16Array(byte.buffer, byte.byteOffset, byte.length / 2);
      for (let i = 0; i < ultimo - primo; i++) {
        canali[0][primo - da + i] = x[2 * i] / 32768;
        canali[1][primo - da + i] = x[2 * i + 1] / 32768;
      }
      return canali;
    },
    async chiudi() {
      await manico.close();
      await fs.rm(appoggio, { force: true });
    },
  };
}

export async function scriviMp3([sinistra, destra], file, appoggio) {
  const x = new Float32Array(sinistra.length * 2);
  for (let i = 0; i < sinistra.length; i++) {
    x[2 * i] = sinistra[i];
    x[2 * i + 1] = destra[i];
  }
  await fs.writeFile(appoggio, Buffer.from(x.buffer));
  try {
    await pretendi(['-v', 'error', '-f', 'f32le', '-ar', String(FREQUENZA), '-ac', '2', '-i', appoggio, '-c:a', 'libmp3lame', '-b:a', BITRATE, file]);
  } finally {
    await fs.rm(appoggio, { force: true });
  }
}

// La canzone intera in mp3: si riascolta nella piattaforma e si sente quando viene svelata.
export const convertiMp3 = (file, uscita) =>
  pretendi(['-v', 'error', '-t', String(MASSIMO_SECONDI), '-i', file, '-map', '0:a:0', '-map_metadata', '-1',
    '-ac', '2', '-ar', String(FREQUENZA), '-c:a', 'libmp3lame', '-b:a', BITRATE, uscita]);

// Titolo e artista scritti dentro il file, se ci sono.
export async function leggiEtichette(file) {
  const { testo } = await lancia(['-i', file]);
  const cerca = (chiave) => testo.match(new RegExp(`^\\s+${chiave}\\s*:[ \\t]*(\\S.*?)\\s*$`, 'im'))?.[1] ?? '';
  return { titolo: cerca('title'), artista: cerca('artist') };
}

// La copertina contenuta nel file, se c'è.
export async function estraiCopertina(file, uscita) {
  const { codice } = await lancia(['-v', 'error', '-i', file, '-map', '0:v:0', '-frames:v', '1',
    '-vf', "scale='min(1000,iw)':-2", '-q:v', '3', '-update', '1', uscita]);
  const { size } = await fs.stat(uscita).catch(() => ({ size: 0 }));
  if (codice === 0 && size > 0) return true;
  await fs.rm(uscita, { force: true });
  return false;
}
