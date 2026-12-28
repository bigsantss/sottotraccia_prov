// Trasformata di Fourier veloce (radix-2, sul posto).

export class FFT {
  constructor(n) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error('La FFT vuole una potenza di 2');
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const bit = Math.log2(n);
    this.ordine = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bit; b++) if (i & (1 << b)) r |= 1 << (bit - 1 - b);
      this.ordine[i] = r;
    }
  }

  // re e im: Float64Array lunghi n, modificati sul posto.
  diretta(re, im) {
    this.#calcola(re, im, -1);
  }

  // Inversa già divisa per n.
  inversa(re, im) {
    this.#calcola(re, im, 1);
    const s = 1 / this.n;
    for (let i = 0; i < this.n; i++) {
      re[i] *= s;
      im[i] *= s;
    }
  }

  #calcola(re, im, segno) {
    const { n, cos, sin, ordine } = this;
    for (let i = 0; i < n; i++) {
      const j = ordine[i];
      if (j > i) {
        const a = re[i];
        re[i] = re[j];
        re[j] = a;
        const b = im[i];
        im[i] = im[j];
        im[j] = b;
      }
    }
    for (let ampiezza = 2; ampiezza <= n; ampiezza <<= 1) {
      const meta = ampiezza >> 1;
      const salto = n / ampiezza;
      for (let i = 0; i < n; i += ampiezza) {
        for (let k = 0, t = 0; k < meta; k++, t += salto) {
          const a = i + k;
          const b = a + meta;
          const wr = cos[t];
          const wi = segno * sin[t];
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

// Finestra di Hann periodica.
export function finestraHann(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
  return w;
}
