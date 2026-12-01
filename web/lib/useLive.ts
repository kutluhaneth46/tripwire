"use client";
import { useEffect, useRef, useState } from "react";
import type { LiveState } from "./types";

/** Polls the live endpoint. Keeps the last good state if a poll fails. */
export function useLive(intervalMs = 2000) {
  const [state, setState] = useState<LiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch("/api/live", { cache: "no-store" });
        const j = await r.json();
        if (!alive) return;
        if (j.error) setError(j.error);
        else {
          setState(j as LiveState);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "network error");
      }
      if (alive) timer.current = setTimeout(tick, document.hidden ? intervalMs * 4 : intervalMs);
    };
    tick();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
      clearInterval(clock);
    };
  }, [intervalMs]);

  return { state, error, now };
}
