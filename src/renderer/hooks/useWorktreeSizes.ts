import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@renderer/api';
import { SHARED_KEY, type SizeState } from '@renderer/worktree-total';
import { SIZE_STALE_MS, type SizeResult, type SizeSnapshot, type SizeTarget } from '@shared/worktree-types';
import type { OkList } from './useWorktrees';
import { useWorktreeSizeSession } from './useWorktreeSizeSession';

const keyOf = (t: SizeTarget): string => (t.kind === 'shared' ? SHARED_KEY : t.path);
const isStale = (s: SizeSnapshot | null): boolean => !s || s.partial || Date.now() - s.countedAt > SIZE_STALE_MS;

function targetsOf(list: OkList, onlyStale: boolean): Item[] {
  const all: Item[] = list.worktrees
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

type Item = { target: SizeTarget; saved: SizeSnapshot | null };

function priorOf(live: SizeState | undefined, saved: SizeSnapshot | null): SizeSnapshot | null {
  if (!live) return saved;
  return live.status === 'done' ? live.snapshot : live.prior;
}

async function countOne(projectId: number, target: SizeTarget, ticket: string, prior: SizeSnapshot | null): Promise<SizeState | null> {
  try {
    return toState(await api.invoke('git:worktrees-size', { projectId, target, ticket }), prior);
  } catch {
    return { status: 'failed', reason: 'error', prior };
  }
}

function savedOf(list: OkList | null, target: SizeTarget): SizeSnapshot | null {
  if (target.kind === 'shared') return list?.shared.size ?? null;
  return list?.worktrees.find((e) => e.path === target.path)?.size ?? null;
}

const patched = (prev: ReadonlyMap<string, SizeState>, key: string, state: SizeState | null): Map<string, SizeState> => {
  const next = new Map(prev);
  if (state) next.set(key, state); else next.delete(key);
  return next;
};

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
  const statesRef = useRef(states);
  statesRef.current = states;
  const dataRef = useRef(data);
  dataRef.current = data;

  const sessionRef = useWorktreeSizeSession(projectId, enabled, setStates);

  const request = useCallback((items: Item[]) => {
    const session = sessionRef.current;
    if (!session || projectId == null) return;
    const patch = (key: string, state: SizeState | null): void => setStates((prev) => patched(prev, key, state));
    for (const { target, saved } of items) {
      const key = keyOf(target);
      const prior = priorOf(statesRef.current.get(key), saved);
      patch(key, { status: 'counting', prior });
      void countOne(projectId, target, session.ticket, prior).then((next) => { if (sessionRef.current === session) patch(key, next); });
    }
  }, [projectId, sessionRef]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session || session.started || !data) return;
    session.started = true;
    request(targetsOf(data, true));
  }, [data, request, enabled, projectId, sessionRef]);

  const requestAll = useCallback((list: OkList) => request(targetsOf(list, false)), [request]);
  const retry = useCallback((target: SizeTarget) => request([{ target, saved: savedOf(dataRef.current, target) }]), [request]);

  return { states, requestAll, retry };
}
