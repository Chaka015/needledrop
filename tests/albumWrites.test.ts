import { beforeEach, describe, expect, it } from "vitest";
import { parseAlbumInput, safeCoverUrl, sameRecord, upsertSharedAlbum } from "@/lib/albumWrites";
import { makeAlbum, prisma, resetDb } from "./helpers";

const input = (body: Record<string, unknown>) =>
  parseAlbumInput({ title: "Maggot Brain", artist: "Funkadelic", ...body })!;

describe("covers", () => {
  it("drops Discogs' blank spacer.gif and unknown hosts", () => {
    expect(safeCoverUrl("https://st.discogs.com/abc/images/spacer.gif")).toBeNull();
    expect(safeCoverUrl("https://evil.example/a.jpg")).toBeNull();
    expect(safeCoverUrl("https://i.discogs.com/x/R-1.jpeg")).toBe("https://i.discogs.com/x/R-1.jpeg");
  });
});

describe("one album per record", () => {
  beforeEach(resetDb);

  it("matches titles loosely", () => {
    expect(sameRecord({ title: "Maggot Brain" }, { title: "maggot brain (Remastered)" })).toBe(true);
    expect(sameRecord({ title: "Blue" }, { title: "Court and Spark" })).toBe(false);
  });

  it("a scan finds the album a fan added by dig (master slug), not a new copy", async () => {
    const dug = await makeAlbum({ discogsId: "64712", title: "Maggot Brain" });
    const got = await upsertSharedAlbum(input({ discogsId: "64712", discogsMasterId: "64712", discogsReleaseId: "1234567" }));
    expect(got.id).toBe(dug.id);
    expect(got.discogsMasterId).toBe("64712"); // learned
    expect(got.discogsReleaseId).toBeNull(); // pressing lives on the shelf
  });

  it("finds an older album saved by its release ID", async () => {
    const old = await makeAlbum({ discogsId: "1234567", title: "Maggot Brain" });
    const got = await upsertSharedAlbum(input({ discogsId: "64712", discogsMasterId: "64712", discogsReleaseId: "1234567" }));
    expect(got.id).toBe(old.id);
    expect(await prisma.album.count()).toBe(1);
  });

  it("doesn't confuse a release and a master that share a number", async () => {
    await makeAlbum({ discogsId: "999", title: "Court and Spark", artist: "Joni Mitchell" });
    const got = await upsertSharedAlbum(input({ discogsId: "999", discogsMasterId: "999" }));
    // Slug 999 belongs to a different record, so Maggot Brain gets its own album
    expect(got.title).toBe("Maggot Brain");
    expect(got.discogsId).toBe("dm:999");
    expect(got.discogsMasterId).toBe("999");
    expect(await prisma.album.count()).toBe(2);
  });

  it("creates a new record keyed by master, and follows redirects", async () => {
    const made = await upsertSharedAlbum(input({ discogsId: "1234567", discogsMasterId: "64712", discogsReleaseId: "1234567" }));
    expect(made.discogsId).toBe("64712");
    await prisma.albumRedirect.create({ data: { discogsId: "555", albumId: made.id } });
    const viaRedirect = await upsertSharedAlbum(input({ discogsId: "555" }));
    expect(viaRedirect.id).toBe(made.id);
  });

  it("never overwrites a cover, only fills an empty one", async () => {
    const a = await makeAlbum({ discogsId: "64712", title: "Maggot Brain", coverUrl: "https://i.discogs.com/keep.jpg" });
    await upsertSharedAlbum(input({ discogsId: "64712", coverUrl: "https://i.discogs.com/other.jpg" }));
    expect((await prisma.album.findUniqueOrThrow({ where: { id: a.id } })).coverUrl).toBe("https://i.discogs.com/keep.jpg");
  });
});
