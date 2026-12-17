import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { barcodeKey, lookupBarcode } from "@/lib/barcodes";
import { json, mockFetch, prisma, resetDb } from "./helpers";

const result = {
  id: 1234567, master_id: 64712, title: "Funkadelic - Maggot Brain", year: "1971",
  cover_image: "https://i.discogs.com/mb.jpg", label: ["Westbound"], catno: "WB 2007", format: ["Vinyl"],
};

describe("barcode memory", () => {
  beforeEach(async () => { await resetDb(); vi.stubEnv("DISCOGS_TOKEN", "test-token"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("treats UPC-A and EAN-13 as one barcode", () => {
    expect(barcodeKey("075596020727")).toBe("0075596020727");
    expect(barcodeKey("0075596020727")).toBe("0075596020727");
    expect(barcodeKey("0 75596-02072 7")).toBe("0075596020727");
  });

  it("asks Discogs once; every later scan comes from our database", async () => {
    const calls = mockFetch(() => json({ results: [result] }));
    const first = await lookupBarcode("075596020727");
    expect(first.fromCache).toBe(false);
    expect(first.candidates[0]).toMatchObject({ releaseId: "1234567", masterId: "64712", title: "Maggot Brain", format: "Vinyl" });
    expect(calls).toHaveLength(1);

    const second = await lookupBarcode("0075596020727"); // the EAN form of the same code
    expect(second.fromCache).toBe(true);
    expect(second.candidates).toEqual(first.candidates);
    expect(calls).toHaveLength(1);
  });

  it("remembers which pressing has the barcode, for albums we hold", async () => {
    const album = await prisma.album.create({ data: { discogsId: "64712", discogsMasterId: "64712", title: "Maggot Brain", artist: "Funkadelic" } });
    mockFetch(() => json({ results: [result, { ...result, id: 999, master_id: 1 }] }));
    await lookupBarcode("075596020727");
    const pressings = await prisma.pressing.findMany();
    expect(pressings).toHaveLength(1); // the other result's album isn't in our catalog
    expect(pressings[0]).toMatchObject({ albumId: album.id, discogsReleaseId: "1234567", barcode: "0075596020727", catalogNumber: "WB 2007" });
  });

  it("tries the UPC-A form when Discogs only knows that one", async () => {
    const calls = mockFetch((url) => json({ results: url.includes("barcode=075596020727&") ? [result] : [] }));
    const got = await lookupBarcode("0075596020727");
    expect(got.candidates).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it("asks again after a week for a barcode Discogs didn't know", async () => {
    mockFetch(() => json({ results: [] }));
    await lookupBarcode("5012345678900");
    const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const calls = mockFetch(() => json({ results: [result] }));
    const got = await lookupBarcode("5012345678900", { now: later });
    expect(calls).toHaveLength(1);
    expect(got.candidates).toHaveLength(1);
  });

  it("answers from an old saved result when Discogs is down", async () => {
    await prisma.barcodeLookup.create({
      data: { code: "5012345678900", results: [{ releaseId: "1", masterId: null, title: "X" }], fetchedAt: new Date("2020-01-01") },
    });
    mockFetch(() => json({ message: "down" }, 500));
    const got = await lookupBarcode("5012345678900");
    expect(got.fromCache).toBe(true);
    expect(got.candidates).toHaveLength(1);
  });
});
