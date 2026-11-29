import { useMemo } from 'react';
import type { WorktreesView, OkList } from '@renderer/hooks/useWorktrees';
import { resolveSize, SHARED_KEY, sortWorktrees, type SizeState, type SortMode } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { SizeTarget, WorktreeEntry } from '@shared/worktree-types';
import { WorktreeRow } from './WorktreeRow';
import { WorktreeSizeCell } from './WorktreeSizeCell';

interface Props {
  readonly view: WorktreesView;
  readonly states: ReadonlyMap<string, SizeState>;
  readonly windows: boolean;
  readonly onRefresh: () => void;
  readonly onRetry: (target: SizeTarget) => void;
  readonly onOpen: (path: string) => void;
  readonly onRemove: (entry: WorktreeEntry) => void;
  readonly onCreate: () => void;
  readonly sort: SortMode;
  readonly onSort: () => void;
}

export const LINK = 'text-[10px] text-[color:var(--accent-label,var(--accent))] hover:brightness-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent] rounded';

function RefreshButton({ onRefresh }: { onRefresh: () => void }): React.JSX.Element {
  return <button type="button" data-testid={IDS.refresh} onClick={onRefresh} className={LINK}>{COPY.refresh}</button>;
}

function Toolbar({ list, sort, onSort, onCreate, onRefresh }: { list: OkList; sort: SortMode; onSort: () => void; onCreate: () => void; onRefresh: () => void }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 px-1.5 pb-1">
      <button type="button" data-testid={IDS.sort} aria-pressed={sort === 'size'} onClick={onSort} className={LINK}>{COPY.sortBySize}</button>
      <button type="button" data-testid={IDS.newWorktree} aria-disabled={list.hasCommits ? undefined : true} title={list.hasCommits ? undefined : COPY.noCommitsTip}
        onClick={list.hasCommits ? onCreate : undefined} className={`${LINK} ${list.hasCommits ? '' : 'opacity-40 cursor-not-allowed'}`}>{COPY.newWorktree}</button>
      <RefreshButton onRefresh={onRefresh} />
    </div>
  );
}

function Listing({ list, states, windows, sort, now, ...on }: Omit<Props, 'view'> & { list: OkList; now: number }): React.JSX.Element {
  const rows = useMemo(() => sortWorktrees(list.worktrees, sort, states), [list, sort, states]);
  return (
    <>
      <Toolbar list={list} sort={sort} onSort={on.onSort} onCreate={on.onCreate} onRefresh={on.onRefresh} />
      {rows.map((e) => (
        <WorktreeRow key={e.path} entry={e} size={resolveSize(states.get(e.path), e.size)} now={now} windows={windows}
          onRetry={() => on.onRetry({ kind: 'worktree', path: e.path })} onOpen={() => on.onOpen(e.path)} onRemove={() => on.onRemove(e)} />
      ))}
      <div data-testid={IDS.shared} className="flex items-center gap-2 px-1.5 py-1 text-[11px] text-[--text-muted]">
        <span className="flex-1 truncate" title={list.shared.path}>{COPY.sharedLabel}</span>
        <WorktreeSizeCell view={resolveSize(states.get(SHARED_KEY), list.shared.size)} now={now} windows={windows} onRetry={() => on.onRetry({ kind: 'shared' })} />
      </div>
    </>
  );
}

function Notice({ text, onRefresh }: { text: string; onRefresh?: () => void }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 px-1.5 py-1 text-[11px] text-[--text-muted]">
      <p data-testid={IDS.message} className="flex-1">{text}</p>
      {onRefresh && <RefreshButton onRefresh={onRefresh} />}
    </div>
  );
}

/**
 * The expanded section's content for a list view: the toolbar (Sort by size, New worktree, Refresh),
 * the rows and the shared-data row for a list; the message for a submodule or git problem; and the
 * list-failed text with a Refresh action when the list could not be read. Nothing otherwise.
 */
export function WorktreesBody({ view, ...rest }: Props): React.JSX.Element | null {
  if (view.kind === 'ok') return <Listing list={view.data} now={Date.now()} {...rest} />;
  if (view.kind === 'error') return <Notice text={COPY.listFailed} onRefresh={rest.onRefresh} />;
  if (view.kind === 'message') return <Notice text={view.text} />;
  return null;
}
