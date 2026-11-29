import { useCallback, useId, useMemo, useReducer, useState } from 'react';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { useWorktrees, type OkList } from '@renderer/hooks/useWorktrees';
import { useWorktreeSizes } from '@renderer/hooks/useWorktreeSizes';
import { useShortcutPlatform } from '@renderer/shortcut-platform';
import { formatSize } from '@renderer/format-size';
import { readWorktreesOpen, writeWorktreesOpen } from '@renderer/worktrees-open-store';
import { resolveSize, SHARED_KEY, sortWorktrees, worktreeTotal, type SizeState, type SortMode } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { Project } from '@shared/types';
import type { WorktreeEntry } from '@shared/worktree-types';
import { ChevronIcon } from '../ChevronIcon';
import { CreateWorktreeDialog } from './CreateWorktreeDialog';
import { RemoveWorktreeDialog } from './RemoveWorktreeDialog';
import { blockTip, WorktreeRow } from './WorktreeRow';
import { WorktreeSizeCell } from './WorktreeSizeCell';

interface Props {
  readonly projectId: number;
  readonly onOpenProject: (project: Project) => unknown;
}

const LINK = 'text-[10px] text-[color:var(--accent-label,var(--accent))] hover:brightness-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent] rounded';

function TotalText({ list, states }: { list: OkList; states: ReadonlyMap<string, SizeState> }): React.JSX.Element {
  const { bytes, atLeast } = worktreeTotal(list.worktrees, list.shared.size, states);
  const figure = formatSize(bytes);
  return <span data-testid={IDS.total} className="text-[10px] tabular-nums text-[--text-muted]">{COPY.total(atLeast ? COPY.atLeast(figure) : figure)}</span>;
}

function useOpenAction(projectId: number, onOpenProject: (p: Project) => unknown, refresh: () => Promise<unknown>): (path: string) => void {
  return useCallback((path: string) => {
    void (async () => {
      try {
        const r = await api.invoke('git:worktrees-open', { projectId, path });
        if (r.kind === 'opened') { onOpenProject(r.project); return; }
        if (r.kind === 'blocked') { toast(blockTip(r.reason), { kind: 'warning' }); return; }
        toast(COPY.stale, { kind: 'warning' });
        await refresh();
      } catch (e) {
        toast(String(e).replace(/^Error:\s*/, ''), { kind: 'error' });
      }
    })();
  }, [projectId, onOpenProject, refresh]);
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
  const rows = useMemo(() => (list ? sortWorktrees(list.worktrees, sort, states) : []), [list, sort, states]);
  const [removing, setRemoving] = useState<WorktreeEntry | null>(null);
  const [creating, setCreating] = useState(false);
  const openWorktree = useOpenAction(projectId, onOpenProject, refresh);
  const now = Date.now();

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
        {open && list && <TotalText list={list} states={states} />}
      </div>
      <div id={bodyId} hidden={!open} className="space-y-0.5">
        {open && list && (
          <>
            <div className="flex items-center gap-3 px-1.5 pb-1">
              <button type="button" data-testid={IDS.sort} aria-pressed={sort === 'size'} onClick={() => setSort(sort === 'size' ? 'default' : 'size')} className={LINK}>{COPY.sortBySize}</button>
              <button type="button" data-testid={IDS.newWorktree} aria-disabled={list.hasCommits ? undefined : true} title={list.hasCommits ? undefined : COPY.noCommitsTip}
                onClick={list.hasCommits ? () => setCreating(true) : undefined} className={`${LINK} ${list.hasCommits ? '' : 'opacity-40 cursor-not-allowed'}`}>{COPY.newWorktree}</button>
              <button type="button" data-testid={IDS.refresh} onClick={() => void reload()} className={LINK}>{COPY.refresh}</button>
            </div>
            {rows.map((e) => (
              <WorktreeRow key={e.path} entry={e} size={resolveSize(states.get(e.path), e.size)} now={now} windows={windows}
                onRetry={() => retry({ kind: 'worktree', path: e.path })} onOpen={() => openWorktree(e.path)} onRemove={() => setRemoving(e)} />
            ))}
            <div data-testid={IDS.shared} className="flex items-center gap-2 px-1.5 py-1 text-[11px] text-[--text-muted]">
              <span className="flex-1 truncate" title={list.shared.path}>{COPY.sharedLabel}</span>
              <WorktreeSizeCell view={resolveSize(states.get(SHARED_KEY), list.shared.size)} now={now} windows={windows} onRetry={() => retry({ kind: 'shared' })} />
            </div>
          </>
        )}
        {open && view.kind === 'message' && <p data-testid={IDS.message} className="px-1.5 py-1 text-[11px] text-[--text-muted]">{view.text}</p>}
      </div>
      {creating && list && (
        <CreateWorktreeDialog projectId={projectId} list={list} onClose={() => setCreating(false)} onCreated={() => { void reload(); }} onOpenProject={onOpenProject} />
      )}
      {removing && (
        <RemoveWorktreeDialog projectId={projectId} entry={removing} sizeBytes={resolveSize(states.get(removing.path), removing.size).snapshot?.bytes ?? null}
          onClose={() => setRemoving(null)} onFinished={(recount) => { void reload(recount); }} />
      )}
    </section>
  );
}
