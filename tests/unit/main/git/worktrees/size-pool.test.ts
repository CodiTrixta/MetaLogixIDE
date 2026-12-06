import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { SizePool, type SizeJobData, type SizeRequest, type WorkerLike } from '@main/git/worktrees/size-pool';
import type { SizeRowKey } from '@main/repos/worktree-sizes-repo';
import type { SizeSnapshot } from '@shared/worktree-types';

class FakeWorker extends EventEmitter implements WorkerLike {
  terminated = false;
  constructor(readonly data: SizeJobData) { super(); }
  terminate = vi.fn(async () => { this.terminated = true; return 1; });
  progress(bytes: number, approximate = false): void { this.emit('message', { type: 'progress', bytes, approximate }); }
  nested(path: unknown): void { this.emit('message', { type: 'nested', path }); }
  done(bytes: number, approximate = false): void { this.emit('message', { type: 'done', bytes, approximate }); this.emit('exit', 0); }
}

const NOW = 1_800_000_000_000;
let workers: FakeWorker[];
let saved: Array<{ key: SizeRowKey; snap: SizeSnapshot }>;

function pool(over: Partial<ConstructorParameters<typeof SizePool>[0]> = {}): SizePool {
  return new SizePool({
    createWorker: (data) => { const w = new FakeWorker(data); workers.push(w); return w; },
    repo: { upsert: (key, snap) => { saved.push({ key, snap }); } },
    now: () => NOW,
    ...over,
  });
}

function req(path: string, ticket = 't1'): SizeRequest {
  return { key: { path, commonDir: '/r/.git', kind: 'worktree' }, data: { root: path, exclude: [], platform: 'linux' }, ticket };
}

beforeEach(() => { workers = []; saved = []; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('SizePool', () => {
  it('resolves ok with the worker result and saves it', async () => {
    const p = pool();
    const result = p.count(req('/r/a'));
    expect(workers[0]!.data).toEqual({ root: '/r/a', exclude: [], platform: 'linux' });
    workers[0]!.done(4096, true);
    expect(await result).toEqual({ status: 'ok', bytes: 4096, approximate: true, partial: false, countedAt: NOW });
    expect(saved).toEqual([{ key: { path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap: { bytes: 4096, approximate: true, partial: false, countedAt: NOW } }]);
  });

  it('runs at most two workers and starts a queued job when one finishes', async () => {
    const p = pool();
    const results = [p.count(req('/r/a')), p.count(req('/r/b')), p.count(req('/r/c'))];
    expect(workers.map((w) => w.data.root)).toEqual(['/r/a', '/r/b']);
    workers[0]!.done(1);
    await results[0];
    expect(workers.map((w) => w.data.root)).toEqual(['/r/a', '/r/b', '/r/c']);
    workers[1]!.done(2);
    workers[2]!.done(3);
    expect((await Promise.all(results)).map((r) => r.status)).toEqual(['ok', 'ok', 'ok']);
  });

  it('queues up to 64 and answers failed:busy beyond that, without a worker', async () => {
    const p = pool();
    for (let i = 0; i < 2 + 64; i++) void p.count(req(`/r/${i}`));
    const over = await p.count(req('/r/overflow'));
    expect(over).toEqual({ status: 'failed', reason: 'busy' });
    expect(workers).toHaveLength(2);
  });

  it('joins a second request for the same target to the running job', async () => {
    const p = pool();
    const a = p.count(req('/r/a', 't1'));
    const b = p.count(req('/r/a', 't2'));
    expect(workers).toHaveLength(1);
    workers[0]!.done(10);
    expect((await a).status).toBe('ok');
    expect(await b).toEqual(await a);
    expect(saved).toHaveLength(1);
  });

  it('joins a request for a queued target instead of queueing it twice', async () => {
    const p = pool();
    void p.count(req('/r/a')); void p.count(req('/r/b'));
    const c1 = p.count(req('/r/c', 't1'));
    const c2 = p.count(req('/r/c', 't2'));
    workers[0]!.done(1); await Promise.resolve();
    workers[1]!.done(1); await Promise.resolve();
    expect(workers.filter((w) => w.data.root === '/r/c')).toHaveLength(1);
    workers[2]!.done(5);
    expect([(await c1).status, (await c2).status]).toEqual(['ok', 'ok']);
  });

  it('stops at 60 s with the last progress as a partial figure, and saves it', async () => {
    const p = pool();
    const r = p.count(req('/r/a'));
    workers[0]!.progress(1000);
    workers[0]!.progress(2500, true);
    vi.advanceTimersByTime(59_999);
    expect(workers[0]!.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await r).toEqual({ status: 'partial', bytes: 2500, approximate: true, partial: true, countedAt: NOW });
    expect(workers[0]!.terminated).toBe(true);
    expect(saved[0]!.snap).toEqual({ bytes: 2500, approximate: true, partial: true, countedAt: NOW });
  });

  it('gives failed:timeout at 60 s when nothing was counted, and saves nothing', async () => {
    const p = pool();
    const r = p.count(req('/r/a'));
    vi.advanceTimersByTime(60_000);
    expect(await r).toEqual({ status: 'failed', reason: 'timeout' });
    expect(saved).toEqual([]);
  });

  it('honours an injected time limit', async () => {
    const p = pool({ timeoutMs: 1000 });
    const r = p.count(req('/r/a'));
    vi.advanceTimersByTime(1000);
    expect(await r).toEqual({ status: 'failed', reason: 'timeout' });
  });

  it('frees the slot after a timeout so the queue moves', async () => {
    const p = pool();
    void p.count(req('/r/a')); void p.count(req('/r/b'));
    void p.count(req('/r/c'));
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(workers.map((w) => w.data.root)).toContain('/r/c');
  });

  it('gives failed:error on a worker error, and on an exit with no result', async () => {
    const p = pool();
    const a = p.count(req('/r/a'));
    const b = p.count(req('/r/b'));
    workers[0]!.emit('error', new Error('boom'));
    workers[1]!.emit('exit', 1);
    expect(await a).toEqual({ status: 'failed', reason: 'error' });
    expect(await b).toEqual({ status: 'failed', reason: 'error' });
    expect(saved).toEqual([]);
  });

  it('gives failed:error when the worker cannot be created, and keeps serving', async () => {
    let fail = true;
    const p = pool({ createWorker: (data) => { if (fail) throw new Error('no worker'); const w = new FakeWorker(data); workers.push(w); return w; } });
    expect(await p.count(req('/r/a'))).toEqual({ status: 'failed', reason: 'error' });
    fail = false;
    const r = p.count(req('/r/b'));
    workers[0]!.done(1);
    expect((await r).status).toBe('ok');
  });

  it('ignores malformed worker messages', async () => {
    const p = pool();
    const r = p.count(req('/r/a'));
    workers[0]!.emit('message', { type: 'progress', bytes: 'lots' });
    workers[0]!.emit('message', null);
    workers[0]!.emit('message', { type: 'done', bytes: -1, approximate: false });
    vi.advanceTimersByTime(60_000);
    expect(await r).toEqual({ status: 'failed', reason: 'timeout' });
  });

  it('still answers ok when saving the result fails', async () => {
    const p = pool({ repo: { upsert: () => { throw new Error('disk full'); } } });
    const r = p.count(req('/r/a'));
    workers[0]!.done(7);
    expect((await r).status).toBe('ok');
  });

  it('cancel by ticket terminates a job only that ticket holds and resolves it cancelled', async () => {
    const p = pool();
    const a = p.count(req('/r/a', 'mine'));
    expect(p.cancel('mine')).toBe(1);
    expect(await a).toEqual({ status: 'cancelled' });
    expect(workers[0]!.terminated).toBe(true);
    workers[0]!.done(5);
    expect(saved).toEqual([]);
  });

  it('cancel keeps a job another ticket still waits for', async () => {
    const p = pool();
    const mine = p.count(req('/r/a', 'mine'));
    const theirs = p.count(req('/r/a', 'theirs'));
    expect(p.cancel('mine')).toBe(1);
    expect(await mine).toEqual({ status: 'cancelled' });
    expect(workers[0]!.terminated).toBe(false);
    workers[0]!.done(9);
    expect((await theirs).status).toBe('ok');
  });

  it('cancel drops queued jobs of the ticket and frees running slots for others', async () => {
    const p = pool();
    void p.count(req('/r/a', 'mine'));
    void p.count(req('/r/b', 'mine'));
    const queuedMine = p.count(req('/r/c', 'mine'));
    const queuedTheirs = p.count(req('/r/d', 'theirs'));
    expect(p.cancel('mine')).toBe(3);
    expect(await queuedMine).toEqual({ status: 'cancelled' });
    expect(workers.map((w) => w.data.root)).toEqual(['/r/a', '/r/b', '/r/d']);
    workers[2]!.done(1);
    expect((await queuedTheirs).status).toBe('ok');
  });

  it('cancel of an unknown ticket cancels nothing', () => {
    const p = pool();
    void p.count(req('/r/a', 'x'));
    expect(p.cancel('nobody')).toBe(0);
    expect(workers[0]!.terminated).toBe(false);
  });

  it('a cancelled timer does not fire later', async () => {
    const p = pool();
    void p.count(req('/r/a', 'x'));
    p.cancel('x');
    const later = p.count(req('/r/a', 'y'));
    workers[1]!.progress(10);
    vi.advanceTimersByTime(30_000);
    workers[1]!.done(20);
    expect((await later).status).toBe('ok');
  });
});

describe('SizePool.scan', () => {
  it('resolves complete with every nested repository the walk reported, once each, and saves the size', async () => {
    const p = pool();
    const r = p.scan(req('/r/a'));
    workers[0]!.nested('/r/a/clone');
    workers[0]!.nested('/r/a/ign/c2');
    workers[0]!.nested('/r/a/clone');
    workers[0]!.done(10);
    expect(await r).toEqual({ complete: true, nested: ['/r/a/clone', '/r/a/ign/c2'] });
    expect(saved.map((s) => s.snap.bytes)).toEqual([10]);
  });

  it('is incomplete at the time limit and keeps what it found so far', async () => {
    const p = pool();
    const r = p.scan(req('/r/a'));
    workers[0]!.progress(5);
    workers[0]!.nested('/r/a/clone');
    vi.advanceTimersByTime(60_000);
    expect(await r).toEqual({ complete: false, nested: ['/r/a/clone'] });
  });

  it('joins a running count of the same folder and sees what it found before joining', async () => {
    const p = pool();
    const count = p.count(req('/r/a', 'size'));
    workers[0]!.nested('/r/a/clone');
    const scan = p.scan(req('/r/a', 'scan'));
    workers[0]!.done(3);
    expect(workers).toHaveLength(1);
    expect(await scan).toEqual({ complete: true, nested: ['/r/a/clone'] });
    expect((await count).status).toBe('ok');
  });

  it.each([
    ['cancelled by its ticket', (p: SizePool) => { p.cancel('t1'); }],
    ['the worker fails', () => { workers[0]!.emit('error', new Error('boom')); }],
    ['the worker exits without a result', () => { workers[0]!.emit('exit', 1); }],
  ] as const)('is incomplete when %s', async (_label, end) => {
    const p = pool();
    const r = p.scan(req('/r/a'));
    end(p);
    expect(await r).toEqual({ complete: false, nested: [] });
  });

  it('is incomplete when the queue is full', async () => {
    const p = pool();
    for (let i = 0; i < 2 + 64; i++) void p.count(req(`/r/${i}`));
    expect(await p.scan(req('/r/over'))).toEqual({ complete: false, nested: [] });
  });

  it('starts ahead of size counts that were already waiting, scans first-come among themselves', async () => {
    const p = pool();
    void p.count(req('/r/a')); void p.count(req('/r/b'));
    void p.count(req('/r/c')); void p.count(req('/r/d'));
    void p.scan(req('/r/s1')); void p.scan(req('/r/s2'));
    workers[0]!.done(1); await Promise.resolve();
    workers[1]!.done(1); await Promise.resolve();
    expect(workers.map((w) => w.data.root)).toEqual(['/r/a', '/r/b', '/r/s1', '/r/s2']);
    workers[2]!.done(1); await Promise.resolve();
    expect(workers.map((w) => w.data.root).at(-1)).toBe('/r/c');
  });

  it('moves a waiting count of the same folder to the front when a scan joins it', async () => {
    const p = pool();
    void p.count(req('/r/a')); void p.count(req('/r/b'));
    void p.count(req('/r/c')); const d = p.count(req('/r/d', 'size'));
    const scan = p.scan(req('/r/d', 'scan'));
    workers[0]!.done(1); await Promise.resolve();
    expect(workers.map((w) => w.data.root)).toEqual(['/r/a', '/r/b', '/r/d']);
    workers[2]!.done(7);
    expect(await scan).toEqual({ complete: true, nested: [] });
    expect((await d).status).toBe('ok');
  });

  it('ignores a nested message whose path is not a string', async () => {
    const p = pool();
    const r = p.scan(req('/r/a'));
    workers[0]!.nested(42);
    workers[0]!.nested(null);
    workers[0]!.done(1);
    expect(await r).toEqual({ complete: true, nested: [] });
  });
});
