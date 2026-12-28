// Separa un pezzo di canzone nei suoi strumenti con htdemucs_6s, il modello a 6 strumenti
// di Demucs (Meta, licenza MIT), che gira qui sul computer con ONNX Runtime.
//
// La rete lavora su blocchi di 7,8 secondi e vuole in ingresso sia l'onda sia il suo spettro;
// restituisce, per ogni strumento, un pezzo di spettro e un pezzo di onda da sommare.

import { FFT, finestraHann } from './fft.mjs';
import { rete } from './reti.mjs';

export const FREQUENZA = 44100;
export const SORGENTI = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'];

const NFFT = 4096;
const SALTO = 1024;
const BLOCCO = 343980; // 7,8 secondi, la lunghezza su cui la rete è stata addestrata
const PASSO = BLOCCO * 0.75; // i blocchi si sovrappongono per un quarto
const RIGHE = NFFT / 2;
const COLONNE = Math.ceil(BLOCCO / SALTO);
const BORDO = (SALTO / 2) * 3;
const CANALE = RIGHE * COLONNE;

// Quanti campioni bisogna dare alla rete per coprire una certa durata con blocchi interi.
export function campioniDaSeparare(campioni) {
  const blocchi = campioni <= BLOCCO ? 1 : Math.ceil((campioni - BLOCCO) / PASSO) + 1;
  return BLOCCO + (blocchi - 1) * PASSO;
}

function specchia(i, lunghezza) {
  const periodo = 2 * (lunghezza - 1);
  i = ((i % periodo) + periodo) % periodo;
  return i >= lunghezza ? periodo - i : i;
}

class Spettro {
  constructor() {
    this.fft = new FFT(NFFT);
    this.finestra = finestraHann(NFFT);
    this.re = new Float64Array(NFFT);
    this.im = new Float64Array(NFFT);
    // Peso di ogni campione nella somma delle finestre, da togliere nell'inversa.
    const lunga = SALTO * COLONNE + 2 * BORDO;
    const somma = new Float64Array(lunga);
    for (let f = 0; f < COLONNE + 4; f++) {
      for (let i = 0; i < NFFT; i++) {
        const j = f * SALTO + i - NFFT / 2;
        if (j >= 0 && j < lunga) somma[j] += this.finestra[i] ** 2;
      }
    }
    this.correzione = somma.map((v) => (v > 1e-8 ? 1 / v : 0));
    this.accumuloS = new Float64Array(lunga);
    this.accumuloD = new Float64Array(lunga);
  }

  // audio: [sinistra…, destra…], ciascuna lunga BLOCCO. I due canali viaggiano insieme in
  // un'unica trasformata: sinistra come parte reale, destra come parte immaginaria.
  diretto(audio) {
    const reale = new Float32Array(2 * CANALE);
    const immag = new Float32Array(2 * CANALE);
    const { re, im, finestra } = this;
    const lunga = COLONNE * SALTO + 2 * BORDO;
    const norma = 1 / Math.sqrt(NFFT);
    for (let f = 0; f < COLONNE; f++) {
      const inizio = (f + 2) * SALTO - NFFT / 2;
      for (let i = 0; i < NFFT; i++) {
        const k = specchia(specchia(inizio + i, lunga) - BORDO, BLOCCO);
        re[i] = audio[k] * finestra[i];
        im[i] = audio[BLOCCO + k] * finestra[i];
      }
      this.fft.diretta(re, im);
      for (let b = 0; b < RIGHE; b++) {
        const n = (NFFT - b) % NFFT;
        const p = b * COLONNE + f;
        reale[p] = 0.5 * (re[b] + re[n]) * norma;
        immag[p] = 0.5 * (im[b] - im[n]) * norma;
        reale[CANALE + p] = 0.5 * (im[b] + im[n]) * norma;
        immag[CANALE + p] = -0.5 * (re[b] - re[n]) * norma;
      }
    }
    return { reale, immag };
  }

  // Spettro inverso di uno strumento, sommato dentro "uscita" [sinistra…, destra…].
  inverso(reale, immag, base, uscita) {
    const { re, im, finestra, accumuloS: s, accumuloD: d, correzione } = this;
    s.fill(0);
    d.fill(0);
    const scala = Math.sqrt(NFFT);
    for (let f = 0; f < COLONNE; f++) {
      re.fill(0);
      im.fill(0);
      re[0] = reale[base + f] * scala;
      im[0] = reale[base + CANALE + f] * scala;
      for (let b = 1; b < RIGHE; b++) {
        const p = base + b * COLONNE + f;
        const sr = reale[p] * scala;
        const si = immag[p] * scala;
        const dr = reale[CANALE + p] * scala;
        const di = immag[CANALE + p] * scala;
        re[b] = sr - di;
        im[b] = si + dr;
        re[NFFT - b] = sr + di;
        im[NFFT - b] = dr - si;
      }
      this.fft.inversa(re, im);
      const inizio = (f + 2) * SALTO - NFFT / 2;
      for (let i = 0; i < NFFT; i++) {
        const j = inizio + i;
        if (j < 0 || j >= s.length) continue;
        s[j] += re[i] * finestra[i];
        d[j] += im[i] * finestra[i];
      }
    }
    for (let i = 0; i < BLOCCO; i++) {
      uscita[i] += s[BORDO + i] * correzione[BORDO + i];
      uscita[BLOCCO + i] += d[BORDO + i] * correzione[BORDO + i];
    }
  }
}

let spettro;

// sinistra e destra devono essere lunghe quanto dice campioniDaSeparare().
// Restituisce { drums: [sinistra, destra], bass: … }, un paio di onde per strumento.
export async function separa(sinistra, destra, avanzamento = () => {}) {
  const { ort, sessione } = await rete('htdemucs_6s');
  spettro ??= new Spettro();
  const totale = sinistra.length;
  const blocchi = (totale - BLOCCO) / PASSO + 1;
  if (!Number.isInteger(blocchi)) throw new Error('Lunghezza non adatta alla separazione');

  let media = 0;
  for (let i = 0; i < totale; i++) media += (sinistra[i] + destra[i]) / 2;
  media /= totale;
  let varianza = 0;
  for (let i = 0; i < totale; i++) varianza += ((sinistra[i] + destra[i]) / 2 - media) ** 2;
  const scarto = 1e-5 + Math.sqrt(varianza / (totale - 1));

  const risultato = Object.fromEntries(
    SORGENTI.map((s) => [s, [new Float32Array(totale), new Float32Array(totale)]]),
  );
  const pesi = new Float32Array(totale);
  const uscita = new Float32Array(2 * BLOCCO);
  const meta = BLOCCO / 2;
  const peso = (i) => (i < meta ? i + 1 : BLOCCO - i) / meta;

  for (let b = 0; b < blocchi; b++) {
    await avanzamento(b / blocchi);
    const da = b * PASSO;
    const audio = new Float32Array(2 * BLOCCO);
    for (let i = 0; i < BLOCCO; i++) {
      audio[i] = (sinistra[da + i] - media) / scarto;
      audio[BLOCCO + i] = (destra[da + i] - media) / scarto;
    }
    const { reale, immag } = spettro.diretto(audio);
    const esce = await sessione.run({
      spec_real: new ort.Tensor('float32', reale, [1, 2, RIGHE, COLONNE]),
      spec_imag: new ort.Tensor('float32', immag, [1, 2, RIGHE, COLONNE]),
      audio: new ort.Tensor('float32', audio, [1, 2, BLOCCO]),
    });
    const onda = esce.out_wave.data;
    for (let s = 0; s < SORGENTI.length; s++) {
      uscita.set(onda.subarray(s * 2 * BLOCCO, (s + 1) * 2 * BLOCCO));
      spettro.inverso(esce.out_spec_real.data, esce.out_spec_imag.data, s * 2 * CANALE, uscita);
      const [fs, fd] = risultato[SORGENTI[s]];
      for (let i = 0; i < BLOCCO; i++) {
        const p = peso(i);
        fs[da + i] += uscita[i] * p;
        fd[da + i] += uscita[BLOCCO + i] * p;
      }
    }
    for (let i = 0; i < BLOCCO; i++) pesi[da + i] += peso(i);
    for (const t of Object.values(esce)) t.dispose?.();
  }

  for (const [fs, fd] of Object.values(risultato)) {
    for (let i = 0; i < totale; i++) {
      fs[i] = (fs[i] / pesi[i]) * scarto + media;
      fd[i] = (fd[i] / pesi[i]) * scarto + media;
    }
  }
  await avanzamento(1);
  return risultato;
}
