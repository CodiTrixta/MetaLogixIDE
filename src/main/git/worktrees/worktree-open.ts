/**
 * Opening a worktree as a metaIDE project. The path must be one git lists right now and must not be
 * missing, bare or the current project's own worktree. A project row whose folder has the same real
 * path is reused (and unhidden); otherwise one row is added under the invoking project's root, stored
 * in the form a root rescan would build, so `projects.path UNIQUE` never holds two rows for one folder.
 * No root is added and no discovery runs.
 */
import { basename } from 'node:path';
import log from 'electron-log/main';
import type { Project } from '@shared/types';
import type { BlockReason, OpenResult } from '@shared/worktree-types';
import { realPathOf, samePath, toRootForm } from './worktree-paths';
import { currentOf, findListed, freshListing, type Listing, type ResolvedWorktree, type WorktreeDeps } from './worktree-listing';

/** Why `entry` cannot be opened, or null when it can. */
function blockReason(listing: Listing, entry: ResolvedWorktree, platform: NodeJS.Platform): BlockReason | null {
  if (entry.missing) return 'missing';
  if (entry.bare) return 'bare';
  const current = currentOf(listing, platform);
  return current && samePath(current.path, entry.path, platform) ? 'current' : null;
}

/** The path to store for the folder at real path `real`: root form under the invoking root first, then any root, else `real`. */
async function storedPath(deps: WorktreeDeps, invoking: Project, real: string): Promise<string> {
  const roots = await Promise.all(deps.roots.list().map(async (r) => ({ id: r.id, path: r.path, real: (await realPathOf(r.path)).path })));
  const own = roots.filter((r) => r.id === invoking.rootId);
  return toRootForm(real, own, deps.platform) ?? toRootForm(real, roots, deps.platform) ?? real;
}

/** The oldest project, hidden ones included, whose stored path resolves to the real path `real`; paths resolve asynchronously. */
async function projectAt(deps: WorktreeDeps, real: string): Promise<Project | null> {
  const rows = await Promise.all(deps.projects.listAll().map(async (p) => ({ p, real: (await realPathOf(p.path)).path })));
  return rows.find((r) => samePath(r.real, real, deps.platform))?.p ?? null;
}

/** Opens the listed worktree at `path` as a project; see the module docblock for the rules. */
export async function openWorktree(deps: WorktreeDeps, project: Project, path: string): Promise<OpenResult> {
  const res = await freshListing(deps, project.path);
  const entry = res.kind === 'ok' ? await findListed(res.listing, path, deps.platform) : null;
  if (res.kind !== 'ok' || !entry) return { kind: 'stale' };
  const reason = blockReason(res.listing, entry, deps.platform);
  if (reason) return { kind: 'blocked', reason };
  const existing = await projectAt(deps, entry.path);
  if (existing) {
    if (existing.hidden) deps.projects.setHidden(existing.id, false);
    log.info('[worktrees] opened existing project for worktree', { projectId: existing.id });
    return { kind: 'opened', project: deps.projects.get(existing.id) ?? existing, created: false };
  }
  const created = deps.projects.upsert(project.rootId, await storedPath(deps, project, entry.path), basename(entry.path));
  log.info('[worktrees] added project for worktree', { projectId: created.id, rootId: project.rootId });
  return { kind: 'opened', project: created, created: true };
}
