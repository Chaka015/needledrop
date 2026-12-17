"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AddToCollection from "./AddToCollection";
import ImportDiscogs from "./ImportDiscogs";
import LogListenModal from "./LogListenModal";
import { FORMAT_TAG, SHELF_FORMATS, type ShelfFormat } from "@/lib/formats";

// The whole collection at the bottom of a profile, for anyone to browse:
// search, a format filter and a sort, eight covers across. The owner also gets
// Add, Discogs import, Top 5 and Log on each record.

export interface ShelfItem {
  id: string;
  addedAt: string; // ISO
  isFeatured: boolean;
  format: ShelfFormat | null;
  spins: number;
  album: {
    discogsId: string;
    title: string;
    artist: string;
    artistMbid: string | null;
    releaseYear: number | null;
    coverUrl: string | null;
    label: string | null;
    genre: string | null;
  };
}

const SORTS = [
  { id: "recent", label: "Recently added" },
  { id: "artist", label: "Artist A–Z" },
  { id: "title", label: "Title A–Z" },
  { id: "year", label: "Release year" },
  { id: "spun", label: "Most spun" },
  { id: "never", label: "Never spun" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

const FIRST_PAGE = 24;
const PAGE = 48;
const FORMAT_LABEL: Record<ShelfFormat, string> = { Vinyl: "Vinyl", CD: "CD", Cassette: "Cassette", Other: "Other" };

export default function ProfileCollection({
  items,
  isOwnProfile,
  username,
}: {
  items: ShelfItem[];
  isOwnProfile: boolean;
  username: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState<ShelfFormat | "All">("All");
  const [sort, setSort] = useState<SortId>("recent");
  const [shown, setShown] = useState(FIRST_PAGE);
  const [panel, setPanel] = useState<"add" | "import" | null>(null);
  const [logTarget, setLogTarget] = useState<ShelfItem["album"] | null>(null);
  const [featuredIds, setFeaturedIds] = useState(() => new Set(items.filter((i) => i.isFeatured).map((i) => i.id)));
  const [featureMsg, setFeatureMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<ShelfFormat, number> = { Vinyl: 0, CD: 0, Cassette: 0, Other: 0 };
    for (const i of items) if (i.format) c[i.format]++;
    return c;
  }, [items]);
  const formatsShown = SHELF_FORMATS.filter((f) => counts[f] > 0);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = items.filter((i) => format === "All" || i.format === format);
    if (q) {
      out = out.filter((i) =>
        i.album.title.toLowerCase().includes(q) ||
        i.album.artist.toLowerCase().includes(q) ||
        (i.album.label ?? "").toLowerCase().includes(q));
    }
    if (sort === "never") out = out.filter((i) => i.spins === 0);
    const by = [...out];
    switch (sort) {
      case "artist": by.sort((a, b) => a.album.artist.localeCompare(b.album.artist) || a.album.title.localeCompare(b.album.title)); break;
      case "title": by.sort((a, b) => a.album.title.localeCompare(b.album.title)); break;
      case "year": by.sort((a, b) => (a.album.releaseYear ?? 9999) - (b.album.releaseYear ?? 9999)); break;
      case "spun": by.sort((a, b) => b.spins - a.spins || a.album.artist.localeCompare(b.album.artist)); break;
      default: break; // recent and never: newest first, as the server sent them
    }
    return by;
  }, [items, query, format, sort]);

  const visible = list.slice(0, shown);
  const more = list.length - visible.length;

  function resetPaging<T>(set: (v: T) => void) {
    return (v: T) => { set(v); setShown(FIRST_PAGE); };
  }

  async function toggleFeature(id: string) {
    setBusyId(id);
    setFeatureMsg(null);
    const res = await fetch("/api/collection/feature", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ collectionId: id }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data.error === "MAX_FEATURED") {
      setFeatureMsg("Your Top 5 is full. Take one out first.");
    } else if (res.ok) {
      setFeaturedIds((prev) => {
        const next = new Set(prev);
        if (data.isFeatured) next.add(id); else next.delete(id);
        return next;
      });
      router.refresh();
    }
    setBusyId(null);
  }

  return (
    <section className="zp-box zp-coll" aria-label="Collection">
      <h2 className="zp-tab">The collection <span className="zp-count">({items.length.toLocaleString()} {items.length === 1 ? "record" : "records"})</span></h2>

      {isOwnProfile && (
        <div className="zp-coll-owner">
          <button type="button" className="zp-btn primary" onClick={() => setPanel(panel === "add" ? null : "add")} aria-expanded={panel === "add"}>+ Add a record</button>
          <button type="button" className="zp-btn" onClick={() => setPanel(panel === "import" ? null : "import")} aria-expanded={panel === "import"}>Import from Discogs</button>
        </div>
      )}

      {panel === "add" && <div className="zp-pad zp-panel"><AddToCollection /></div>}
      {panel === "import" && <div className="zp-pad zp-panel"><ImportDiscogs /></div>}

      {items.length === 0 ? (
        <div className="zp-pad zp-empty">
          <p>{isOwnProfile
            ? "Your shelves are empty. Add a record, scan a barcode or bring your Discogs collection over."
            : `${username} hasn't put any records on the shelves yet.`}</p>
        </div>
      ) : (
        <>
          <div className="zp-coll-tools">
            <label htmlFor="zp-coll-q" className="sr-only">Search the collection</label>
            <input
              id="zp-coll-q"
              type="search"
              value={query}
              onChange={(e) => resetPaging(setQuery)(e.target.value)}
              placeholder={`Search ${items.length.toLocaleString()} records by title, artist or label`}
              className="zp-input"
            />
            {formatsShown.length > 1 && (
              <div role="group" aria-label="Format" className="zp-fmts">
                <button type="button" aria-pressed={format === "All"} className={format === "All" ? "on" : ""} onClick={() => resetPaging(setFormat)("All")}>All {items.length}</button>
                {formatsShown.map((f) => (
                  <button key={f} type="button" aria-pressed={format === f} className={format === f ? "on" : ""} onClick={() => resetPaging(setFormat)(f)}>
                    {FORMAT_LABEL[f]} {counts[f]}
                  </button>
                ))}
              </div>
            )}
            <span className="zp-sort">
              <label htmlFor="zp-coll-sort">Sort</label>
              <select id="zp-coll-sort" value={sort} onChange={(e) => resetPaging(setSort)(e.target.value as SortId)} className="zp-input">
                {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </span>
          </div>

          {featureMsg && <p className="zp-msg" role="status">{featureMsg}</p>}

          {visible.length === 0 ? (
            <div className="zp-pad zp-empty"><p>{sort === "never" && !query ? "Every record here has been spun at least once. Nice." : "Nothing on these shelves matches."}</p></div>
          ) : (
            <div className="zp-shelf">
              {visible.map((c) => {
                const featured = featuredIds.has(c.id);
                return (
                  <div key={c.id} className="zp-tile">
                    <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="zp-tile-art" aria-label={`${c.album.title} by ${c.album.artist}`}>
                      {c.album.coverUrl ? (
                        <Image src={c.album.coverUrl} alt="" fill sizes="(max-width: 720px) 25vw, 140px" className="object-cover" unoptimized loading="lazy" />
                      ) : (
                        <span className="zp-noart" aria-hidden="true" />
                      )}
                      <i className="zp-obi" aria-hidden="true" />
                      {c.format && <span className="zp-fmt-tag">{FORMAT_TAG[c.format]}</span>}
                    </Link>
                    <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="zp-rt">{c.album.title}</Link>
                    <span className="zp-sub">{c.album.artist}</span>
                    {isOwnProfile && (
                      <span className="zp-tile-acts">
                        <button type="button" onClick={() => setLogTarget(c.album)} aria-label={`Log a spin of ${c.album.title}`}>Log</button>
                        <button type="button" className={featured ? "on" : ""} disabled={busyId === c.id} aria-pressed={featured}
                          onClick={() => toggleFeature(c.id)} aria-label={featured ? `Take ${c.album.title} out of your Top 5` : `Put ${c.album.title} in your Top 5`}>
                          {featured ? "★ Top 5" : "☆ Top 5"}
                        </button>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {more > 0 && (
            <div className="zp-more-row">
              <button type="button" className="zp-btn" onClick={() => setShown((n) => n + PAGE)}>
                Show {Math.min(more, PAGE)} more{more > PAGE ? ` of ${more}` : ""}
              </button>
            </div>
          )}
        </>
      )}

      {logTarget && (
        <LogListenModal
          album={{ ...logTarget, albumTitle: logTarget.title }}
          defaultFormat={items.find((i) => i.album.discogsId === logTarget.discogsId)?.format ?? null}
          onClose={() => setLogTarget(null)}
          onSuccess={() => { setLogTarget(null); router.refresh(); }}
        />
      )}
    </section>
  );
}
