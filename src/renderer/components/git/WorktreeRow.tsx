import type { BlockReason, WorktreeEntry } from '@shared/worktree-types';
import type { SizeView } from '@renderer/worktree-total';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import { WorktreeNote } from './WorktreeNote';
import { WorktreeSizeCell } from './WorktreeSizeCell';
import { blockTip, openBlock, removeBlock } from './worktree-block';

interface Props {
  readonly entry: WorktreeEntry;
  readonly size: SizeView;
  readonly now: number;
  readonly windows: boolean;
  readonly onRetry: () => void;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}

interface ActionProps { readonly testId: string; readonly label: string; readonly block: BlockReason | null; readonly onClick: () => void; readonly danger?: boolean }

function Action({ testId, label, block, onClick, danger }: ActionProps): React.JSX.Element {
  const color = danger ? 'text-[--danger]' : 'text-[color:var(--accent-label,var(--accent))]';
  return (
    <button type="button" data-testid={testId} aria-disabled={block ? true : undefined} title={block ? blockTip(block) : undefined}
      onClick={block ? undefined : onClick}
      className={`text-[10px] px-1 rounded shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent] ${block ? 'opacity-40 cursor-not-allowed text-[--text-muted]' : `${color} hover:brightness-110`}`}>
      {label}
    </button>
  );
}

const CHIP = 'text-[10px] px-1 rounded border border-[--border] text-[--text-muted] shrink-0';

function badgesOf(entry: WorktreeEntry): string[] {
  const badges: string[] = [];
  if (entry.isMain) badges.push(COPY.badge.main);
  if (entry.isCurrent) badges.push(COPY.badge.current);
  if (entry.locked) badges.push(COPY.badge.locked);
  if (entry.missing) badges.push(COPY.badge.missing);
  if (entry.isBare) badges.push(COPY.badge.bare);
  return badges;
}

const stateOf = (e: WorktreeEntry): 'ok' | 'missing' | 'bare' => (e.missing ? 'missing' : e.isBare ? 'bare' : 'ok');
const whereOf = (e: WorktreeEntry): string => e.branch ?? (e.head ? COPY.detached(e.head.slice(0, 7)) : '');

function Actions({ entry, onOpen, onRemove }: Pick<Props, 'entry' | 'onOpen' | 'onRemove'>): React.JSX.Element | null {
  if (entry.isBare) return null;
  return (
    <>
      <Action testId={IDS.open} label={COPY.open} block={openBlock(entry)} onClick={onOpen} />
      <Action testId={IDS.remove} label={COPY.remove} block={removeBlock(entry)} onClick={onRemove} danger />
    </>
  );
}

/**
 * One worktree: folder name (full path as a focusable tooltip with hidden text), badges as text,
 * branch or `detached <hash>`, its size, and the Open and Remove actions. A refused action stays
 * focusable with `aria-disabled` and the reason as its tooltip. Missing and bare worktrees show no
 * size, and a bare one has no actions. `data-state` is `ok`, `missing` or `bare`.
 */
export function WorktreeRow({ entry, size, now, windows, onRetry, onOpen, onRemove }: Props): React.JSX.Element {
  const state = stateOf(entry);
  const where = whereOf(entry);
  return (
    <div data-testid={IDS.row} data-path={entry.path} data-state={state} className="rounded hover:bg-[--panel-strong]/60 px-1.5 py-1 text-[11px]">
      <div className="flex items-center gap-1.5 min-w-0">
        <WorktreeNote note={entry.path} className="flex-1 truncate font-mono">{entry.name}</WorktreeNote>
        {badgesOf(entry).map((b) => <span key={b} className={CHIP}>{b}</span>)}
        <Actions entry={entry} onOpen={onOpen} onRemove={onRemove} />
      </div>
      <div className="flex items-center gap-2 min-w-0 text-[--text-muted]">
        <span className="flex-1 truncate font-mono" title={where}>{where}</span>
        {state === 'ok' && <WorktreeSizeCell view={size} now={now} windows={windows} onRetry={onRetry} />}
      </div>
    </div>
  );
}
