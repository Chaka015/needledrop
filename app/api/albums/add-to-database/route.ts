import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import type { Album } from "@prisma/client";
import { NextResponse } from "next/server";
import { fillEmptyFields, parseAlbumInput } from "@/lib/albumWrites";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const {
    title,
    artist,
    releaseYear,
    coverUrl,
    label,
    catalogNumber,
    formats,
    genreTags,
    spotifyId,
    mbid,
    visibility = "hidden",
  } = await req.json();

  if (!title || !artist) {
    return NextResponse.json({ error: "Title and artist are required" }, { status: 400 });
  }

  let discogsId: string;
  if (spotifyId) {
    discogsId = `spotify:album:${spotifyId}`;
  } else if (mbid) {
    discogsId = `mb:${mbid}`;
  } else {
    discogsId = `catalog:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  const clean = parseAlbumInput({ discogsId, title, artist, releaseYear, coverUrl, label, mbid });
  if (!clean) {
    return NextResponse.json({ error: "Title and artist are required" }, { status: 400 });
  }
  const safeCatalogNumber = typeof catalogNumber === "string" ? catalogNumber.trim().slice(0, 100) || null : null;
  const safeVisibility = visibility === "public" ? "public" : "hidden";

  // An album that already exists is shared: fill in what's missing, never overwrite.
  const fillExisting = (existing: Album) =>
    prisma.album.update({
      where: { id: existing.id },
      data: {
        ...fillEmptyFields(existing, clean),
        ...(!existing.catalogNumber && safeCatalogNumber ? { catalogNumber: safeCatalogNumber } : {}),
        ...(existing.formats == null && Array.isArray(formats) ? { formats: formats.slice(0, 10) } : {}),
        ...(existing.genreTags == null && Array.isArray(genreTags) ? { genreTags: genreTags.slice(0, 20) } : {}),
        ...(!existing.spotifyId && spotifyId ? { spotifyId: String(spotifyId).slice(0, 64) } : {}),
        isInCatalog: true,
      },
    });

  const existing = await prisma.album.findUnique({ where: { discogsId } });
  let album: Album;
  if (existing) {
    album = await fillExisting(existing);
  } else {
    try {
      album = await prisma.album.create({
        data: {
          discogsId,
          title: clean.title,
          artist: clean.artist,
          releaseYear: clean.releaseYear,
          coverUrl: clean.coverUrl,
          label: clean.label,
          catalogNumber: safeCatalogNumber,
          formats: Array.isArray(formats) ? formats.slice(0, 10) : undefined,
          genreTags: Array.isArray(genreTags) ? genreTags.slice(0, 20) : undefined,
          spotifyId: spotifyId ? String(spotifyId).slice(0, 64) : null,
          isInCatalog: true,
          visibility: safeVisibility,
          mbid: clean.mbid,
        },
      });
    } catch (err) {
      // Someone else added it a moment ago: fill theirs instead.
      if ((err as { code?: string }).code !== "P2002") throw err;
      const row = await prisma.album.findUnique({ where: { discogsId } });
      if (!row) throw err;
      album = await fillExisting(row);
    }
  }

  return NextResponse.json({
    album: { ...album, durationMs: album.durationMs !== null ? Number(album.durationMs) : null },
  });
}
