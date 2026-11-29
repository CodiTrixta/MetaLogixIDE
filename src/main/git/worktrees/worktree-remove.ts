/**
 * Removing a worktree. The preview reports the metaIDE projects that go with the folder and what
 * would be lost; the remove re-runs every check at confirm time against a fresh list: the main,
 * bare, locked and current worktrees and one with a live metaIDE shell are refused, and loss is
 * recomputed. Git deletes the folder (`git worktree remove`, hooks included); metaIDE never deletes
 * worktree files itself, passes `--force` only for acknowledged file loss, and never deletes a branch.
 */
import log from 'electron-log/main';
import { GitCommandError } from '@main/git/run-git';
import { parsePorcelainLoss } from '@shared/parse-porcelain-loss';
import type { Project } from '@shared/types';
import type { BlockReason, LossSummary, RemovePreview, RemoveResult } from '@shared/worktree-types';
import { isInside, realPathOf, samePath } from './worktree-paths';
import { currentOf, findListed, freshListing, gitMessage, isBusy, type Listing, type ResolvedWorktree, type WorktreeDeps } from './worktree-service';

const STATUS_OPTS = { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 };
const REF_OPTS = { maxBuffer: 64 * 1024, timeout: 30_000 };
const REMOVE_TIMEOUT_MS = 300_000;

type ProjectRef = RemovePreview['projects'][number];

/** Every project row, hidden ones included, whose folder is `folder` or inside it, by real path. */
async function projectsInside(deps: WorktreeDeps, folder: string): Promise<ProjectRef[]> {
  const all = deps.roots.list().flatMap((root) => deps.projects.listByRoot(root.id));
  const reals = await Promise.all(all.map((p) => realPathOf(p.path)));
  return all
    .filter((_, i) => isInside(reals[i]!.path, folder, deps.platform))
    .sort((a, b) => a.id - b.id)
    .map((p) => ({ id: p.id, name: p.name, path: p.path }));
}

/** True when `sha` is on no local or remote-tracking branch. */
async function isUnreachable(deps: WorktreeDeps, cwd: string, sha: string): Promise<boolean> {
  const r = await deps.runGit(cwd, ['for-each-ref', '--contains', sha, '--count=1', '--format=%(refname)', 'refs/heads', 'refs/remotes'], REF_OPTS);
  if (r.status !== 0) throw new GitCommandError(r, 'for-each-ref');
  return r.stdout.toString('utf8').trim() === '';
}

/** What removing `entry` would lose: changed and untracked files, and, when detached, commits on no branch. */
async function computeLoss(deps: WorktreeDeps, entry: ResolvedWorktree): Promise<LossSummary> {
  const r = await deps.runGit(entry.path, ['status', '--porcelain=v1', '-z', '-uall'], STATUS_OPTS);
  if (r.status !== 0 || r.tooLarge || r.timedOut) throw new GitCommandError(r, 'status');
  const files = parsePorcelainLoss(r.stdout.toString('utf8'));
  const unreachableCommits = entry.detached && entry.head !== null && await isUnreachable(deps, entry.path, entry.head);
  return { ...files, unreachableCommits };
}

/** True when `loss` would lose anything at all. */
function losesAnything(loss: LossSummary): boolean {
  return loss.modified + loss.untracked > 0 || loss.unreachableCommits;
}

/** The listed entry `path` names right now, or null when git no longer lists it. */
async function listedEntry(deps: WorktreeDeps, project: Project, path: string): Promise<{ listing: Listing; entry: ResolvedWorktree } | null> {
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return null;
  const entry = await findListed(res.listing, path, deps.platform);
  return entry ? { listing: res.listing, entry } : null;
}

/** Why `entry` may not be removed right now, or null when it may. */
async function blockReason(deps: WorktreeDeps, listing: Listing, entry: ResolvedWorktree): Promise<BlockReason | null> {
  if (entry.isMain) return 'main';
  if (entry.bare) return 'bare';
  if (entry.locked) return 'locked';
  const current = currentOf(listing, deps.platform);
  if (current && samePath(current.path, entry.path, deps.platform)) return 'current';
  return (await isBusy(deps, entry.path)) ? 'busy' : null;
}

/** The remove dialog's data for `path`, or `stale` when git no longer lists it. */
export async function previewRemove(deps: WorktreeDeps, project: Project, path: string): Promise<RemovePreview | { kind: 'stale' }> {
  const found = await listedEntry(deps, project, path);
  if (!found) return { kind: 'stale' };
  const { entry } = found;
  const [projects, loss] = await Promise.all([
    projectsInside(deps, entry.path),
    entry.missing || entry.bare ? Promise.resolve(null) : computeLoss(deps, entry),
  ]);
  return { missing: entry.missing, projects, loss };
}

/** Runs `git worktree remove` on `entry`, then deletes its projects and saved size; git failures come back as `git-error`. */
async function runRemove(deps: WorktreeDeps, project: Project, entry: ResolvedWorktree, force: boolean): Promise<RemoveResult> {
  const projects = await projectsInside(deps, entry.path);
  log.info('[worktrees] removing worktree', { projectId: project.id, force, missing: entry.missing, projects: projects.length });
  const args = ['worktree', 'remove', ...(force ? ['--force'] : []), '--', entry.path];
  const r = await deps.runGitCommand(project.path, args, { timeout: REMOVE_TIMEOUT_MS });
  if (r.timedOut) return { kind: 'git-error', message: 'git worktree remove timed out' };
  if (r.status !== 0) {
    log.warn('[worktrees] git worktree remove failed', { projectId: project.id, status: r.status, stderr: r.stderr });
    return { kind: 'git-error', message: gitMessage(r.stderr) || `git worktree remove exited with status ${String(r.status)}` };
  }
  for (const p of projects) deps.projects.remove(p.id);
  deps.sizes.deletePath(entry.path);
  return { kind: 'removed', deletedProjectIds: projects.map((p) => p.id) };
}

/** Re-checks and removes the worktree at `req.path`; see the module docblock for the rules. */
export async function removeWorktree(deps: WorktreeDeps, project: Project, req: { path: string; acknowledgeLoss: boolean }): Promise<RemoveResult> {
  const found = await listedEntry(deps, project, req.path);
  if (!found) return { kind: 'stale' };
  const reason = await blockReason(deps, found.listing, found.entry);
  if (reason) return { kind: 'blocked', reason };
  const loss = found.entry.missing ? null : await computeLoss(deps, found.entry);
  if (loss && losesAnything(loss) && !req.acknowledgeLoss) return { kind: 'needs-confirm', loss };
  const force = req.acknowledgeLoss && loss !== null && loss.modified + loss.untracked > 0;
  return runRemove(deps, project, found.entry, force);
}
