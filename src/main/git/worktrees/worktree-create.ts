/**
 * Creating a worktree. The branch name (shared validator) and the folder (absolute, no NUL) are
 * checked before any git runs; the repository must have a commit, and an existing branch must be a
 * local one. A folder inside `<main>/.worktrees/` is first kept out of the main worktree's status
 * through `info/exclude`. Git then runs as the user's own command would, hooks included:
 * `worktree add -b <name> -- <path> <HEAD of the selected project>` or `worktree add -- <path> <name>`.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import log from 'electron-log/main';
import { validateBranchName } from '@shared/branch-name';
import type { Project } from '@shared/types';
import type { CreateInvalidReason, CreateResult, CreateWorktreeRequest } from '@shared/worktree-types';
import { probeHead } from './git-probe';
import { ensureWorktreesExcluded } from './info-exclude';
import { isInside } from './worktree-paths';
import { freshListing, gitMessage, type Listing, type WorktreeDeps } from './worktree-listing';

const CREATE_TIMEOUT_MS = 300_000;
const PROBE = { maxBuffer: 64 * 1024, timeout: 5000 };

/** Why the request's own fields are unusable, before git is consulted. */
function requestProblem(req: CreateWorktreeRequest, platform: NodeJS.Platform): CreateInvalidReason | null {
  const name = validateBranchName(req.branch.name);
  if (!name.ok) return name.reason;
  const api = platform === 'win32' ? path.win32 : path.posix;
  return req.path === '' || req.path.includes('\0') || !api.isAbsolute(req.path) ? 'path-invalid' : null;
}

/** Why the repository cannot take this request, or the commit a new branch starts from. */
async function repoProblem(deps: WorktreeDeps, project: Project, req: CreateWorktreeRequest): Promise<{ problem: CreateInvalidReason } | { sha: string }> {
  const head = await probeHead(deps.runGit, project.path);
  if (!head.hasCommits || !head.sha) return { problem: 'no-commits' };
  if (req.branch.mode === 'existing') {
    const r = await deps.runGit(project.path, ['rev-parse', '--verify', '-q', `refs/heads/${req.branch.name}`], PROBE);
    if (r.status !== 0) return { problem: 'branch-not-local' };
  }
  return { sha: head.sha };
}

/** True when `target` exists and is not an empty folder; git would refuse it, but only after creating a new branch. */
async function isOccupied(target: string): Promise<boolean> {
  try {
    return (await readdir(target)).length > 0;
  } catch (error) {
    return !(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT');
  }
}

/** Excludes `.worktrees/` when the new folder goes inside the main worktree's `.worktrees/`. */
async function excludeIfDefaultFolder(deps: WorktreeDeps, listing: Listing, target: string): Promise<void> {
  if (listing.main.bare || !isInside(target, path.join(listing.main.path, '.worktrees'), deps.platform)) return;
  const outcome = await ensureWorktreesExcluded(deps.runGitCommand, listing.main.path, listing.commonDir);
  log.info('[worktrees] .worktrees/ exclude checked', { outcome });
}

/** Runs `git worktree add` for `req` into `target` and maps git's outcome to a result. */
async function runAdd(deps: WorktreeDeps, project: Project, add: { req: CreateWorktreeRequest; target: string; sha: string; timeout: number }): Promise<CreateResult> {
  const { req, target, sha, timeout } = add;
  const args = req.branch.mode === 'new'
    ? ['worktree', 'add', '-b', req.branch.name, '--', target, sha]
    : ['worktree', 'add', '--', target, req.branch.name];
  log.info('[worktrees] creating worktree', { projectId: project.id, mode: req.branch.mode });
  const r = await deps.runGitCommand(project.path, args, { timeout });
  if (r.timedOut) return { kind: 'timeout' };
  if (r.status === 0) return { kind: 'created', path: target };
  log.warn('[worktrees] git worktree add failed', { projectId: project.id, status: r.status, stderr: r.stderr });
  return { kind: 'git-error', message: gitMessage(r.stderr) || `git worktree add exited with status ${String(r.status)}` };
}

/** Creates the worktree `req` asks for; see the module docblock. `opts.timeoutMs` overrides the five-minute limit. */
export async function createWorktree(deps: WorktreeDeps, project: Project, req: CreateWorktreeRequest, opts: { timeoutMs?: number } = {}): Promise<CreateResult> {
  const invalid = requestProblem(req, deps.platform);
  if (invalid) return { kind: 'invalid', reason: invalid };
  const res = await freshListing(deps, project.path);
  if (res.kind !== 'ok') return { kind: 'git-error', message: `not a usable git repository (${res.kind})` };
  const repo = await repoProblem(deps, project, req);
  if ('problem' in repo) return { kind: 'invalid', reason: repo.problem };
  const target = path.resolve(req.path);
  if (await isOccupied(target)) return { kind: 'git-error', message: `'${target}' already exists` };
  await excludeIfDefaultFolder(deps, res.listing, target);
  return runAdd(deps, project, { req, target, sha: repo.sha, timeout: opts.timeoutMs ?? CREATE_TIMEOUT_MS });
}
