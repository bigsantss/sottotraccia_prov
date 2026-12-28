// Le regole del gioco. Qui non c'è rete né grafica.
//
// Su Vercel il programma non resta sempre acceso: a ogni richiesta si rilegge la partita
// dall'archivio, le si dice che cosa è successo e la si rimette via. Per questo non ci sono
// sveglie: i cambi di traccia hanno un'ora (turno.quando) e scattano alla prima lettura dopo.

import { randomBytes } from 'node:crypto';
import { rispostaGiusta } from './titoli.mjs';

export const MASSIMO_GIOCATORI = 16;
export const MINIMO_CANZONI = 3;
export const PUNTI = 1000;
const TRACCE = 5;
const NOME_MASSIMO = 16;

export const TEMPI = {
  nuovaTraccia: 2600, // tra l'ultima risposta e la traccia dopo
  rivelazione: 2200, // tra l'ultima risposta e la canzone svelata
  silenzio: 32_000, // le pagine si fanno vive ogni 20 secondi: oltre questo tempo risultano scollegate
  assente: 60_000, // dopo quanto un telefono scollegato non si aspetta più
  scrive: 7000, // chi sta scrivendo lo ripete ogni 3 secondi: poi vuol dire che ha smesso
};

// Punti in più per chi indovina prima. Con 4 giocatori: 50, 30, 15 e 0 per cento.
// Con altri numeri si segue la stessa curva, allungata o accorciata.
const CURVA = [50, 30, 15, 0];
export function boost(giocatori, posizione) {
  if (giocatori < 2 || posizione >= giocatori) return 0;
  const x = ((posizione - 1) / (giocatori - 1)) * (CURVA.length - 1);
  const i = Math.min(CURVA.length - 2, Math.floor(x));
  return Math.round(CURVA[i] + (CURVA[i + 1] - CURVA[i]) * (x - i));
}

export class ErroreDiGioco extends Error {}

// La TV può fare le stesse cose dell'host.
export const SCHERMO = Symbol('schermo');

// Durante una canzone, da sinistra a destra sulla TV.
const FILA = ['indovinata', 'risposto', 'passato', 'pensa', 'aspetta'];

export const chiaveCasuale = (byte = 6) => randomBytes(byte).toString('base64url');

export const nuovaPartita = () => ({
  v: 0,
  nata: Date.now(),
  giocatori: [],
  arrivi: 0,
  impostazioni: { quante: MINIMO_CANZONI, senzaIndizi: false },
  fase: 'lobby',
  inPausa: false,
  giaUscite: [],
  scaletta: [],
  turno: null,
  schermo: null, // la finestra che suona, se lo stesso schermo ne ha aperte due
  musica: [], // gli ultimi comandi dell'host per la musica
  comandi: 0,
  fatte: [], // le ultime richieste già eseguite: se una arriva due volte vale una sola
});

export class Partita {
  // stato: quello di nuovaPartita() o di esporta(). canzoni: quelle pronte. visti: quando ogni
  // pagina si è fatta viva l'ultima volta, { id: { quando, chiusa } }. scrivono: chi sta scrivendo
  // il titolo, { id: "quando|canzone|traccia" }.
  constructor(stato, { canzoni = [], visti = {}, scrivono = {}, adesso = Date.now(), caso = Math.random, tempi = {} } = {}) {
    const s = structuredClone(stato);
    Object.assign(this, s);
    this.giocatori = new Map(s.giocatori.map((g) => [g.id, g]));
    this.giaUscite = new Set(s.giaUscite);
    if (s.turno) this.turno = { ...s.turno, risposte: new Map(s.turno.risposte), indovinata: new Map(s.turno.indovinata) };
    this.canzoni = canzoni;
    this.visti = visti;
    this.scrivono = scrivono;
    this.adesso = adesso;
    this.caso = caso;
    this.tempi = { ...TEMPI, ...tempi };
  }

  esporta() {
    const { v, nata, arrivi, impostazioni, fase, inPausa, scaletta, turno, schermo, musica, comandi, fatte } = this;
    return {
      v,
      nata,
      giocatori: [...this.giocatori.values()],
      arrivi,
      impostazioni,
      fase,
      inPausa,
      giaUscite: [...this.giaUscite],
      scaletta,
      turno: turno && { ...turno, risposte: [...turno.risposte], indovinata: [...turno.indovinata] },
      schermo,
      musica,
      comandi,
      fatte,
    };
  }

  // --- Chi c'è ---------------------------------------------------------------------------

  // Da quanto una pagina non si fa viva. Chi avvisa che sta chiudendo risulta subito scollegato.
  #assenza(id, almeno = 0) {
    const visto = this.visti[id];
    const quando = Math.max(visto?.quando ?? 0, almeno);
    return this.adesso - quando + (visto?.chiusa && visto.quando >= almeno ? this.tempi.silenzio : 0);
  }

  collegato(g) {
    return this.#assenza(g.id, g.visto) < this.tempi.silenzio;
  }

  presente(g) {
    return this.#assenza(g.id, g.visto) < this.tempi.silenzio + this.tempi.assente;
  }

  get schermoAcceso() {
    return this.#assenza('schermo') < this.tempi.silenzio;
  }

  // --- Giocatori -------------------------------------------------------------------------

  // foto: vero se ne arriva una nuova. Chi chiama la mette via con il numero in g.foto.
  // nonce: se la risposta si perde per strada il telefono ripete la richiesta, e trova il suo posto.
  entra({ nome, foto = false, nonce = null }) {
    nome = String(nome ?? '').replace(/\s+/g, ' ').trim();
    if (!nome) throw new ErroreDiGioco('Scrivi il tuo nome per entrare.');
    if ([...nome].length > NOME_MASSIMO) throw new ErroreDiGioco(`Il nome può avere al massimo ${NOME_MASSIMO} lettere.`);

    const omonimo = [...this.giocatori.values()].find((g) => g.nome.toLowerCase() === nome.toLowerCase());
    if (omonimo) {
      if (nonce && omonimo.nonce === nonce) return omonimo;
      // Stesso nome e telefono scollegato: è la stessa persona che rientra, con i suoi punti.
      if (this.collegato(omonimo)) throw new ErroreDiGioco('C\'è già un giocatore con questo nome: scegline un altro.');
      if (foto) omonimo.foto = ++omonimo.versioneFoto;
      omonimo.gettone = chiaveCasuale(18);
      Object.assign(omonimo, { visto: this.adesso, nonce });
      return omonimo;
    }
    if (this.inElenco().length >= MASSIMO_GIOCATORI) {
      throw new ErroreDiGioco(`Siete già in ${MASSIMO_GIOCATORI}, il massimo. Aspetta che si liberi un posto.`);
    }
    const g = {
      id: chiaveCasuale(),
      gettone: chiaveCasuale(18),
      nome,
      foto: foto ? 1 : 0,
      versioneFoto: foto ? 1 : 0,
      arrivo: ++this.arrivi,
      visto: this.adesso,
      punti: 0,
      indovinate: 0,
      haGiocato: false,
      nonce,
    };
    this.giocatori.set(g.id, g);
    return g;
  }

  conGettone(gettone) {
    return (gettone && [...this.giocatori.values()].find((g) => g.gettone === gettone)) || null;
  }

  esce(id) {
    if (!this.giocatori.delete(id)) return;
    if (this.turno) this.turno.partecipanti = this.turno.partecipanti.filter((x) => x !== id);
    this.#verifica();
  }

  // Chi compare sulla TV: i presenti e, a partita iniziata, chi sta giocando.
  inElenco() {
    const inPartita = this.fase !== 'lobby';
    return [...this.giocatori.values()].filter((g) => this.presente(g) || (inPartita && g.haGiocato));
  }

  // L'host è chi è entrato per primo tra i presenti.
  capo() {
    return [...this.giocatori.values()].filter((g) => this.presente(g)).sort((a, b) => a.arrivo - b.arrivo)[0] ?? null;
  }

  #pretendiCapo(id) {
    if (id !== SCHERMO && this.capo()?.id !== id) throw new ErroreDiGioco('Questo lo può fare solo l\'host.');
  }

  // --- Lobby -----------------------------------------------------------------------------

  disponibili() {
    return this.canzoni.length;
  }

  quante() {
    return Math.max(MINIMO_CANZONI, Math.min(this.impostazioni.quante, this.disponibili()));
  }

  // Perché la partita non può partire, oppure null se può.
  impedimento() {
    const n = this.disponibili();
    if (n === 0) return `Il gioco non può partire: non c'è ancora nessuna canzone. Ne servono almeno ${MINIMO_CANZONI}.`;
    if (n < MINIMO_CANZONI) {
      return `Il gioco non può partire: ${n === 1 ? 'c\'è una canzone sola' : `ci sono solo ${n} canzoni`}. Ne servono almeno ${MINIMO_CANZONI}.`;
    }
    if (!this.schermoAcceso) return 'La TV non risponde: controlla che sia accesa e che la pagina del gioco sia aperta.';
    return null;
  }

  imposta(id, { quante, senzaIndizi }) {
    this.#pretendiCapo(id);
    if (this.fase !== 'lobby') return;
    if (Number.isInteger(quante)) {
      this.impostazioni.quante = Math.max(MINIMO_CANZONI, Math.min(quante, Math.max(MINIMO_CANZONI, this.disponibili())));
    }
    if (typeof senzaIndizi === 'boolean') this.impostazioni.senzaIndizi = senzaIndizi;
  }

  avvia(id) {
    this.#pretendiCapo(id);
    if (this.fase !== 'lobby') return;
    const impedimento = this.impedimento();
    if (impedimento) throw new ErroreDiGioco(impedimento);
    // Tutta la scaletta si decide adesso, così la TV può scaricare in anticipo la canzone dopo.
    // A lei arriva solo la chiave, mai il titolo.
    this.scaletta = this.#estrai(this.quante()).map(({ id }) => ({ chiave: chiaveCasuale(9), id }));
    for (const g of this.giocatori.values()) Object.assign(g, { punti: 0, indovinate: 0, haGiocato: false });
    this.#nuovoTurno(0);
  }

  // Canzoni a caso. Quelle già sentite stasera tornano solo quando sono uscite tutte.
  #estrai(quante) {
    const mescola = (v) => {
      v = [...v];
      for (let i = v.length - 1; i > 0; i--) {
        const j = Math.floor(this.caso() * (i + 1));
        [v[i], v[j]] = [v[j], v[i]];
      }
      return v;
    };
    const nuove = mescola(this.canzoni.filter((c) => !this.giaUscite.has(c.id)));
    const vecchie = mescola(this.canzoni.filter((c) => this.giaUscite.has(c.id)));
    const scelte = [...nuove, ...vecchie].slice(0, quante);
    if (nuove.length <= quante) this.giaUscite.clear();
    return mescola(scelte);
  }

  // --- Una canzone -----------------------------------------------------------------------

  #nuovoTurno(indice) {
    const { chiave, id: qualeCanzone } = this.scaletta[indice];
    const canzone = this.canzoni.find((c) => c.id === qualeCanzone);
    const partecipanti = [...this.giocatori.values()].filter((g) => this.presente(g)).sort((a, b) => a.arrivo - b.arrivo);
    for (const g of partecipanti) g.haGiocato = true;
    this.giaUscite.add(canzone.id);
    this.fase = 'gioco';
    this.inPausa = false;
    this.turno = {
      indice,
      chiave,
      canzone,
      traccia: 0,
      partecipanti: partecipanti.map((g) => g.id),
      risposte: new Map(), // per la traccia in corso: un tentativo a testa
      indovinata: new Map(),
      cambio: null,
      quando: 0,
    };
  }

  #puoRispondere(id, traccia) {
    const t = this.turno;
    if (this.fase !== 'gioco' || !t || t.traccia !== traccia || t.cambio) return false;
    return t.partecipanti.includes(id) && !t.risposte.has(id) && !t.indovinata.has(id);
  }

  // traccia: quella che il telefono stava mostrando, così una risposta arrivata in ritardo
  // non consuma il tentativo di quella dopo.
  risponde(id, testo, traccia) {
    testo = String(testo ?? '').trim().slice(0, 120);
    if (!testo || !this.#puoRispondere(id, traccia)) return;
    const { canzone, indovinata, partecipanti, risposte } = this.turno;
    if (rispostaGiusta(testo, canzone.titolo, canzone.artista)) {
      const g = this.giocatori.get(id);
      const posizione = indovinata.size + 1;
      const percento = boost(partecipanti.length, posizione);
      const punti = PUNTI + Math.round((PUNTI * percento) / 100);
      indovinata.set(id, { traccia, posizione, percento, punti });
      g.punti += punti;
      g.indovinate++;
    } else {
      risposte.set(id, { esito: 'sbagliata', testo });
    }
    this.#verifica();
  }

  passa(id, traccia) {
    if (!this.#puoRispondere(id, traccia)) return;
    this.turno.risposte.set(id, { esito: 'passata' });
    this.#verifica();
  }

  // L'host può saltare la traccia per tutti, per esempio se qualcuno si è allontanato.
  saltaTraccia(id) {
    this.#pretendiCapo(id);
    const t = this.turno;
    if (this.fase !== 'gioco' || t.cambio) return;
    for (const p of t.partecipanti) {
      if (!t.indovinata.has(p) && !t.risposte.has(p)) t.risposte.set(p, { esito: 'saltata' });
    }
    this.#prosegui(700);
  }

  #verifica() {
    const t = this.turno;
    if (this.fase !== 'gioco' || t.cambio) return;
    const attesi = t.partecipanti.map((id) => this.giocatori.get(id)).filter((g) => g && this.presente(g));
    if (!attesi.length) return;
    const mancano = attesi.filter((g) => !t.indovinata.has(g.id));
    if (!mancano.length) this.#programma('rivelazione', this.tempi.rivelazione);
    else if (mancano.every((g) => t.risposte.has(g.id))) this.#prosegui();
  }

  #prosegui(dopo) {
    if (this.turno.traccia < TRACCE - 1) this.#programma('traccia', dopo ?? this.tempi.nuovaTraccia);
    else this.#programma('rivelazione', dopo ?? this.tempi.rivelazione);
  }

  #programma(cambio, dopo) {
    this.turno.cambio = cambio;
    this.turno.quando = this.adesso + dopo;
  }

  // Il tempo è passato: scatta il cambio in programma, o non si aspetta più chi è sparito.
  matura() {
    const t = this.turno;
    if (this.fase !== 'gioco') return;
    if (!t.cambio) return this.#verifica();
    if (this.adesso < t.quando) return;
    if (t.cambio === 'traccia') {
      t.traccia++;
      t.risposte.clear();
    } else this.fase = 'rivelazione';
    t.cambio = null;
    this.inPausa = false;
  }

  // --- Tra una canzone e l'altra ---------------------------------------------------------

  prossima(id) {
    this.#pretendiCapo(id);
    if (this.fase !== 'rivelazione') return;
    // Se nel frattempo una canzone è stata eliminata, si salta.
    const poi = this.turno.indice + 1;
    this.scaletta = [...this.scaletta.slice(0, poi), ...this.scaletta.slice(poi).filter((x) => this.canzoni.some((c) => c.id === x.id))];
    if (poi < this.scaletta.length) return this.#nuovoTurno(poi);
    this.fase = 'classifica';
    this.turno = null;
  }

  // Dopo la classifica, oppure per interrompere una partita. I giocatori restano.
  tornaInLobby(id) {
    this.#pretendiCapo(id);
    this.fase = 'lobby';
    this.turno = null;
    this.scaletta = [];
  }

  pausa(inPausa) {
    this.inPausa = inPausa;
  }

  // L'host comanda la musica dal telefono: la TV esegue i comandi che non ha ancora visto.
  comandaMusica(id, azione) {
    if (this.capo()?.id !== id || !['gioco', 'rivelazione'].includes(this.fase)) return;
    this.musica = [...this.musica, { n: ++this.comandi, azione }].slice(-6);
  }

  // Se lo stesso schermo ha due finestre aperte suona soltanto l'ultima.
  suonaDa(finestra) {
    this.schermo = finestra;
  }

  classifica() {
    const chi = [...this.giocatori.values()].filter((g) => g.haGiocato).sort((a, b) => b.punti - a.punti || a.arrivo - b.arrivo);
    return chi.map((g) => ({ ...this.#scheda(g), punti: g.punti, indovinate: g.indovinate, posto: 1 + chi.filter((x) => x.punti > g.punti).length }));
  }

  // --- Cosa mostrare ---------------------------------------------------------------------

  #scheda(g) {
    return { id: g.id, nome: g.nome, foto: g.foto, collegato: this.collegato(g) };
  }

  #indizi() {
    const { canzone, traccia } = this.turno;
    if (this.impostazioni.senzaIndizi) return [];
    // Il primo indizio arriva con la seconda traccia, e così via.
    return canzone.indizi.slice(0, traccia).map((testo, i) => ({ traccia: i + 1, testo })).filter((x) => x.testo);
  }

  #svelata() {
    const { canzone, chiave } = this.turno;
    return {
      titolo: canzone.titolo,
      artista: canzone.artista,
      copertina: canzone.copertina ? chiave : null,
      ultima: this.turno.indice + 1 === this.scaletta.length,
    };
  }

  // La TV riceve titolo e artista soltanto quando la canzone viene svelata.
  perSchermo() {
    const capo = this.capo();
    const elenco = this.inElenco().sort((a, b) => a.arrivo - b.arrivo);
    const giocatori = elenco.map((g) => ({ ...this.#scheda(g), capo: g.id === capo?.id, ...this.#statoNelTurno(g) }));
    const stato = {
      fase: this.fase,
      giocatori: this.fase === 'gioco' ? this.#inFila(giocatori) : giocatori,
      massimo: MASSIMO_GIOCATORI,
      disponibili: this.disponibili(),
      impedimento: this.schermoAcceso ? this.impedimento() : null,
      quante: this.quante(),
      senzaIndizi: this.impostazioni.senzaIndizi,
      musica: this.musica,
    };
    const t = this.turno;
    if (t) {
      const visibili = this.fase === 'gioco' ? t.traccia + 1 : TRACCE;
      stato.turno = {
        chiave: t.chiave,
        dopo: this.scaletta[t.indice + 1]?.chiave ?? null,
        numero: t.indice + 1,
        totale: this.scaletta.length,
        traccia: t.traccia,
        cambio: t.cambio,
        tracce: t.canzone.tracce.slice(0, visibili),
        livelli: t.canzone.livelli,
        lunghezza: t.canzone.lunghezza,
        indizi: this.#indizi(),
      };
    }
    if (this.fase === 'rivelazione') {
      const chi = (id) => this.giocatori.get(id);
      stato.svelata = {
        ...this.#svelata(),
        livello: t.canzone.livelloIntera,
        indovinata: [...t.indovinata].filter(([id]) => chi(id)).map(([id, x]) => ({ ...this.#scheda(chi(id)), traccia: x.traccia })),
        mancata: t.partecipanti.filter((id) => !t.indovinata.has(id) && chi(id)).map((id) => this.#scheda(chi(id))),
      };
    }
    if (this.fase === 'classifica') stato.classifica = this.classifica();
    return stato;
  }

  #statoNelTurno(g) {
    const t = this.turno;
    if (!t || !t.partecipanti.includes(g.id)) return { stato: t ? 'aspetta' : null };
    if (t.indovinata.has(g.id)) return { stato: 'indovinata' };
    // Se la traccia la salta l'host, chi non aveva risposto risulta ancora che ci pensa.
    const stato = { sbagliata: 'risposto', passata: 'passato' }[t.risposte.get(g.id)?.esito] ?? 'pensa';
    return { stato, scrive: stato === 'pensa' && !t.cambio && this.#staScrivendo(g.id) };
  }

  #staScrivendo(id) {
    const [quando, chiave, traccia] = (this.scrivono[id] ?? '').split('|');
    return chiave === this.turno.chiave && Number(traccia) === this.turno.traccia && this.adesso - quando < this.tempi.scrive;
  }

  // Prima chi l'ha indovinata, poi chi ha risposto, poi chi ha passato: in ogni gruppo il primo
  // arrivato sta davanti. Gli altri restano nell'ordine della lobby.
  #inFila(giocatori) {
    const { indovinata, risposte } = this.turno;
    const arrivati = [...indovinata.keys(), ...risposte.keys()]; // le Map ricordano l'ordine
    const posto = ({ id, stato }) => FILA.indexOf(stato) * 100 + (stato === 'pensa' ? 0 : arrivati.indexOf(id));
    return giocatori.toSorted((a, b) => posto(a) - posto(b));
  }

  perTelefono(id) {
    const g = this.giocatori.get(id);
    if (!g) return { fase: 'fuori' };
    const capo = this.capo();
    const stato = {
      fase: this.fase,
      io: { ...this.#scheda(g), collegato: true, punti: g.punti, capo: capo?.id === id },
      capo: capo?.nome ?? null,
    };
    if (this.fase === 'lobby') {
      Object.assign(stato, {
        giocatori: this.inElenco().length,
        quante: this.quante(),
        senzaIndizi: this.impostazioni.senzaIndizi,
        minimo: MINIMO_CANZONI,
        disponibili: this.disponibili(),
        impedimento: this.impedimento(),
      });
    }
    const t = this.turno;
    if (t) {
      const presa = t.indovinata.get(id);
      const risposta = t.risposte.get(id);
      const traccia = t.canzone.tracce[t.traccia];
      stato.turno = {
        numero: t.indice + 1,
        totale: this.scaletta.length,
        traccia: t.traccia,
        tracce: TRACCE,
        nomeTraccia: traccia.nome,
        cambio: t.cambio,
        inPausa: this.inPausa,
        indizi: this.#indizi(),
        stato: !t.partecipanti.includes(id) ? 'aspetta' : presa ? 'indovinata' : (risposta?.esito ?? 'aperta'),
        scritto: risposta?.testo ?? null,
        presa: presa ? { ...presa, base: PUNTI } : null,
      };
      if (this.fase === 'rivelazione') stato.svelata = this.#svelata();
    }
    if (this.fase === 'classifica') {
      const tutti = this.classifica();
      const mio = tutti.find((x) => x.id === id);
      stato.classifica = { quanti: tutti.length, posto: mio?.posto ?? null, punti: g.punti, indovinate: g.indovinate };
    }
    return stato;
  }
}
