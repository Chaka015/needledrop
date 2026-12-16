import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { parseAlbumInput, upsertSharedAlbum } from "@/lib/albumWrites";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({ where: { clerkId } });
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const input = parseAlbumInput(body);
  if (!input) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }
  const condition = typeof body.condition === "string" ? body.condition.slice(0, 40) : null;
  const pressingId = typeof body.pressingId === "string" || typeof body.pressingId === "number"
    ? String(body.pressingId).slice(0, 40)
    : null;

  // Create the shared album, or fill only its empty fields
  const album = await upsertSharedAlbum(input);

  // Add to collection (ignore if already exists)
  const existing = await prisma.collection.findUnique({
    where: { userId_albumId: { userId: user.id, albumId: album.id } },
  });

  if (existing) {
    // Remember the scanned pressing if we didn't know it yet
    if (pressingId && !existing.pressingId) {
      const entry = await prisma.collection.update({
        where: { id: existing.id },
        data: { pressingId },
      });
      return NextResponse.json({ message: "Already in collection", entry, album });
    }
    return NextResponse.json({ message: "Already in collection", entry: existing, album });
  }

  const entry = await prisma.collection.create({
    data: {
      userId: user.id,
      albumId: album.id,
      condition,
      pressingId,
    },
  });

  return NextResponse.json({ entry, album });
}
