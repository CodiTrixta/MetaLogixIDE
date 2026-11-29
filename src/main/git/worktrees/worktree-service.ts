/**
 * Worktree listing, sizes and branches for one project. Every operation starts from a fresh
 * `git worktree list`, which is also the allow-list: a path from the renderer is acted on only when
 * its real path is one git lists right now. Dependencies (git runners, repos, the live-shell probe,
 * the size pool, the git version probe, the platform) are injected; the remove, open and create
 * modules share them through `WorktreeDeps`.
 */
import { basename, join } from 'node:path';
import log from 'electron-log/main';
import { GitCommandError, type GitRunner } from '@main/git/run-git';
import type { runGitCommand } from '@main/git/run-git-command';
import type { ProjectsRepo } from '@main/repos/projects-repo';
import type { RootsRepo } from '@main/repos/roots-repo';
import type { WorktreeSizesRepo } from '@main/repos/worktree-sizes-repo';
import { parseWorktreeList, type RawWorktree } from '@shared/parse-worktree-list';
import type { Project } from '@shared/types';
import type { BranchOption, SizeResult, SizeSnapshot, SizeTarget, WorktreeEntry, WorktreeListResult } from '@shared/worktree-types';
import { probeHead, probeRepo, type GitVersionStatus } from './git-probe';
import type { SizePool } from './size-pool';
import { isInside, nativeGitPath, realPathOf, samePath } from './worktree-paths';

/** Everything the worktree operations depend on, injected once from the composition root. */
export interface WorktreeDeps {
  runGit: GitRunner;
  runGitCommand: typeof runGitCommand;
  projects: Pick<ProjectsRepo, 'get' | 'remove' | 'upsert' | 'setHidden' | 'listByRoot' | 'findByRealPath'>;
  roots: Pick<RootsRepo, 'list'>;
  sizes: Pick<WorktreeSizesRepo, 'getMany' | 'deleteUnlisted' | 'deletePath'>;
  /** Project ids of the shells metaIDE started that are still alive. */
  liveProjectIds(): number[];
  pool: Pick<SizePool, 'count' | 'cancel'>;
  gitVersion(): Promise<GitVersionStatus>;
  platform: NodeJS.Platform;
}

/** A listed worktree with its path resolved to the real, native form. */
export interface ResolvedWorktree extends RawWorktree { isMain: boolean; missing: boolean }

/** A fresh listing: the project's worktree toplevel and the common dir (both real paths), the main worktree, and every worktree. */
export interface Listing { toplevel: string; commonDir: string; main: ResolvedWorktree; worktrees: ResolvedWorktree[] }

export type ListingResult = { kind: 'ok'; listing: Listing } | { kind: 'not-repo' | 'submodule' | 'git-missing' | 'git-too-old' };

const LIST_OPTS = { maxBuffer: 1024 * 1024, timeout: 5000 };
const NO_COMMIT = /^0+$/;

/** Resolves one raw entry: native real path, and `missing` when git calls it prunable or the folder is gone. */
async function resolveEntry(raw: RawWorktree, isMain: boolean, platform: NodeJS.Platform): Promise<ResolvedWorktree> {
  const real = await realPathOf(nativeGitPath(raw.path, platform));
  const head = raw.head !== null && NO_COMMIT.test(raw.head) ? null : raw.head;
  return { ...raw, head, path: real.path, isMain, missing: !raw.bare && (raw.prunable || !real.exists) };
}

/** Git's message without its `fatal: ` / `error: ` prefixes. */
export function gitMessage(stderr: string): string {
  return stderr.trim().split('\n').map((l) => l.replace(/^(fatal|error): /, '')).join('\n');
}

/** Probes git and the repository of `cwd`, then lists its worktrees. Throws `GitCommandError` when the list itself fails. */
export async function freshListing(deps: WorktreeDeps, cwd: string): Promise<ListingResult> {
  const version = await deps.gitVersion();
  if (version !== 'ok') return { kind: version };
  const repo = await probeRepo(deps.runGit, cwd, deps.platform);
  if (repo.kind !== 'repo') return { kind: repo.kind };
  const r = await deps.runGit(cwd, ['worktree', 'list', '--porcelain', '-z'], LIST_OPTS);
  if (r.status !== 0 || r.tooLarge || r.timedOut) throw new GitCommandError(r, 'worktree list');
  const raws = parseWorktreeList(r.stdout.toString('utf8'));
  const [worktrees, toplevel, commonDir] = await Promise.all([
    Promise.all(raws.map((raw, i) => resolveEntry(raw, i === 0, deps.platform))),
    realPathOf(repo.toplevel), realPathOf(repo.commonDir),
  ]);
  const main = worktrees[0];
  if (!main) throw new Error('git worktree list returned no worktrees');
  return { kind: 'ok', listing: { toplevel: toplevel.path, commonDir: commonDir.path, main, worktrees } };
}

/** The listed worktree whose real path is `requested`'s, if any. */
export async function findListed(listing: Listing, requested: string, platform: NodeJS.Platform): Promise<ResolvedWorktree | null> {
  const real = await realPathOf(requested);
  return listing.worktrees.find((w) => samePath(w.path, real.path, platform)) ?? null;
}

/** The listed worktree that is the project's own (contains its folder). */
export function currentOf(listing: Listing, platform: NodeJS.Platform): ResolvedWorktree | null {
  return listing.worktrees.find((w) => samePath(w.path, listing.toplevel, platform)) ?? null;
}

/** Real paths of the projects that have a live metaIDE shell. */
async function liveRealPaths(deps: WorktreeDeps): Promise<string[]> {
  const ids = [...new Set(deps.liveProjectIds())];
  const paths = ids.map((id) => deps.projects.get(id)?.path).filter((p): p is string => p !== undefined);
  return (await Promise.all(paths.map(realPathOf))).map((r) => r.path);
}

/** True when a live shell's project folder is `worktree` or inside it. */
export async function isBusy(deps: WorktreeDeps, worktree: string): Promise<boolean> {
  return (await liveRealPaths(deps)).some((p) => isInside(p, worktree, deps.platform));
}

/** Builds the renderer's row for `w`. */
function toEntry(w: ResolvedWorktree, current: ResolvedWorktree | null, live: string[], saved: Map<string, SizeSnapshot>, platform: NodeJS.Platform): WorktreeEntry {
  return {
    path: w.path, name: basename(w.path), head: w.head, branch: w.branch,
    isMain: w.isMain, isCurrent: w === current, isBare: w.bare, locked: w.locked, missing: w.missing,
    busy: live.some((p) => isInside(p, w.path, platform)),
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
  const worktrees = listing.worktrees.map((w) => toEntry(w, current, live, saved, deps.platform)).sort(byMainThenPath);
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
  const { root, kind } = countable;
  const exclude = listing.worktrees
    .filter((w) => !w.bare && !samePath(w.path, root, deps.platform) && isInside(w.path, root, deps.platform))
    .map((w) => w.path);
  return deps.pool.count({ key: { path: root, commonDir: listing.commonDir, kind }, data: { root, exclude, platform: deps.platform }, ticket });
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
