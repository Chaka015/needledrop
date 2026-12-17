import { auth, currentUser } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { normalizeUsername, usernameProblem } from "@/lib/usernames";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();

  if (!clerkId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body.username !== "string") {
    return NextResponse.json({ error: "Invalid username" }, { status: 400 });
  }

  const username = normalizeUsername(body.username);
  const problem = usernameProblem(username);
  if (problem) {
    return NextResponse.json({ error: problem }, { status: 400 });
  }

  // Check availability
  const existing = await prisma.user.findFirst({
    where: { username: { equals: username, mode: "insensitive" } },
    select: { clerkId: true },
  });
  if (existing && existing.clerkId !== clerkId) {
    return NextResponse.json(
      { error: "That username is already taken." },
      { status: 409 }
    );
  }

  // Get avatar from Clerk
  const clerkUser = await currentUser();
  const avatarUrl = clerkUser?.imageUrl ?? null;

  // Upsert — create user if webhook didn't fire, otherwise update
  await prisma.user.upsert({
    where: { clerkId },
    update: { username },
    create: { clerkId, username, avatarUrl },
  });

  return NextResponse.json({ username });
}
