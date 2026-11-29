/**
 * IPC handlers for the Git panel's Worktrees section. Each one checks the untrusted request shape
 * by hand (repo convention, no schema library), looks up the project, and calls the worktree
 * service with `Services.worktrees`. A malformed request or an unknown project throws; every
 * expected outcome comes back as a result value (see `@shared/worktree-types`). Local projects only.
 */
import type { Handler } from '@main/ipc/register';
import type { Services } from '@main/services';
import type { Project } from '@shared/types';
import type { CreateWorktreeRequest, LossSummary, SizeTarget } from '@shared/worktree-types';
import { createWorktree } from './worktree-create';
import { openWorktree } from './worktree-open';
import { previewRemove, removeWorktree, type RemoveRequest } from './worktree-remove';
import { listBranches, listWorktrees, requestSize } from './worktree-service';

type WorktreeChannel =
  | 'git:worktrees-list' | 'git:worktrees-branches' | 'git:worktrees-size' | 'git:worktrees-size-cancel'
  | 'git:worktrees-remove-preview' | 'git:worktrees-remove' | 'git:worktrees-open' | 'git:worktrees-create';

const MAX_TICKET = 200;
const MAX_PATH = 4096;

/** Narrows an untrusted value to a plain object whose fields can be read. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The project `req.projectId` names; throws on a malformed id or an unknown project. */
function projectOf(s: Services, req: unknown): Project {
  if (!isRecord(req) || !Number.isInteger(req.projectId)) throw new Error('projectId must be an integer');
  const project = s.projects.get(req.projectId as number);
  if (!project) throw new Error(`no project ${String(req.projectId)}`);
  return project;
}

/** `req.path` as a bounded string; throws otherwise. */
function pathOf(req: unknown): string {
  if (!isRecord(req) || typeof req.path !== 'string' || req.path.length > MAX_PATH) throw new Error('path must be a string');
  return req.path;
}

/** `req.ticket` as a bounded string; throws otherwise. */
function ticketOf(req: unknown): string {
  if (!isRecord(req) || typeof req.ticket !== 'string' || req.ticket.length > MAX_TICKET) throw new Error('ticket must be a short string');
  return req.ticket;
}

/** `req.target` as a size target; throws otherwise. */
function targetOf(req: unknown): SizeTarget {
  const t = isRecord(req) ? req.target : null;
  if (isRecord(t) && t.kind === 'shared') return { kind: 'shared' };
  if (isRecord(t) && t.kind === 'worktree') return { kind: 'worktree', path: pathOf(t) };
  throw new Error('target must be a worktree path or shared');
}

/** `req` as a create request; throws on a malformed shape (content is validated by the service). */
function createRequestOf(req: unknown, projectId: number): CreateWorktreeRequest {
  const branch = isRecord(req) ? req.branch : null;
  if (!isRecord(branch) || (branch.mode !== 'new' && branch.mode !== 'existing') || typeof branch.name !== 'string' || branch.name.length > MAX_PATH) {
    throw new Error('branch must be { mode: new | existing, name }');
  }
  return { projectId, branch: { mode: branch.mode, name: branch.name }, path: pathOf(req) };
}

/** True for a count a loss summary can hold: a non-negative safe integer. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** `value` as the loss the user acknowledged, or null; throws on anything that is neither. */
function acknowledgedLossOf(value: unknown): LossSummary | null {
  if (value === null) return null;
  if (isRecord(value) && isCount(value.modified) && isCount(value.untracked) && typeof value.unreachableCommits === 'boolean') {
    return { modified: value.modified, untracked: value.untracked, unreachableCommits: value.unreachableCommits };
  }
  throw new Error('acknowledgedLoss must be null or { modified, untracked, unreachableCommits }');
}

/** `req` as a remove request; throws on a malformed path or acknowledgement. */
function removeRequestOf(req: unknown): RemoveRequest {
  const path = pathOf(req);
  if (!isRecord(req) || typeof req.acknowledgedUnscanned !== 'boolean') throw new Error('acknowledgedUnscanned must be a boolean');
  return { path, acknowledgedLoss: acknowledgedLossOf(req.acknowledgedLoss), acknowledgedUnscanned: req.acknowledgedUnscanned };
}

/** IPC handlers for worktree listing, sizes, remove, open and create. */
export const worktreeHandlers: { [C in WorktreeChannel]: Handler<C> } = {
  'git:worktrees-list': async (s, req) => listWorktrees(s.worktrees, projectOf(s, req)),
  'git:worktrees-branches': async (s, req) => listBranches(s.worktrees, projectOf(s, req)),
  'git:worktrees-size': async (s, req) => {
    const project = projectOf(s, req);
    return requestSize(s.worktrees, project, targetOf(req), ticketOf(req));
  },
  'git:worktrees-size-cancel': async (s, req) => ({ cancelled: s.worktrees.pool.cancel(ticketOf(req)) }),
  'git:worktrees-remove-preview': async (s, req) => {
    const project = projectOf(s, req);
    return previewRemove(s.worktrees, project, pathOf(req), ticketOf(req));
  },
  'git:worktrees-remove': async (s, req) => {
    const project = projectOf(s, req);
    return removeWorktree(s.worktrees, project, removeRequestOf(req));
  },
  'git:worktrees-open': async (s, req) => {
    const project = projectOf(s, req);
    return openWorktree(s.worktrees, project, pathOf(req));
  },
  'git:worktrees-create': async (s, req) => {
    const project = projectOf(s, req);
    return createWorktree(s.worktrees, project, createRequestOf(req, project.id));
  },
};
