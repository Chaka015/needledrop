"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// "+ Start a new mix" on your own profile: name it, then add records on the mix page.
export default function NewMixButton({ username }: { username: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/mixes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim(), description: null }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && data.mix?.id) router.push(`/${username}/mixes/${data.mix.id}`);
    else setError("That didn't save. Try again in a moment.");
  }

  if (!open) {
    return (
      <button type="button" className="zp-btn zp-wide" onClick={() => setOpen(true)}>+ Start a new mix</button>
    );
  }

  return (
    <form onSubmit={create} className="zp-newmix">
      <label htmlFor="zp-mix-title">Name your mix</label>
      <div>
        <input id="zp-mix-title" className="zp-input" value={title} maxLength={100} autoFocus
          onChange={(e) => setTitle(e.target.value)} placeholder="Sunday morning records" />
        <button type="submit" className="zp-btn primary" disabled={busy || !title.trim()}>{busy ? "Saving" : "Start it"}</button>
      </div>
      {error && <p className="zp-msg" role="alert">{error}</p>}
    </form>
  );
}
