import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { albumDurationMs } from "@/lib/duration";
import { parseAlbumInput, upsertSharedAlbum } from "@/lib/albumWrites";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({ where: { clerkId } });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const input = parseAlbumInput(body);
  if (!input) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }
  const { rating, review, format, source } = body;

  // Create the shared album, or fill only its empty fields
  const album = await upsertSharedAlbum(input);

  // Saved on the album after the first lookup, so repeat spins skip MusicBrainz
  const durationMs = await albumDurationMs(album);

  const logSource = source === "streaming" ? "streaming" : "physical";

  const log = await prisma.listeningLog.create({
    data: {
      userId: user.id,
      albumId: album.id,
      rating: rating ?? null,
      review: review ?? null,
      format: format ?? null,
      source: logSource,
      durationMs: BigInt(durationMs),
    },
  });

  // Keep Now Spinning in sync with the latest manual log
  await prisma.user.update({
    where: { id: user.id },
    data: {
      nowSpinning:       album.id,
      nowSpinningAt:     new Date(),
      nowSpinningSource: logSource,
    },
  });

  return NextResponse.json({
    log: { ...log, durationMs: log.durationMs !== null ? Number(log.durationMs) : null },
    album: { ...album, durationMs: album.durationMs !== null ? Number(album.durationMs) : null },
  });
}
