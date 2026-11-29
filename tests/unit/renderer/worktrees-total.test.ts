import { describe, expect, it } from 'vitest';
import type { SizeSnapshot, WorktreeEntry } from '@shared/worktree-types';
import { resolveSize, SHARED_KEY, sortWorktrees, worktreeTotal, type SizeState } from '@renderer/worktree-total';

const snap = (bytes: number, over: Partial<SizeSnapshot> = {}): SizeSnapshot => ({ bytes, approximate: false, partial: false, countedAt: 1, ...over });
const entry = (path: string, over: Partial<WorktreeEntry> = {}): WorktreeEntry => ({
  path, name: path.split('/').pop() ?? path, head: 'abc', branch: 'b', isMain: false, isCurrent: false, isBare: false,
  locked: null, missing: false, busy: false, hasNestedWorktree: false, size: null, ...over,
});
const none = new Map<string, SizeState>();

describe('resolveSize', () => {
  it('uses the saved snapshot when nothing is requested', () => {
    expect(resolveSize(undefined, snap(5))).toEqual({ snapshot: snap(5), counting: false, failed: false });
  });
  it('a fresh result replaces the saved one', () => {
    expect(resolveSize({ status: 'done', snapshot: snap(9) }, snap(5)).snapshot?.bytes).toBe(9);
  });
  it('counting keeps the prior figure and flags counting', () => {
    expect(resolveSize({ status: 'counting', prior: snap(5) }, snap(5))).toEqual({ snapshot: snap(5), counting: true, failed: false });
  });
  it('failed flags failure and keeps the prior figure', () => {
    expect(resolveSize({ status: 'failed', reason: 'error', prior: snap(5) }, null)).toEqual({ snapshot: snap(5), counting: false, failed: true });
  });
});

describe('worktreeTotal', () => {
  it('sums worktrees plus shared and is exact when all are counted', () => {
    const entries = [entry('/a', { size: snap(100) }), entry('/b', { size: snap(50) })];
    expect(worktreeTotal(entries, snap(7), none)).toEqual({ bytes: 157, atLeast: false, approximate: false });
  });
  it('skips missing and bare entries', () => {
    const entries = [entry('/a', { size: snap(100) }), entry('/m', { missing: true, size: snap(900) }), entry('/r', { isBare: true, size: snap(800) })];
    expect(worktreeTotal(entries, snap(0), none)).toEqual({ bytes: 100, atLeast: false, approximate: false });
  });
  it('is at least when a part is partial', () => {
    expect(worktreeTotal([entry('/a', { size: snap(100, { partial: true }) })], snap(1), none).atLeast).toBe(true);
  });
  it('is at least when a part has no size yet', () => {
    expect(worktreeTotal([entry('/a')], snap(3), none)).toEqual({ bytes: 3, atLeast: true, approximate: false });
  });
  it('is at least while a part is counting, and uses the live state over the saved one', () => {
    const states = new Map<string, SizeState>([['/a', { status: 'counting', prior: snap(100) }], ['/b', { status: 'done', snapshot: snap(20) }]]);
    expect(worktreeTotal([entry('/a', { size: snap(100) }), entry('/b', { size: snap(1) })], snap(0), states)).toEqual({ bytes: 120, atLeast: true, approximate: false });
  });
  it('is at least when a part failed', () => {
    const states = new Map<string, SizeState>([['/a', { status: 'failed', reason: 'timeout', prior: snap(5) }]]);
    expect(worktreeTotal([entry('/a')], snap(1), states).atLeast).toBe(true);
  });
  it('reads the shared part from its own state key', () => {
    const states = new Map<string, SizeState>([[SHARED_KEY, { status: 'counting', prior: null }]]);
    expect(worktreeTotal([entry('/a', { size: snap(1) })], snap(2), states).atLeast).toBe(true);
    expect(worktreeTotal([entry('/a', { size: snap(1) })], snap(2), none).atLeast).toBe(false);
  });
});

describe('worktreeTotal approximate', () => {
  it('is approximate when a worktree part is approximate', () => {
    expect(worktreeTotal([entry('/a', { size: snap(1, { approximate: true }) })], snap(2), none).approximate).toBe(true);
  });
  it('is approximate when only the shared part is approximate', () => {
    expect(worktreeTotal([entry('/a', { size: snap(1) })], snap(2, { approximate: true }), none).approximate).toBe(true);
  });
  it('uses the live state over the saved snapshot', () => {
    const states = new Map<string, SizeState>([['/a', { status: 'done', snapshot: snap(1, { approximate: true }) }]]);
    expect(worktreeTotal([entry('/a', { size: snap(1) })], snap(2), states).approximate).toBe(true);
  });
  it('ignores the approximate flag of a missing worktree', () => {
    expect(worktreeTotal([entry('/m', { missing: true, size: snap(1, { approximate: true }) })], snap(2), none).approximate).toBe(false);
  });
  it('is not approximate when no part is', () => {
    expect(worktreeTotal([entry('/a', { size: snap(1) })], snap(2), none).approximate).toBe(false);
  });
});

describe('sortWorktrees', () => {
  const main = entry('/z-main', { isMain: true, size: snap(1) });
  const a = entry('/a', { size: snap(50) });
  const b = entry('/b', { size: snap(500) });
  const unknown = entry('/c');
  it('default: main first, then by path', () => {
    expect(sortWorktrees([b, unknown, main, a], 'default', none).map((e) => e.path)).toEqual(['/z-main', '/a', '/b', '/c']);
  });
  it('size: largest first, unknown last', () => {
    expect(sortWorktrees([unknown, a, main, b], 'size', none).map((e) => e.path)).toEqual(['/b', '/a', '/z-main', '/c']);
  });
  it('size: uses live states', () => {
    const states = new Map<string, SizeState>([['/a', { status: 'done', snapshot: snap(9_999) }]]);
    expect(sortWorktrees([b, a], 'size', states).map((e) => e.path)).toEqual(['/a', '/b']);
  });
  it('does not mutate the input', () => {
    const input = [b, a];
    sortWorktrees(input, 'size', none);
    expect(input).toEqual([b, a]);
  });
});
