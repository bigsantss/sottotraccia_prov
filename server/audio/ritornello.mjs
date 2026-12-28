// Trova i 30 secondi più importanti di una canzone, di solito il ritornello.
//
// Il ritornello è la parte che torna più volte (stessi accordi, stesso suono), è tra le più
// piene e comincia con uno stacco. Si misura tutto questo quattro volte al secondo e si dà un
// voto a ogni possibile punto di partenza.

import { FFT, finestraHann } from './fft.mjs';

const N = 16384;
const AL_SECONDO = 4;
const FASCE = 16;

export function trovaPezzi(sinistra, destra, frequenza, durataPezzo = 30, quanti = 3) {
  const durata = sinistra.length / frequenza;
  if (durata <= durataPezzo + 1) return [{ inizio: 0, voto: 1 }];

  const { croma, timbro, volume, quadri } = misura(sinistra, destra, frequenza);
  const Q = AL_SECONDO;
  const ultimo = Math.floor((durata - durataPezzo) * Q);
  const ripetizione = quantoSiRipete(croma, timbro, quadri, 16 * Q, 14 * Q);
  const pieno = mediaMobile(volume, 24 * Q);

  const voti = new Float64Array(ultimo + 1);
  const r = scala(ripetizione.subarray(0, Math.max(1, Math.min(ripetizione.length, ultimo + 1))), 0.5, 1);
  const p = scala(pieno.subarray(0, ultimo + 1), 0.2, 0.95);
  for (let i = 0; i <= ultimo; i++) {
    const prima = media(volume, i - 8 * Q, i);
    const dopo = media(volume, i, i + 8 * Q);
    const stacco = i < 4 * Q ? 0 : limita((dopo - prima) / 6, -0.3, 1);
    const cambio = i < 4 * Q ? 0 : 1 - coseno(timbro, i - 6 * Q, i, i + 6 * Q, quadri);
    const posto = i / Q / durata;
    let penalita = 0;
    if (posto < 0.08) penalita += 0.35; // introduzione
    if ((i / Q + durataPezzo) / durata > 0.97) penalita += 0.25; // coda che sfuma
    voti[i] = (r[i] ?? 0) + 1.1 * p[i] + 0.55 * stacco + 0.35 * limita(cambio, 0, 1) - penalita;
  }

  // I migliori, abbastanza distanti tra loro.
  const scelti = [];
  const ordine = Array.from(voti.keys()).sort((a, b) => voti[b] - voti[a]);
  for (const i of ordine) {
    if (scelti.length === quanti) break;
    if (scelti.every((s) => Math.abs(s.i - i) >= 15 * Q)) scelti.push({ i, voto: voti[i] });
  }
  const massimo = durata - durataPezzo;
  return scelti.map(({ i, voto }) => ({
    inizio: arrotonda(limita(attacco(sinistra, destra, frequenza, i / Q), 0, massimo)),
    voto: arrotonda(voto),
  }));
}

function misura(s, d, frequenza) {
  const fft = new FFT(N);
  const finestra = finestraHann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const passo = frequenza / AL_SECONDO;
  const quadri = Math.max(1, Math.floor(s.length / passo));
  const croma = new Float32Array(quadri * 12);
  const timbro = new Float32Array(quadri * FASCE);
  const volume = new Float32Array(quadri);

  // A quale nota e a quale fascia appartiene ogni riga dello spettro.
  const righe = N / 2;
  const nota = new Int8Array(righe).fill(-1);
  const pesoNota = new Float32Array(righe);
  const fascia = new Int8Array(righe).fill(-1);
  const orecchio = new Float32Array(righe);
  for (let b = 1; b < righe; b++) {
    const f = (b * frequenza) / N;
    if (f >= 80 && f <= 2000) {
      const altezza = 69 + 12 * Math.log2(f / 440);
      const vicina = Math.round(altezza);
      nota[b] = ((vicina % 12) + 12) % 12;
      pesoNota[b] = Math.exp(-0.5 * ((altezza - vicina) / 0.25) ** 2);
    }
    if (f >= 60 && f < 10000) {
      fascia[b] = Math.min(FASCE - 1, Math.floor((FASCE * Math.log(f / 60)) / Math.log(10000 / 60)));
    }
    // Curva A semplificata: i bassi profondi contano meno, come per l'orecchio.
    const f2 = f * f;
    const a =
      (12194 ** 2 * f2 * f2) /
      ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
    orecchio[b] = a * a;
  }

  const riempi = (quadro, potenza) => {
    const c = new Float64Array(12);
    const t = new Float64Array(FASCE);
    let v = 0;
    for (let b = 1; b < righe; b++) {
      const pw = potenza[b];
      v += pw * orecchio[b];
      if (nota[b] >= 0) c[nota[b]] += Math.sqrt(pw) * pesoNota[b];
      if (fascia[b] >= 0) t[fascia[b]] += pw;
    }
    volume[quadro] = 10 * Math.log10(v + 1e-9);
    const cima = Math.max(...c, 1e-9);
    for (let k = 0; k < 12; k++) croma[quadro * 12 + k] = Math.log1p((8 * c[k]) / cima);
    for (let k = 0; k < FASCE; k++) timbro[quadro * FASCE + k] = 10 * Math.log10(t[k] + 1e-7);
  };

  // Due quadri alla volta nella stessa trasformata.
  const pa = new Float64Array(righe);
  const pb = new Float64Array(righe);
  for (let q = 0; q < quadri; q += 2) {
    const a = Math.round((q + 0.5) * passo) - N / 2;
    const b = Math.round((q + 1.5) * passo) - N / 2;
    for (let i = 0; i < N; i++) {
      re[i] = ((s[a + i] ?? 0) + (d[a + i] ?? 0)) * 0.5 * finestra[i];
      im[i] = ((s[b + i] ?? 0) + (d[b + i] ?? 0)) * 0.5 * finestra[i];
    }
    fft.diretta(re, im);
    for (let k = 1; k < righe; k++) {
      const n = N - k;
      const ar = 0.5 * (re[k] + re[n]);
      const ai = 0.5 * (im[k] - im[n]);
      const br = 0.5 * (im[k] + im[n]);
      const bi = -0.5 * (re[k] - re[n]);
      pa[k] = ar * ar + ai * ai;
      pb[k] = br * br + bi * bi;
    }
    riempi(q, pa);
    if (q + 1 < quadri) riempi(q + 1, pb);
  }

  // Il timbro si misura rispetto alla media della canzone, il croma rispetto a se stesso.
  for (let k = 0; k < FASCE; k++) {
    let m = 0;
    let v = 0;
    for (let q = 0; q < quadri; q++) m += timbro[q * FASCE + k];
    m /= quadri;
    for (let q = 0; q < quadri; q++) v += (timbro[q * FASCE + k] - m) ** 2;
    const sc = Math.sqrt(v / quadri) + 1;
    for (let q = 0; q < quadri; q++) timbro[q * FASCE + k] = (timbro[q * FASCE + k] - m) / sc;
  }
  return {
    croma: unitari(sfuma(croma, quadri, 12, 2), quadri, 12, true),
    timbro: unitari(sfuma(timbro, quadri, FASCE, 2), quadri, FASCE, false),
    volume,
    quadri,
  };
}

function sfuma(dati, quadri, k, raggio) {
  const fuori = new Float32Array(dati.length);
  for (let q = 0; q < quadri; q++) {
    const da = Math.max(0, q - raggio);
    const a = Math.min(quadri - 1, q + raggio);
    for (let c = 0; c < k; c++) {
      let x = 0;
      for (let j = da; j <= a; j++) x += dati[j * k + c];
      fuori[q * k + c] = x / (a - da + 1);
    }
  }
  return fuori;
}

function unitari(dati, quadri, k, centra) {
  for (let q = 0; q < quadri; q++) {
    let m = 0;
    if (centra) for (let c = 0; c < k; c++) m += dati[q * k + c] / k;
    let v = 0;
    for (let c = 0; c < k; c++) v += (dati[q * k + c] - m) ** 2;
    v = Math.sqrt(v) + 1e-6;
    for (let c = 0; c < k; c++) dati[q * k + c] = (dati[q * k + c] - m) / v;
  }
  return dati;
}

// Per ogni punto: quanto i 16 secondi che seguono somigliano ad altri punti della canzone.
// Contano le tre somiglianze migliori, così un ritornello (tre volte) batte una strofa (due).
function quantoSiRipete(croma, timbro, quadri, lungo, distanza) {
  const n = quadri - lungo;
  if (n < 2) return new Float32Array(Math.max(1, n + 1));
  const somiglianza = new Float32Array((n + 1) * (n + 1));
  for (let lag = distanza; lag <= n; lag++) {
    let somma = 0;
    const coppia = new Float32Array(quadri - lag);
    for (let i = 0; i + lag < quadri; i++) {
      let c = 0;
      let t = 0;
      for (let k = 0; k < 12; k++) c += croma[i * 12 + k] * croma[(i + lag) * 12 + k];
      for (let k = 0; k < FASCE; k++) t += timbro[i * FASCE + k] * timbro[(i + lag) * FASCE + k];
      coppia[i] = 0.65 * c + 0.35 * t;
      somma += coppia[i];
      if (i >= lungo) somma -= coppia[i - lungo];
      if (i >= lungo - 1) {
        const a = i - lungo + 1;
        const v = somma / lungo;
        somiglianza[a * (n + 1) + a + lag] = v;
        somiglianza[(a + lag) * (n + 1) + a] = v;
      }
    }
  }
  const fuori = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const riga = somiglianza.subarray(i * (n + 1), (i + 1) * (n + 1));
    const migliori = [];
    for (let giro = 0; giro < 3; giro++) {
      let v = 0;
      let dove = -1;
      for (let j = 0; j <= n; j++) {
        if (riga[j] > v && migliori.every((m) => Math.abs(m.dove - j) >= distanza)) {
          v = riga[j];
          dove = j;
        }
      }
      if (dove < 0) break;
      migliori.push({ v, dove });
    }
    fuori[i] = 0.5 * (migliori[0]?.v ?? 0) + 0.3 * (migliori[1]?.v ?? 0) + 0.2 * (migliori[2]?.v ?? 0);
  }
  return fuori;
}

// Sposta l'inizio sul colpo più forte lì vicino, così il pezzo parte a tempo.
function attacco(s, d, frequenza, secondi) {
  const passo = Math.round(frequenza / 100);
  const da = Math.max(0, Math.round((secondi - 0.9) * 100));
  const a = Math.round((secondi + 0.9) * 100);
  let prima = energia(s, d, da * passo, passo);
  let migliore = 0;
  let dove = Math.round(secondi * 100);
  for (let q = da + 1; q <= a; q++) {
    const e = energia(s, d, q * passo, passo);
    const salto = Math.log(e + 1e-6) - Math.log(prima + 1e-6);
    const voto = Math.max(0, salto) * Math.sqrt(e);
    if (voto > migliore) {
      migliore = voto;
      dove = q;
    }
    prima = 0.6 * prima + 0.4 * e;
  }
  return Math.max(0, dove / 100 - 0.05);
}

function energia(s, d, da, quanti) {
  let e = 0;
  for (let i = 0; i < quanti; i++) {
    const x = (s[da + i] ?? 0) + (d[da + i] ?? 0);
    e += x * x;
  }
  return e / quanti;
}

function mediaMobile(v, lungo) {
  const fuori = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) fuori[i] = media(v, i, i + lungo);
  return fuori;
}

function media(v, da, a) {
  da = Math.max(0, da);
  a = Math.min(v.length, a);
  let x = 0;
  for (let i = da; i < a; i++) x += v[i];
  return a > da ? x / (a - da) : (v[Math.min(da, v.length - 1)] ?? 0);
}

function coseno(timbro, a, b, c, quadri) {
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let k = 0; k < FASCE; k++) {
    let x = 0;
    let y = 0;
    for (let q = Math.max(0, a); q < b; q++) x += timbro[q * FASCE + k];
    for (let q = b; q < Math.min(quadri, c); q++) y += timbro[q * FASCE + k];
    xy += x * y;
    xx += x * x;
    yy += y * y;
  }
  return xy / (Math.sqrt(xx * yy) + 1e-9);
}

// Porta i valori tra 0 e 1 usando due percentili come estremi.
function scala(v, basso, alto) {
  const o = Float64Array.from(v).sort();
  const a = o[Math.floor((o.length - 1) * basso)];
  const b = o[Math.floor((o.length - 1) * alto)];
  return Float64Array.from(v, (x) => limita((x - a) / (b - a + 1e-9), 0, 1));
}

const limita = (x, a, b) => Math.min(b, Math.max(a, x));
const arrotonda = (x) => Math.round(x * 1000) / 1000;
