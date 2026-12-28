// Misura quanto "suona forte" un audio, con lo standard usato dalle radio (ITU-R BS.1770).

function filtri(frequenza) {
  const alto = () => {
    const G = 3.999843853973347;
    const Q = 0.7071752369554196;
    const K = Math.tan((Math.PI * 1681.974450955533) / frequenza);
    const Vh = 10 ** (G / 20);
    const Vb = Vh ** 0.4996667741545416;
    const a0 = 1 + K / Q + K * K;
    return [
      (Vh + (Vb * K) / Q + K * K) / a0,
      (2 * (K * K - Vh)) / a0,
      (Vh - (Vb * K) / Q + K * K) / a0,
      (2 * (K * K - 1)) / a0,
      (1 - K / Q + K * K) / a0,
    ];
  };
  const basso = () => {
    const Q = 0.5003270373238773;
    const K = Math.tan((Math.PI * 38.13547087602444) / frequenza);
    const a0 = 1 + K / Q + K * K;
    return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  };
  return [alto(), basso()];
}

function filtra(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

// Volume percepito a finestre di 0,4 secondi, una ogni 0,1.
export function finestre(audio, frequenza) {
  const [f1, f2] = filtri(frequenza);
  const canali = audio.map((c) => filtra(filtra(c, f1), f2));
  const passo = Math.round(frequenza / 10);
  const quante = Math.max(0, Math.floor(audio[0].length / passo) - 3);
  const pezzi = new Float64Array(Math.floor(audio[0].length / passo));
  for (let p = 0; p < pezzi.length; p++) {
    let e = 0;
    for (const c of canali) for (let i = p * passo; i < (p + 1) * passo; i++) e += c[i] * c[i];
    pezzi[p] = e / passo;
  }
  const fuori = new Float64Array(quante);
  for (let i = 0; i < quante; i++) {
    const e = (pezzi[i] + pezzi[i + 1] + pezzi[i + 2] + pezzi[i + 3]) / 4;
    fuori[i] = -0.691 + 10 * Math.log10(e + 1e-12);
  }
  return fuori;
}

const mediaDi = (v) => 10 * Math.log10(v.reduce((a, x) => a + 10 ** (x / 10), 0) / v.length + 1e-12);

// Volume complessivo, ignorando i silenzi. -120 se l'audio è muto.
export function volume(audio, frequenza) {
  const tutte = Array.from(finestre(audio, frequenza)).filter((x) => x > -70);
  if (!tutte.length) return -120;
  const soglia = mediaDi(tutte) - 10;
  return mediaDi(tutte.filter((x) => x > soglia));
}

export function picco(audio) {
  let p = 0;
  for (const c of audio) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
}
