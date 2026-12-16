import { SITE_URL } from "@/lib/site";
import { fetchWithRetry, type ApiFetchOptions } from "@/lib/apiFetch";

// Shape of one result from Discogs' /database/search endpoint (the fields we use).
export interface DiscogsSearchResult {
  id: number;
  title?: string;
  year?: string;
  cover_image?: string;
  thumb?: string;
  label?: string[];
  genre?: string[];
  format?: string[];
  catno?: string;
  master_id?: number;
}

// ---------------------------------------------------------------------------
// Discogs API client. Every call to api.discogs.com goes through discogsFetch:
// token in the Authorization header (never the URL, where it lands in logs),
// one User-Agent, and retries on 429 with Retry-After.


export const DISCOGS_BASE = "https://api.discogs.com";
export const DISCOGS_USER_AGENT = `NeedleDrop/1.0 +${SITE_URL}`;

export class DiscogsNotConfiguredError extends Error {
  constructor() { super("DISCOGS_TOKEN is not set"); }
}

export function discogsConfigured(): boolean {
  return !!process.env.DISCOGS_TOKEN;
}

/**
 * Fetch from Discogs. Pass a path (e.g. "/masters/123") or a full api.discogs.com URL.
 * Throws DiscogsNotConfiguredError when there's no token, or a network error
 * if every attempt failed; otherwise returns the Response (check res.ok).
 */
export function discogsFetch(pathOrUrl: string, opts: ApiFetchOptions = {}): Promise<Response> {
  const token = process.env.DISCOGS_TOKEN;
  if (!token) return Promise.reject(new DiscogsNotConfiguredError());
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${DISCOGS_BASE}${pathOrUrl}`;
  if (!url.startsWith(`${DISCOGS_BASE}/`)) return Promise.reject(new Error("Not a Discogs API URL"));
  return fetchWithRetry(
    url,
    { Authorization: `Discogs token=${token}`, "User-Agent": DISCOGS_USER_AGENT },
    opts,
  );
}
