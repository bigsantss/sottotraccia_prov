// Una volta al giorno la chiama Vercel: butta via i file che non servono più e tiene sveglio
// l'archivio della partita, che se resta fermo due settimane viene spento.

import { svuotaCestino } from '../server/catalogo.mjs';
import { mancanze } from '../server/config.mjs';
import { comando } from '../server/redis.mjs';

export default {
  async fetch() {
    if (mancanze().length) return Response.json({});
    if ((await comando('SET', 'st:cura', Date.now(), 'NX', 'EX', 3600)) !== 'OK') return Response.json({});
    return Response.json({ buttati: await svuotaCestino() });
  },
};
