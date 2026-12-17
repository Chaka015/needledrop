// One matcher: decides whether a search result is the album we mean.
//
// Every "find this album on MusicBrainz/Discogs by name" goes through here, so
// a fuzzy search never quietly attaches the wrong record (a live album, a
// tribute, a single with the same name). Real cross-links (IDs) always win;
// names are only a fallback, and below MIN_MATCH_SCORE nothing is saved.

export const MIN_MATCH_SCORE = 0.82;

// Edition words that don't make it a different record.
const EDITION_NOISE =
  /\s*[([](?:[^)\]]*\b(?:remaster(?:ed)?|deluxe|expanded|anniversary|edition|reissue|mono|stereo|bonus|version)\b[^)\]]*)[)\]]/gi;

/** Lowercase, no accents, no Discogs "(2)", no edition tags, no leading "The", letters and digits only. */
export function cleanName(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*\(\d+\)$/, "")
    .replace(EDITION_NOISE, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, "");
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Similarity of two names, 0 to 1 (Dice coefficient on letter pairs, after cleanName). */
export function nameScore(a: string, b: string): number {
  const x = cleanName(a);
  const y = cleanName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let overlap = 0;
  for (const [g, n] of bx) overlap += Math.min(n, by.get(g) ?? 0);
  return (2 * overlap) / (x.length - 1 + (y.length - 1));
}

export interface AlbumName {
  title: string;
  artist: string;
}

// Words that make it a different record from the studio album of the same name.
const OTHER_RECORD = /\b(live|demos?|remix(es)?|instrumentals?|karaoke|tribute|acoustic|unplugged|sessions)\b/i;

function otherRecordWords(title: string): string {
  const words = title.toLowerCase().match(new RegExp(OTHER_RECORD.source, "gi")) ?? [];
  return [...new Set(words)].sort().join(" ");
}

/** How sure we are that two names are the same album: title and artist both have to agree. */
export function albumMatchScore(a: AlbumName, b: AlbumName): number {
  // "Maggot Brain" and "Maggot Brain Live" are different records
  if (otherRecordWords(a.title) !== otherRecordWords(b.title)) return 0;
  // The weaker of the two decides: a perfect title by the wrong artist is no match.
  return Math.min(nameScore(a.title, b.title), nameScore(a.artist, b.artist));
}

export function isSameAlbum(a: AlbumName, b: AlbumName): boolean {
  return albumMatchScore(a, b) >= MIN_MATCH_SCORE;
}

/** The best candidate at or above the minimum score, or null. */
export function bestMatch<T>(want: AlbumName, candidates: T[], nameOf: (c: T) => AlbumName): T | null {
  let best: T | null = null;
  let bestScore = MIN_MATCH_SCORE;
  for (const c of candidates) {
    const score = albumMatchScore(want, nameOf(c));
    if (score > bestScore || (score === bestScore && best === null)) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
