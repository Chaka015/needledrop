import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { checkImageUpload } from "@/lib/upload";

interface Params { params: Promise<{ mixId: string }> }

export async function POST(req: Request, { params }: Params) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({ where: { clerkId } });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const { mixId } = await params;
  const mix = await prisma.mix.findUnique({ where: { id: mixId }, include: { user: true } });
  if (!mix) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (mix.user.clerkId !== clerkId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const formData = await req.formData();
  const checked = checkImageUpload(formData.get("file"));
  if ("error" in checked) return NextResponse.json({ error: checked.error }, { status: 400 });

  const blob = await put(`mix-covers/${mixId}-${Date.now()}.${checked.ext}`, checked.file, {
    access: "public",
    contentType: checked.file.type,
  });

  await prisma.mix.update({ where: { id: mixId }, data: { coverUrl: blob.url } });

  return NextResponse.json({ url: blob.url });
}
