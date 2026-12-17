"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";


const DIGS_KEY = "needledrop_recent_digs";
const MAX_DIGS = 10;

interface UserResult {
  id: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  followerCount: number;
  collectionCount: number;
  logCount: number;
  isFollowing: boolean;
}

interface AlbumResult {
  id?: string;
  discogsId: string;
  title: string;
  artist: string;
  artistMbid?: string | null;
  releaseYear: number | null;
  coverUrl: string | null;
  label: string | null;
  genre: string | null;
  logCount?: number;
  collectionCount?: number;
}

interface Props {
  query: string;
  initialTab: "fans" | "albums";
  users: UserResult[];
  albums: AlbumResult[];
  isLoggedIn: boolean;
  discogsToken: string;
}

export default function SearchPage({ query, initialTab, users, albums, isLoggedIn, discogsToken }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<"fans" | "albums">(initialTab);
  const [visibleUsers, setVisibleUsers] = useState(5);
  const [visibleAlbums, setVisibleAlbums] = useState(12);
  const [followStates, setFollowStates] = useState<Record<string, boolean>>(
    Object.fromEntries(users.map((u) => [u.id, u.isFollowing]))
  );
  const [followLoading, setFollowLoading] = useState<string | null>(null);
  const [recentDigs, setRecentDigs] = useState<string[]>([]);

  // Discogs album search for albums not in DB
  const [discogsResults, setDiscogsResults] = useState<AlbumResult[]>([]);
  const [discogsLoading, setDiscogsLoading] = useState(false);
  const [discogsVisible, setDiscogsVisible] = useState(5);

  // Load recent digs from localStorage, save the current query into the list
  useEffect(() => {
    let stored: string[] = [];
    try {
      const raw = localStorage.getItem(DIGS_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch { /* ignore */ }

    if (query.trim()) {
      // Deduplicate (case-insensitive), newest first
      const deduped = stored.filter((q) => q.toLowerCase() !== query.toLowerCase());
      const updated = [query, ...deduped].slice(0, MAX_DIGS);
      try { localStorage.setItem(DIGS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
      setRecentDigs(updated);
    } else {
      setRecentDigs(stored);
    }
  }, [query]);

  // Auto-load Discogs when albums tab is shown on mount
  useEffect(() => {
    if (tab === "albums" && query) loadDiscogsResults();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadDiscogsResults() {
    if (!query || discogsResults.length > 0) return;
    setDiscogsLoading(true);
    const res = await fetch(`/api/discogs/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    setDiscogsResults(data.results ?? []);
    setDiscogsLoading(false);
  }

  async function handleFollow(userId: string) {
    if (!isLoggedIn) return;
    setFollowLoading(userId);
    const res = await fetch("/api/follow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: userId }),
    });
    if (res.ok) {
      const data = await res.json();
      setFollowStates((prev) => ({ ...prev, [userId]: data.following }));
    }
    setFollowLoading(null);
  }

  function removeDig(term: string) {
    setRecentDigs((prev) => {
      const updated = prev.filter((q) => q !== term);
      try { localStorage.setItem(DIGS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
      return updated;
    });
  }

  function clearAllDigs() {
    setRecentDigs([]);
    try { localStorage.removeItem(DIGS_KEY); } catch { /* ignore */ }
  }

  function redig(term: string) {
    router.push(`/search?q=${encodeURIComponent(term)}`);
  }

  const [draft, setDraft] = useState(query);

  function submitDig(e: React.FormEvent) {
    e.preventDefault();
    const q = draft.trim();
    if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  return (
    <div className="nd-dig">
      <h1 className="ms-h1">Dig</h1>

      {/* Dig box: big search plus recent digs */}
      <div className="ms-box nd-dig-box">
        <form onSubmit={submitDig} className="nd-dig-form" role="search">
          <label htmlFor="nd-dig-q" className="sr-only">Dig for records, artists or fans</label>
          <input
            id="nd-dig-q"
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Records, artists, fans"
            className="nd-input nd-dig-input"
            autoFocus={!query}
          />
          <button type="submit" className="ms-btn fill nd-big">Dig</button>
        </form>
        {recentDigs.length > 0 && (
          <div className="nd-dig-recent">
            <span>Recent digs:</span>
            {recentDigs.map((term) => (
              <span key={term} className="nd-dig-chip">
                <button type="button" onClick={() => redig(term)}>{term}</button>
                <button type="button" onClick={() => removeDig(term)} aria-label={`Remove "${term}" from recent digs`}>×</button>
              </span>
            ))}
            <button type="button" className="nd-dig-clear" onClick={clearAllDigs}>Clear all</button>
          </div>
        )}
      </div>

      {query && (
        <>
          {/* Tabs: Albums first, Fans second */}
          <div className="ms-tabs nd-dig-tabs" role="tablist">
            {(["albums", "fans"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => { setTab(t); if (t === "albums") loadDiscogsResults(); }}
                className={"ms-tab" + (tab === t ? " on" : "")}
              >
                {t} {t === "albums" ? albums.length : users.length}
              </button>
            ))}
          </div>

          {/* Albums tab */}
          {tab === "albums" && (
            <div className="ms-stack">
              {albums.length > 0 && (
                <section className="ms-box">
                  <h2 className="ms-bar">On NeedleDrop <span className="cta">{albums.length} album{albums.length === 1 ? "" : "s"}</span></h2>
                  <div className="nd-dig-grid">
                    {albums.slice(0, visibleAlbums).map((album) => (
                      <AlbumTile key={album.discogsId} album={album} />
                    ))}
                  </div>
                  {albums.length > visibleAlbums && (
                    <LoadMore
                      label={`Show ${Math.min(12, albums.length - visibleAlbums)} more of ${albums.length - visibleAlbums}`}
                      onClick={() => setVisibleAlbums((v) => v + 12)}
                    />
                  )}
                </section>
              )}

              <section className="ms-box">
                <h2 className="ms-bar">Not here yet: from Discogs <span className="cta">opening one adds its page</span></h2>
                {discogsLoading ? (
                  <p className="nd-dig-empty">Digging through Discogs…</p>
                ) : discogsResults.length === 0 ? (
                  <p className="nd-dig-empty">No Discogs results found.</p>
                ) : (
                  <>
                    {discogsResults.slice(0, discogsVisible).map((album) => (
                      <AlbumRow key={album.discogsId} album={album} />
                    ))}
                    {discogsResults.length > discogsVisible && (
                      <LoadMore
                        label={`Show more (${discogsResults.length - discogsVisible} left)`}
                        onClick={() => setDiscogsVisible((v) => v + 10)}
                      />
                    )}
                  </>
                )}
              </section>
            </div>
          )}

          {/* Fans tab */}
          {tab === "fans" && (
            <section className="ms-box">
              <h2 className="ms-bar">Fans <span className="cta">{users.length} found</span></h2>
              {users.length === 0 ? (
                <p className="nd-dig-empty">No fans by that name yet.</p>
              ) : (
                <>
                  {users.slice(0, visibleUsers).map((user) => (
                    <div key={user.id} className="nd-dig-row">
                      <Link href={`/${user.username}`} className="shrink-0">
                        {user.avatarUrl ? (
                          <Image src={user.avatarUrl} alt={user.username} width={56} height={56}
                            className="object-cover nd-dig-av" unoptimized />
                        ) : (
                          <span className="nd-dig-av">{user.username[0].toUpperCase()}</span>
                        )}
                      </Link>
                      <div className="nd-dig-row-main">
                        <Link href={`/${user.username}`} className="nd-dig-name">{user.username}</Link>
                        {user.bio && <p className="nd-dig-sub nd-trunc">{user.bio}</p>}
                        <p className="nd-dig-sub">{user.collectionCount} records · {user.logCount} logged · {user.followerCount} fans</p>
                      </div>
                      {isLoggedIn && (
                        <div className="nd-dig-row-acts">
                          <button
                            type="button"
                            onClick={() => handleFollow(user.id)}
                            disabled={followLoading === user.id}
                            className={"ms-btn sm" + (followStates[user.id] ? "" : " fill")}
                          >
                            {followStates[user.id] ? "Listening" : "Follow"}
                          </button>
                          <Link href={`/messages/${user.username}`} className="ms-btn sm">Send a note</Link>
                        </div>
                      )}
                    </div>
                  ))}
                  {users.length > visibleUsers && (
                    <LoadMore
                      label={`Show more fans (${users.length - visibleUsers} left)`}
                      onClick={() => setVisibleUsers((v) => v + 10)}
                    />
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function AlbumTile({ album }: { album: AlbumResult }) {
  const href = `/album/${encodeURIComponent(album.discogsId)}`;
  return (
    <div className="nd-dig-tile">
      <Link href={href} className="nd-dig-cover" aria-label={`${album.title} by ${album.artist}`}>
        {album.coverUrl ? (
          <Image src={album.coverUrl} alt="" fill sizes="(max-width: 760px) 45vw, 180px" className="object-cover" unoptimized />
        ) : (
          <span className="nd-dig-noart">{album.title}</span>
        )}
      </Link>
      <Link href={href} className="nd-dig-title">{album.title}</Link>
      <span className="nd-dig-sub nd-trunc">
        {album.artistMbid ? <Link href={`/artist/${album.artistMbid}`}>{album.artist}</Link> : album.artist}
        {album.releaseYear ? ` · ${album.releaseYear}` : ""}
      </span>
      <span className="nd-dig-sub">{album.collectionCount ?? 0} own it · {album.logCount ?? 0} {album.logCount === 1 ? "spin" : "spins"}</span>
    </div>
  );
}

function AlbumRow({ album }: { album: AlbumResult }) {
  const href = `/album/${encodeURIComponent(album.discogsId)}`;
  return (
    <div className="nd-dig-row">
      <Link href={href} className="shrink-0" aria-label={`${album.title} by ${album.artist}`}>
        {album.coverUrl ? (
          <Image src={album.coverUrl} alt="" width={56} height={56} className="object-cover nd-dig-thumb" unoptimized />
        ) : (
          <span className="nd-dig-thumb" />
        )}
      </Link>
      <div className="nd-dig-row-main">
        <Link href={href} className="nd-dig-name">{album.title}</Link>
        <p className="nd-dig-sub nd-trunc">
          {album.artist}
          {album.releaseYear ? ` · ${album.releaseYear}` : ""}
          {album.label ? ` · ${album.label}` : ""}
        </p>
      </div>
      <Link href={href} className="ms-btn sm">Open</Link>
    </div>
  );
}

function LoadMore({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="nd-dig-more">
      <button type="button" onClick={onClick} className="ms-btn">{label}</button>
    </div>
  );
}
