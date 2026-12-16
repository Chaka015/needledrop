import { NextResponse } from "next/server";
import { discogsConfigured, discogsFetch, type DiscogsSearchResult } from "@/lib/discogs";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q");

  if (!query) {
    return NextResponse.json({ error: "Missing query" }, { status: 400 });
  }

  if (!discogsConfigured()) {
    return NextResponse.json({ error: "Missing Discogs token" }, { status: 500 });
  }

  // type=master returns one canonical entry per album — no duplicate pressings
  // Public (logged-out fans can dig), so cache each query for an hour to
  // keep repeat searches off Discogs' 60-requests-a-minute limit.
  const res = await discogsFetch(
    `/database/search?q=${encodeURIComponent(query)}&type=master&per_page=25`,
    { revalidate: 3600 }
  ).catch(() => null);

  if (!res || !res.ok) {
    return NextResponse.json({ error: "Discogs API error" }, { status: 500 });
  }

  const data = await res.json();

  const results = ((data.results ?? []) as DiscogsSearchResult[]).map((item) => {
    // Discogs master title format is "Artist - Album Title"
    const fullTitle = item.title ?? "";
    const dashIdx = fullTitle.indexOf(" - ");
    const artist = dashIdx > -1 ? fullTitle.slice(0, dashIdx) : fullTitle;
    const albumTitle = dashIdx > -1 ? fullTitle.slice(dashIdx + 3) : fullTitle;
    return {
      discogsId: String(item.id),
      title: albumTitle,
      artist,
      releaseYear: item.year ? parseInt(item.year) : null,
      coverUrl: item.cover_image ?? null,
      label: item.label?.[0] ?? null,
      genre: item.genre?.[0] ?? null,
    };
  });

  return NextResponse.json({ results });
}
