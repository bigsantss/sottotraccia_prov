// Pagina dei giocatori: entra, risponde, vede i propri punti. L'host ha qualche comando in più.

import { $, chiedi, collega, crea, file, icona, logo, migliaia, qui, riduciImmagine, ricordi, ritratto, tieniAcceso } from '../comune/comune.js';
import { coriandoli } from '../comune/coriandoli.js';
import { fondale, nastro } from '../comune/fondale.js';

const colore = (i) => `var(--t${i + 1})`;
let stato = null;
let foto = ricordi.leggi('foto');
let momento = ''; // canzone e traccia che si stanno mostrando
let gettone = ricordi.leggi('gettone'); // dice al gioco chi siamo, quando si rientra

// La stanza sta nel codice inquadrato. Chi ha scritto l'indirizzo a mano scrive anche quella.
qui.stanza = (new URLSearchParams(location.search).get('s') ?? ricordi.leggi('stanza') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
if (qui.stanza !== ricordi.leggi('stanza')) {
  gettone = null; // era di un'altra serata
  ricordi.scrivi('stanza', qui.stanza);
}

$('.nome-gioco').append(logo());
const sfondo = fondale($('#fondale'));
$('#fondale').classList.add('respira');
$('#nome').value = ricordi.leggi('nome') ?? '';
mostraFoto();

const gioco = collega('telefono', {
  chi: () => ({ stanza: qui.stanza, gettone }),
  // In secondo piano ci si fa vivi ogni tanto: basta per non risultare scollegati.
  calma: () => (document.hidden ? 12_000 : 0),
  aperto() {
    clearTimeout(gioco.spento);
    $('#scollegato').hidden = true;
  },
  chiuso() {
    clearTimeout(gioco.spento);
    gioco.spento = setTimeout(() => ($('#scollegato').hidden = false), 1200);
  },
  messaggio(m) {
    if (m.tipo === 'entrato') {
      ricordi.scrivi('gettone', (gettone = m.gettone));
      $('#errore').hidden = true;
      $('#entra .bottone[type=submit]').disabled = false;
      gioco.dimentica();
      gioco.parti();
    }
    if (m.tipo === 'stato') applica(m.stato);
    if (m.tipo === 'chiusa') {
      gioco.ferma();
      ricordi.scrivi('gettone', (gettone = null));
      chiediStanza(stato || qui.stanza ? 'Questo codice non vale: guarda quello sulla TV.' : '');
    }
    if (m.tipo === 'errore') errore(m.testo);
  },
});
if (qui.stanza && gettone) gioco.parti();
else if (qui.stanza) vista('ingresso');
else chiediStanza('');

function chiediStanza(perche) {
  stato = null;
  $('#cima').hidden = $('#telecomando').hidden = true;
  $('#campo-stanza').hidden = false;
  $('#stanza').value = '';
  $('#entra .bottone[type=submit]').disabled = false;
  if (perche) errore(perche);
  vista('ingresso');
}
$('#stanza').addEventListener('input', (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (e.target.value.length === 4) $('#nome').focus();
});

// Chi chiude la pagina risulta subito scollegato, senza aspettare che il silenzio lo dica.
addEventListener('pagehide', () => gettone && stato && stato.fase !== 'fuori' && gioco.saluta('lascia'));

function vista(nome) {
  document.body.dataset.vista = nome;
  if (nome === 'ingresso') sfondo.accendi(5);
}

function applica(nuovo) {
  stato = nuovo;
  document.body.classList.toggle('presa', nuovo.fase === 'gioco' && nuovo.turno.stato === 'indovinata');
  $('#cima').hidden = nuovo.fase === 'fuori';
  $('#telecomando').hidden = !(nuovo.io?.capo && ['gioco', 'rivelazione'].includes(nuovo.fase));
  if (nuovo.fase === 'fuori') {
    gioco.ferma();
    ricordi.scrivi('gettone', (gettone = null));
    momento = '';
    return vista('ingresso');
  }
  const io = $('#io');
  const chiave = `${nuovo.io.nome}|${nuovo.io.foto}`;
  if (io.dataset.chiave !== chiave) {
    io.dataset.chiave = chiave;
    io.replaceChildren(ritratto(nuovo.io), crea('span', {}, nuovo.io.nome));
  }
  $('#punti').textContent = nuovo.fase === 'lobby' ? '' : `${migliaia(nuovo.io.punti)} punti`;

  ({ lobby, gioco: inGioco, rivelazione: svelata, classifica: finale })[nuovo.fase]();
  if (nuovo.turno) telecomando();
}

// --- Ingresso ------------------------------------------------------------------------------

function mostraFoto() {
  $('#anteprima').replaceChildren(ritratto({ immagine: foto }));
  $('#scegli').textContent = foto ? 'Cambia foto' : 'Scegli una foto';
  $('#togli').hidden = !foto;
  $('#facoltativa').hidden = !!foto;
}
$('#foto').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    foto = await riduciImmagine(file, 320, true);
    ricordi.scrivi('foto', foto);
    mostraFoto();
  } catch (x) {
    errore(x.message);
  }
});
$('#togli').addEventListener('click', () => {
  foto = null;
  ricordi.scrivi('foto', null);
  mostraFoto();
});
$('#entra').addEventListener('submit', (e) => {
  e.preventDefault();
  const nome = $('#nome').value.trim();
  if (!$('#campo-stanza').hidden) {
    const codice = $('#stanza').value.trim();
    if (codice.length < 4) {
      errore('Scrivi il codice di quattro lettere che vedi sulla TV.');
      return $('#stanza').focus();
    }
    qui.stanza = codice;
    ricordi.scrivi('stanza', codice);
  }
  if (!nome) return errore('Scrivi il tuo nome per entrare.');
  ricordi.scrivi('nome', nome);
  tieniAcceso();
  const b = $('#entra .bottone[type=submit]');
  b.disabled = true; // un tocco solo: la risposta può metterci un secondo
  setTimeout(() => (b.disabled = false), 4000);
  gioco.manda('entra', { nome, immagine: foto });
  $('#nome').blur();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && stato && stato.fase !== 'fuori') document.addEventListener('click', tieniAcceso, { once: true });
});

// --- Lobby ---------------------------------------------------------------------------------

function lobby() {
  const s = stato;
  vista('lobby');
  momento = '';
  $('#pannello-capo').hidden = !s.io.capo;
  $('#pannello-ospite').hidden = s.io.capo;
  document.body.classList.toggle('ospite', !s.io.capo);
  sfondo.accendi(Math.min(5, s.giocatori + 1)); // come sulla TV: una corsia per ogni giocatore che entra
  if (!s.io.capo) {
    $('#attesa-capo').textContent = `${s.capo} avvia la partita dal suo telefono. Tieni d'occhio la TV.`;
    return;
  }
  $('#quanti-siamo').textContent = s.giocatori === 1 ? 'Per ora ci sei solo tu: aspetta gli altri o gioca in solitaria.' : `Siete in ${s.giocatori}. Quando ci siete tutti, si parte.`;
  $('#quante').textContent = s.quante;
  $('#meno').disabled = s.quante <= s.minimo;
  $('#piu').disabled = s.quante >= s.disponibili;
  $('#massimo').textContent = s.disponibili < s.minimo ? '' : s.disponibili === s.minimo ? `Ce ne sono ${s.minimo} in tutto` : `Da ${s.minimo} a ${s.disponibili}`;
  $('#senza-indizi').checked = s.senzaIndizi;
  $('#impedimento').textContent = s.impedimento ?? '';
  $('#impedimento').hidden = !s.impedimento;
  $('#avvia').disabled = !!s.impedimento;
}
$('#meno').addEventListener('click', () => gioco.manda('imposta', { quante: stato.quante - 1 }));
$('#piu').addEventListener('click', () => gioco.manda('imposta', { quante: stato.quante + 1 }));
$('#senza-indizi').addEventListener('change', (e) => gioco.manda('imposta', { senzaIndizi: e.target.checked }));
$('#avvia').addEventListener('click', () => {
  tieniAcceso();
  gioco.manda('avvia');
});
$('#esci').addEventListener('click', () => gioco.manda('esce'));

// --- Gioco ---------------------------------------------------------------------------------

function inGioco() {
  const { turno: t, io } = stato;
  vista('gioco');
  const nuovoMomento = `${t.numero}/${t.traccia}`;
  if (momento !== nuovoMomento) {
    const altraCanzone = momento.split('/')[0] !== String(t.numero);
    momento = nuovoMomento;
    if (altraCanzone) $('#titolo').value = '';
    $('#traccia').style.setProperty('--c', colore(t.traccia));
    [...$('#tacche').children].forEach((n, i) => n.classList.toggle('fatta', i <= t.traccia));
    $('#nome-traccia').textContent = t.nomeTraccia;
    suUnaRiga();
    $('#scia').replaceChildren(nastro(t.traccia, '#07261f'));
    sfondo.accendi(t.traccia + 1);
    if (t.stato === 'aperta') vibra(40);
  }
  $('#canzone').textContent = `Canzone ${t.numero} di ${t.totale}, traccia ${t.traccia + 1} di ${t.tracce}`;
  $('#risposta').hidden = t.stato !== 'aperta' || !!t.cambio;
  disegnaEsito(t, io);

  $('#indizi').hidden = !t.indizi.length;
  $('#indizi ul').replaceChildren(...t.indizi.map((x) => crea('li', { stile: { '--c': colore(x.traccia) } }, x.testo)));
}

// Il nome dello strumento sta sempre su una riga sola: se non ci sta, si stringe un po' e poi si
// rimpicciolisce quanto serve.
function suUnaRiga() {
  const n = $('#nome-traccia');
  const spazio = n.clientWidth;
  if (!spazio) return;
  n.style.fontSize = '';
  for (const w of [120, 105, 90, 78]) {
    n.style.fontStretch = `${w}%`;
    if (n.scrollWidth <= spazio) return;
  }
  const corpo = parseFloat(getComputedStyle(n).fontSize);
  for (let c = Math.floor((corpo * spazio) / n.scrollWidth); c > 10; c--) {
    n.style.fontSize = `${c}px`;
    if (n.scrollWidth <= spazio) return;
  }
}
document.fonts.ready.then(suUnaRiga);
addEventListener('resize', suUnaRiga);

function disegnaEsito(t) {
  const e = $('#esito');
  const ultima = t.traccia === t.tracce - 1;
  const poi = t.cambio === 'traccia' ? 'Arriva la prossima traccia.'
    : t.cambio ? 'Guarda la TV.'
    : ultima ? 'Era l\'ultima traccia: aspettiamo gli altri.'
    : 'Riprovi con la prossima traccia: aspettiamo gli altri.';
  const contenuto = {
    aperta: null,
    sbagliata: () => [segno('sbagliato'), crea('h2', {}, `«${t.scritto}» non è il titolo giusto`), crea('p', {}, poi)],
    passata: () => [crea('h2', {}, 'Hai passato'), crea('p', {}, poi)],
    saltata: () => [crea('h2', {}, 'Traccia saltata'), crea('p', {}, 'L\'host passa alla prossima.')],
    aspetta: () => [crea('h2', {}, 'La partita è già cominciata'), crea('p', {}, 'Giochi dalla prossima canzone.')],
    indovinata: () => [segno('giusto'), crea('h2', {}, `+${migliaia(t.presa.punti)} punti`), crea('p', {}, comeMai(t.presa))],
  }[t.stato];
  const chiave = `${t.numero}/${t.traccia}/${t.stato}/${t.stato === 'indovinata' ? '' : t.cambio}`;
  if (t.stato === 'indovinata' ? e.dataset.presa === String(t.numero) : e.dataset.chiave === chiave) return;
  const appena = e.dataset.chiave?.startsWith(`${t.numero}/${t.traccia}/aperta`);
  e.dataset.chiave = chiave;
  e.dataset.presa = t.stato === 'indovinata' ? t.numero : '';
  e.className = { sbagliata: 'sbagliata', indovinata: 'presa' }[t.stato] ?? 'neutra';
  e.replaceChildren(...(contenuto?.() ?? []));
  if (appena && t.stato === 'sbagliata') vibra([60, 60, 60]);
  if (appena && t.stato === 'indovinata') {
    vibra(180);
    coriandoli({ da: [innerWidth / 2, innerHeight * 0.42], quanti: 70, ventaglio: 200, spinta: innerHeight * 1.15, lato: 15 });
  }
}

const comeMai = ({ posizione, percento, base }) =>
  percento ? `È la ${posizione}ª risposta giusta: ${migliaia(base)} punti più il ${percento}%.` : 'Risposta giusta!';

function segno(nome) {
  const s = icona(nome);
  s.setAttribute('class', 'segno');
  return s;
}
function vibra(come) {
  try {
    if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(come);
  } catch {
    // pazienza
  }
}

// Mentre si scrive, sulla TV lampeggia il contorno di chi sta scrivendo. Si avvisa alla prima
// lettera e poi ogni tre secondi; dopo quattro senza toccare niente vuol dire che ha smesso.
// Va per conto suo: non deve far aspettare la risposta.
let avvisato = 0;
let smette;
function staScrivendo(si) {
  clearTimeout(smette);
  if (si) smette = setTimeout(() => staScrivendo(false), 4000);
  if (si ? Date.now() - avvisato < 3000 : !avvisato) return;
  avvisato = si ? Date.now() : 0;
  chiedi({ f: 'telefono', stanza: qui.stanza, gettone, tipo: 'scrive', si }).catch(() => {});
}
$('#titolo').addEventListener('input', (e) => staScrivendo(!!e.target.value.trim()));

$('#risposta').addEventListener('submit', (e) => {
  e.preventDefault();
  const testo = $('#titolo').value.trim();
  if (testo) {
    clearTimeout(smette);
    avvisato = 0; // la risposta basta a dire che ha finito
  }
  if (!testo) return $('#titolo').focus();
  if (!gioco.manda('risponde', { testo, traccia: stato.turno.traccia })) errore('Collegamento perso: la mando appena torna.');
  $('#titolo').value = '';
  $('#titolo').blur();
});
$('#passa').addEventListener('click', () => {
  gioco.manda('passa', { traccia: stato.turno.traccia });
  $('#titolo').value = '';
  clearTimeout(smette);
  avvisato = 0;
});

// --- Dopo la canzone -----------------------------------------------------------------------

function svelata() {
  const { svelata: s, turno: t, io } = stato;
  vista('svelata');
  const c = $('#copertina');
  c.hidden = !s.copertina;
  const sua = s.copertina && file('copertina', { s: qui.stanza, t: s.copertina });
  if (sua && c.getAttribute('src') !== sua) c.src = sua;
  $('#era').textContent = s.titolo;
  $('#artista').textContent = s.artista;
  const come = $('#com-e-andata');
  if (t.stato === 'aspetta') come.textContent = 'Dalla prossima canzone giochi anche tu.';
  else if (t.presa) come.replaceChildren(crea('b', {}, `+${migliaia(t.presa.punti)} punti`), `Ora ne hai ${migliaia(io.punti)}.`);
  else come.replaceChildren(crea('b', {}, 'Stavolta niente punti'), io.punti ? `Ne hai ${migliaia(io.punti)}.` : 'Ti rifai con la prossima.');
  const b = $('#prossima');
  b.hidden = !io.capo;
  b.textContent = s.ultima ? 'Vai alla classifica' : 'Prossima canzone';
  $('#poi').textContent = io.capo ? '' : s.ultima ? `Era l'ultima: ${stato.capo} sta per mostrare la classifica.` : `${stato.capo} fa partire la prossima canzone.`;
}
$('#prossima').addEventListener('click', () => gioco.manda('prossima'));

function finale() {
  const { classifica: c, io, capo } = stato;
  const appena = document.body.dataset.vista !== 'finale';
  vista('finale');
  sfondo.accendi(5);
  momento = '';
  if (appena && c.posto === 1 && c.punti) {
    vibra([80, 80, 80, 80, 240]);
    coriandoli({ quanti: 110, pioggia: 2.4, lato: 15 });
  }
  const giocata = c.posto != null;
  $('#finale > p').textContent = giocata ? 'La tua posizione' : 'La partita è finita';
  $('#posto').hidden = !giocata;
  $('#posto').textContent = `${c.posto}º`;
  $('#posto').style.setProperty('--c', c.posto <= 5 ? colore(c.posto - 1) : 'var(--panna)');
  $('#bilancio').textContent = giocata
    ? `${c.quanti > 1 ? `Su ${c.quanti}, con ` : 'Con '}${migliaia(c.punti)} punti e ${c.indovinate === 1 ? 'una canzone indovinata' : `${c.indovinate || 'nessuna'} ${c.indovinate ? 'canzoni indovinate' : 'canzone indovinata'}`}.`
    : 'Giochi dalla prossima.';
  $('#in-lobby').hidden = !io.capo;
  $('#aspetta-capo').hidden = io.capo;
  $('#aspetta-capo').textContent = io.capo ? '' : `${capo} riporta tutti in lobby per un'altra partita.`;
}
$('#in-lobby').addEventListener('click', () => gioco.manda('lobby'));

// --- Comandi dell'host ---------------------------------------------------------------------

for (const b of document.querySelectorAll('#telecomando [data-azione]')) {
  b.append(icona(b.dataset.azione));
  b.addEventListener('click', () => gioco.manda('musica', { azione: b.dataset.azione }));
}
let conferma;
function telecomando() {
  const { turno: t, fase } = stato;
  const b = $('#telecomando [data-azione="suona"]');
  const nome = t.inPausa ? 'suona' : 'ferma';
  if (b.dataset.icona !== nome) {
    b.dataset.icona = nome;
    b.replaceChildren(icona(nome));
  }
  $('#salta').hidden = fase !== 'gioco';
  $('#salta').disabled = !!t.cambio;
  if (t.cambio) annullaSalto();
}
function annullaSalto() {
  clearTimeout(conferma);
  conferma = null;
  $('#salta').textContent = 'Salta la traccia per tutti';
}
// Due tocchi, per non saltare una traccia per sbaglio.
$('#salta').addEventListener('click', () => {
  if (conferma) {
    annullaSalto();
    return gioco.manda('salta');
  }
  $('#salta').textContent = 'Tocca di nuovo per saltarla';
  conferma = setTimeout(annullaSalto, 3000);
});

let spegni;
function errore(testo) {
  $('#entra .bottone[type=submit]').disabled = false;
  const e = $('#errore');
  e.textContent = testo;
  e.hidden = false;
  clearTimeout(spegni);
  spegni = setTimeout(() => (e.hidden = true), 5000);
}
