-- Last known size on disk of each git worktree, and of each repository's shared git data.
-- Kept across restarts so the Worktrees section can show a figure, with its age, while it
-- recounts.
-- path: the worktree's real path, or the git common dir for kind = 'shared'.
-- No foreign key to projects: a worktree need not be a project.
CREATE TABLE worktree_sizes (
  path        TEXT PRIMARY KEY,
  common_dir  TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('worktree', 'shared')),
  bytes       INTEGER NOT NULL,
  approximate INTEGER NOT NULL,
  partial     INTEGER NOT NULL,
  counted_at  INTEGER NOT NULL
);
CREATE INDEX idx_worktree_sizes_common_dir ON worktree_sizes(common_dir);
