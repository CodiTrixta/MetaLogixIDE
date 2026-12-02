import { useEffect, useState } from 'react';
import { api } from '@renderer/api';
import { promptCacheView, type PromptCacheStatus, type PromptCacheView } from '@shared/prompt-cache';

/** Re-reads the transcript this often as a fallback to the after-turn event. */
const REFETCH_MS = 60_000;
/** Countdown resolution; the chip shows whole minutes, so 15 s keeps it close without churn. */
const TICK_MS = 15_000;

/**
 * Prompt cache view (warm with time left, or cold with tokens to re-cache) for one Claude shell,
 * or null when unknown or when `enabled` is false. Refetches when that shell ends a turn
 * (`claude:prompt-cache-changed`), every minute, and ticks the countdown locally.
 */
export function usePromptCache(projectId: number | null, shellIndex: number, enabled: boolean): PromptCacheView | null {
  const [status, setStatus] = useState<PromptCacheStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setStatus(null);
    if (!enabled || projectId === null) return;
    let live = true;
    const load = () => {
      api.invoke('claude:prompt-cache', { projectId, shellIndex })
        .then(({ status: next }) => { if (live) { setStatus(next); setNow(Date.now()); } })
        .catch(() => { /* main not up yet, or an older main without the channel */ });
    };
    load();
    const refetch = window.setInterval(load, REFETCH_MS);
    const off = api.on('claude:prompt-cache-changed', (e) => {
      if (e.projectId === projectId && e.shellIndex === shellIndex) load();
    });
    return () => { live = false; window.clearInterval(refetch); off(); };
  }, [projectId, shellIndex, enabled]);

  useEffect(() => {
    if (!status) return;
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(tick);
  }, [status]);

  return status ? promptCacheView(status, now) : null;
}
