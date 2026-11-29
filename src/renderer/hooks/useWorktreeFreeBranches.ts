import { useEffect, useState } from 'react';
import { api } from '@renderer/api';
import type { BranchOption } from '@shared/worktree-types';

/** The local branches of `projectId` that are not checked out in any worktree; empty while loading or when the request fails. */
export function useWorktreeFreeBranches(projectId: number): BranchOption[] {
  const [free, setFree] = useState<BranchOption[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await api.invoke('git:worktrees-branches', { projectId });
        if (live && Array.isArray(r?.branches)) setFree(r.branches.filter((b) => b.checkedOutAt === null));
      } catch { if (live) setFree([]); }
    })();
    return () => { live = false; };
  }, [projectId]);
  return free;
}
