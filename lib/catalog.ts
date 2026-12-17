// Own the catalog: fill an album from Discogs and MusicBrainz once, keep the
// answer in our database, and read our copy from then on.
//
// House rules (see the "Own the catalog" tab of the team plan):
// - Ours first: pages read the Album and Pressing tables, not a live lookup.
// - Fill, never overwrite: a fan-facing field (cover, label, year, genres,
//   tracklist) is only filled when it's empty. Each source's own view
//   (discogsGenres, discogsStyles, mbGenres) is that source's, so it's refreshed.
// - Say where it came from: covers record coverSource, tracklists tracklistSource.
// - One matcher: a name search only counts when lib/matching.ts agrees.

import type { Album, Prisma } from "@prisma/client";
import { put } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { mbFetch } from "@/lib/musicbrainz";
import { discogsConfigured, discogsFetch } from "@/lib/discogs";
import { cleanDiscogsName, safeCoverUrl } from "@/lib/albumWrites";
import { bestMatch, nameScore, MIN_MATCH_SCORE } from "@/lib/matching";

export interface Track {
  position: string;
  title: string;
  lengthMs: number | null;
}

/** Refill albums whose catalog copy is older than this (in the background). */
export const CATALOG_STALE_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_PRESSINGS = 100;
const MAX_TRACKS = 200;

type FetchOpts = { signal?: AbortSignal };

/** A source answered (even "not found"), or couldn't be reached. */
type Answer<T> = { ok: true; value: T | null } | { ok: false };
const reached = <T>(value: T | null): Answer<T> => ({ ok: true, value });
const unreachable = { ok: false } as const;

function str(v: unknown, max = 300): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function yearOf(v: unknown): number | null {
  const n = parseInt(String(v ?? "").slice(0, 4), 10);
  return Number.isInteger(n) && n >= 1000 && n <= 2100 ? n : null;
}

/** "4:35" or "1:02:03" → milliseconds. */
export function parseDuration(v: unknown): number | null {
  const s = str(v, 20);
  if (!s || !/^\d+(:\d{1,2}){1,2}$/.test(s)) return null;
  const ms = s.split(":").reduce((acc, part) => acc * 60 + parseInt(part, 10), 0) * 1000;
  return ms > 0 ? ms : null;
}

function uniqueNames(list: unknown, max = 20): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((g) => str(typeof g === "object" && g ? (g as { name?: unknown }).name : g, 80)).filter((g): g is string => !!g))].slice(0, max);
}

// ── MusicBrainz ───────────────────────────────────────────────────────────

interface MBTrackJson { number?: string; position?: number; title?: string; length?: number | null }
interface MBReleaseJson {
  id: string;
  title?: string;
  date?: string;
  country?: string;
  barcode?: string | null;
  media?: { format?: string; tracks?: MBTrackJson[] }[];
  genres?: { name: string; count: number }[];
  "artist-credit"?: { name?: string; artist?: { id: string; name: string } }[];
  "release-group"?: { id: string; "first-release-date"?: string };
  "label-info"?: { "catalog-number"?: string; label?: { name: string } }[];
  "cover-art-archive"?: { front?: boolean };
}

export interface MBFacts {
  releaseId: string;
  releaseGroupId: string | null;
  artistMbid: string | null;
  tracks: Track[];
  genres: string[];
  coverUrl: string | null;
  pressing: PressingInput;
}

async function mbJson<T>(path: string, opts: FetchOpts): Promise<Answer<T>> {
  try {
    const res = await mbFetch(path, { revalidate: false, retries: 1, signal: opts.signal });
    if (res.status === 404 || res.status === 400) return reached<T>(null);
    if (!res.ok) return unreachable;
    return reached((await res.json()) as T);
  } catch {
    return unreachable;
  }
}

const quote = (s: string) => s.replace(/["\\]/g, " ").trim();

/** Which MusicBrainz release is this album? IDs first, then a matched name search. */
async function findMBRelease(album: Album, opts: FetchOpts): Promise<Answer<string>> {
  const known = album.mbReleaseId ?? album.mbid;
  if (known) return reached(known);

  if (album.mbReleaseGroupId) {
    const r = await mbJson<{ releases?: { id: string; status?: string }[] }>(
      `/release?release-group=${encodeURIComponent(album.mbReleaseGroupId)}&limit=25&fmt=json`, opts);
    if (!r.ok) return r;
    const releases = r.value?.releases ?? [];
    return reached((releases.find((x) => x.status === "Official") ?? releases[0])?.id ?? null);
  }

  const q = encodeURIComponent(`release:"${quote(album.title)}" AND artist:"${quote(album.artist)}"`);
  const r = await mbJson<{ releases?: MBReleaseJson[] }>(`/release/?query=${q}&limit=10&fmt=json`, opts);
  if (!r.ok) return r;
  const hit = bestMatch(album, r.value?.releases ?? [], (x) => ({
    title: x.title ?? "",
    artist: x["artist-credit"]?.map((c) => c.name ?? c.artist?.name ?? "").join(" ") ?? "",
  }));
  return reached(hit?.id ?? null);
}

export function mbFactsFromRelease(rel: MBReleaseJson): MBFacts {
  const tracks: Track[] = (rel.media ?? [])
    .flatMap((m, disc, all) =>
      (m.tracks ?? []).map((t, i) => ({
        position: str(t.number, 10) ?? (all.length > 1 ? `${disc + 1}-${i + 1}` : String(i + 1)),
        title: str(t.title) ?? "Untitled",
        lengthMs: typeof t.length === "number" && t.length > 0 ? t.length : null,
      })))
    .slice(0, MAX_TRACKS);
  const genres = (rel.genres ?? [])
    .filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((g) => g.name);
  const rgId = rel["release-group"]?.id ?? null;
  const labelInfo = rel["label-info"]?.[0];
  return {
    releaseId: rel.id,
    releaseGroupId: rgId,
    artistMbid: rel["artist-credit"]?.[0]?.artist?.id ?? null,
    tracks,
    genres,
    coverUrl: rel["cover-art-archive"]?.front ? `https://coverartarchive.org/release/${rel.id}/front` : null,
    pressing: {
      source: "musicbrainz",
      mbReleaseId: rel.id,
      title: str(rel.title),
      label: str(labelInfo?.label?.name, 200),
      catalogNumber: str(labelInfo?.["catalog-number"], 100),
      country: str(rel.country, 40),
      year: yearOf(rel.date),
      format: str(rel.media?.[0]?.format, 60),
      barcode: str(rel.barcode, 40),
    },
  };
}

async function fetchMBFacts(album: Album, opts: FetchOpts): Promise<Answer<MBFacts>> {
  const id = await findMBRelease(album, opts);
  if (!id.ok || !id.value) return id.ok ? reached<MBFacts>(null) : unreachable;
  const r = await mbJson<MBReleaseJson>(
    `/release/${encodeURIComponent(id.value)}?inc=recordings+genres+release-groups+artist-credits+labels&fmt=json`, opts);
  if (!r.ok) return r;
  return reached(r.value ? mbFactsFromRelease(r.value) : null);
}

/** The artist's MusicBrainz ID by name, only when the name really matches. */
async function findArtistMbid(name: string, opts: FetchOpts): Promise<Answer<string>> {
  const r = await mbJson<{ artists?: { id: string; name: string; type?: string }[] }>(
    `/artist?query=${encodeURIComponent(`artist:"${quote(name)}"`)}&limit=5&fmt=json`, opts);
  if (!r.ok) return r;
  const hit = (r.value?.artists ?? []).find(
    (a) => (!a.type || a.type === "Group" || a.type === "Person") && nameScore(a.name, name) >= MIN_MATCH_SCORE);
  return reached(hit?.id ?? null);
}

// ── Discogs ───────────────────────────────────────────────────────────────

interface DiscogsImage { type?: string; uri?: string; uri150?: string }
interface DiscogsTrackJson { position?: string; title?: string; duration?: string; type_?: string }
interface DiscogsMain {
  title?: string;
  year?: number;
  country?: string;
  genres?: string[];
  styles?: string[];
  images?: DiscogsImage[];
  tracklist?: DiscogsTrackJson[];
  labels?: { name?: string; catno?: string }[];
  formats?: { name?: string }[];
  identifiers?: { type?: string; value?: string }[];
}
interface DiscogsVersionJson {
  id: number;
  title?: string;
  country?: string;
  released?: string;
  label?: string;
  catno?: string;
  format?: string;
  major_formats?: string[];
}

export interface DiscogsFacts {
  genres: string[];
  styles: string[];
  tracks: Track[];
  year: number | null;
  coverUrl: string | null;
  coverThumbUrl: string | null;
  pressings: PressingInput[];
}

async function discogsJson<T>(path: string, opts: FetchOpts): Promise<Answer<T>> {
  try {
    const res = await discogsFetch(path, { revalidate: false, retries: 1, signal: opts.signal });
    if (res.status === 404) return reached<T>(null);
    if (!res.ok) return unreachable;
    return reached((await res.json()) as T);
  } catch {
    return unreachable;
  }
}

function discogsTracks(list: DiscogsTrackJson[] | undefined): Track[] {
  return (list ?? [])
    .filter((t) => !t.type_ || t.type_ === "track")
    .map((t, i) => ({
      position: str(t.position, 10) ?? String(i + 1),
      title: str(t.title) ?? "Untitled",
      lengthMs: parseDuration(t.duration),
    }))
    .slice(0, MAX_TRACKS);
}

function discogsCover(images: DiscogsImage[] | undefined) {
  const img = images?.find((i) => i.type === "primary") ?? images?.[0];
  return { coverUrl: safeCoverUrl(img?.uri), coverThumbUrl: safeCoverUrl(img?.uri150) };
}

export function discogsVersionToPressing(v: DiscogsVersionJson): PressingInput {
  return {
    source: "discogs",
    discogsReleaseId: String(v.id),
    title: str(v.title),
    label: v.label ? cleanDiscogsName(v.label).slice(0, 200) : null,
    catalogNumber: v.catno && v.catno.toLowerCase() !== "none" ? v.catno.slice(0, 100) : null,
    country: str(v.country, 40),
    year: yearOf(v.released),
    format: str(v.major_formats?.[0] ?? v.format, 60),
    barcode: null,
  };
}

async function fetchDiscogsFacts(album: Album, opts: FetchOpts): Promise<Answer<DiscogsFacts>> {
  if (!discogsConfigured()) return reached<DiscogsFacts>(null);

  if (album.discogsMasterId) {
    const id = encodeURIComponent(album.discogsMasterId);
    const master = await discogsJson<DiscogsMain>(`/masters/${id}`, opts);
    if (!master.ok) return master;
    if (!master.value) return reached<DiscogsFacts>(null);
    const versions = await discogsJson<{ versions?: DiscogsVersionJson[] }>(
      `/masters/${id}/versions?per_page=${MAX_PRESSINGS}&sort=released&sort_order=asc`, opts);
    const m = master.value;
    return reached({
      genres: uniqueNames(m.genres),
      styles: uniqueNames(m.styles),
      tracks: discogsTracks(m.tracklist),
      year: yearOf(m.year),
      ...discogsCover(m.images),
      // Versions failing isn't fatal: the master's facts still count
      pressings: versions.ok ? (versions.value?.versions ?? []).slice(0, MAX_PRESSINGS).map(discogsVersionToPressing) : [],
    });
  }

  if (album.discogsReleaseId) {
    const r = await discogsJson<DiscogsMain>(`/releases/${encodeURIComponent(album.discogsReleaseId)}`, opts);
    if (!r.ok || !r.value) return r.ok ? reached<DiscogsFacts>(null) : unreachable;
    const rel = r.value;
    const barcode = rel.identifiers?.find((i) => i.type === "Barcode")?.value?.replace(/\D/g, "") || null;
    return reached({
      genres: uniqueNames(rel.genres),
      styles: uniqueNames(rel.styles),
      tracks: discogsTracks(rel.tracklist),
      year: yearOf(rel.year),
      ...discogsCover(rel.images),
      pressings: [{
        source: "discogs",
        discogsReleaseId: album.discogsReleaseId,
        title: str(rel.title),
        label: rel.labels?.[0]?.name ? cleanDiscogsName(rel.labels[0].name).slice(0, 200) : null,
        catalogNumber: str(rel.labels?.[0]?.catno, 100),
        country: str(rel.country, 40),
        year: yearOf(rel.year),
        format: str(rel.formats?.[0]?.name, 60),
        barcode: barcode ? barcode.slice(0, 40) : null,
      }],
    });
  }

  return reached<DiscogsFacts>(null);
}

// ── Covers ────────────────────────────────────────────────────────────────

/** Where a cover URL came from, by its host. */
export function coverSourceOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    if (/(^|\.)discogs\.com$/.test(host)) return "discogs";
    if (/(^|\.)coverartarchive\.org$/.test(host) || /(^|\.)archive\.org$/.test(host)) return "coverartarchive";
    if (host === "i.scdn.co") return "spotify";
    if (/(^|\.)public\.blob\.vercel-storage\.com$/.test(host)) return "fan";
    return null;
  } catch {
    return null;
  }
}

/** The small version of a cover, where the source has one at a known address. */
export function coverThumbFor(url: string | null | undefined): string | null {
  if (!url) return null;
  // Cover Art Archive serves 250px versions next to every image
  if (/^https:\/\/coverartarchive\.org\/release(-group)?\/[0-9a-f-]{36}\/front$/i.test(url)) return `${url}-250`;
  return null;
}

/** Check a cover is really an image before we save it. */
export async function coverLooksReal(url: string, opts: FetchOpts = {}): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: opts.signal, cache: "no-store" });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") ?? "";
    const size = Number(res.headers.get("content-length") ?? "");
    // Discogs' blank spacer is a few dozen bytes
    return type.startsWith("image/") && !(Number.isFinite(size) && size > 0 && size < 200);
  } catch {
    return false;
  }
}

/** Our copy of a cover is only ever the small version: this is the most we keep. */
export const MAX_COVER_COPY_BYTES = 150 * 1024;
const COPY_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/**
 * Keep our own copy of the small version of a cover in Vercel Blob, so lists
 * still have art if a source moves or blocks its images. Never the full-size
 * cover (Jordan, 2026-12-17: low quality versions only). Returns the copy's
 * address, or null when there's no small version, it isn't an image, it's too
 * big, or storage isn't set up.
 */
export async function copySmallCover(albumId: string, smallUrl: string | null, opts: FetchOpts = {}): Promise<string | null> {
  if (!smallUrl || !process.env.BLOB_READ_WRITE_TOKEN || !safeCoverUrl(smallUrl)) return null;
  try {
    const res = await fetch(smallUrl, { redirect: "follow", signal: opts.signal, cache: "no-store" });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    const ext = COPY_TYPES[type];
    if (!ext) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 200 || bytes.length > MAX_COVER_COPY_BYTES) return null;
    const blob = await put(`covers/${albumId}.${ext}`, bytes, {
      access: "public",
      contentType: type,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return blob.url;
  } catch {
    return null;
  }
}

// ── Pressings ─────────────────────────────────────────────────────────────

export interface PressingInput {
  source: "discogs" | "musicbrainz";
  discogsReleaseId?: string | null;
  mbReleaseId?: string | null;
  title: string | null;
  label: string | null;
  catalogNumber: string | null;
  country: string | null;
  year: number | null;
  format: string | null;
  barcode: string | null;
}

/** Save pressings we don't have yet, and fill a missing barcode on ones we do. */
export async function savePressings(albumId: string, pressings: PressingInput[]): Promise<number> {
  return savePressingRows(pressings.map((p) => ({ ...p, albumId })));
}

/** Same, for pressings of several albums in one go (the Discogs import). */
export async function savePressingRows(pressings: (PressingInput & { albumId: string })[]): Promise<number> {
  const rows = pressings.filter((p) => p.discogsReleaseId || p.mbReleaseId);
  if (rows.length === 0) return 0;
  const created = await prisma.pressing.createMany({
    data: rows.map((p) => ({ ...p, discogsReleaseId: p.discogsReleaseId ?? null, mbReleaseId: p.mbReleaseId ?? null })),
    skipDuplicates: true,
  });
  for (const p of rows.filter((r) => r.barcode)) {
    const where = p.discogsReleaseId ? { discogsReleaseId: p.discogsReleaseId } : { mbReleaseId: p.mbReleaseId };
    await prisma.pressing.updateMany({ where: { ...where, barcode: null }, data: { barcode: p.barcode } });
  }
  return created.count;
}

// ── Fill one album ────────────────────────────────────────────────────────

export interface FillResult {
  /** Both sources answered (found or not), so the album is marked filled. */
  complete: boolean;
  filled: string[];
  pressingsAdded: number;
}

/** Album fields to write from what the sources said. Pure, so it can be tested on its own. */
export function planAlbumFill(
  album: Album,
  mb: MBFacts | null,
  discogs: DiscogsFacts | null,
  extra: { artistMbid?: string | null; coverChecked?: { url: string; source: string; thumb: string | null } | null } = {},
): Prisma.AlbumUpdateInput {
  const data: Prisma.AlbumUpdateInput = {};
  const hasTracks = Array.isArray(album.tracklist) && album.tracklist.length > 0;

  if (mb) {
    if (!album.mbid) data.mbid = mb.releaseId;
    if (!album.mbReleaseId) data.mbReleaseId = mb.releaseId;
    if (!album.mbReleaseGroupId && mb.releaseGroupId) data.mbReleaseGroupId = mb.releaseGroupId;
    if (!album.artistMbid && mb.artistMbid) data.artistMbid = mb.artistMbid;
    data.mbGenres = mb.genres;
    if (!hasTracks && mb.tracks.length > 0) {
      data.tracklist = mb.tracks as unknown as Prisma.InputJsonValue;
      data.tracklistSource = "musicbrainz";
      const total = mb.tracks.reduce((s, t) => s + (t.lengthMs ?? 0), 0);
      if (album.durationMs == null && total > 0 && mb.tracks.every((t) => t.lengthMs)) data.durationMs = BigInt(total);
    }
  }
  if (!album.artistMbid && !data.artistMbid && extra.artistMbid) data.artistMbid = extra.artistMbid;

  if (discogs) {
    data.discogsGenres = discogs.genres;
    data.discogsStyles = discogs.styles;
    if (!hasTracks && !data.tracklist && discogs.tracks.length > 0) {
      data.tracklist = discogs.tracks as unknown as Prisma.InputJsonValue;
      data.tracklistSource = "discogs";
    }
    if (album.releaseYear == null && discogs.year) data.releaseYear = discogs.year;
    if (!album.genre && discogs.genres[0]) data.genre = discogs.genres[0];
  }

  // Fan-facing genres: fill only when empty (fans edit these with the genre editor)
  if (album.genres.length === 0) {
    const genres = mb?.genres.length ? mb.genres : discogs ? [...discogs.genres, ...discogs.styles].slice(0, 8) : [];
    if (genres.length > 0) data.genres = genres;
  }

  // Covers: say where the one we have came from; fill a missing one only after checking it
  if (album.coverUrl) {
    if (!album.coverSource) {
      const source = coverSourceOf(album.coverUrl);
      if (source) data.coverSource = source;
    }
    if (!album.coverThumbUrl) {
      // A Discogs cover's small version comes from the record's Discogs images
      const thumb = coverThumbFor(album.coverUrl) ??
        (discogs?.coverThumbUrl && coverSourceOf(album.coverUrl) === "discogs" ? discogs.coverThumbUrl : null);
      if (thumb) data.coverThumbUrl = thumb;
    }
  } else if (extra.coverChecked) {
    data.coverUrl = extra.coverChecked.url;
    data.coverSource = extra.coverChecked.source;
    if (extra.coverChecked.thumb) data.coverThumbUrl = extra.coverChecked.thumb;
  }
  return data;
}

/**
 * Fill one album from MusicBrainz and Discogs and save the answer. Never
 * throws for a source problem: an album whose sources couldn't be reached is
 * left unmarked, so the next visit (or the backfill script) tries again.
 */
export async function fillAlbumFromSources(albumId: string, opts: FetchOpts & { now?: Date } = {}): Promise<FillResult> {
  const album = await prisma.album.findUnique({ where: { id: albumId } });
  if (!album) return { complete: false, filled: [], pressingsAdded: 0 };

  // The two sources in parallel; each source's own calls go one after another
  // (MusicBrainz asks for about one call a second). A release found by ID is
  // trusted; one found by name already passed the matcher in findMBRelease.
  const [mb, discogs] = await Promise.all([fetchMBFacts(album, opts), fetchDiscogsFacts(album, opts)]);
  const mbUsable = mb.ok ? mb.value : null;
  const discogsFacts = discogs.ok ? discogs.value : null;

  let artistMbid: string | null = null;
  let artistAnswered = true;
  if (!album.artistMbid && !mbUsable?.artistMbid) {
    const a = await findArtistMbid(album.artist, opts);
    artistAnswered = a.ok;
    artistMbid = a.ok ? a.value : null;
  }

  let coverChecked: { url: string; source: string; thumb: string | null } | null = null;
  if (!album.coverUrl) {
    const options = [
      mbUsable?.releaseGroupId && { url: `https://coverartarchive.org/release-group/${mbUsable.releaseGroupId}/front`, source: "coverartarchive" },
      mbUsable?.coverUrl && { url: mbUsable.coverUrl, source: "coverartarchive" },
      discogsFacts?.coverUrl && { url: discogsFacts.coverUrl, source: "discogs", thumb: discogsFacts.coverThumbUrl },
    ].filter((o): o is { url: string; source: string; thumb?: string | null } => !!o);
    for (const o of options) {
      if (await coverLooksReal(o.url, opts)) {
        coverChecked = { url: o.url, source: o.source, thumb: o.thumb ?? coverThumbFor(o.url) };
        break;
      }
    }
  }

  const complete = mb.ok && discogs.ok && artistAnswered;
  const data = planAlbumFill(album, mbUsable, discogsFacts, { artistMbid, coverChecked });
  if (complete) data.catalogFetchedAt = opts.now ?? new Date();

  if (Object.keys(data).length > 0) {
    try {
      await prisma.album.update({ where: { id: album.id }, data });
    } catch (err) {
      // Another album already claims that release group (a duplicate for the merge script): keep the rest
      if ((err as { code?: string }).code !== "P2002") throw err;
      delete data.mbReleaseGroupId;
      await prisma.album.update({ where: { id: album.id }, data });
    }
  }

  // Our own copy of the small cover, once there is one to copy
  const current = await prisma.album.findUnique({ where: { id: album.id }, select: { coverThumbUrl: true, coverCopyUrl: true } });
  if (current && !current.coverCopyUrl && current.coverThumbUrl) {
    const copy = await copySmallCover(album.id, current.coverThumbUrl, opts);
    if (copy) await prisma.album.update({ where: { id: album.id }, data: { coverCopyUrl: copy } });
  }

  const pressings = [...(discogsFacts?.pressings ?? [])];
  if (mbUsable) pressings.push(mbUsable.pressing);
  const pressingsAdded = await savePressings(album.id, pressings);

  return { complete, filled: Object.keys(data), pressingsAdded };
}

/** Whether the album page should fill this album now (never filled) or in the background (stale). */
export function catalogState(album: Pick<Album, "catalogFetchedAt">, now = new Date()): "fresh" | "stale" | "never" {
  if (!album.catalogFetchedAt) return "never";
  return now.getTime() - album.catalogFetchedAt.getTime() > CATALOG_STALE_MS ? "stale" : "fresh";
}

/** The stored tracklist, safely typed. */
export function storedTracks(value: Prisma.JsonValue | null): Track[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((t) => {
    if (!t || typeof t !== "object" || Array.isArray(t)) return [];
    const o = t as Record<string, unknown>;
    const title = str(o.title);
    if (!title) return [];
    return [{ position: str(o.position, 10) ?? "", title, lengthMs: typeof o.lengthMs === "number" ? o.lengthMs : null }];
  });
}
