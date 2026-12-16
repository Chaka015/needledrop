import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const currentUser = await prisma.user.findUnique({ where: { clerkId } });
  if (!currentUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const targetUserId = typeof body?.targetUserId === "string" ? body.targetUserId : null;
  if (!targetUserId || targetUserId === currentUser.id) {
    return NextResponse.json({ error: "Invalid target" }, { status: 400 });
  }
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) {
    return NextResponse.json({ error: "Fan not found" }, { status: 404 });
  }

  const existing = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: currentUser.id, followingId: targetUserId } },
  });

  if (existing) {
    await prisma.follow.delete({ where: { id: existing.id } });
    return NextResponse.json({ following: false });
  } else {
    await prisma.follow.create({
      data: { followerId: currentUser.id, followingId: targetUserId },
    });

    // Alert the followed fan only the first time: unfollow-refollow shouldn't ping them again.
    const alreadyAlerted = await prisma.notification.findFirst({
      where: { userId: targetUserId, type: "follow", fromId: currentUser.id },
      select: { id: true },
    });
    if (!alreadyAlerted) await prisma.notification.create({
      data: {
        userId: targetUserId,
        type: "follow",
        fromId: currentUser.id,
        message: `${currentUser.username} started following you`,
        url: `/${currentUser.username}`,
      },
    });

    return NextResponse.json({ following: true });
  }
}
