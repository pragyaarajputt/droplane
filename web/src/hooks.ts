import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSession, saveSession, type Session } from './api';

/** Server time minus local time, learned from API responses, so countdowns follow the server. */
let skew = 0;
export const learnServerTime = (serverTime: number) => {
  skew = serverTime - Date.now();
};
export const serverNow = () => Date.now() + skew;

export function useNow(intervalMs = 250) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Polls while the tab is visible. Keeps the last good data when a poll fails. */
export function usePoll<T>(fetcher: () => Promise<T>, intervalMs: number, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  const reload = useCallback(async () => {
    try {
      setData(await fetchRef.current());
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) await reload();
      if (alive) timer = setTimeout(tick, intervalMs);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, reload };
}

export function useSession() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const update = useCallback((s: Session | null) => {
    saveSession(s);
    setSession(s);
  }, []);
  return [session, update] as const;
}
