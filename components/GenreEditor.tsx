"use client";

import { useState } from "react";

const C = {
  surface:  "var(--skin-surface)",
  border:   "var(--skin-border)",
  text:     "var(--skin-text)",
  muted:    "var(--skin-muted)",
  subtle:   "var(--skin-subtle)",
  accent:   "var(--skin-accent)",
};

interface Props {
  albumId: string;
  initialGenres: string[];
}

export default function GenreEditor({ albumId, initialGenres }: Props) {
  const [value, setValue] = useState(initialGenres.join(", "));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function handleSave() {
    setSaving(true);
    const genres = value.split(",").map((g) => g.trim()).filter(Boolean);
    setError("");
    const res = await fetch(`/api/albums/${albumId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ genres }),
    }).catch(() => null);
    setSaving(false);
    if (!res || !res.ok) {
      const data = res ? await res.json().catch(() => ({})) : {};
      setError(data.error ?? "Couldn't save. Try again.");
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div style={{ marginTop: 16 }}>
      <div className="ms-label" style={{ marginBottom: 8 }}>
        Genres
      </div>
      {initialGenres.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
          {initialGenres.map((g) => (
            <span key={g} className="nd-tag">
              {g}
            </span>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={initialGenres.length === 0 ? "Genres from MusicBrainz" : "Comma-separated genres"}
          aria-label="Genres"
          className="nd-input"
          style={{ flex: 1 }}
        />
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="ms-btn"
        >
          {saved ? "✓ Saved" : saving ? "Saving…" : "Save"}
        </button>
      </div>
      <div style={{ fontSize: 12, color: C.subtle, marginTop: 6 }}>
        {error || "Comma-separated · saved to analytics"}
      </div>
    </div>
  );
}
