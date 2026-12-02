/**
 * Worktree listing, sizes and branches for one project, the Worktrees section's read operations.
 * Each starts from a fresh `git worktree list` (see `worktree-listing`), which is also the allow-list.
 */
import { basename, join } from 'node:path';
import log from 'electron-log/main';
import { GitCommandError } from '@main/git/run-git';
import type { Project } from '@shared/types';
import type { BranchOption, SizeResult, SizeSnapshot, SizeTarget, WorktreeEntry, WorktreeListResult } from '@shared/worktree-types';
import { probeHead } from './git-probe';
import { isInside } from './worktree-paths';
import { currentOf, findListed, freshListing, LIST_OPTS, listedInside, liveRealPaths, sizeRequest, type Listing, type ResolvedWorktree, type WorktreeDeps } from './worktree-listing';

/** What every row of one listing is built against. */
interface RowContext { listing: Listing; current: ResolvedWorktree | null; live: string[]; saved: Map<string, SizeSnapshot>; platform: NodeJS.Platform }

/** Builds the renderer's row for `w`. */
function toEntry(w: ResolvedWorktree, { listing, current, live, saved, platform }: RowContext): WorktreeEntry {
  return {
    path: w.path, name: basename(w.path), head: w.head, branch: w.branch,
    isMain: w.isMain, isCurrent: w === current, isBare: w.bare, locked: w.locked, missing: w.missing,
    busy: live.some((p) => isInside(p, w.path, platform)),
    hasNestedWorktree: listedInside(listing, w.path, platform).length > 0,
    size: saved.get(w.path) ?? null,
  };
}

/** Main worktree first, then the rest by path. */
function byMainThenPath(a: WorktreeEntry, b: WorktreeEntry): number {
  if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** The Worktrees section's data for `project`: rows, saved sizes, shared data, and HEAD. Drops saved rows of worktrees that are gone. */
export async function listWorktrees(deps: WorktreeDeps, project: Project): Promise<WorktreeListResult> {
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return res;
  const { listing } = res;
  const [head, live] = await Promise.all([probeHead(deps.runGit, project.path), liveRealPaths(deps)]);
  const paths = listing.worktrees.map((w) => w.path);
  const saved = deps.sizes.getMany([...paths, listing.commonDir]);
  deps.sizes.deleteUnlisted(listing.commonDir, paths);
  const current = currentOf(listing, deps.platform);
  const ctx: RowContext = { listing, current, live, saved, platform: deps.platform };
  const worktrees = listing.worktrees.map((w) => toEntry(w, ctx)).sort(byMainThenPath);
  log.debug('[worktrees] listed', { projectId: project.id, count: worktrees.length });
  return {
    kind: 'ok', worktrees,
    shared: { path: listing.commonDir, size: saved.get(listing.commonDir) ?? null },
    defaultParent: join(listing.main.path, '.worktrees'),
    hasCommits: head.hasCommits,
    head: { branch: current?.branch ?? null, sha: head.sha },
  };
}

/** The folder a size target names, when it is countable right now; null for anything unlisted, bare or missing. */
async function countableRoot(listing: Listing, target: SizeTarget, platform: NodeJS.Platform): Promise<{ root: string; kind: 'worktree' | 'shared' } | null> {
  if (target.kind === 'shared') return { root: listing.commonDir, kind: 'shared' };
  const entry = await findListed(listing, target.path, platform);
  return entry && !entry.bare && !entry.missing ? { root: entry.path, kind: 'worktree' } : null;
}

/** Counts one size through the pool, excluding every listed worktree nested inside the target at any depth. */
export async function requestSize(deps: WorktreeDeps, project: Project, target: SizeTarget, ticket: string): Promise<SizeResult> {
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return { status: 'failed', reason: 'error' };
  const { listing } = res;
  const countable = await countableRoot(listing, target, deps.platform);
  if (!countable) {
    log.warn('[worktrees] size refused for a path that is not a listed worktree', { projectId: project.id });
    return { status: 'failed', reason: 'error' };
  }
  return deps.pool.count(sizeRequest(listing, countable.root, countable.kind, ticket, deps.platform));
}

/** Local branches, each with the worktree it is checked out in (null when free). */
export async function listBranches(deps: WorktreeDeps, project: Project): Promise<{ branches: BranchOption[] }> {
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return { branches: [] };
  const r = await deps.runGit(project.path, ['for-each-ref', '--format=%(refname)', 'refs/heads'], LIST_OPTS);
  if (r.status !== 0) throw new GitCommandError(r, 'for-each-ref');
  const names = r.stdout.toString('utf8').split('\n').filter((l) => l.startsWith('refs/heads/')).map((l) => l.slice('refs/heads/'.length));
  const checkedOut = (name: string) => res.listing.worktrees.find((w) => w.branch === name)?.path ?? null;
  return { branches: names.map((name) => ({ name, checkedOutAt: checkedOut(name) })) };
}
