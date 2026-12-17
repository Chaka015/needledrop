import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { albumDurationMs, FALLBACK_DURATION_MS } from "@/lib/duration";
import { json, makeAlbum, mockFetch, prisma, resetDb } from "./helpers";

describe("album running time", () => {
  beforeEach(resetDb);
  afterEach(() => vi.unstubAllGlobals());

  it("looks the time up once, saves it, and reuses it", async () => {
    const album = await makeAlbum({ discogsId: "t1", title: "Maggot Brain" });
    const calls = mockFetch((url) =>
      url.includes("query=")
        ? json({ releases: [{ id: "rel-1", title: "Maggot Brain", "artist-credit": [{ name: "Funkadelic" }] }] })
        : json({ media: [{ tracks: [{ length: 1_000_000 }, { length: 1_234_000 }] }] }),
    );
    expect(await albumDurationMs(album)).toBe(2_234_000);
    expect(calls).toHaveLength(2);

    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.durationMs).toBe(BigInt(2_234_000));

    const again = mockFetch(() => { throw new Error("should not ask MusicBrainz"); });
    expect(await albumDurationMs(saved)).toBe(2_234_000);
    expect(again).toHaveLength(0);
  });

  it("falls back to 42 minutes when MusicBrainz is busy, and saves nothing", async () => {
    const album = await makeAlbum({ discogsId: "t2", title: "Blue" });
    mockFetch(() => json({ error: "busy" }, 503));
    expect(await albumDurationMs(album)).toBe(FALLBACK_DURATION_MS);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.durationMs).toBeNull();
  });

  it("gives up on a stalled MusicBrainz within the time budget", async () => {
    const album = await makeAlbum({ discogsId: "t3", title: "In Rainbows" });
    mockFetch((_u, init) => new Promise((_res, rej) =>
      init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    const t0 = Date.now();
    expect(await albumDurationMs(album)).toBe(FALLBACK_DURATION_MS);
    expect(Date.now() - t0).toBeLessThan(6_500);
  });
});
