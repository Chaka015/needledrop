import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const albumId: string | null = typeof body?.albumId === "string" && body.albumId ? body.albumId : null;
  const source = body?.source;
  const format = typeof body?.format === "string" ? body.format.slice(0, 40) : null;
  const logSource = source === "streaming" ? "streaming" : "physical";

  // Only real albums can be Now Spinning.
  if (albumId) {
    const album = await prisma.album.findUnique({ where: { id: albumId }, select: { id: true } });
    if (!album) return NextResponse.json({ error: "Album not found" }, { status: 404 });
  }

  const user = await prisma.user.update({
    where: { clerkId },
    data: {
      nowSpinning: albumId ?? null,
      nowSpinningSource: albumId ? logSource : null,
      nowSpinningAt: albumId ? new Date() : null,
    },
    select: { id: true },
  });

  if (albumId) {
    await prisma.listeningLog.create({
      data: {
        userId: user.id,
        albumId,
        source: logSource,
        format: logSource === "physical" ? format : null,
        playedAt: new Date(),
      },
    });
  }

  return NextResponse.json({ ok: true });
}
