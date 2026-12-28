// Prepara le pagine: ognuna diventa un file solo, scritto in modo che lo capiscano anche i browser
// di qualche anno fa. Vercel lo esegue da solo a ogni pubblicazione.

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const TELEFONI = ['es2020', 'chrome87', 'safari15', 'firefox90'];
const PAGINE = {
  schermo: { esce: 'index', per: 'chrome63' }, // le TV
  telefono: { esce: 'gioca', per: TELEFONI },
  canzoni: { esce: 'canzoni', per: TELEFONI },
  sblocca: { esce: 'sblocca', per: TELEFONI },
};

await rm('public', { recursive: true, force: true });
await mkdir('public');
for (const [nome, { esce, per }] of Object.entries(PAGINE)) {
  await build({
    stdin: { contents: `import '../comune/base.css';\nimport './${nome}.css';\nimport './${nome}.js';`, resolveDir: `pagine/${nome}` },
    outfile: `public/${nome}.js`,
    bundle: true,
    minify: true,
    format: 'iife',
    target: per,
    external: ['/caratteri/*'],
    legalComments: 'none',
    logLevel: 'warning',
  });
  const html = await readFile(`pagine/${nome}/index.html`, 'utf8');
  await writeFile(`public/${esce}.html`, html);
}
await cp('pagine/comune/caratteri', 'public/caratteri', { recursive: true });
for (const f of ['icona.svg', 'nosleep.min.js']) await cp(`pagine/comune/${f}`, `public/${f}`);
await writeFile('public/robots.txt', 'User-agent: *\nDisallow: /\n');
