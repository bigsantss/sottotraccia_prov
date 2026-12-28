// Maxischermo: mostra lo stato che arriva dal gioco e fa suonare la musica.

import { conLeFrecce, TV } from './tv.js';
import { $, chiedi, collega, crea, disegnaQr, elencoNomi, file, icona, logo, migliaia, minuti, qui, ricordi, ritratto, volto } from '../comune/comune.js';
import qrcode from '../comune/qrcode.js';
import { Lettore, picchi } from './lettore.js';

const TRACCE = 5;
const COLONNE = 240;
const colore = (i) => `var(--t${i + 1})`;

const palco = $('#palco');
let stato = null;
let lettore = null; // nasce al primo clic: prima il browser non permette di suonare
let vista = { chiave: null, traccia: -1, picchi: [] };
let spostando = null; // da 0 a 1 mentre si trascina

$('#vecchio').remove();
if (TV) document.documentElement.classList.add('tv');

// --- Entrare -------------------------------------------------------------------------------

// Lo schermo si riconosce da un gettone, che riceve la prima volta in cambio della password.
const finestra = Math.random().toString(36).slice(2, 10);
let gettone = ricordi.leggi('schermo');
let pass = null;
let apertura = 0;
let sito = location.origin; // l'indirizzo da mettere nei codici

async function apri(altro = {}) {
  const mia = ++apertura;
  let codice = altro.codice;
  const finoA = Date.now() + 15 * 60_000;
  for (let guasti = 0; mia === apertura; ) {
    let r;
    try {
      r = await chiedi({ f: 'apri', gettone, ...altro, codice }, { pazienza: 34_000 });
      if (r.errore) throw Object.assign(new Error(r.errore), { suo: true });
      guasti = 0;
    } catch (errore) {
      if (++guasti > 1) mostraAvviso(errore.suo ? errore.message : 'Internet non risponde: riparto da solo appena torna.');
      await new Promise((x) => setTimeout(x, Math.min(6000, 700 * 2 ** guasti)));
      continue;
    }
    if (mia !== apertura) return;
    const [m] = r.m ?? [];
    if (m) nascondiAvviso();
    if (m?.casa) sito = m.casa;
    if (m?.tipo === 'aperto') {
      ({ gettone, pass } = m);
      qui.stanza = m.stanza;
      ricordi.scrivi('schermo', gettone);
      $('#accendi').title = m.fase === 'lobby' ? 'Apri la lobby' : 'Riprendi la partita';
      $('#accendi').setAttribute('aria-label', $('#accendi').title);
      serve(null);
      if (lettore) entra();
      return;
    }
    if (m?.tipo === 'manca') return mostraMancanze(m.cose);
    if (m?.tipo === 'errore') return mostraAvviso(m.testo, 'Riprova', () => apri());
    if (m?.tipo === 'chiuso') {
      codice = m.codice;
      altro = {};
      mostraSerratura(codice, m.errore);
    }
    // Uno schermo dimenticato qui non deve continuare a chiedere per sempre.
    if (Date.now() > finoA) return mostraAvviso('Il codice è scaduto.', 'Mostrane un altro', () => apri());
  }
}

function serve(cosa) {
  $('#sipario').dataset.serve = cosa ?? '';
  $('.avvio').hidden = !!cosa;
  $('#serratura').hidden = cosa !== 'serratura';
  $('#mancanze').hidden = cosa !== 'mancanze';
  $('#accendi').hidden = false;
  componiInsegna();
  if (TV && !cosa && !lettore) $('#accendi').focus(); // dal telecomando basta premere OK
}

function mostraSerratura(codice, errore = '') {
  if ($('#sipario').dataset.serve !== 'serratura') serve('serratura');
  $('#serratura').dataset.codice = codice;
  $('#qr-serratura').replaceChildren(disegnaQr(qrcode, `${sito}/sblocca?${codice}`));
  $('#errore-password').textContent = errore;
}
$('#serratura form').addEventListener('submit', (e) => {
  e.preventDefault();
  const password = $('#password').value;
  if (!password.trim()) return $('#password').focus();
  $('#password').value = '';
  $('#errore-password').textContent = '';
  apri({ password, codice: $('#serratura').dataset.codice });
});

function mostraMancanze(cose) {
  serve('mancanze');
  $('#mancanze ul').replaceChildren(...cose.map((c) => crea('li', {}, c)));
}

const gioco = collega('schermo', {
  chi: () => ({ gettone, pass, stanza: qui.stanza, finestra }),
  calma,
  messaggio(m) {
    if (m.tipo === 'stato') applica(m.stato);
    if (m.tipo === 'errore') mostraAvviso(m.testo, 'Ho capito', nascondiAvviso);
    if (m.tipo === 'chiusa') {
      // La stanza è scaduta: se ne apre una nuova.
      gioco.ferma();
      gioco.dimentica();
      apri();
    }
    if (m.tipo === 'altrove') {
      lettore?.zitto();
      vista = { chiave: null, traccia: -1, picchi: [] };
      mostraAvviso('Il maxischermo è aperto in un\'altra finestra.', 'Usa questa', () => gioco.manda('suona'));
    }
  },
  aperto() {
    clearTimeout(gioco.spento);
    nascondiAvviso();
  },
  chiuso() {
    clearTimeout(gioco.spento);
    gioco.spento = setTimeout(() => {
      lettore?.ferma();
      mostraAvviso('Internet non risponde: riparto da solo appena torna.');
    }, 2500);
  },
});
function entra() {
  gioco.manda('suona');
  gioco.parti();
}

// Una lobby vuota dimenticata accesa consuma per niente: dopo un po' si controlla più di rado, e
// dopo due ore si torna alla schermata iniziale.
let ultimaNovita = Date.now();
function calma() {
  if (stato?.fase !== 'lobby' || stato.giocatori.length) return 0;
  const ferma = Date.now() - ultimaNovita;
  if (ferma > 2 * 3600_000) location.reload();
  return ferma > 20 * 60_000 ? 5000 : 0;
}

// Una canzone inserita e non ancora pronta: se nessuno la sta preparando si dà il via.
let chiesto = 0;
function faiPreparare() {
  if (!stato?.daPreparare || Date.now() - chiesto < 15_000) return;
  chiesto = Date.now();
  chiedi({}, { dove: '/api/officina' }).catch(() => {});
}
setInterval(faiPreparare, 5000);

// --- Stato ---------------------------------------------------------------------------------

function applica(nuovo) {
  stato = nuovo;
  ultimaNovita = Date.now();
  nascondiAvviso();
  faiPreparare();
  if (!lettore) return;

  const faseDiPrima = palco.dataset.fase;
  if (nuovo.fase !== faseDiPrima) congeda(faseDiPrima);
  palco.dataset.fase = nuovo.fase;
  if (nuovo.turno) $('#numero').textContent = `Canzone ${nuovo.turno.numero} di ${nuovo.turno.totale}`;
  $('#regola').hidden = !nuovo.senzaIndizi;

  if (nuovo.fase === 'gioco') {
    seguiTurno(nuovo.turno);
    disegnaSala();
  } else if (nuovo.fase === 'rivelazione') {
    if (faseDiPrima !== 'rivelazione') svela();
  } else {
    lettore.zitto();
    vista = { chiave: null, traccia: -1, picchi: [] };
    pacchi.clear();
    if (nuovo.fase === 'lobby') disegnaLobby();
    // Le righe aspettano che la canzone svelata sia uscita di scena.
    if (nuovo.fase === 'classifica' && faseDiPrima !== 'classifica') disegnaClassifica(faseDiPrima === 'rivelazione' ? 1 : 0.4);
  }
  const b = $('#prosegui');
  b.textContent = nuovo.fase === 'gioco' ? 'Salta la traccia' : nuovo.svelata?.ultima ? 'Vai alla classifica' : 'Prossima canzone';
  b.disabled = nuovo.fase === 'gioco' && !!nuovo.turno.cambio;
  eseguiComandi(nuovo.musica);
}

// I comandi che l'host dà alla musica dal telefono arrivano numerati: si fanno solo quelli nuovi.
let ultimoComando = null;
function eseguiComandi(comandi) {
  const ultimo = comandi.length ? comandi[comandi.length - 1].n : 0;
  if (ultimoComando != null) for (const c of comandi) if (c.n > ultimoComando) comando(c.azione);
  ultimoComando = ultimo;
}

// La schermata vecchia resta un attimo in scena, tagliata in cinque strisce che scivolano via.
const PIANI = { lobby: '#lobby', rivelazione: '#svelata', classifica: '#classifica' };
function congeda(fase) {
  $('#strisce')?.remove();
  if (!PIANI[fase]) return;
  const strisce = crea('div', { id: 'strisce', 'aria-hidden': 'true' },
    Array.from({ length: TRACCE }, (_, i) => crea('div', { stile: { '--i': i } }, crea('div', {}, fotografa($(PIANI[fase]))))));
  // Dopo le schermate vere, che così restano le prime a rispondere ai loro nomi, e sotto le fasce.
  $('#fasce').before(strisce);
  strisce.lastChild.addEventListener('animationend', () => strisce.remove());
}

// Una copia pronta all'istante: le immagini clonate comparirebbero un attimo dopo, i disegni no.
function fotografa(piano) {
  const copia = piano.cloneNode(true);
  const vere = piano.querySelectorAll('img, canvas');
  copia.querySelectorAll('img, canvas').forEach((x, i) => {
    const vera = vere[i];
    const tela = crea('canvas', { classe: x.className, width: vera.naturalWidth || vera.width, height: vera.naturalHeight || vera.height });
    try {
      tela.getContext('2d').drawImage(vera, 0, 0, tela.width, tela.height);
      x.replaceWith(tela);
    } catch {
      // immagine non ancora arrivata: resta il clone
    }
  });
  return copia;
}

// --- Avvio ---------------------------------------------------------------------------------

$('#nome-gioco').append(logo());
const insegna = [logo('Sotto'), logo('traccia')];
$('#insegna').append(...insegna);
$('#accendi').append(icona('suona'));
$('#intero').append(icona('intero'));
$('#volume').prepend(icona('volume'));
for (const b of document.querySelectorAll('#trasporto button')) {
  b.append(icona(b.dataset.azione));
  b.addEventListener('click', () => comando(b.dataset.azione));
}

$('#accendi').addEventListener('click', async () => {
  if (lettore) return;
  lettore = new Lettore();
  lettore.volume(volume.valueAsNumber);
  $('#sipario').classList.add('acceso');
  if (TV && !aTutto()) schermoIntero();
  entra();
  tieniAcceso();
  await lettore.ctx.resume();
  requestAnimationFrame(fotogramma);
});

const volume = $('#volume input');
volume.value = ricordi.leggi('volume') ?? 0.85;
volume.addEventListener('input', () => {
  lettore?.volume(volume.valueAsNumber);
  ricordi.scrivi('volume', volume.value);
});

// Il computer non deve andare a dormire nel mezzo della serata.
async function tieniAcceso() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    // Non è permesso: pazienza.
  }
}
document.addEventListener('visibilitychange', () => !document.hidden && lettore && tieniAcceso());

// I browser vecchi hanno gli stessi comandi con un altro nome.
const aTutto = () => document.fullscreenElement ?? document.webkitFullscreenElement;
function schermoIntero() {
  const [chi, come] = aTutto() ? [document, ['exitFullscreen', 'webkitExitFullscreen']] : [document.documentElement, ['requestFullscreen', 'webkitRequestFullscreen']];
  try {
    chi[come.find((x) => chi[x])]?.()?.catch?.(() => {});
  } catch {
    // Non è permesso: pazienza.
  }
}
$('#intero').addEventListener('click', schermoIntero);

$('#prosegui').addEventListener('click', () => gioco.manda(stato.fase === 'gioco' ? 'salta' : 'prossima'));
$('#termina').addEventListener('click', () =>
  mostraAvviso('Terminare la partita? I punti si azzerano e si torna tutti in lobby.', 'Termina la partita', () => {
    nascondiAvviso();
    gioco.manda('lobby');
  }, 'Continua a giocare'),
);

function mostraAvviso(testo, bottone, azione, annulla) {
  const a = $('#avviso');
  a.replaceChildren(crea('p', {}, testo));
  if (bottone) a.append(crea('button', { type: 'button', onclick: azione }, bottone));
  if (annulla) a.append(crea('button', { type: 'button', onclick: nascondiAvviso, classe: 'secondario' }, annulla));
  a.hidden = false;
  a.querySelector('button')?.focus();
}
function nascondiAvviso() {
  $('#avviso').hidden = true;
}

// --- Musica --------------------------------------------------------------------------------

function comando(azione) {
  if (!lettore || !['gioco', 'rivelazione'].includes(stato?.fase)) return;
  if (azione === 'dacapo') lettore.vai(0);
  if (azione === 'indietro') lettore.vai(lettore.tempo - 5);
  if (azione === 'avanti') lettore.vai(lettore.tempo + 5);
  if (azione === 'suona') lettore.inCorso ? lettore.ferma() : lettore.suona();
  segnalaPausa();
}

let inPausa = null;
function segnalaPausa() {
  const ora = !lettore.inCorso;
  if (ora !== inPausa) {
    inPausa = ora;
    gioco.manda('riproduzione', { inPausa: ora });
    const b = $('#trasporto [data-azione="suona"]');
    b.replaceChildren(icona(ora ? 'suona' : 'ferma'));
    b.title = `${ora ? 'Suona' : 'Pausa'} (barra spaziatrice)`;
    b.setAttribute('aria-label', ora ? 'Suona' : 'Pausa');
  }
}

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  // Il volume si regola con destra e sinistra, il resto delle frecce porta altrove.
  const nelVolume = e.target === volume && /Left|Right/.test(e.key);
  if (TV && !nelVolume && e.target.id !== 'password' && conLeFrecce(e.key)) return e.preventDefault();
  if (e.target.matches('input')) return;
  const azione = { ' ': 'suona', ArrowLeft: 'indietro', ArrowRight: 'avanti', Home: 'dacapo' }[e.key];
  if (azione && !e.target.matches('button, a')) {
    e.preventDefault();
    comando(azione);
  }
  if (e.key === 'f' || e.key === 'F') schermoIntero();
});

// Ogni fascia è anche la barra di scorrimento: si clicca o si trascina dove si vuole.
function rendiScorribile(zona) {
  const quota = (e) => {
    const r = zona.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  zona.addEventListener('pointerdown', (e) => {
    if (!lettore?.voci.length || e.button) return;
    zona.setPointerCapture(e.pointerId);
    spostando = quota(e);
  });
  zona.addEventListener('pointermove', (e) => {
    if (spostando != null && zona.hasPointerCapture(e.pointerId)) spostando = quota(e);
  });
  const lascia = (e) => {
    if (spostando == null) return;
    if (e.type === 'pointerup') lettore.vai(spostando * lettore.durata);
    spostando = null;
  };
  zona.addEventListener('pointerup', lascia);
  zona.addEventListener('pointercancel', lascia);
}
rendiScorribile($('#fasce'));
rendiScorribile($('#linea'));

// --- Le fasce ------------------------------------------------------------------------------

const testina = $('#testina');
const fasce = Array.from({ length: TRACCE }, (_, i) => {
  const base = crea('canvas');
  const sopra = crea('canvas');
  const passata = crea('div', { classe: 'passata' }, sopra);
  const nome = crea('b');
  const dettaglio = crea('small');
  const indizio = crea('p', { classe: 'indizio' });
  const nodo = crea('div', { classe: 'fascia', stile: { '--i': i, '--c': colore(i) } },
    crea('div', { classe: 'colore' }), crea('div', { classe: 'onda' }, base), passata,
    crea('p', { classe: 'attesa' }, `Traccia ${i + 1}`), crea('p', { classe: 'nome' }, nome, dettaglio), indizio);
  testina.before(nodo);
  return { nodo, base, sopra, passata, nome, dettaglio, indizio, stretta: 60, larga: 150 };
});

// Le cinque tracce arrivano in un file solo. Quelle della canzone dopo si scaricano già mentre si
// guarda quella appena svelata, così la musica parte subito.
const pacchi = new Map();
function pacco(chiave) {
  if (!pacchi.has(chiave)) {
    const arrivo = fetch(file('tracce', { s: qui.stanza, t: chiave })).then(async (r) => {
      if (!r.ok) throw new Error(`Audio non trovato (${r.status})`);
      const pesi = r.headers.get('X-Pesi').split(',').map(Number);
      const tutto = await r.arrayBuffer();
      let da = 0;
      return pesi.map((n) => tutto.slice(da, (da += n)));
    });
    arrivo.catch(() => pacchi.delete(chiave));
    pacchi.set(chiave, arrivo);
  }
  return pacchi.get(chiave);
}
const inFila = async (cose, fai) => {
  const fatte = [];
  for (const x of cose) fatte.push(await fai(x)); // una alla volta: su una TV la memoria è poca
  return fatte;
};

async function seguiTurno(t) {
  if (vista.chiave !== t.chiave) {
    vista = { chiave: t.chiave, traccia: -1, picchi: [] };
    const { chiave } = vista;
    for (const f of fasce) f.nodo.classList.remove('accesa', 'arriva');
    $('#fasce').classList.add('muta');
    lettore.zitto();
    originale = null;
    try {
      // La musica parte quando le fasce hanno finito di coprire lo schermo.
      const [buffer] = await Promise.all([
        pacco(chiave).then((tracce) => inFila(tracce, (x) => lettore.decodifica(x))),
        new Promise((r) => setTimeout(r, 1150)),
      ]);
      pacchi.delete(chiave);
      if (vista.chiave !== chiave) return;
      lettore.carica(buffer);
      vista.picchi = buffer.map((b) => picchi(b, COLONNE));
      disegnaOnde();
      vista.pronta = true;
    } catch (errore) {
      console.error(errore);
      if (vista.chiave !== chiave) return;
      vista.chiave = null;
      return mostraAvviso('Non riesco a far partire questa canzone.', 'Riprova', () => applica(stato));
    }
    if (stato.fase !== 'gioco') return;
    t = stato.turno;
    if (!lettore.acceso) await lettore.ctx.resume();
  }
  if (!vista.pronta) return;

  if (vista.traccia !== t.traccia) {
    vista.traccia = t.traccia;
    t.tracce.forEach((traccia, i) => scrivi(fasce[i], traccia, t.indizi.find((x) => x.traccia === i)?.testo ?? ''));
    $('#fasce').classList.remove('muta');
    // Si riascolta dall'inizio con lo strumento in più.
    lettore.accendi(t.traccia + 1, t.livelli[t.traccia]);
    lettore.suona(0);
    segnalaPausa();
  }
  fasce.forEach((f, i) => f.nodo.classList.toggle('arriva', t.cambio === 'traccia' && i === t.traccia + 1));
  lettore.sussurra(!!t.cambio);
  if (t.cambio === 'rivelazione') scaricaOriginale(t.chiave);
}

// La canzone vera, dal punto del pezzo in poi. Si scarica appena si sa che sta per essere svelata.
let originale = null;
function scaricaOriginale(chiave) {
  if (originale?.chiave !== chiave) {
    const arrivo = fetch(file('svelata', { s: qui.stanza, t: chiave })).then(async (r) => {
      if (!r.ok) throw new Error(`Audio non trovato (${r.status})`);
      return lettore.decodifica(await r.arrayBuffer());
    });
    originale = { chiave, arrivo };
    arrivo.catch(() => originale?.chiave === chiave && (originale = null));
  }
  return originale.arrivo;
}

function scrivi(f, { nome, dettaglio }, indizio) {
  if (f.nodo.classList.contains('accesa') && f.nome.textContent === nome) return;
  f.nome.textContent = nome;
  f.dettaglio.textContent = dettaglio ?? '';
  f.indizio.replaceChildren(...(indizio ? [crea('span', {}, 'Indizio: '), indizio] : []));
  misuraNome(f);
  f.nodo.classList.remove('arriva');
  f.nodo.classList.add('accesa');
}

const u = () => Math.min(innerWidth / 100, innerHeight / 56.25);
const misuraSchermo = () => document.documentElement.style.setProperty('--u', `${u()}px`);
misuraSchermo();

// Quanto si può allargare il nome dello strumento senza finire addosso all'indizio.
function misuraNome(f) {
  const spazio = (f.indizio.textContent ? 44 : 62) * u();
  f.larga = allarga(f.nome, spazio);
  f.stretta = Math.max(50, f.larga * 0.55);
  let corpo = 2.1;
  const stringi = () => (f.indizio.style.fontSize = `calc(${corpo} * var(--u))`);
  stringi();
  while (corpo > 1.2 && f.indizio.scrollHeight > f.indizio.clientHeight + 1) {
    corpo -= 0.1;
    stringi();
  }
}

// Trova la larghezza del carattere (da 50 a 150) che fa stare il testo nello spazio dato.
function allarga(nodo, spazio, minima = 50, massima = 150) {
  const prova = (w) => {
    nodo.style.fontStretch = `${w}%`;
    // scrollWidth: un nome già tagliato con i puntini occupa meno di quanto vorrebbe.
    return Math.max(nodo.getBoundingClientRect().width, nodo.scrollWidth);
  };
  if (prova(massima) <= spazio) return massima;
  let a = minima;
  let b = massima;
  while (b - a > 1) {
    const m = (a + b) / 2;
    if (prova(m) <= spazio) a = m;
    else b = m;
  }
  prova(a);
  return a;
}

function disegnaOnde() {
  const { width, height } = $('#fasce .fascia').getBoundingClientRect();
  const dpr = Math.min(2, devicePixelRatio);
  fasce.forEach((f, i) => {
    const v = vista.picchi[i];
    if (!v) return;
    for (const [tela, forza] of [[f.base, 0.17], [f.sopra, 0.42]]) {
      tela.width = Math.round(width * dpr);
      tela.height = Math.round(height * dpr);
      const c = tela.getContext('2d');
      c.fillStyle = `rgba(7, 38, 31, ${forza})`;
      const passo = tela.width / COLONNE;
      for (let k = 0; k < COLONNE; k++) {
        const h = Math.max(2 * dpr, v[k] * tela.height * 0.92);
        c.fillRect(k * passo + passo * 0.17, (tela.height - h) / 2, passo * 0.66, h);
      }
    }
  });
}

// I nomi degli strumenti si allargano con la musica: su una TV lenta si aggiornano meno spesso.
let ultimoFotogramma = 0;
let fatica = 16;
let conta = 0;

let ultimoTempo = '';
function fotogramma(adesso) {
  requestAnimationFrame(fotogramma);
  if (!['gioco', 'rivelazione'].includes(stato?.fase)) return void (ultimoFotogramma = 0);
  if (ultimoFotogramma && adesso - ultimoFotogramma < 500) fatica += (adesso - ultimoFotogramma - fatica) * 0.05;
  ultimoFotogramma = adesso;
  const anima = ++conta % (fatica > 60 ? 6 : fatica > 30 ? 3 : 1) === 0;
  const lunga = lettore.durata || 1;
  const p = spostando ?? lettore.tempo / lunga;
  if (stato.fase === 'gioco') {
    if (!vista.pronta) return;
    testina.style.transform = `translateX(${p * innerWidth}px)`;
    for (let i = 0; i <= vista.traccia; i++) {
      const f = fasce[i];
      f.passata.style.transform = `translateX(${(p - 1) * 100}%)`;
      f.sopra.style.transform = `translateX(${(1 - p) * 100}%)`;
      if (anima) f.nome.style.fontStretch = `${(f.stretta + (f.larga - f.stretta) * lettore.misura(i)).toFixed(1)}%`;
    }
  } else {
    $('#linea').style.setProperty('--p', p);
  }
  const testo = `${minuti(p * lunga)} / ${minuti(lunga)}`;
  if (testo !== ultimoTempo) {
    ultimoTempo = testo;
    $('#tempo').textContent = testo;
    for (const s of [testina, $('#linea')]) {
      s.setAttribute('aria-valuemax', Math.round(lunga));
      s.setAttribute('aria-valuenow', Math.round(p * lunga));
      s.setAttribute('aria-valuetext', testo);
    }
  }
}

addEventListener('resize', () => {
  misuraSchermo();
  componiInsegna();
  misuraSala();
  if (vista.pronta && stato.fase === 'gioco') {
    disegnaOnde();
    fasce.slice(0, vista.traccia + 1).forEach(misuraNome);
  }
  if (stato?.fase === 'rivelazione') adattaScheda();
  if (stato?.fase === 'lobby' && lettore) disegnaLobby();
});

// --- Chi ha risposto -----------------------------------------------------------------------

// Di più in fila non ci stanno: se siete in tanti il decimo posto conta quelli che restano.
const POSTI = 10;
const inSala = new Map();
const resto = crea('li', { classe: 'resto', hidden: true }, crea('div', { classe: 'tondo' }, crea('b')));
$('#sala ul').append(resto);

// Quanto spazio tocca a ognuno, e quanto grandi vengono il ritratto e il nome.
function misuraSala() {
  const lista = $('#sala ul');
  const n = Number(lista.style.getPropertyValue('--n')) || 1;
  const posto = Math.min($('#sala').clientWidth / n, 9 * u());
  const lato = Math.min(posto - 1.2 * u(), 4.4 * u());
  lista.style.setProperty('--posto', `${posto}px`);
  lista.style.setProperty('--lato', `${lato}px`);
  lista.style.setProperty('--nomino', `${Math.max(1.05 * u(), Math.min(lato * 0.34, 1.4 * u()))}px`);
}

// Il gioco manda i giocatori già in ordine: qui a ognuno si dice solo il suo posto, e ci scivola.
function disegnaSala() {
  const { giocatori, turno } = stato;
  const lista = $('#sala ul');
  const inVista = giocatori.length < POSTI ? giocatori.length : POSTI - 1;
  // A canzone nuova la fila ricompare già in ordine.
  const nuova = lista.dataset.turno !== turno.chiave;
  lista.dataset.turno = turno.chiave;
  lista.classList.toggle('subito', nuova);
  lista.style.setProperty('--n', Math.min(giocatori.length, POSTI));
  misuraSala();
  for (const [id, nodo] of inSala) {
    if (!giocatori.some((g) => g.id === id)) {
      nodo.remove();
      inSala.delete(id);
    }
  }
  const COSA = { indovinata: 'l\'ha indovinata', risposto: 'ha risposto', passato: 'ha passato', pensa: 'sta pensando', aspetta: 'gioca dalla prossima canzone' };
  giocatori.forEach((g, i) => {
    let nodo = inSala.get(g.id);
    if (!nodo) {
      nodo = crea('li', {}, crea('div', { classe: 'tondo' }, ritratto(g)), crea('span', {}, g.nome));
      inSala.set(g.id, nodo);
      resto.before(nodo);
    }
    const foto = volto(g);
    const img = $('.ritratto', nodo);
    if (img.getAttribute('src') !== foto) img.src = foto;
    nodo.style.setProperty('--i', Math.min(i, POSTI - 1));
    nodo.classList.toggle('dietro', i >= inVista);
    nodo.dataset.collegato = g.collegato;
    nodo.title = `${g.nome} ${COSA[g.stato]}${g.collegato ? '' : ', ma il telefono è scollegato'}`;
    if (nodo.dataset.stato !== g.stato) {
      nodo.dataset.stato = g.stato;
      $('.segno', nodo)?.remove();
      if (g.stato === 'indovinata') {
        const segno = icona('giusto');
        segno.setAttribute('class', 'segno');
        $('.tondo', nodo).append(segno);
      }
    }
  });
  const dietro = giocatori.slice(inVista);
  resto.hidden = !dietro.length;
  resto.style.setProperty('--i', POSTI - 1);
  $('b', resto).textContent = `+${dietro.length}`;
  resto.title = dietro.map((g) => `${g.nome} ${COSA[g.stato]}`).join('\n');
  // Il contorno anche a lui, ma solo quando hanno risposto tutti quelli che conta.
  resto.dataset.stato = dietro.every((g) => ['indovinata', 'risposto', 'passato'].includes(g.stato)) ? 'risposto' : 'pensa';
  if (nuova) {
    lista.getBoundingClientRect(); // il browser mette tutti a posto prima di riaccendere il movimento
    lista.classList.remove('subito');
  }
}

// --- Lobby ---------------------------------------------------------------------------------

const inLobby = new Map();

function disegnaLobby() {
  const { giocatori, massimo, impedimento, quante, senzaIndizi } = stato;

  const link = `${sito}/gioca?s=${qui.stanza}`;
  if ($('#qr').dataset.link !== link) {
    $('#qr').dataset.link = link;
    $('#qr').replaceChildren(disegnaQr(qrcode, link));
    const [dove, codice] = document.querySelectorAll('#a-mano strong');
    dove.textContent = `${sito.replace(/^https?:\/\//, '')}/gioca`;
    codice.textContent = qui.stanza;
  }
  disegnaCanzoni(`${sito}/canzoni?k=${stato.chiaveCanzoni}`);

  const n = giocatori.length;
  const [colonne, righe, corpo] = n <= 5 ? [1, 5, 3.4] : n <= 10 ? [2, 5, 2.35] : [2, 8, 2.1];
  const lista = $('#giocatori');
  lista.style.setProperty('--colonne', colonne);
  lista.style.setProperty('--righe', righe);
  lista.style.setProperty('--corpo', corpo);
  // Il ritratto riempie la riga in altezza.
  const riga = (lista.clientHeight - (righe - 1) * 0.5 * u()) / righe;
  lista.style.setProperty('--tondo', `${Math.min(6.6 * u(), Math.min(riga, 9 * u()) - 1.2 * u())}px`);
  lista.classList.toggle('fitta', colonne > 1);
  lista.classList.toggle('bassa', righe > 5); // nella riga non c'è posto per due scritte, una sotto l'altra
  for (const [id, nodo] of inLobby) {
    if (!giocatori.some((g) => g.id === id)) {
      nodo.remove();
      inLobby.delete(id);
    }
  }
  giocatori.forEach((g, i) => {
    let nodo = inLobby.get(g.id);
    if (!nodo) {
      nodo = crea('li', {}, ritratto(g), crea('div', {}, crea('b', {}, g.nome)));
      inLobby.set(g.id, nodo);
    }
    if (lista.children[i] !== nodo) lista.insertBefore(nodo, lista.children[i] ?? null);
    const foto = volto(g);
    if (nodo.firstChild.getAttribute('src') !== foto) nodo.firstChild.src = foto;
    nodo.dataset.capo = g.capo;
    nodo.dataset.collegato = g.collegato;
    nodo.querySelector('span')?.remove();
    if (g.capo) nodo.lastChild.append(crea('span', {}, 'Host'));
    const nome = nodo.querySelector('b');
    allarga(nome, nome.parentElement.clientWidth - (!g.capo ? 0 : colonne === 1 ? 4.6 * u() : righe > 5 ? 4 * u() : 0), 50, 88);
  });
  $('#conta').textContent = n ? `In lobby: ${n} di ${massimo}` : 'In lobby';
  $('#vuota').hidden = n > 0;

  const capo = giocatori.find((g) => g.capo);
  $('#fondo-lobby').classList.toggle('ferma', !!impedimento);
  $('#stato-lobby').textContent =
    impedimento ??
    (capo
      ? `Si gioca con ${quante} canzoni${senzaIndizi ? ', senza indizi' : ''}. ${capo.nome} avvia la partita dal suo telefono.`
      : 'L\'host sceglierà quante canzoni giocare e avvierà la partita dal telefono.');
}

// Il codice per inserire le canzoni: finché qualcuno è dentro resta bloccato.
function disegnaCanzoni(link) {
  const libero = stato.piattaforma === 'libero';
  const muto = stato.piattaforma === 'muto';
  const zona = $('#canzoni');
  const qr = $('#qr-canzoni');
  if (qr.dataset.link !== link) {
    qr.dataset.link = link;
    // È piccolo: con meno ripetizioni i quadretti restano grandi, e su uno schermo non si rovina.
    qr.replaceChildren(disegnaQr(qrcode, link, 'L'), icona('lucchetto'));
  }
  qr.setAttribute('role', 'img');
  qr.setAttribute('aria-label', libero ? 'Codice QR per inserire le canzoni' : 'Codice bloccato');
  zona.classList.toggle('bloccata', !libero);
  $('h2', zona).textContent = libero ? 'Inquadra questo codice' : 'Qualcuno sta già inserendo le canzoni!';
  $('p', zona).hidden = !libero;
  $('#sblocca').hidden = !muto; // solo se il telefono di chi è dentro non dà più segni di vita
}
$('#sblocca').addEventListener('click', () => gioco.manda('sblocca'));

// --- La canzone svelata --------------------------------------------------------------------

function svela() {
  const { svelata, turno } = stato;
  $('#titolo').textContent = svelata.titolo;
  $('#artista').textContent = svelata.artista;
  const ripiego = () => $('#copertina').replaceChildren(copertinaDisegnata(svelata.titolo));
  if (svelata.copertina) {
    const img = crea('img', { src: file('copertina', { s: qui.stanza, t: turno.chiave }), alt: `Copertina di ${svelata.titolo}`, onerror: ripiego });
    $('#copertina').replaceChildren(img);
  } else ripiego();

  const chi = $('#chi');
  chi.replaceChildren();
  if (svelata.indovinata.length) {
    chi.append(
      crea('p', {}, 'Chi l\'ha indovinata, in ordine:'),
      crea('ol', {}, svelata.indovinata.map((g) =>
        crea('li', {}, ritratto(g), g.nome, crea('span', { stile: { '--c': colore(g.traccia) } }, turno.tracce[g.traccia].nome)))),
    );
  }
  const mancata = svelata.mancata.map((g) => g.nome);
  if (!svelata.indovinata.length) chi.append(crea('p', {}, 'Nessuno l\'ha indovinata.'));
  else if (mancata.length) chi.append(crea('p', {}, `${mancata.length > 1 ? 'Non l\'hanno' : 'Non l\'ha'} indovinata: ${elencoNomi(mancata)}.`));

  adattaScheda();
  spostando = null;
  // La traccia resta sotto finché l'originale non è pronta.
  scaricaOriginale(turno.chiave).then((buffer) => {
    if (stato.fase !== 'rivelazione' || stato.turno.chiave !== turno.chiave) return;
    originale = null;
    lettore.carica([buffer]);
    lettore.accendi(1, svelata.livello, 0.06);
    lettore.suona(0);
    segnalaPausa();
  }, (errore) => {
    console.error(errore);
    if (stato.fase === 'rivelazione') lettore.zitto();
  });
  if (turno.dopo) pacco(turno.dopo).catch(() => {});
}

// Con tanti giocatori o un titolo lungo si stringe quello che serve, finché ci sta tutto.
function adattaScheda() {
  const zona = $('#svelata');
  for (const [altezza, fitta] of [[21, false], [21, true], [15, true], [10, true], [6, true]]) {
    $('#chi').classList.toggle('fitta', fitta);
    adattaTitolo(altezza);
    if ($('.scheda').offsetHeight <= zona.clientHeight) return;
  }
}

// Il titolo più grande che ci sta, allargando il carattere fino a riempire la riga.
function adattaTitolo(altezza) {
  const t = $('#titolo');
  const spazioV = altezza * u();
  const spazioO = t.parentElement.clientWidth;
  for (let corpo = 11; corpo >= 3; corpo -= 0.5) {
    t.style.fontSize = `calc(${corpo} * var(--u))`;
    for (const w of [150, 125, 100, 80, 65]) {
      t.style.fontStretch = `${w}%`;
      if (t.scrollWidth <= spazioO + 1 && t.offsetHeight <= spazioV && !parolaSpezzata(t, spazioO)) return;
    }
  }
}
function parolaSpezzata(t, spazio) {
  const prova = crea('span', { stile: { position: 'absolute', visibility: 'hidden', 'white-space': 'nowrap' } });
  t.append(prova);
  const troppo = t.firstChild.textContent.split(/\s+/).some((p) => {
    prova.textContent = p;
    return prova.offsetWidth > spazio;
  });
  prova.remove();
  return troppo;
}

// Senza copertina si disegna quella delle sue cinque tracce.
function copertinaDisegnata(titolo) {
  const tela = crea('canvas', { width: 800, height: 800, 'aria-hidden': 'true' });
  const c = tela.getContext('2d');
  const stile = getComputedStyle(document.documentElement);
  let seme = [...titolo].reduce((a, x) => (a * 31 + x.codePointAt(0)) >>> 0, 7);
  for (let i = 0; i < TRACCE; i++) {
    c.fillStyle = i === 4 ? '#fff8e8' : stile.getPropertyValue(`--t${i + 1}`);
    c.fillRect(0, i * 160, 800, 160);
    c.fillStyle = '#07261f';
    const v = vista.picchi[i];
    for (let k = 0; k < 40; k++) {
      seme = (seme * 1103515245 + 12345) >>> 0;
      const forza = v ? v[Math.floor((k * COLONNE) / 40)] : 0.15 + 0.85 * ((seme >>> 16) / 65536);
      const h = Math.max(6, forza * 140);
      c.fillRect(k * 20 + 4, i * 160 + 80 - h / 2, 12, h);
    }
  }
  return tela;
}

// --- Classifica ----------------------------------------------------------------------------

function disegnaClassifica(attesa) {
  const righe = stato.classifica;
  const n = righe.length;
  const alta = Math.min(9.5, 37.5 / Math.max(1, n));
  const massimo = Math.max(1, ...righe.map((r) => r.punti));
  const passo = Math.min(0.55, 5 / Math.max(1, n));
  const lista = $('#classifica ol');
  lista.style.setProperty('--corpo', (alta * 0.52).toFixed(2));
  lista.style.setProperty('--tondo', `${(alta - 0.8) * 0.84 * u()}px`);
  lista.replaceChildren(
    // Si scopre dall'ultimo al primo.
    ...righe.map((r, i) =>
      crea('li', {
        classe: r.posto <= TRACCE && r.punti > 0 ? 'colorata' : '',
        stile: {
          '--dopo': attesa + (n - 1 - i) * passo + (i === 0 && n > 1 ? 0.5 : 0),
          ...(r.posto <= TRACCE ? { '--c': colore(r.posto - 1) } : { '--c': 'var(--panna-18)' }),
        },
      },
      crea('b', { classe: 'posto', stile: { 'font-stretch': `${[150, 125, 110][r.posto - 1] ?? 90}%` } }, `${r.posto}º`),
      ritratto(r),
      crea('b', { classe: 'chi', stile: { 'font-stretch': `${[150, 125, 110][r.posto - 1] ?? 90}%` } }, r.nome),
      crea('span', { classe: 'punti' }, `${migliaia(r.punti)} punti`))),
  );
  // La striscia parte sempre da dopo il nome, così si legge anche con pochi punti.
  righe.forEach((r, i) => {
    const nodo = lista.children[i];
    const nome = nodo.querySelector('.chi');
    const fineNome = (nome.offsetLeft + nome.offsetWidth + 2 * u()) / nodo.offsetWidth;
    nodo.style.setProperty('--quota', r.punti ? fineNome + (1 - fineNome) * (r.punti / massimo) : 0);
  });
  $('#classifica .torna')?.remove();
  $('#classifica').append(crea('button', { type: 'button', classe: 'torna', onclick: () => gioco.manda('lobby') }, 'Torna alla lobby'));
}

// --- Insegna -------------------------------------------------------------------------------

function componiInsegna() {
  for (const l of insegna) allarga(l, 91.5 * u());
}
document.fonts.load('900 100px Anybody').then(() => document.fonts.ready).then(componiInsegna);
apri();
