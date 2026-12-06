/**
 * The one place that starts a size worker. electron-vite's `?nodeWorker` import bundles
 * `size-worker.ts` as its own chunk and returns a factory for it; covered by the E2E suite, since the
 * query import exists only in the electron-vite build.
 */
import createWorker from './size-worker?nodeWorker';
import type { SizeJobData, WorkerLike } from './size-pool';

/** Starts a worker thread counting `data.root`. */
export function createSizeWorker(data: SizeJobData): WorkerLike {
  return createWorker({ workerData: data });
}
