import { prisma } from "@/lib/prisma";
import { mbFetch } from "@/lib/musicbrainz";

// Album running time, used for the "time listened" totals.
//
// Looked up once per album from MusicBrainz and saved on Album.durationMs, so
// later spins of the same record skip MusicBrainz. MusicBrainz answers 503 when
// we go faster than about one request a second (Vercel functions share IPs), so
// a lookup can fail: then the spin gets the 42-minute average and the album is
// left unsaved, so the next spin tries again.

export const FALLBACK_DURATION_MS = 42 * 60 * 1000; // 42 minutes

// The whole lookup (up to three calls, with retries) must finish in this time,
// so a busy MusicBrainz never holds up logging a spin for long.
const LOOKUP_BUDGET_MS = 5000;

interface MBRecording {
  length?: number; // ms
}
interface MBRelease {
  media?: { tracks?: MBRecording[] }[];
}

/**
 * Total running time from MusicBrainz, by release MBID or title + artist search.
 * Returns null when MusicBrainz has no answer (not found, rate-limited, timed out).
 */
export async function lookupAlbumDurationMs(opts: {
  mbid?: string | null;
  title: string;
  artist: string;
}): Promise<number | null> {
  const fetchOpts = { revalidate: 86400, retries: 1, signal: AbortSignal.timeout(LOOKUP_BUDGET_MS) };
  try {
    let release: MBRelease | null = null;

    if (opts.mbid) {
      const res = await mbFetch(`/release/${encodeURIComponent(opts.mbid)}?inc=recordings&fmt=json`, fetchOpts);
      if (res.ok) release = await res.json();
    }

    if (!release) {
      const q = encodeURIComponent(`release:"${opts.title}" AND artist:"${opts.artist}"`);
      const res = await mbFetch(`/release/?query=${q}&limit=1&fmt=json`, fetchOpts);
      if (res.ok) {
        const data = await res.json();
        const first = data.releases?.[0];
        if (first?.id) {
          const r2 = await mbFetch(`/release/${first.id}?inc=recordings&fmt=json`, fetchOpts);
          if (r2.ok) release = await r2.json();
        }
      }
    }

    let total = 0;
    for (const medium of release?.media ?? []) {
      for (const track of medium.tracks ?? []) {
        if (track.length) total += track.length;
      }
    }
    return total > 0 ? total : null;
  } catch {
    return null; // network error or ran out of time
  }
}

/**
 * Running time for one spin of this album: the saved value when we have one,
 * otherwise a MusicBrainz lookup that is then saved on the album.
 */
export async function albumDurationMs(album: {
  id: string;
  durationMs: bigint | null;
  mbid: string | null;
  title: string;
  artist: string;
}): Promise<number> {
  if (album.durationMs !== null && album.durationMs > BigInt(0)) return Number(album.durationMs);

  const found = await lookupAlbumDurationMs(album);
  if (found === null) return FALLBACK_DURATION_MS;

  // Only fills an empty value, like every other shared-album write
  await prisma.album
    .updateMany({ where: { id: album.id, durationMs: null }, data: { durationMs: BigInt(found) } })
    .catch(() => null); // saving is a nice-to-have; the spin still gets the time
  return found;
}
