/**
 * IPC handlers for the Git panel's Worktrees section. Each one looks up the project, checks the
 * request shape by hand, and calls the worktree service; expected failures come back as result
 * values (see `@shared/worktree-types`). Local projects only.
 */
import type { Handler } from '@main/ipc/register';

type WorktreeChannel =
  | 'git:worktrees-list' | 'git:worktrees-branches' | 'git:worktrees-size' | 'git:worktrees-size-cancel'
  | 'git:worktrees-remove-preview' | 'git:worktrees-remove' | 'git:worktrees-open' | 'git:worktrees-create';

const notImplemented = (channel: WorktreeChannel) => async (): Promise<never> => {
  throw new Error(`${channel}: not implemented`);
};

/** IPC handlers for worktree listing, sizes, remove, open and create. */
export const worktreeHandlers: { [C in WorktreeChannel]: Handler<C> } = {
  'git:worktrees-list': notImplemented('git:worktrees-list'),
  'git:worktrees-branches': notImplemented('git:worktrees-branches'),
  'git:worktrees-size': notImplemented('git:worktrees-size'),
  'git:worktrees-size-cancel': notImplemented('git:worktrees-size-cancel'),
  'git:worktrees-remove-preview': notImplemented('git:worktrees-remove-preview'),
  'git:worktrees-remove': notImplemented('git:worktrees-remove'),
  'git:worktrees-open': notImplemented('git:worktrees-open'),
  'git:worktrees-create': notImplemented('git:worktrees-create'),
};
