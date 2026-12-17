import { redirect } from "next/navigation";
import { after } from "next/server";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { SPOTIFY_ENABLED } from "@/lib/features";
import Image from "next/image";
import Link from "next/link";
import AlbumActions from "@/components/AlbumActions";
import CoverArt from "@/components/CoverArt";
import AlbumTabsClient from "@/components/AlbumTabsClient";
import GenreEditor from "@/components/GenreEditor";
import AddToDatabaseTrigger from "@/components/AddToDatabaseTrigger";
import { mbFetch } from "@/lib/musicbrainz";
import { discogsConfigured, discogsFetch } from "@/lib/discogs";
import { cleanDiscogsName, upsertSharedAlbum, type AlbumInput } from "@/lib/albumWrites";
import { catalogState, copySmallCover, fillAlbumFromSources, storedTracks } from "@/lib/catalog";

// First visit to an album we've never filled: wait this long for Discogs and
// MusicBrainz, then show what we have (the next visit tries again).
const FIRST_FILL_BUDGET_MS = 8000;

interface Props {
  params: Promise<{ discogsId: string }>;
  searchParams: Promise<{ new?: string; id?: string }>;
}

const C = {
  bg:            "var(--skin-bg)",
  surface:       "var(--skin-surface)",
  surfaceRaised: "var(--skin-surface-raised)",
  border:        "var(--skin-border)",
  text:          "var(--skin-text)",
  muted:         "var(--skin-muted)",
  subtle:        "var(--skin-subtle)",
  accent:        "var(--skin-accent)",
};

function MiniStars({ value }: { value: number }) {
  return (
    <span style={{ display: "inline-flex", gap: 2, fontSize: 20, lineHeight: 1 }}>
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = value >= i ? 1 : value >= i - 0.5 ? 0.5 : 0;
        return (
          <span key={i} style={{ position: "relative", width: 20, height: 20, display: "inline-block" }}>
            <span style={{ position: "absolute", inset: 0, color: "var(--skin-border)" }}>★</span>
            <span style={{ position: "absolute", inset: 0, color: "var(--skin-star)", overflow: "hidden", width: `${fill * 100}%` }}>★</span>
          </span>
        );
      })}
    </span>
  );
}

// The fan columns a public page may load: never tokens or payment ids.
const PUBLIC_FAN = { id: true, username: true, avatarUrl: true, nowSpinning: true } as const;

// Reusable include block so we don't repeat it in two places
const ALBUM_INCLUDES = {
  logs: { where: { userDeleted: false }, orderBy: { playedAt: "desc" as const }, include: { user: { select: PUBLIC_FAN }, spins: true } },
  collection: { include: { user: { select: PUBLIC_FAN } } },
  wantlist: { include: { user: { select: PUBLIC_FAN } } },
  comments: {
    where: { parentId: null, deleted: false },
    orderBy: { createdAt: "desc" as const },
    take: 50,
    include: {
      user: { select: { username: true, avatarUrl: true } },
      CommentSpin: { select: { userId: true } },
      replies: {
        where: { deleted: false },
        orderBy: { createdAt: "asc" as const },
        include: {
          user: { select: { username: true, avatarUrl: true } },
          CommentSpin: { select: { userId: true } },
        },
      },
    },
  },
};

// Resolve a Spotify album ID → MB release via MusicBrainz URL lookup,
// then upsert the album record from MB data. Used as fallback when
// Spotify credentials aren't available.
async function ensureSpotifyAlbumViaMB(discogsId: string, spotifyId: string): Promise<void> {
  try {
    const spotifyUrl = `https://open.spotify.com/album/${spotifyId}`;
    const urlRes = await mbFetch(`/url?resource=${encodeURIComponent(spotifyUrl)}&inc=release-rels&fmt=json`, { revalidate: 86400 });
    if (!urlRes.ok) return;
    const urlData = await urlRes.json();
    const releaseId: string | undefined = urlData.relations?.find(
      (r: { type: string; release?: { id: string } }) => (r.type === "free streaming" || r.type === "streaming music") && r.release?.id
    )?.release?.id;
    if (!releaseId) return;

    const relRes = await mbFetch(`/release/${releaseId}?inc=artist-credits+release-groups&fmt=json`, { revalidate: 86400 });
    if (!relRes.ok) return;
    const rel = await relRes.json();

    const title       = rel.title ?? "Unknown Album";
    const artist      = rel["artist-credit"]?.[0]?.artist?.name ?? "Unknown Artist";
    const artistMbid  = rel["artist-credit"]?.[0]?.artist?.id ?? null;
    const releaseYear = rel.date ? parseInt(rel.date.slice(0, 4)) : null;
    const label       = rel["label-info"]?.[0]?.label?.name ?? null;
    const rgId        = rel["release-group"]?.id ?? null;
    const coverUrl    = rgId ? `https://coverartarchive.org/release-group/${rgId}/front` : null;

    await prisma.album.upsert({
      where:  { discogsId },
      update: { title, artist, artistMbid, releaseYear, label, coverUrl },
      create: { discogsId, title, artist, artistMbid, releaseYear, label, coverUrl, genre: null },
    });
  } catch { /* non-fatal */ }
}

// When a spotify:album: discogsId isn't in the DB yet, try Spotify first
// then fall back to MusicBrainz URL lookup.
async function ensureSpotifyAlbum(discogsId: string): Promise<void> {
  if (!discogsId.toLowerCase().startsWith("spotify:album:")) return;
  const spotifyId = discogsId.slice("spotify:album:".length);
  if (!spotifyId) return;

  const clientId     = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;

  // Try Spotify API if credentials are present
  if (clientId && clientSecret) {
    try {
      const tokenRes = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
        cache: "no-store",
      });
      if (tokenRes.ok) {
        const { access_token } = await tokenRes.json();
        const albumRes = await fetch(`https://api.spotify.com/v1/albums/${spotifyId}`, {
          headers: { Authorization: `Bearer ${access_token}` },
          next: { revalidate: 86400 },
        });
        if (albumRes.ok) {
          const data = await albumRes.json();
          const artist = data.artists?.[0]?.name ?? data.album_artists?.[0]?.name ?? "Unknown Artist";
          await prisma.album.upsert({
            where:  { discogsId },
            update: { title: data.name, artist, coverUrl: data.images?.[0]?.url ?? null, releaseYear: data.release_date ? parseInt(data.release_date.slice(0, 4)) : null, label: data.label ?? null },
            create: { discogsId, title: data.name, artist, coverUrl: data.images?.[0]?.url ?? null, releaseYear: data.release_date ? parseInt(data.release_date.slice(0, 4)) : null, label: data.label ?? null, genre: null },
          });
          return;
        }
      }
    } catch { /* fall through to MB */ }
  }

  // Fallback: resolve via MusicBrainz URL lookup
  await ensureSpotifyAlbumViaMB(discogsId, spotifyId);
}

const NO_IDS = { discogsMasterId: null, discogsReleaseId: null, mbReleaseGroupId: null, mbReleaseId: null };

// When a mb: discogsId isn't in the DB, fetch the release group from
// MusicBrainz and save it through the one-album-per-record path, so a record
// we already hold under another address is reused, not copied.
// Returns the album's address.
async function ensureMBAlbum(discogsId: string): Promise<string | null> {
  if (!discogsId.toLowerCase().startsWith("mb:")) return null;
  const mbid = discogsId.slice(3).toLowerCase(); // strip "mb:"
  if (!/^[0-9a-f-]{36}$/.test(mbid)) return null;
  try {
    const rgRes = await mbFetch(`/release-group/${mbid}?inc=artist-credits&fmt=json`, { revalidate: 86400 });
    if (!rgRes.ok) return null;
    const rg = await rgRes.json();
    const input: AlbumInput = {
      ...NO_IDS,
      discogsId,
      title: String(rg.title ?? "Unknown Album").slice(0, 300),
      artist: String(rg["artist-credit"]?.[0]?.artist?.name ?? rg["artist-credit"]?.[0]?.name ?? "Unknown Artist").slice(0, 300),
      releaseYear: rg["first-release-date"] ? parseInt(rg["first-release-date"].slice(0, 4)) || null : null,
      coverUrl: null, // checked and filled by the catalog fill
      label: null,
      genre: null,
      genres: [],
      mbid: null,
      mbReleaseGroupId: mbid,
    };
    const album = await upsertSharedAlbum(input);
    const artistMbid = rg["artist-credit"]?.[0]?.artist?.id;
    if (!album.artistMbid && typeof artistMbid === "string") {
      await prisma.album.update({ where: { id: album.id }, data: { artistMbid } }).catch(() => {});
    }
    return album.discogsId;
  } catch { return null; }
}

// Same for a numeric Discogs master ID.
async function ensureDiscogsAlbum(discogsId: string): Promise<string | null> {
  if (!/^\d+$/.test(discogsId)) return null;
  try {
    if (!discogsConfigured()) return null;
    const res = await discogsFetch(`/masters/${discogsId}`, { revalidate: 86400 });
    if (!res.ok) return null;
    const data = await res.json();
    const album = await upsertSharedAlbum({
      ...NO_IDS,
      discogsId,
      discogsMasterId: discogsId,
      title: String(data.title ?? "Unknown Album").slice(0, 300),
      artist: data.artists?.[0]?.name ? cleanDiscogsName(data.artists[0].name).slice(0, 300) : "Unknown Artist",
      releaseYear: data.year ? parseInt(String(data.year)) || null : null,
      coverUrl: null, // checked and filled by the catalog fill
      label: null,
      genre: data.genres?.[0] ?? null,
      genres: [],
      mbid: null,
    });
    return album.discogsId;
  } catch { return null; }
}

// Given a discogsId (any format) that the self-heal attempts above couldn't
// resolve, make one lightweight, non-retrying attempt to derive an
// "Artist Title" string — just enough to pre-fill and auto-run the
// AddToDatabase modal's search so a fan isn't stuck typing in a query by hand.
async function deriveSearchQuery(discogsId: string): Promise<string> {
  if (SPOTIFY_ENABLED && discogsId.toLowerCase().startsWith("spotify:album:")) {
    const spotifyId = discogsId.slice("spotify:album:".length);
    try {
      const clientId     = process.env.SPOTIFY_CLIENT_ID;
      const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
      if (!clientId || !clientSecret) throw new Error("no creds");
      const tokenRes = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
        cache: "no-store",
      });
      if (!tokenRes.ok) throw new Error("token fail");
      const { access_token } = await tokenRes.json();
      const albumRes = await fetch(`https://api.spotify.com/v1/albums/${spotifyId}`, {
        headers: { Authorization: `Bearer ${access_token}` },
        next: { revalidate: 3600 },
      });
      if (!albumRes.ok) throw new Error("album fail");
      const data = await albumRes.json();
      const artist = (data.artists?.[0]?.name ?? "").trim();
      const title  = (data.name ?? "").trim();
      return [artist, title].filter(Boolean).join(" ");
    } catch { /* fall through */ }
  }

  if (discogsId.toLowerCase().startsWith("mb:")) {
    const mbid = discogsId.slice(3);
    try {
      const res = await mbFetch(`/release-group/${mbid}?inc=artist-credits&fmt=json`, { revalidate: 3600 });
      if (!res.ok) throw new Error("mb fail");
      const data = await res.json();
      const artist = (data["artist-credit"]?.[0]?.artist?.name ?? "").trim();
      const title  = (data.title ?? "").trim();
      return [artist, title].filter(Boolean).join(" ");
    } catch { /* fall through */ }
  }

  if (/^\d+$/.test(discogsId)) {
    try {
      if (!discogsConfigured()) throw new Error("no token");
      const res = await discogsFetch(`/masters/${discogsId}`, { revalidate: 3600 });
      if (!res.ok) throw new Error("discogs fail");
      const data = await res.json();
      const artist = (data.artists?.[0]?.name ?? "").replace(/\s*\(\d+\)$/, "").trim();
      const title  = (data.title ?? "").trim();
      return [artist, title].filter(Boolean).join(" ");
    } catch { /* fall through */ }
  }

  return "";
}

// Never serve a cached version — album records can be created moments before
// this page is first requested (race with the create → redirect flow).
export const dynamic = "force-dynamic";

// Small select-only lookup for the title/description. It deliberately skips
// the page's self-healing fetches; an unknown album just gets a generic title.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { discogsId: raw } = await params;
  let discogsId = raw;
  try { discogsId = decodeURIComponent(raw); } catch { /* already decoded */ }
  const album = await prisma.album.findFirst({
    where: { discogsId: { equals: discogsId, mode: "insensitive" } },
    select: { title: true, artist: true, releaseYear: true, label: true },
  }).catch(() => null);
  if (!album) return { title: "Album" };

  const title = `${album.title} — ${album.artist}`;
  const facts = [album.releaseYear ? String(album.releaseYear) : null, album.label].filter(Boolean);
  const description = facts.length > 0
    ? `${album.title} by ${album.artist} (${facts.join(", ")}). Listens, reviews and collectors on NeedleDrop.`
    : `${album.title} by ${album.artist}. Listens, reviews and collectors on NeedleDrop.`;
  return {
    title,
    description,
    openGraph: { title, description, siteName: "NeedleDrop", type: "music.album" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function AlbumPage({ params, searchParams }: Props) {
  const { discogsId: rawDiscogsId } = await params;
  // Route params can arrive still percent-encoded (e.g. "mb%3Axxx" instead of
  // "mb:xxx") depending on how the request was proxied — decode defensively so
  // prefix checks like startsWith("mb:") match reliably. Decoding an
  // already-decoded string is a safe no-op.
  let discogsId = rawDiscogsId;
  try { discogsId = decodeURIComponent(rawDiscogsId); } catch { /* already decoded */ }
  const { id: albumDbId } = await searchParams;
  const { userId: clerkId } = await auth();

  let album = await prisma.album.findUnique({
    where: { discogsId },
    include: ALBUM_INCLUDES,
  });

  // If the discogsId lookup missed, try by DB primary key first — this is
  // guaranteed to find a record that was just written (no pooler lag on PK
  // lookups), and is passed via ?id= when navigating from AddToDatabase.
  if (!album && albumDbId) {
    album = await prisma.album.findUnique({
      where: { id: albumDbId },
      include: ALBUM_INCLUDES,
    }) ?? null;
  }

  // Case-insensitive fallback — handles SPOTIFY:ALBUM: vs spotify:album: mismatch.
  // Numeric Discogs IDs have no case, so they skip this (it can't use the index).
  if (!album && !/^\d+$/.test(discogsId)) {
    album = await prisma.album.findFirst({
      where: { discogsId: { equals: discogsId, mode: "insensitive" } },
      include: ALBUM_INCLUDES,
    }) ?? null;
  }

  // Merged into another album (one album per record): send old links there.
  if (!album) {
    const moved = await prisma.albumRedirect.findUnique({ where: { discogsId } });
    const target = moved
      ? await prisma.album.findUnique({ where: { id: moved.albumId }, select: { discogsId: true } })
      : null;
    if (target) redirect(`/album/${encodeURIComponent(target.discogsId)}`);
  }

  // Self-heal for spotify: fetch from Spotify API and upsert, then retry.
  if (!album && SPOTIFY_ENABLED && discogsId.toLowerCase().startsWith("spotify:album:")) {
    await ensureSpotifyAlbum(discogsId);
    album = await prisma.album.findUnique({
      where: { discogsId },
      include: ALBUM_INCLUDES,
    }) ?? await prisma.album.findFirst({
      where: { discogsId: { equals: discogsId, mode: "insensitive" } },
      include: ALBUM_INCLUDES,
    }) ?? null;
  }

  // Self-heal for mb: release group IDs (artist discography links) and
  // numeric Discogs master IDs: save the album, then show it. If we already
  // held the record under another address, go there.
  if (!album && (discogsId.toLowerCase().startsWith("mb:") || /^\d+$/.test(discogsId))) {
    const slug = discogsId.toLowerCase().startsWith("mb:")
      ? await ensureMBAlbum(discogsId)
      : await ensureDiscogsAlbum(discogsId);
    if (slug && slug !== discogsId) redirect(`/album/${encodeURIComponent(slug)}`);
    if (slug) {
      album = await prisma.album.findUnique({ where: { discogsId: slug }, include: ALBUM_INCLUDES }) ?? null;
    }
  }

  // Nothing we can do — the ID is unrecognised or every API call failed.
  if (!album) {
    const searchQuery = await deriveSearchQuery(discogsId);
    return (
      <div className="min-h-screen" style={{ backgroundColor: C.bg, color: C.text }}>
        <div className="ms-page">
          <Link href="/activity" className="ms-back">← Back to E-Zine</Link>
          <div className="ms-box" style={{ maxWidth: 560, margin: "40px auto" }}>
            <div className="ms-bar hot">Album not found</div>
            <div className="ms-pad" style={{ padding: 32, textAlign: "center" }}>
              <p style={{ fontSize: 14, color: C.muted, lineHeight: 1.6, margin: "0 0 20px" }}>
                We couldn&apos;t automatically fetch this album. {searchQuery ? "We've searched for it below — pick the right match." : "Search for it below to add it to the catalogue by hand."}
              </p>
              <AddToDatabaseTrigger autoOpen initialQuery={searchQuery} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const currentUser = clerkId
    ? await prisma.user.findUnique({
        where: { clerkId },
        include: {
          collection: { where: { albumId: album.id } },
          wantlist: { where: { albumId: album.id } },
        },
      })
    : null;

  const logsWithRating = album.logs.filter((l) => l.rating !== null);
  const avgRating = logsWithRating.length > 0
    ? logsWithRating.reduce((sum, l) => sum + (l.rating ?? 0), 0) / logsWithRating.length
    : null;

  const inCollection = (currentUser?.collection.length ?? 0) > 0;
  const inWantlist = (currentUser?.wantlist.length ?? 0) > 0;

  // Ours first: the page reads our copy. An album we've never filled is
  // filled now (within a time budget); an old copy is refreshed after the
  // page is sent, so nobody waits on Discogs or MusicBrainz for it.
  // An album that was part-filled (a source was busy) has something to show,
  // so it's retried in the background too.
  const state = catalogState(album);
  if (state === "never" && album.tracklist == null) {
    await fillAlbumFromSources(album.id, { signal: AbortSignal.timeout(FIRST_FILL_BUDGET_MS) }).catch(() => null);
    album = await prisma.album.findUnique({ where: { id: album.id }, include: ALBUM_INCLUDES }) ?? album;
  } else if (state !== "fresh") {
    const id = album.id;
    after(() => fillAlbumFromSources(id, { signal: AbortSignal.timeout(20_000) }).then(() => undefined, () => undefined));
  } else if (!album.coverCopyUrl && album.coverThumbUrl) {
    // Filled, but our small copy of the cover is missing (storage was busy or not set up then)
    const { id, coverThumbUrl } = album;
    after(async () => {
      const copy = await copySmallCover(id, coverThumbUrl, { signal: AbortSignal.timeout(10_000) });
      if (copy) await prisma.album.update({ where: { id }, data: { coverCopyUrl: copy } }).catch(() => null);
    });
  }

  const pressings = await prisma.pressing.findMany({
    where: { albumId: album.id },
    orderBy: [{ year: { sort: "asc", nulls: "last" } }, { country: "asc" }],
    take: 100,
  });
  const ownedPressingIds = new Set(
    (currentUser?.collection ?? []).map((c) => c.pressingId).filter((p): p is string => !!p),
  );
  const shelvedPressingIds = new Set(album.collection.map((c) => c.pressingId).filter((p): p is string => !!p));

  const formattedLogs = album.logs.map((log) => ({
    id: log.id,
    playedAt: log.playedAt.toISOString(),
    rating: log.rating,
    review: log.review,
    format: log.format,
    source: log.source,
    spinCount: log.spins.length,
    userHasSpun: currentUser ? log.spins.some((s) => s.userId === currentUser.id) : false,
    user: { username: log.user.username, avatarUrl: log.user.avatarUrl },
  }));

  const formattedTracks = storedTracks(album.tracklist).map((t) => ({
    position: t.position,
    title: t.title,
    length: t.lengthMs ?? undefined,
  }));

  const formattedPressings = pressings.map((p) => ({
    id: p.discogsReleaseId ?? p.mbReleaseId ?? p.id,
    country: p.country ?? "",
    year: p.year,
    label: p.label,
    catno: p.catalogNumber,
    format: p.format,
    variant: null,
    owned: !!p.discogsReleaseId && ownedPressingIds.has(p.discogsReleaseId),
    onShelves: !!p.discogsReleaseId && shelvedPressingIds.has(p.discogsReleaseId),
  }));

  const formattedComments = album.comments.map((c) => ({
    id: c.id,
    content: c.content,
    createdAt: c.createdAt.toISOString(),
    user: c.user,
    spinCount: c.CommentSpin.length,
    userHasSpun: currentUser ? c.CommentSpin.some((s) => s.userId === currentUser.id) : false,
    replies: c.replies.map((r) => ({
      id: r.id,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
      user: r.user,
      spinCount: r.CommentSpin.length,
      userHasSpun: currentUser ? r.CommentSpin.some((s) => s.userId === currentUser.id) : false,
      replies: [],
    })),
  }));

  // Build ratings histogram (10 buckets, 0.5–5 stars)
  const histData: number[] = Array(10).fill(0);
  album.logs.forEach((l) => {
    if (l.rating != null) {
      const bucket = Math.min(9, Math.round((l.rating / 0.5) - 1));
      histData[Math.max(0, bucket)]++;
    }
  });
  const histMax = Math.max(...histData, 1);

  // Who's spinning now (live listeners from collection)
  const spinningNow = album.collection.filter((c) => c.user.nowSpinning === album.id).slice(0, 5);

  function fmtK(n: number) {
    return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n);
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: C.bg, color: C.text }}>
      <div className="ms-page">

        <Link href="/activity" className="ms-back">← Back to E-Zine</Link>

        {/* ── Album hero ──────────────────────────── */}
        <div className="ms-album-hero">
          <div>
            <CoverArt src={album.coverUrl} fallback={album.coverCopyUrl} alt={album.title} size={280}
              style={{ width: "100%", height: "auto", aspectRatio: "1", objectFit: "cover", border: `3px solid ${C.border}`, boxShadow: `4px 4px 0 ${C.border}`, display: "block" }} />
            <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
              {currentUser ? (
                <AlbumActions
                  albumId={album.id}
                  discogsId={album.discogsId}
                  title={album.title}
                  artist={album.artist}
                  releaseYear={album.releaseYear}
                  coverUrl={album.coverUrl}
                  label={album.label}
                  genre={album.genre}
                  inCollection={inCollection}
                  inWantlist={inWantlist}
                />
              ) : (
                <>
                  <button className="ms-btn hot" style={{ flex: 1 }}>+ Log a listen</button>
                  <button className="ms-btn">♡ Want</button>
                </>
              )}
            </div>
          </div>

          <div>
            <div className="ms-label">{[album.genre, album.label].filter(Boolean).join(" · ")}</div>
            <h1 className="ms-album-title">{album.title}</h1>
            {album.artistMbid ? (
              <Link href={`/artist/${album.artistMbid}`} className="ms-album-artist" style={{ textDecoration: "none" }}>
                {album.artist}
              </Link>
            ) : (
              <div className="ms-album-artist">{album.artist}</div>
            )}

            {/* Rating + listens */}
            {avgRating !== null && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "12px 0 4px", flexWrap: "wrap" }}>
                <MiniStars value={avgRating} />
                <span style={{ fontFamily: "var(--font-nd-serif)", fontSize: 26, color: C.text }}>{avgRating.toFixed(1)}</span>
                <span className="ms-time">from {fmtK(logsWithRating.length)} listens</span>
              </div>
            )}

            {album.releaseYear && (
              <div className="ms-time" style={{ marginTop: 4 }}>{album.releaseYear}</div>
            )}

            {/* Genre editor — visible to logged-in fans */}
            {currentUser && (
              <GenreEditor albumId={album.id} initialGenres={album.genres} />
            )}

            {/* Stat strip */}
            <div className="ms-stat-strip" style={{ marginTop: 20 }}>
              <div className="ms-stat">
                <div className="n">{fmtK(album.collection.length)}</div>
                <div className="k">Own it</div>
              </div>
              <div className="ms-stat">
                <div className="n">{fmtK(album.logs.length)}</div>
                <div className="k">Listens</div>
              </div>
              <div className="ms-stat">
                <div className="n">{fmtK(album.wantlist.length)}</div>
                <div className="k">Want it</div>
              </div>
              {logsWithRating.length > 0 && (
                <div className="ms-stat" style={{ minWidth: 120 }}>
                  <div className="k" style={{ marginBottom: 8 }}>Ratings</div>
                  <div className="ms-hist">
                    {histData.map((h, i) => (
                      <i key={i} style={{ height: `${(h / histMax) * 100}%`, opacity: 0.4 + (i / 10) * 0.5 }} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Two-column body ─────────────────────── */}
        <div className="ms-cols album">
          <div className="ms-stack">
            {/* Pressings — the collector signature feature */}
            {formattedPressings.length > 0 && (
              <div className="ms-box">
                <div className="ms-bar">
                  Pressings{" "}
                  <span className="cta">{formattedPressings.length} known · {formattedPressings.filter((p) => p.onShelves).length} on fans&apos; shelves</span>
                </div>
                <div className="ms-pad">
                  <table className="ms-press">
                    <thead>
                      <tr>
                        <th>Country / Year</th>
                        <th>Label</th>
                        <th>Catalog №</th>
                        <th>Format</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formattedPressings.map((p, i) => (
                        <tr key={i}>
                          <td>
                            <span className="flag">{p.country}</span>{" "}
                            <span style={{ color: C.muted }}>{p.year}</span>
                            {p.owned && <span className="ms-owned">OWNED</span>}
                          </td>
                          <td style={{ color: C.muted }}>{p.label}</td>
                          <td className="catno">{p.catno}</td>
                          <td>
                            {p.format && (
                              <span className="ms-fmt" style={{ fontSize: 10 }}>{p.format}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Reviews + Discussion + Tracklist */}
            <div className="ms-box">
              <AlbumTabsClient
                albumId={album.id}
                logs={formattedLogs}
                tracks={formattedTracks}
                pressings={formattedPressings}
                initialComments={formattedComments}
                currentUsername={currentUser?.username ?? null}
              />
            </div>
          </div>

          {/* RIGHT RAIL */}
          <aside className="ms-stack">
            {/* Spinning Now */}
            <div className="ms-box">
              <div className="ms-bar hot">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <span className="ms-onair"><span className="d" /></span> SPINNING NOW
                </span>
              </div>
              {spinningNow.length > 0 ? spinningNow.map((c) => (
                <Link key={c.id} href={`/${c.user.username}`} className="ms-rail-row" style={{ textDecoration: "none" }}>
                  {c.user.avatarUrl ? (
                    <Image src={c.user.avatarUrl} alt={c.user.username} width={36} height={36}
                      className="object-cover" style={{ width: 36, height: 36, borderRadius: "50%", border: `1.5px solid ${C.border}`, flexShrink: 0 }} unoptimized />
                  ) : (
                    <div className="ms-avatar" style={{ width: 36, height: 36, fontSize: 14 }}>{c.user.username[0].toUpperCase()}</div>
                  )}
                  <div>
                    <div className="nm">{c.user.username}</div>
                    <div className="sub">spinning now</div>
                  </div>
                </Link>
              )) : (
                <div className="ms-pad" style={{ fontSize: 13, color: C.subtle }}>
                  No one spinning right now.
                </div>
              )}
              <div className="ms-pad">
                <div style={{ fontSize: 13, color: C.muted }}>{fmtK(album.collection.length)} collectors own this</div>
              </div>
            </div>

            {/* Also by artist */}
            {album.artistMbid && (
              <div className="ms-box">
                <div className="ms-bar">Also by {album.artist.split(" ")[0]}</div>
                <div className="ms-pad">
                  <p style={{ fontSize: 13.5, color: C.muted, lineHeight: 1.55, margin: "0 0 14px" }}>
                    Full discography, biography, and upcoming shows on the artist page.
                  </p>
                  <Link href={`/artist/${album.artistMbid}`} className="ms-btn" style={{ display: "block", textAlign: "center", width: "100%", textDecoration: "none" }}>
                    Go to {album.artist} →
                  </Link>
                </div>
              </div>
            )}

            {/* Marketplace teaser */}
            <div className="ms-mkt-teaser">
              <div className="hd">
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--skin-hot)", display: "inline-block", flexShrink: 0 }} />
                Marketplace · Soon
              </div>
              <p style={{ fontSize: 13.5, color: C.muted, lineHeight: 1.5, margin: "10px 0 14px" }}>
                Buy &amp; sell copies of <em>{album.title}</em> peer-to-peer — lower commission than Discogs.
              </p>
              <Link href="/market" className="ms-btn" style={{ display: "block", textAlign: "center", width: "100%", textDecoration: "none" }}>
                Notify me →
              </Link>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
