// Che cosa è collegato al sito: l'archivio delle canzoni (Blob) e quello della partita (Redis).
// Vercel li consegna da solo, quando si collegano al progetto.

import { createHmac, timingSafeEqual } from 'node:crypto';

// Collegandolo si può scegliere un prefisso: vale qualsiasi variabile che finisca così.
function cerca(...nomi) {
  for (const nome of nomi) {
    if (process.env[nome]) return process.env[nome];
    const altra = Object.keys(process.env).find((k) => k.endsWith(`_${nome}`) && process.env[k]);
    if (altra) return process.env[altra];
  }
  return null;
}

export const redis = () => ({
  indirizzo: cerca('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL')?.replace(/\/+$/, ''),
  chiave: cerca('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN'),
});
const conBlob = () => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

// Quello che manca prima di poter giocare, detto con i nomi che si leggono su Vercel.
export function mancanze() {
  const { indirizzo, chiave } = redis();
  return [
    !conBlob() && 'L\'archivio delle canzoni: in Storage crea un Blob con accesso Private.',
    !(indirizzo && chiave) && 'L\'archivio della partita: in Storage crea Upstash for Redis, piano Free.',
  ].filter(Boolean);
}

// L'indirizzo pubblico del sito. Ogni pubblicazione ne ha anche uno suo, dove però Vercel chiede di
// accedere: se la TV è stata aperta da lì, i codici portano comunque a quello buono.
export const casa = () => (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null);

// Il gettone con cui una TV si fa riconoscere è firmato, così un telefono non può spacciarsi per
// lei. Il segreto è la chiave dell'archivio della partita, che conosce solo il server: non c'è
// niente da impostare.
export const firma = (cosa, dato = '') =>
  createHmac('sha256', redis().chiave ?? '').update(`${cosa}|${dato}`).digest('base64url').slice(0, 22);
export function uguali(a, b) {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
}
