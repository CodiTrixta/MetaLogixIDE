/**
 * Why an Open or Remove action on a worktree is refused: the first reason that applies, and the
 * tooltip text for each reason.
 */
import type { BlockReason, WorktreeEntry } from '@shared/worktree-types';
import { WORKTREES_COPY as COPY } from '@renderer/worktrees-copy';

const TIPS: Record<BlockReason, string> = {
  main: COPY.mainTip, locked: COPY.lockedTip, current: COPY.currentTip, busy: COPY.busyTip, missing: COPY.missingTip, bare: COPY.bareTip, nested: COPY.nestedTip,
};

/** The tooltip text for why an action was refused. */
export const blockTip = (reason: BlockReason): string => TIPS[reason];

const firstReason = (checks: ReadonlyArray<readonly [boolean, BlockReason]>): BlockReason | null => checks.find(([applies]) => applies)?.[1] ?? null;

/** The reason Remove is refused, in precedence order: main, locked, current, busy, nested; null when allowed. */
export const removeBlock = (e: WorktreeEntry): BlockReason | null =>
  firstReason([[e.isMain, 'main'], [e.locked !== null, 'locked'], [e.isCurrent, 'current'], [e.busy, 'busy'], [e.hasNestedWorktree, 'nested']]);

/** The reason Open is refused: bare, missing or current; null when allowed. */
export const openBlock = (e: WorktreeEntry): BlockReason | null =>
  firstReason([[e.isBare, 'bare'], [e.missing, 'missing'], [e.isCurrent, 'current']]);
