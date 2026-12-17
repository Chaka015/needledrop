import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { discogsConfigured, discogsFetch } from "@/lib/discogs";
import { cleanDiscogsName, fillEmptyFields, safeCoverUrl, sameRecord, upsertSharedAlbum } from "@/lib/albumWrites";
import { savePressingRows, type PressingInput } from "@/lib/catalog";

// Each request imports a few pages and tells the client where to carry on,
// so a big collection never runs into the function time limit.
export const maxDuration = 60;

const PER_PAGE = 100;
const PAGES_PER_REQUEST = 5;
// Discogs usernames: letters, numbers, dot, dash, underscore.
const DISCOGS_USERNAME = /^[A-Za-z0-9._-]{1,64}$/;

interface DiscogsCollectionItem {
  id: number;
  basic_information: {
    id: number;
    master_id?: number;
    title?: string;
    year?: number;
    cover_image?: string;
    thumb?: string;
    artists?: { name: string; join?: string }[];
    labels?: { name: string; catno?: string }[];
    genres?: string[];
    styles?: string[];
    formats?: { name?: string }[];
  };
}

function artistName(artists: { name: string; join?: string }[] | undefined): string {
  if (!artists?.length) return "Unknown Artist";
  return artists
    .map((a, i) => {
      const name = cleanDiscogsName(a.name);
      const join = i < artists.length - 1 ? (a.join?.trim() || ",") : "";
      return join === "," ? `${name},` : join ? `${name} ${join}` : name;
    })
    .join(" ")
    .slice(0, 300);
}

function toAlbum(item: DiscogsCollectionItem) {
  const info = item.basic_information;
  const genres = [...new Set([...(info.genres ?? []), ...(info.styles ?? [])])].slice(0, 20);
  const cover = info.cover_image && !info.cover_image.includes("spacer.gif") ? info.cover_image : info.thumb;
  const releaseId = String(info.id);
  const masterId = info.master_id && info.master_id > 0 ? String(info.master_id) : null;
  return {
    // One album per record: keyed by the master; the pressing goes on the shelf
    discogsId: masterId ?? releaseId,
    discogsMasterId: masterId,
    discogsReleaseId: masterId ? null : releaseId,
    pressingId: releaseId,
    title: (info.title ?? "Unknown Album").slice(0, 300),
    artist: artistName(info.artists),
    releaseYear: info.year && info.year > 0 ? info.year : null,
    coverUrl: safeCoverUrl(cover),
    // Discogs' own small version, and where the cover came from
    coverThumbUrl: safeCoverUrl(info.thumb),
    coverSource: safeCoverUrl(cover) ? "discogs" : null,
    label: info.labels?.[0]?.name ? cleanDiscogsName(info.labels[0].name).slice(0, 200) : null,
    genre: info.genres?.[0] ?? null,
    genres,
  };
}

/** The exact pressing a fan owns, for our Pressing table. */
function toPressing(item: DiscogsCollectionItem): PressingInput {
  const info = item.basic_information;
  const catno = info.labels?.[0]?.catno;
  return {
    source: "discogs",
    discogsReleaseId: String(info.id),
    title: info.title ? info.title.slice(0, 300) : null,
    label: info.labels?.[0]?.name ? cleanDiscogsName(info.labels[0].name).slice(0, 200) : null,
    catalogNumber: catno && catno.toLowerCase() !== "none" ? catno.slice(0, 100) : null,
    country: null, // not in Discogs' collection listing; filled from the master's versions
    year: info.year && info.year > 0 ? info.year : null,
    format: info.formats?.[0]?.name?.slice(0, 60) ?? null,
    barcode: null,
  };
}

function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return fail("Unauthorized", 401);

  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
  if (!user) return fail("User not found", 404);

  if (!discogsConfigured()) return fail("Discogs import isn't available right now.", 503);

  const body = await req.json().catch(() => null);
  const discogsUsername = typeof body?.discogsUsername === "string" ? body.discogsUsername.trim() : "";
  if (!DISCOGS_USERNAME.test(discogsUsername)) {
    return fail("That doesn't look like a Discogs username. It's the name in your Discogs profile link.", 400);
  }
  const startPage = Number.isInteger(body?.page) && body.page > 0 ? body.page : 1;

  let page = startPage;
  let totalPages = startPage;
  let totalItems = 0;
  let imported = 0;
  let skipped = 0;

  while (page <= totalPages && page < startPage + PAGES_PER_REQUEST) {
    let res: Response;
    try {
      res = await discogsFetch(
        `/users/${encodeURIComponent(discogsUsername)}/collection/folders/0/releases?per_page=${PER_PAGE}&page=${page}&sort=added&sort_order=asc`,
        { revalidate: false }
      );
    } catch {
      return fail("Couldn't reach Discogs. Try again in a minute.", 502, { imported, skipped, resumePage: page });
    }

    if (!res.ok) {
      const resumeInfo = { imported, skipped, resumePage: page };
      if (res.status === 404) {
        return fail(`We couldn't find a Discogs collector called "${discogsUsername}". Check the spelling in your Discogs profile link.`, 404, resumeInfo);
      }
      if (res.status === 401 || res.status === 403) {
        return fail("That Discogs collection is private. Make it public in Discogs (Settings → Privacy), import, then switch it back if you like.", 403, resumeInfo);
      }
      if (res.status === 429) {
        return fail("Discogs asked us to slow down. Give it a minute, then carry on where you left off.", 429, resumeInfo);
      }
      return fail("Discogs had a problem answering. Try again in a minute.", 502, resumeInfo);
    }

    const data = await res.json();
    totalPages = Math.max(1, data.pagination?.pages ?? 1);
    totalItems = data.pagination?.items ?? totalItems;
    const items: DiscogsCollectionItem[] = Array.isArray(data.releases) ? data.releases : [];

    // One album per record on this page; the first pressing seen goes on the shelf.
    const byKey = new Map<string, ReturnType<typeof toAlbum>>();
    for (const item of items) {
      if (item?.basic_information?.id) {
        const album = toAlbum(item);
        if (!byKey.has(album.discogsId)) byKey.set(album.discogsId, album);
      }
    }
    const rows = [...byKey.values()];

    if (rows.length > 0) {
      // Find what we already have, by the identity columns and by older slugs
      // (albums saved by release ID before one-album-per-record).
      const masterIds = rows.map((r) => r.discogsMasterId).filter((m): m is string => !!m);
      const releaseIds = rows.map((r) => r.pressingId);
      const known = await prisma.album.findMany({
        where: {
          OR: [
            { discogsMasterId: { in: masterIds } },
            { discogsReleaseId: { in: releaseIds } },
            { discogsId: { in: [...masterIds, ...releaseIds] } },
          ],
        },
      });
      const findKnown = (r: (typeof rows)[number]) =>
        known.find((a) => r.discogsMasterId && a.discogsMasterId === r.discogsMasterId) ??
        known.find((a) => a.discogsReleaseId === r.pressingId) ??
        known.find((a) => a.discogsId === r.discogsId && sameRecord(a, r)) ??
        known.find((a) => a.discogsId === r.pressingId && sameRecord(a, r));

      const albumIdFor = new Map<string, string>(); // row key -> album id
      const missing: typeof rows = [];
      const fills: { id: string; data: ReturnType<typeof fillEmptyFields> }[] = [];
      for (const r of rows) {
        const hit = findKnown(r);
        if (!hit) { missing.push(r); continue; }
        albumIdFor.set(r.discogsId, hit.id);
        const data = fillEmptyFields(hit, r);
        if (Object.keys(data).length > 0) fills.push({ id: hit.id, data });
      }

      if (missing.length > 0) {
        await prisma.album.createMany({
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          data: missing.map(({ pressingId, ...album }) => album),
          skipDuplicates: true,
        });
        const created = await prisma.album.findMany({
          where: { discogsId: { in: missing.map((r) => r.discogsId) } },
          select: { id: true, discogsId: true, discogsMasterId: true, discogsReleaseId: true },
        });
        for (const r of missing) {
          // Only the row we just made (same IDs), never a different record that owns the slug
          const a = created.find((c) => c.discogsId === r.discogsId &&
            (r.discogsMasterId ? c.discogsMasterId === r.discogsMasterId : c.discogsReleaseId === r.discogsReleaseId));
          if (a) albumIdFor.set(r.discogsId, a.id);
        }
        // A slug held by a different record (rare): save those one at a time
        for (const r of missing.filter((m) => !albumIdFor.has(m.discogsId))) {
          const album = await upsertSharedAlbum({ ...r, mbid: null, mbReleaseGroupId: null, mbReleaseId: null });
          albumIdFor.set(r.discogsId, album.id);
        }
      }
      if (fills.length > 0) {
        await prisma.$transaction(fills.map((f) => prisma.album.update({ where: { id: f.id }, data: f.data })));
      }

      // Shelf: one insert, remembering the exact pressing.
      const shelf = rows
        .filter((r) => albumIdFor.has(r.discogsId))
        .map((r) => ({ userId: user.id, albumId: albumIdFor.get(r.discogsId)!, pressingId: r.pressingId }));
      const added = await prisma.collection.createMany({ data: shelf, skipDuplicates: true });

      // Every pressing on this page goes in our catalog, under its album
      const pressings = items.flatMap((item) => {
        const albumId = item?.basic_information?.id ? albumIdFor.get(toAlbum(item).discogsId) : undefined;
        return albumId ? [{ ...toPressing(item), albumId }] : [];
      });
      await savePressingRows(pressings).catch(() => 0);
      imported += added.count;
      skipped += shelf.length - added.count;
    }

    page++;

    // Discogs allows 60 calls a minute; only pause when we're close to it.
    const remaining = Number(res.headers.get("x-discogs-ratelimit-remaining"));
    if (Number.isFinite(remaining) && remaining < 5 && page <= totalPages) {
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }

  return NextResponse.json({
    imported,
    skipped,
    totalItems,
    totalPages,
    nextPage: page <= totalPages ? page : null,
  });
}
