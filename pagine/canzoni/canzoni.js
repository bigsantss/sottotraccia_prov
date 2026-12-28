// Piattaforma canzoni: caricare, controllare il pezzo scelto, inserire, modificare, eliminare.
// Ci sta una persona alla volta: chi entra riceve una chiave, che vale finché tiene aperta la pagina.

import { $, chiedi, collega, crea, elencoNomi, file as fileDelGioco, icona, logo, minuti, riduciImmagine, ricordi, tieniAcceso } from '../comune/comune.js';
import { titoloBase } from '../../server/titoli.mjs';

const colore = (i) => `var(--t${i + 1})`;
const nomeTraccia = (t) => t.nome + (t.dettaglio ? ` (${t.dettaglio})` : '');
const conLeDita = matchMedia('(pointer: coarse)').matches;
// Si arriva qui inquadrando il codice sul maxischermo, che porta con sé una chiave. Da un computer,
// senza codice, si entra con la password del sito.
const colCodice = new URLSearchParams(location.search).get('k');
let k = colCodice ?? ricordi.leggi('canzoni');
let canzoni = [];

$('#marchio').append(logo());
$('.nome-gioco').append(logo());
$('#zona').append(...(conLeDita
  ? [crea('b', {}, 'Scegli la canzone intera'), crea('span', {}, 'Serve il file audio (mp3, m4a, wav…): le canzoni di Spotify o Apple Music non sono file.')]
  : [crea('b', {}, 'Trascina qui la canzone intera'), crea('span', {}, 'oppure ', crea('u', {}, 'scegli il file'), ' (mp3, m4a, wav, flac, ogg, wma…)')]));

// --- Entrare e uscire ----------------------------------------------------------------------

const nuovaVisita = () => Math.random().toString(36).slice(2);
let chiave = ricordi.leggi('chiave'); // dopo una ricarica serve a riprendersi il posto
let visita = nuovaVisita();
let dentro = false;
let eraDentro = false; // si è solo interrotto il collegamento: se il posto è libero si rientra da sé
let uscito = false;

let spento;
const primaVolta = ricordi.leggi('esiti');
const filo = collega('canzoni', {
  chi: () => ({ k, chiave, visita }),
  calma: () => (document.hidden ? 12_000 : 0),
  h: primaVolta == null ? null : { esiti: Number(primaVolta) },
  aperto() {
    clearTimeout(spento);
    $('#spento').hidden = true;
  },
  chiuso() {
    clearTimeout(spento);
    spento = setTimeout(() => ($('#spento').hidden = false), 1500);
  },
  messaggio(m) {
    if (m.tipo === 'dentro') entrato(m.chiave);
    if (m.tipo === 'porta') allaPorta(m);
    if (m.tipo === 'ribussa') filo.manda('bussa');
    if (m.tipo === 'chiusa') codiceScaduto();
    if (m.tipo === 'errore') avvisa(m.testo);
    if (m.tipo === 'elenco') {
      canzoni = m.canzoni;
      $('#spazio').textContent = canzoni.length ? `Spazio usato: ${Math.max(1, Math.round(m.spazio * 100))}%.` : '';
      disegnaElenco();
    }
    if (m.tipo === 'avanza') {
      const c = canzoni.find((x) => x.id === m.id);
      if (c) {
        c.lavoro = m;
        aggiornaLavoro(c);
      }
    }
    if (m.tipo === 'esito') {
      ricordi.scrivi('esiti', m.n);
      annuncia(m);
    }
    if (m.tipo === 'daPreparare') {
      daPreparare = m.si;
      faiPreparare();
    }
  },
});

// C'è una canzone in coda e nessuno la sta preparando: si dà il via da qui.
let daPreparare = false;
let chiesto = 0;
function faiPreparare() {
  if (!daPreparare || Date.now() - chiesto < 8000) return;
  chiesto = Date.now();
  chiedi({}, { dove: '/api/officina' }).catch(() => {});
}
setInterval(faiPreparare, 4000);

function codiceScaduto() {
  filo.ferma();
  dentro = false;
  if (!colCodice) {
    ricordi.scrivi('canzoni', (k = null));
    return conPassword();
  }
  cartello('Questo codice è scaduto', 'Inquadra quello che c\'è adesso sul maxischermo.');
}

function cartello(titolo, testo) {
  $('#cartello h1').textContent = titolo;
  $('#cartello p').textContent = testo;
  $('#entra').hidden = $('#con-password').hidden = true;
  document.body.dataset.vista = 'porta';
}
function conPassword() {
  cartello('Inserisci le canzoni', 'Scrivi la password del sito. Dal telefono puoi anche inquadrare il codice più piccolo sul maxischermo.');
  $('#con-password').hidden = false;
  $('#per-giocare').hidden = false;
  if (!conLeDita) $('#password').focus();
}
$('#con-password').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errore = $('#con-password .errore');
  errore.textContent = '';
  try {
    const r = await chiedi({ f: 'canzoni', tipo: 'password', password: $('#password').value });
    if (r.errore) return void (errore.textContent = r.errore);
    ricordi.scrivi('canzoni', (k = r.k));
    $('#password').value = '';
    eraDentro = true; // chi ha scritto la password vuole entrare: non glielo si richiede
    filo.parti();
  } catch {
    errore.textContent = 'Internet non risponde: riprova.';
  }
});

if (k) filo.parti();
else conPassword();

function entrato(nuova) {
  if (nuova !== chiave) {
    // Gli indirizzi delle copertine contengono la chiave: le righe vanno rifatte.
    chiave = nuova;
    ricordi.scrivi('chiave', chiave);
    righe.clear();
    $('#elenco ul').replaceChildren();
  }
  dentro = eraDentro = true;
  uscito = false;
  document.body.dataset.vista = 'dentro';
}

function allaPorta({ stato, inPartita, sbloccata, inCoda }) {
  const libero = stato === 'libero';
  dentro = false;
  // Si entra senza chiedere se ci si era già. Mai da una scheda dimenticata in secondo piano:
  // bloccherebbe il codice a tutti.
  if (!document.hidden) {
    const daSola = eraDentro;
    eraDentro = false;
    if (daSola && libero && !inPartita && !sbloccata && !uscito) return void filo.manda('entra');
  }

  ferma();
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  const [titolo, testo] =
    uscito && libero ? ['Sei uscito', `Il codice sul maxischermo è di nuovo libero: puoi chiudere questa pagina.${inCoda ? ' Le canzoni in preparazione vanno avanti finché il maxischermo resta acceso.' : ''}`]
    : inPartita ? ['C\'è una partita in corso', 'Qui si vedono i titoli delle canzoni, quindi si entra solo quando il gioco è in lobby. La pagina si aggiorna da sola.']
    : !libero ? ['C\'è già qualcuno dentro', `Si entra uno alla volta. Appena chi sta inserendo le canzoni chiude la pagina, qui compare il pulsante per entrare.${stato === 'muto' ? ' Se ha spento il telefono senza chiuderla, premete «Sblocca il codice» sul maxischermo.' : ''}`]
    : sbloccata ? ['Il codice è stato sbloccato', 'Questa pagina non rispondeva più, così dal maxischermo hanno liberato il posto.']
    : ['Inserisci le canzoni', 'Qui dentro si vedono tutti i titoli: entra solo se devi aggiungere o cambiare canzoni. Finché tieni aperta questa pagina, il codice resta bloccato per gli altri.'];
  cartello(titolo, testo);
  $('#entra').hidden = !libero || inPartita;
  $('#entra').textContent = uscito || sbloccata ? 'Rientra' : 'Entra';
  $('#per-giocare').hidden = false;
}

$('#entra').addEventListener('click', () => {
  uscito = false;
  if (conLeDita) tieniAcceso();
  filo.manda('entra');
});

const daSalvare = () => !!richiesta || importa || !!$('#modulo-nuova form');
$('#esci').addEventListener('click', () => {
  if (!daSalvare()) return esci();
  chiediConferma('Uscire senza inserirla?', 'C\'è una canzone che non hai ancora inserito nel gioco: se esci adesso va persa.', 'Esci lo stesso', esci, 'Resta qui');
});
function esci() {
  richiesta?.annulla();
  richiesta = null;
  importa = false;
  inFila = [];
  mostraZona();
  chiudiNuova();
  uscito = true;
  eraDentro = false;
  filo.manda('esce');
}

// Chiudere la pagina, o andare altrove, libera il posto. Bloccare il telefono no.
addEventListener('pagehide', () => {
  if (dentro) filo.saluta('uscita');
});
addEventListener('pageshow', (e) => {
  if (e.persisted) visita = nuovaVisita();
});
document.addEventListener('visibilitychange', () => {
  // Andando in secondo piano non c'è tempo di aspettare una risposta.
  if (dentro && document.hidden) filo.saluta('vista', { nascosta: true });
  else if (dentro) filo.manda('vista', { nascosta: false });
});
addEventListener('beforeunload', (e) => {
  if (dentro && daSalvare()) e.preventDefault();
});
// Tenere acceso lo schermo usa un video muto, che su iPhone fermerebbe la canzone in ascolto.
if (conLeDita) document.addEventListener('click', () => dentro && audio.paused && tieniAcceso());

// --- Richieste al gioco --------------------------------------------------------------------

const suo = (id, file) => fileDelGioco('canzone', { chiave, id, file });
const fai = async (cosa, dati = {}) => {
  let r;
  try {
    r = await chiedi({ f: 'canzoni', k, chiave, visita, ...dati, fai: cosa }, { pazienza: 30_000 });
  } catch {
    throw new Error('Internet non risponde: riprova tra un attimo.');
  }
  if (r.errore) throw new Error(r.errore);
  return r;
};

// --- Conferme ed errori --------------------------------------------------------------------

const RESTA = 3000;

function annuncia(m) {
  const chi = `«${m.titolo}» di ${m.artista}`;
  if (m.rinnovo && m.ok) return mostraEsito(true, m.quante === 1 ? 'Le tracce della canzone sono state rifatte.' : `Le tracce di ${m.quante} canzoni sono state rifatte.`);
  if (m.ok) {
    let nota = `Tracce: ${riassunto(m.tracce)}.`;
    if (m.senzaVoce) nota += ' In questo pezzo non si sente una voce: se la canzone è cantata, modificala e sposta il pezzo dove si canta.';
    return mostraEsito(true, m.rifacimento ? `${chi}: il nuovo pezzo è nel gioco.` : `${chi} è stata inserita nel gioco.`, nota);
  }
  mostraEsito(false,
    m.rinnovo ? `${chi}: non sono riuscito a rifare le tracce, nel gioco restano quelle di prima.`
    : m.rifacimento ? `${chi}: non sono riuscito a cambiare il pezzo, nel gioco resta quello di prima.`
    : `${chi} non è stata inserita nel gioco.`, `Motivo: ${m.motivo}.`);
}
const avvisa = (testo) => mostraEsito(false, testo);

// Le conferme se ne vanno da sole. Gli errori restano finché non li si chiude: lì c'è da fare qualcosa.
function mostraEsito(bene, testo, nota) {
  const nodo = crea('div', { classe: `esito ${bene ? 'si' : 'no'}` }, icona(bene ? 'giusto' : 'sbagliato'),
    crea('p', {}, crea('b', {}, testo), nota ? crea('small', {}, nota) : null),
    crea('button', { type: 'button', onclick: () => congeda(nodo) }, 'Chiudi'));
  $('#esiti').prepend(nodo);
  misura(nodo);
  while ($('#esiti').children.length > 3) $('#esiti').lastChild.remove();
  if (bene) scade(nodo);
}

// I 3 secondi si contano da quando la conferma si ha davanti agli occhi: non a telefono bloccato,
// né dietro una finestra aperta.
function scade(nodo) {
  let conto;
  const riparti = () => {
    clearTimeout(conto);
    if (!nodo.isConnected) return document.removeEventListener('visibilitychange', riparti);
    if (!document.hidden) conto = setTimeout(() => ($('dialog[open]') ? riparti() : congeda(nodo)), RESTA);
  };
  document.addEventListener('visibilitychange', riparti);
  riparti();
}

const misura = (nodo) => nodo.style.setProperty('--alto', `${nodo.offsetHeight}px`);
function congeda(nodo) {
  misura(nodo);
  nodo.classList.add('via');
  nodo.addEventListener('animationend', () => nodo.remove());
  setTimeout(() => nodo.remove(), 1000); // se la pagina è nascosta le animazioni non finiscono
}

// "pianoforte (note basse, medie e alte) e voce"
function riassunto(tracce) {
  const parti = new Map();
  for (const t of tracce) parti.set(t.nome, [...(parti.get(t.nome) ?? []), t.dettaglio].filter(Boolean));
  return elencoNomi([...parti].map(([nome, dettagli]) => {
    if (!dettagli.length) return nome.toLowerCase();
    const [prima] = dettagli[0].split(' ');
    const uguali = dettagli.length > 1 && dettagli.every((d) => d.startsWith(`${prima} `));
    const lista = uguali ? `${prima} ${elencoNomi(dettagli.map((d) => d.slice(prima.length + 1)))}` : dettagli.join(', ');
    return `${nome.toLowerCase()} (${lista})`;
  }));
}

// --- Caricamento ---------------------------------------------------------------------------

let inFila = []; // file trascinati insieme: si inseriscono uno dopo l'altro
let richiesta = null;
const caricatore = $('#caricatore');

$('#file').addEventListener('change', (e) => {
  accoda([...e.target.files]);
  e.target.value = '';
});
for (const evento of ['dragover', 'dragleave', 'drop']) {
  document.addEventListener(evento, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    $('#zona').classList.toggle('sopra', evento === 'dragover');
    if (evento === 'drop' && dentro && !$('dialog[open]')) accoda([...e.dataTransfer.files]);
  });
}

function accoda(file) {
  inFila.push(...file);
  if (!richiesta && !$('#modulo-nuova form')) avanti();
  else aggiornaFila();
}

function avanti() {
  const file = inFila.shift();
  if (file) carica(file);
}

function mostraZona(errore = '') {
  $('#zona').hidden = false;
  $('#caricamento').hidden = true;
  $('#scarto').hidden = !errore;
  $('#scarto').textContent = errore;
}

// La canzone viaggia a pezzi: se la linea inciampa si rimanda solo quello che si è perso.
function mandaPezzo(id, n, pezzo, avanti, viaggio) {
  return new Promise((si, no) => {
    const x = new XMLHttpRequest();
    viaggio.annulla = () => {
      viaggio.annullato = true;
      x.abort();
    };
    x.open('POST', `/api/gioco?${new URLSearchParams({ pezzo: id, n, chiave, visita })}`);
    x.timeout = 120_000;
    x.upload.onprogress = (e) => avanti(e.loaded);
    x.onload = () => {
      if (x.status === 200) return si();
      let errore;
      try {
        ({ errore } = JSON.parse(x.responseText));
      } catch {
        // risposta di Vercel, non del gioco
      }
      no(Object.assign(new Error(errore ?? `risposta ${x.status}`), { definitivo: x.status < 500 && !!errore }));
    };
    x.onerror = x.ontimeout = () => no(new Error('internet si è interrotto'));
    x.onabort = () => no(Object.assign(new Error('annullato'), { definitivo: true }));
    x.send(pezzo);
  });
}
async function manda(dati, descrizione, avanti, viaggio) {
  const a = await fai('arrivo', { ...descrizione, byte: dati.size });
  if (a.cEGia) return null;
  for (let n = 0; n < a.pezzi; n++) {
    const da = n * a.lungo;
    for (let prova = 1; ; prova++) {
      if (viaggio.annullato) throw new Error('annullato');
      try {
        await mandaPezzo(a.id, n, dati.slice(da, da + a.lungo), (x) => avanti(Math.min(1, (da + x) / dati.size)), viaggio);
        break;
      } catch (errore) {
        if (errore.definitivo || prova === 5) throw errore;
        await new Promise((r) => setTimeout(r, 800 * prova ** 2));
      }
    }
  }
  return a.id;
}
async function ascolto(id, cosa) {
  try {
    const r = await chiedi({ id, cosa, chiave, visita }, { dove: '/api/ascolto', pazienza: 280_000 });
    if (r.errore) throw Object.assign(new Error(r.errore), { suo: true });
    return r;
  } catch (errore) {
    if (errore.suo) throw errore;
    // La risposta si è persa, ma può darsi che l'ascolto sia finito lo stesso.
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const r = await fai('arrivato', { id }).catch(() => null);
      if (r?.pronto) return r;
    }
    throw new Error('internet si è interrotto, riprova');
  }
}

async function carica(file) {
  $('#zona').hidden = true;
  $('#scarto').hidden = true;
  $('#caricamento').hidden = false;
  const testo = $('#caricamento p');
  const barra = $('#caricamento progress');
  testo.textContent = `Carico ${file.name}`;
  barra.value = 0;
  const viaggio = (richiesta = { annulla: () => (viaggio.annullato = true) });
  try {
    const id = await manda(file, { nome: file.name }, (quota) => (barra.value = quota), viaggio);
    testo.textContent = `Ascolto ${file.name} e cerco il pezzo più importante…`;
    barra.removeAttribute('value');
    const esito = await ascolto(id);
    if (viaggio.annullato) return;
    richiesta = null;
    caricatore.hidden = true;
    mostraZona();
    $('#modulo-nuova').replaceChildren(moduloNuova(file, esito));
    aggiornaFila();
    if (!conLeDita) $('#modulo-nuova input').focus(); // sul telefono aprirebbe la tastiera sopra tutto
  } catch (errore) {
    if (viaggio.annullato) return;
    richiesta = null;
    const motivo = `${file.name} non è stato accettato: ${errore.message}`.replace(/\.?$/, '.');
    mostraZona(inFila.length ? '' : motivo);
    if (inFila.length) avvisa(motivo);
    avanti();
  }
}

function aggiornaFila() {
  const nota = $('#in-fila');
  if (nota) nota.textContent = inFila.length ? `Dopo questa ${inFila.length === 1 ? 'c\'è un\'altra canzone' : `ci sono altre ${inFila.length} canzoni`} in attesa.` : '';
}

function chiudiNuova() {
  ferma();
  $('#modulo-nuova').replaceChildren();
  caricatore.hidden = false;
  avanti();
}

function moduloNuova(file, a) {
  const campi = campiCanzone({
    titolo: a.titolo,
    artista: a.artista,
    indizi: [],
    copertina: a.copertina ? suo(a.id, 'copertina.jpg') : null,
  });
  const pezzo = sceltaPezzo({ audio: suo(a.id, 'intera'), onda: a.onda, durata: a.durata, lunghezza: a.lunghezza, inizio: a.candidati[0] });
  const errore = crea('p', { classe: 'errore', role: 'alert' });
  const scarta = () => {
    fai('scarta', { id: a.id }).catch(() => {});
    chiudiNuova();
  };
  pezzo.nodo.prepend(crea('p', { classe: 'file' }, crea('b', { title: file.name }, file.name), crea('button', { type: 'button', onclick: scarta }, 'Togli questo file')));
  const invia = crea('button', { type: 'submit', classe: 'bottone' }, 'Inserisci nel gioco');
  return crea('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      errore.textContent = '';
      invia.disabled = true;
      try {
        const { copertina, ...dati } = campi.valori();
        await fai('inserisci', { caricamento: a.id, inizio: pezzo.inizio(), ...dati, copertina: copertina === undefined ? 'file' : copertina });
        chiudiNuova();
      } catch (x) {
        errore.textContent = x.message;
        invia.disabled = false;
      }
    },
  }, pezzo.nodo, ...campi.nodi, errore, crea('div', { classe: 'azioni' }, invia, crea('span', { id: 'in-fila', classe: 'nota' })));
}

// --- Campi comuni a inserimento e modifica -------------------------------------------------

let contatore = 0;
function campiCanzone(c) {
  const n = ++contatore;
  const titolo = crea('input', { type: 'text', id: `titolo-${n}`, value: c.titolo, required: true, maxlength: 150, autocomplete: 'off' });
  const artista = crea('input', { type: 'text', id: `artista-${n}`, value: c.artista, required: true, maxlength: 150, autocomplete: 'off' });
  const base = crea('small');
  const aggiornaBase = () => {
    const b = titoloBase(titolo.value, artista.value).toLowerCase();
    if (!b) base.textContent = 'È la risposta che dovranno indovinare: controlla che sia scritto giusto.';
    else base.replaceChildren('Nel gioco basterà scrivere «', crea('b', {}, b), '»');
  };
  titolo.addEventListener('input', aggiornaBase);
  artista.addEventListener('input', aggiornaBase);
  aggiornaBase();

  const indizi = Array.from({ length: 4 }, (_, i) => crea('input', { type: 'text', value: c.indizi[i] ?? '', maxlength: 110, autocomplete: 'off' }));

  // undefined: copertina non toccata; null: tolta; altrimenti la nuova immagine.
  let copertina;
  const anteprima = crea('div');
  const togli = crea('button', { type: 'button', classe: 'bottone chiaro piccolo' }, 'Togli');
  const erroreCopertina = crea('p', { classe: 'errore' });
  const mostra = (src) => {
    anteprima.replaceChildren(src ? crea('img', { src, alt: 'Copertina' }) : senzaCopertina());
    togli.hidden = !src;
  };
  mostra(c.copertina);
  togli.addEventListener('click', () => {
    copertina = null;
    mostra(null);
  });
  const file = crea('input', {
    type: 'file', id: `copertina-${n}`, classe: 'invisibile', accept: 'image/*',
    onchange: async (e) => {
      const scelto = e.target.files[0];
      e.target.value = '';
      if (!scelto) return;
      try {
        erroreCopertina.textContent = '';
        copertina = await riduciImmagine(scelto, 1000);
        mostra(copertina);
      } catch (x) {
        erroreCopertina.textContent = x.message;
      }
    },
  });

  return {
    nodi: [
      crea('div', { classe: 'campo' }, crea('label', { for: titolo.id }, 'Titolo del brano'), titolo, base),
      crea('div', { classe: 'campo' }, crea('label', { for: artista.id }, 'Artista'), artista),
      crea('fieldset', {}, crea('legend', {}, 'Copertina ', crea('small', {}, '(facoltativa)')),
        crea('div', { classe: 'copertina' }, anteprima, file, crea('label', { for: file.id, classe: 'bottone chiaro piccolo' }, 'Scegli un\'immagine'), togli), erroreCopertina),
      crea('fieldset', { classe: 'indizi' }, crea('legend', {}, 'Indizi ', crea('small', {}, '(facoltativi)')),
        crea('small', {}, 'Se la prima traccia non basta, ne compare uno con ogni traccia che si aggiunge.'),
        indizi.map((x, i) => crea('label', { stile: { '--c': colore(i + 1) } }, crea('span', {}, `Con la traccia ${i + 2}`), x))),
    ],
    valori: () => ({ titolo: titolo.value, artista: artista.value, indizi: indizi.map((x) => x.value), copertina }),
  };
}

function senzaCopertina() {
  return crea('span', { classe: 'senza-copertina', role: 'img', 'aria-label': 'Senza copertina' }, Array.from({ length: 5 }, () => crea('i')));
}

// --- Il pezzo di 30 secondi ----------------------------------------------------------------

const audio = new Audio();
let fineAscolto = null;
function ferma() {
  audio.pause();
  fineAscolto?.();
  fineAscolto = null;
}
audio.addEventListener('ended', ferma);
function ascolta(indirizzo, da, quandoFinisce) {
  ferma();
  audio.src = indirizzo;
  audio.currentTime = da;
  audio.play().catch(() => {});
  fineAscolto = quandoFinisce;
}

function sceltaPezzo({ audio: indirizzo, onda, durata, lunghezza, inizio }) {
  const massimo = Math.max(0, durata - lunghezza);
  const tela = crea('canvas', { 'aria-hidden': 'true' });
  const finestra = crea('div', { classe: 'finestra', role: 'slider', tabindex: 0, 'aria-label': 'Inizio del pezzo', 'aria-valuemin': 0, 'aria-valuemax': Math.round(massimo) });
  const ago = crea('div', { classe: 'ago', hidden: true });
  const zona = crea('div', { classe: 'onda' }, tela, finestra, ago);
  const spiega = crea('p');
  const suona = crea('button', { type: 'button', classe: 'bottone chiaro piccolo' }, 'Ascolta il pezzo');
  const passo = (d) => crea('button', { type: 'button', classe: 'bottone chiaro piccolo passetto', onclick: () => sposta(inizio + d, true) }, `${d > 0 ? '+' : '−'}1 s`);

  function sposta(a, risuona = false) {
    inizio = Math.max(0, Math.min(massimo, a));
    finestra.style.left = `${(inizio / durata) * 100}%`;
    finestra.style.width = `${(lunghezza / durata) * 100}%`;
    finestra.setAttribute('aria-valuenow', Math.round(inizio));
    finestra.setAttribute('aria-valuetext', `da ${minuti(inizio)} a ${minuti(inizio + lunghezza)}`);
    spiega.replaceChildren('Si gioca con questi ', String(Math.round(lunghezza)), ' secondi, da ', crea('b', {}, minuti(inizio)), ' a ', crea('b', {}, minuti(inizio + lunghezza)), massimo ? '. Se non è il pezzo giusto, trascina la finestra.' : '.');
    if (risuona && inAscolto) audio.currentTime = inizio;
  }

  let inAscolto = false;
  function segui() {
    if (!inAscolto || !zona.isConnected) return;
    if (audio.currentTime >= inizio + lunghezza) return ferma();
    ago.style.left = `${(audio.currentTime / durata) * 100}%`;
    requestAnimationFrame(segui);
  }
  suona.addEventListener('click', () => {
    if (inAscolto) return ferma();
    ascolta(indirizzo, inizio, () => {
      inAscolto = false;
      ago.hidden = true;
      suona.textContent = 'Ascolta il pezzo';
    });
    inAscolto = true;
    ago.hidden = false;
    suona.textContent = 'Ferma';
    segui();
  });

  let presa = null;
  const secondi = (e) => {
    const r = zona.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * durata;
  };
  zona.addEventListener('pointerdown', (e) => {
    zona.setPointerCapture(e.pointerId);
    const s = secondi(e);
    // Fuori dalla finestra: la si porta dove si è cliccato.
    if (s < inizio || s > inizio + lunghezza) sposta(s - lunghezza / 2);
    presa = s - inizio;
  });
  zona.addEventListener('pointermove', (e) => presa != null && sposta(secondi(e) - presa));
  zona.addEventListener('pointerup', () => {
    if (presa != null) sposta(inizio, true);
    presa = null;
  });
  zona.addEventListener('pointercancel', () => (presa = null));
  finestra.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key];
    if (!d) return;
    e.preventDefault();
    sposta(inizio + d, true);
  });

  const disegna = () => {
    const { width, height } = zona.getBoundingClientRect();
    if (!width) return;
    const dpr = devicePixelRatio;
    tela.width = width * dpr;
    tela.height = height * dpr;
    const c = tela.getContext('2d');
    c.fillStyle = '#0c3b34';
    const colonne = Math.floor(width / 4);
    for (let k = 0; k < colonne; k++) {
      const parte = onda.slice(Math.floor((k * onda.length) / colonne), Math.max(1, Math.ceil(((k + 1) * onda.length) / colonne)));
      const h = Math.max(1.5, (Math.max(...parte) / 100) * height * 0.94);
      c.fillRect(k * 4 * dpr, ((height - h) / 2) * dpr, 2.6 * dpr, h * dpr);
    }
  };
  new ResizeObserver(disegna).observe(zona);
  sposta(inizio);
  return {
    nodo: crea('div', { classe: 'pezzo' }, zona, spiega, crea('div', { classe: 'azioni' }, suona, massimo ? [passo(-1), passo(1)] : null)),
    inizio: () => Math.round(inizio * 1000) / 1000,
  };
}

// --- Elenco --------------------------------------------------------------------------------

const righe = new Map();
$('#da-rifare button').addEventListener('click', () => prova(() => fai('rifai')));

function disegnaElenco() {
  const pronte = canzoni.filter((c) => c.stato === 'pronta').length;
  $('#titolo-elenco').textContent = pronte ? `Nel gioco: ${pronte === 1 ? 'una canzone' : `${pronte} canzoni`}` : 'Nel gioco non c\'è ancora nessuna canzone';
  $('#quante-mancano').textContent = pronte >= 3 ? '' : `Per giocare ne servono almeno 3: ${pronte === 2 ? 'ne manca una' : `ne mancano ${3 - pronte}`}.`;
  $('#quante-mancano').hidden = pronte >= 3;
  const vecchie = canzoni.filter((c) => c.superata).length;
  $('#da-rifare').hidden = !vecchie;
  $('#da-rifare p').textContent = `${vecchie === 1 ? 'Una canzone ha' : vecchie === pronte ? 'Le canzoni hanno' : `${vecchie} canzoni hanno`} ancora le tracce di prima. ${vecchie === 1 ? 'Rifacendola' : 'Rifacendole'}, gli strumenti sono riconosciuti meglio: la batteria, per esempio, compare solo se c'è davvero. Il pezzo e gli indizi restano gli stessi.`;
  const lista = $('#elenco ul');
  for (const [id, r] of righe) {
    if (!canzoni.some((c) => c.id === id)) {
      r.nodo.remove();
      righe.delete(id);
    }
  }
  canzoni.forEach((c, i) => {
    const chiave = JSON.stringify({ ...c, lavoro: !!c.lavoro });
    let r = righe.get(c.id);
    if (!r || r.chiave !== chiave) {
      const nodo = riga(c);
      r?.nodo.replaceWith(nodo);
      r = { nodo, chiave };
      righe.set(c.id, r);
    }
    if (lista.children[i] !== r.nodo) lista.insertBefore(r.nodo, lista.children[i] ?? null);
    aggiornaLavoro(c);
  });
}

function riga(c) {
  const lavora = !!c.lavoro;
  const nota =
    c.stato === 'errore' ? crea('p', { classe: 'errore' }, `Non è nel gioco: ${c.errore}.`)
    : c.stato !== 'pronta' ? crea('p', {}, 'Non è ancora nel gioco.')
    : c.senzaVoce ? crea('p', { classe: 'nota' }, 'In questo pezzo non si sente una voce.')
    : null;
  return crea('li', {},
    c.copertina ? crea('img', { src: suo(c.id, c.copertina), alt: '', loading: 'lazy' }) : senzaCopertina(),
    crea('div', {}, crea('h3', {}, c.titolo), crea('p', { classe: 'artista' }, c.artista),
      c.tracce.length ? crea('p', { classe: 'tracce' }, c.tracce.map((t, i) => crea('span', { stile: { '--c': colore(i) } }, nomeTraccia(t)))) : null,
      nota),
    crea('div', { classe: 'azioni' },
      c.stato === 'errore' && !lavora ? crea('button', { type: 'button', classe: 'bottone piccolo', onclick: () => prova(() => fai('riprova', { id: c.id })) }, 'Riprova') : null,
      crea('button', { type: 'button', classe: 'bottone chiaro piccolo', onclick: () => apriModifica(c.id), 'aria-label': `Modifica ${c.titolo}` }, 'Modifica'),
      crea('button', { type: 'button', classe: 'bottone chiaro piccolo', onclick: () => elimina(c), 'aria-label': `Elimina ${c.titolo}` }, 'Elimina')),
    lavora ? crea('div', { classe: 'lavoro' }, crea('p'), crea('progress', { max: 1 })) : null,
  );
}

function aggiornaLavoro(c) {
  const nodo = righe.get(c.id)?.nodo.querySelector('.lavoro');
  if (!nodo || !c.lavoro) return;
  const { fase, quota = 0, giro = 0 } = c.lavoro;
  const [testo, da, a] = {
    coda: ['In coda: si prepara appena finisce quella prima', 0, 0],
    leggo: ['Leggo il file', 0, 0.05],
    separo: [giro ? 'Ho trovato un punto migliore: separo gli strumenti lì' : 'Separo gli strumenti', 0.05, 0.75],
    scelgo: ['Riconosco gli strumenti e scelgo le cinque tracce', 0.78, 0.78],
    assaggio: ['Controllo se altrove si canta di più o c\'è la batteria', 0.8, 0.9],
    salvo: ['Salvo nel gioco', 0.9, 1],
  }[fase];
  nodo.firstChild.textContent = `${testo}${fase === 'separo' ? ` (${Math.round(quota * 100)}%)` : ''}.`;
  nodo.lastChild.value = da + (a - da) * quota;
}

async function prova(azione) {
  try {
    await azione();
  } catch (x) {
    avvisa(x.message);
  }
}
// --- Le canzoni del gioco di casa ----------------------------------------------------------

// Nella cartella "canzoni" del gioco sul computer ogni canzone ha già le sue cinque tracce: si
// mandano così come sono, senza rifare niente.
let importa = false;
$('#dal-computer').hidden = conLeDita;
$('#cartella').addEventListener('change', async (e) => {
  const cartelle = new Map();
  for (const f of e.target.files) {
    const parti = (f.webkitRelativePath || f.name).split('/');
    const nome = parti.pop();
    const dove = parti.join('/');
    if (!cartelle.has(dove)) cartelle.set(dove, {});
    cartelle.get(dove)[nome] = f;
  }
  e.target.value = '';
  const pronte = [];
  for (const files of cartelle.values()) {
    const scheda = files['scheda.json'] && JSON.parse(await files['scheda.json'].text().catch(() => 'null'));
    if (scheda?.stato === 'pronta' && scheda.tracce?.length === 5 && files['intera.mp3']) pronte.push({ files, scheda });
  }
  const stato = $('#dal-computer .nota');
  const barra = $('#dal-computer progress');
  if (!pronte.length) return void (stato.textContent = 'In questa cartella non ci sono canzoni del gioco: scegli quella che si chiama «canzoni».');
  importa = true;
  barra.hidden = false;
  if (conLeDita) tieniAcceso();
  let fatte = 0;
  let cErano = 0;
  const guaste = [];
  for (const [i, { files, scheda }] of pronte.entries()) {
    if (!importa) return void (stato.textContent = '');
    stato.textContent = `Porto online «${scheda.titolo}» (${i + 1} di ${pronte.length})`;
    try {
      const dentro = { intera: files['intera.mp3'], copertina: scheda.copertina && files[scheda.copertina] };
      for (let t = 1; t <= 5; t++) {
        dentro[`traccia${t}`] = files[`traccia-${scheda.versione}-${t}.mp3`];
        if (!dentro[`traccia${t}`]) throw new Error('mancano delle tracce');
      }
      const elenco = Object.entries(dentro).filter(([, f]) => f);
      const onda = files['onda.json'] ? JSON.parse(await files['onda.json'].text()) : [];
      const descrizione = new TextEncoder().encode(JSON.stringify({ scheda, onda, file: elenco.map(([nome, f]) => ({ nome, byte: f.size })) }));
      const lungo = new DataView(new ArrayBuffer(4));
      lungo.setUint32(0, descrizione.length, true);
      const pacco = new Blob([lungo.buffer, descrizione, ...elenco.map(([, f]) => f)]);
      const id = await manda(pacco, { nome: 'canzone.bin', scheda: { titolo: scheda.titolo, artista: scheda.artista, indizi: [] } }, (quota) => (barra.value = (i + quota * 0.8) / pronte.length), {});
      if (id) {
        await ascolto(id, 'importa');
        fatte++;
      } else cErano++;
    } catch (errore) {
      guaste.push(`«${scheda.titolo}» (${errore.message})`);
    }
    barra.value = (i + 1) / pronte.length;
  }
  importa = false;
  barra.hidden = true;
  stato.textContent = [
    fatte ? (fatte === 1 ? 'Una canzone è online.' : `${fatte} canzoni sono online.`) : '',
    cErano ? (cErano === 1 ? 'Una c\'era già.' : `${cErano} c'erano già.`) : '',
    guaste.length ? `Non sono passate: ${guaste.join(', ')}. Riprova con la stessa cartella: quelle già online non si ripetono.` : '',
  ].filter(Boolean).join(' ');
});

// --- Modifica ed eliminazione --------------------------------------------------------------

async function apriModifica(id) {
  const c = canzoni.find((x) => x.id === id);
  if (!c) return;
  const d = $('#modifica');
  const campi = campiCanzone({ ...c, copertina: c.copertina && suo(id, c.copertina) });
  const { onda } = await fai('onda', { id }).catch(() => ({ onda: [] }));
  const pezzo = sceltaPezzo({ audio: suo(id, 'intera'), onda, durata: c.durata, lunghezza: c.lunghezza, inizio: c.inizio });
  const errore = crea('p', { classe: 'errore', role: 'alert' });
  const invia = crea('button', { type: 'submit', classe: 'bottone' }, 'Salva le modifiche');
  const tracce = c.stato === 'pronta' ? crea('fieldset', {}, crea('legend', {}, 'Le cinque tracce'), crea('small', {}, 'Tocca una traccia per ascoltarla da sola. Se sposti il pezzo vengono rifatte.'),
    crea('div', { classe: 'tracce' }, c.tracce.map((t, i) => {
      const b = crea('button', { type: 'button', stile: { '--c': colore(i) } }, icona('suona'), nomeTraccia(t));
      b.addEventListener('click', () => {
        if (b.dataset.suona) return ferma();
        ascolta(suo(id, i + 1), 0, () => {
          delete b.dataset.suona;
          b.firstChild.replaceWith(icona('suona'));
        });
        b.dataset.suona = 1;
        b.firstChild.replaceWith(icona('ferma'));
      });
      return b;
    }))) : null;
  d.replaceChildren(
    crea('h2', { id: 'titolo-modifica' }, 'Modifica canzone'),
    crea('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        errore.textContent = '';
        invia.disabled = true;
        try {
          await fai('modifica', { ...campi.valori(), id, inizio: pezzo.inizio() });
          d.close();
        } catch (x) {
          errore.textContent = x.message;
          invia.disabled = false;
        }
      },
    }, pezzo.nodo, tracce, ...campi.nodi, errore,
    crea('div', { classe: 'azioni' }, invia, crea('button', { type: 'button', classe: 'bottone chiaro', onclick: () => d.close() }, 'Annulla'))),
  );
  d.showModal();
}
$('#modifica').addEventListener('close', ferma);

function elimina(c) {
  chiediConferma(`Eliminare «${c.titolo}»?`, 'Sparisce dal gioco insieme alle sue tracce. Il file che avevi caricato tu resta dov\'è.', 'Elimina', () => fai('elimina', { id: c.id }));
}

function chiediConferma(titolo, testo, etichetta, azione, rinuncia = 'Annulla') {
  const d = $('#conferma');
  const errore = crea('p', { classe: 'errore', role: 'alert' });
  d.replaceChildren(
    crea('h2', { id: 'titolo-conferma' }, titolo),
    crea('p', {}, testo),
    errore,
    crea('div', { classe: 'azioni' },
      crea('button', {
        type: 'button', classe: 'bottone pericolo',
        onclick: async () => {
          try {
            await azione();
            d.close();
          } catch (x) {
            errore.textContent = x.message;
          }
        },
      }, etichetta),
      crea('button', { type: 'button', classe: 'bottone chiaro', onclick: () => d.close() }, rinuncia)),
  );
  d.showModal();
}
