// One spelling for a record's format across the profile shelf and its filters.
// Sources write it many ways: Discogs says "Vinyl", "LP", "12\"", "CD",
// "Cassette"; the log modal says Vinyl, CD, Cassette or Other.

export type ShelfFormat = "Vinyl" | "CD" | "Cassette" | "Other";

export const SHELF_FORMATS: ShelfFormat[] = ["Vinyl", "CD", "Cassette", "Other"];

/** Short tag shown on a cover. */
export const FORMAT_TAG: Record<ShelfFormat, string> = {
  Vinyl: "LP",
  CD: "CD",
  Cassette: "TAPE",
  Other: "OTHER",
};

/** Normalise any source's format name. Null when it says nothing. */
export function normaliseFormat(raw: string | null | undefined): ShelfFormat | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/vinyl|\blp\b|\bep\b|12"|10"|7"|lathe|acetate|shellac/.test(s)) return "Vinyl";
  if (/cassette|\btape\b|cass\b/.test(s)) return "Cassette";
  if (/\bcd\b|cdr|cd-r|sacd|compact disc/.test(s)) return "CD";
  return "Other";
}
