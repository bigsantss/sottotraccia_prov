// L'orecchio del gioco: dice quale strumento si sente davvero in una parte separata.
//
// Le parti che escono dalla separazione hanno sempre gli stessi nomi, ma dentro può esserci
// altro: gli avanzi di uno strumento diverso, o uno strumento che in quell'elenco non c'è.
// YAMNet (Google, licenza Apache 2.0) riconosce i suoni; un ultimo strato, allenato su canzoni
// di cui si conosceva ogni strumento, traduce il suo giudizio nelle famiglie qui sotto.

import { FFT } from './fft.mjs';
import { rete } from './reti.mjs';

// Per ogni famiglia, le classi di YAMNet che le corrispondono.
const CLASSI = {
  batteria: [156, 157, 158, 159, 160, 161, 163, 165, 166, 167, 168, 169, 170, 171],
  basso: [137, 189],
  chitarra: [134, 135, 136, 138, 139, 140, 141],
  pianoforte: [148],
  tastiere: [147, 149, 155],
  organo: [150, 151, 152],
  fisarmonica: [203, 204, 205],
  archi: [184, 185, 186, 187, 188],
  ottoni: [180, 181, 182, 183],
  legni: [190, 191, 192, 193],
  sintetizzatore: [153, 154],
  xilofono: [174, 175, 176, 177, 178],
  corde: [142, 143, 144, 145, 146, 194], // banjo, sitar, mandolino, cetra, ukulele, arpa
  voce: [0, 1, 2, 3, 6, 9, 10, 11, 12, 24, 26, 29, 30, 31, 32, 249, 250, 266], // anche parlata, per il rap
  coro: [25, 27, 28],
};
export const FAMIGLIE = Object.keys(CLASSI);
const PARTI = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano', 'canzone', 'insieme'];
// Queste servono da sole, per scegliere il nome più preciso.
const DETTAGLI = { kit: [157, 158, 160, 163], arpa: [194], banjo: [142], mandolino: [144], ukulele: [146], campanelli: [173, 176, 195, 200] };

const FINESTRA = 96; // quadri da un centesimo di secondo: quasi un secondo
const SALTO = 48;
const RIGHE = 257;

// Restituisce quanto c'è di ogni famiglia, da 0 a 1, più qualche dettaglio.
export async function ascolta(audio, parte, frequenza = 44100) {
  const { ort, sessione } = await rete('orecchio');
  const x = a16000(audio, frequenza);
  let energia = 0;
  for (const v of x) energia += v * v;
  const alza = 0.1 / (Math.sqrt(energia / x.length) + 1e-9);
  const { quadri, moduli, forza } = quadriDi(x, alza);
  const finestre = Math.max(1, 1 + Math.floor((quadri - FINESTRA) / SALTO));

  const famiglie = new Float64Array(FAMIGLIE.length);
  const classi = new Float64Array(521);
  let peso = 0;
  for (let da = 0; da < finestre; da += 32) {
    const quante = Math.min(32, finestre - da);
    const spettri = new Float32Array(quante * FINESTRA * RIGHE);
    const chi = new Float32Array(quante * 8);
    for (let k = 0; k < quante; k++) {
      const q = (da + k) * SALTO;
      spettri.set(moduli.subarray(q * RIGHE, Math.min(quadri, q + FINESTRA) * RIGHE), k * FINESTRA * RIGHE);
      chi[k * 8 + PARTI.indexOf(parte)] = 1;
    }
    const uscita = await sessione.run({
      spettro: new ort.Tensor('float32', spettri, [quante, FINESTRA, RIGHE]),
      parte: new ort.Tensor('float32', chi, [quante, 8]),
    });
    for (let k = 0; k < quante; k++) {
      // Contano di più i momenti in cui suona più forte.
      let p = 0;
      for (let q = (da + k) * SALTO; q < Math.min(quadri, (da + k) * SALTO + FINESTRA); q++) p += forza[q];
      p = Math.sqrt(p) + 1e-9;
      peso += p;
      for (let f = 0; f < FAMIGLIE.length; f++) famiglie[f] += p * uscita.famiglie.data[k * FAMIGLIE.length + f];
      for (let c = 0; c < 521; c++) classi[c] += p * uscita.classi.data[k * 521 + c];
    }
  }
  // Al giudizio dello strato allenato si unisce quello diretto di YAMNet, che conta quando è
  // convinto: ha imparato da registrazioni vere di ogni genere.
  const punteggio = (indici) => Math.max(...indici.map((i) => classi[i])) / peso;
  const diretti = FAMIGLIE.map((f) => punteggio(CLASSI[f]));
  const tutti = diretti.reduce((a, v) => a + v, 1e-6);
  const conta = 0.4 * Math.min(1, Math.max(...diretti) / 0.25);
  return {
    famiglie: Object.fromEntries(FAMIGLIE.map((f, i) => [f, (1 - conta) * (famiglie[i] / peso) + (conta * diretti[i]) / tutti])),
    dettagli: Object.fromEntries(Object.entries(DETTAGLI).map(([k, indici]) => [k, punteggio(indici)])),
  };
}

// Spettri di 400 campioni ogni 160, come li vuole YAMNet. Due quadri per trasformata.
function quadriDi(x, alza) {
  const quadri = Math.max(FINESTRA, 1 + Math.floor((x.length - 400) / 160));
  const moduli = new Float32Array(quadri * RIGHE);
  const forza = new Float64Array(quadri);
  const fft = new FFT(512);
  const re = new Float64Array(512);
  const im = new Float64Array(512);
  const w = Float64Array.from({ length: 400 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 400));
  const campione = (i) => Math.max(-1, Math.min(1, (x[i] ?? 0) * alza));
  for (let q = 0; q < quadri; q += 2) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < 400; i++) {
      const a = campione(q * 160 + i);
      const b = campione((q + 1) * 160 + i);
      re[i] = a * w[i];
      im[i] = b * w[i];
      forza[q] += a * a;
      if (q + 1 < quadri) forza[q + 1] += b * b;
    }
    fft.diretta(re, im);
    for (let k = 0; k < RIGHE; k++) {
      const n = (512 - k) % 512;
      moduli[q * RIGHE + k] = 0.5 * Math.hypot(re[k] + re[n], im[k] - im[n]);
      if (q + 1 < quadri) moduli[(q + 1) * RIGHE + k] = 0.5 * Math.hypot(im[k] + im[n], re[k] - re[n]);
    }
  }
  return { quadri, moduli, forza };
}

// Un canale solo a 16000 campioni al secondo, con un filtro che toglie prima le frequenze di troppo.
function a16000([s, d], frequenza) {
  const passo = frequenza / 16000;
  const K = 64;
  const FASI = 160;
  const taglio = 7800 / frequenza;
  const filtri = Array.from({ length: FASI }, (_, f) => {
    const h = Float64Array.from({ length: 2 * K }, (_, j) => {
      const t = j - K + 1 - f / FASI;
      const seno = Math.abs(t) < 1e-9 ? 2 * taglio : Math.sin(2 * Math.PI * taglio * t) / (Math.PI * t);
      return seno * (0.5 + 0.5 * Math.cos((Math.PI * t) / (K + 1)));
    });
    const somma = h.reduce((a, v) => a + v, 0);
    return h.map((v) => v / somma);
  });
  const y = new Float32Array(Math.floor(s.length / passo));
  for (let i = 0; i < y.length; i++) {
    let intero = Math.floor(i * passo);
    let fase = Math.round((i * passo - intero) * FASI);
    if (fase === FASI) {
      fase = 0;
      intero++;
    }
    const h = filtri[fase];
    let v = 0;
    for (let j = 0; j < 2 * K; j++) {
      const k = intero + j - K + 1;
      if (k >= 0 && k < s.length) v += h[j] * (s[k] + d[k]);
    }
    y[i] = v / 2;
  }
  return y;
}
