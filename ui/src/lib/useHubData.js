import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import liveSites from '../../../live-sites.json';
import { checkToken, createClient, loadLive, loadProject } from './data.js';
import { openCardCache, readSnapshot, writeSnapshot } from './storage.js';

const MINUTE = 60_000;
// Without a token GitHub allows 60 requests an hour and a refresh takes about 14.
const REFRESH_EVERY = { token: 5 * MINUTE, running: MINUTE, anonymous: 20 * MINUTE };

// Loads every project and the live sites, keeps the last good answer when a
// refresh fails, and refreshes by itself while the page is visible.
// entries[key] = { data, loadedAt, loading, error }; `live` has the same shape.
export function useHubData({ token, projects }) {
  const [state, setState] = useState(() => {
    const kept = readSnapshot();
    return { entries: kept?.entries ?? {}, live: kept?.live ?? {} };
  });
  const [client, setClient] = useState(null);
  const [tokenError, setTokenError] = useState(null);
  const [refreshing, setRefreshing] = useState(true);
  const cardCache = useMemo(() => openCardCache(), []);
  const latest = useRef(0);
  const startedAt = useRef(0);
  const blockedUntil = useRef(0);

  const refresh = useCallback(async () => {
    latest.current += 1;
    const id = latest.current;
    const isLatest = () => latest.current === id;
    startedAt.current = Date.now();
    setRefreshing(true);
    setState(({ entries, live }) => ({
      entries: Object.fromEntries(projects.map(({ key }) => [key, { ...entries[key], loading: true }])),
      live: { ...live, loading: true },
    }));

    let reader = createClient({ token: token || undefined });
    let problem = null;
    if (token) {
      try {
        await checkToken(reader);
      } catch (error) {
        // Public projects stay readable; other errors show up on each project.
        if (error.kind === 'auth') {
          problem = error;
          reader = createClient();
        }
      }
    }
    if (!isLatest()) return;
    setTokenError(problem);
    setClient(reader);

    const settle = async (work, store) => {
      let result;
      try {
        result = { data: await work(), loadedAt: Date.now(), error: null };
      } catch (error) {
        if (error.kind === 'limit') blockedUntil.current = error.resetAt ?? Date.now() + 10 * MINUTE;
        result = { error };
      }
      if (isLatest()) setState((current) => store(current, result));
      return !result.error;
    };
    const outcomes = await Promise.all([
      ...projects.map((project) =>
        settle(
          () => loadProject(reader, project, { cardCache }),
          ({ entries, live }, result) => ({
            entries: { ...entries, [project.key]: { ...entries[project.key], loading: false, ...result } },
            live,
          }),
        ),
      ),
      settle(
        () => loadLive(reader, liveSites),
        ({ entries, live }, result) => ({ entries, live: { ...live, loading: false, ...result } }),
      ),
    ]);
    if (!isLatest()) return;
    if (outcomes.every(Boolean) && !problem) cardCache.save();
    setRefreshing(false);
  }, [token, projects, cardCache]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Errors and loading marks belong to this visit, so only the data is kept.
  useEffect(() => {
    if (refreshing) return;
    const keep = ({ data, loadedAt }) => ({ data, loadedAt });
    const entries = Object.entries(state.entries).filter(([, entry]) => entry.data);
    writeSnapshot({ entries: Object.fromEntries(entries.map(([key, entry]) => [key, keep(entry)])), live: keep(state.live) });
  }, [refreshing, state]);

  const anyRunning = Object.values(state.entries).some((entry) => entry.data?.running);
  const every = !client?.authenticated ? REFRESH_EVERY.anonymous : anyRunning ? REFRESH_EVERY.running : REFRESH_EVERY.token;
  useEffect(() => {
    if (refreshing) return undefined;
    const tick = () => {
      const now = Date.now();
      if (document.visibilityState === 'visible' && now >= blockedUntil.current && now - startedAt.current >= every) refresh();
    };
    const timer = setInterval(tick, MINUTE / 2);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', refresh);
    };
  }, [refreshing, every, refresh]);

  return { ...state, client, tokenError, refreshing, refresh };
}
