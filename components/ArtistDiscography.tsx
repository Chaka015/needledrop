"use client";

import { useState } from "react";
import Link from "next/link";

const C = {
  surface:       "var(--skin-surface)",
  surfaceRaised: "var(--skin-surface-raised)",
  border:        "var(--skin-border)",
  text:          "var(--skin-text)",
  muted:         "var(--skin-muted)",
  subtle:        "var(--skin-subtle)",
  accent:        "var(--skin-accent)",
};

const BUCKETS = [
  { key: "Album",       label: "Albums" },
  { key: "EP",          label: "EPs" },
  { key: "Single",      label: "Singles" },
  { key: "Compilation", label: "Compilations" },
  { key: "Live",        label: "Live" },
  { key: "Other",       label: "Other" },
];

function bucket(r: DiscographyRelease): string {
  const primary = r["primary-type"] ?? "Other";
  const secondary = r["secondary-types"] ?? [];

  // Secondary type overrides primary for categorization
  if (secondary.includes("Compilation")) return "Compilation";
  if (secondary.includes("Live"))        return "Live";
  if (secondary.includes("Soundtrack") || secondary.includes("Interview") ||
      secondary.includes("Audiobook") || secondary.includes("Mixtape/Street") ||
      secondary.includes("DJ-mix") || secondary.includes("Remix"))
    return "Other";

  if (primary === "Album")  return "Album";
  if (primary === "EP")     return "EP";
  if (primary === "Single") return "Single";
  return "Other";
}

export interface DiscographyRelease {
  id: string;
  title: string;
  date?: string;
  "first-release-date"?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
}

function CoverImg({ mbid, title }: { mbid: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div style={{ width: 40, height: 40, backgroundColor: C.surfaceRaised, borderRadius: 4, flexShrink: 0 }} />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://coverartarchive.org/release-group/${mbid}/front-250`}
      alt={title}
      onError={() => setFailed(true)}
      style={{ width: 40, height: 40, borderRadius: 4, objectFit: "cover", flexShrink: 0 }}
    />
  );
}

function releaseDate(r: DiscographyRelease): string {
  return r["first-release-date"] ?? r.date ?? "";
}

// Albums and EPs by default; singles, compilations, live and the rest behind "show everything".
const MAIN_BUCKETS = new Set(["Album", "EP"]);

export default function ArtistDiscography({ releases }: { releases: DiscographyRelease[] }) {
  const [showAll, setShowAll] = useState(false);
  const grouped: Record<string, DiscographyRelease[]> = {};
  for (const r of releases) {
    const key = bucket(r);
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
  }
  for (const key of Object.keys(grouped)) {
    grouped[key].sort((a, b) => releaseDate(b).localeCompare(releaseDate(a)));
  }

  const hasMain = [...MAIN_BUCKETS].some((k) => grouped[k]?.length);
  const hiddenCount = BUCKETS
    .filter((b) => !MAIN_BUCKETS.has(b.key))
    .reduce((n, b) => n + (grouped[b.key]?.length ?? 0), 0);
  // An artist with no albums or EPs (say, singles only) shows everything.
  const showing = (key: string) => showAll || !hasMain || MAIN_BUCKETS.has(key);

  if (Object.keys(grouped).length === 0) {
    return (
      <p className="text-xs font-mono" style={{ color: C.subtle }}>No releases found on MusicBrainz.</p>
    );
  }

  return (
    <>
      {BUCKETS.filter((t) => grouped[t.key]?.length && showing(t.key)).map(({ key, label }) => (
        <div key={key} className="mb-8">
          <h3 className="text-xs font-mono uppercase tracking-widest mb-3" style={{ color: C.muted }}>{label}</h3>
          <div className="space-y-1">
            {grouped[key].map((r) => (
              <Link
                key={r.id}
                href={`/album/mb%3A${r.id}`}
                className="hover-surface-raised flex items-center gap-3 p-3 transition-colors duration-100"
                style={{ backgroundColor: C.surface, border: `1px solid ${C.border}`, textDecoration: "none", display: "flex" }}
              >
                <CoverImg mbid={r.id} title={r.title} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: C.text }}>{r.title}</div>
                  <div className="flex items-center gap-2 mt-0.5">
                    {releaseDate(r) && (
                      <span className="text-xs font-mono" style={{ color: C.subtle }}>{releaseDate(r).slice(0, 4)}</span>
                    )}
                    {(r["secondary-types"] ?? []).map((st) => (
                      <span key={st} className="text-xs font-mono px-1.5 py-0.5"
                        style={{ color: C.subtle, border: `1px solid ${C.border}`, borderRadius: 3, fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                        {st}
                      </span>
                    ))}
                  </div>
                </div>
                <span style={{ color: C.subtle, fontSize: 12, flexShrink: 0 }}>→</span>
              </Link>
            ))}
          </div>
        </div>
      ))}
      {hasMain && hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="ms-btn sm"
          aria-expanded={showAll}
        >
          {showAll ? "Albums and EPs only" : `Show everything (${hiddenCount} more: singles, live, compilations…)`}
        </button>
      )}
    </>
  );
}
