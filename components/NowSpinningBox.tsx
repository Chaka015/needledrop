"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";

// The profile's Now Spinning box. It reads "Now spinning" for the album's
// running time, then the same box turns into "Last spun" on its own, without
// a reload. Times in the viewer's own clock appear after the page loads (the
// server doesn't know the viewer's time zone).

export interface SpinAlbum {
  discogsId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
}

export interface LastSpin {
  id: string;
  playedAt: string; // ISO
  album: SpinAlbum;
}

const noopSubscribe = () => () => {};

function lengthLabel(ms: number): string {
  const min = Math.round(ms / 60_000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

function agoLabel(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? "" : "s"} ago`;
  const y = Math.floor(d / 365);
  return `${y} year${y === 1 ? "" : "s"} ago`;
}

function clock(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function day(d: Date): string {
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function NowSpinningBox({
  album,
  startedAt,
  lengthMs,
  serverNow,
  last5,
  emptyText,
  emptySlot,
  allSpinsHref,
  totalSpins = 0,
}: {
  album: SpinAlbum | null;
  startedAt: string | null; // ISO
  lengthMs: number;
  serverNow: number;
  last5: LastSpin[];
  emptyText: string;
  emptySlot?: React.ReactNode;
  allSpinsHref?: string;
  totalSpins?: number;
}) {
  // Start from the server's clock so the first render matches, then tick.
  const [now, setNow] = useState(serverNow);
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 30_000);
    return () => { window.clearTimeout(first); window.clearInterval(id); };
  }, []);

  const start = startedAt ? new Date(startedAt) : null;
  const end = start ? new Date(start.getTime() + lengthMs) : null;
  const onAir = !!(album && start && end && now < end.getTime());
  const elapsed = start ? Math.max(0, now - start.getTime()) : 0;
  const pct = onAir ? Math.min(100, Math.max(2, (elapsed / lengthMs) * 100)) : 100;

  let head = "Last spun";
  let when = "";
  let note = "";
  if (album && start && end) {
    if (onAir) {
      head = "Now spinning";
      when = "On air";
      note = `Started ${agoLabel(elapsed)} · ${lengthLabel(lengthMs)} album` + (mounted ? ` · on air until ${clock(end)}` : "");
    } else {
      when = mounted ? `${day(start)}, ${clock(start)}` : agoLabel(elapsed);
      note = `Played ${mounted ? `on ${day(start)}` : agoLabel(elapsed)} · ${lengthLabel(lengthMs)}`;
    }
  }

  const href = album ? `/album/${encodeURIComponent(album.discogsId)}` : "#";

  return (
    <>
      <section className="zp-box zp-np" aria-live="polite">
        <h2 className="zp-tab">
          {album ? head : "Now spinning"}
          {album && <span className={`zp-onair${onAir ? "" : " past"}`}>{when}</span>}
        </h2>
        {album ? (
          <div className="zp-pad zp-np-body">
            <Link href={href} className="zp-np-art" aria-label={`${album.title} by ${album.artist}`}>
              <span className="zp-vinyl" aria-hidden="true"><span /></span>
              <span className="zp-sleeve">
                {album.coverUrl ? (
                  <Image src={album.coverUrl} alt="" fill sizes="200px" className="object-cover" unoptimized />
                ) : (
                  <span className="zp-noart" aria-hidden="true" />
                )}
              </span>
            </Link>
            <div className="zp-np-text">
              <Link href={href} className="zp-np-title">{album.title}</Link>
              <div className="zp-np-artist">{album.artist}</div>
              <div className="zp-np-track" role="progressbar" aria-label={onAir ? "How far through the album" : "Played through"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <div className="zp-np-note">{note}</div>
            </div>
          </div>
        ) : (
          <div className="zp-pad zp-empty">
            <p>{emptyText}</p>
            {emptySlot}
          </div>
        )}
      </section>

      {last5.length > 0 && (
        <section className="zp-box">
          <h2 className="zp-tab">Last {last5.length} spun {allSpinsHref && <Link href={allSpinsHref} className="zp-more">all {totalSpins.toLocaleString()} spins</Link>}</h2>
          <div className="zp-pad zp-last5">
            {last5.map((s) => (
              <Link key={s.id} href={`/album/${encodeURIComponent(s.album.discogsId)}`} className="zp-tile">
                <span className="zp-tile-art">
                  {s.album.coverUrl ? (
                    <Image src={s.album.coverUrl} alt="" fill sizes="140px" className="object-cover" unoptimized />
                  ) : (
                    <span className="zp-noart" aria-hidden="true" />
                  )}
                  <i className="zp-obi" aria-hidden="true" />
                </span>
                <b className="zp-rt">{s.album.title}</b>
                <span className="zp-sub">{agoLabel(now - new Date(s.playedAt).getTime())}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
