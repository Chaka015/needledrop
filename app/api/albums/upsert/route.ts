import { auth } from "@clerk/nextjs/server";
import { parseAlbumInput, upsertSharedAlbum } from "@/lib/albumWrites";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const input = parseAlbumInput(await req.json().catch(() => null));
  if (!input) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const album = await upsertSharedAlbum(input);

  return NextResponse.json({ album });
}
