import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, makeAlbum, makeFan, mockFetch, prisma, resetDb } from "./helpers";

// Sign in as whoever the test says
let signedIn: string | null = null;
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: signedIn }) }));

const { POST: importDiscogs } = await import("@/app/api/discogs/import/route");
const { GET: scanBarcode } = await import("@/app/api/scan/barcode/route");
const { POST: nowSpinning } = await import("@/app/api/now-spinning/route");

const post = (body: unknown) => new Request("http://test/api", { method: "POST", body: JSON.stringify(body) });

function collectionItem(releaseId: number, masterId: number, title: string) {
  return {
    id: releaseId,
    basic_information: {
      id: releaseId, master_id: masterId, title, year: 1971,
      cover_image: `https://i.discogs.com/${releaseId}.jpg`,
      artists: [{ name: "Funkadelic" }], labels: [{ name: "Westbound" }], genres: ["Funk / Soul"],
    },
  };
}

describe("Discogs import: one album per record", () => {
  beforeEach(async () => { await resetDb(); vi.stubEnv("DISCOGS_TOKEN", "test-token"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("keys albums by master, keeps the pressing on the shelf, and reuses dig albums", async () => {
    const fan = await makeFan();
    signedIn = fan.clerkId;
    const dug = await makeAlbum({ discogsId: "64712", title: "Maggot Brain" }); // added by another fan via dig

    mockFetch(() => json({
      pagination: { pages: 1, items: 3 },
      releases: [
        collectionItem(1234567, 64712, "Maggot Brain"),
        collectionItem(7654321, 64712, "Maggot Brain"), // second pressing of the same record
        collectionItem(222, 0, "Rare Single"), // no master on Discogs
      ],
    }));
    const res = await importDiscogs(post({ discogsUsername: "chaka015" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ imported: 2, skipped: 0 });

    const shelf = await prisma.collection.findMany({ where: { userId: fan.id }, include: { album: true } });
    const mb = shelf.find((s) => s.albumId === dug.id)!;
    expect(mb.pressingId).toBe("1234567");
    const single = shelf.find((s) => s.album.title === "Rare Single")!;
    expect(single.album).toMatchObject({ discogsId: "222", discogsReleaseId: "222", discogsMasterId: null });
    expect(await prisma.album.count()).toBe(2);
    // Every pressing is in our catalog, under its album
    const pressings = await prisma.pressing.findMany({ orderBy: { discogsReleaseId: "asc" } });
    expect(pressings.map((p) => [p.discogsReleaseId, p.albumId])).toEqual([
      ["1234567", dug.id], ["222", single.albumId], ["7654321", dug.id],
    ]);
    expect(pressings[0]).toMatchObject({ label: "Westbound", year: 1971, source: "discogs" });
  });

  it("matches albums saved by release ID before this change", async () => {
    const fan = await makeFan();
    signedIn = fan.clerkId;
    const legacy = await makeAlbum({ discogsId: "1234567", title: "Maggot Brain" });
    mockFetch(() => json({ pagination: { pages: 1 }, releases: [collectionItem(1234567, 64712, "Maggot Brain")] }));
    await importDiscogs(post({ discogsUsername: "chaka015" }));
    const shelf = await prisma.collection.findMany({ where: { userId: fan.id } });
    expect(shelf.map((s) => s.albumId)).toEqual([legacy.id]);
    expect(await prisma.album.count()).toBe(1);
  });
});

describe("barcode scan", () => {
  beforeEach(async () => { await resetDb(); vi.stubEnv("DISCOGS_TOKEN", "test-token"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("knows the fan owns the record, whichever pressing they scanned", async () => {
    const fan = await makeFan();
    signedIn = fan.clerkId;
    const album = await makeAlbum({ discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain" });
    await prisma.collection.create({ data: { userId: fan.id, albumId: album.id, pressingId: "1234567" } });

    const calls = mockFetch(() => json({ results: [{ id: 999, master_id: 64712, title: "Funkadelic - Maggot Brain", format: ["Vinyl"] }] }));
    const res = await scanBarcode(new Request("http://test/api/scan/barcode?code=075596020727"));
    const body = await res.json();
    expect(body.owned?.id).toBe(album.id);

    // Second scan: no Discogs call
    await scanBarcode(new Request("http://test/api/scan/barcode?code=075596020727"));
    expect(calls).toHaveLength(1);
  });
});

describe("Now Spinning", () => {
  beforeEach(resetDb);
  afterEach(() => vi.unstubAllGlobals());

  it("logs the spin with the album's saved running time", async () => {
    const fan = await makeFan();
    signedIn = fan.clerkId;
    const album = await makeAlbum({ discogsId: "64712", title: "Maggot Brain", durationMs: BigInt(2_220_000) });
    mockFetch(() => { throw new Error("no MusicBrainz call expected"); });
    const res = await nowSpinning(post({ albumId: album.id, source: "physical" }));
    expect(res.status).toBe(200);
    const log = await prisma.listeningLog.findFirstOrThrow({ where: { userId: fan.id } });
    expect(log.durationMs).toBe(BigInt(2_220_000));
  });

  it("refuses an album that doesn't exist", async () => {
    const fan = await makeFan();
    signedIn = fan.clerkId;
    const res = await nowSpinning(post({ albumId: "nope" }));
    expect(res.status).toBe(404);
  });
});
