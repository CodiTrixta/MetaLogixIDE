/**
 * Removing a worktree. The preview reports the metaIDE projects that go with the folder, what would
 * be lost, and every worktree or git repository nested inside it; the remove re-runs every check at
 * confirm time against a fresh list: the main, bare, locked and current worktrees, one with a live
 * metaIDE shell, and one holding a nested worktree or repository are refused, and loss is recomputed.
 * Nested repositories come from three sources: the worktree list, `git status` (`??` folder records)
 * and a search of the whole folder (ignored folders included) run in the size pool. The search runs at
 * preview and again on the confirm that would run git, so a repository created in between is still
 * found; a search that hit its time limit needs `acknowledgedUnscanned`. The refusals, loss and force
 * checks run again after that search, right before git. A confirm only goes ahead when the loss found
 * is no larger than `acknowledgedLoss`. Git deletes the folder (`git worktree remove`,
 * hooks included); metaIDE never deletes worktree files itself, passes `--force` only when the user
 * acknowledged file loss and files remain, and never deletes a branch.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import log from 'electron-log/main';
import { GitCommandError } from '@main/git/run-git';
import { parsePorcelainLoss } from '@shared/parse-porcelain-loss';
import type { Project } from '@shared/types';
import type { BlockReason, LossSummary, RemovePreview, RemoveResult } from '@shared/worktree-types';
import type { ScanResult } from './size-pool';
import { isInside, realPathOf, samePath } from './worktree-paths';
import { currentOf, findListed, freshListing, gitMessage, isBusy, listedInside, sizeRequest, type Listing, type ResolvedWorktree, type WorktreeDeps } from './worktree-listing';

const STATUS_OPTS = { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 };
const REF_OPTS = { maxBuffer: 64 * 1024, timeout: 30_000 };
const REMOVE_TIMEOUT_MS = 300_000;

type ProjectRef = RemovePreview['projects'][number];

/** A listed entry together with the fresh listing it was found in. */
interface Found { listing: Listing; entry: ResolvedWorktree }

/** A confirm that passed the cheap checks: the listed entry and whether git needs `--force`. */
interface Ready { found: Found; force: boolean }

/** What `git status` says removing an entry would lose, and the nested repositories it names (absolute). */
interface Inspection { loss: LossSummary; nested: string[] }

/** A confirm request: the loss and the unfinished search the user acknowledged. */
export interface RemoveRequest { path: string; acknowledgedLoss: LossSummary | null; acknowledgedUnscanned: boolean }

/** Every project row, hidden ones included, whose folder is `folder` or inside it, by real path. */
async function projectsInside(deps: WorktreeDeps, folder: string): Promise<ProjectRef[]> {
  const all = deps.roots.list().flatMap((root) => deps.projects.listByRoot(root.id));
  const rows = await Promise.all(all.map(async (p) => ({ p, real: (await realPathOf(p.path)).path })));
  return rows
    .filter((r) => isInside(r.real, folder, deps.platform))
    .map(({ p }) => ({ id: p.id, name: p.name, path: p.path }))
    .sort((a, b) => a.id - b.id);
}

/** True when `sha` is on no local or remote-tracking branch. */
async function isUnreachable(deps: WorktreeDeps, cwd: string, sha: string): Promise<boolean> {
  const r = await deps.runGit(cwd, ['for-each-ref', '--contains', sha, '--count=1', '--format=%(refname)', 'refs/heads', 'refs/remotes'], REF_OPTS);
  if (r.status !== 0) throw new GitCommandError(r, 'for-each-ref');
  return r.stdout.toString('utf8').trim() === '';
}

/** Changed and untracked files, commits on no branch when detached, and nested repositories `git status` reports. */
async function inspect(deps: WorktreeDeps, entry: ResolvedWorktree): Promise<Inspection> {
  const r = await deps.runGit(entry.path, ['status', '--porcelain=v1', '-z', '-uall'], STATUS_OPTS);
  if (r.status !== 0 || r.tooLarge || r.timedOut) throw new GitCommandError(r, 'status');
  const { modified, untracked, nestedRepos } = parsePorcelainLoss(r.stdout.toString('utf8'));
  const unreachableCommits = entry.detached && entry.head !== null && await isUnreachable(deps, entry.path, entry.head);
  return { loss: { modified, untracked, unreachableCommits }, nested: nestedRepos.map((rel) => join(entry.path, rel)) };
}

/** Searches the entry's folder for nested repositories through the size pool, under `ticket`. */
function search(deps: WorktreeDeps, { listing, entry }: Found, ticket: string): Promise<ScanResult> {
  return deps.pool.scan(sizeRequest(listing, entry.path, 'worktree', ticket, deps.platform));
}

/** The listed worktrees inside the entry plus `others`, each folder once, sorted. */
function nestedPaths({ listing, entry }: Found, others: string[], platform: NodeJS.Platform): string[] {
  const all = [...listedInside(listing, entry.path, platform).map((w) => w.path), ...others];
  return all.filter((p, i) => all.findIndex((q) => samePath(p, q, platform)) === i).sort();
}

/** Number of files `loss` would discard. */
function fileCount(loss: LossSummary): number {
  return loss.modified + loss.untracked;
}

/** True when `loss` is no larger than `acknowledged` in any part. */
function covers(acknowledged: LossSummary, loss: LossSummary): boolean {
  return loss.modified <= acknowledged.modified && loss.untracked <= acknowledged.untracked
    && (!loss.unreachableCommits || acknowledged.unreachableCommits);
}

/**
 * Whether to pass `--force` for `loss`, or null when the user must confirm it first. Force needs files
 * left to discard; because `covers` holds, the acknowledged loss then had files too, so a "Remove
 * anyway" (no files acknowledged) never forces.
 */
function forceFor(loss: LossSummary, acknowledged: LossSummary | null): boolean | null {
  if (fileCount(loss) === 0 && !loss.unreachableCommits) return false;
  if (!acknowledged || !covers(acknowledged, loss)) return null;
  return fileCount(loss) > 0;
}

/** The listed entry `path` names right now, or null when git no longer lists it. */
async function listedEntry(deps: WorktreeDeps, project: Project, path: string): Promise<Found | null> {
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return null;
  const entry = await findListed(res.listing, path, deps.platform);
  return entry ? { listing: res.listing, entry } : null;
}

/** Why `entry` may not be removed right now, or null when it may. */
async function blockReason(deps: WorktreeDeps, { listing, entry }: Found): Promise<BlockReason | null> {
  if (entry.isMain) return 'main';
  if (entry.bare) return 'bare';
  if (entry.locked) return 'locked';
  const current = currentOf(listing, deps.platform);
  if (current && samePath(current.path, entry.path, deps.platform)) return 'current';
  return (await isBusy(deps, entry.path)) ? 'busy' : null;
}

/** The remove dialog's data for `path`, or `stale` when git no longer lists it; the search runs under `ticket`. */
export async function previewRemove(deps: WorktreeDeps, project: Project, path: string, ticket: string): Promise<RemovePreview | { kind: 'stale' }> {
  const found = await listedEntry(deps, project, path);
  if (!found) return { kind: 'stale' };
  const { entry } = found;
  const onDisk = !entry.missing && !entry.bare;
  const [projects, inspection, scan] = await Promise.all([
    projectsInside(deps, entry.path),
    onDisk ? inspect(deps, entry) : null,
    onDisk ? search(deps, found, ticket) : { complete: true, nested: [] },
  ]);
  const nested = onDisk ? nestedPaths(found, [...(inspection?.nested ?? []), ...scan.nested], deps.platform) : [];
  return { missing: entry.missing, projects, loss: inspection?.loss ?? null, nested, scanComplete: scan.complete };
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

/**
 * The cheap confirm-time checks against a fresh listing: stale, refused (incl. a live shell), nested
 * per the listing and `git status`, or loss beyond the acknowledgement; otherwise the entry and whether
 * to force. A missing folder is never forced.
 */
async function checkNow(deps: WorktreeDeps, project: Project, req: RemoveRequest): Promise<RemoveResult | Ready> {
  const found = await listedEntry(deps, project, req.path);
  if (!found) return { kind: 'stale' };
  const reason = await blockReason(deps, found);
  if (reason) return { kind: 'blocked', reason };
  if (found.entry.missing) return { found, force: false };
  const { loss, nested } = await inspect(deps, found.entry);
  if (nestedPaths(found, nested, deps.platform).length > 0) return { kind: 'blocked', reason: 'nested' };
  const force = forceFor(loss, req.acknowledgedLoss);
  return force === null ? { kind: 'needs-confirm', loss } : { found, force };
}

/** The full-folder search for nested repositories; returns the refusal, or null when git may run. */
async function searchRefusal(deps: WorktreeDeps, found: Found, req: RemoveRequest): Promise<RemoveResult | null> {
  const scan = await search(deps, found, `worktree-remove:${randomUUID()}`);
  if (scan.nested.length > 0) return { kind: 'blocked', reason: 'nested' };
  return !scan.complete && !req.acknowledgedUnscanned ? { kind: 'needs-scan-confirm' } : null;
}

/** Logs a refusal and returns it unchanged. */
function refuse(project: Project, result: RemoveResult): RemoveResult {
  if (result.kind === 'blocked') log.info('[worktrees] remove refused', { projectId: project.id, reason: result.reason });
  return result;
}

/**
 * Re-checks and removes the worktree at `req.path`; see the module docblock for the rules. The cheap
 * checks run before the search so a first click on a dirty worktree costs no walk, and again after it,
 * right before git, so a file or shell that appeared during the walk is still caught.
 */
export async function removeWorktree(deps: WorktreeDeps, project: Project, req: RemoveRequest): Promise<RemoveResult> {
  const first = await checkNow(deps, project, req);
  if ('kind' in first) return refuse(project, first);
  if (first.found.entry.missing) return runRemove(deps, project, first.found.entry, false);
  const refusal = await searchRefusal(deps, first.found, req);
  if (refusal) return refuse(project, refusal);
  const last = await checkNow(deps, project, req);
  if ('kind' in last) return refuse(project, last);
  return runRemove(deps, project, last.found.entry, last.force);
}
