import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { worktreeHandlers } from '@main/git/worktrees/handlers';
import type { Services } from '@main/services';
import type { IpcChannelName, IpcRequest, IpcResponse } from '@shared/ipc-contract';
import { stubGitEnv } from '../temp-repo';
import { addWorktree, fixture, type Fixture } from './fixture';

type WorktreeChannel = keyof typeof worktreeHandlers;

let f: Fixture;
let services: Services;
beforeEach(() => {
  stubGitEnv();
  f = fixture();
  services = { projects: f.projects, worktrees: f.deps } as unknown as Services;
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

/** Invokes one worktree handler the way the IPC wrapper does. */
function call<C extends WorktreeChannel & IpcChannelName>(channel: C, req: IpcRequest<C>): Promise<IpcResponse<C>> {
  return worktreeHandlers[channel](services, req);
}

/** Invokes a handler with a request that is deliberately malformed. */
function callRaw(channel: WorktreeChannel, req: unknown): Promise<unknown> {
  return (worktreeHandlers[channel] as (s: Services, r: unknown) => Promise<unknown>)(services, req);
}

const ALL: WorktreeChannel[] = [
  'git:worktrees-list', 'git:worktrees-branches', 'git:worktrees-size',
  'git:worktrees-remove-preview', 'git:worktrees-remove', 'git:worktrees-open', 'git:worktrees-create',
];

describe('worktree handlers', () => {
  it.each(ALL)('%s rejects an unknown project', async (channel) => {
    const req = { projectId: 424242, path: '/x', target: { kind: 'shared' }, ticket: 't', acknowledgedLoss: null, acknowledgedUnscanned: false, branch: { mode: 'new', name: 'b' } };
    await expect(callRaw(channel, req)).rejects.toThrow('no project 424242');
  });

  it.each(ALL)('%s rejects a request without a numeric project id', async (channel) => {
    f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw(channel, { projectId: '1' })).rejects.toThrow('projectId must be an integer');
    await expect(callRaw(channel, { projectId: 1.5 })).rejects.toThrow('projectId must be an integer');
    await expect(callRaw(channel, null)).rejects.toThrow('projectId must be an integer');
  });

  it('list passes the service result through', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const r = await call('git:worktrees-list', { projectId: p.id });
    expect(r.kind).toBe('ok');
  });

  it('branches passes the service result through', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await call('git:worktrees-branches', { projectId: p.id })).toEqual({ branches: [{ name: 'main', checkedOutAt: f.main }] });
  });

  it('size counts a listed worktree with the given ticket', async () => {
    addWorktree(f.main, join(f.base, 'a'), 'a');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const r = await call('git:worktrees-size', { projectId: p.id, target: { kind: 'worktree', path: join(f.base, 'a') }, ticket: 'tk' });
    expect(r.status).toBe('ok');
    expect(f.countCalls.map((c) => [c.data.root, c.ticket])).toEqual([[join(f.base, 'a'), 'tk']]);
  });

  it.each([
    [{ kind: 'worktree' }, 'path must be a string'],
    [{ kind: 'worktree', path: 5 }, 'path must be a string'],
    [{ kind: 'other' }, 'target must be'],
    [null, 'target must be'],
  ])('size rejects a malformed target %j', async (target, message) => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw('git:worktrees-size', { projectId: p.id, target, ticket: 't' })).rejects.toThrow(message);
    expect(f.countCalls).toEqual([]);
  });

  it('size rejects a missing or oversized ticket', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw('git:worktrees-size', { projectId: p.id, target: { kind: 'shared' } })).rejects.toThrow();
    await expect(callRaw('git:worktrees-size', { projectId: p.id, target: { kind: 'shared' }, ticket: 'x'.repeat(201) })).rejects.toThrow();
  });

  it('remove-preview and remove pass the path, ticket and acknowledgements through', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await call('git:worktrees-remove-preview', { projectId: p.id, path: wt, ticket: 'pv' })).toMatchObject({ loss: { untracked: 1 }, nested: [], scanComplete: true });
    expect(f.scan.calls.map((c) => c.ticket)).toEqual(['pv']);
    expect(await call('git:worktrees-remove', { projectId: p.id, path: wt, acknowledgedLoss: null, acknowledgedUnscanned: false })).toMatchObject({ kind: 'needs-confirm' });
    f.scan.complete = false;
    const loss = { modified: 0, untracked: 1, unreachableCommits: false };
    expect(await call('git:worktrees-remove', { projectId: p.id, path: wt, acknowledgedLoss: loss, acknowledgedUnscanned: false })).toEqual({ kind: 'needs-scan-confirm' });
    expect(await call('git:worktrees-remove', { projectId: p.id, path: wt, acknowledgedLoss: loss, acknowledgedUnscanned: true })).toEqual({ kind: 'removed', deletedProjectIds: [] });
  });

  it('rejects a malformed remove-preview ticket', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw('git:worktrees-remove-preview', { projectId: p.id, path: f.main })).rejects.toThrow('ticket must be a short string');
    await expect(callRaw('git:worktrees-remove-preview', { projectId: p.id, path: f.main, ticket: 'x'.repeat(201) })).rejects.toThrow('ticket must be a short string');
  });

  it.each([
    ['a missing acknowledgedLoss', { acknowledgedUnscanned: false }],
    ['the old boolean acknowledgement', { acknowledgedLoss: true, acknowledgedUnscanned: false }],
    ['a string', { acknowledgedLoss: 'all', acknowledgedUnscanned: false }],
    ['a negative count', { acknowledgedLoss: { modified: -1, untracked: 0, unreachableCommits: false }, acknowledgedUnscanned: false }],
    ['a fractional count', { acknowledgedLoss: { modified: 0.5, untracked: 0, unreachableCommits: false }, acknowledgedUnscanned: false }],
    ['an unsafe integer', { acknowledgedLoss: { modified: 2 ** 53, untracked: 0, unreachableCommits: false }, acknowledgedUnscanned: false }],
    ['a string count', { acknowledgedLoss: { modified: '1', untracked: 0, unreachableCommits: false }, acknowledgedUnscanned: false }],
    ['a missing untracked count', { acknowledgedLoss: { modified: 1, unreachableCommits: false }, acknowledgedUnscanned: false }],
    ['a non-boolean unreachableCommits', { acknowledgedLoss: { modified: 0, untracked: 0, unreachableCommits: 1 }, acknowledgedUnscanned: false }],
    ['a missing acknowledgedUnscanned', { acknowledgedLoss: null }],
    ['a truthy non-boolean acknowledgedUnscanned', { acknowledgedLoss: null, acknowledgedUnscanned: 'yes' }],
  ])('remove rejects %s and runs no git remove', async (_label, extra) => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw('git:worktrees-remove', { projectId: p.id, path: wt, ...extra })).rejects.toThrow(/acknowledged(Loss|Unscanned)/);
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });

  it('remove rejects a missing path', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await expect(callRaw('git:worktrees-remove', { projectId: p.id, acknowledgedLoss: null, acknowledgedUnscanned: false })).rejects.toThrow('path must be a string');
  });

  it('open passes the path through', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await call('git:worktrees-open', { projectId: p.id, path: wt })).toMatchObject({ kind: 'opened', created: true });
  });

  it('create passes a well-formed request through and rejects a malformed one', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const path = join(f.base, 'nw');
    expect(await call('git:worktrees-create', { projectId: p.id, branch: { mode: 'new', name: 'nw' }, path })).toEqual({ kind: 'created', path });
    expect(await call('git:worktrees-create', { projectId: p.id, branch: { mode: 'new', name: '-x' }, path: join(f.base, 'q') })).toEqual({ kind: 'invalid', reason: 'leading-dash' });
    await expect(callRaw('git:worktrees-create', { projectId: p.id, branch: { mode: 'other', name: 'x' }, path })).rejects.toThrow('branch must be');
    await expect(callRaw('git:worktrees-create', { projectId: p.id, branch: { mode: 'new', name: 5 }, path })).rejects.toThrow('branch must be');
    await expect(callRaw('git:worktrees-create', { projectId: p.id, branch: { mode: 'new', name: 'x' } })).rejects.toThrow('path must be a string');
  });

  it('size-cancel passes the ticket to the pool and returns its count', async () => {
    const cancel = vi.fn(() => 3);
    services = { projects: f.projects, worktrees: { ...f.deps, pool: { ...f.deps.pool, cancel } } } as unknown as Services;
    expect(await call('git:worktrees-size-cancel', { ticket: 'tk' })).toEqual({ cancelled: 3 });
    expect(cancel).toHaveBeenCalledWith('tk');
    await expect(callRaw('git:worktrees-size-cancel', { ticket: 1 })).rejects.toThrow();
  });
});
