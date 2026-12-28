// Pezzi usati da tutte le pagine.

export const $ = (selettore, dentro = document) => dentro.querySelector(selettore);

export function crea(tag, attributi = {}, ...figli) {
  const nodo = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) nodo.addEventListener(k.slice(2), v);
    else if (k === 'classe') nodo.className = v;
    else if (k === 'stile') Object.entries(v).forEach(([p, x]) => nodo.style.setProperty(p, x));
    else nodo.setAttribute(k, v === true ? '' : v);
  }
  nodo.append(...figli.flat().filter((f) => f != null && f !== false));
  return nodo;
}

export function logo(testo = 'Sottotraccia') {
  const l = crea('span', { classe: 'logo', role: 'img', 'aria-label': testo });
  for (let i = 0; i < 5; i++) l.append(crea('span', { 'aria-hidden': 'true' }, crea('i', {}, testo)));
  l.append(crea('b', { classe: 'misura', 'aria-hidden': 'true' }, testo));
  return l;
}

// Chi non ha scelto una foto ha l'omino bianco.
const OMINO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2f7166"/><g fill="#fff"><circle cx="50" cy="38" r="18.5"/><path d="M50 63c-21 0-34 12-34 28v9h68v-9c0-16-13-28-34-28z"/></g></svg>',
)}`;

// La stanza in cui si gioca: serve per trovare le foto.
export const qui = { stanza: '' };
export const volto = (g) => g?.immagine ?? (g?.foto ? file('foto', { s: qui.stanza, g: g.id, n: g.foto }) : OMINO);

export function ritratto(giocatore, attributi = {}) {
  return crea('img', { classe: 'ritratto', alt: '', src: volto(giocatore), ...attributi });
}

const ICONE = {
  suona: '<path d="M7 4.5v15l12.5-7.5z"/>',
  ferma: '<path d="M6 4.5h4.5v15H6zM13.5 4.5H18v15h-4.5z"/>',
  dacapo: '<path d="M5 4.5h3v15H5zM19.5 4.5v15L8.5 12z"/>',
  indietro: '<path d="M12 5.5v13L3 12zM21 5.5v13L12 12z"/>',
  avanti: '<path d="M12 5.5v13l9-6.5zM3 5.5v13l9-6.5z"/>',
  muto: '<path d="M3 9v6h4l5.5 4.5v-15L7 9z"/><path d="M16 9.2l5.4 5.6M21.4 9.2L16 14.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  volume: '<path d="M3 9v6h4l5.5 4.5v-15L7 9z"/><path d="M15.5 8.2a5 5 0 0 1 0 7.6M18 5.5a9 9 0 0 1 0 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  intero: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  giusto: '<path d="M4.5 12.8l5 5L19.5 6.6" fill="none" stroke="currentColor" stroke-width="3.6"/>',
  sbagliato: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" fill="none" stroke="currentColor" stroke-width="3.6"/>',
  lucchetto: '<path d="M3.5 10h17v12h-17zM12 13.2a1.9 1.9 0 0 0-1 3.5V19h2v-2.3a1.9 1.9 0 0 0-1-3.5z" fill-rule="evenodd"/><path d="M7.3 10V7a4.7 4.7 0 0 1 9.4 0v3" fill="none" stroke="currentColor" stroke-width="2.6"/>',
};
export function icona(nome) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('fill', 'currentColor');
  s.innerHTML = ICONE[nome];
  return s;
}

export const migliaia = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '.');
export const minuti = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const elencoNomi = (nomi) => (nomi.length < 2 ? (nomi[0] ?? '') : `${nomi.slice(0, -1).join(', ')} e ${nomi[nomi.length - 1]}`);

const dormi = (ms) => new Promise((r) => setTimeout(r, ms));
const aCaso = () => Math.random().toString(36).slice(2, 12);

// Una richiesta al gioco. Lancia un errore se la rete non c'è o se Vercel non risponde.
export async function chiedi(dati, { pazienza = 15_000, freno, dove = '/api/gioco' } = {}) {
  const taglia = window.AbortController && new AbortController();
  if (freno) freno.ferma = () => taglia?.abort();
  let scaduto;
  const risposta = fetch(dove, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dati), signal: taglia?.signal, cache: 'no-store' }).then(async (r) => {
    const esito = await r.json().catch(() => null);
    if (!esito) throw new Error(`Risposta ${r.status}`);
    if (r.status >= 500) throw Object.assign(new Error(esito.errore), { suo: !!esito.errore });
    return esito;
  });
  try {
    return await Promise.race([risposta, new Promise((_, no) => {
      scaduto = setTimeout(() => {
        no(new Error('Nessuna risposta'));
        taglia?.abort();
      }, pazienza);
    })]);
  } finally {
    clearTimeout(scaduto);
    risposta.catch(() => {});
  }
}

// Il filo con il gioco. La pagina chiede "è cambiato qualcosa?" e la risposta arriva quando qualcosa
// cambia davvero, o dopo 20 secondi; poi si richiede. Così funziona su qualsiasi rete e browser.
//
// chi(): i dati che dicono chi siamo. calma(): quanti millisecondi aspettare tra una domanda e
// l'altra quando non sta succedendo niente (0: nessuno).
export function collega(f, { chi, messaggio, aperto = () => {}, chiuso = () => {}, calma = () => 0, h = null }) {
  let v = 0; // quanto è recente quello che si sta mostrando: la versione della partita…
  let q = 0; // …e quando il gioco ha letto tutto il resto
  let giro = 0;
  let collegato = null; // null: non si sa ancora
  let ultima = 0;
  const freno = {};
  let coda = Promise.resolve();

  const ricevi = (r) => {
    ultima = Date.now();
    if (collegato !== true) {
      collegato = true;
      aperto();
    }
    if (r.errore) return messaggio({ tipo: 'errore', testo: r.errore });
    const superata = r.h !== undefined && ((r.v ?? 0) < v || ((r.v ?? 0) === v && r.q < q));
    if (superata) r.m = r.m.filter((m) => ['errore', 'entrato'].includes(m.tipo));
    else if (r.h !== undefined) {
      if (typeof r.h === 'string' && r.h === h) r.m = r.m.filter((m) => m.tipo !== 'stato');
      h = r.h;
      v = r.v ?? v;
      q = r.q ?? q;
    }
    for (const m of r.m ?? []) messaggio(m);
  };

  async function ascolta() {
    const mio = ++giro;
    freno.ferma?.();
    let subito = true;
    let guasti = 0;
    while (mio === giro) {
      try {
        const partita = Date.now();
        const prima = JSON.stringify(h);
        const r = await chiedi({ f, ...chi(), h, v, q, subito }, { pazienza: 34_000, freno });
        if (mio !== giro) return;
        if (r.errore) throw new Error(r.errore);
        guasti = 0;
        ricevi(r);
        // Una risposta immediata che non dice niente di nuovo non deve diventare una raffica.
        const aVuoto = !subito && Date.now() - partita < 400 && JSON.stringify(h) === prima;
        const riposo = calma() || (aVuoto ? 1000 : 0);
        subito = riposo > 1000;
        if (riposo) await dormi(riposo);
      } catch {
        if (mio !== giro) return;
        subito = true;
        // Un inciampo solo può capitare: si avvisa al secondo.
        if (++guasti === 2 && collegato !== false) {
          collegato = false;
          chiuso();
        }
        await dormi(Math.min(5000, 300 * 1.8 ** guasti));
      }
    }
  }

  // Quando si riaccende lo schermo, o quando si passa dal Wi-Fi ai dati, la domanda in sospeso può
  // essersi persa: se ne fa subito un'altra.
  const sveglia = () => giro && !document.hidden && Date.now() - ultima > 2500 && ascolta();
  document.addEventListener('visibilitychange', sveglia);
  addEventListener('online', sveglia);
  addEventListener('pageshow', (e) => e.persisted && giro && ascolta());
  navigator.connection?.addEventListener?.('change', () => giro && ascolta());

  async function invia(dati) {
    for (let prova = 0; ; prova++) {
      try {
        return ricevi(await chiedi({ f, ...chi(), h, v, q, ...dati }));
      } catch {
        if (prova === 4) return messaggio({ tipo: 'errore', testo: 'Collegamento perso: riprova tra un attimo.' });
        await dormi(400 * 2 ** prova);
      }
    }
  }

  return {
    parti: ascolta,
    ferma() {
      giro++;
      freno.ferma?.();
      giro = 0;
    },
    dimentica() {
      h = null;
      v = q = 0;
    },
    // I comandi partono uno dopo l'altro, nell'ordine in cui sono stati dati. nonce: se per un
    // intoppo ne arriva due volte lo stesso, il gioco lo esegue una volta sola.
    manda(tipo, dati = {}) {
      coda = coda.then(() => invia({ ...dati, tipo, nonce: aCaso() }));
      return collegato !== false;
    },
    // Quando tutti i comandi dati finora hanno avuto risposta.
    fatto: () => coda,
    // Mentre la pagina si chiude non c'è tempo di aspettare la risposta.
    saluta(tipo, dati = {}) {
      navigator.sendBeacon?.('/api/gioco', JSON.stringify({ f, ...chi(), ...dati, tipo }));
    },
  };
}

// L'indirizzo di una foto o di un audio del gioco.
export const file = (q, dati) => `/api/gioco?${new URLSearchParams({ q, ...dati })}`;

// Lo schermo del telefono non si spegne da solo. Va chiamata dentro un tocco: serve NoSleep.
let sveglio;
export function tieniAcceso() {
  try {
    sveglio ??= new NoSleep();
    sveglio.enable()?.catch?.(() => {});
  } catch {
    // Alcuni browser non lo permettono: pazienza.
  }
}

// Riduce una foto scelta dal dispositivo e la trasforma in jpeg. quadrata: la ritaglia al centro.
export async function riduciImmagine(file, lato, quadrata = false) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new Error();
    const tela = document.createElement('canvas');
    if (quadrata) {
      const m = Math.min(w, h);
      tela.width = tela.height = Math.min(lato, m);
      tela.getContext('2d').drawImage(img, (w - m) / 2, (h - m) / 2, m, m, 0, 0, tela.width, tela.width);
    } else {
      const f = Math.min(1, lato / Math.max(w, h));
      tela.width = Math.round(w * f);
      tela.height = Math.round(h * f);
      const c = tela.getContext('2d');
      c.fillStyle = '#fff';
      c.fillRect(0, 0, tela.width, tela.height);
      c.drawImage(img, 0, 0, tela.width, tela.height);
    }
    return tela.toDataURL('image/jpeg', 0.86);
  } catch {
    throw new Error('Questa immagine non si riesce ad aprire: provane un\'altra.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Memoria del browser: comoda ma non indispensabile, e in navigazione privata può mancare.
export const ricordi = {
  leggi(chiave) {
    try {
      return localStorage.getItem(`sottotraccia-${chiave}`);
    } catch {
      return null;
    }
  },
  scrivi(chiave, valore) {
    try {
      if (valore == null) localStorage.removeItem(`sottotraccia-${chiave}`);
      else localStorage.setItem(`sottotraccia-${chiave}`, valore);
    } catch {
      // pazienza
    }
  },
};

export function disegnaQr(qrcode, testo, correzione = 'M') {
  const q = qrcode(0, correzione);
  q.addData(testo);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.innerHTML = `<path fill="currentColor" d="${d}"/>`;
  return svg;
}
