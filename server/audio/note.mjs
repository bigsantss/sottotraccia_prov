// Divide uno strumento per altezza delle note: da una parte le note gravi con tutti i loro
// armonici, dall'altra le acute, come se a suonare fossero la mano sinistra e la mano destra.
//
// Basic Pitch (Spotify, licenza Apache 2.0) dice quali note si sentono e quando. Poi si cerca
// quanto suona ognuna perché, tutte insieme, rifacciano lo spettro dello strumento: così si sa a
// quale nota appartiene ogni frequenza. Sommando le parti si riottiene sempre lo strumento intero.

import { rete } from './reti.mjs';
import { ricomponi, spettro } from './spettro.mjs';

// --- Quali note si sentono -----------------------------------------------------------------

const TASTI = 88; // quelli del pianoforte: il primo è il la più grave
const PRIMO_TASTO = 21;
const BLOCCO = 43844;
const PASSO = 256; // a 22050 campioni al secondo
const UTILI = 142; // istanti buoni in ogni blocco, senza i bordi
const BORDO = 15;

export async function leggiNote(audio) {
  const { ort, sessione } = await rete('note');
  const x = meta(audio);
  const istanti = Math.ceil(x.length / PASSO);
  const blocchi = Math.ceil(istanti / UTILI);
  const note = new Float32Array(istanti * TASTI);
  let cima = 1e-6;
  for (const v of x) cima = Math.max(cima, Math.abs(v));
  for (let b = 0; b < blocchi; b += 4) {
    const quanti = Math.min(4, blocchi - b);
    const dati = new Float32Array(quanti * BLOCCO);
    for (let k = 0; k < quanti; k++) {
      const da = ((b + k) * UTILI - BORDO) * PASSO;
      for (let i = 0; i < BLOCCO; i++) dati[k * BLOCCO + i] = ((x[da + i] ?? 0) * 0.9) / cima;
    }
    const uscita = await sessione.run({ [sessione.inputNames[0]]: new ort.Tensor('float32', dati, [quanti, BLOCCO, 1]) }, ['StatefulPartitionedCall:1']);
    const { data, dims } = uscita['StatefulPartitionedCall:1'];
    for (let k = 0; k < quanti; k++) {
      for (let i = 0; i < UTILI; i++) {
        const t = (b + k) * UTILI + i;
        if (t >= istanti) break;
        const da = (k * dims[1] + BORDO + i) * TASTI;
        note.set(data.subarray(da, da + TASTI), t * TASTI);
      }
    }
  }
  return { istanti, note };
}

// Un canale solo e metà dei campioni.
function meta([s, d]) {
  const K = 31;
  const h = Float64Array.from({ length: 2 * K + 1 }, (_, j) => {
    const i = j - K;
    return (i ? Math.sin((Math.PI * i) / 2) / (Math.PI * i) : 0.5) * (0.5 + 0.5 * Math.cos((Math.PI * i) / (K + 1)));
  });
  const y = new Float32Array(s.length >> 1);
  for (let j = 0; j < y.length; j++) {
    let v = 0;
    for (let i = Math.max(-K, -2 * j); i <= K && 2 * j + i < s.length; i++) v += h[i + K] * (s[2 * j + i] + d[2 * j + i]);
    y[j] = v / 2;
  }
  return y;
}

// --- A quale nota appartiene ogni frequenza ------------------------------------------------

const N = 4096;
const PRIMA = 28; // dal mi più grave del basso al do sopra le righe
const NOTE = 73;
const MASSIMA = 6000; // più su decidono le frequenze appena sotto
const ARMONICI = 30;
const RISONANZE = 24;
const RUMORI = 16;
const GIRI = 20;
const SOGLIA = 0.35;
const CODA = 0.92; // una nota lasciata si spegne piano, non di colpo

// Restituisce null se di note se ne riconoscono troppo poche, come in una chitarra molto distorta.
export async function dividiPerNote(audio, frequenza, quante) {
  const ascolto = await leggiNote(audio);
  const s = spettro(audio, N);
  const modello = spiega(s, frequenza, ascolto);
  if (modello.quota < 0.28) return null;
  const tagli = scegliTagli(modello, quante);
  return pesiPerGruppo(s, modello, tagli).map((pesi) => ricomponi(s, pesi));
}

function spiega(s, frequenza, ascolto) {
  const { quadri: T, righe, moduli } = s;
  const hz = frequenza / N;
  const F = Math.min(righe, Math.ceil(MASSIMA / hz) + 3);
  let media = 0;
  for (let t = 0; t < T; t++) for (let f = 0; f < F; f++) media += moduli[t * righe + f];
  media = media / (T * F) + 1e-12;

  // Ogni nota è una scala di armonici; ogni armonico occupa quattro o cinque righe.
  const scarto = accordatura(s, hz, media);
  const da = new Int32Array(NOTE + 1); // i primi armonici di ogni nota
  const armonico = [];
  const primaRiga = [];
  const lobi = [];
  const risonanza = [];
  for (let p = 0; p < NOTE; p++) {
    da[p] = armonico.length;
    const f0 = 440 * 2 ** ((PRIMA + p + scarto - 69) / 12);
    for (let h = 1; h <= ARMONICI; h++) {
      const f = h * f0 * Math.sqrt(1 + 0.00012 * h * h); // le corde vere sono appena crescenti
      if (f > MASSIMA) break;
      const c = f / hz;
      const riga = Math.max(0, Math.ceil(c - 2));
      armonico.push(h - 1);
      primaRiga.push(riga);
      lobi.push(Float64Array.from({ length: Math.min(F - 1, Math.floor(c + 2)) - riga + 1 }, (_, i) => lobo(riga + i - c)));
      risonanza.push(Math.max(0, Math.min(RISONANZE - 1.001, ((RISONANZE - 1) * Math.log(f / 40)) / Math.log(MASSIMA / 40))));
    }
  }
  da[NOTE] = armonico.length;
  const C = armonico.length;
  const area = Float64Array.from(lobi, (l) => l.reduce((a, x) => a + x, 0));

  // Il timbro è lo stesso per tutte le note: quanto vale ogni armonico e cosa esalta la cassa.
  const corda = Float64Array.from({ length: ARMONICI }, (_, h) => 1 / (h + 1));
  const cassa = new Float64Array(RISONANZE).fill(1);
  const W = new Float64Array(C);
  const aggiornaTimbro = () => {
    for (let i = 0; i < C; i++) {
      const j = Math.floor(risonanza[i]);
      const q = risonanza[i] - j;
      W[i] = corda[armonico[i]] * (cassa[j] * (1 - q) + cassa[j + 1] * q);
    }
  };
  aggiornaTimbro();

  // Tutto quello che nota non è (colpi, soffi, riverbero): fasce larghe.
  const rumore = new Float64Array(RUMORI * F);
  const areaRumore = new Float64Array(RUMORI);
  for (let z = 0; z < RUMORI; z++) {
    for (let f = 1; f < F; f++) {
      const v = Math.max(0, 1 - Math.abs(((RUMORI - 1) * Math.log(Math.max(f * hz, 60) / 60)) / Math.log(MASSIMA / 60) - z));
      rumore[z * F + f] = v;
      areaRumore[z] += v;
    }
  }

  const forza = new Float32Array(T * NOTE); // quanto suona ogni nota in ogni quadro
  const soffio = new Float32Array(T * RUMORI);
  for (let t = 0; t < T; t++) {
    let v = 0;
    for (let f = 0; f < F; f++) v += moduli[t * righe + f];
    v /= F;
    for (let z = 0; z < RUMORI; z++) soffio[t * RUMORI + z] = v / 8 + 1e-9;
    const centro = ((t - 3) * s.H + N / 2) / (2 * PASSO);
    const largo = s.H / (2 * PASSO);
    for (let p = 0; p < NOTE; p++) {
      let a = 0;
      for (let k = Math.max(0, Math.floor(centro - largo)); k <= centro + largo + 1 && k < ascolto.istanti; k++) {
        a = Math.max(a, ascolto.note[k * TASTI + PRIMA + p - PRIMO_TASTO]);
      }
      const prima = t ? forza[(t - 1) * NOTE + p] * CODA : 0;
      a = Math.max(a >= SOGLIA ? a : 0, prima);
      forza[t * NOTE + p] = a < 0.02 ? 0 : a;
    }
  }
  for (let t = 0; t < T; t++) {
    let v = 0;
    for (let f = 0; f < F; f++) v += moduli[t * righe + f];
    for (let p = 0; p < NOTE; p++) forza[t * NOTE + p] *= v / F / 4 + 1e-9;
  }

  // Aggiornamenti moltiplicativi (divergenza di Kullback-Leibler): a ogni giro il modello
  // somiglia un po' di più allo spettro vero.
  const stima = new Float64Array(F);
  const rapporto = new Float64Array(F);
  for (let giro = 0; giro < GIRI; giro++) {
    const visto = new Float64Array(C);
    const suonato = new Float64Array(NOTE);
    const atteso = new Float64Array(NOTE);
    for (let p = 0; p < NOTE; p++) for (let i = da[p]; i < da[p + 1]; i++) atteso[p] += W[i] * area[i];
    for (let t = 0; t < T; t++) {
      stima.fill(media * 1e-3);
      for (let p = 0; p < NOTE; p++) {
        const v = forza[t * NOTE + p];
        if (v > 0) for (let i = da[p]; i < da[p + 1]; i++) aggiungi(stima, primaRiga[i], lobi[i], v * W[i]);
      }
      for (let z = 0; z < RUMORI; z++) {
        const v = soffio[t * RUMORI + z];
        for (let f = 1; f < F; f++) stima[f] += v * rumore[z * F + f];
      }
      for (let f = 0; f < F; f++) rapporto[f] = moduli[t * righe + f] / stima[f];
      for (let p = 0; p < NOTE; p++) {
        const v = forza[t * NOTE + p];
        if (!(v > 0)) continue;
        let n = 0;
        for (let i = da[p]; i < da[p + 1]; i++) {
          const x = raccogli(rapporto, primaRiga[i], lobi[i]);
          n += W[i] * x;
          visto[i] += v * x;
        }
        suonato[p] += v;
        forza[t * NOTE + p] = (v * n) / atteso[p];
      }
      for (let z = 0; z < RUMORI; z++) {
        let n = 0;
        for (let f = 1; f < F; f++) n += rumore[z * F + f] * rapporto[f];
        soffio[t * RUMORI + z] *= n / areaRumore[z];
      }
    }
    if (giro < 4) continue;
    const su = new Float64Array(ARMONICI);
    const giu = new Float64Array(ARMONICI);
    for (let p = 0; p < NOTE; p++) {
      for (let i = da[p]; i < da[p + 1]; i++) {
        const r = W[i] / corda[armonico[i]];
        su[armonico[i]] += r * visto[i];
        giu[armonico[i]] += r * area[i] * suonato[p];
      }
    }
    for (let h = 0; h < ARMONICI; h++) if (giu[h] > 0) corda[h] *= Math.sqrt(su[h] / giu[h]);
    const cima = Math.max(...corda);
    for (let h = 0; h < ARMONICI; h++) corda[h] = Math.max(corda[h] / cima, 1e-4);
    const x = new Float64Array(RISONANZE);
    const y = new Float64Array(RISONANZE);
    for (let p = 0; p < NOTE; p++) {
      for (let i = da[p]; i < da[p + 1]; i++) {
        const j = Math.floor(risonanza[i]);
        const q = risonanza[i] - j;
        const a = corda[armonico[i]] * visto[i];
        const b = corda[armonico[i]] * area[i] * suonato[p];
        x[j] += (1 - q) * a;
        y[j] += (1 - q) * b;
        x[j + 1] += q * a;
        y[j + 1] += q * b;
      }
    }
    let logaritmi = 0;
    for (let j = 0; j < RISONANZE; j++) {
      if (y[j] > 0) cassa[j] = Math.max(1e-3, Math.min(1e3, cassa[j] * Math.sqrt(x[j] / y[j])));
      logaritmi += Math.log(cassa[j]);
    }
    for (let j = 0; j < RISONANZE; j++) cassa[j] /= Math.exp(logaritmi / RISONANZE);
    aggiornaTimbro();
  }

  const peso = new Float64Array(NOTE);
  for (let p = 0; p < NOTE; p++) for (let i = da[p]; i < da[p + 1]; i++) peso[p] += W[i] * area[i];
  let note = 0;
  let resto = 1e-12;
  for (let t = 0; t < T; t++) {
    for (let p = 0; p < NOTE; p++) note += forza[t * NOTE + p] * peso[p];
    for (let z = 0; z < RUMORI; z++) resto += soffio[t * RUMORI + z] * areaRumore[z];
  }
  return { F, forza, soffio, W, da, primaRiga, lobi, rumore, peso, quota: note / (note + resto) };
}

function aggiungi(dove, riga, lobo, quanto) {
  for (let k = 0; k < lobo.length; k++) dove[riga + k] += quanto * lobo[k];
}
function raccogli(dove, riga, lobo) {
  let x = 0;
  for (let k = 0; k < lobo.length; k++) x += dove[riga + k] * lobo[k];
  return x;
}

// Forma di una nota pura nello spettro con la finestra di Hann, a d righe dal centro.
function lobo(d) {
  d = Math.abs(d);
  if (d < 1e-6) return 1;
  if (Math.abs(d - 1) < 1e-6) return 0.5;
  return d >= 2 ? 0 : Math.abs(Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)));
}

// Di quanto lo strumento è accordato sopra o sotto il la a 440, in semitoni.
function accordatura({ quadri, righe, moduli }, hz, media) {
  let x = 0;
  let y = 0;
  for (let t = 0; t < quadri; t += 2) {
    for (let f = Math.ceil(200 / hz); f < 2000 / hz; f++) {
      const [a, b, c] = [moduli[t * righe + f - 1], moduli[t * righe + f], moduli[t * righe + f + 1]];
      if (b <= a || b < c || b < media * 4) continue;
      const [la, lb, lc] = [a, b, c].map((v) => Math.log(v + 1e-9));
      const nota = 69 + 12 * Math.log2(((f + (0.5 * (la - lc)) / (la - 2 * lb + lc)) * hz) / 440);
      x += b * Math.cos(2 * Math.PI * nota);
      y += b * Math.sin(2 * Math.PI * nota);
    }
  }
  return Math.atan2(y, x) / (2 * Math.PI);
}

// I punti in cui tagliare la tastiera perché ogni parte suoni più o meno quanto le altre.
function scegliTagli({ forza, peso }, quante) {
  const T = forza.length / NOTE;
  const finora = new Float64Array(NOTE + 1);
  for (let p = 0; p < NOTE; p++) {
    let v = 0;
    for (let t = 0; t < T; t++) v += forza[t * NOTE + p];
    finora[p + 1] = finora[p] + v * peso[p];
  }
  const intero = finora[NOTE] + 1e-12;
  const costo = (da, a) => Math.log(((finora[a] - finora[da]) / intero) * quante + 1e-3) ** 2;
  // migliore[k][a]: come dividere in k parti le prime a note
  let migliore = Float64Array.from({ length: NOTE + 1 }, (_, a) => (a ? costo(0, a) : Infinity));
  const scelte = [];
  for (let k = 2; k <= quante; k++) {
    const scelta = new Int32Array(NOTE + 1);
    const nuovo = new Float64Array(NOTE + 1).fill(Infinity);
    for (let a = k; a <= NOTE; a++) {
      for (let da = k - 1; da < a; da++) {
        const c = migliore[da] + costo(da, a);
        if (c < nuovo[a]) [nuovo[a], scelta[a]] = [c, da];
      }
    }
    migliore = nuovo;
    scelte.unshift(scelta);
  }
  const tagli = [];
  let a = NOTE;
  for (const scelta of scelte) tagli.unshift((a = scelta[a]));
  return tagli; // tagli[g] è la prima nota della parte g + 1
}

function pesiPerGruppo(s, { F, forza, soffio, W, da, primaRiga, lobi, rumore, peso }, tagli) {
  const { quadri: T, righe } = s;
  const G = tagli.length + 1;
  const gruppo = Int32Array.from({ length: NOTE }, (_, p) => tagli.filter((t) => p >= t).length);
  const suona = new Float64Array(T * G);
  for (let t = 0; t < T; t++) for (let p = 0; p < NOTE; p++) suona[t * G + gruppo[p]] += forza[t * NOTE + p] * peso[p];
  const pesi = Array.from({ length: G }, () => new Float32Array(T * righe));
  const parte = Array.from({ length: G }, () => new Float64Array(F));
  const vicino = new Float64Array(G);
  for (let t = 0; t < T; t++) {
    for (const x of parte) x.fill(0);
    for (let p = 0; p < NOTE; p++) {
      const v = forza[t * NOTE + p];
      if (v > 0) for (let i = da[p]; i < da[p + 1]; i++) aggiungi(parte[gruppo[p]], primaRiga[i], lobi[i], v * W[i]);
    }
    // Colpi e riverbero seguono le parti che in quel momento suonano di più.
    let tutte = 0;
    for (let g = 0; g < G; g++) {
      vicino[g] = 1e-9;
      for (let k = Math.max(0, t - 2); k <= Math.min(T - 1, t + 2); k++) vicino[g] += suona[k * G + g];
      tutte += vicino[g];
    }
    for (let f = 0; f < F; f++) {
      let z = 0;
      for (let k = 0; k < RUMORI; k++) z += soffio[t * RUMORI + k] * rumore[k * F + f];
      let intero = 0;
      for (let g = 0; g < G; g++) intero += parte[g][f] = (parte[g][f] + (z * vicino[g]) / tutte + 1e-12) ** 1.3;
      for (let g = 0; g < G; g++) pesi[g][t * righe + f] = parte[g][f] / intero;
    }
    for (let g = 0; g < G; g++) {
      let alto = 0;
      for (let f = F >> 1; f < F - 2; f++) alto += pesi[g][t * righe + f];
      pesi[g].fill(alto / (F - 2 - (F >> 1)), t * righe + F - 2, (t + 1) * righe);
    }
  }
  return pesi;
}

export const perProva = { spiega, scegliTagli, pesiPerGruppo, NOTE, PRIMA };
