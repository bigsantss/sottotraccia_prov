// Pezzi di file da mandare alle pagine. Vercel accetta risposte fino a 4,5 MB: di un audio lungo
// si manda al massimo una parte alla volta, e il browser chiede da solo quella dopo.

import { leggi } from './deposito.mjs';

const MASSIMO = 3_500_000;

export const manca = (testo = 'Non disponibile.') => Response.json({ errore: testo }, { status: 404, headers: { 'Cache-Control': 'no-store' } });

// da, lungo: se il file ne contiene più d'uno, dove comincia questo e quanto è lungo.
export async function manda(request, dove, tipo, { da = 0, lungo = null, cache = 'private, max-age=86400' } = {}) {
  const chiesto = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  let inizio = chiesto?.[1] ? Number(chiesto[1]) : 0;
  if (chiesto && !chiesto[1] && chiesto[2]) {
    // Gli ultimi byte del file.
    lungo ??= (await leggi(dove, { da: 0, a: 0 }))?.totale ?? 0;
    inizio = Math.max(0, lungo - Number(chiesto[2]));
  }
  let fine = Math.min(inizio + MASSIMO - 1, chiesto?.[1] && chiesto[2] ? Number(chiesto[2]) : Infinity);
  if (lungo != null) fine = Math.min(fine, lungo - 1);
  if (lungo != null && inizio >= lungo) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${lungo}` } });
  const r = await leggi(dove, { da: da + inizio, a: da + fine });
  if (!r?.byte.length) return manca();
  const totale = lungo ?? r.totale;
  const intestazioni = { 'Content-Type': tipo, 'Content-Length': String(r.byte.length), 'Accept-Ranges': 'bytes', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' };
  if (!chiesto && r.byte.length === totale) return new Response(r.byte, { headers: intestazioni });
  return new Response(r.byte, { status: 206, headers: { ...intestazioni, 'Content-Range': `bytes ${inizio}-${inizio + r.byte.length - 1}/${totale}` } });
}

// Un tratto di mp3 pronto da suonare: comincia dove comincia davvero un blocco di suono.
export function daBloccoIntero(byte) {
  for (let i = 0; i + 4 < byte.length; i++) {
    const n = lungoBlocco(byte, i);
    if (n && i + n + 4 < byte.length && lungoBlocco(byte, i + n)) return byte.subarray(i);
  }
  return byte;
}
const BITRATE = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const FREQUENZE = [44100, 48000, 32000, 0];
function lungoBlocco(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xfe) !== 0xfa) return 0;
  const kbit = BITRATE[b[i + 2] >> 4];
  const hz = FREQUENZE[(b[i + 2] >> 2) & 3];
  return kbit && hz ? Math.floor((144_000 * kbit) / hz) + ((b[i + 2] >> 1) & 1) : 0;
}
