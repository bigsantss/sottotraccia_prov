// Apre le reti neurali della cartella "modello" con ONNX Runtime.

import { readFile, readdir } from 'node:fs/promises';
import ort from 'onnxruntime-node';

const CARTELLA = new URL('../../modello/', import.meta.url);
const aperte = new Map();

export function rete(nome) {
  if (!aperte.has(nome)) aperte.set(nome, apri(nome));
  return aperte.get(nome);
}

async function apri(nome) {
  try {
    // La rete più grande è divisa in parti, perché GitHub non accetta file sopra i 25 MB.
    const parti = (await readdir(CARTELLA)).filter((f) => f === `${nome}.onnx` || f.startsWith(`${nome}.onnx.`)).sort();
    const pesi = Buffer.concat(await Promise.all(parti.map((f) => readFile(new URL(f, CARTELLA)))));
    const sessione = await ort.InferenceSession.create(pesi, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      enableMemPattern: false, // stessa velocità, ma un terzo di memoria in meno
      intraOpNumThreads: 1, // Vercel dà un processore solo
      interOpNumThreads: 1,
      logSeverityLevel: 3,
    });
    return { ort, sessione };
  } catch (e) {
    aperte.delete(nome);
    throw e;
  }
}

// Il separatore occupa più di un gigabyte: finito il suo lavoro si chiude.
export async function chiudi(nome) {
  const aperta = await aperte.get(nome);
  aperte.delete(nome);
  await aperta?.sessione.release();
}
