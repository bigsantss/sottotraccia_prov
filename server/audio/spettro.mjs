// Spettro di un audio a due canali, per dividerlo in parti pesando ogni frequenza istante per
// istante. I due canali viaggiano nella stessa trasformata: sinistra reale, destra immaginaria.

import { FFT, finestraHann } from './fft.mjs';

export function spettro(audio, N) {
  const H = N / 4;
  const n = audio[0].length;
  const quadri = Math.ceil(n / H) + 3;
  const righe = N / 2 + 1;
  const fft = new FFT(N);
  const w = finestraHann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const Re = new Float32Array(quadri * N);
  const Im = new Float32Array(quadri * N);
  const moduli = new Float32Array(quadri * righe);
  for (let q = 0; q < quadri; q++) {
    const da = (q - 3) * H;
    for (let i = 0; i < N; i++) {
      re[i] = (audio[0][da + i] ?? 0) * w[i];
      im[i] = (audio[1][da + i] ?? 0) * w[i];
    }
    fft.diretta(re, im);
    Re.set(re, q * N);
    Im.set(im, q * N);
    for (let b = 0; b < righe; b++) {
      const m = (N - b) % N;
      moduli[q * righe + b] = Math.sqrt(re[b] ** 2 + im[b] ** 2 + re[m] ** 2 + im[m] ** 2);
    }
  }
  return { N, H, n, quadri, righe, Re, Im, moduli, fft, w };
}

// Torna all'audio, con un peso da 0 a 1 per ogni quadro e ogni riga.
export function ricomponi({ N, H, n, quadri, righe, Re, Im, fft, w }, pesi) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const y = [new Float32Array(n), new Float32Array(n)];
  for (let q = 0; q < quadri; q++) {
    const da = (q - 3) * H;
    for (let b = 0; b < N; b++) {
      const p = pesi[q * righe + (b <= N / 2 ? b : N - b)];
      re[b] = Re[q * N + b] * p;
      im[b] = Im[q * N + b] * p;
    }
    fft.inversa(re, im);
    for (let i = 0; i < N; i++) {
      const j = da + i;
      if (j < 0 || j >= n) continue;
      y[0][j] += (re[i] * w[i]) / 1.5; // 1,5 è la somma delle finestre al quadrato con questo passo
      y[1][j] += (im[i] * w[i]) / 1.5;
    }
  }
  return y;
}

// Pesi uguali per tutta la durata: guadagno(frequenza) dice quanto passa di ogni riga.
export function filtroFisso(s, frequenza, guadagno) {
  const pesi = new Float32Array(s.quadri * s.righe);
  for (let b = 0; b < s.righe; b++) {
    const g = guadagno((b * frequenza) / s.N);
    for (let q = 0; q < s.quadri; q++) pesi[q * s.righe + b] = g;
  }
  return pesi;
}
