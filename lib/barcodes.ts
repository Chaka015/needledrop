// Barcode → Discogs releases, remembered in our own database.
//
// The first scan of a record asks Discogs; the answer is saved in
// BarcodeLookup so every later scan of that barcode, by any fan, is answered
// from our database. A barcode Discogs doesn't know is remembered for a week
// (Discogs gets new submissions), a known one for six months.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { discogsFetch, type DiscogsSearchResult } from "@/lib/discogs";
import { safeCoverUrl } from "@/lib/albumWrites";
import { savePressingRows } from "@/lib/catalog";

export interface BarcodeCandidate {
  releaseId: string;
  masterId: string | null;
  title: string;
  artist: string;
  releaseYear: number | null;
  coverUrl: string | null;
  label: string | null;
  catalogNumber: string | null;
  format: string | null;
}

const KNOWN_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const UNKNOWN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SAVED = 25;

export class DiscogsLookupError extends Error {}

/** Digits only, and UPC-A (12 digits) as its EAN-13 twin, so both scans share one row. */
export function barcodeKey(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 12 ? `0${digits}` : digits;
}

export function toCandidate(item: DiscogsSearchResult): BarcodeCandidate {
  const fullTitle: string = item.title ?? "";
  const [artistPart, ...titleParts] = fullTitle.split(" - ");
  const masterId = item.master_id ? String(item.master_id) : null;
  return {
    releaseId: String(item.id),
    masterId: masterId && masterId !== "0" ? masterId : null,
    title: titleParts.length ? titleParts.join(" - ") : fullTitle,
    artist: artistPart || fullTitle,
    releaseYear: item.year ? parseInt(item.year) || null : null,
    coverUrl: safeCoverUrl(item.cover_image) ?? safeCoverUrl(item.thumb),
    label: item.label?.[0] ?? null,
    catalogNumber: item.catno && item.catno !== "none" ? item.catno : null,
    format: item.format?.[0] ?? null,
  };
}

async function searchDiscogs(barcode: string): Promise<DiscogsSearchResult[]> {
  const res = await discogsFetch(
    `/database/search?barcode=${encodeURIComponent(barcode)}&type=release&per_page=25`
  );
  if (!res.ok) throw new DiscogsLookupError(`Discogs API error (${res.status})`);
  const data = await res.json();
  return Array.isArray(data.results) ? data.results : [];
}

/**
 * Every Discogs release for this barcode, best match first. Answers from our
 * database when it can; otherwise asks Discogs and saves the answer.
 * Throws DiscogsLookupError when Discogs can't be reached and we have nothing saved.
 */
export async function lookupBarcode(
  raw: string,
  opts: { now?: Date } = {},
): Promise<{ candidates: BarcodeCandidate[]; fromCache: boolean }> {
  const code = barcodeKey(raw);
  const now = opts.now ?? new Date();

  const saved = await prisma.barcodeLookup.findUnique({ where: { code } });
  if (saved) {
    const candidates = saved.results as unknown as BarcodeCandidate[];
    const ttl = candidates.length > 0 ? KNOWN_TTL_MS : UNKNOWN_TTL_MS;
    if (now.getTime() - saved.fetchedAt.getTime() < ttl) return { candidates, fromCache: true };
  }

  let results: DiscogsSearchResult[];
  try {
    results = await searchDiscogs(code);
    // Discogs may have stored the UPC-A form (no leading 0)
    if (results.length === 0 && code.length === 13 && code.startsWith("0")) {
      results = await searchDiscogs(code.slice(1));
    }
  } catch (err) {
    // Discogs is down: an old answer beats no answer
    if (saved) return { candidates: saved.results as unknown as BarcodeCandidate[], fromCache: true };
    throw err instanceof DiscogsLookupError ? err : new DiscogsLookupError("Discogs lookup failed");
  }

  const candidates = results.slice(0, MAX_SAVED).map(toCandidate);
  const json = candidates as unknown as Prisma.InputJsonValue;
  await prisma.barcodeLookup
    .upsert({
      where: { code },
      create: { code, results: json, fetchedAt: now },
      update: { results: json, fetchedAt: now },
    })
    .catch(() => null); // saving is a nice-to-have
  await rememberPressings(code, candidates).catch(() => 0);
  return { candidates, fromCache: false };
}

/**
 * Pressings this barcode belongs to, for albums already in our catalog: saved
 * with the barcode, so the album page knows which pressing has which code.
 */
async function rememberPressings(code: string, candidates: BarcodeCandidate[]): Promise<number> {
  const masterIds = [...new Set(candidates.map((c) => c.masterId).filter((m): m is string => !!m))];
  const releaseIds = candidates.map((c) => c.releaseId);
  if (releaseIds.length === 0) return 0;
  const albums = await prisma.album.findMany({
    where: { OR: [{ discogsMasterId: { in: masterIds } }, { discogsReleaseId: { in: releaseIds } }] },
    select: { id: true, discogsMasterId: true, discogsReleaseId: true },
  });
  const rows = candidates.flatMap((c) => {
    const album = albums.find((a) => (c.masterId && a.discogsMasterId === c.masterId) || a.discogsReleaseId === c.releaseId);
    if (!album) return [];
    return [{
      albumId: album.id,
      source: "discogs" as const,
      discogsReleaseId: c.releaseId,
      title: c.title.slice(0, 300),
      label: c.label?.slice(0, 200) ?? null,
      catalogNumber: c.catalogNumber?.slice(0, 100) ?? null,
      country: null,
      year: c.releaseYear,
      format: c.format?.slice(0, 60) ?? null,
      barcode: code,
    }];
  });
  return savePressingRows(rows);
}
