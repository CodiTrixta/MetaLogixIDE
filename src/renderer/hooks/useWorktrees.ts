import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@renderer/api';
import { createRequestGate } from '@renderer/diff/diff-load-state';
import { WORKTREES_COPY } from '@renderer/worktrees-copy';
import type { WorktreeListResult } from '@shared/worktree-types';

export type OkList = Extract<WorktreeListResult, { kind: 'ok' }>;
export type WorktreesView =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'message'; text: string }
  | { kind: 'ok'; data: OkList };

const HIDDEN: WorktreesView = { kind: 'hidden' };
const LOADING: WorktreesView = { kind: 'loading' };
const ERROR: WorktreesView = { kind: 'error' };

function toView(result: unknown): WorktreesView {
  const kind = (result as { kind?: unknown } | null | undefined)?.kind;
  if (kind === 'ok') return { kind: 'ok', data: result as OkList };
  if (kind === 'submodule') return { kind: 'message', text: WORKTREES_COPY.submodule };
  if (kind === 'git-missing') return { kind: 'message', text: WORKTREES_COPY.gitMissing };
  if (kind === 'git-too-old') return { kind: 'message', text: WORKTREES_COPY.gitTooOld };
  return HIDDEN;
}

/**
 * The Worktrees section's list for `projectId`, requested only while `enabled` (the section is
 * expanded). `view` is hidden for a non-repository or an unknown answer, `error` for a failed request, a message
 * for submodule, missing git or old git, and the list otherwise. `refresh` lists again and resolves
 * to the new list (null unless it is the ok kind and still the newest request). Only the newest
 * request's answer is applied, and an answer for a previous project is never shown.
 */
export function useWorktrees(projectId: number | null, enabled: boolean): { view: WorktreesView; refresh: () => Promise<OkList | null> } {
  const [held, setHeld] = useState<{ projectId: number; view: WorktreesView } | null>(null);
  const gateRef = useRef(createRequestGate());
  const active = enabled && projectId != null;

  const refresh = useCallback(async (): Promise<OkList | null> => {
    if (!active) return null;
    const gate = gateRef.current;
    const seq = gate.begin();
    let view: WorktreesView = HIDDEN;
    try {
      view = toView(await api.invoke('git:worktrees-list', { projectId }));
    } catch {
      view = ERROR;
    } finally {
      gate.settle(seq);
    }
    if (!gate.isLatest(seq)) return null;
    setHeld({ projectId, view });
    return view.kind === 'ok' ? view.data : null;
  }, [active, projectId]);

  useEffect(() => {
    const gate = gateRef.current;
    void refresh();
    return () => gate.invalidate();
  }, [refresh]);

  if (!active) return { view: HIDDEN, refresh };
  return { view: held && held.projectId === projectId ? held.view : LOADING, refresh };
}
