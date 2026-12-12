"use client";

import { useEffect, useRef } from "react";

// Stop polling once nobody has touched the page for this long.
// A tab left open overnight shouldn't keep the database awake.
const IDLE_AFTER_MS = 10 * 60_000; // 10 minutes

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "scroll", "mousemove", "touchstart"] as const;

interface Options {
  /** Skip polling entirely when false. */
  enabled?: boolean;
  /** Run the callback once as soon as polling starts. */
  runImmediately?: boolean;
}

/**
 * Calls `callback` every `intervalMs`, but only while the tab is visible and
 * the person has been active on the page in the last 10 minutes.
 *
 * Why: Neon's free plan suspends the database for the rest of the month after
 * 100 compute hours, and it only sleeps after 5 minutes with no queries. Polling
 * from a hidden or forgotten tab kept it awake around the clock.
 *
 * When the tab comes back into view, or the person moves the mouse or types
 * after being idle, it runs the callback once right away and starts polling again.
 */
export function useVisiblePolling(
  callback: () => void | Promise<void>,
  intervalMs: number,
  { enabled = true, runImmediately = false }: Options = {},
) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let lastActivity = Date.now();

    const run = () => {
      void savedCallback.current();
    };

    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const tick = () => {
      const hidden = document.visibilityState !== "visible";
      const idle = Date.now() - lastActivity > IDLE_AFTER_MS;
      if (hidden || idle) {
        stop();
        return;
      }
      run();
    };

    const start = (fireNow: boolean) => {
      if (timer !== null) return;
      if (fireNow) run();
      timer = setInterval(tick, intervalMs);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        lastActivity = Date.now();
        start(true);
      } else {
        stop();
      }
    };

    const onActivity = () => {
      lastActivity = Date.now();
      // Polling stopped because the person went idle: pick it back up.
      if (timer === null && document.visibilityState === "visible") start(true);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, onActivity, { passive: true });
    }

    if (document.visibilityState === "visible") start(runImmediately);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, onActivity);
      }
    };
  }, [enabled, intervalMs, runImmediately]);
}
