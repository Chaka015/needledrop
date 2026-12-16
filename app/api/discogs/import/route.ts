import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { discogsConfigured, discogsFetch } from "@/lib/discogs";
import { cleanDiscogsName, fillEmptyFields, safeCoverUrl } from "@/lib/albumWrites";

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
  return {
    discogsId: String(info.id),
    title: (info.title ?? "Unknown Album").slice(0, 300),
    artist: artistName(info.artists),
    releaseYear: info.year && info.year > 0 ? info.year : null,
    coverUrl: safeCoverUrl(cover),
    label: info.labels?.[0]?.name ? cleanDiscogsName(info.labels[0].name).slice(0, 200) : null,
    genre: info.genres?.[0] ?? null,
    genres,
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

    // One row per release on this page (two copies of one pressing count once for now).
    const byId = new Map<string, ReturnType<typeof toAlbum>>();
    for (const item of items) {
      if (item?.basic_information?.id) {
        const album = toAlbum(item);
        byId.set(album.discogsId, album);
      }
    }
    const ids = [...byId.keys()];

    if (ids.length > 0) {
      // Albums: one lookup, create what's missing, fill only empty fields on the rest.
      const existing = await prisma.album.findMany({ where: { discogsId: { in: ids } } });
      const existingIds = new Set(existing.map((a) => a.discogsId));
      const missing = ids.filter((id) => !existingIds.has(id)).map((id) => byId.get(id)!);
      if (missing.length > 0) {
        await prisma.album.createMany({ data: missing, skipDuplicates: true });
      }
      const fills = existing
        .map((a) => ({ id: a.id, data: fillEmptyFields(a, byId.get(a.discogsId)!) }))
        .filter((f) => Object.keys(f.data).length > 0);
      if (fills.length > 0) {
        await prisma.$transaction(fills.map((f) => prisma.album.update({ where: { id: f.id }, data: f.data })));
      }

      // Shelf: one lookup for album ids, one insert.
      const albums = await prisma.album.findMany({ where: { discogsId: { in: ids } }, select: { id: true } });
      const created = await prisma.collection.createMany({
        data: albums.map((a) => ({ userId: user.id, albumId: a.id })),
        skipDuplicates: true,
      });
      imported += created.count;
      skipped += albums.length - created.count;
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
