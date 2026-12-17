"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

// Top 5 as a numbered list. The owner can move records up and down.
export interface TopFiveEntry {
  id: string; // collection id
  album: { discogsId: string; title: string; artist: string; coverUrl: string | null };
}

export default function TopFiveList({ items, isOwnProfile }: { items: TopFiveEntry[]; isOwnProfile: boolean }) {
  const router = useRouter();
  const [order, setOrder] = useState(items);

  function move(i: number, by: -1 | 1) {
    const j = i + by;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    fetch("/api/collection/reorder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ collectionIds: next.map((x) => x.id) }),
    }).then((r) => { if (!r.ok) { setOrder(order); } else { router.refresh(); } });
  }

  return (
    <ol className="zp-top5">
      {order.map((c, i) => (
        <li key={c.id}>
          <span className="zp-num" aria-hidden="true">{i + 1}</span>
          <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="zp-top5-art" aria-label={`${c.album.title} by ${c.album.artist}`}>
            {c.album.coverUrl ? <Image src={c.album.coverUrl} alt="" fill sizes="48px" className="object-cover" unoptimized /> : <span className="zp-noart" aria-hidden="true" />}
          </Link>
          <span className="zp-top5-text">
            <Link href={`/album/${encodeURIComponent(c.album.discogsId)}`} className="zp-rt">{c.album.title}</Link>
            <span className="zp-sub">{c.album.artist}</span>
          </span>
          {isOwnProfile && (
            <span className="zp-top5-move">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${c.album.title} up`}>▲</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label={`Move ${c.album.title} down`}>▼</button>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
