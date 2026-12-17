import { describe, expect, it } from "vitest";
import { albumMatchScore, bestMatch, cleanName, isSameAlbum } from "@/lib/matching";

describe("one matcher", () => {
  it("cleans names the way collectors would read them", () => {
    expect(cleanName("The Beatles")).toBe("beatles");
    expect(cleanName("Nirvana (2)")).toBe("nirvana");
    expect(cleanName("Blue (Remastered 2012)")).toBe("blue");
    expect(cleanName("Sigur Rós")).toBe("sigurros");
    expect(cleanName("Simon & Garfunkel")).toBe(cleanName("Simon and Garfunkel"));
  });

  it("matches editions of the same album", () => {
    expect(isSameAlbum(
      { title: "Maggot Brain", artist: "Funkadelic" },
      { title: "Maggot Brain (Deluxe Edition)", artist: "Funkadelic" },
    )).toBe(true);
    expect(isSameAlbum(
      { title: "Abbey Road", artist: "The Beatles" },
      { title: "Abbey Road", artist: "Beatles" },
    )).toBe(true);
  });

  it("refuses a same-named album by someone else, or a different album", () => {
    expect(isSameAlbum(
      { title: "Blue", artist: "Joni Mitchell" },
      { title: "Blue", artist: "Weezer" },
    )).toBe(false);
    expect(isSameAlbum(
      { title: "Maggot Brain", artist: "Funkadelic" },
      { title: "Maggot Brain Live", artist: "Funkadelic" },
    )).toBe(false);
    expect(albumMatchScore({ title: "", artist: "x" }, { title: "", artist: "x" })).toBe(0);
  });

  it("picks the best candidate above the bar, or none", () => {
    const want = { title: "In Rainbows", artist: "Radiohead" };
    const list = [
      { id: "tribute", title: "In Rainbows", artist: "Various Artists" },
      { id: "real", title: "In Rainbows", artist: "Radiohead" },
    ];
    expect(bestMatch(want, list, (c) => c)?.id).toBe("real");
    expect(bestMatch(want, [list[0]], (c) => c)).toBeNull();
  });
});
