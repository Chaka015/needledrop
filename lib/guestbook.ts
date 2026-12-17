// Guestbook rules, shared by the API and the tests.
export const GUESTBOOK_MAX_CHARS = 280;
/** Notes one fan may leave across all profiles in an hour. */
export const GUESTBOOK_PER_HOUR = 5;
/** Notes one fan may leave on the same profile in a day. */
export const GUESTBOOK_PER_PROFILE_PER_DAY = 3;
/** Notes shown on a profile. */
export const GUESTBOOK_SHOWN = 5;

/** Tidy a note: trim, fold runs of blank lines. Null when nothing is left or it's too long. */
export function cleanGuestbookBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const body = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!body || body.length > GUESTBOOK_MAX_CHARS) return null;
  return body;
}
