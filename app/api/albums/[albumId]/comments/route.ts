import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

interface Params { params: Promise<{ albumId: string }> }

export async function GET(_req: Request, { params }: Params) {
  const { albumId } = await params;
  const comments = await prisma.albumComment.findMany({
    where: { albumId },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { username: true, avatarUrl: true } } },
  });
  // Deleted comments keep their place in a thread, but never their words.
  return NextResponse.json({
    comments: comments.map((c) => {
      if (!c.deleted) return c;
      const { userId: _author, ...shell } = c;
      void _author;
      return { ...shell, content: "", user: null };
    }),
  });
}

export async function POST(req: Request, { params }: Params) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { albumId } = await params;
  const user = await prisma.user.findUnique({ where: { clerkId } });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  const parentId = typeof body?.parentId === "string" && body.parentId ? body.parentId : null;
  if (!content) return NextResponse.json({ error: "Empty comment" }, { status: 400 });
  if (content.length > 5000) return NextResponse.json({ error: "Comments are 5,000 characters at most" }, { status: 400 });

  // A reply must belong to a live comment on this same album.
  if (parentId) {
    const parent = await prisma.albumComment.findUnique({ where: { id: parentId }, select: { albumId: true, deleted: true } });
    if (!parent || parent.albumId !== albumId || parent.deleted) {
      return NextResponse.json({ error: "Can't reply to that comment" }, { status: 400 });
    }
  }

  const comment = await prisma.albumComment.create({
    data: {
      userId: user.id,
      albumId,
      content,
      ...(parentId ? { parentId } : {}),
    },
    include: { user: { select: { username: true, avatarUrl: true } } },
  });

  return NextResponse.json({ comment });
}
