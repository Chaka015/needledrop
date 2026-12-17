import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { PROFILE_SKINS } from "@/lib/profileSkins";

// POST /api/settings/profile-skin — { skin: "shop" | "night" | "sale" }
export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const skin = PROFILE_SKINS.find((s) => s.id === body?.skin)?.id;
  if (!skin) return NextResponse.json({ error: "Unknown skin" }, { status: 400 });
  const { count } = await prisma.user.updateMany({ where: { clerkId }, data: { profileSkin: skin } });
  if (count === 0) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, skin });
}
