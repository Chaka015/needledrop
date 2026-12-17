// Own the catalog: fill every album we already hold from Discogs and
// MusicBrainz (tracklist, each source's genres and styles, pressings, cover
// source), so album pages read our copy instead of asking the sources.
//
// Album pages also do this on their first visit, so this script is only to get
// the existing catalog done in one go rather than one page view at a time.
//
// DRY RUN BY DEFAULT: counts what needs filling and changes nothing.
// Pass --confirm to fill. Safe to stop and run again: albums already filled
// are skipped. Fills never overwrite a field a fan or an import already set.
//
// Run: npx tsx --env-file=.env scripts/fill-catalog.ts [--confirm] [--limit=200] [--refresh]
//   --refresh  also refill albums filled more than 180 days ago
// Needs DATABASE_URL and DISCOGS_TOKEN, plus BLOB_READ_WRITE_TOKEN to keep our
// own small copies of covers (without it, album pages make the copies later). MusicBrainz allows about one call a
// second, so this takes roughly 3 seconds an album.

import { prisma } from "@/lib/prisma";
import { CATALOG_STALE_MS, fillAlbumFromSources } from "@/lib/catalog";
import { discogsConfigured } from "@/lib/discogs";

const PAUSE_MS = 2500;

async function main() {
  const confirm = process.argv.includes("--confirm");
  const refresh = process.argv.includes("--refresh");
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Math.max(1, parseInt(limitArg.slice(8), 10) || 0) : undefined;

  if (!discogsConfigured()) {
    console.log("DISCOGS_TOKEN isn't set in .env: only MusicBrainz will be asked (no Discogs genres, styles or pressings).");
  }

  const where = refresh
    ? { OR: [{ catalogFetchedAt: null }, { catalogFetchedAt: { lt: new Date(Date.now() - CATALOG_STALE_MS) } }] }
    : { catalogFetchedAt: null };
  const total = await prisma.album.count();
  const todo = await prisma.album.findMany({
    where,
    select: { id: true, title: true, artist: true },
    orderBy: { id: "asc" },
    take: limit,
  });

  console.log(`${total} albums in the catalog, ${todo.length} to fill${limit ? ` (limited to ${limit})` : ""}.`);
  if (!confirm) {
    for (const a of todo.slice(0, 20)) console.log(`  would fill: ${a.artist} — ${a.title}`);
    if (todo.length > 20) console.log(`  …and ${todo.length - 20} more`);
    console.log(`Dry run: nothing changed. Re-run with --confirm to fill (about ${Math.ceil((todo.length * 3) / 60)} minutes).`);
    return;
  }

  let complete = 0;
  let partial = 0;
  let pressings = 0;
  for (const [i, a] of todo.entries()) {
    try {
      const r = await fillAlbumFromSources(a.id, { signal: AbortSignal.timeout(30_000) });
      pressings += r.pressingsAdded;
      if (r.complete) complete++;
      else partial++;
      console.log(`[${i + 1}/${todo.length}] ${r.complete ? "filled " : "partial"}  ${a.artist} — ${a.title}` +
        (r.pressingsAdded ? ` (+${r.pressingsAdded} pressings)` : ""));
    } catch (err) {
      partial++;
      console.log(`[${i + 1}/${todo.length}] error    ${a.artist} — ${a.title}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
  console.log(`Done. ${complete} filled, ${partial} to retry later (a source was busy), ${pressings} pressings added.`);
  if (partial > 0) console.log("Run the same command again to retry the partial ones.");
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
