/**
 * Pure size logic for the Worktrees section: the live size state of one target, how it resolves
 * against the saved snapshot, the header total, and the sort comparator.
 */
import type { SizeSnapshot, WorktreeEntry } from '@shared/worktree-types';

/** Key of the shared git data in a size-state map; real worktree paths are absolute so cannot collide. */
export const SHARED_KEY = '::shared';

/** The live size state of one target: still counting, counted, or failed (with the figure it had before, if any). */
export type SizeState =
  | { status: 'counting'; prior: SizeSnapshot | null }
  | { status: 'done'; snapshot: SizeSnapshot }
  | { status: 'failed'; reason: 'timeout' | 'busy' | 'error'; prior: SizeSnapshot | null };

/** What the UI needs of a size state: the figure to show (possibly a prior one) and whether it is being recounted or failed. */
export interface SizeView { snapshot: SizeSnapshot | null; counting: boolean; failed: boolean }

/** Row order of the worktree list: the default (main first, then by path) or largest size first. */
export type SortMode = 'default' | 'size';

/** What to show for one target: the live state when there is one, else the saved snapshot. */
export function resolveSize(state: SizeState | undefined, saved: SizeSnapshot | null): SizeView {
  if (!state) return { snapshot: saved, counting: false, failed: false };
  if (state.status === 'done') return { snapshot: state.snapshot, counting: false, failed: false };
  return { snapshot: state.prior, counting: state.status === 'counting', failed: state.status === 'failed' };
}

const isUncertain = (p: SizeView): boolean => !p.snapshot || p.counting || p.failed || p.snapshot.partial;
const countable = (e: WorktreeEntry): boolean => !e.missing && !e.isBare;

/** Sum of every listed worktree (not missing or bare) plus the shared data; `atLeast` when any part is partial, failed, still counting or unknown; `approximate` when any counted part is approximate. */
export function worktreeTotal(
  entries: WorktreeEntry[],
  shared: SizeSnapshot | null,
  states: ReadonlyMap<string, SizeState>,
): { bytes: number; atLeast: boolean; approximate: boolean } {
  const parts = [...entries.filter(countable).map((e) => resolveSize(states.get(e.path), e.size)), resolveSize(states.get(SHARED_KEY), shared)];
  return {
    bytes: parts.reduce((sum, p) => sum + (p.snapshot?.bytes ?? 0), 0),
    atLeast: parts.some(isUncertain),
    approximate: parts.some((p) => p.snapshot?.approximate === true),
  };
}

/** A sorted copy: `default` puts the main worktree first then orders by path; `size` is largest first with unknown sizes last. */
export function sortWorktrees(entries: WorktreeEntry[], mode: SortMode, states: ReadonlyMap<string, SizeState>): WorktreeEntry[] {
  const byPath = (a: WorktreeEntry, b: WorktreeEntry): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (mode === 'default') return [...entries].sort((a, b) => Number(b.isMain) - Number(a.isMain) || byPath(a, b));
  const size = (e: WorktreeEntry): number => resolveSize(states.get(e.path), e.size).snapshot?.bytes ?? -1;
  return [...entries].sort((a, b) => size(b) - size(a) || byPath(a, b));
}
