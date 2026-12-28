// L'archivio della partita: Redis di Upstash, che si usa con normali richieste web.

import { redis } from './config.mjs';

const PROVE = 3;
export const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

export class ArchivioMuto extends Error {}

// Più comandi in un viaggio solo: insieme([['GET', 'a'], ['SET', 'b', 1]]).
// unaVolta: se non si sa com'è andata non si riprova, ci pensa chi chiama.
export async function insieme(comandi, { unaVolta = false } = {}) {
  const { indirizzo, chiave } = redis();
  for (let giro = 1; ; giro++) {
    let errore;
    try {
      const r = await fetch(`${indirizzo}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${chiave}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(comandi.map((c) => c.map(String))),
        signal: AbortSignal.timeout(6000),
      });
      const testo = await r.text();
      if (r.ok) {
        return JSON.parse(testo).map((x) => {
          if (x.error) throw Object.assign(new ArchivioMuto(`Redis: ${x.error}`), { definitivo: true });
          return x.result;
        });
      }
      errore = new ArchivioMuto(`Redis risponde ${r.status}: ${testo.slice(0, 300)}`);
      errore.definitivo = r.status < 500 && r.status !== 429;
    } catch (e) {
      errore = e instanceof ArchivioMuto ? e : new ArchivioMuto(`Redis non risponde: ${e.cause?.message ?? e.message}`);
    }
    if (errore.definitivo || unaVolta || giro === PROVE) throw errore;
    await pausa(120 * giro ** 2);
  }
}

export const comando = async (...c) => (await insieme([c]))[0];

// Scrive un testo che comincia con {"v":N, solo se nell'archivio c'è ancora la versione di prima:
// così due richieste nello stesso istante non si cancellano a vicenda.
const SCRIVI_SE = `
local c = redis.call('GET', KEYS[1])
local v = '0'
if c then v = string.match(c, '^{"v":(%d+)') or '?' end
if v ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`;

export async function scriviSe(chiave, versioneDiPrima, testo, secondi) {
  try {
    return (await insieme([['EVAL', SCRIVI_SE, 1, chiave, versioneDiPrima, testo, secondi]], { unaVolta: true }))[0] === 1;
  } catch (errore) {
    if (errore.definitivo) throw errore;
    // La risposta si è persa per strada, ma forse la scrittura era riuscita.
    return (await comando('GET', chiave)) === testo;
  }
}
