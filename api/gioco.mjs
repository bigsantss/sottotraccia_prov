// Tutte le richieste leggere del gioco: maxischermo, telefoni e inserimento delle canzoni.
// Le due pesanti, ascoltare una canzone e separarne le tracce, hanno una funzione per conto loro.

import { createHash } from 'node:crypto';
import * as canzoni from '../server/catalogo.mjs';
import { casa, firma, mancanze, passwordGiusta, uguali } from '../server/config.mjs';
import { leggi, metti, togli } from '../server/deposito.mjs';
import { BYTE_AL_SECONDO } from '../server/audio/misure.mjs';
import { daBloccoIntero, manca, manda } from '../server/file.mjs';
import { chiaveCasuale, ErroreDiGioco, SCHERMO } from '../server/partita.mjs';
import { ArchivioMuto, comando, insieme, pausa } from '../server/redis.mjs';
import { posto, stanzaDi, StanzaChiusa } from '../server/stanze.mjs';
import { titoloBase } from '../server/titoli.mjs';

const ATTESA = 20_000; // quanto resta in sospeso una richiesta se non cambia niente
const VITA_FOTO = 12 * 3600;
const PEZZO = 3_600_000; // byte: una canzone arriva a pezzi, perché Vercel ne accetta 4,5 MB per volta
const MASSIMO_BYTE = 60e6;
const SVELATA = 120; // secondi di canzone originale quando viene svelata

export default {
  async fetch(request) {
    try {
      return await gestisci(request);
    } catch (errore) {
      if (errore instanceof StanzaChiusa) return rispondi({ m: [{ tipo: 'chiusa' }] });
      if (errore instanceof ErroreDiGioco) return rispondi({ m: [{ tipo: 'errore', testo: errore.message }] });
      if (errore instanceof canzoni.ErroreCatalogo) return rispondi({ errore: errore.message }, 400);
      console.error(errore);
      return rispondi({ errore: errore instanceof ArchivioMuto ? 'L\'archivio della partita non risponde. Se non torna da solo, controlla su Vercel, in Storage, che Upstash sia collegato e attivo.' : 'Qualcosa non ha funzionato su Vercel: ci riprovo da solo.' }, 500);
    }
  },
};

const rispondi = (dati, status = 200) => Response.json(dati, { status, headers: { 'Cache-Control': 'no-store' } });
const impronta = (dati) => createHash('sha1').update(typeof dati === 'string' ? dati : JSON.stringify(dati)).digest('base64url').slice(0, 12);

async function gestisci(request) {
  const url = new URL(request.url);
  const q = url.searchParams;
  const manchi = mancanze();
  if (request.method === 'GET') {
    if (manchi.length) return manca();
    return daScaricare(request, q);
  }
  if (request.method !== 'POST') return rispondi({ errore: 'Richiesta non ammessa.' }, 405);
  // Un sito aperto in un'altra scheda non deve poter comandare il gioco.
  const origine = request.headers.get('origin');
  if (origine && new URL(origine).host !== (request.headers.get('x-forwarded-host') ?? request.headers.get('host'))) return rispondi({ errore: 'Richiesta non ammessa.' }, 403);
  if (manchi.length) return rispondi({ m: [{ tipo: 'manca', cose: manchi }] });
  if (q.has('pezzo')) return riceviPezzo(request, q);

  let d;
  try {
    d = JSON.parse(await request.text());
  } catch {
    return rispondi({ errore: 'Richiesta non valida.' }, 400);
  }
  const f = { apri, sblocca, schermo, telefono, canzoni: piattaforma }[d.f];
  return f ? f(d, request) : rispondi({ errore: 'Richiesta non valida.' }, 400);
}

// Le macchine sono più d'una e ognuna rilegge l'archivio per conto suo. Se la pagina ha già visto
// qualcosa di più recente questa macchina sta zitta e rilegge: se no due macchine si
// contraddirebbero a vicenda, e la pagina rimbalzerebbe dall'una all'altra.
// v: la versione della partita. q: quando sono state lette tutte le altre cose.
const indietro = ({ stato, letta }, { v = 0, q = 0 }) => (stato?.v ?? 0) < v || ((stato?.v ?? 0) === v && letta <= q);

// Una pagina o aspetta novità (senza tipo) o manda un comando (con tipo). In tutti e due i casi
// riceve quello che deve mostrare adesso, se è diverso da quello che ha già.
async function ascolta(p, d, vista) {
  const guarda = (foto) => {
    if (!foto.stato) throw new StanzaChiusa();
    if (indietro(foto, d)) return null;
    const m = vista(foto);
    const h = impronta(m);
    return h === d.h ? null : { v: foto.stato.v, q: foto.letta, h, m };
  };
  const r = d.tipo || d.subito ? guarda(await p.recente(300)) : await p.aspetta(guarda, ATTESA);
  return r ?? { uguale: true };
}

// --- Il maxischermo ------------------------------------------------------------------------

// Lo schermo si riconosce dal suo gettone, che ha ricevuto quando è stato sbloccato.
const gettoneDi = (id) => `${id}.${firma('schermo', id)}`;
function schermoDi(gettone) {
  const [id, segno] = String(gettone ?? '').split('.');
  return id && segno && uguali(segno, firma('schermo', id)) ? id : null;
}
const passDi = (id, stanza) => firma('stanza', `${id}|${stanza}`).slice(0, 12);

async function apri(d, request) {
  let id = schermoDi(d.gettone);
  // Schermo nuovo: mostra un codice da inquadrare, e la password si scrive sul telefono.
  if (!id && d.password != null) {
    const no = await provaPassword(d.password, request);
    if (no) return rispondi({ m: [{ tipo: 'chiuso', casa: casa(), codice: d.codice, errore: no }] });
    id = chiaveCasuale(9);
  }
  if (!id && d.codice) {
    const chiave = `st:sblocco:${d.codice}`;
    for (const fine = Date.now() + ATTESA; ; await pausa(1000)) {
      const come = await comando('GET', chiave);
      if (come === 'si') {
        await comando('DEL', chiave);
        id = chiaveCasuale(9);
        break;
      }
      if (come !== 'attesa') break; // scaduto: se ne fa un altro
      if (Date.now() > fine) return rispondi({ uguale: true });
    }
  }
  if (!id) {
    await controllaDeposito();
    const codice = chiaveCasuale(9);
    await comando('SET', `st:sblocco:${codice}`, 'attesa', 'EX', 1800);
    return rispondi({ m: [{ tipo: 'chiuso', casa: casa(), codice }] });
  }
  const stanza = await stanzaDi(id);
  const { fase } = (await posto(stanza).leggi()).stato ?? {};
  return rispondi({ m: [{ tipo: 'aperto', casa: casa(), fase, gettone: gettoneDi(id), stanza, pass: passDi(id, stanza) }] });
}

// La prima volta si prova a scrivere un file: se l'archivio è quello sbagliato lo si dice subito.
async function controllaDeposito() {
  if (await comando('GET', 'st:deposito')) return;
  try {
    await metti('prova.txt', 'Sottotraccia', 'text/plain');
    if ((await leggi('prova.txt', { fresco: true }))?.byte.toString() !== 'Sottotraccia') throw new Error('Il file di prova non si rilegge');
    await togli(['prova.txt']);
    await comando('SET', 'st:deposito', 'provato');
  } catch (errore) {
    console.error(errore);
    throw new ErroreDiGioco(`L'archivio delle canzoni non accetta file. Su Vercel, in Storage, il Blob collegato dev'essere di tipo Private. (${errore.message})`);
  }
}

async function provaPassword(password, request) {
  const da = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0] ?? '?';
  const [suoi, tutti] = await insieme([['INCR', `st:prove:${da}`], ['INCR', 'st:prove'], ['EXPIRE', `st:prove:${da}`, 600], ['EXPIRE', 'st:prove', 600]]);
  if (suoi > 10 || tutti > 60) return 'Troppi tentativi: aspetta dieci minuti.';
  if (!passwordGiusta(password)) return 'La password non è questa.';
  await comando('DEL', `st:prove:${da}`);
  return null;
}

// Dal telefono: la password sblocca lo schermo che mostra questo codice.
async function sblocca({ codice, password }, request) {
  const chiave = `st:sblocco:${String(codice).slice(0, 40)}`;
  if ((await comando('GET', chiave)) == null) return rispondi({ errore: 'Questo codice è scaduto: ricarica la pagina sullo schermo e inquadra quello nuovo.' }, 400);
  const no = await provaPassword(password, request);
  if (no) return rispondi({ errore: no }, 400);
  await comando('SET', chiave, 'si', 'EX', 300);
  return rispondi({ fatto: true });
}

const chiaveCanzoni = (stanza, stato) => `${stanza}.${firma('canzoni', `${stanza}|${stato.nata}`).slice(0, 12)}`;

async function schermo(d) {
  const id = schermoDi(d.gettone);
  if (!id || !uguali(d.pass ?? '', passDi(id, d.stanza))) return rispondi({ m: [{ tipo: 'chiusa' }] });
  const p = posto(d.stanza);
  await p.presente('schermo');
  const comandi = {
    // Appena aperta, o ripresa a mano, suona questa finestra. Le altre restano in attesa.
    suona: () => p.cambia((x) => x.suonaDa(d.finestra), d.nonce),
    salta: () => p.cambia((x) => x.saltaTraccia(SCHERMO), d.nonce),
    prossima: () => p.cambia((x) => x.prossima(SCHERMO), d.nonce),
    lobby: () => p.cambia((x) => x.tornaInLobby(SCHERMO), d.nonce),
    riproduzione: () => p.cambia((x) => x.pausa(!!d.inPausa), d.nonce),
    sblocca: () => p.cambiaPorta((x) => x.sblocca()),
  };
  if (d.tipo) await comandi[d.tipo]?.();
  return rispondi(await ascolta(p, d, (foto) => {
    if (foto.stato.schermo !== d.finestra) return [{ tipo: 'altrove' }];
    const stato = p.partita(foto).perSchermo();
    Object.assign(stato, { piattaforma: p.porta(foto).stato, chiaveCanzoni: chiaveCanzoni(d.stanza, foto.stato), daPreparare: p.daPreparare(foto) ? foto.canzoni.v : null });
    return [{ tipo: 'stato', stato }];
  }));
}

// --- I telefoni ----------------------------------------------------------------------------

async function telefono(d) {
  const p = posto(String(d.stanza ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8));
  if (!p.codice) throw new StanzaChiusa();
  const m = [];
  let foto = await p.recente();
  if (!foto.stato) foto = await p.leggi();
  if (!foto.stato) throw new StanzaChiusa();
  let g = p.partita(foto).conGettone(d.gettone);
  if (!g && d.gettone) g = p.partita(await p.leggi()).conGettone(d.gettone); // appena entrato, e questa macchina non lo sa ancora
  if (d.tipo === 'entra') {
    const immagine = jpeg(d.immagine);
    g = await p.cambia((x) => structuredClone(x.entra({ nome: d.nome, foto: !!immagine, nonce: d.nonce })));
    if (immagine) await comando('SET', `st:foto:${p.codice}:${g.id}:${g.foto}`, immagine, 'EX', VITA_FOTO);
    m.push({ tipo: 'entrato', gettone: g.gettone });
  } else if (g && d.tipo === 'lascia') {
    await p.chiusa(g.id);
    return rispondi({});
  } else if (g && d.tipo) {
    const { id } = g;
    const cosa = {
      esce: (x) => x.esce(id),
      imposta: (x) => x.imposta(id, d),
      avvia: (x) => x.avvia(id),
      risponde: (x) => x.risponde(id, d.testo, d.traccia),
      passa: (x) => x.passa(id, d.traccia),
      salta: (x) => x.saltaTraccia(id),
      prossima: (x) => x.prossima(id),
      lobby: (x) => x.tornaInLobby(id),
      musica: (x) => ['dacapo', 'indietro', 'avanti', 'suona'].includes(d.azione) && x.comandaMusica(id, d.azione),
    }[d.tipo];
    if (cosa) await p.cambia(cosa, d.nonce);
    if (d.tipo === 'esce') return rispondi({ m: [{ tipo: 'stato', stato: { fase: 'fuori' } }] });
  }
  if (!g) return rispondi({ m: [{ tipo: 'stato', stato: { fase: 'fuori' } }] });
  await p.presente(g.id);
  const r = await ascolta(p, d, (f) => [{ tipo: 'stato', stato: p.partita(f).perTelefono(g.id) }]);
  return rispondi(m.length ? { ...r, m: [...m, ...(r.m ?? [])] } : r);
}

const jpeg = (dati) => (typeof dati === 'string' && dati.length < 400_000 && dati.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/)?.[1]) || null;

// --- L'inserimento delle canzoni -----------------------------------------------------------

// Si entra con la chiave del secondo codice, che appartiene a una stanza, oppure da un computer
// con la password. "pc" non è il nome di nessuna stanza.
const chiavePc = () => `pc.${firma('canzoni', 'pc').slice(0, 12)}`;

async function piattaforma(d, request) {
  if (d.tipo === 'password') {
    const no = await provaPassword(d.password, request);
    return rispondi(no ? { errore: no } : { k: chiavePc() }, no ? 400 : 200);
  }
  const stanza = String(d.k ?? '').split('.')[0];
  const p = posto(stanza === 'pc' ? '' : stanza);
  if (stanza === 'pc' ? !uguali(d.k, chiavePc()) : !(await valeAncora(p, d.k))) return rispondi({ m: [{ tipo: 'chiusa' }] });
  if (d.fai) return daDentro(p, d);

  if (d.tipo === 'uscita') await p.cambiaPorta((x) => x.chiude(d.chiave, d.visita));
  if (d.tipo === 'vista') await p.cambiaPorta((x) => x.valida(d.chiave, d.visita) && x.vista(!!d.nascosta));
  if (d.tipo === 'esce') await p.cambiaPorta((x) => x.esce(d.chiave));
  if (d.tipo === 'entra') {
    // A partita iniziata non entra nessuno: lì dentro ci sono i titoli.
    const foto = await p.leggi();
    if (!foto.stato || foto.stato.fase === 'lobby') d.chiave = (await p.cambiaPorta((x) => x.entra(d.visita))) ?? d.chiave;
  }
  let dentro = p.porta(await p.recente(400)).valida(d.chiave, d.visita);
  if (!dentro && d.chiave && ['bussa', undefined].includes(d.tipo)) dentro = await p.cambiaPorta((x) => x.riprende(d.chiave, d.visita));
  if (dentro) await sonoQui(p);

  // Ogni cosa ha la sua impronta: a ogni giro viaggia solo quella che è cambiata.
  const ha = d.h ?? {};
  const guarda = (foto) => {
    if (indietro(foto, { q: d.q })) return null;
    const x = p.porta(foto);
    const m = [];
    const h = {};
    const aggiungi = (nome, dati, messaggio) => {
      h[nome] = impronta(dati);
      if (h[nome] !== ha[nome]) m.push(messaggio);
    };
    if (x.valida(d.chiave, d.visita)) {
      aggiungi('porta', `dentro${d.chiave}`, { tipo: 'dentro', chiave: d.chiave });
      const { fase, quota, giro, id } = foto.lavoro ?? {};
      const elenco = { tipo: 'elenco', canzoni: canzoni.elenco(foto.canzoni, foto.lavoro), spazio: canzoni.spazioUsato(foto.canzoni) / canzoni.SPAZIO };
      aggiungi('elenco', `${foto.canzoni.v}|${id}`, elenco);
      if (id) aggiungi('lavoro', `${id}${fase}${quota}${giro}`, { tipo: 'avanza', id, fase, quota, giro });
      const nuovi = foto.canzoni.esiti.filter((e) => e.n > (ha.esiti ?? Infinity));
      h.esiti = foto.canzoni.quantiEsiti;
      if (ha.esiti !== undefined) m.push(...nuovi.map((e) => ({ tipo: 'esito', ...e })));
      aggiungi('ferma', p.daPreparare(foto) ? foto.canzoni.v : 0, { tipo: 'daPreparare', si: p.daPreparare(foto) });
    } else {
      // Ha appena ricaricato la pagina: il posto è ancora suo, basta che bussi di nuovo.
      if (d.chiave && x.chiave === d.chiave && x.chiusa && x.stato !== 'libero') return { h: {}, q: foto.letta, m: [{ tipo: 'ribussa' }] };
      const stato = { tipo: 'porta', stato: x.stato, inPartita: !!foto.stato && foto.stato.fase !== 'lobby', sbloccata: !!d.chiave && d.chiave === x.sbloccata, inCoda: canzoni.inCoda(foto.canzoni).length > 0 };
      aggiungi('porta', stato, stato);
    }
    return m.length || h.esiti !== ha.esiti ? { h, q: foto.letta, m } : null;
  };
  const r = d.tipo || d.subito ? guarda(await p.recente(300)) : await p.aspetta(guarda, ATTESA);
  return rispondi(r ?? { uguale: true });
}

async function valeAncora(p, k) {
  let foto = await p.recente();
  if (!foto.stato) foto = await p.leggi();
  return !!foto.stato && uguali(k, chiaveCanzoni(p.codice, foto.stato));
}

let ultimaPresenza = 0;
async function sonoQui(p) {
  const ora = Date.now();
  if (p.foto) p.foto.vistoPorta = ora;
  if (ora - ultimaPresenza < 6000) return;
  ultimaPresenza = ora;
  await comando('SET', 'st:qui:porta', ora, 'EX', 7200);
}

// Titoli e canzoni solo a chi è dentro in questo momento.
async function pretendiDentro(p, { chiave, visita }) {
  if (p.porta(await p.recente(400)).valida(chiave, visita) || p.porta(await p.leggi()).valida(chiave, visita)) return;
  throw new canzoni.ErroreCatalogo('Non sei più dentro la piattaforma: rientra e riprova.');
}

async function daDentro(p, d) {
  await pretendiDentro(p, d);
  await sonoQui(p);
  const cose = {
    titolo: () => ({ base: titoloBase(String(d.t ?? ''), String(d.a ?? '')) }),
    // Prima di mandare una canzone: c'è posto? Le si dà un numero.
    arrivo: async () => {
      const byte = Number(d.byte);
      if (!(byte > 0)) throw new canzoni.ErroreCatalogo('il file è vuoto');
      if (byte > MASSIMO_BYTE) throw new canzoni.ErroreCatalogo('pesa più di 60 MB: convertilo in mp3 e riprova');
      const c = await canzoni.catalogo();
      if (canzoni.spazioUsato(c) + 8e6 > canzoni.SPAZIO) throw new canzoni.ErroreCatalogo('l\'archivio è pieno: elimina qualche canzone per fare posto');
      if (d.scheda && canzoni.cEGia(c, d.scheda)) return { cEGia: true };
      const id = canzoni.nuovoId();
      const pezzi = Math.ceil(byte / PEZZO);
      const estensione = /\.[a-z0-9]{1,5}$/i.exec(String(d.nome ?? ''))?.[0].toLowerCase() ?? '';
      await canzoni.segnaArrivo(id, { pezzi, estensione, byte });
      return { id, pezzi, lungo: PEZZO };
    },
    // La risposta dell'ascolto si era persa: è finito lo stesso?
    arrivato: async () => {
      const a = await canzoni.arrivo(String(d.id));
      if (a?.analisi) return { pronto: true, id: d.id, ...a.analisi };
      return { pronto: (await canzoni.catalogo()).canzoni.some((x) => x.id === d.id) };
    },
    scarta: async () => (await canzoni.scarta(String(d.id)), {}),
    inserisci: () => canzoni.inserisci(d),
    modifica: () => canzoni.modifica(d.id, d),
    elimina: async () => (await canzoni.elimina(d.id), {}),
    riprova: async () => (await canzoni.riprova(d.id), {}),
    rifai: () => canzoni.rifai(),
    onda: async () => ({ onda: JSON.parse((await comando('GET', `st:onda:${d.id}`)) ?? '[]') }),
  };
  if (!Object.hasOwn(cose, d.fai)) return rispondi({ errore: 'Richiesta non valida.' }, 400);
  return rispondi(await cose[d.fai]());
}

async function riceviPezzo(request, q) {
  await pretendiDentro(posto(''), { chiave: q.get('chiave'), visita: q.get('visita') });
  await sonoQui(posto(''));
  const id = String(q.get('pezzo'));
  const n = Number(q.get('n'));
  const a = await canzoni.arrivo(id);
  if (!a || !(n >= 0 && n < a.pezzi)) return rispondi({ errore: 'Il caricamento è scaduto: scegli di nuovo il file.' }, 400);
  const byte = Buffer.from(await request.arrayBuffer());
  if (!byte.length || byte.length > PEZZO) return rispondi({ errore: 'il file non è arrivato bene' }, 400);
  await metti(canzoni.pezzoArrivato(id, n), byte, 'application/octet-stream');
  return rispondi({});
}

// --- Audio e immagini ----------------------------------------------------------------------

async function daScaricare(request, q) {
  const cosa = q.get('q');
  if (cosa === 'canzone') return canzoneDaAscoltare(request, q);
  const stanza = q.get('s') ?? '';
  if (cosa === 'foto') {
    const dati = await comando('GET', `st:foto:${stanza}:${q.get('g')}:${q.get('n')}`);
    if (!dati) return manca();
    return new Response(Buffer.from(dati, 'base64'), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=43200, immutable' } });
  }

  // L'indirizzo contiene una chiave casuale, mai il titolo. La copertina si può avere soltanto
  // dopo che la canzone è stata svelata.
  // Ogni macchina ricorda la partita per un paio di secondi: prima di dire di no si rilegge.
  const p = posto(stanza);
  const t = q.get('t');
  const cosaDare = (foto) => trovaAudio(foto, cosa, t);
  const r = cosaDare(await p.recente(2000)) ?? cosaDare(await p.leggi());
  if (!r) return manca();
  const { canzone, tratto } = r;
  if (cosa === 'tracce') {
    const risposta = await manda(request, `${canzoni.cartella(canzone.id)}tracce-${canzone.versione}.bin`, 'application/octet-stream', { lungo: canzone.pesi.reduce((a, b) => a + b) });
    risposta.headers.set('X-Pesi', canzone.pesi.join());
    return risposta;
  }
  if (cosa === 'copertina') return manda(request, canzoni.cartella(canzone.id) + canzone.copertina, 'image/jpeg');
  const intera = await leggi(`${canzoni.cartella(canzone.id)}intera.mp3`, tratto);
  if (!intera) return manca();
  return new Response(daBloccoIntero(intera.byte), { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600' } });
}

function trovaAudio({ stato, canzoni: elenco }, cosa, chiave) {
  const { turno, scaletta, fase } = stato ?? {};
  if (!turno || !chiave) return null;
  const inCorso = turno.chiave === chiave;
  const { canzone } = turno;
  if (cosa === 'tracce') {
    if (inCorso) return { canzone };
    const dopo = scaletta[turno.indice + 1];
    const c = dopo?.chiave === chiave && canzoni.pronte(elenco).find((x) => x.id === dopo.id);
    return c ? { canzone: c } : null;
  }
  if (!inCorso) return null;
  if (cosa === 'copertina') return fase === 'rivelazione' && canzone.copertina ? { canzone } : null;
  if (cosa === 'svelata' && (fase === 'rivelazione' || turno.cambio === 'rivelazione')) {
    const da = Math.floor(canzone.inizio * BYTE_AL_SECONDO);
    return { canzone, tratto: { da, a: da + SVELATA * BYTE_AL_SECONDO } };
  }
  return null;
}

async function canzoneDaAscoltare(request, q) {
  await pretendiDentro(posto(''), { chiave: q.get('chiave') });
  const id = q.get('id');
  const file = q.get('file') ?? '';
  const s = (await posto('').recente()).canzoni.canzoni.find((x) => x.id === id);
  const breve = { cache: 'private, max-age=3600' };
  if (/^[1-5]$/.test(file) && s?.pesi) {
    const n = Number(file) - 1;
    return manda(request, `${canzoni.cartella(id)}tracce-${s.versione}.bin`, 'audio/mpeg', { da: s.pesi.slice(0, n).reduce((a, b) => a + b, 0), lungo: s.pesi[n], ...breve });
  }
  if (!s && !(await canzoni.arrivo(id))) return manca();
  if (file === 'intera') return manda(request, `${canzoni.cartella(id)}intera.mp3`, 'audio/mpeg', breve);
  if (/^copertina[-\w]*\.jpg$/.test(file)) return manda(request, canzoni.cartella(id) + file, 'image/jpeg', breve);
  return manca();
}
