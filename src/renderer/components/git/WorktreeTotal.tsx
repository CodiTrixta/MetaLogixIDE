import { formatSize } from '@renderer/format-size';
import type { OkList } from '@renderer/hooks/useWorktrees';
import { worktreeTotal, type SizeState } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import { WorktreeNote } from './WorktreeNote';

/**
 * The header total of every listed worktree plus the shared data, as `at least X` while any part is
 * partial, failed, counting or unknown. When any part is approximate a focusable mark carries the
 * approximate-total note as its tooltip and as hidden text.
 */
export function WorktreeTotal({ list, states }: { list: OkList; states: ReadonlyMap<string, SizeState> }): React.JSX.Element {
  const { bytes, atLeast, approximate } = worktreeTotal(list.worktrees, list.shared.size, states);
  const figure = formatSize(bytes);
  return (
    <span data-testid={IDS.total} className="text-[10px] tabular-nums text-[--text-muted]">
      {COPY.total(atLeast ? COPY.atLeast(figure) : figure)}
      {approximate && <WorktreeNote note={COPY.approximateTotalTip} className="ml-1 cursor-help"><span aria-hidden="true">~</span></WorktreeNote>}
    </span>
  );
}
