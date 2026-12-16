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

  const input = parseAlbumInput(await req.json().catch(() => null));
  if (!input) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const album = await upsertSharedAlbum(input);

  const existing = await prisma.wantlist.findUnique({
    where: { userId_albumId: { userId: user.id, albumId: album.id } },
  });

  if (existing) {
    return NextResponse.json({ message: "Already in wantlist" });
  }

  await prisma.wantlist.create({
    data: { userId: user.id, albumId: album.id },
  });

  return NextResponse.json({ ok: true });
}
