// L'archivio delle canzoni: Vercel Blob, privato. I file si leggono soltanto passando dal gioco.

import { del, get, list, put } from '@vercel/blob';

const access = 'private';

export const metti = (dove, dati, contentType) =>
  put(dove, dati, { access, contentType, addRandomSuffix: false, allowOverwrite: true });

export const togli = async (dove) => {
  if (dove.length) await del(dove);
};

// da, a: solo un pezzo del file, estremi compresi. Restituisce { byte, totale } oppure null.
export async function leggi(dove, { da = 0, a = null, fresco = false } = {}) {
  const parziale = da > 0 || a != null;
  const r = await get(dove, { access, useCache: !fresco, headers: parziale ? { Range: `bytes=${da}-${a ?? ''}` } : {} });
  if (!r) return null;
  const tutto = Buffer.from(await new Response(r.stream).arrayBuffer());
  const parte = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get('content-range') ?? '');
  if (parte) return { byte: tutto, totale: Number(parte[3]) };
  // Se l'archivio ha mandato il file intero, il pezzo si taglia qui.
  return { byte: parziale ? tutto.subarray(da, a == null ? undefined : a + 1) : tutto, totale: tutto.length };
}

export async function elenca(prefix) {
  const trovati = [];
  let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    trovati.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : null;
  } while (cursor);
  return trovati;
}
