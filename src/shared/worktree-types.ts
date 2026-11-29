/**
 * Shared shapes for the Git panel's Worktrees section: the list of a repository's worktrees,
 * their sizes on disk, and the results of remove, open and create. Main and renderer both
 * import these; the IPC channels that carry them are declared in `ipc-contract.ts`.
 */
import type { Project } from './types';
import type { BranchNameReason } from './branch-name';

/** A counted size. `approximate`: some folders could not be read, or the figure is a Windows file-size sum. `partial`: counting stopped at the time limit. `countedAt`: epoch ms. */
export interface SizeSnapshot { bytes: number; approximate: boolean; partial: boolean; countedAt: number }

/** One entry of `git worktree list`, resolved for display. `busy`: a metaIDE shell runs in it. `size`: the last saved snapshot, if any. */
export interface WorktreeEntry {
  path: string;
  name: string;
  head: string | null;
  branch: string | null;
  isMain: boolean;
  isCurrent: boolean;
  isBare: boolean;
  locked: { reason: string | null } | null;
  missing: boolean;
  busy: boolean;
  /** Another listed worktree sits inside this one's folder, so it cannot be removed. */
  hasNestedWorktree: boolean;
  size: SizeSnapshot | null;
}

/** What to count: one worktree, or the repository's shared git data (the common dir). */
export type SizeTarget = { kind: 'worktree'; path: string } | { kind: 'shared' };

/** Outcome of one size request. `partial` carries the figure reached when the time limit hit. */
export type SizeResult =
  | ({ status: 'ok' } & SizeSnapshot)
  | ({ status: 'partial' } & SizeSnapshot)
  | { status: 'failed'; reason: 'timeout' | 'busy' | 'error' }
  | { status: 'cancelled' };

/** The Worktrees section's data for one project, or why there is none. */
export type WorktreeListResult =
  | { kind: 'not-repo' }
  | { kind: 'submodule' }
  | { kind: 'git-missing' }
  | { kind: 'git-too-old' }
  | {
      kind: 'ok';
      worktrees: WorktreeEntry[];
      shared: { path: string; size: SizeSnapshot | null };
      /** Folder new worktrees go under by default: `<main worktree>/.worktrees`. */
      defaultParent: string;
      hasCommits: boolean;
      head: { branch: string | null; sha: string | null };
    };

/** A local branch, and the worktree path it is checked out at (null when free). */
export interface BranchOption { name: string; checkedOutAt: string | null }

/** What removing a worktree would lose. */
export interface LossSummary { modified: number; untracked: number; unreachableCommits: boolean }

/**
 * Shown before removal: the metaIDE projects that go with it, and any loss. `nested` lists worktrees and
 * git repositories inside the folder, including ones under ignored folders; when it is not empty the remove
 * is refused with reason `nested`. `scanComplete` is false when the search for nested repositories hit its
 * time limit; the remove then needs `acknowledgedUnscanned`.
 */
export interface RemovePreview { missing: boolean; projects: { id: number; name: string; path: string }[]; loss: LossSummary | null; nested: string[]; scanComplete: boolean }

/** Why an action on a worktree is not allowed. `nested`: another worktree or git repository sits inside its folder, so removing it would delete that too. */
export type BlockReason = 'main' | 'locked' | 'current' | 'busy' | 'bare' | 'missing' | 'nested';

/** Outcome of a remove. `needs-confirm` carries the loss the user must confirm before it goes ahead. */
export type RemoveResult =
  | { kind: 'removed'; deletedProjectIds: number[] }
  | { kind: 'needs-confirm'; loss: LossSummary }
  | { kind: 'needs-scan-confirm' }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'stale' }
  | { kind: 'git-error'; message: string };

/** Outcome of opening a worktree as a project. `created` is false when an existing project was reused. */
export type OpenResult =
  | { kind: 'opened'; project: Project; created: boolean }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'stale' };

/** Why main refused a create before running git. Branch-name reasons come from `validateBranchName`. */
export type CreateInvalidReason = BranchNameReason | 'path-invalid' | 'no-commits' | 'branch-not-local';

/** A new worktree at `path` (absolute), on a new branch from the project's current commit or on a free local branch. */
export interface CreateWorktreeRequest { projectId: number; branch: { mode: 'new' | 'existing'; name: string }; path: string }

/** Outcome of a create. `invalid` is refused before git runs; `git-error` carries git's message without `fatal: `. */
export type CreateResult =
  | { kind: 'created'; path: string }
  | { kind: 'invalid'; reason: CreateInvalidReason }
  | { kind: 'git-error'; message: string }
  | { kind: 'timeout' };

/** Folder name for a branch's default worktree: slashes become dashes (`feature/x` → `feature-x`). */
export function branchToFolder(name: string): string {
  return name.replaceAll('/', '-');
}

/** A saved size older than this is recounted when the section is shown. */
export const SIZE_STALE_MS = 10 * 60_000;
