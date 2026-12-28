// Coriandoli nei cinque colori del gioco: rettangolini, come le barre delle onde.

import { COLORI } from './fondale.js';

const calmo = matchMedia('(prefers-reduced-motion: reduce)');
let tela = null;
let pezzi = [];
let ultimo = 0;

function fotogramma(ora) {
  const c = tela.getContext('2d');
  const dt = Math.min(0.05, (ora - ultimo) / 1000 || 0.016);
  ultimo = ora;
  c.clearRect(0, 0, tela.width, tela.height);
  pezzi = pezzi.filter((p) => p.y < tela.height + 40 && p.vita > 0);
  for (const p of pezzi) {
    if ((p.fra -= dt) > 0) continue;
    p.vita -= dt;
    const freno = Math.exp(-p.aria * dt);
    p.vx *= freno;
    p.vy = p.vy * freno + p.peso * dt;
    p.x += (p.vx + Math.sin(p.giro * 0.7) * p.lato * 1.4) * dt;
    p.y += p.vy * dt;
    p.giro += p.gira * dt;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.giro * 0.6);
    c.scale(1, Math.cos(p.giro)); // si vede ora di faccia ora di taglio
    c.globalAlpha = Math.min(1, p.vita * 2.5);
    c.fillStyle = p.colore;
    c.fillRect(-p.lato / 2, -p.lato * 0.24, p.lato, p.lato * 0.48);
    c.restore();
  }
  if (pezzi.length) return requestAnimationFrame(fotogramma);
  tela.remove();
  tela = null;
}

// da: il punto di partenza, in pixel. verso: l'angolo in gradi (0 è a destra, 90 in alto), largo
// quanto dice ventaglio. spinta e lato in pixel. pioggia: cadono da tutto il bordo alto.
export function coriandoli({ dove = document.body, da = [0, 0], quanti = 40, verso = 90, ventaglio = 60, spinta = 900, lato = 14, pioggia = 0, fitto = 1 }) {
  if (calmo.matches) return;
  const { innerWidth: w, innerHeight: h } = window;
  if (!tela) {
    // Mezza risoluzione: in movimento non si nota, e una TV la disegna quattro volte più in fretta.
    tela = document.createElement('canvas');
    tela.width = Math.round(w * fitto);
    tela.height = Math.round(h * fitto);
    tela.className = 'coriandoli';
    tela.setAttribute('aria-hidden', 'true');
    dove.append(tela);
    ultimo = performance.now();
    requestAnimationFrame(fotogramma);
  }
  const s = tela.width / w;
  const caso = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < quanti && pezzi.length < 260; i++) {
    const a = ((verso + caso(-ventaglio / 2, ventaglio / 2)) * Math.PI) / 180;
    const v = spinta * caso(0.45, 1) * s;
    pezzi.push({
      x: (pioggia ? caso(0, w) : da[0]) * s,
      y: (pioggia ? -20 : da[1]) * s,
      vx: pioggia ? 0 : Math.cos(a) * v,
      vy: pioggia ? caso(0.2, 0.5) * h * s : -Math.sin(a) * v,
      peso: h * caso(0.75, 1.05) * s,
      aria: caso(1.3, 2.2),
      giro: caso(0, 6),
      gira: caso(5, 12) * (Math.random() < 0.5 ? -1 : 1),
      lato: lato * caso(0.7, 1.25) * s,
      colore: COLORI[i % 5],
      vita: caso(2.4, 3.6) + (pioggia ? 1.4 : 0),
      fra: pioggia ? Math.random() * pioggia : 0,
    });
  }
}
