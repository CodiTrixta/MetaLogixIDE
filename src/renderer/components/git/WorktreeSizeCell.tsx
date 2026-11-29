import { formatSize } from '@renderer/format-size';
import { relativeAge } from '@renderer/relative-age';
import type { SizeView } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';

interface Props {
  readonly view: SizeView;
  readonly now: number;
  readonly windows: boolean;
  readonly onRetry: () => void;
}

const RETRY_CLASS = 'ml-1.5 text-[10px] text-[color:var(--accent-label,var(--accent))] hover:brightness-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent]';

/**
 * One worktree's size, right-aligned in tabular figures: `Calculating…`, the figure with its age
 * (also while recounting), `at least X` for a partial count, or `Size unavailable`; the last two
 * carry a Retry button. The tooltip holds the exact bytes and any approximation note.
 */
export function WorktreeSizeCell({ view, now, windows, onRetry }: Props): React.JSX.Element {
  const { snapshot } = view;
  const base = 'text-right tabular-nums text-[11px] text-[--text-muted] shrink-0 whitespace-nowrap';
  const retry = <button type="button" data-testid={IDS.retry} onClick={onRetry} className={RETRY_CLASS}>{COPY.retry}</button>;
  if (view.failed) return <span data-testid={IDS.size} className={base}>{COPY.unavailable}{retry}</span>;
  if (!snapshot) return <span data-testid={IDS.size} className={base} aria-busy="true">{COPY.calculating}</span>;
  const tips = [COPY.bytesTip(snapshot.bytes)];
  if (snapshot.partial) tips.push(COPY.partialTip);
  if (snapshot.approximate) tips.push(COPY.approximateTip);
  if (snapshot.approximate && windows) tips.push(COPY.windowsTip);
  const figure = formatSize(snapshot.bytes);
  return (
    <span data-testid={IDS.size} className={base} title={tips.join('\n')} aria-busy={view.counting}>
      {snapshot.partial ? COPY.atLeast(figure) : figure}
      <span className="ml-1.5 opacity-70">{relativeAge(snapshot.countedAt, now)}</span>
      {snapshot.partial && retry}
    </span>
  );
}
