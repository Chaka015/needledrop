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

/** Create the shared album, or fill in its empty fields. Never overwrites. */
export async function upsertSharedAlbum(input: AlbumInput): Promise<Album> {
  const existing = await prisma.album.findUnique({ where: { discogsId: input.discogsId } });
  if (existing) {
    const data = fillEmptyFields(existing, input);
    if (Object.keys(data).length === 0) return existing;
    return prisma.album.update({ where: { id: existing.id }, data });
  }
  try {
    return await prisma.album.create({
      data: {
        discogsId: input.discogsId,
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
      const row = await prisma.album.findUnique({ where: { discogsId: input.discogsId } });
      if (row) return row;
    }
    throw err;
  }
}
