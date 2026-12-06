/**
 * Runs worktree size counts in worker threads, at most two at once with up to 64 waiting. A request
 * for a target already running or waiting joins that job instead of starting another. Each job is
 * stopped at its time limit (60 s by default) and answers with the last progress as a partial figure,
 * or a timeout when nothing was counted. Requests carry a ticket so a closed panel can cancel all of
 * its requests at once; a job is terminated only when no other ticket still waits for it. Completed
 * and partial figures are saved through the injected repository. The same walk reports nested
 * repositories, so `scan` (the remove dialog's search) shares a count's job, limit and cancel rules;
 * a scan waits ahead of every size count, and a waiting count it joins moves ahead with it.
 */
import log from 'electron-log/main';
import type { SizeRowKey, WorktreeSizesRepo } from '@main/repos/worktree-sizes-repo';
import type { SizeResult } from '@shared/worktree-types';

/** What the worker needs to count one folder. `exclude`: absolute paths of nested worktrees. */
export interface SizeJobData { root: string; exclude: string[]; platform: NodeJS.Platform }

/** The part of `worker_threads.Worker` the pool uses. */
export interface WorkerLike {
  on(event: 'message', fn: (message: unknown) => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
  on(event: 'exit', fn: (code: number) => void): unknown;
  terminate(): Promise<number>;
}

/** One size request: the row it saves to, what to count, and the ticket that owns it. */
export interface SizeRequest { key: SizeRowKey; data: SizeJobData; ticket: string }

/** What the pool is built from: the worker factory, the repository figures are saved to, the clock, and the time limit (60 s when omitted). */
export interface SizePoolDeps {
  createWorker(data: SizeJobData): WorkerLike;
  repo: Pick<WorktreeSizesRepo, 'upsert'>;
  now(): number;
  timeoutMs?: number;
}

/** What the remove search found under a folder; `complete` is false unless the walk finished. */
export interface ScanResult { complete: boolean; nested: string[] }

/** How a job ended: its size result and the nested repositories its walk reported. */
interface Outcome { size: SizeResult; nested: string[] }

interface Waiter { ticket: string; resolve(outcome: Outcome): void }

interface Job {
  request: SizeRequest;
  waiters: Waiter[];
  worker: WorkerLike | null;
  timer: ReturnType<typeof setTimeout> | null;
  last: { bytes: number; approximate: boolean };
  nested: Set<string>;
  settled: boolean;
  urgent: boolean;
}

type WorkerMessage = { type: 'progress' | 'done'; bytes: number; approximate: boolean } | { type: 'nested'; path: string };

const MAX_RUNNING = 2;
const MAX_QUEUED = 64;
const DEFAULT_TIMEOUT_MS = 60_000;

/** Narrows a worker message; anything malformed is ignored by the caller. */
function asWorkerMessage(m: unknown): WorkerMessage | null {
  if (typeof m !== 'object' || m === null) return null;
  const { type, bytes, approximate, path } = m as Record<string, unknown>;
  if (type === 'nested') return typeof path === 'string' ? { type, path } : null;
  if (type !== 'progress' && type !== 'done') return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || typeof approximate !== 'boolean') return null;
  return { type, bytes, approximate };
}

/** Schedules size counts over worker threads; one instance per app. */
export class SizePool {
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Job[] = [];
  private running = 0;

  constructor(private readonly deps: SizePoolDeps) {}

  /** Counts `request`'s target, joining an existing job for the same path. Never rejects. */
  async count(request: SizeRequest): Promise<SizeResult> {
    return (await this.run(request, false)).size;
  }

  /** Searches `request`'s target for nested repositories (and counts it), on the same terms as `count`. Never rejects. */
  async scan(request: SizeRequest): Promise<ScanResult> {
    const { size, nested } = await this.run(request, true);
    return { complete: size.status === 'ok', nested };
  }

  private run(request: SizeRequest, urgent: boolean): Promise<Outcome> {
    return new Promise((resolve) => {
      const waiter = { ticket: request.ticket, resolve };
      const existing = this.jobs.get(request.key.path);
      if (existing) { this.join(existing, waiter, urgent); return; }
      if (this.running >= MAX_RUNNING && this.queue.length >= MAX_QUEUED) {
        log.warn('[worktrees] size queue full', { path: request.key.path });
        resolve({ size: { status: 'failed', reason: 'busy' }, nested: [] });
        return;
      }
      const job: Job = { request, waiters: [waiter], worker: null, timer: null, last: { bytes: 0, approximate: false }, nested: new Set(), settled: false, urgent };
      this.jobs.set(request.key.path, job);
      if (this.running < MAX_RUNNING) this.start(job); else this.enqueue(job);
    });
  }

  /** Adds `waiter` to `job`; an urgent waiter moves a queued non-urgent job up behind the other urgent ones. */
  private join(job: Job, waiter: Waiter, urgent: boolean): void {
    job.waiters.push(waiter);
    const queued = this.queue.indexOf(job);
    if (!urgent || job.urgent || queued < 0) return;
    this.queue.splice(queued, 1);
    job.urgent = true;
    this.enqueue(job);
  }

  /** Queues `job`: urgent jobs after the urgent ones already waiting, others at the back. */
  private enqueue(job: Job): void {
    const firstCount = this.queue.findIndex((q) => !q.urgent);
    const at = job.urgent && firstCount >= 0 ? firstCount : this.queue.length;
    this.queue.splice(at, 0, job);
  }

  /** Cancels every request of `ticket`; returns how many requests were cancelled. */
  cancel(ticket: string): number {
    let cancelled = 0;
    const abandoned: Job[] = [];
    for (const job of this.jobs.values()) {
      const mine = job.waiters.filter((w) => w.ticket === ticket);
      if (mine.length === 0) continue;
      job.waiters = job.waiters.filter((w) => w.ticket !== ticket);
      for (const w of mine) w.resolve({ size: { status: 'cancelled' }, nested: [...job.nested] });
      cancelled += mine.length;
      if (job.waiters.length === 0) abandoned.push(job);
    }
    const isQueued = (job: Job) => Number(this.queue.includes(job));
    const queuedFirst = abandoned.sort((a, b) => isQueued(b) - isQueued(a));
    for (const job of queuedFirst) this.settle(job, null);
    return cancelled;
  }

  private start(job: Job): void {
    this.running++;
    try {
      job.worker = this.deps.createWorker(job.request.data);
    } catch (error) {
      log.error('[worktrees] size worker could not start', { path: job.request.key.path, error });
      this.settle(job, { status: 'failed', reason: 'error' });
      return;
    }
    job.worker.on('message', (m) => this.onMessage(job, m));
    job.worker.on('error', (error) => {
      log.warn('[worktrees] size worker failed', { path: job.request.key.path, error });
      this.settle(job, { status: 'failed', reason: 'error' });
    });
    job.worker.on('exit', () => this.settle(job, { status: 'failed', reason: 'error' }));
    job.timer = setTimeout(() => this.onTimeout(job), this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  private onMessage(job: Job, raw: unknown): void {
    const m = asWorkerMessage(raw);
    if (!m) return;
    if (m.type === 'nested') { job.nested.add(m.path); return; }
    job.last = { bytes: m.bytes, approximate: m.approximate };
    if (m.type === 'done') this.settle(job, this.snapshotResult(job, 'ok'));
  }

  private onTimeout(job: Job): void {
    log.info('[worktrees] size count hit the time limit', { path: job.request.key.path, bytes: job.last.bytes });
    this.settle(job, job.last.bytes > 0 ? this.snapshotResult(job, 'partial') : { status: 'failed', reason: 'timeout' });
  }

  private snapshotResult(job: Job, status: 'ok' | 'partial'): SizeResult {
    return { status, bytes: job.last.bytes, approximate: job.last.approximate, partial: status === 'partial', countedAt: this.deps.now() };
  }

  /** Ends `job` once: stops its worker and timer, saves a figure, answers its waiters (none when `result` is null), and moves the queue. */
  private settle(job: Job, result: SizeResult | null): void {
    if (job.settled) return;
    job.settled = true;
    this.release(job);
    if (result && (result.status === 'ok' || result.status === 'partial')) this.save(job, result);
    const outcome: Outcome = { size: result ?? { status: 'cancelled' }, nested: [...job.nested] };
    for (const w of job.waiters) w.resolve(outcome);
    this.pump();
  }

  /** Takes `job` out of the pool: stops its timer and worker, and frees its queue place or running slot. */
  private release(job: Job): void {
    if (job.timer) clearTimeout(job.timer);
    this.jobs.delete(job.request.key.path);
    const queued = this.queue.indexOf(job);
    if (queued >= 0) this.queue.splice(queued, 1);
    if (job.worker) void job.worker.terminate();
    if (queued < 0) this.running--;
  }

  private save(job: Job, snapshot: { bytes: number; approximate: boolean; partial: boolean; countedAt: number }): void {
    try {
      this.deps.repo.upsert(job.request.key, { bytes: snapshot.bytes, approximate: snapshot.approximate, partial: snapshot.partial, countedAt: snapshot.countedAt });
    } catch (error) {
      log.warn('[worktrees] could not save a size', { path: job.request.key.path, error });
    }
  }

  private pump(): void {
    while (this.running < MAX_RUNNING && this.queue.length > 0) this.start(this.queue.shift()!);
  }
}
