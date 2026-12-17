import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogState, fillAlbumFromSources, parseDuration, planAlbumFill, storedTracks } from "@/lib/catalog";
import { json, makeAlbum, mockFetch, prisma, resetDb } from "./helpers";

const put = vi.fn(async (path: string, body: Buffer) => ({ url: `https://store.public.blob.vercel-storage.com/${path}`, size: body.length }));
vi.mock("@vercel/blob", () => ({ put: (...args: unknown[]) => put(...(args as [string, Buffer])) }));

const image = (bytes: number) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": "image/jpeg" } });

const MB_RELEASE = {
  id: "11111111-1111-1111-1111-111111111111",
  title: "Maggot Brain",
  date: "1971-07-12",
  country: "US",
  barcode: "",
  "artist-credit": [{ name: "Funkadelic", artist: { id: "22222222-2222-2222-2222-222222222222", name: "Funkadelic" } }],
  "release-group": { id: "33333333-3333-3333-3333-333333333333" },
  "label-info": [{ "catalog-number": "WB 2007", label: { name: "Westbound" } }],
  "cover-art-archive": { front: true },
  genres: [{ name: "funk", count: 5 }, { name: "psychedelic rock", count: 3 }, { name: "unused", count: 0 }],
  media: [{ format: "12\" Vinyl", tracks: [
    { number: "A1", title: "Maggot Brain", length: 620_000 },
    { number: "B1", title: "Can You Get to That", length: 170_000 },
  ] }],
};

const MASTER = {
  title: "Maggot Brain",
  year: 1971,
  genres: ["Funk / Soul", "Rock"],
  styles: ["Psychedelic Rock", "P.Funk"],
  images: [{ type: "primary", uri: "https://i.discogs.com/full.jpg", uri150: "https://i.discogs.com/150.jpg" }],
  tracklist: [{ position: "A1", title: "Maggot Brain", duration: "10:20", type_: "track" }],
};

const VERSIONS = {
  versions: [
    { id: 1234567, title: "Maggot Brain", country: "US", released: "1971", label: "Westbound Records", catno: "WB 2007", major_formats: ["Vinyl"] },
    { id: 7654321, title: "Maggot Brain", country: "UK", released: "1971", label: "Janus Records (2)", catno: "6310 205", major_formats: ["Vinyl"] },
  ],
};

function sources(overrides: { mb?: (url: string) => Response | null } = {}) {
  return mockFetch((url, init) => {
    if (init?.method === "HEAD") {
      return new Response(null, { status: 200, headers: { "content-type": "image/jpeg", "content-length": "50000" } });
    }
    const custom = overrides.mb?.(url);
    if (custom) return custom;
    if (url.endsWith("/front-250") || url.endsWith("/150.jpg")) return image(20_000);
    if (url.includes("musicbrainz.org/ws/2/release/?query=")) return json({ releases: [MB_RELEASE] });
    if (url.includes(`musicbrainz.org/ws/2/release/${MB_RELEASE.id}`)) return json(MB_RELEASE);
    if (url.endsWith("/masters/64712")) return json(MASTER);
    if (url.includes("/masters/64712/versions")) return json(VERSIONS);
    return json({}, 404);
  });
}

describe("own the catalog: filling an album from the sources", () => {
  beforeEach(async () => { await resetDb(); vi.stubEnv("DISCOGS_TOKEN", "test-token"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("stores tracklist, each source's genres, pressings and the cover's source, then reads ours", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain", genres: [] });
    sources();
    const result = await fillAlbumFromSources(album.id);
    expect(result.complete).toBe(true);

    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.catalogFetchedAt).not.toBeNull();
    expect(storedTracks(saved.tracklist)).toEqual([
      { position: "A1", title: "Maggot Brain", lengthMs: 620_000 },
      { position: "B1", title: "Can You Get to That", lengthMs: 170_000 },
    ]);
    expect(saved.tracklistSource).toBe("musicbrainz");
    expect(saved.durationMs).toBe(BigInt(790_000));
    expect(saved.mbGenres).toEqual(["funk", "psychedelic rock"]);
    expect(saved.discogsGenres).toEqual(["Funk / Soul", "Rock"]);
    expect(saved.discogsStyles).toEqual(["Psychedelic Rock", "P.Funk"]);
    expect(saved.genres).toEqual(["funk", "psychedelic rock"]);
    expect(saved.mbReleaseGroupId).toBe(MB_RELEASE["release-group"].id);
    expect(saved.artistMbid).toBe("22222222-2222-2222-2222-222222222222");
    expect(saved.coverUrl).toBe(`https://coverartarchive.org/release-group/${MB_RELEASE["release-group"].id}/front`);
    expect(saved.coverSource).toBe("coverartarchive");
    expect(saved.coverThumbUrl).toBe(`${saved.coverUrl}-250`);

    const pressings = await prisma.pressing.findMany({ where: { albumId: album.id }, orderBy: { country: "asc" } });
    expect(pressings).toHaveLength(3); // two Discogs versions + the MusicBrainz release
    expect(pressings.find((p) => p.discogsReleaseId === "7654321")).toMatchObject({ label: "Janus Records", country: "UK", year: 1971 });

    // Filled once: the page now treats it as fresh and asks nobody
    expect(catalogState(saved)).toBe("fresh");
  });

  it("never overwrites what fans or imports already set", async () => {
    const album = await makeAlbum({
      discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain",
      coverUrl: "https://i.discogs.com/full.jpg", genres: ["p-funk"], releaseYear: 1971, genre: "Funk",
      tracklist: [{ position: "1", title: "Fan-entered", lengthMs: null }],
    });
    sources();
    await fillAlbumFromSources(album.id);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.coverUrl).toBe("https://i.discogs.com/full.jpg");
    expect(saved.coverSource).toBe("discogs");
    expect(saved.coverThumbUrl).toBe("https://i.discogs.com/150.jpg");
    expect(saved.genres).toEqual(["p-funk"]);
    expect(saved.genre).toBe("Funk");
    expect(storedTracks(saved.tracklist)[0].title).toBe("Fan-entered");
    // Each source's own view is still recorded
    expect(saved.discogsStyles).toContain("P.Funk");
  });

  it("leaves the album unmarked when a source is busy, so it's tried again", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    sources({ mb: (url) => (url.includes("musicbrainz.org") ? json({ error: "busy" }, 503) : null) });
    const result = await fillAlbumFromSources(album.id);
    expect(result.complete).toBe(false);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.catalogFetchedAt).toBeNull();
    expect(catalogState(saved)).toBe("never");
    // What Discogs said is kept
    expect(saved.discogsGenres).toEqual(["Funk / Soul", "Rock"]);
    expect(saved.tracklistSource).toBe("discogs");
  });

  it("doesn't attach a MusicBrainz release the matcher rejects", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    sources({ mb: (url) => url.includes("release/?query=")
      ? json({ releases: [{ ...MB_RELEASE, title: "Maggot Brain Live" }] })
      : url.includes("/artist?query=") ? json({ artists: [] }) : null });
    await fillAlbumFromSources(album.id);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.mbid).toBeNull();
    expect(saved.mbGenres).toEqual([]);
  });

  it("drops a cover that isn't really an image", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    mockFetch((url, init) => {
      if (init?.method === "HEAD") return new Response("<html>", { status: 200, headers: { "content-type": "text/html" } });
      if (url.includes("release/?query=")) return json({ releases: [MB_RELEASE] });
      if (url.includes(`release/${MB_RELEASE.id}`)) return json(MB_RELEASE);
      if (url.endsWith("/masters/64712")) return json(MASTER);
      return json({ versions: [] });
    });
    await fillAlbumFromSources(album.id);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(saved.coverUrl).toBeNull();
  });
});

describe("our own copies of small covers", () => {
  beforeEach(async () => { await resetDb(); put.mockClear(); vi.stubEnv("DISCOGS_TOKEN", "test-token"); vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-blob"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("copies the small version, never the full-size cover", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    sources();
    await fillAlbumFromSources(album.id);
    const saved = await prisma.album.findUniqueOrThrow({ where: { id: album.id } });
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toBe(`covers/${album.id}.jpg`);
    expect(saved.coverCopyUrl).toBe(`https://store.public.blob.vercel-storage.com/covers/${album.id}.jpg`);
  });

  it("keeps nothing when the small version is too big or storage isn't set up", async () => {
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    sources({ mb: (url) => (url.endsWith("/front-250") ? image(400_000) : null) });
    await fillAlbumFromSources(album.id);
    expect(put).not.toHaveBeenCalled();
    expect((await prisma.album.findUniqueOrThrow({ where: { id: album.id } })).coverCopyUrl).toBeNull();

    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const other = await makeAlbum({ discogsId: "x1", discogsMasterId: "64712x", title: "Maggot Brain" });
    sources();
    await fillAlbumFromSources(other.id);
    expect(put).not.toHaveBeenCalled();
  });
});

describe("catalog helpers", () => {
  it("reads Discogs durations", () => {
    expect(parseDuration("10:20")).toBe(620_000);
    expect(parseDuration("1:02:03")).toBe(3_723_000);
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("abc")).toBeNull();
  });

  it("knows when an album is stale", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    expect(catalogState({ catalogFetchedAt: null }, now)).toBe("never");
    expect(catalogState({ catalogFetchedAt: new Date("2026-12-01T00:00:00Z") }, now)).toBe("fresh");
    expect(catalogState({ catalogFetchedAt: new Date("2026-01-01T00:00:00Z") }, now)).toBe("stale");
  });

  it("plans nothing from nothing", () => {
    const album = { coverUrl: null, genres: [], tracklist: null, artistMbid: "x", mbid: "y", mbReleaseId: "y" } as never;
    expect(planAlbumFill(album, null, null)).toEqual({});
  });
});
