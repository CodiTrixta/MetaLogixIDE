import { useCallback } from 'react';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { blockTip } from '@renderer/components/git/worktree-block';
import { WORKTREES_COPY as COPY } from '@renderer/worktrees-copy';
import type { Project } from '@shared/types';
import type { OpenResult } from '@shared/worktree-types';

const messageOf = (e: unknown): string => String(e).replace(/^Error:\s*/, '');

/**
 * Acts on the answer to opening a worktree as a project: `opened` hands the project to
 * `onOpenProject`, `blocked` toasts the reason and `stale` toasts the stale text. Resolves true only
 * for `stale`, so the caller can refresh its list.
 */
export function handleOpenResult(result: OpenResult, onOpenProject: (project: Project) => unknown): boolean {
  if (result.kind === 'opened') { onOpenProject(result.project); return false; }
  if (result.kind === 'blocked') { toast(blockTip(result.reason), { kind: 'warning' }); return false; }
  toast(COPY.stale, { kind: 'warning' });
  return true;
}

/**
 * Opens the worktree at `path` as a project in `projectId`'s repository, reporting every outcome
 * (a thrown error toasts its text); a stale answer also calls `refresh`.
 */
export function useWorktreeOpen(projectId: number, onOpenProject: (p: Project) => unknown, refresh: () => Promise<unknown>): (path: string) => void {
  return useCallback((path: string) => {
    void (async () => {
      try {
        const result = await api.invoke('git:worktrees-open', { projectId, path });
        if (handleOpenResult(result, onOpenProject)) await refresh();
      } catch (e) {
        toast(messageOf(e), { kind: 'error' });
      }
    })();
  }, [projectId, onOpenProject, refresh]);
}
