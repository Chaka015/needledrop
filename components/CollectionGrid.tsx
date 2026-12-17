"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import LogListenModal from "./LogListenModal";
import { useRouter } from "next/navigation";

const C = {
  surface:       "var(--skin-surface)",
  surfaceRaised: "var(--skin-surface-raised)",
  border:        "var(--skin-border)",
  text:          "var(--skin-text)",
  muted:         "var(--skin-muted)",
  subtle:        "var(--skin-subtle)",
  accent:        "var(--skin-accent)",
};

const SORT_OPTIONS = [
  { id: "recent", label: "Recently Added" },
  { id: "az", label: "Album A–Z" },
  { id: "za", label: "Album Z–A" },
  { id: "artist-az", label: "Artist A–Z" },
  { id: "artist-za", label: "Artist Z–A" },
  { id: "year-asc", label: "Year ↑" },
  { id: "year-desc", label: "Year ↓" },
];

interface Album {
  discogsId: string;
  title: string;
  artist: string;
  artistMbid: string | null;
  releaseYear: number | null;
  coverUrl: string | null;
  label: string | null;
  genre: string | null;
}

interface CollectionItem {
  id: string;
  isFeatured: boolean;
  album: Album;
}

export default function CollectionGrid({ items }: { items: CollectionItem[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [logTarget, setLogTarget] = useState<Album | null>(null);
  const [featuring, setFeaturing] = useState<string | null>(null);
  const [featuredIds, setFeaturedIds] = useState<Set<string>>(
    new Set(items.filter((i) => i.isFeatured).map((i) => i.id))
  );
  const [maxError, setMaxError] = useState(false);

  const searched = query.trim()
    ? items.filter(
        (c) =>
          c.album.title.toLowerCase().includes(query.toLowerCase()) ||
          c.album.artist.toLowerCase().includes(query.toLowerCase())
      )
    : items;

  const sorted = [...searched].sort((a, b) => {
    switch (sort) {
      case "az": return a.album.title.localeCompare(b.album.title);
      case "za": return b.album.title.localeCompare(a.album.title);
      case "artist-az": return a.album.artist.localeCompare(b.album.artist);
      case "artist-za": return b.album.artist.localeCompare(a.album.artist);
      case "year-asc": return (a.album.releaseYear ?? 0) - (b.album.releaseYear ?? 0);
      case "year-desc": return (b.album.releaseYear ?? 0) - (a.album.releaseYear ?? 0);
      default: return 0; // recent = already ordered by addedAt desc from server
    }
  });

  const displayed = query.trim() ? sorted : sorted.slice(0, 10);

  async function handleFeature(id: string) {
    setFeaturing(id);
    setMaxError(false);

    const res = await fetch("/api/collection/feature", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ collectionId: id }),
    });

    const data = await res.json();

    if (res.status === 409 && data.error === "MAX_FEATURED") {
      setMaxError(true);
    } else if (res.ok) {
      setFeaturedIds((prev) => {
        const next = new Set(prev);
        if (data.isFeatured) next.add(id);
        else next.delete(id);
        return next;
      });
      router.refresh();
    }
    setFeaturing(null);
  }

  return (
    <div className="w-full">
      {/* Search + Sort */}
      <div className="flex gap-2 mb-3">
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your records..."
          className="flex-1 text-sm px-4 py-2 outline-none transition-colors duration-100"
          style={{ backgroundColor: C.surface, border: `1px solid ${C.border}`, color: C.text, borderRadius: 0 }}
          onFocus={(e) => (e.currentTarget.style.borderColor = C.accent)}
          onBlur={(e) => (e.currentTarget.style.borderColor = C.border)} />
        <select value={sort} onChange={(e) => setSort(e.target.value)}
          className="text-xs font-mono px-3 py-2 outline-none transition-colors duration-100"
          style={{ backgroundColor: C.surface, border: `1px solid ${C.border}`, color: C.muted, borderRadius: 0 }}>
          {SORT_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      </div>

      {maxError && (
        <p className="text-xs font-mono mb-2" style={{ color: "var(--skin-danger, #C0392B)" }}>
          Max 5 featured. Unfeature one first.
        </p>
      )}

      {displayed.length === 0 ? (
        <p className="text-xs font-mono text-center py-6" style={{ color: C.subtle }}>
          {query ? "No matches in your records." : "Nothing in your collection yet."}
        </p>
      ) : (
        <div className="space-y-1">
          {displayed.map((c) => (
            <div key={c.id} className="flex items-center gap-3 p-3"
              style={{ backgroundColor: C.surface, border: `1px solid ${featuredIds.has(c.id) ? C.accent : C.border}` }}>
              <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="shrink-0">
                {c.album.coverUrl ? (
                  <Image src={c.album.coverUrl} alt={c.album.title} width={48} height={48}
                    className="object-cover shrink-0" style={{ width: 48, height: 48, borderRadius: 4 }} unoptimized />
                ) : (
                  <div className="shrink-0" style={{ width: 48, height: 48, backgroundColor: C.surfaceRaised, borderRadius: 4 }} />
                )}
              </Link>
              <div className="flex-1 min-w-0">
                <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="text-sm font-medium truncate block hover:underline" style={{ color: C.text }}>{c.album.title}</Link>
                <div className="text-xs font-mono truncate" style={{ color: C.muted }}>
                  {c.album.artistMbid ? (
                    <Link href={`/artist/${c.album.artistMbid}`} className="hover:underline">{c.album.artist}</Link>
                  ) : (
                    c.album.artist
                  )}
                  {c.album.releaseYear ? ` · ${c.album.releaseYear}` : ""}
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => handleFeature(c.id)} disabled={featuring === c.id}
                  className="px-2 py-1.5 text-xs font-mono transition-colors duration-100"
                  style={{
                    backgroundColor: featuredIds.has(c.id) ? C.accent : C.surfaceRaised,
                    color: featuredIds.has(c.id) ? C.text : C.muted,
                    borderRadius: 4,
                    border: `1px solid ${featuredIds.has(c.id) ? C.accent : C.border}`,
                  }}
                  title={featuredIds.has(c.id) ? "Unfeature" : "Feature"}>
                  ★
                </button>
                <button onClick={() => setLogTarget(c.album)}
                  className="px-3 py-1.5 text-xs font-mono transition-colors duration-100"
                  style={{ backgroundColor: C.surfaceRaised, color: C.muted, borderRadius: 4, border: `1px solid ${C.border}` }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = C.text)}
                  onMouseLeave={(e) => (e.currentTarget.style.color = C.muted)}>
                  LOG
                </button>
              </div>
            </div>
          ))}
          {!query && items.length > 10 && (
            <p className="text-xs font-mono text-center pt-2" style={{ color: C.subtle }}>
              Showing 10 of {items.length} — search to find more
            </p>
          )}
        </div>
      )}

      {logTarget && (
        <LogListenModal album={{ ...logTarget, albumTitle: logTarget.title }}
          onClose={() => setLogTarget(null)}
          onSuccess={() => { setLogTarget(null); router.refresh(); }} />
      )}
    </div>
  );
}
