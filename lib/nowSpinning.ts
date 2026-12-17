import { FALLBACK_DURATION_MS } from "@/lib/duration";

// "Now spinning" lasts as long as the record does. A spin stays on air for the
// album's running time (Album.durationMs from the catalog), then the same box
// reads "Last spun". One rule for every page: profile, nav, Social, landing,
// share cards.

/** Longest a spin stays on air, so a box set can't sit "on air" all day. */
export const MAX_SPIN_MS = 4 * 60 * 60 * 1000;

/** How long one play of this album lasts: its running time, else the 42-minute average. */
export function spinLengthMs(album: { durationMs: bigint | number | null } | null | undefined): number {
  const raw = album?.durationMs;
  const ms = raw == null ? 0 : Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) return FALLBACK_DURATION_MS;
  return Math.min(ms, MAX_SPIN_MS);
}

/** When this spin goes off air. */
export function onAirUntil(startedAt: Date, lengthMs: number): Date {
  return new Date(startedAt.getTime() + lengthMs);
}

/** True while the record is still playing. */
export function isOnAir(
  startedAt: Date | null | undefined,
  album: { durationMs: bigint | number | null } | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!startedAt) return false;
  return now < startedAt.getTime() + spinLengthMs(album);
}

/**
 * Earliest Now Spinning time that could still be on air. Query with
 * `nowSpinningAt >= onAirCutoff()`, then keep the rows `isOnAir` agrees with.
 */
export function onAirCutoff(now: number = Date.now()): Date {
  return new Date(now - MAX_SPIN_MS);
}
