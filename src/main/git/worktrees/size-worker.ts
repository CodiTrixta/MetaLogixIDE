/**
 * Worker-thread entry for one size count. It walks the folder named in `workerData`, posts
 * `{type:'progress'}` about every 250 ms, one `{type:'nested', path}` for each nested repository it
 * finds, and one `{type:'done'}` at the end, then exits. Loaded only
 * through `create-size-worker.ts`; the start-up guard ignores any `workerData` that is not a size job,
 * so importing this module on another thread does nothing.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { SizeJobData } from './size-pool';
import { walkSize } from './size-walk';

/** Where the worker posts its messages. */
export interface SizePort { postMessage(message: unknown): void }

/** True when `data` has the shape of a size job. */
export function isSizeJobData(data: unknown): data is SizeJobData {
  if (typeof data !== 'object' || data === null) return false;
  const { root, exclude, platform } = data as Record<string, unknown>;
  return typeof root === 'string' && typeof platform === 'string'
    && Array.isArray(exclude) && exclude.every((p) => typeof p === 'string');
}

/** Counts `data.root`, posting progress, nested repositories and the final figure to `port`. `walk` is injectable for tests. */
export function runSizeJob(data: SizeJobData, port: SizePort, walk: typeof walkSize = walkSize): void {
  const result = walk({
    root: data.root,
    exclude: new Set(data.exclude),
    platform: data.platform,
    onProgress: (p) => port.postMessage({ type: 'progress', ...p }),
    onNested: (path) => port.postMessage({ type: 'nested', path }),
  });
  port.postMessage({ type: 'done', ...result });
}

if (parentPort && isSizeJobData(workerData)) runSizeJob(workerData, parentPort);
