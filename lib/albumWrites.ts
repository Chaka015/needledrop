// Shared album rows are everyone's. A fan action (import, add to shelf,
// wantlist, log a spin, dig) may create an album or fill in what's missing,
// but never overwrite what's already there: otherwise the last fan to touch
// a record decides everyone's cover, label and genre.

import type { Album, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Hosts we accept album covers from. Anything else is dropped. */
const COVER_HOSTS = [
  /(^|\.)discogs\.com$/,
  /(^|\.)coverartarchive\.org$/,
  /(^|\.)archive\.org$/,
  /^i\.scdn\.co$/,
];

export function safeCoverUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    // Discogs serves a blank 1px spacer.gif for releases with no image
    if (/spacer\.gif$/i.test(url.pathname)) return null;
    return COVER_HOSTS.some((re) => re.test(url.hostname)) ? url.toString() : null;
  } catch {
    return null;
  }
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

function year(value: unknown): number | null {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  return Number.isInteger(n) && n >= 1000 && n <= 2100 ? n : null;
}

/** Discogs disambiguates names like "Nirvana (2)"; fans shouldn't see that. */
export function cleanDiscogsName(name: string): string {
  return name.replace(/\s*\(\d+\)$/, "").trim();
}

export interface AlbumInput {
  discogsId: string;
  title: string;
  artist: string;
  releaseYear: number | null;
  coverUrl: string | null;
  label: string | null;
  genre: string | null;
  genres: string[];
  mbid: string | null;
  /** What the record is, where the caller knows (see findExistingAlbum). */
  discogsMasterId: string | null;
  discogsReleaseId: string | null;
  mbReleaseGroupId: string | null;
  mbReleaseId: string | null;
}

function discogsNumber(value: unknown): string | null {
  const s = text(value, 20);
  return s && /^\d+$/.test(s) && s !== "0" ? s : null;
}

function uuid(value: unknown): string | null {
  const s = text(value, 64);
  return s && /^[0-9a-f-]{36}$/i.test(s) ? s.toLowerCase() : null;
}

/** Read and clean the album fields a client sent. Returns null when the required ones are missing. */
export function parseAlbumInput(body: Record<string, unknown> | null | undefined): AlbumInput | null {
  if (!body) return null;
  const discogsId = text(body.discogsId, 200);
  const title = text(body.title, 300);
  const artist = text(body.artist, 300);
  if (!discogsId || !title || !artist) return null;
  const genre = text(body.genre, 80);
  const genres = Array.isArray(body.genres)
    ? [...new Set(body.genres.map((g) => text(g, 80)).filter((g): g is string => !!g))].slice(0, 20)
    : [];
  const mbid = text(body.mbid, 64);
  return {
    discogsId,
    title,
    artist,
    releaseYear: year(body.releaseYear),
    coverUrl: safeCoverUrl(body.coverUrl),
    label: text(body.label, 200),
    genre,
    genres,
    mbid: mbid && /^[0-9a-f-]{36}$/i.test(mbid) ? mbid : null,
    discogsMasterId: discogsNumber(body.discogsMasterId),
    discogsReleaseId: discogsNumber(body.discogsReleaseId),
    mbReleaseGroupId: uuid(body.mbReleaseGroupId),
    mbReleaseId: uuid(body.mbReleaseId),
  };
}

/** Only the fields that are empty on the shared row and that this input can fill. */
export function fillEmptyFields(existing: Album, input: Partial<AlbumInput>): Prisma.AlbumUpdateInput {
  const data: Prisma.AlbumUpdateInput = {};
  if (!existing.coverUrl && input.coverUrl) data.coverUrl = input.coverUrl;
  if (!existing.label && input.label) data.label = input.label;
  if (!existing.genre && input.genre) data.genre = input.genre;
  if (existing.genres.length === 0 && input.genres && input.genres.length > 0) data.genres = input.genres;
  if (existing.releaseYear == null && input.releaseYear) data.releaseYear = input.releaseYear;
  if (!existing.mbid && input.mbid) data.mbid = input.mbid;
  return data;
}

// ── One album per record ──────────────────────────────────────────────────
// A record is one album row however a fan found it (dig, scan, import,
// MusicBrainz). The exact pressing lives on the fan's Collection row
// (pressingId), not on the album. discogsId stays the album's URL slug: the
// Discogs master ID when there is one, else the release ID, else "mb:<id>".

function normalise(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
}

/**
 * Discogs master and release IDs share one number range, so an old album whose
 * slug is "1234" might be master 1234 or release 1234. Only trust a slug match
 * on a number when the title agrees too.
 */
export function sameRecord(a: { title: string }, b: { title: string }): boolean {
  const x = normalise(a.title);
  const y = normalise(b.title);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/** The slug a new album gets. */
export function albumSlug(input: Pick<AlbumInput, "discogsId" | "discogsMasterId" | "discogsReleaseId">): string {
  return input.discogsMasterId ?? input.discogsReleaseId ?? input.discogsId;
}

/** Identity columns to store: a release ID only for a record with no master (its pressing lives on the shelf). */
function identityFields(input: AlbumInput) {
  return {
    discogsMasterId: input.discogsMasterId,
    discogsReleaseId: input.discogsMasterId ? null : input.discogsReleaseId,
    mbReleaseGroupId: input.mbReleaseGroupId,
    mbReleaseId: input.mbReleaseId,
  };
}

/** Look the record up by every ID we know before anyone creates a second copy. */
export async function findExistingAlbum(input: AlbumInput): Promise<Album | null> {
  if (input.discogsMasterId) {
    const hit = await prisma.album.findUnique({ where: { discogsMasterId: input.discogsMasterId } });
    if (hit) return hit;
  }
  if (input.mbReleaseGroupId) {
    const hit = await prisma.album.findUnique({ where: { mbReleaseGroupId: input.mbReleaseGroupId } });
    if (hit) return hit;
  }
  if (input.discogsReleaseId) {
    const hit = await prisma.album.findFirst({ where: { discogsReleaseId: input.discogsReleaseId } });
    if (hit) return hit;
  }
  if (input.mbReleaseId) {
    const hit = await prisma.album.findFirst({ where: { mbReleaseId: input.mbReleaseId } });
    if (hit) return hit;
  }

  // Albums saved before these columns existed: match on the slug.
  const slugs = [
    input.discogsMasterId,
    input.discogsReleaseId,
    input.mbReleaseGroupId && `mb:${input.mbReleaseGroupId}`,
    input.mbReleaseId && `mb:${input.mbReleaseId}`,
  ].filter((s): s is string => !!s);
  for (const slug of slugs) {
    const hit = await prisma.album.findUnique({ where: { discogsId: slug } });
    if (hit && (!/^\d+$/.test(slug) || sameRecord(hit, input))) return hit;
  }

  const exact = await prisma.album.findUnique({ where: { discogsId: input.discogsId } });
  if (exact && (!/^\d+$/.test(input.discogsId) || sameRecord(exact, input))) return exact;

  // Merged away by scripts/merge-duplicate-albums.ts
  const moved = await prisma.albumRedirect.findUnique({ where: { discogsId: input.discogsId } });
  return moved ? prisma.album.findUnique({ where: { id: moved.albumId } }) : null;
}

/** Fill empty fields and any identity IDs we just learned. Never overwrites. */
async function fillAlbum(existing: Album, input: AlbumInput): Promise<Album> {
  const data = fillEmptyFields(existing, input);
  const ids = identityFields(input);
  const idData: Prisma.AlbumUpdateInput = {};
  if (!existing.discogsMasterId && ids.discogsMasterId) idData.discogsMasterId = ids.discogsMasterId;
  if (!existing.discogsMasterId && !existing.discogsReleaseId && ids.discogsReleaseId) idData.discogsReleaseId = ids.discogsReleaseId;
  if (!existing.mbReleaseGroupId && ids.mbReleaseGroupId) idData.mbReleaseGroupId = ids.mbReleaseGroupId;
  if (!existing.mbReleaseId && ids.mbReleaseId) idData.mbReleaseId = ids.mbReleaseId;

  if (Object.keys(data).length === 0 && Object.keys(idData).length === 0) return existing;
  try {
    return await prisma.album.update({ where: { id: existing.id }, data: { ...data, ...idData } });
  } catch (err) {
    // Another album already claims that ID (a duplicate the merge script will fold in): keep the fields only.
    if ((err as { code?: string }).code === "P2002") {
      return Object.keys(data).length ? prisma.album.update({ where: { id: existing.id }, data }) : existing;
    }
    throw err;
  }
}

/** Create the shared album, or fill in its empty fields. Never overwrites. */
export async function upsertSharedAlbum(input: AlbumInput): Promise<Album> {
  const existing = await findExistingAlbum(input);
  if (existing) return fillAlbum(existing, input);
  let slug = albumSlug(input);
  // A numeric slug held by a different record (a master and a release sharing
  // a number): give this one a prefixed slug instead.
  if (/^\d+$/.test(slug) && (await prisma.album.findUnique({ where: { discogsId: slug }, select: { id: true } }))) {
    slug = input.discogsMasterId ? `dm:${input.discogsMasterId}` : `dr:${slug}`;
  }
  try {
    return await prisma.album.create({
      data: {
        ...identityFields(input),
        discogsId: slug,
        title: input.title,
        artist: input.artist,
        releaseYear: input.releaseYear,
        coverUrl: input.coverUrl,
        label: input.label,
        genre: input.genre,
        genres: input.genres,
        mbid: input.mbid,
      },
    });
  } catch (err) {
    // Another request created it a moment ago: use theirs.
    if ((err as { code?: string }).code === "P2002") {
      const row = await findExistingAlbum({ ...input, discogsId: slug });
      if (row) return row;
    }
    throw err;
  }
}
