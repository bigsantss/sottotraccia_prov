// Dai 6 strumenti separati alle 5 tracce del gioco.
//
// La separazione consegna sempre le stesse sei parti, anche quando in una canzone la batteria o
// la chitarra non ci sono: in una ballata per voce e pianoforte sono solo avanzi del pianoforte.
// Quindi prima si ascolta cosa c'è davvero e gli avanzi tornano allo strumento da cui vengono.
// Poi si mettono in fila: la batteria per prima, se c'è; la voce per ultima, se si canta; in mezzo
// gli altri, dal più difficile al più facile. Se sono troppi si uniscono i più deboli; se sono
// pochi si divide il principale, dalle note gravi alle alte.
// Sommando le 5 tracce si riottiene sempre l'originale.

import { finestre, picco, volume } from './livelli.mjs';
import { dividiPerNote } from './note.mjs';
import { ascolta } from './orecchio.mjs';
import { filtroFisso, ricomponi, spettro } from './spettro.mjs';

const MUTA = -32; // sotto questo livello, rispetto alla canzone, una parte non si sente
const VOLUME_FINALE = -15;
const MELODICHE = ['other', 'guitar', 'piano']; // le parti che possono essere uno strumento qualsiasi

// Le famiglie che si riconoscono, raccolte per come si chiamano nel gioco.
const GRUPPI = {
  pianoforte: ['pianoforte', 'tastiere'],
  chitarra: ['chitarra', 'corde'],
  organo: ['organo', 'fisarmonica'],
  archi: ['archi'],
  fiati: ['ottoni', 'legni'],
  sintetizzatore: ['sintetizzatore'],
  xilofono: ['xilofono'],
  cori: ['voce', 'coro'],
};
const NOTE_IN = {
  1: [null],
  2: ['note basse', 'note alte'],
  3: ['note basse', 'note medie', 'note alte'],
  4: ['note gravi', 'note basse', 'note medie', 'note alte'],
  5: ['note gravi', 'note basse', 'note medie', 'note alte', 'note acute'],
};

export async function scegliTracce(sorgenti, frequenza) {
  const { parti, volumeMisto } = await esamina(sorgenti, frequenza);
  const forte = (audio) => volume(audio, frequenza) - volumeMisto;
  const { batteria, basso, voce, melodia } = chiSuona(parti, forte);

  const servono = 5 - (batteria ? 1 : 0) - (voce ? 1 : 0) - (basso ? 1 : 0);
  let prime = batteria ? [batteria] : [];
  let centro = melodia;
  let ultima = voce;
  while (centro.length > servono) centro = unisciPiuDeboli(centro, forte);
  if (centro.length) centro = (await Promise.all(quantePartiPerUno(centro, servono).map(([c, n]) => perNote(c, n, frequenza)))).flat();
  if (basso) centro.unshift(basso);

  // Nessuno strumento da dividere, come in un rap o in un canto a cappella: si dividono la
  // batteria nei suoi pezzi, la voce dai toni più bassi ai più alti, il basso nelle sue note.
  let mancano = 5 - prime.length - centro.length - (ultima ? 1 : 0);
  if (mancano && batteria) {
    prime = pezziDiBatteria(batteria, voce || basso ? Math.min(3, mancano + 1) : mancano + 1, frequenza);
    mancano -= prime.length - 1;
  }
  if (mancano && voce) {
    const toni = perToni(voce, mancano + 1, frequenza);
    ultima = toni.pop();
    centro = [...centro, ...toni];
  } else if (mancano && basso) centro = await perNote(basso, mancano + 1, frequenza);

  centro = inOrdine(centro, frequenza);
  if (!ultima) ultima = centro.pop() ?? prime.pop(); // non si canta: chiude la parte che si riconosce meglio

  const tracce = [...prime, ...centro, ultima].map(({ tipo, nome, dettaglio = null, audio }) => ({ tipo, nome, dettaglio, audio }));
  return {
    tracce,
    siCanta: !!voce,
    ...quantoSiSente(parti, frequenza, volumeMisto, voce, batteria),
    livelli: livelliDiAscolto(tracce, frequenza, volumeMisto),
  };
}

// Un'occhiata veloce a un altro punto della canzone: lì si canta? C'è la batteria?
export async function assaggia(sorgenti, frequenza) {
  const { parti, volumeMisto } = await esamina(sorgenti, frequenza);
  const { batteria, voce } = chiSuona(parti, (audio) => volume(audio, frequenza) - volumeMisto);
  return quantoSiSente(parti, frequenza, volumeMisto, voce, batteria);
}

const quantoSiSente = (parti, frequenza, volumeMisto, voce, batteria) => ({
  voceAttiva: voce ? presenza(parti.vocals.audio, frequenza, volumeMisto - 14) : 0,
  batteriaAttiva: batteria ? presenza(parti.drums.audio, frequenza, volumeMisto - 20) : 0,
});

// --- Cosa c'è davvero ----------------------------------------------------------------------

async function esamina(sorgenti, frequenza) {
  const volumeMisto = volume(somma(Object.values(sorgenti)), frequenza);
  const parti = {};
  for (const [s, audio] of Object.entries(sorgenti)) {
    const livello = volume(audio, frequenza) - volumeMisto;
    const siSente = livello > MUTA;
    parti[s] = {
      s,
      audio,
      livello,
      presenza: siSente ? presenza(audio, frequenza, volumeMisto - 26) : 0,
      ...(siSente ? await ascolta(audio, s, frequenza) : { famiglie: {}, dettagli: {} }),
    };
  }
  // Riascoltati insieme, gli strumenti che accompagnano dicono la verità: un pianoforte che la
  // separazione ha sparpagliato in tre parti torna a essere un pianoforte.
  const insieme = MELODICHE.map((s) => parti[s]).filter((p) => p.livello > MUTA);
  parti.insieme = insieme.length > 1 ? await ascolta(somma(insieme.map((p) => p.audio)), 'insieme', frequenza) : { famiglie: {} };
  return { parti, volumeMisto };
}

const quota = (parte, ...famiglie) => famiglie.reduce((a, f) => a + (parte.famiglie[f] ?? 0), 0);

function chiSuona({ insieme, ...parti }, forte) {
  const { drums, bass, vocals } = parti;
  const eBatteria = quota(drums, 'batteria');
  const batteria = drums.presenza > 0.3 && ((eBatteria > 0.5 && drums.livello > -18) || (eBatteria > 0.65 && drums.livello > -22));
  // Senza batteria la mano sinistra del pianoforte passa facilmente per un basso: serve più certezza.
  const eBasso = quota(bass, 'basso');
  const basso = bass.presenza > 0.25 && eBasso > 0.5 && bass.livello > (batteria ? -20 : eBasso > 0.7 ? -15 : -11);
  const voce = vocals.presenza > 0.15 && quota(vocals, 'voce', 'coro') > (vocals.livello > -9 ? 0.4 : 0.5) && vocals.livello > -15;

  // Le altre parti valgono come strumento se si capisce che cosa sono. Più una parte è debole, più
  // bisogna esserne sicuri: gli avanzi della separazione suonano come un po' di tutto.
  const [principale, qPrincipale] = migliorGruppo(insieme);
  const diSicuro = qPrincipale > 0.4 ? principale : null; // lo strumento che c'è senz'altro
  const strumenti = new Map();
  const avanzi = [];
  let dubbia = null;
  const metti = (gruppo, parte) => strumenti.set(gruppo, [...(strumenti.get(gruppo) ?? []), parte]);
  for (const parte of Object.values(parti)) {
    if ((parte === drums && batteria) || (parte === bass && basso) || (parte === vocals && voce)) continue;
    const { s, livello } = parte;
    if (livello < -20 || parte.presenza < 0.25) {
      avanzi.push(parte);
      continue;
    }
    const [gruppo, q] = migliorGruppo(parte);
    const altro = Math.max(batteria ? quota(parte, 'batteria') : 0, basso ? quota(parte, 'basso') : 0);
    let serve = livello > -9 ? 0.4 : livello > -14 ? 0.45 : 0.52;
    if (gruppo === 'sintetizzatore') serve = livello > -12 ? 0.45 : 1; // gli avanzi somigliano a un sintetizzatore
    if (gruppo === principale) serve -= 0.08;
    if (parte === drums || parte === bass) serve += 0.1;
    const suo = diSicuro && gruppo === diSicuro && q > altro;
    // Se somiglia anche allo strumento principale, è lui: solo un po' sciupato dalla separazione.
    const avanzo = diSicuro && gruppo !== diSicuro && quota(parte, ...GRUPPI[diSicuro]) > 0.4 * q;
    if (suo || (q >= serve && q > altro && !avanzo)) metti(gruppo, parte);
    else if (s === 'other' && livello > -12 && altro < 0.45 && !(diSicuro && (avanzo || qPrincipale > 0.6))) dubbia = parte;
    else avanzi.push(parte);
  }
  // "Altri strumenti" solo se è davvero altro, e non un pezzo di uno strumento già riconosciuto.
  if (dubbia) strumenti.has(migliorGruppo(dubbia)[0]) ? avanzi.push(dubbia) : metti('altro', dubbia);
  // Se non si è riconosciuto niente, quello che resta di più forte è comunque uno strumento.
  const accompagna = avanzi.filter((p) => MELODICHE.includes(p.s) && p.livello > -20 && p.presenza > 0.25);
  if (accompagna.length && (!strumenti.size || (diSicuro && !strumenti.has(diSicuro)))) {
    const parte = accompagna.reduce((a, b) => (b.livello > a.livello ? b : a));
    avanzi.splice(avanzi.indexOf(parte), 1);
    const [gruppo, q] = migliorGruppo(parte);
    metti(diSicuro ?? (q > 0.33 ? gruppo : { guitar: 'chitarra', piano: 'pianoforte', other: 'altro' }[parte.s]), parte);
  }

  const crea = (tipo, nome, mie) => {
    const audio = mie.length > 1 ? somma(mie.map((p) => p.audio)) : mie[0].audio;
    return { tipo, nome, audio, livello: forte(audio), parti: mie };
  };
  const melodia = [...strumenti].map(([gruppo, mie]) => crea(gruppo, nomeDi(gruppo, mie, batteria), mie));
  const classica = !basso && melodia.length > 0 && melodia.every((m) => ['Archi', 'Fiati', 'Orchestra'].includes(m.nome));
  const chi = {
    batteria: batteria ? crea('batteria', classica ? 'Percussioni' : nomeBatteria(drums), [drums]) : null,
    basso: basso ? crea('basso', 'Basso', [bass]) : null,
    voce: voce ? crea('voce', quota(vocals, 'coro') > quota(vocals, 'voce') ? 'Coro' : 'Voce', [vocals]) : null,
    melodia,
  };

  // Ogni avanzo torna da chi gli somiglia di più, meglio se ha lo stesso posto nella separazione.
  const piuForte = [...melodia].sort((a, b) => b.livello - a.livello)[0];
  const generico = melodia.find((m) => m.parti.some((p) => p.s === 'other'));
  for (const parte of avanzi) {
    const colpi = quota(parte, 'batteria');
    const grave = quota(parte, 'basso');
    const casa =
      (chi.batteria && (parte === drums || colpi > 0.4) && chi.batteria) ||
      (chi.basso && (parte === bass || grave > 0.5) && chi.basso) ||
      (parte.livello > MUTA && melodia.find((m) => m.tipo === migliorGruppo(parte)[0])) ||
      (parte.livello > MUTA && ['guitar', 'piano'].includes(parte.s) && !diSicuro && generico) ||
      melodia.find((m) => m.tipo === diSicuro) ||
      piuForte || chi.voce || chi.basso || chi.batteria;
    if (!casa) {
      melodia.push(crea('altro', 'Strumenti', [parte])); // un suono che non somiglia a niente
      continue;
    }
    // Se quello che si aggiunge è forte quasi quanto lui e non gli somiglia, il nome deve dirlo.
    const estraneo = !diSicuro && parte.presenza > 0.25 && parte.livello > Math.max(-16, casa.livello - 6) && migliorGruppo(parte)[0] !== casa.tipo;
    if (estraneo && melodia.includes(casa) && casa.tipo !== 'altro' && !casa.nome.endsWith(' e altro')) casa.nome += ' e altro';
    casa.audio = somma([casa.audio, parte.audio]);
  }
  return chi;
}

function migliorGruppo(parte) {
  let migliore = [null, 0];
  for (const [gruppo, famiglie] of Object.entries(GRUPPI)) {
    const q = quota(parte, ...famiglie);
    if (q > migliore[1]) migliore = [gruppo, q];
  }
  return migliore;
}

function nomeDi(gruppo, mie, conBatteria) {
  const somme = {};
  const dettagli = {};
  let intero = 0;
  for (const p of mie) {
    const peso = 10 ** (p.livello / 10);
    intero += peso;
    for (const [f, v] of Object.entries(p.famiglie)) somme[f] = (somme[f] ?? 0) + v * peso;
    for (const [c, v] of Object.entries(p.dettagli)) dettagli[c] = Math.max(dettagli[c] ?? 0, v);
  }
  if (gruppo === 'pianoforte') return somme.pianoforte >= somme.tastiere * 1.3 && somme.pianoforte > somme.sintetizzatore ? 'Pianoforte' : 'Tastiere';
  if (gruppo === 'chitarra') {
    if (somme.chitarra >= somme.corde) return 'Chitarra';
    const [corda, v] = Object.entries({ Arpa: dettagli.arpa, Banjo: dettagli.banjo, Mandolino: dettagli.mandolino, Ukulele: dettagli.ukulele }).sort((a, b) => b[1] - a[1])[0];
    return v > 0.15 ? corda : 'Corde pizzicate';
  }
  if (gruppo === 'organo') return somme.organo >= somme.fisarmonica ? 'Organo' : 'Fisarmonica';
  if (gruppo === 'xilofono') return dettagli.campanelli > 0.25 ? 'Campanelli' : 'Xilofono';
  if (gruppo === 'altro') {
    const orchestra = !conBatteria && somme.archi > 0.12 * intero && somme.archi + somme.ottoni + somme.legni > 0.45 * intero;
    return orchestra ? 'Orchestra' : 'Altri strumenti';
  }
  return { archi: 'Archi', fiati: 'Fiati', sintetizzatore: 'Sintetizzatore', cori: 'Cori' }[gruppo];
}

// Maracas, tamburelli e battiti di mani non sono una batteria: manca la cassa.
function nomeBatteria({ audio, dettagli }) {
  const s = spettro(audio, 2048);
  let basse = 0;
  let tutte = 1e-12;
  for (let q = 0; q < s.quadri; q++) {
    for (let b = 0; b < s.righe; b++) {
      const e = s.moduli[q * s.righe + b] ** 2;
      tutte += e;
      if (b < 7) basse += e; // fino a 150 Hz
    }
  }
  return basse / tutte < 0.02 && dettagli.kit < 0.15 ? 'Percussioni' : 'Batteria';
}

// --- Dividere e unire ----------------------------------------------------------------------

// A chi toccano le parti in più: ogni volta allo strumento che, diviso, resta il più forte.
function quantePartiPerUno(centro, servono) {
  const quante = centro.map(() => 1);
  const ancora = () => centro.reduce((m, c, i) => (c.livello - 6 * Math.log2(quante[i]) > centro[m].livello - 6 * Math.log2(quante[m]) ? i : m), 0);
  for (let n = centro.length; n < servono; n++) quante[ancora()]++;
  return centro.map((c, i) => [c, quante[i]]);
}

async function perNote(strumento, quante, frequenza) {
  if (quante === 1) return [strumento];
  const audio = await dividiPerNote(strumento.audio, frequenza, quante);
  const intero = volume(strumento.audio, frequenza);
  // Se le note sono poche, o sempre le stesse, qualche parte resterebbe muta.
  if (!audio || audio.some((a) => volume(a, frequenza) < intero - 22)) return perToni(strumento, quante, frequenza);
  return audio.map((a, i) => ({ ...strumento, audio: a, dettaglio: NOTE_IN[quante][i], fascia: i }));
}

function pezziDiBatteria(batteria, quanti, frequenza) {
  if (quanti > 3) return perToni(batteria, quanti, frequenza); // un assolo di batteria
  const kit = batteria.nome === 'Batteria';
  const tagli = quanti === 3 ? [160, 5000] : [kit ? 160 : 3000];
  const nomi = !kit ? (quanti === 3 ? ['toni bassi', 'toni medi', 'toni alti'] : ['toni bassi', 'toni alti']) : quanti === 3 ? ['cassa', 'rullante e tamburi', 'piatti'] : ['cassa', 'rullante e piatti'];
  return perFasce(batteria.audio, tagli, frequenza).map((audio, i) => ({ ...batteria, audio, dettaglio: nomi[i], fascia: i }));
}

// Per quello che non è fatto di note chiare, e per la voce: dal suono più ovattato al più nitido,
// così a ogni passo si capisce un po' di più.
function perToni(strumento, quanti, frequenza) {
  const s = spettro(strumento.audio, 2048);
  const peso = new Float64Array(s.righe); // quanto conta ogni riga per l'orecchio, non per l'energia
  let intero = 0;
  for (let b = 2; b < s.righe; b++) {
    for (let q = 0; q < s.quadri; q++) peso[b] += s.moduli[q * s.righe + b];
    intero += peso[b];
  }
  const tagli = [];
  let finora = 0;
  for (let b = 2; b < s.righe && tagli.length < quanti - 1; b++) {
    finora += peso[b];
    if (finora >= (intero * (tagli.length + 1)) / quanti) tagli.push((b * frequenza) / 2048);
  }
  const nomi = NOTE_IN[quanti].map((n) => n.replace('note', 'toni').replace('basse', 'bassi').replace('medie', 'medi').replace('alte', 'alti').replace('acute', 'acuti'));
  return perFasce(strumento.audio, tagli, frequenza).map((audio, i) => ({ ...strumento, audio, dettaglio: nomi[i], fascia: i }));
}

function perFasce(audio, tagli, frequenza) {
  const s = spettro(audio, 2048);
  const sotto = (f, taglio) => 1 / (1 + (Math.max(1, f) / taglio) ** 8); // passaggio morbido, senza code
  return Array.from({ length: tagli.length + 1 }, (_, i) =>
    ricomponi(s, filtroFisso(s, frequenza, (f) => (i < tagli.length ? sotto(f, tagli[i]) : 1) - (i ? sotto(f, tagli[i - 1]) : 0))),
  );
}

function unisciPiuDeboli(centro, forte) {
  const [meno, poco, ...altri] = [...centro].sort((a, b) => a.livello - b.livello);
  const vicini = poco.livello - meno.livello < 8;
  let { tipo, nome } = poco;
  if (vicini) {
    const veri = [poco, meno].filter((c) => c.tipo !== 'altro').map((c) => c.nome.replace(' e altro', ''));
    tipo = 'altro';
    nome = veri.length === 2 ? `${veri[0]} e ${veri[1].toLowerCase()}` : veri.length ? `${veri[0]} e altro` : 'Altri strumenti';
  }
  const audio = somma([poco.audio, meno.audio]);
  return [...altri, { tipo, nome, audio, livello: forte(audio), parti: [...poco.parti, ...meno.parti] }];
}

// Il basso è il più difficile dopo la batteria; poi chi si riconosce di meno. Le parti dello
// stesso strumento restano in fila, dalla più grave alla più acuta.
function inOrdine(centro, frequenza) {
  const chiarezza = new Map(centro.map((c) => {
    const s = spettro(c.audio, 2048);
    const chiara = ricomponi(s, filtroFisso(s, frequenza, (f) => (f >= 300 && f <= 5000 ? 1 : 0)));
    return [c, c.tipo === 'basso' && !c.fascia ? -1000 : volume(chiara, frequenza)];
  }));
  const fila = [...centro].sort((a, b) => chiarezza.get(a) - chiarezza.get(b));
  const attese = new Map(); // le parti di ogni strumento, dalla più grave
  for (const c of [...centro].sort((a, b) => (a.fascia ?? 0) - (b.fascia ?? 0))) attese.set(c.nome, [...(attese.get(c.nome) ?? []), c]);
  return fila.map((c) => attese.get(c.nome).shift());
}

// --- Volumi e somme ------------------------------------------------------------------------

// Il volume da dare a ogni passo: una batteria da sola suonerebbe piano, quindi si alza un po'.
function livelliDiAscolto(tracce, frequenza, volumeMisto) {
  const base = VOLUME_FINALE - volumeMisto;
  const passi = [];
  let finora = null;
  for (const t of tracce) {
    finora = finora ? somma([finora, t.audio]) : t.audio;
    const mancano = VOLUME_FINALE - 1.5 - (volume(finora, frequenza) + base);
    const spazio = -20 * Math.log10(picco(finora) + 1e-9) + 3; // il resto lo tiene il limitatore
    const alza = Math.max(0, Math.min(mancano, 10));
    passi.push(10 ** (Math.min(base + alza, Math.max(spazio, base - 6)) / 20));
  }
  return passi.map((x) => Math.round(Math.min(x, 8) * 1000) / 1000);
}

function presenza(audio, frequenza, soglia) {
  const f = finestre(audio, frequenza);
  let n = 0;
  for (const x of f) if (x > soglia) n++;
  return f.length ? n / f.length : 0;
}

export function somma(lista) {
  const n = lista[0][0].length;
  return [0, 1].map((c) => {
    const y = new Float32Array(n);
    for (const a of lista) for (let i = 0; i < n; i++) y[i] += a[c][i];
    return y;
  });
}
