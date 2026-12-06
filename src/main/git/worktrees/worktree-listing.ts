/**
 * The shared kernel of every worktree operation: a fresh `git worktree list`, which is also the
 * allow-list (a path from the renderer is acted on only when its real path is one git lists right
 * now), plus the lookups the list, size, remove, open and create modules share. Dependencies (git
 * runners, repos, the live-shell probe, the size pool, the git version probe, the platform) are
 * injected once through `WorktreeDeps`.
 */
import { GitCommandError, type GitRunner } from '@main/git/run-git';
import type { runGitCommand } from '@main/git/run-git-command';
import type { ProjectsRepo } from '@main/repos/projects-repo';
import type { RootsRepo } from '@main/repos/roots-repo';
import type { WorktreeSizesRepo } from '@main/repos/worktree-sizes-repo';
import { parseWorktreeList, type RawWorktree } from '@shared/parse-worktree-list';
import { probeRepo, type GitVersionStatus } from './git-probe';
import type { SizePool, SizeRequest } from './size-pool';
import { isInside, nativeGitPath, realPathOf, samePath } from './worktree-paths';

/** Everything the worktree operations depend on, injected once from the composition root. */
export interface WorktreeDeps {
  runGit: GitRunner;
  runGitCommand: typeof runGitCommand;
  projects: Pick<ProjectsRepo, 'get' | 'remove' | 'upsert' | 'setHidden' | 'listByRoot' | 'listAll'>;
  roots: Pick<RootsRepo, 'list'>;
  sizes: Pick<WorktreeSizesRepo, 'getMany' | 'deleteUnlisted' | 'deletePath'>;
  /** Project ids of the shells metaIDE started that are still alive. */
  liveProjectIds(): number[];
  pool: Pick<SizePool, 'count' | 'scan' | 'cancel'>;
  gitVersion(): Promise<GitVersionStatus>;
  platform: NodeJS.Platform;
}

/** A listed worktree with its path resolved to the real, native form. */
export interface ResolvedWorktree extends RawWorktree { isMain: boolean; missing: boolean }

/** A fresh listing: the project's worktree toplevel and the common dir (both real paths), the main worktree, and every worktree. */
export interface Listing { toplevel: string; commonDir: string; main: ResolvedWorktree; worktrees: ResolvedWorktree[] }

/** Outcome of `freshListing`: the listing, or why the project has none. */
export type ListingResult = { kind: 'ok'; listing: Listing } | { kind: 'not-repo' | 'submodule' | 'git-missing' | 'git-too-old' };

/** Buffer and time limits for small read-only git queries. */
export const LIST_OPTS = { maxBuffer: 1024 * 1024, timeout: 5000 };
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

/** Every listed, non-bare worktree inside the folder `root` at any depth, `root` itself excluded. */
export function listedInside(listing: Listing, root: string, platform: NodeJS.Platform): ResolvedWorktree[] {
  return listing.worktrees.filter((w) => !w.bare && !samePath(w.path, root, platform) && isInside(w.path, root, platform));
}

/** The pool request that counts (and searches) `root`, skipping every listed worktree nested in it. */
export function sizeRequest(listing: Listing, root: string, kind: 'worktree' | 'shared', ticket: string, platform: NodeJS.Platform): SizeRequest {
  const exclude = listedInside(listing, root, platform).map((w) => w.path);
  return { key: { path: root, commonDir: listing.commonDir, kind }, data: { root, exclude, platform }, ticket };
}

/** Real paths of the projects that have a live metaIDE shell. */
export async function liveRealPaths(deps: WorktreeDeps): Promise<string[]> {
  const ids = [...new Set(deps.liveProjectIds())];
  const paths = ids.map((id) => deps.projects.get(id)?.path).filter((p): p is string => p !== undefined);
  return (await Promise.all(paths.map(realPathOf))).map((r) => r.path);
}

/** True when a live shell's project folder is `worktree` or inside it. */
export async function isBusy(deps: WorktreeDeps, worktree: string): Promise<boolean> {
  return (await liveRealPaths(deps)).some((p) => isInside(p, worktree, deps.platform));
}
