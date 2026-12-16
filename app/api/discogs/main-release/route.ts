import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { discogsConfigured, discogsFetch } from "@/lib/discogs";


// Given a title+artist query, resolve the Discogs master release and return
// the label/catalog number of its curated main_release — Discogs' notion of
// "the" representative pressing for a master, rather than an arbitrary or
// statistically meaningless pick among dozens of reissues.
export async function GET(req: Request) {
  // Signed-in fans only: this route spends NeedleDrop's shared API quota.
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q");
  const empty = { label: null, catalogNumber: null };
  if (!q) return NextResponse.json(empty);

  if (!discogsConfigured()) return NextResponse.json(empty);

  try {
    const searchRes = await discogsFetch(
      `/database/search?q=${encodeURIComponent(q)}&type=master&per_page=1`,
      { revalidate: 86400 }
    );
    if (!searchRes.ok) return NextResponse.json(empty);
    const searchData = await searchRes.json();
    const masterId = searchData.results?.[0]?.id;
    if (!masterId) return NextResponse.json(empty);

    const masterRes = await discogsFetch(`/masters/${Number(masterId)}`, { revalidate: 86400 });
    if (!masterRes.ok) return NextResponse.json(empty);
    const masterData = await masterRes.json();
    const mainReleaseId = masterData.main_release;
    if (!mainReleaseId) return NextResponse.json(empty);

    const releaseRes = await discogsFetch(`/releases/${Number(mainReleaseId)}`, { revalidate: 86400 });
    if (!releaseRes.ok) return NextResponse.json(empty);
    const releaseData = await releaseRes.json();
    const firstLabel = releaseData.labels?.[0];

    return NextResponse.json({
      label: firstLabel?.name ?? null,
      catalogNumber: firstLabel?.catno ?? null,
    });
  } catch {
    return NextResponse.json(empty);
  }
}
