"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const C = {
  surface: "var(--skin-surface)",
  surfaceRaised: "var(--skin-surface-raised)",
  border: "var(--skin-border)",
  text: "var(--skin-text)",
  muted: "var(--skin-muted)",
  subtle: "var(--skin-subtle)",
  accent: "var(--skin-accent)",
  accentHover: "var(--skin-accent-hover)",
};

interface Progress { imported: number; skipped: number; totalItems: number; done: boolean }

export default function ImportDiscogs() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [username, setUsername] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState("");
  const [resumePage, setResumePage] = useState<number | null>(null);

  async function handleImport() {
    const name = username.trim();
    if (!name) {
      setError("Please enter your Discogs username.");
      return;
    }
    setLoading(true);
    setError("");

    // Carry on from where a stopped import left off, otherwise start fresh.
    let page: number | null = resumePage ?? 1;
    let imported = resumePage ? progress?.imported ?? 0 : 0;
    let skipped = resumePage ? progress?.skipped ?? 0 : 0;
    let totalItems = resumePage ? progress?.totalItems ?? 0 : 0;
    setResumePage(null);

    while (page) {
      let res: Response;
      let data: {
        error?: string; imported?: number; skipped?: number; totalItems?: number;
        nextPage?: number | null; resumePage?: number;
      };
      try {
        res = await fetch("/api/discogs/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ discogsUsername: name, page }),
        });
        data = await res.json();
      } catch {
        setError("Lost the connection. Your records so far are saved.");
        setResumePage(page);
        break;
      }

      imported += data.imported ?? 0;
      skipped += data.skipped ?? 0;
      totalItems = data.totalItems ?? totalItems;

      if (!res.ok) {
        setProgress({ imported, skipped, totalItems, done: false });
        setError(data.error ?? "Import failed.");
        if (data.resumePage && data.resumePage > 1) setResumePage(data.resumePage);
        break;
      }

      page = data.nextPage ?? null;
      setProgress({ imported, skipped, totalItems, done: page === null });
    }

    setLoading(false);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <input
        type="text"
        placeholder="Your Discogs username"
        value={username}
        onChange={(e) => { setUsername(e.target.value); setResumePage(null); }}
        disabled={loading}
        className="w-full px-3 py-2 text-xs font-mono"
        style={{
          backgroundColor: C.surface,
          color: C.text,
          border: `1px solid ${C.border}`,
          borderRadius: 0,
          outline: "none",
        }}
        onFocus={(e) => (e.currentTarget.style.borderColor = C.accent)}
        onBlur={(e) => (e.currentTarget.style.borderColor = C.border)}
      />
      <button
        onClick={handleImport}
        disabled={loading}
        className="w-full py-3 text-xs font-mono transition-colors duration-100"
        style={{
          backgroundColor: loading ? C.surfaceRaised : C.surface,
          color: loading ? C.subtle : C.muted,
          border: `1px solid ${C.border}`,
          borderRadius: 4,
          opacity: loading ? 0.6 : 1,
        }}
        onMouseEnter={(e) => !loading && (e.currentTarget.style.color = C.text)}
        onMouseLeave={(e) => !loading && (e.currentTarget.style.color = C.muted)}
      >
        {loading
          ? progress && progress.totalItems > 0
            ? `IMPORTING… ${Math.min(progress.imported + progress.skipped, progress.totalItems).toLocaleString()} OF ${progress.totalItems.toLocaleString()}`
            : "IMPORTING FROM DISCOGS…"
          : resumePage
            ? "↻ CARRY ON IMPORTING"
            : "↓ IMPORT FROM DISCOGS"}
      </button>

      {progress?.done && (
        <p className="text-xs font-mono" style={{ color: C.text }}>
          ✓ {progress.imported.toLocaleString()} new {progress.imported === 1 ? "record" : "records"} on your shelf
          {progress.skipped > 0 ? `, ${progress.skipped.toLocaleString()} already there` : ""}.
        </p>
      )}
      {progress && !progress.done && !loading && progress.imported > 0 && (
        <p className="text-xs font-mono" style={{ color: C.muted }}>
          {progress.imported.toLocaleString()} records made it onto your shelf before we stopped.
        </p>
      )}

      {error && (
        <p className="text-xs font-mono" style={{ color: "var(--skin-danger, #C0392B)" }}>{error}</p>
      )}
    </div>
  );
}
