import { beforeEach, describe, expect, it } from "vitest";
import { applyStep, classify, plan, type Kind } from "@/scripts/merge-duplicate-albums";
import { makeAlbum, makeFan, prisma, resetDb } from "./helpers";

describe("classify a numeric slug", () => {
  it("a release whose title fits", () => {
    expect(classify("1234567", "Maggot Brain", { releaseTitle: "Maggot Brain", releaseMasterId: 64712, masterTitle: "Something Else" }))
      .toEqual({ kind: "release", releaseId: "1234567", masterId: "64712" });
  });
  it("a master whose title fits", () => {
    expect(classify("64712", "Maggot Brain", { releaseTitle: "Other Record", releaseMasterId: 1, masterTitle: "Maggot Brain" }))
      .toEqual({ kind: "master", masterId: "64712" });
  });
  it("both fit: unknown, left alone", () => {
    expect(classify("5", "Blue", { releaseTitle: "Blue", releaseMasterId: 9, masterTitle: "Blue" }).kind).toBe("unknown");
  });
  it("a release with no master", () => {
    expect(classify("222", "Rare Single", { releaseTitle: "Rare Single", releaseMasterId: 0, masterTitle: null }))
      .toEqual({ kind: "release", releaseId: "222", masterId: null });
  });
});

describe("merging duplicates", () => {
  beforeEach(resetDb);

  it("folds pressing-albums into the record, moving shelves, spins, wantlists, mixes and links", async () => {
    const [ana, ben] = [await makeFan(), await makeFan()];
    const master = await makeAlbum({ discogsId: "64712", title: "Maggot Brain", coverUrl: null });
    const pressing = await makeAlbum({ discogsId: "1234567", title: "Maggot Brain", coverUrl: "https://i.discogs.com/a.jpg" });
    const lone = await makeAlbum({ discogsId: "7654321", title: "Cosmic Slop" }); // pressing of a record nobody dug

    // Ana has both albums on her shelf (dug + imported); Ben only the pressing
    await prisma.collection.create({ data: { userId: ana.id, albumId: master.id } });
    await prisma.collection.create({ data: { userId: ana.id, albumId: pressing.id, isFeatured: true, featuredPosition: 1 } });
    await prisma.collection.create({ data: { userId: ben.id, albumId: pressing.id } });
    await prisma.listeningLog.create({ data: { userId: ben.id, albumId: pressing.id } });
    await prisma.wantlist.create({ data: { userId: ben.id, albumId: master.id } });
    await prisma.wantlist.create({ data: { userId: ben.id, albumId: pressing.id } });
    const mix = await prisma.mix.create({ data: { userId: ana.id, title: "Funk" } });
    await prisma.mixItem.create({ data: { mixId: mix.id, albumId: pressing.id, position: 1 } });
    await prisma.user.update({ where: { id: ben.id }, data: { nowSpinning: pressing.id } });

    const kinds = new Map<string, Kind>([
      [master.id, { kind: "master", masterId: "64712" }],
      [pressing.id, { kind: "release", releaseId: "1234567", masterId: "64712" }],
      [lone.id, { kind: "release", releaseId: "7654321", masterId: "40000" }],
    ]);
    const steps = plan([master, pressing, lone].map((a) => ({ ...a, discogsMasterId: null })), kinds);
    expect(steps.map((s) => s.action)).toEqual(["mark-master", "merge", "rekey"]);
    for (const s of steps) await applyStep(prisma, s);

    expect(await prisma.album.count()).toBe(2);
    const record = await prisma.album.findUniqueOrThrow({ where: { id: master.id } });
    expect(record).toMatchObject({ discogsMasterId: "64712", coverUrl: "https://i.discogs.com/a.jpg" });

    const anaShelf = await prisma.collection.findMany({ where: { userId: ana.id } });
    expect(anaShelf).toHaveLength(1);
    expect(anaShelf[0]).toMatchObject({ albumId: master.id, pressingId: "1234567", isFeatured: true, featuredPosition: 1 });
    const benShelf = await prisma.collection.findFirstOrThrow({ where: { userId: ben.id } });
    expect(benShelf).toMatchObject({ albumId: master.id, pressingId: "1234567" });

    expect(await prisma.listeningLog.count({ where: { albumId: master.id } })).toBe(1);
    expect(await prisma.wantlist.count({ where: { userId: ben.id } })).toBe(1);
    expect(await prisma.mixItem.findFirstOrThrow({ where: { mixId: mix.id } })).toMatchObject({ albumId: master.id });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ben.id } })).nowSpinning).toBe(master.id);
    expect(await prisma.albumRedirect.findUnique({ where: { discogsId: "1234567" } })).toMatchObject({ albumId: master.id });

    // The lone pressing became its record's album, and its old address redirects
    const rekeyed = await prisma.album.findUniqueOrThrow({ where: { id: lone.id } });
    expect(rekeyed).toMatchObject({ discogsId: "40000", discogsMasterId: "40000" });
    expect(await prisma.albumRedirect.findUnique({ where: { discogsId: "7654321" } })).toMatchObject({ albumId: lone.id });
  });

  it("skips a pressing whose record's slug belongs to a different album", async () => {
    const other = await makeAlbum({ discogsId: "40000", title: "Something Unrelated" });
    const pressing = await makeAlbum({ discogsId: "7654321", title: "Cosmic Slop" });
    const kinds = new Map<string, Kind>([
      [other.id, { kind: "unknown", reason: "no match" }],
      [pressing.id, { kind: "release", releaseId: "7654321", masterId: "40000" }],
    ]);
    const steps = plan([other, pressing].map((a) => ({ ...a, discogsMasterId: null })), kinds);
    expect(steps.map((s) => s.action)).toEqual(["skip", "skip"]);
  });
});
