// L'elenco delle canzoni. La copia di lavoro sta in Redis, insieme alla partita; ogni canzone
// pronta ha però la sua scheda anche accanto alle tracce, nell'archivio Blob: se Redis si svuota,
// l'elenco si ricostruisce da lì.

import { chiaveCasuale } from './partita.mjs';
import { elenca, leggi, metti, togli } from './deposito.mjs';
import { comando, insieme, pausa } from './redis.mjs';
import { titoloBase } from './titoli.mjs';

const INDIZI = 4;
const METODO = 2; // come si scelgono le tracce: cresce quando migliora, così si sa quali canzoni rifare
const PRESTITO = 90; // secondi: se chi prepara una canzone sparisce, dopo questo tempo riparte un altro
const TENTATIVI = 3;
const CESTINO = 6 * 3600_000; // i file di una canzone tolta servono ancora alle partite in corso
export const SPAZIO = 950e6; // l'archivio gratuito è di 1 GB, e oltre si blocca per un mese

export class ErroreCatalogo extends Error {}

export const nuovoId = () => chiaveCasuale(9);
export const cartella = (id) => `canzoni/${id}/`;
export const pezzoArrivato = (id, n) => `arrivi/${id}/${String(n).padStart(3, '0')}`;

// --- Leggere e cambiare l'elenco -----------------------------------------------------------

let cassetto = null; // l'ultimo elenco letto, con la sua versione

const vuoto = () => ({ v: 0, canzoni: [], esiti: [], quantiEsiti: 0, rinnovate: 0 });

// versione: quella che c'è adesso in Redis, se la si conosce già.
export async function catalogo(versione) {
  if (versione != null && cassetto && String(cassetto.v) === String(versione)) return cassetto;
  const testo = await comando('GET', 'st:canzoni');
  if (testo == null) return ricostruisci();
  const letto = JSON.parse(testo);
  if (!cassetto || letto.v >= cassetto.v || versione != null) cassetto = letto;
  return letto;
}

const SCRIVI = `
if (redis.call('GET', KEYS[2]) or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
return 1`;

// cosa(elenco) lo cambia sul posto. Se intanto qualcun altro l'ha cambiato, si rifà da capo.
export async function cambia(cosa) {
  for (let giro = 0; giro < 12; giro++) {
    const prima = await catalogo();
    const c = structuredClone(prima);
    const esito = await cosa(c);
    c.v = prima.v + 1;
    if (await comando('EVAL', SCRIVI, 2, 'st:canzoni', 'st:canzoni:v', prima.v, JSON.stringify(c), c.v)) {
      cassetto = c;
      return esito;
    }
    await pausa(20 + Math.random() * 60 * (giro + 1));
  }
  throw new Error('L\'elenco delle canzoni è occupato');
}

async function ricostruisci() {
  if ((await comando('SET', 'st:ricostruisco', 1, 'NX', 'EX', 60)) !== 'OK') {
    for (let i = 0; i < 100; i++) {
      await pausa(300);
      const testo = await comando('GET', 'st:canzoni');
      if (testo != null) return (cassetto = JSON.parse(testo));
    }
    throw new Error('L\'elenco delle canzoni non si riesce a ricostruire');
  }
  try {
    const c = { ...vuoto(), v: 1 };
    const schede = (await elenca('canzoni/')).filter((b) => b.pathname.endsWith('/scheda.json'));
    for (let i = 0; i < schede.length; i += 8) {
      const lette = await Promise.all(schede.slice(i, i + 8).map((b) => leggi(b.pathname, { fresco: true })));
      for (const r of lette) {
        const { onda, ...scheda } = JSON.parse(r.byte.toString('utf8'));
        c.canzoni.push(scheda);
        await comando('SET', `st:onda:${scheda.id}`, JSON.stringify(onda));
      }
    }
    await insieme([['SET', 'st:canzoni', JSON.stringify(c)], ['SET', 'st:canzoni:v', c.v]]);
    return (cassetto = c);
  } finally {
    await comando('DEL', 'st:ricostruisco');
  }
}

// --- Per il gioco --------------------------------------------------------------------------

export const pronte = (c) =>
  c.canzoni.filter((s) => s.stato === 'pronta').map(({ id, versione, titolo, artista, indizi, tracce, livelli, livelloIntera, lunghezza, inizio, copertina, pesi }) =>
    ({ id, versione, titolo, artista, indizi, tracce, livelli, livelloIntera, lunghezza, inizio, copertina, pesi }));

// --- Per chi inserisce le canzoni ----------------------------------------------------------

const daFare = (s) => s.stato === 'attesa' || s.daRifare != null;
export const inCoda = (c) => c.canzoni.filter(daFare).sort((a, b) => a.coda - b.coda);
export const spazioUsato = (c) => c.canzoni.reduce((t, s) => t + (s.byte ?? 0), 0);

export function elenco(c, lavoro) {
  return c.canzoni
    .toSorted((a, b) => b.aggiunta.localeCompare(a.aggiunta))
    .map((s) => ({
      id: s.id,
      titolo: s.titolo,
      artista: s.artista,
      base: titoloBase(s.titolo, s.artista),
      indizi: s.indizi,
      copertina: s.copertina,
      durata: s.durata,
      inizio: s.inizio,
      lunghezza: s.lunghezza,
      tracce: s.tracce ?? [],
      versione: s.versione,
      stato: s.stato,
      errore: s.errore ?? null,
      senzaVoce: s.stato === 'pronta' && s.voce === false,
      superata: s.stato === 'pronta' && s.metodo !== METODO && s.daRifare == null,
      lavoro: lavoro?.id === s.id ? lavoro : daFare(s) ? { fase: 'coda' } : null,
    }));
}

const mettiJpg = async (dove, dati) => {
  const m = typeof dati === 'string' && dati.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  await metti(dove, Buffer.from(m[1], 'base64'), 'image/jpeg');
  return dove;
};

function controlla(c, { titolo, artista, indizi }, id = null) {
  const pulito = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const dati = {
    titolo: pulito(titolo),
    artista: pulito(artista),
    indizi: Array.from({ length: INDIZI }, (_, i) => pulito(indizi?.[i])),
  };
  if (!dati.titolo) throw new ErroreCatalogo('Manca il titolo del brano.');
  if (!dati.artista) throw new ErroreCatalogo('Manca l\'artista.');
  const uguale = (a, b) => a.toLowerCase() === b.toLowerCase();
  const doppia = c.canzoni.find((s) => s.id !== id && uguale(s.titolo, dati.titolo) && uguale(s.artista, dati.artista));
  if (doppia) throw new ErroreCatalogo(`«${doppia.titolo}» di ${doppia.artista} c'è già.`);
  return dati;
}

const dentroLaCanzone = (inizio, durata, lunghezza) => Math.round(Math.max(0, Math.min(inizio, durata - lunghezza)) * 1000) / 1000;

function trova(c, id) {
  const s = c.canzoni.find((x) => x.id === id);
  if (!s) throw new ErroreCatalogo('Questa canzone non c\'è più.');
  return s;
}

// Un file ascoltato ma non ancora inserito: sta da parte per mezza giornata.
export const arrivo = async (id) => JSON.parse((await comando('GET', `st:arrivo:${id}`)) ?? 'null');
export async function segnaArrivo(id, dati) {
  await insieme([
    ['SET', `st:arrivo:${id}`, JSON.stringify(dati), 'EX', 12 * 3600],
    ['HSET', 'st:cestino', ...filesDi(id, dati).flatMap((f) => [f, Date.now() + 24 * 3600_000])],
  ]);
}
const filesDi = (id, { pezzi = 0, copertina } = {}) => [
  ...Array.from({ length: pezzi }, (_, n) => pezzoArrivato(id, n)),
  `${cartella(id)}intera.mp3`,
  ...(copertina ? [`${cartella(id)}copertina.jpg`] : []),
];

export async function scarta(id) {
  const a = await arrivo(id);
  if (!a) return;
  const files = filesDi(id, a);
  await togli(files);
  await insieme([['DEL', `st:arrivo:${id}`], ['HDEL', 'st:cestino', ...files]]);
}

export async function inserisci({ caricamento: id, titolo, artista, indizi, inizio, copertina }) {
  const a = await arrivo(id);
  if (!a?.analisi) throw new ErroreCatalogo('Il file caricato non c\'è più: sceglilo di nuovo.');
  const { onda, candidati, durata, lunghezza } = a.analisi;
  const aMano = Number.isFinite(inizio) && Math.abs(inizio - candidati[0]) > 0.05;
  controlla(await catalogo(), { titolo, artista, indizi });
  let suaCopertina = copertina === 'file' && a.copertina ? 'copertina.jpg' : null;
  if (await mettiJpg(`${cartella(id)}copertina-1.jpg`, copertina)) suaCopertina = 'copertina-1.jpg';
  await cambia((c) => {
    c.canzoni.push({
      ...controlla(c, { titolo, artista, indizi }),
      id,
      durata,
      lunghezza,
      inizio: aMano ? dentroLaCanzone(inizio, durata, lunghezza) : candidati[0],
      candidati: aMano ? null : candidati,
      copertina: suaCopertina,
      sorgente: { pezzi: a.pezzi, estensione: a.estensione },
      versione: 1,
      stato: 'attesa',
      tentativi: 0,
      byte: a.byteIntera,
      coda: Date.now(),
      aggiunta: new Date().toISOString(),
    });
  });
  // Da adesso i suoi file non vanno più buttati, tranne la copertina scartata.
  const files = filesDi(id, a).filter((f) => !f.endsWith('copertina.jpg') || suaCopertina === 'copertina.jpg');
  await insieme([['SET', `st:onda:${id}`, JSON.stringify(onda)], ['HDEL', 'st:cestino', ...files], ['DEL', `st:arrivo:${id}`]]);
  return { id };
}

export async function modifica(id, { titolo, artista, indizi, inizio, copertina }) {
  controlla(await catalogo(), { titolo, artista, indizi }, id);
  const nuova = `copertina-${Date.now().toString(36)}.jpg`;
  const messa = !!(await mettiJpg(cartella(id) + nuova, copertina));
  let vecchia = null;
  const esito = await cambia((c) => {
    const s = trova(c, id);
    Object.assign(s, controlla(c, { titolo, artista, indizi }, id));
    vecchia = s.copertina && (messa || copertina === null) ? s.copertina : null;
    if (messa) s.copertina = nuova;
    else if (copertina === null) s.copertina = null;
    const sposta = Number.isFinite(inizio) && Math.abs(inizio - s.inizio) > 0.05;
    if (sposta) {
      Object.assign(s, { daRifare: dentroLaCanzone(inizio, s.durata, s.lunghezza), coda: Date.now(), tentativi: 0 });
      delete s.rinnova;
      if (s.stato !== 'pronta') s.stato = 'attesa';
    }
    return { rifatta: sposta };
  });
  if (vecchia) await nelCestino([cartella(id) + vecchia]);
  await salvaScheda(id);
  return esito;
}

export async function elimina(id) {
  let files = [];
  await cambia((c) => {
    const s = trova(c, id);
    files = [
      ...filesDi(id, { pezzi: s.sorgente?.pezzi }),
      ...(s.copertina ? [cartella(id) + s.copertina] : []),
      ...(s.pesi ? [`${cartella(id)}tracce-${s.versione}.bin`] : []),
    ];
    c.canzoni = c.canzoni.filter((x) => x.id !== id);
  });
  // La scheda subito, se no la canzone ricomparirebbe ricostruendo l'elenco.
  await togli([`${cartella(id)}scheda.json`]);
  await nelCestino(files);
  await comando('DEL', `st:onda:${id}`);
}

export const riprova = (id) =>
  cambia((c) => {
    const s = trova(c, id);
    if (s.stato === 'errore') Object.assign(s, { stato: 'attesa', errore: null, tentativi: 0, coda: Date.now() });
  });

// Rifà le tracce delle canzoni preparate con il metodo di prima, tenendo lo stesso pezzo.
// Finché le nuove non sono pronte, nel gioco restano le vecchie.
export const rifai = () =>
  cambia((c) => {
    const vecchie = c.canzoni.filter((s) => s.stato === 'pronta' && s.metodo !== METODO && s.daRifare == null);
    for (const s of vecchie) Object.assign(s, { daRifare: s.inizio, rinnova: true, tentativi: 0, coda: Date.now() });
    return { quante: vecchie.length };
  });

// Una canzone già preparata sul computer: arriva con le sue tracce.
export async function aggiungiPronta(scheda, onda) {
  await cambia((c) => {
    c.canzoni.push({ ...scheda, ...controlla(c, scheda), stato: 'pronta', errore: null });
  });
  await comando('SET', `st:onda:${scheda.id}`, JSON.stringify(onda));
  await salvaScheda(scheda.id);
}
// I suoi file non sono più provvisori, tranne i pezzi con cui è arrivata.
export async function inserita(id, a) {
  const pezzi = filesDi(id, a).filter((f) => f.startsWith('arrivi/'));
  await togli(pezzi);
  await insieme([['HDEL', 'st:cestino', ...filesDi(id, { ...a, copertina: true })], ['DEL', `st:arrivo:${id}`]]);
}
export const cEGia = (c, dati) => {
  try {
    controlla(c, dati);
    return false;
  } catch {
    return true;
  }
};

async function salvaScheda(id) {
  const s = (await catalogo()).canzoni.find((x) => x.id === id);
  if (s?.stato !== 'pronta') return;
  const onda = JSON.parse((await comando('GET', `st:onda:${id}`)) ?? '[]');
  await metti(`${cartella(id)}scheda.json`, JSON.stringify({ ...s, onda }), 'application/json');
}

// --- Il cestino ----------------------------------------------------------------------------

async function nelCestino(files) {
  if (files.length) await comando('HSET', 'st:cestino', ...files.flatMap((f) => [f, Date.now() + CESTINO]));
}

export async function svuotaCestino() {
  const v = (await comando('HGETALL', 'st:cestino')) ?? [];
  const scaduti = [];
  for (let i = 0; i < v.length; i += 2) if (Number(v[i + 1]) < Date.now()) scaduti.push(v[i]);
  if (!scaduti.length) return 0;
  await togli(scaduti);
  await comando('HDEL', 'st:cestino', ...scaduti);
  return scaduti.length;
}

// --- Preparazione, una canzone alla volta --------------------------------------------------

// Chi prepara tiene un "prestito" in Redis e lo rinnova a ogni passo.
export async function prendiLavoro() {
  const prestito = chiaveCasuale(6);
  if ((await comando('SET', 'st:lavoro', JSON.stringify({ prestito, fase: 'leggo', quota: 0, giro: 0 }), 'NX', 'EX', PRESTITO)) !== 'OK') return null;
  try {
    for (;;) {
      const prossima = inCoda(await catalogo())[0];
      if (!prossima) break;
      const scheda = await cambia((c) => {
        const s = c.canzoni.find((x) => x.id === prossima.id);
        if (s) s.tentativi = (s.tentativi ?? 0) + 1;
        return s && structuredClone(s);
      });
      if (!scheda) continue;
      if (scheda.tentativi > TENTATIVI) {
        await fallisce(scheda, 'la preparazione si è interrotta più volte: riprova più tardi o con un file più corto');
        continue;
      }
      await avanza(prestito, { id: scheda.id, fase: 'leggo', quota: 0, giro: 0 });
      return { prestito, scheda };
    }
  } catch (errore) {
    await lascia(prestito);
    throw errore;
  }
  await lascia(prestito);
  return null;
}

const SE_E_MIO = (cosa) => `
local c = redis.call('GET', KEYS[1])
if c and string.find(c, ARGV[1], 1, true) then ${cosa} return 1 end
return 0`;
export const avanza = (prestito, stato) =>
  comando('EVAL', SE_E_MIO('redis.call(\'SET\', KEYS[1], ARGV[2], \'EX\', ARGV[3])'), 1, 'st:lavoro', prestito, JSON.stringify({ prestito, ...stato }), PRESTITO);
export const lascia = (prestito) => comando('EVAL', SE_E_MIO('redis.call(\'DEL\', KEYS[1])'), 1, 'st:lavoro', prestito);

function annuncia(c, esito) {
  c.esiti = [...c.esiti, { n: ++c.quantiEsiti, ...esito }].slice(-20);
}
// Quando si rifanno tante canzoni insieme basta un avviso solo, alla fine.
function fineRinnovo(c) {
  if (!c.rinnovate || c.canzoni.some((s) => s.rinnova)) return;
  annuncia(c, { ok: true, rinnovo: true, quante: c.rinnovate });
  c.rinnovate = 0;
}

export const versioneNuova = (s) => s.versione + (s.pesi ? 1 : 0);

export async function riesce(prima, esito) {
  const { id } = prima;
  const versione = versioneNuova(prima);
  let vecchi = [];
  const cE = await cambia((c) => {
    const s = c.canzoni.find((x) => x.id === id);
    if (!s) return false;
    const rifacimento = prima.daRifare != null;
    const rinnovo = !!prima.rinnova;
    vecchi = s.pesi ? [`${cartella(id)}tracce-${s.versione}.bin`] : [];
    // Se nel frattempo il pezzo è stato spostato di nuovo, resta in coda per quello nuovo.
    if (s.daRifare === prima.daRifare) delete s.daRifare;
    if (rinnovo) delete s.rinnova;
    const { byteTracce, ...dati } = esito;
    Object.assign(s, dati, { versione, metodo: METODO, stato: 'pronta', errore: null, tentativi: 0, byte: (s.byteIntera ?? s.byte ?? 0) + byteTracce, byteIntera: s.byteIntera ?? s.byte ?? 0 });
    delete s.sorgente;
    delete s.candidati;
    if (rinnovo) c.rinnovate++;
    else annuncia(c, { ok: true, id, titolo: s.titolo, artista: s.artista, rifacimento, tracce: s.tracce, senzaVoce: !s.voce });
    fineRinnovo(c);
    return true;
  });
  // Eliminata mentre la si preparava: le tracce appena fatte non servono.
  if (!cE) return togli([`${cartella(id)}tracce-${versione}.bin`]);
  await salvaScheda(id);
  await nelCestino(vecchi);
  if (prima.sorgente) await togli(filesDi(id, prima.sorgente).filter((f) => f.startsWith('arrivi/')));
}

export const fallisce = (prima, motivo) =>
  cambia((c) => {
    const s = c.canzoni.find((x) => x.id === prima.id);
    if (!s) return;
    const rifacimento = prima.daRifare != null;
    if (rifacimento && s.pesi) {
      delete s.daRifare;
      delete s.rinnova;
    } else Object.assign(s, { stato: 'errore', errore: motivo });
    s.tentativi = 0;
    annuncia(c, { ok: false, id: s.id, titolo: s.titolo, artista: s.artista, rifacimento, rinnovo: !!prima.rinnova, motivo });
    fineRinnovo(c);
  });
