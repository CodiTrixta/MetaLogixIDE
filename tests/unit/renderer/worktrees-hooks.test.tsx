// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SizeResult, SizeSnapshot, WorktreeEntry, WorktreeListResult } from '@shared/worktree-types';
import { WORKTREES_COPY } from '@renderer/worktrees-copy';
import { SHARED_KEY } from '@renderer/worktree-total';

const invoke = vi.fn();
vi.mock('@renderer/api', () => ({ api: { invoke: (...a: unknown[]) => invoke(...a), on: () => () => {} } }));

import { useWorktrees } from '@renderer/hooks/useWorktrees';
import { useWorktreeSizes } from '@renderer/hooks/useWorktreeSizes';
import { useWorktreeFreeBranches } from '@renderer/hooks/useWorktreeFreeBranches';

const NOW = 1_800_000_000_000;
const snap = (bytes: number, over: Partial<SizeSnapshot> = {}): SizeSnapshot => ({ bytes, approximate: false, partial: false, countedAt: NOW - 60_000, ...over });
const entry = (path: string, over: Partial<WorktreeEntry> = {}): WorktreeEntry => ({
  path, name: path.slice(1), head: 'abc1234', branch: 'b', isMain: false, isCurrent: false, isBare: false,
  locked: null, missing: false, busy: false, hasNestedWorktree: false, size: snap(1), ...over,
});
const okList = (worktrees: WorktreeEntry[], shared: SizeSnapshot | null = snap(1)): Extract<WorktreeListResult, { kind: 'ok' }> => ({
  kind: 'ok', worktrees, shared: { path: '/repo/.git', size: shared }, defaultParent: '/repo/.worktrees', hasCommits: true, head: { branch: 'main', sha: 'abc' },
});
const sizeCalls = () => invoke.mock.calls.filter((c) => c[0] === 'git:worktrees-size').map((c) => c[1] as { projectId: number; target: { kind: string; path?: string }; ticket: string });
const cancelCalls = () => invoke.mock.calls.filter((c) => c[0] === 'git:worktrees-size-cancel').map((c) => c[1] as { ticket: string });
const okSize = (bytes: number): SizeResult => ({ status: 'ok', ...snap(bytes, { countedAt: NOW }) });

beforeEach(() => { invoke.mockReset(); vi.useRealTimers(); });

describe('useWorktrees', () => {
  it('asks for nothing while collapsed', () => {
    renderHook(() => useWorktrees(1, false));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('lists on show and exposes the data', async () => {
    const data = okList([entry('/a')]);
    invoke.mockResolvedValue(data);
    const { result } = renderHook(() => useWorktrees(1, true));
    expect(result.current.view).toEqual({ kind: 'loading' });
    await waitFor(() => expect(result.current.view).toEqual({ kind: 'ok', data }));
    expect(invoke).toHaveBeenCalledWith('git:worktrees-list', { projectId: 1 });
  });

  it('lists again on project change and drops the previous project answer', async () => {
    let resolveOne: (v: unknown) => void = () => {};
    const two = okList([entry('/two')]);
    invoke.mockImplementation((_c: string, req: { projectId: number }) =>
      req.projectId === 1 ? new Promise((r) => { resolveOne = r; }) : Promise.resolve(two));
    const { result, rerender } = renderHook(({ id }) => useWorktrees(id, true), { initialProps: { id: 1 } });
    rerender({ id: 2 });
    await waitFor(() => expect(result.current.view).toEqual({ kind: 'ok', data: two }));
    await act(async () => { resolveOne(okList([entry('/one')])); });
    expect(result.current.view).toEqual({ kind: 'ok', data: two });
  });

  it('shows no stale data from the previous project while the new one loads', async () => {
    invoke.mockImplementation((_c: string, req: { projectId: number }) =>
      req.projectId === 1 ? Promise.resolve(okList([entry('/one')])) : new Promise(() => {}));
    const { result, rerender } = renderHook(({ id }) => useWorktrees(id, true), { initialProps: { id: 1 } });
    await waitFor(() => expect(result.current.view.kind).toBe('ok'));
    rerender({ id: 2 });
    expect(result.current.view).toEqual({ kind: 'loading' });
  });

  it('refresh lists again and returns the new data', async () => {
    invoke.mockResolvedValueOnce(okList([entry('/a')]));
    const { result } = renderHook(() => useWorktrees(1, true));
    await waitFor(() => expect(result.current.view.kind).toBe('ok'));
    const next = okList([entry('/a'), entry('/b')]);
    invoke.mockResolvedValueOnce(next);
    let returned: unknown;
    await act(async () => { returned = await result.current.refresh(); });
    expect(returned).toEqual(next);
    expect(result.current.view).toEqual({ kind: 'ok', data: next });
  });

  it('the older of two overlapping refreshes never overwrites the newer', async () => {
    invoke.mockResolvedValueOnce(okList([entry('/a')]));
    const { result } = renderHook(() => useWorktrees(1, true));
    await waitFor(() => expect(result.current.view.kind).toBe('ok'));
    let slow: (v: unknown) => void = () => {};
    const fresh = okList([entry('/fresh')]);
    invoke.mockImplementationOnce(() => new Promise((r) => { slow = r; }));
    invoke.mockResolvedValueOnce(fresh);
    await act(async () => { void result.current.refresh(); await result.current.refresh(); });
    await act(async () => { slow(okList([entry('/old')])); });
    expect(result.current.view).toEqual({ kind: 'ok', data: fresh });
  });

  it.each([
    [{ kind: 'not-repo' }, { kind: 'hidden' }],
    [{ kind: 'submodule' }, { kind: 'message', text: WORKTREES_COPY.submodule }],
    [{ kind: 'git-missing' }, { kind: 'message', text: WORKTREES_COPY.gitMissing }],
    [{ kind: 'git-too-old' }, { kind: 'message', text: WORKTREES_COPY.gitTooOld }],
    [{}, { kind: 'hidden' }],
    [undefined, { kind: 'hidden' }],
  ])('maps %j to %j', async (answer, view) => {
    invoke.mockResolvedValue(answer);
    const { result } = renderHook(() => useWorktrees(1, true));
    await waitFor(() => expect(result.current.view.kind).not.toBe('loading'));
    expect(result.current.view).toEqual(view);
  });

  it('a failed request is an error view, not an empty or hidden list', async () => {
    invoke.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useWorktrees(1, true));
    await waitFor(() => expect(result.current.view.kind).not.toBe('loading'));
    expect(result.current.view).toEqual({ kind: 'error' });
  });

  it('a later successful refresh replaces the error view', async () => {
    invoke.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(okList([entry('/a')]));
    const { result } = renderHook(() => useWorktrees(1, true));
    await waitFor(() => expect(result.current.view.kind).toBe('error'));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.view.kind).toBe('ok');
  });
});

describe('useWorktreeSizes', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

  it('requests nothing while collapsed', async () => {
    renderHook(() => useWorktreeSizes(1, false, okList([entry('/a', { size: null })])));
    await flush();
    expect(sizeCalls()).toEqual([]);
  });

  it('on show asks only for missing, partial and stale snapshots', async () => {
    invoke.mockResolvedValue(okSize(5));
    const data = okList([
      entry('/fresh', { size: snap(1) }),
      entry('/none', { size: null }),
      entry('/partial', { size: snap(1, { partial: true }) }),
      entry('/old', { size: snap(1, { countedAt: NOW - 10 * 60_000 - 1 }) }),
      entry('/edge', { size: snap(1, { countedAt: NOW - 10 * 60_000 }) }),
    ], snap(1));
    renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(sizeCalls().map((c) => c.target.path).sort()).toEqual(['/none', '/old', '/partial']);
  });

  it('counts the shared data when its snapshot is stale', async () => {
    invoke.mockResolvedValue(okSize(5));
    renderHook(() => useWorktreeSizes(1, true, okList([entry('/a')], null)));
    await flush();
    expect(sizeCalls().map((c) => c.target)).toEqual([{ kind: 'shared' }]);
  });

  it('never asks for missing or bare entries', async () => {
    invoke.mockResolvedValue(okSize(5));
    const data = okList([entry('/m', { missing: true, size: null }), entry('/r', { isBare: true, size: null })]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    act(() => result.current.requestAll(data));
    await flush();
    expect(sizeCalls().filter((c) => c.target.kind === 'worktree')).toEqual([]);
  });

  it('requestAll recounts every worktree and the shared data, under one ticket', async () => {
    invoke.mockResolvedValue(okSize(5));
    const data = okList([entry('/a'), entry('/b')]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(sizeCalls()).toEqual([]);
    act(() => result.current.requestAll(data));
    await flush();
    const calls = sizeCalls();
    expect(calls.map((c) => c.target.kind === 'shared' ? 'shared' : c.target.path).sort()).toEqual(['/a', '/b', 'shared']);
    expect(new Set(calls.map((c) => c.ticket)).size).toBe(1);
    expect(calls.every((c) => c.projectId === 1)).toBe(true);
  });

  it('shows counting while a count runs, then the result', async () => {
    let finish: (v: unknown) => void = () => {};
    invoke.mockImplementation(() => new Promise((r) => { finish = r; }));
    const data = okList([entry('/a', { size: null })], snap(1));
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(result.current.states.get('/a')).toEqual({ status: 'counting', prior: null });
    await act(async () => { finish(okSize(77)); });
    expect(result.current.states.get('/a')).toEqual({ status: 'done', snapshot: expect.objectContaining({ bytes: 77 }) });
  });

  it('keeps the saved figure as prior while recounting', async () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const data = okList([entry('/a', { size: snap(9, { partial: true }) })]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(result.current.states.get('/a')).toEqual({ status: 'counting', prior: snap(9, { partial: true }) });
  });

  it('maps partial, failed and rejected answers', async () => {
    const answers: Record<string, unknown> = {
      '/p': { status: 'partial', ...snap(3, { partial: true, countedAt: NOW }) },
      '/f': { status: 'failed', reason: 'timeout' },
    };
    invoke.mockImplementation((_c: string, req: { target: { path?: string } }) =>
      req.target.path === '/x' ? Promise.reject(new Error('x')) : Promise.resolve(answers[req.target.path ?? ''] ?? okSize(1)));
    const data = okList([entry('/p', { size: null }), entry('/f', { size: null }), entry('/x', { size: null })]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(result.current.states.get('/p')).toEqual({ status: 'done', snapshot: expect.objectContaining({ bytes: 3, partial: true }) });
    expect(result.current.states.get('/f')).toEqual({ status: 'failed', reason: 'timeout', prior: null });
    expect(result.current.states.get('/x')).toEqual({ status: 'failed', reason: 'error', prior: null });
  });

  it('a cancelled answer leaves no result and no failure', async () => {
    invoke.mockResolvedValue({ status: 'cancelled' });
    const { result } = renderHook(() => useWorktreeSizes(1, true, okList([entry('/a', { size: null })])));
    await flush();
    expect(result.current.states.get('/a')).toBeUndefined();
  });

  it('retry recounts one target', async () => {
    invoke.mockResolvedValue(okSize(5));
    const data = okList([entry('/a'), entry('/b')]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    act(() => result.current.retry({ kind: 'worktree', path: '/b' }));
    await flush();
    expect(sizeCalls().map((c) => c.target.path)).toEqual(['/b']);
  });

  it('cancels the ticket on collapse and drops late results', async () => {
    let finish: (v: unknown) => void = () => {};
    invoke.mockImplementation((c: string) => c === 'git:worktrees-size' ? new Promise((r) => { finish = r; }) : Promise.resolve({ cancelled: 1 }));
    const data = okList([entry('/a', { size: null })], snap(1));
    const { result, rerender } = renderHook(({ on }) => useWorktreeSizes(1, on, data), { initialProps: { on: true } });
    await flush();
    const ticket = sizeCalls()[0]?.ticket;
    rerender({ on: false });
    expect(cancelCalls()).toEqual([{ ticket }]);
    await act(async () => { finish(okSize(99)); });
    expect(result.current.states.size).toBe(0);
  });

  it('cancels on unmount', async () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const { unmount } = renderHook(() => useWorktreeSizes(1, true, okList([entry('/a', { size: null })])));
    await flush();
    const ticket = sizeCalls()[0]?.ticket;
    unmount();
    expect(cancelCalls()).toEqual([{ ticket }]);
  });

  it('cancels on project change and starts a new ticket for the new project', async () => {
    invoke.mockImplementation((c: string) => c === 'git:worktrees-size' ? new Promise(() => {}) : Promise.resolve({ cancelled: 1 }));
    const one = okList([entry('/a', { size: null })], snap(1));
    const two = okList([entry('/b', { size: null })], snap(1));
    const { rerender } = renderHook(({ id, d }) => useWorktreeSizes(id, true, d), { initialProps: { id: 1, d: one as ReturnType<typeof okList> | null } });
    await flush();
    const first = sizeCalls()[0]?.ticket;
    rerender({ id: 2, d: null });
    rerender({ id: 2, d: two });
    await flush();
    expect(cancelCalls()).toEqual([{ ticket: first }]);
    const last = sizeCalls().at(-1);
    expect(last?.projectId).toBe(2);
    expect(last?.ticket).not.toBe(first);
  });

  it('does not recount when the list refreshes, and sets no timer', async () => {
    invoke.mockResolvedValue(okSize(5));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const first = okList([entry('/a', { size: null })]);
    const { rerender } = renderHook(({ d }) => useWorktreeSizes(1, true, d), { initialProps: { d: first } });
    await flush();
    const before = sizeCalls().length;
    rerender({ d: okList([entry('/a', { size: null }), entry('/n', { size: null })]) });
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60_000); });
    expect(sizeCalls().length).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Refresh after a finished count keeps the old figure as prior while recounting', async () => {
    invoke.mockResolvedValueOnce(okSize(5));
    const data = okList([entry('/a', { size: null })]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(result.current.states.get('/a')).toEqual({ status: 'done', snapshot: expect.objectContaining({ bytes: 5 }) });
    invoke.mockImplementation(() => new Promise(() => {}));
    act(() => result.current.requestAll(data));
    expect(result.current.states.get('/a')).toEqual({ status: 'counting', prior: expect.objectContaining({ bytes: 5 }) });
  });

  it('Retry after a failed count keeps the old figure as prior', async () => {
    invoke.mockResolvedValueOnce({ status: 'failed', reason: 'timeout' });
    const data = okList([entry('/a', { size: snap(9, { partial: true }) })]);
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    expect(result.current.states.get('/a')).toEqual({ status: 'failed', reason: 'timeout', prior: snap(9, { partial: true }) });
    invoke.mockImplementation(() => new Promise(() => {}));
    act(() => result.current.retry({ kind: 'worktree', path: '/a' }));
    expect(result.current.states.get('/a')).toEqual({ status: 'counting', prior: snap(9, { partial: true }) });
  });

  it('Retry of the shared row uses the saved shared figure as prior', async () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const data = okList([], snap(7));
    const { result } = renderHook(() => useWorktreeSizes(1, true, data));
    await flush();
    act(() => result.current.retry({ kind: 'shared' }));
    expect(sizeCalls().at(-1)?.target).toEqual({ kind: 'shared' });
    expect(result.current.states.get(SHARED_KEY)).toEqual({ status: 'counting', prior: snap(7) });
  });

  it('Retry of an unknown worktree has no prior', async () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useWorktreeSizes(1, true, okList([])));
    await flush();
    act(() => result.current.retry({ kind: 'worktree', path: '/gone' }));
    expect(result.current.states.get('/gone')).toEqual({ status: 'counting', prior: null });
  });

  it('a request with no session (collapsed) sends nothing and sets no state', async () => {
    const data = okList([entry('/a', { size: null })]);
    const { result } = renderHook(() => useWorktreeSizes(1, false, data));
    await flush();
    act(() => { result.current.requestAll(data); result.current.retry({ kind: 'shared' }); });
    await flush();
    expect(sizeCalls()).toEqual([]);
    expect(result.current.states.size).toBe(0);
  });
});

describe('useWorktreeFreeBranches', () => {
  it('keeps only branches not checked out anywhere', async () => {
    invoke.mockResolvedValue({ branches: [{ name: 'a', checkedOutAt: null }, { name: 'b', checkedOutAt: '/x' }] });
    const { result } = renderHook(() => useWorktreeFreeBranches(1));
    await waitFor(() => expect(result.current).toEqual([{ name: 'a', checkedOutAt: null }]));
  });

  it('a rejected request gives an empty list', async () => {
    invoke.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useWorktreeFreeBranches(1));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('git:worktrees-branches', { projectId: 1 }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
  });

  it('a rejection after unmount is ignored', async () => {
    let reject: (e: Error) => void = () => {};
    invoke.mockImplementation(() => new Promise((_r, rj) => { reject = rj; }));
    const { unmount } = renderHook(() => useWorktreeFreeBranches(1));
    unmount();
    await act(async () => { reject(new Error('late')); });
  });

  it('a reply without a branches array gives an empty list', async () => {
    invoke.mockResolvedValue({});
    const { result } = renderHook(() => useWorktreeFreeBranches(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
  });
});
