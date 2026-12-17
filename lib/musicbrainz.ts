// MusicBrainz API client. Every call to musicbrainz.org goes through mbFetch,
// so the User-Agent, rate-limit retries and caching rules live in one place.
// MusicBrainz asks for "App/version ( contact )" and answers 503 when we go
// faster than about one request a second.

import { SITE_URL } from "@/lib/site";
import { fetchWithRetry, type ApiFetchOptions } from "@/lib/apiFetch";

export const MB_BASE = "https://musicbrainz.org/ws/2";
const MB_CONTACT = process.env.MUSICBRAINZ_CONTACT || SITE_URL;
export const MB_USER_AGENT = `NeedleDrop/1.0 ( ${MB_CONTACT} )`;

/**
 * Fetch from MusicBrainz. Pass a full URL or a path under /ws/2
 * (e.g. "/artist/<mbid>?fmt=json"). Retries 503/429 and network errors,
 * honouring Retry-After. Throws only if every attempt failed on the network.
 */
export function mbFetch(pathOrUrl: string, opts: ApiFetchOptions = {}): Promise<Response> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${MB_BASE}${pathOrUrl}`;
  return fetchWithRetry(url, { "User-Agent": MB_USER_AGENT, Accept: "application/json" }, opts);
}

export interface MBArtist {
  id: string;
  name: string;
  "sort-name": string;
  disambiguation?: string;
  type?: string;
  area?: { name: string };
  "life-span"?: { begin?: string; end?: string; ended?: boolean };
  tags?: { name: string; count: number }[];
  relations?: { type: string; url?: { resource: string } }[];
}

export interface MBRelease {
  id: string;
  title: string;
  date?: string;
  /** Release groups carry this instead of date. */
  "first-release-date"?: string;
  status?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "artist-credit"?: { name?: string; artist: { name: string } }[];
  "cover-art-archive"?: { front: boolean };
  "label-info"?: { label?: { name: string } }[];
}

export async function fetchArtist(mbid: string): Promise<MBArtist | null> {
  try {
    const res = await mbFetch(`/artist/${mbid}?inc=url-rels+tags&fmt=json`, { revalidate: 3600 });
    if (!res.ok) return null;
    return res.json();
  } catch { return null; }
}

export async function fetchArtistReleases(mbid: string): Promise<MBRelease[]> {
  try {
    // Small delay so this doesn't fire simultaneously with fetchArtist
    await new Promise((r) => setTimeout(r, 300));
    const res = await mbFetch(`/release-group?artist=${mbid}&limit=100&fmt=json`, { revalidate: 3600 });
    if (!res.ok) return [];
    const data = await res.json();
    return data["release-groups"] ?? [];
  } catch { return []; }
}

export interface MBArtistSearchResult {
  id: string;
  name: string;
  disambiguation?: string;
  type?: string;
  area?: { name: string };
  "life-span"?: { begin?: string; ended?: boolean };
  score: number;
}

export async function searchArtists(query: string): Promise<MBArtistSearchResult[]> {
  try {
    const res = await mbFetch(`/artist?query=${encodeURIComponent(query)}&limit=5&fmt=json`, { revalidate: 300 });
    if (!res.ok) return [];
    const data = await res.json();
    return data.artists ?? [];
  } catch { return []; }
}

export async function fetchWikipediaSummary(title: string): Promise<string | null> {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const res = await fetch(url, { next: { revalidate: 86400 } });
    if (!res.ok) return null;
    const data = await res.json();
    return data.extract ?? null;
  } catch { return null; }
}
