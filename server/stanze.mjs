// Le stanze: una per ogni TV, con dentro la sua partita.
//
// Le pagine chiedono "è cambiato qualcosa?" e la risposta resta in sospeso finché qualcosa cambia
// davvero, al massimo 20 secondi. Chi è in attesa sulla stessa macchina divide un'unica lettura
// dell'archivio, ogni mezzo secondo; e quando il cambiamento passa di qui, lo sa all'istante.

import { catalogo, inCoda, pronte } from './catalogo.mjs';
import { nuovaPartita, Partita } from './partita.mjs';
import { Porta } from './porta.mjs';
import { comando, insieme, pausa, scriviSe } from './redis.mjs';

const VITA = 12 * 3600; // secondi: poi una stanza abbandonata sparisce
const PASSO = 500; // ogni quanto si rilegge durante una canzone
const PASSO_CALMO = 900;
const LETTERE = 'BCDFGHJKLMNPQRSTVWXYZ23456789'; // senza vocali e senza segni che si confondono

export class StanzaChiusa extends Error {}

const posti = new Map();
export function posto(codice) {
  const c = codice ?? '';
  // Le stanze che nessuno guarda più non restano in memoria.
  if (posti.size > 100) for (const [k, x] of posti) if (!x.attese.size && Date.now() - (x.foto?.letta ?? 0) > 60_000) posti.delete(k);
  if (!posti.has(c)) posti.set(c, new Posto(c));
  return posti.get(c);
}

const inCorso = (stato) => stato.fase !== 'lobby';
const PARTITA = 90; // secondi: poi una TV spenta a metà partita non conta più

const leggiPresenza = (x) => (x ? { quando: parseInt(x, 10), chiusa: x.endsWith('x') } : undefined);

class Posto {
  constructor(codice) {
    this.codice = codice; // vuoto: non una stanza, ma la piattaforma delle canzoni
    this.attese = new Set();
    this.foto = null;
    this.ids = [];
    this.fila = Promise.resolve();
    this.segnate = new Map();
  }

  // --- Leggere ---------------------------------------------------------------------------

  // Tutto in un comando solo: partita, versione delle canzoni, porta, lavoro in corso, presenze e
  // chi sta scrivendo. La piattaforma, al posto dei giocatori, guarda se c'è una partita in corso.
  async #leggi() {
    const { codice, ids } = this;
    const letta = Date.now();
    const chi = codice ? ['schermo', ...ids] : [];
    const [testo, canzoniV, porta, vistoPorta, lavoro, ...altro] = await comando('MGET', `st:stanza:${codice}`, 'st:canzoni:v', 'st:porta', 'st:qui:porta', 'st:lavoro',
      ...(codice ? [...chi.map((x) => `st:qui:${codice}:${x}`), ...ids.map((x) => `st:scrive:${codice}:${x}`)] : ['st:partita']));
    const presenze = altro.slice(0, chi.length);
    const scrivono = codice ? Object.fromEntries(ids.map((x, i) => [x, altro[chi.length + i]]).filter(([, x]) => x)) : {};
    const [inPartita] = codice ? [] : altro;
    const visti = Object.fromEntries(chi.map((x, i) => [x, leggiPresenza(presenze[i])]).filter(([, x]) => x));
    // Le presenze segnate da questa macchina possono essere più fresche di quelle lette.
    for (const [x, quando] of this.segnate) if (quando > (visti[x]?.quando ?? 0) && letta - quando < 1500) visti[x] = { quando, chiusa: false };
    let stato = testo ? (testo === this.foto?.testo ? this.foto.stato : JSON.parse(testo)) : null;
    let suo = testo;
    // Una lettura partita prima di un cambiamento può arrivare dopo: non si torna indietro.
    const prima = this.foto?.stato;
    if (stato && prima && prima.nata === stato.nata && prima.v > stato.v) [stato, suo] = [prima, this.foto.testo];
    const nuovi = stato?.giocatori.map((g) => g.id) ?? [];
    const mancava = nuovi.some((x) => !ids.includes(x));
    this.ids = nuovi;
    const foto = { testo: suo, stato, canzoni: await catalogo(canzoniV), porta: porta ? JSON.parse(porta) : null, vistoPorta: Number(vistoPorta ?? 0), lavoro: lavoro ? JSON.parse(lavoro) : null, visti, scrivono, inPartita: !!inPartita, letta };
    this.foto = foto;
    return mancava ? this.#leggi() : foto;
  }

  leggi() {
    this.lettura ??= this.#leggi().finally(() => (this.lettura = null));
    return this.lettura;
  }

  async recente(eta = 1200) {
    return this.foto && Date.now() - this.foto.letta < eta ? this.foto : this.leggi();
  }

  partita(foto = this.foto) {
    return new Partita(foto.stato, { canzoni: pronte(foto.canzoni), visti: foto.visti, scrivono: foto.scrivono });
  }

  porta(foto = this.foto) {
    return new Porta(foto.porta, { visto: foto.vistoPorta });
  }

  // C'è una canzone da preparare e nessuno che lo stia facendo.
  daPreparare(foto = this.foto) {
    return !foto.lavoro && inCoda(foto.canzoni).length > 0;
  }

  // --- Cambiare --------------------------------------------------------------------------

  // cosa(partita) la cambia, o lancia un errore. nonce: un numero per ogni comando, così se la
  // stessa richiesta arriva due volte conta una volta sola.
  cambia(cosa, nonce = null) {
    const mia = this.fila.then(() => this.#cambia(cosa, nonce));
    this.fila = mia.catch(() => {});
    return mia;
  }

  async #cambia(cosa, nonce) {
    for (let giro = 0; giro < 15; giro++) {
      const foto = giro ? await this.leggi() : await this.recente();
      if (!foto.stato) {
        if (giro || Date.now() - foto.letta < 20) throw new StanzaChiusa();
        this.foto = null;
        continue;
      }
      const p = this.partita(foto);
      const prima = JSON.stringify(p.esporta());
      if (nonce && p.fatte.includes(nonce)) return undefined;
      p.matura();
      const esito = await cosa(p);
      if (nonce) p.fatte = [...p.fatte, nonce].slice(-32);
      if (JSON.stringify(p.esporta()) === prima) return esito;
      p.v++;
      const stato = p.esporta();
      const testo = JSON.stringify(stato);
      if (await scriviSe(`st:stanza:${this.codice}`, foto.stato.v, testo, VITA)) {
        this.ids = stato.giocatori.map((g) => g.id);
        this.foto = { ...(this.foto ?? foto), testo, stato };
        this.valuta();
        if (inCorso(stato) !== inCorso(foto.stato)) await comando(...(inCorso(stato) ? this.#avvisaPartita() : ['DEL', 'st:partita']));
        return esito;
      }
      await pausa(8 + Math.random() * 40 * (giro + 1));
    }
    throw new Error('Troppe richieste nello stesso istante');
  }

  // Finché si gioca nessuno entra nella piattaforma: lì dentro ci sono i titoli.
  #avvisaPartita() {
    return ['SET', 'st:partita', this.codice, 'EX', PARTITA];
  }

  // Lo stesso per la porta della piattaforma, che è una sola per tutto il sito.
  async cambiaPorta(cosa) {
    for (let giro = 0; giro < 12; giro++) {
      const foto = await this.leggi();
      const p = this.porta(foto);
      const prima = JSON.stringify(p.esporta());
      const esito = cosa(p);
      if (JSON.stringify(p.esporta()) === prima) return esito;
      p.v++;
      const dati = p.esporta();
      if (await scriviSe('st:porta', foto.porta?.v ?? 0, JSON.stringify(dati), VITA)) {
        const letta = Date.now();
        for (const x of posti.values()) if (x.foto) x.foto = { ...x.foto, porta: dati, vistoPorta: Math.max(x.foto.vistoPorta, p.visto), letta };
        for (const x of posti.values()) x.valuta();
        return esito;
      }
      await pausa(10 + Math.random() * 40 * (giro + 1));
    }
    throw new Error('Troppe richieste nello stesso istante');
  }

  // Questa pagina è ancora aperta. Si scrive al massimo ogni 6 secondi.
  async presente(chi) {
    const ora = Date.now();
    const nota = this.segnate.get(chi) ?? 0;
    this.segnate.set(chi, ora);
    if (this.foto) this.foto.visti = { ...this.foto.visti, [chi]: { quando: ora, chiusa: false } };
    if (ora - nota < 6000) return this.segnate.set(chi, nota);
    const comandi = [['SET', `st:qui:${this.codice}:${chi}`, ora, 'EX', 300]];
    if (chi === 'schermo' && this.foto?.stato && inCorso(this.foto.stato)) comandi.push(this.#avvisaPartita());
    // Finché la TV è accesa la stanza non scade.
    if (chi === 'schermo' && ora - (this.prolungata ?? 0) > 1800_000) {
      this.prolungata = ora;
      comandi.push(['EXPIRE', `st:stanza:${this.codice}`, VITA]);
    }
    await insieme(comandi);
  }

  // Sta scrivendo il titolo sul telefono: vale per la traccia di adesso, e per pochi secondi.
  async scrive(chi, si) {
    const t = this.foto?.stato?.turno;
    if (!t) return;
    const ora = `${Date.now()}|${t.chiave}|${t.traccia}`;
    this.foto.scrivono = { ...this.foto.scrivono, [chi]: si ? ora : null };
    this.valuta();
    const dove = `st:scrive:${this.codice}:${chi}`;
    await comando(...(si ? ['SET', dove, ora, 'EX', 8] : ['DEL', dove]));
  }

  async chiusa(chi) {
    this.segnate.delete(chi);
    const ora = Date.now();
    await comando('SET', `st:qui:${this.codice}:${chi}`, `${ora}x`, 'EX', 300);
    if (this.foto) this.foto.visti = { ...this.foto.visti, [chi]: { quando: ora, chiusa: true } };
    this.valuta();
  }

  // --- Aspettare -------------------------------------------------------------------------

  // guarda(foto) restituisce la risposta da dare, o niente se per questa pagina non è cambiato
  // nulla. Dopo ms si risponde comunque, con null.
  aspetta(guarda, ms) {
    return new Promise((risolvi, rifiuta) => {
      const a = { guarda, errori: 0 };
      const chiudi = (come) => (x) => {
        clearTimeout(a.timer);
        this.attese.delete(a);
        come(x);
      };
      a.risolvi = chiudi(risolvi);
      a.rifiuta = chiudi(rifiuta);
      a.timer = setTimeout(() => a.risolvi(null), ms);
      this.attese.add(a);
      if (this.foto && Date.now() - this.foto.letta < PASSO) this.#prova(a);
      this.#gira();
    });
  }

  #prova(a) {
    try {
      const r = a.guarda(this.foto);
      if (r) a.risolvi(r);
    } catch (errore) {
      a.rifiuta(errore);
    }
  }

  valuta() {
    for (const a of [...this.attese]) this.#prova(a);
  }

  async #gira() {
    if (this.inGiro) return;
    this.inGiro = true;
    let guasti = 0;
    try {
      while (this.attese.size) {
        try {
          if (!this.foto || Date.now() - this.foto.letta >= PASSO - 20) await this.leggi();
          await this.#maturaSeServe();
          guasti = 0;
        } catch (errore) {
          if (++guasti === 3) for (const a of [...this.attese]) a.rifiuta(errore);
        }
        if (this.foto) this.valuta();
        if (this.attese.size) await pausa(this.#quantoAspettare());
      }
    } finally {
      this.inGiro = false;
    }
  }

  #quantoAspettare() {
    const s = this.foto?.stato;
    if (s?.fase !== 'gioco') return PASSO_CALMO;
    // Il cambio di traccia scatta in orario, non al giro dopo.
    return s.turno.cambio ? Math.max(15, Math.min(PASSO, s.turno.quando - Date.now() + 5)) : PASSO;
  }

  async #maturaSeServe() {
    if (this.foto?.stato?.fase !== 'gioco') return;
    const p = this.partita();
    const prima = JSON.stringify(p.esporta());
    p.matura();
    if (JSON.stringify(p.esporta()) !== prima) await this.cambia(() => {});
  }
}

// --- Aprire una stanza ---------------------------------------------------------------------

// schermo: il numero della TV, che ritrova la sua stanza anche dopo averla spenta.
export async function stanzaDi(schermo) {
  const sua = await comando('GET', `st:tv:${schermo}`);
  if (sua && (await comando('EXISTS', `st:stanza:${sua}`))) {
    await comando('EXPIRE', `st:tv:${schermo}`, VITA);
    return sua;
  }
  for (;;) {
    const codice = Array.from({ length: 4 }, () => LETTERE[Math.floor(Math.random() * LETTERE.length)]).join('');
    if (!(await scriviSe(`st:stanza:${codice}`, 0, JSON.stringify({ ...nuovaPartita(), v: 1 }), VITA))) continue;
    await comando('SET', `st:tv:${schermo}`, codice, 'EX', VITA * 2);
    posti.delete(codice);
    return codice;
  }
}
