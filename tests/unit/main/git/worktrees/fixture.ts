/**
 * Shared set-up for the worktree service tests: a temp repository with a commit, temp SQLite repos,
 * and a `WorktreeDeps` whose git runners are the real ones (wrapped in spies) and whose live-shell
 * probe, size pool and version probe are fakes a test can steer. The fake pool's `scan` runs the real
 * walk in-process, so nested repositories on disk are found; `scan.complete = false` makes it report
 * a search that hit its time limit.
 */
import { vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb } from '@main/db/connection';
import { runMigrations } from '@main/db/migrator';
import { ProjectsRepo } from '@main/repos/projects-repo';
import { RootsRepo } from '@main/repos/roots-repo';
import { WorktreeSizesRepo } from '@main/repos/worktree-sizes-repo';
import { runGit, type GitRunner } from '@main/git/run-git';
import { runGitCommand } from '@main/git/run-git-command';
import type { WorktreeDeps } from '@main/git/worktrees/worktree-listing';
import type { ScanResult, SizeRequest } from '@main/git/worktrees/size-pool';
import { walkSize } from '@main/git/worktrees/size-walk';
import type { SizeResult } from '@shared/worktree-types';
import { commitAll, git, initRepo } from '../temp-repo';

const migrationsDir = resolve(__dirname, '../../../../../migrations');

export interface Fixture {
  base: string;
  main: string;
  deps: WorktreeDeps;
  projects: ProjectsRepo;
  roots: RootsRepo;
  sizes: WorktreeSizesRepo;
  rootId: number;
  live: number[];
  runGit: ReturnType<typeof vi.fn<GitRunner>>;
  runGitCommand: ReturnType<typeof vi.fn<typeof runGitCommand>>;
  countCalls: SizeRequest[];
  scan: { calls: SizeRequest[]; complete: boolean };
}

/** A repo at `<base>/proj` with one commit, a root at `<base>`, and a project for the main worktree. */
export function fixture(): Fixture {
  const { base, root: main } = initRepo('wt-svc-');
  writeFileSync(join(main, 'f.txt'), 'hello\n');
  commitAll(main);
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'wt-svc-db-')), 'db'));
  runMigrations(db, migrationsDir);
  const projects = new ProjectsRepo(db);
  const roots = new RootsRepo(db);
  const sizes = new WorktreeSizesRepo(db);
  const rootId = roots.add(base).id;
  const live: number[] = [];
  const countCalls: SizeRequest[] = [];
  const scan = { calls: [] as SizeRequest[], complete: true };
  const runGitSpy = vi.fn<GitRunner>((cwd, args, opts) => runGit(cwd, args, opts));
  const runGitCommandSpy = vi.fn<typeof runGitCommand>((cwd, args, opts) => runGitCommand(cwd, args, opts));
  const deps: WorktreeDeps = {
    runGit: runGitSpy,
    runGitCommand: runGitCommandSpy,
    projects, roots, sizes,
    liveProjectIds: () => [...live],
    pool: {
      count: async (req: SizeRequest): Promise<SizeResult> => { countCalls.push(req); return { status: 'ok', bytes: 1, approximate: false, partial: false, countedAt: 1 }; },
      scan: async (req: SizeRequest): Promise<ScanResult> => {
        scan.calls.push(req);
        const nested: string[] = [];
        walkSize({ root: req.data.root, exclude: new Set(req.data.exclude), platform: req.data.platform, onNested: (p) => nested.push(p) });
        return { complete: scan.complete, nested };
      },
      cancel: () => 0,
    },
    gitVersion: async () => 'ok',
    platform: process.platform,
  };
  return { base, main, deps, projects, roots, sizes, rootId, live, runGit: runGitSpy, runGitCommand: runGitCommandSpy, countCalls, scan };
}

/** Adds a linked worktree at `path` on a new branch `branch` (or detached when null). */
export function addWorktree(main: string, path: string, branch: string | null): void {
  if (branch) git(main, 'worktree', 'add', '-q', '-b', branch, path);
  else git(main, 'worktree', 'add', '-q', '--detach', path);
}

/** Every argv the spied runners passed to git, flattened to strings for searching. */
export function gitArgs(f: Fixture): string[][] {
  return [...f.runGit.mock.calls.map((c) => [...c[1]]), ...f.runGitCommand.mock.calls.map((c) => [...c[1]])];
}
