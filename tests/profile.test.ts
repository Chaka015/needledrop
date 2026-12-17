import { describe, expect, it } from "vitest";
import { isOnAir, onAirCutoff, spinLengthMs, MAX_SPIN_MS } from "@/lib/nowSpinning";
import { FALLBACK_DURATION_MS } from "@/lib/duration";
import { normaliseFormat } from "@/lib/formats";

describe("now spinning window", () => {
  const start = new Date("2026-12-17T12:00:00Z");
  const t = (min: number) => start.getTime() + min * 60_000;

  it("stays on air for the album's running time, then becomes last spun", () => {
    const album = { durationMs: BigInt(104 * 60_000) }; // 1 hr 44 min
    expect(isOnAir(start, album, t(103))).toBe(true);
    expect(isOnAir(start, album, t(104))).toBe(false);
  });

  it("uses the 42-minute average when the length is unknown", () => {
    expect(spinLengthMs({ durationMs: null })).toBe(FALLBACK_DURATION_MS);
    expect(spinLengthMs(null)).toBe(FALLBACK_DURATION_MS);
    expect(isOnAir(start, { durationMs: null }, t(41))).toBe(true);
    expect(isOnAir(start, { durationMs: null }, t(43))).toBe(false);
  });

  it("caps a box set at four hours", () => {
    expect(spinLengthMs({ durationMs: 10 * 60 * 60_000 })).toBe(MAX_SPIN_MS);
  });

  it("never treats a missing start as on air", () => {
    expect(isOnAir(null, { durationMs: 1 })).toBe(false);
  });

  it("cutoff reaches back the longest possible spin", () => {
    expect(onAirCutoff(t(0)).getTime()).toBe(t(0) - MAX_SPIN_MS);
  });
});

describe("shelf formats", () => {
  it.each([
    ["Vinyl", "Vinyl"],
    ['12"', "Vinyl"],
    ["LP", "Vinyl"],
    ["CD", "CD"],
    ["CDr", "CD"],
    ["Cassette", "Cassette"],
    ["File", "Other"],
    ["Other", "Other"],
  ])("%s -> %s", (raw, want) => {
    expect(normaliseFormat(raw)).toBe(want);
  });

  it("says nothing for an empty value", () => {
    expect(normaliseFormat(null)).toBeNull();
    expect(normaliseFormat("  ")).toBeNull();
  });
});
