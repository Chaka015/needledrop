// Shared fetch-with-retry for the outside music APIs (MusicBrainz, Discogs).
// Not for anything user-supplied: callers build the URL.

export interface ApiFetchOptions {
  /** Next.js data-cache lifetime in seconds; false = no-store. Default: no cache option. */
  revalidate?: number | false;
  /** Extra attempts after the first. Default 2. */
  retries?: number;
  /** Extra headers (e.g. Authorization). */
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

const RETRY_STATUSES = new Set([429, 502, 503, 504]);
const MAX_WAIT_MS = 5_000;

function waitMs(res: Response | null, attempt: number): number {
  const header = res?.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_WAIT_MS);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), MAX_WAIT_MS);
  }
  return Math.min(1_100 * (attempt + 1), MAX_WAIT_MS);
}

export async function fetchWithRetry(
  url: string,
  baseHeaders: Record<string, string>,
  opts: ApiFetchOptions = {},
): Promise<Response> {
  const retries = opts.retries ?? 2;
  const init: RequestInit & { next?: { revalidate: number } } = {
    headers: { ...baseHeaders, ...opts.headers },
    signal: opts.signal,
  };
  if (opts.revalidate === false) init.cache = "no-store";
  else if (typeof opts.revalidate === "number") init.next = { revalidate: opts.revalidate };

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(url, init);
      if (!RETRY_STATUSES.has(res.status) || attempt === retries) return res;
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      lastError = err;
      if (attempt === retries) break;
    }
    await new Promise((r) => setTimeout(r, waitMs(res, attempt)));
  }
  throw lastError ?? new Error(`Request failed: ${url}`);
}
