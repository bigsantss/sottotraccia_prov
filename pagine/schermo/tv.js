// Quello che cambia quando il maxischermo è una TV: browser di qualche anno fa e telecomando.

export const TV = /SMART-?TV|Tizen|Web0S|webOS|NetCast|BRAVIA|Android ?TV|Google ?TV|\bAFT|CrKey|HbbTV|VIDAA|Philips|\bTV\b/i.test(navigator.userAgent);

// Funzioni che i browser vecchi non hanno.
if (!Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function (...nuovi) {
    while (this.lastChild) this.lastChild.remove();
    this.append(...nuovi);
  };
}
if (!Array.prototype.flat) {
  Object.defineProperty(Array.prototype, 'flat', {
    value() {
      return this.reduce((tutti, x) => tutti.concat(x), []);
    },
  });
}

// Le frecce del telecomando portano al pulsante più vicino in quella direzione, OK lo preme.
const VERSI = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
export function conLeFrecce(zona) {
  const verso = VERSI[zona];
  if (!verso) return false;
  const [dx, dy] = verso;
  const tutti = [...document.querySelectorAll('button, input')].filter((b) => !b.disabled && b.offsetWidth && getComputedStyle(b).visibility === 'visible');
  // Con un avviso aperto si gira solo lì dentro.
  const avviso = document.querySelector('#avviso:not([hidden])');
  const scelte = avviso ? tutti.filter((b) => avviso.contains(b)) : tutti;
  if (!scelte.length) return false;
  const qui = document.activeElement;
  if (!scelte.includes(qui)) {
    scelte[0].focus();
    return true;
  }
  const centro = (b) => {
    const r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const [x, y] = centro(qui);
  let meglio = null;
  let distanza = Infinity;
  for (const b of scelte) {
    if (b === qui) continue;
    const [a, c] = centro(b);
    const avanti = (a - x) * dx + (c - y) * dy;
    if (avanti <= 2) continue;
    const lato = Math.abs((a - x) * dy) + Math.abs((c - y) * dx);
    if (lato > avanti * 3) continue; // sta più di fianco che davanti
    const d = avanti + lato * 2.5;
    if (d < distanza) [meglio, distanza] = [b, d];
  }
  meglio?.focus();
  return true;
}
