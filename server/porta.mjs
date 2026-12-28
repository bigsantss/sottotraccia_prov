// Nella piattaforma delle canzoni entra una persona alla volta.
//
// Il posto si libera quando la pagina viene chiusa davvero. Se invece il telefono si blocca o
// passa a un'altra app, la pagina è ancora aperta e il posto resta suo: in quel caso il codice si
// può sbloccare soltanto a mano, dal maxischermo.

import { chiaveCasuale } from './partita.mjs';

const RICARICA = 4000; // dopo una chiusura si aspetta un attimo: poteva essere una ricarica
const SILENZIO = 50_000; // la pagina si fa viva ogni 20 secondi, ma in treno può perderne qualcuna

export const portaVuota = () => ({ v: 0, chiave: null, visita: null, nascosta: false, chiusa: 0, dal: 0, sbloccata: null });

export class Porta {
  // visto: quando si è fatta viva l'ultima volta la pagina che è dentro.
  constructor(dati, { visto = 0, adesso = Date.now() } = {}) {
    Object.assign(this, portaVuota(), dati);
    this.visto = Math.max(visto, this.dal);
    this.adesso = adesso;
  }

  esporta() {
    const { v, chiave, visita, nascosta, chiusa, dal, sbloccata } = this;
    return { v, chiave, visita, nascosta, chiusa, dal, sbloccata };
  }

  // "libero", "occupato", oppure "muto": chi è dentro non risponde da un po', ma non ha chiuso.
  get stato() {
    if (!this.chiave) return 'libero';
    if (this.chiusa) return this.adesso - this.chiusa > RICARICA ? 'libero' : 'occupato';
    if (this.adesso - this.visto < SILENZIO) return 'occupato';
    return this.nascosta ? 'muto' : 'libero';
  }

  valida(chiave, visita) {
    return !!chiave && this.chiave === chiave && this.stato !== 'libero' && (visita === undefined || this.visita === visita);
  }

  // visita: un numero diverso a ogni apertura della pagina.
  entra(visita) {
    if (this.stato !== 'libero') return null;
    Object.assign(this, { chiave: chiaveCasuale(18), visita, nascosta: false, chiusa: 0, dal: this.adesso, visto: this.adesso });
    return this.chiave;
  }

  // La stessa persona dopo una ricarica, o dopo essere sparita per un po'.
  riprende(chiave, visita) {
    if (!chiave || this.chiave !== chiave || this.stato === 'libero') return false;
    // Stessa chiave ma un'altra scheda, con la prima ancora aperta: il posto resta uno.
    if (this.visita !== visita && !this.chiusa && this.stato === 'occupato' && !this.nascosta) return false;
    if (this.visita !== visita || this.chiusa) Object.assign(this, { visita, nascosta: false, chiusa: 0, dal: this.adesso });
    return true;
  }

  vista(nascosta) {
    this.nascosta = nascosta;
  }

  // L'avviso può arrivare dopo che la stessa persona ha già ricaricato: in quel caso la visita è
  // cambiata e non conta.
  chiude(chiave, visita) {
    if (this.valida(chiave, visita) && !this.chiusa) this.chiusa = this.adesso;
  }

  esce(chiave) {
    if (this.chiave === chiave) this.#libera();
  }

  // Dal maxischermo, e soltanto se chi è dentro non risponde: chi sta lavorando non si caccia.
  sblocca() {
    if (this.stato !== 'muto') return;
    this.sbloccata = this.chiave;
    this.#libera();
  }

  #libera() {
    Object.assign(this, { chiave: null, visita: null, nascosta: false, chiusa: 0, dal: 0 });
  }
}
