import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { discogsConfigured } from "@/lib/discogs";
import { lookupBarcode, type BarcodeCandidate } from "@/lib/barcodes";

export async function GET(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({ where: { clerkId } });
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const code = (searchParams.get("code") ?? "").replace(/\D/g, "");
  if (!code) {
    return NextResponse.json({ error: "Missing barcode" }, { status: 400 });
  }

  // Answered from our own BarcodeLookup table after the first scan of a record,
  // so a repeat scan never waits on Discogs (and works even if Discogs is down).
  let all: BarcodeCandidate[];
  try {
    all = (await lookupBarcode(code)).candidates;
  } catch (err) {
    const message = !discogsConfigured()
      ? "Missing Discogs token"
      : err instanceof Error ? err.message : "Discogs lookup failed";
    return NextResponse.json({ owned: null, candidates: [], error: message }, { status: 502 });
  }

  // Is it on the fan's shelf? Match the record (master), the exact pressing,
  // or an older album whose slug is either ID.
  const releaseIds = [...new Set(all.map((c) => c.releaseId))];
  const masterIds = [...new Set(all.map((c) => c.masterId).filter((m): m is string => !!m))];

  let owned = null;
  if (releaseIds.length > 0) {
    const entries = await prisma.collection.findMany({
      where: {
        userId: user.id,
        OR: [
          { pressingId: { in: releaseIds } },
          { album: { discogsMasterId: { in: masterIds } } },
          { album: { discogsReleaseId: { in: releaseIds } } },
          { album: { discogsId: { in: [...masterIds, ...releaseIds] } } },
        ],
      },
      include: { album: true },
    });
    if (entries.length > 0) {
      // Prefer the best-ranked Discogs match among owned albums
      const matches = (c: BarcodeCandidate, e: (typeof entries)[number]) =>
        e.pressingId === c.releaseId ||
        (c.masterId !== null && (e.album.discogsMasterId === c.masterId || e.album.discogsId === c.masterId)) ||
        e.album.discogsReleaseId === c.releaseId ||
        e.album.discogsId === c.releaseId;
      let match = null;
      for (const c of all) {
        match = entries.find((e) => matches(c, e))?.album ?? null;
        if (match) break;
      }
      const a = match ?? entries[0].album;
      owned = {
        id: a.id,
        discogsId: a.discogsId,
        title: a.title,
        artist: a.artist,
        coverUrl: a.coverUrl,
        releaseYear: a.releaseYear,
        label: a.label,
        genre: a.genre,
      };
    }
  }

  const seenMasters = new Set<string>();
  const candidates: BarcodeCandidate[] = [];
  for (const c of all) {
    if (c.masterId) {
      if (seenMasters.has(c.masterId)) continue;
      seenMasters.add(c.masterId);
    }
    candidates.push(c);
    if (candidates.length === 5) break;
  }

  return NextResponse.json({ owned, candidates });
}
