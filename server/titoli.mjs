// Decide se la risposta di un giocatore è il titolo della canzone.
//
// Le lettere devono essere giuste. Non contano maiuscole, accenti, apostrofi, punteggiatura e
// spazi, né le aggiunte al titolo: "Albero - Live 2019 (Remastered) [feat. Tizio]" è "albero".

const SPECIALI = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
const ARTICOLI = new Set(['il', 'lo', 'la', 'i', 'gli', 'le', 'l', 'un', 'uno', 'una', 'the', 'a', 'an']);

function parole(testo) {
  return testo
    .toLowerCase()
    .replace(/[ßøæœłđðþı]/g, (c) => SPECIALI[c])
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const compatta = (testo) => parole(testo).join('');

// Il titolo senza parentesi, senza ciò che segue un trattino staccato e senza "feat.".
export function titoloBase(titolo, artista = '') {
  const pulito = titolo.replace(/\s+/g, ' ').trim();
  let base = pulito.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, ' ').trim();
  if (!compatta(base)) base = pulito.replace(/[()[\]{}]/g, ' ').trim();

  const pezzi = base.split(/\s+[-–—|]+(?:\s+|$)/).filter((p) => compatta(p));
  if (pezzi.length) {
    // Se per sbaglio il titolo comincia con l'artista ("Artista - Titolo") vale la parte dopo.
    const conArtista = pezzi.length > 1 && artista && compatta(pezzi[0]) === compatta(artista);
    base = conArtista ? pezzi[1] : pezzi[0];
  }
  const senzaOspiti = base.replace(/\s+(?:feat|ft|featuring)\b.*$/i, '');
  if (compatta(senzaOspiti)) base = senzaOspiti;
  return base.replace(/\s+/g, ' ').trim();
}

// "Rock & Roll" si può scrivere anche "rock and roll", "rock e roll" o "rock roll".
const forme = (t) => (t.includes('&') ? ['e', 'and', ''].map((x) => t.replaceAll('&', ` ${x} `)) : [t]);

function accettate(titolo, artista) {
  const valide = new Set();
  for (const t of [titolo, titoloBase(titolo, artista)]) {
    for (const forma of forme(t)) {
      const p = parole(forma);
      valide.add(p.join(''));
      if (p.length > 1 && ARTICOLI.has(p[0])) valide.add(p.slice(1).join(''));
    }
  }
  valide.delete('');
  return valide;
}

export function rispostaGiusta(risposta, titolo, artista = '') {
  const valide = accettate(titolo, artista);
  // Titoli fatti solo di simboli, come "???": si confrontano così come sono.
  if (!valide.size) return risposta.trim() === titolo.trim();
  return [risposta, titoloBase(risposta, artista)].flatMap(forme).some((r) => valide.has(compatta(r)));
}
