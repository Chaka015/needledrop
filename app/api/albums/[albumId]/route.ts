import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

interface Params { params: Promise<{ albumId: string }> }

export async function PATCH(req: Request, { params }: Params) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { albumId } = await params;
  const body = await req.json();

  if (!Array.isArray(body.genres)) {
    return NextResponse.json({ error: "genres must be an array" }, { status: 400 });
  }

  // Until fan tags arrive (plan item 3.6), genres are one shared list, so keep
  // edits modest: only fans who own or have spun the record, and short lists.
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const album = await prisma.album.findUnique({ where: { id: albumId }, select: { id: true } });
  if (!album) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [owns, logged] = await Promise.all([
    prisma.collection.count({ where: { userId: user.id, albumId } }),
    prisma.listeningLog.count({ where: { userId: user.id, albumId, userDeleted: false } }),
  ]);
  if (owns === 0 && logged === 0) {
    return NextResponse.json(
      { error: "Add this record to your shelf or log a spin before editing its genres." },
      { status: 403 }
    );
  }

  const genres: string[] = [...new Set<string>(
    body.genres
      .map((g: unknown) => (typeof g === "string" ? g.trim().replace(/\s+/g, " ").slice(0, 40) : ""))
      .filter((g: string) => g.length > 0)
  )];
  if (genres.length > 10) {
    return NextResponse.json({ error: "Ten genres at most." }, { status: 400 });
  }

  await prisma.album.update({ where: { id: albumId }, data: { genres } });
  return NextResponse.json({ ok: true, genres });
}
