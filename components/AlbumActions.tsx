"use client";

import { useState } from "react";
import LogListenModal from "./LogListenModal";
import { useRouter } from "next/navigation";


interface AlbumActionsProps {
  albumId: string;
  discogsId: string;
  title: string;
  artist: string;
  releaseYear: number | null;
  coverUrl: string | null;
  label: string | null;
  genre: string | null;
  inCollection: boolean;
  inWantlist: boolean;
}

export default function AlbumActions({
  albumId, discogsId, title, artist, releaseYear, coverUrl, label, genre,
  inCollection: initialInCollection,
  inWantlist: initialInWantlist,
}: AlbumActionsProps) {
  const router = useRouter();
  const [inCollection, setInCollection] = useState(initialInCollection);
  const [inWantlist, setInWantlist] = useState(initialInWantlist);
  const [loadingCollection, setLoadingCollection] = useState(false);
  const [loadingWantlist, setLoadingWantlist] = useState(false);
  const [showLog, setShowLog] = useState(false);

  async function handleToggleCollection() {
    setLoadingCollection(true);
    if (inCollection) {
      const res = await fetch("/api/collection/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ albumId }),
      });
      if (res.ok) setInCollection(false);
    } else {
      const res = await fetch("/api/collection/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discogsId, title, artist, releaseYear, coverUrl, label, genre }),
      });
      if (res.ok) setInCollection(true);
    }
    setLoadingCollection(false);
  }

  async function handleToggleWantlist() {
    setLoadingWantlist(true);
    if (inWantlist) {
      const res = await fetch("/api/wantlist/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ albumId }),
      });
      if (res.ok) setInWantlist(false);
    } else {
      const res = await fetch("/api/wantlist/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discogsId, title, artist, releaseYear, coverUrl, label, genre }),
      });
      if (res.ok) setInWantlist(true);
    }
    setLoadingWantlist(false);
  }

  return (
    <>
      <div className="nd-album-actions">
        <button
          onClick={() => setShowLog(true)}
          type="button"
          className="ms-btn fill nd-big"
        >
          Log a spin
        </button>

        <button
          onClick={handleToggleCollection}
          disabled={loadingCollection}
          type="button"
          aria-pressed={inCollection}
          className={"ms-btn nd-big" + (inCollection ? " on" : "")}
          style={{ opacity: loadingCollection ? 0.4 : 1 }}
        >
          {inCollection ? "✓ In your collection" : "+ Add to collection"}
        </button>

        <button
          onClick={handleToggleWantlist}
          disabled={loadingWantlist}
          type="button"
          aria-pressed={inWantlist}
          className={"ms-btn nd-big" + (inWantlist ? " on" : "")}
          style={{ opacity: loadingWantlist ? 0.4 : 1 }}
        >
          {inWantlist ? "✓ On your wantlist" : "+ Wantlist"}
        </button>
      </div>

      {showLog && (
        <LogListenModal
          album={{ discogsId, title, albumTitle: title, artist, releaseYear, coverUrl, label, genre }}
          onClose={() => setShowLog(false)}
          onSuccess={() => { setShowLog(false); router.refresh(); }}
        />
      )}
    </>
  );
}
