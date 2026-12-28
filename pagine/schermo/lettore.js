// Fa suonare le tracce insieme e sincronizzate, e la canzone originale quando viene svelata.
// Tutto passa per la stessa strada, audio già decodificato in memoria: sulle TV i lettori di
// musica dei browser fanno ognuno a modo suo.

const DISSOLVENZA = 0.3;
const PAUSA_TRA_I_GIRI = 900;

export class Lettore {
  constructor() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    this.volumeFinale = this.ctx.createGain();
    // Tiene a bada i picchi quando le tracce si sommano.
    this.limitatore = this.ctx.createDynamicsCompressor();
    for (const [k, v] of Object.entries({ threshold: -2.5, knee: 2, ratio: 20, attack: 0.002, release: 0.12 })) this.limitatore[k].value = v;
    this.insieme = this.ctx.createGain();
    this.insieme.connect(this.limitatore);
    this.limitatore.connect(this.volumeFinale);
    this.volumeFinale.connect(this.ctx.destination);
    this.voci = [];
    this.da = 0;
    this.suonando = false;
    this.giro = 0;
    this.durata = 30;
    this.livello = 1;
  }

  get acceso() {
    return this.ctx.state === 'running';
  }

  volume(v) {
    this.volumeFinale.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.02);
  }

  decodifica(byte) {
    return new Promise((si, no) => {
      const p = this.ctx.decodeAudioData(byte, si, (e) => no(e || new Error('Audio non leggibile')));
      p?.catch?.(() => {});
    });
  }

  // Prepara le voci da suonare insieme: le cinque tracce, ancora mute, o la canzone originale.
  carica(buffer) {
    this.zitto();
    this.voci = buffer.map((b) => {
      const guadagno = this.ctx.createGain();
      guadagno.gain.value = 0;
      const misura = this.ctx.createAnalyser();
      misura.fftSize = 1024;
      misura.dati = new Float32Array(1024);
      guadagno.connect(misura);
      misura.connect(this.insieme);
      return { buffer: b, guadagno, misura };
    });
    this.durata = Math.min(...buffer.map((b) => b.duration));
    this.da = 0;
  }

  // Accende le prime n voci. livello: quanto alzare tutto a questo punto della canzone.
  accendi(n, livello, dissolvenza = DISSOLVENZA) {
    const ora = this.ctx.currentTime;
    this.voci.forEach((t, i) => {
      t.guadagno.gain.cancelScheduledValues(ora);
      t.guadagno.gain.setTargetAtTime(i < n ? 1 : 0, ora, dissolvenza / 3);
    });
    this.livello = livello;
    this.insieme.gain.cancelScheduledValues(ora);
    this.insieme.gain.setTargetAtTime(livello, ora, dissolvenza / 3);
  }

  // Abbassa la musica nel passaggio tra una traccia e l'altra.
  sussurra(si) {
    this.insieme.gain.setTargetAtTime(si ? this.livello * 0.25 : this.livello, this.ctx.currentTime, 0.18);
  }

  get tempo() {
    if (!this.suonando) return this.da;
    return Math.max(0, Math.min(this.durata, this.da + this.ctx.currentTime - this.partenza));
  }

  get inCorso() {
    return this.suonando || !!this.inAttesa;
  }

  suona(da = this.tempo) {
    this.#stacca();
    if (!this.voci.length) return;
    this.da = da >= this.durata - 0.05 ? 0 : Math.max(0, da);
    this.partenza = this.ctx.currentTime + 0.04;
    this.suonando = true;
    const giro = ++this.giro;
    this.sorgenti = this.voci.map((t) => {
      const s = this.ctx.createBufferSource();
      s.buffer = t.buffer;
      s.connect(t.guadagno);
      s.start(this.partenza, this.da);
      return s;
    });
    // Finito il pezzo si ricomincia, finché tutti non hanno risposto.
    this.sorgenti[0].onended = () => {
      if (giro !== this.giro) return;
      this.suonando = false;
      this.da = 0;
      this.inAttesa = setTimeout(() => {
        this.inAttesa = null;
        this.suona(0);
      }, PAUSA_TRA_I_GIRI);
    };
  }

  #stacca() {
    clearTimeout(this.inAttesa);
    this.inAttesa = null;
    this.giro++;
    for (const s of this.sorgenti ?? []) {
      try {
        s.stop();
      } catch {
        // già finita
      }
      s.disconnect();
    }
    this.sorgenti = [];
  }

  ferma() {
    const t = this.tempo;
    this.#stacca();
    this.da = t;
    this.suonando = false;
  }

  vai(t) {
    t = Math.max(0, Math.min(t, this.durata));
    if (this.inCorso) this.suona(t);
    else this.da = t;
  }

  // Libera anche la memoria: cinque tracce aperte occupano una sessantina di megabyte.
  zitto() {
    this.ferma();
    for (const t of this.voci) {
      t.guadagno.disconnect();
      t.misura.disconnect();
    }
    this.voci = [];
    this.da = 0;
  }

  // La canzone originale divisa in cinque bande, dai bassi agli acuti, da 0 a 1.
  bande() {
    const a = this.voci[0]?.misura;
    if (!a || !this.suonando) return [0, 0, 0, 0, 0];
    a.righe = a.righe ?? new Uint8Array(a.frequencyBinCount);
    a.cime = a.cime ?? [60, 60, 60, 60, 60];
    a.forze = a.forze ?? [0, 0, 0, 0, 0];
    a.getByteFrequencyData(a.righe);
    const passo = this.ctx.sampleRate / a.fftSize;
    let da = 1;
    return BANDE.map((hz, i) => {
      const fino = Math.max(da + 1, Math.round(hz / passo));
      let somma = 0;
      for (let k = da; k < fino; k++) somma += a.righe[k];
      const media = somma / (fino - da);
      da = fino;
      a.cime[i] = Math.max(media, a.cime[i] * 0.997, 24);
      // Si guarda la parte alta: è lì che una banda va su e giù con la musica.
      const ora = Math.max(0, (media / a.cime[i] - 0.55) / 0.45);
      return (a.forze[i] = Math.max(ora, a.forze[i] * 0.82));
    });
  }

  // Quanto suona forte adesso una traccia, da 0 a 1.
  misura(i) {
    const a = this.voci[i]?.misura;
    if (!a) return 0;
    a.getFloatTimeDomainData(a.dati);
    let e = 0;
    for (const x of a.dati) e += x * x;
    const forte = Math.sqrt(e / a.dati.length);
    // Ogni traccia si misura rispetto al proprio massimo recente.
    a.massimo = Math.max(forte, (a.massimo ?? 0.02) * 0.9985, 0.004);
    const db = 20 * Math.log10(forte / a.massimo + 1e-6);
    const ora = Math.max(0, Math.min(1, 1 + db / 26));
    a.valore = Math.max(ora, (a.valore ?? 0) * 0.86);
    return a.valore;
  }
}

// Dove finisce ognuna delle cinque bande, in hertz: dai colpi di cassa ai piatti.
const BANDE = [130, 420, 1300, 4200, 12000];

// Il disegno dell'onda: il punto più alto in ogni colonnina.
export function picchi(buffer, colonne) {
  const canali = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const passo = buffer.length / colonne;
  const v = new Float32Array(colonne);
  let massimo = 1e-4;
  for (let k = 0; k < colonne; k++) {
    let p = 0;
    for (const c of canali) {
      for (let i = Math.floor(k * passo); i < (k + 1) * passo; i += 3) p = Math.max(p, Math.abs(c[i]));
    }
    v[k] = p;
    massimo = Math.max(massimo, p);
  }
  return v.map((x) => (x / massimo) ** 0.8);
}
