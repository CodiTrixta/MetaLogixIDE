import { useId, useReducer, useState } from 'react';
import { useWorktrees } from '@renderer/hooks/useWorktrees';
import { useWorktreeOpen } from '@renderer/hooks/useWorktreeOpen';
import { useWorktreeSizes } from '@renderer/hooks/useWorktreeSizes';
import { useShortcutPlatform } from '@renderer/shortcut-platform';
import { readWorktreesOpen, writeWorktreesOpen } from '@renderer/worktrees-open-store';
import { resolveSize, type SizeState, type SortMode } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { Project } from '@shared/types';
import type { WorktreeEntry } from '@shared/worktree-types';
import { ChevronIcon } from '../ChevronIcon';
import { CreateWorktreeDialog } from './CreateWorktreeDialog';
import { RemoveWorktreeDialog } from './RemoveWorktreeDialog';
import { WorktreesBody } from './WorktreesBody';
import { WorktreeTotal } from './WorktreeTotal';

interface Props {
  readonly projectId: number;
  readonly onOpenProject: (project: Project) => unknown;
}

/** The bytes of a worktree's size, or null while it is being counted, failed or has no figure, so no stale figure is shown. */
function knownBytes(states: ReadonlyMap<string, SizeState>, entry: WorktreeEntry): number | null {
  const size = resolveSize(states.get(entry.path), entry.size);
  return size.counting || size.failed ? null : size.snapshot?.bytes ?? null;
}

/**
 * The Git panel's collapsible Worktrees section for one local project. Collapsed by default, its
 * open state kept per project; while collapsed nothing is listed or counted. Expanded it lists
 * every worktree with its size, a shared-git-data row and a total, with Sort by size and Refresh.
 * `onOpenProject` is the app's project picker.
 */
export function WorktreesSection({ projectId, onOpenProject }: Props): React.JSX.Element {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [sort, setSort] = useState<SortMode>('default');
  const bodyId = useId();
  const windows = useShortcutPlatform() === 'win';
  const open = readWorktreesOpen(projectId);
  const { view, refresh } = useWorktrees(projectId, open);
  const list = view.kind === 'ok' ? view.data : null;
  const { states, requestAll, retry } = useWorktreeSizes(projectId, open, list);
  const [removing, setRemoving] = useState<WorktreeEntry | null>(null);
  const [creating, setCreating] = useState(false);
  const openWorktree = useWorktreeOpen(projectId, onOpenProject, refresh);

  const toggle = (): void => { writeWorktreesOpen(projectId, !open); rerender(); };
  const reload = async (recount = true): Promise<void> => {
    const next = await refresh();
    if (next && recount) requestAll(next);
  };

  return (
    <section data-testid={IDS.section} aria-label={COPY.title}>
      <div className="flex items-center gap-2 px-1 py-1">
        <button type="button" data-testid={IDS.toggle} onClick={toggle} aria-expanded={open} aria-controls={bodyId}
          className="flex items-center gap-1 flex-1 text-left text-[10px] uppercase tracking-wider font-semibold text-[--text-muted] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent] rounded">
          <ChevronIcon collapsed={!open} />
          {COPY.title}
        </button>
        {open && list && <WorktreeTotal list={list} states={states} />}
      </div>
      <div id={bodyId} hidden={!open} className="space-y-0.5">
        {open && <WorktreesBody view={view} states={states} windows={windows} onRefresh={() => void reload()} onRetry={retry} onOpen={openWorktree} onRemove={setRemoving} onCreate={() => setCreating(true)} sort={sort} onSort={() => setSort(sort === 'size' ? 'default' : 'size')} />}
      </div>
      {creating && list && (
        <CreateWorktreeDialog projectId={projectId} list={list} onClose={() => setCreating(false)} onCreated={() => { void reload(); }} onOpenProject={onOpenProject} />
      )}
      {removing && (
        <RemoveWorktreeDialog projectId={projectId} entry={removing} sizeBytes={knownBytes(states, removing)}
          onClose={() => setRemoving(null)} onFinished={(recount) => { void reload(recount); }} />
      )}
    </section>
  );
}
