// Che cosa è collegato al sito: la password, l'archivio delle canzoni (Blob) e quello della
// partita (Redis). Vercel consegna gli ultimi due da solo, quando si collegano al progetto.

import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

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
const password = () => process.env.PASSWORD?.trim() || null;

// Quello che manca prima di poter giocare, detto con i nomi che si leggono su Vercel.
export function mancanze() {
  const { indirizzo, chiave } = redis();
  return [
    !password() && 'La password: in Environment Variables aggiungi PASSWORD.',
    !conBlob() && 'L\'archivio delle canzoni: in Storage crea un Blob con accesso Private.',
    !(indirizzo && chiave) && 'L\'archivio della partita: in Storage crea Upstash for Redis, piano Free.',
  ].filter(Boolean);
}

// L'indirizzo pubblico del sito. Ogni pubblicazione ne ha anche uno suo, dove però Vercel chiede di
// accedere: se il maxischermo è stato aperto da lì, i codici portano comunque a quello buono.
export const casa = () => (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null);

export const passwordGiusta = (prova) => uguali(firma('prova', String(prova ?? '').trim()), firma('prova', password() ?? ''));

// Le firme nascono dalla password: se cambia, schermi e codici di prima non valgono più. La chiave
// si ricava con un calcolo lento apposta, così da una firma non si risale alla password a tentativi.
let chiave = null;
export function firma(cosa, dato = '') {
  if (chiave?.di !== password()) chiave = { di: password(), byte: scryptSync(password() ?? '', 'sottotraccia', 32, { N: 32768, maxmem: 64 * 1024 * 1024 }) };
  return createHmac('sha256', chiave.byte).update(`${cosa}|${dato}`).digest('base64url').slice(0, 22);
}
export function uguali(a, b) {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && timingSafeEqual(x, y);
}
