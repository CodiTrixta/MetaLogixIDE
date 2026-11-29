import { formatSize } from '@renderer/format-size';
import { relativeAge } from '@renderer/relative-age';
import type { SizeView } from '@renderer/worktree-total';
import type { SizeSnapshot } from '@shared/worktree-types';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import { WorktreeNote } from './WorktreeNote';

interface Props {
  readonly view: SizeView;
  readonly now: number;
  readonly windows: boolean;
  readonly onRetry: () => void;
}

const RETRY_CLASS = 'ml-1.5 text-[10px] text-[color:var(--accent-label,var(--accent))] hover:brightness-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent]';
const BASE = 'text-right tabular-nums text-[11px] text-[--text-muted] shrink-0 whitespace-nowrap';

function RetryButton({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  return <button type="button" data-testid={IDS.retry} onClick={onRetry} className={RETRY_CLASS}>{COPY.retry}</button>;
}

function notesOf(snapshot: SizeSnapshot, windows: boolean): string {
  const notes = [COPY.bytesTip(snapshot.bytes)];
  if (snapshot.partial) notes.push(COPY.partialTip);
  if (snapshot.approximate) notes.push(COPY.approximateTip);
  if (snapshot.approximate && windows) notes.push(COPY.windowsTip);
  return notes.join('\n');
}

function Figure({ view, snapshot, now, windows, onRetry }: Props & { snapshot: SizeSnapshot }): React.JSX.Element {
  const figure = formatSize(snapshot.bytes);
  return (
    <WorktreeNote testId={IDS.size} className={BASE} note={notesOf(snapshot, windows)} busy={view.counting}>
      {snapshot.partial ? COPY.atLeast(figure) : figure}
      <span className="ml-1.5 opacity-70">{relativeAge(snapshot.countedAt, now)}</span>
      {snapshot.partial && <RetryButton onRetry={onRetry} />}
    </WorktreeNote>
  );
}

/**
 * One worktree's size, right-aligned in tabular figures: `Calculating…`, the figure with its age
 * (also while recounting), `at least X` for a partial count, or `Size unavailable`; the last two
 * carry a Retry button. The exact bytes and any partial, approximate or Windows note sit on the
 * focusable figure as its tooltip and as visually hidden text.
 */
export function WorktreeSizeCell(props: Props): React.JSX.Element {
  const { view, onRetry } = props;
  if (view.failed) return <span data-testid={IDS.size} className={BASE}>{COPY.unavailable}<RetryButton onRetry={onRetry} /></span>;
  if (!view.snapshot) return <span data-testid={IDS.size} className={BASE} aria-busy="true">{COPY.calculating}</span>;
  return <Figure {...props} snapshot={view.snapshot} />;
}
