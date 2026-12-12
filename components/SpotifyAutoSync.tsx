"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useVisiblePolling } from "@/lib/useVisiblePolling";

interface Props {
  shouldSync: boolean;       // full recent-plays import (15-min throttle)
  spotifyConnected: boolean; // whether to poll now-playing at all
}

// Every poll hits the database, so keep this slow enough for Neon's free
// compute to scale to zero between visits. 2 minutes is plenty for a
// "Now Spinning" badge, and polling pauses while the tab is hidden or idle.
const POLL_INTERVAL_MS = 120_000; // 2 minutes

export default function SpotifyAutoSync({ shouldSync, spotifyConnected }: Props) {
  const router = useRouter();

  async function checkNowPlaying() {
    try {
      const res = await fetch("/api/spotify/now-playing", { method: "POST" });
      if (!res.ok) return;
      const data = await res.json();
      // Refresh server components when a new active track is found
      if (data?.playing) router.refresh();
    } catch { /* network error — silent */ }
  }

  // Check once on page load, then every 2 minutes while the tab is in view
  // and the person is active.
  useVisiblePolling(checkNowPlaying, POLL_INTERVAL_MS, {
    enabled: spotifyConnected,
    runImmediately: true,
  });

  // Full recent-plays import runs on a separate 15-min throttle
  useEffect(() => {
    if (spotifyConnected && shouldSync) {
      fetch("/api/spotify/sync", { method: "POST" }).catch(() => null);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
