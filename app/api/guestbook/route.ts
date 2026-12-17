import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isPlaceholderUsername } from "@/lib/usernames";
import { cleanGuestbookBody, GUESTBOOK_MAX_CHARS, GUESTBOOK_PER_HOUR, GUESTBOOK_PER_PROFILE_PER_DAY } from "@/lib/guestbook";

// POST /api/guestbook — sign a fan's guestbook. Body: { username, body }
export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Sign in to sign a guestbook" }, { status: 401 });

  const input = await req.json().catch(() => null);
  const username = typeof input?.username === "string" ? input.username : "";
  const body = cleanGuestbookBody(input?.body);
  if (!body) return NextResponse.json({ error: `Write something, up to ${GUESTBOOK_MAX_CHARS} characters` }, { status: 400 });

  const [me, profile] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { id: true, username: true } }),
    username ? prisma.user.findUnique({ where: { username }, select: { id: true, username: true } }) : null,
  ]);
  if (!me || isPlaceholderUsername(me.username, clerkId)) {
    return NextResponse.json({ error: "Pick a username first" }, { status: 403 });
  }
  if (!profile) return NextResponse.json({ error: "Fan not found" }, { status: 404 });
  if (profile.id === me.id) return NextResponse.json({ error: "You can't sign your own guestbook" }, { status: 400 });

  const now = Date.now();
  const [lastHour, hereToday] = await Promise.all([
    prisma.guestbookEntry.count({ where: { authorId: me.id, createdAt: { gte: new Date(now - 60 * 60 * 1000) } } }),
    prisma.guestbookEntry.count({ where: { authorId: me.id, profileId: profile.id, createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } } }),
  ]);
  if (lastHour >= GUESTBOOK_PER_HOUR || hereToday >= GUESTBOOK_PER_PROFILE_PER_DAY) {
    return NextResponse.json({ error: "That's a lot of signing. Try again later." }, { status: 429 });
  }

  const entry = await prisma.guestbookEntry.create({
    data: { profileId: profile.id, authorId: me.id, body },
    select: { id: true, body: true, createdAt: true },
  });

  await prisma.notification.create({
    data: {
      userId: profile.id,
      type: "guestbook",
      fromId: me.id,
      message: `${me.username} signed your guestbook`,
      url: `/${profile.username}#guestbook`,
    },
  }).catch(() => null); // the note is saved; a missed alert isn't worth failing it

  return NextResponse.json({
    entry: { id: entry.id, body: entry.body, createdAt: entry.createdAt.toISOString(), author: me.username, canDelete: true },
  });
}
