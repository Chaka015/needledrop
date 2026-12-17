import { prisma } from "@/lib/prisma";

// "Hot right now" has one meaning across NeedleDrop: the records fans logged
// the most physical spins of in the last 7 days, counted inside that window.
// Streaming logs never count toward it.

export const HOT_WINDOW_DAYS = 7;
/** A record needs at least this many spins in the window to chart. */
export const HOT_MIN_SPINS = 2;

const STREAMING_SOURCES = ["streaming", "spotify"];

export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

/** Prisma filter for listening logs that count as physical spins. */
export const physicalSpinWhere = {
  userDeleted: false,
  source: { notIn: STREAMING_SOURCES },
};

export type HotAlbum = {
  album: {
    id: string;
    discogsId: string;
    title: string;
    artist: string;
    artistMbid: string | null;
    coverUrl: string | null;
  };
  spins: number;
};

/**
 * Top albums by physical spins in the last HOT_WINDOW_DAYS days.
 * Albums with fewer than `minSpins` spins are left out, so a quiet week
 * shows a short list (or none) instead of a chart of 1s.
 */
export async function getHotRightNow({ limit = 5, minSpins = HOT_MIN_SPINS }: { limit?: number; minSpins?: number } = {}): Promise<HotAlbum[]> {
  const grouped = await prisma.listeningLog.groupBy({
    by: ["albumId"],
    where: { ...physicalSpinWhere, playedAt: { gte: daysAgo(HOT_WINDOW_DAYS) } },
    _count: { albumId: true },
    orderBy: { _count: { albumId: "desc" } },
    having: { albumId: { _count: { gte: minSpins } } },
    take: limit,
  });
  if (grouped.length === 0) return [];

  const albums = await prisma.album.findMany({
    where: { id: { in: grouped.map((g) => g.albumId) } },
    select: { id: true, discogsId: true, title: true, artist: true, artistMbid: true, coverUrl: true },
  });
  const byId = new Map(albums.map((a) => [a.id, a]));

  return grouped
    .map((g) => ({ album: byId.get(g.albumId), spins: g._count.albumId }))
    .filter((h): h is HotAlbum => h.album !== undefined);
}
