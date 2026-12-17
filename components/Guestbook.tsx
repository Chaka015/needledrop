"use client";

import { useState } from "react";
import Link from "next/link";
import { GUESTBOOK_MAX_CHARS } from "@/lib/guestbook";

export interface GuestbookNote {
  id: string;
  body: string;
  createdAt: string; // ISO
  author: string;
  canDelete: boolean;
}

function ago(iso: string, now: number): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} day${d === 1 ? "" : "s"} ago`;
  const w = Math.floor(d / 7);
  if (d < 60) return `${w} week${w === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} months ago`;
  const y = Math.floor(d / 365);
  return `${y} year${y === 1 ? "" : "s"} ago`;
}

export default function Guestbook({
  username,
  notes: initial,
  total: initialTotal,
  serverNow,
  mode,
}: {
  username: string;
  notes: GuestbookNote[];
  total: number;
  serverNow: number;
  /** owner: reads and can take notes down. signer: may sign. visitor: signed out. */
  mode: "owner" | "signer" | "visitor";
}) {
  const [notes, setNotes] = useState(initial);
  const [total, setTotal] = useState(initialTotal);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/guestbook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, body }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && data.entry) {
      setNotes((n) => [data.entry as GuestbookNote, ...n]);
      setTotal((t) => t + 1);
      setBody("");
    } else {
      setError(data.error ?? "That didn't save. Try again in a moment.");
    }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/guestbook/${id}`, { method: "DELETE" });
    if (res.ok) {
      setNotes((n) => n.filter((x) => x.id !== id));
      setTotal((t) => Math.max(0, t - 1));
    }
  }

  return (
    <section className="zp-box" id="guestbook">
      <h2 className="zp-tab">Guestbook <span className="zp-count">({total})</span></h2>
      {notes.length === 0 ? (
        <div className="zp-pad zp-empty">
          <p>{mode === "owner" ? "No notes yet. Fans who drop by can leave one here." : "No notes yet. Be the first."}</p>
        </div>
      ) : (
        <ul className="zp-gb">
          {notes.map((n) => (
            <li key={n.id}>
              <div className="zp-gb-head">
                <Link href={`/${n.author}`}>{n.author}</Link>
                <span className="zp-gb-when">{ago(n.createdAt, serverNow)}</span>
                {n.canDelete && (
                  <button type="button" onClick={() => remove(n.id)} aria-label={`Take down the note from ${n.author}`}>Remove</button>
                )}
              </div>
              <p>{n.body}</p>
            </li>
          ))}
        </ul>
      )}

      {mode === "signer" && (
        <form onSubmit={sign} className="zp-gb-form">
          <label htmlFor="zp-gb-body">Sign the guestbook</label>
          <textarea id="zp-gb-body" className="zp-input" rows={2} maxLength={GUESTBOOK_MAX_CHARS} value={body}
            onChange={(e) => setBody(e.target.value)} placeholder="Say something nice about the shelves" />
          <div className="zp-gb-row">
            <span className="zp-gb-count">{body.length}/{GUESTBOOK_MAX_CHARS}</span>
            <button type="submit" className="zp-btn primary" disabled={busy || !body.trim()}>{busy ? "Signing" : "Sign it"}</button>
          </div>
          {error && <p className="zp-msg" role="alert">{error}</p>}
        </form>
      )}
      {mode === "visitor" && (
        <p className="zp-gb-form zp-gb-signin"><Link href="/sign-up" className="zp-link">Join NeedleDrop</Link> to sign the guestbook.</p>
      )}
    </section>
  );
}
