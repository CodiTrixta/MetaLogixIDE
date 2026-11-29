import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@renderer/api';
import { SHARED_KEY, type SizeState } from '@renderer/worktree-total';
import { SIZE_STALE_MS, type SizeResult, type SizeSnapshot, type SizeTarget } from '@shared/worktree-types';
import type { OkList } from './useWorktrees';

interface Session { ticket: string; started: boolean }

let ticketCounter = 0;
const newTicket = (): string => `wt-${Date.now().toString(36)}-${(ticketCounter += 1)}`;
const keyOf = (t: SizeTarget): string => (t.kind === 'shared' ? SHARED_KEY : t.path);
const isStale = (s: SizeSnapshot | null): boolean => !s || s.partial || Date.now() - s.countedAt > SIZE_STALE_MS;

function targetsOf(list: OkList, onlyStale: boolean): { target: SizeTarget; saved: SizeSnapshot | null }[] {
  const all: { target: SizeTarget; saved: SizeSnapshot | null }[] = list.worktrees
    .filter((e) => !e.missing && !e.isBare)
    .map((e) => ({ target: { kind: 'worktree', path: e.path }, saved: e.size }));
  all.push({ target: { kind: 'shared' }, saved: list.shared.size });
  return onlyStale ? all.filter((t) => isStale(t.saved)) : all;
}

function toState(result: SizeResult | undefined, prior: SizeSnapshot | null): SizeState | null {
  if (!result || result.status === 'cancelled') return null;
  if (result.status === 'failed') return { status: 'failed', reason: result.reason, prior };
  const { bytes, approximate, partial, countedAt } = result;
  return { status: 'done', snapshot: { bytes, approximate, partial, countedAt } };
}

/**
 * Size counting for the Worktrees section. While `enabled`, one ticket covers the session (project
 * and expanded state): on the first list it requests only entries with no snapshot, a partial one,
 * or one older than 10 minutes; `requestAll` recounts everything and `retry` one target. Missing and
 * bare worktrees are never requested. Collapse, unmount or a project change cancels the ticket,
 * clears the states and drops late answers. There is no timer. `states` is keyed by worktree path
 * (`SHARED_KEY` for the shared data).
 */
export function useWorktreeSizes(projectId: number | null, enabled: boolean, data: OkList | null): {
  states: ReadonlyMap<string, SizeState>;
  requestAll: (list: OkList) => void;
  retry: (target: SizeTarget) => void;
} {
  const [states, setStates] = useState<ReadonlyMap<string, SizeState>>(new Map());
  const sessionRef = useRef<Session | null>(null);
  const statesRef = useRef(states);
  statesRef.current = states;
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    if (!enabled || projectId == null) return;
    const session: Session = { ticket: newTicket(), started: false };
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      setStates(new Map());
      void (async () => { try { await api.invoke('git:worktrees-size-cancel', { ticket: session.ticket }); } catch { /* nothing to cancel */ } })();
    };
  }, [enabled, projectId]);

  const request = useCallback((items: { target: SizeTarget; saved: SizeSnapshot | null }[]) => {
    const session = sessionRef.current;
    if (!session || projectId == null) return;
    const current = (): boolean => sessionRef.current === session;
    const patch = (key: string, state: SizeState | null): void => {
      setStates((prev) => { const next = new Map(prev); if (state) next.set(key, state); else next.delete(key); return next; });
    };
    for (const { target, saved } of items) {
      const key = keyOf(target);
      const live = statesRef.current.get(key);
      const prior = live?.status === 'done' ? live.snapshot : live ? live.prior : saved;
      patch(key, { status: 'counting', prior });
      void (async () => {
        let next: SizeState | null;
        try {
          next = toState(await api.invoke('git:worktrees-size', { projectId, target, ticket: session.ticket }), prior);
        } catch {
          next = { status: 'failed', reason: 'error', prior };
        }
        if (current()) patch(key, next);
      })();
    }
  }, [projectId]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session || session.started || !data) return;
    session.started = true;
    request(targetsOf(data, true));
  }, [data, request, enabled, projectId]);

  const requestAll = useCallback((list: OkList) => request(targetsOf(list, false)), [request]);
  const retry = useCallback((target: SizeTarget) => {
    const list = dataRef.current;
    const saved = target.kind === 'shared' ? list?.shared.size ?? null : list?.worktrees.find((e) => e.path === target.path)?.size ?? null;
    request([{ target, saved }]);
  }, [request]);

  return { states, requestAll, retry };
}
