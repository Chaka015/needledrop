"use client";

import Image from "next/image";
import { useState } from "react";

// An album cover that falls back to our own small copy (Vercel Blob) when the
// source's image won't load, and to a plain "No art" sleeve when neither does.
export default function CoverArt({
  src,
  fallback,
  alt,
  size,
  style,
}: {
  src: string | null;
  fallback: string | null;
  alt: string;
  size: number;
  style?: React.CSSProperties;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const url = [src, fallback].find((u): u is string => !!u && !failed.includes(u)) ?? null;

  if (!url) {
    return (
      <div style={{ width: "100%", aspectRatio: "1", background: "var(--skin-surface)", borderRadius: 4, border: "2px solid var(--skin-border)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontFamily: "var(--font-nd-mono)", fontSize: 13, color: "var(--skin-subtle)" }}>No art</span>
      </div>
    );
  }
  return (
    <Image
      key={url}
      src={url}
      alt={alt}
      width={size}
      height={size}
      className="object-cover"
      style={style}
      unoptimized
      onError={() => setFailed((f) => [...f, url])}
    />
  );
}
