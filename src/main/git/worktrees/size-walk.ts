/**
 * Counts a folder's size on disk the way `du` does, synchronously; it runs inside the size worker,
 * never on the main thread. POSIX sums `blocks × 512` of every entry, the folder itself included.
 * Windows sums file sizes and always reports the figure as approximate. Symlinks are counted as
 * themselves and never followed, a file with several hard links counts once, the root's own `.git`
 * and every listed nested worktree are skipped, and unreadable folders mark the result approximate.
 * Every folder below the top level that holds a `.git` folder or file (a nested repository or
 * worktree, ignored or not) is reported through `onNested`, so the same walk serves the remove scan.
 */
import { lstatSync, opendirSync } from 'node:fs';
import { join } from 'node:path';

/** The `lstat` fields the walk reads, in bigint form. */
export interface WalkStats {
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  size: bigint;
  blocks: bigint;
  nlink: bigint;
  dev: bigint;
  ino: bigint;
}

/** An open directory handle, read one entry at a time. */
export interface WalkDir { readSync(): { name: string } | null; closeSync(): void }

/** The file-system calls the walk makes; injectable so error paths can be tested. */
export interface WalkFs {
  opendirSync(path: string, opts: { bufferSize: number }): WalkDir;
  lstatSync(path: string, opts: { bigint: true }): WalkStats;
}

/** A size so far, or the final one. */
export interface WalkProgress { bytes: number; approximate: boolean }

/** One walk: the folder to count, the nested worktrees to skip, the platform for path rules, the progress and nested-repository callbacks, and test seams for the file system (real one when omitted), the progress interval and the clock. */
export interface WalkOptions {
  root: string;
  /** Absolute paths to skip entirely (nested worktrees), as git lists them. */
  exclude: ReadonlySet<string>;
  platform: NodeJS.Platform;
  fs?: WalkFs;
  onProgress?: (progress: WalkProgress) => void;
  /** Called once for each folder below the root that holds a `.git` folder or file. */
  onNested?: (repo: string) => void;
  progressEveryMs?: number;
  now?: () => number;
}

const nodeFs: WalkFs = {
  opendirSync: (p, opts) => opendirSync(p, opts),
  lstatSync: (p, opts) => lstatSync(p, opts),
};

/** Mutable state of one walk. */
interface Tally { bytes: bigint; approximate: boolean; seen: Set<string> }

/** True for an error the walk ignores silently: the entry vanished while counting. */
function isVanished(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/** Records a failed read: vanished entries are ignored, anything else makes the figure approximate. */
function noteFailure(tally: Tally, error: unknown): void {
  if (!isVanished(error)) tally.approximate = true;
}

/** Adds one entry's bytes, counting a hard-linked file only the first time its inode is seen. */
function addEntry(tally: Tally, st: WalkStats, windows: boolean): void {
  if (!st.isDirectory() && st.nlink > 1n) {
    const inode = `${st.dev}:${st.ino}`;
    if (tally.seen.has(inode)) return;
    tally.seen.add(inode);
  }
  if (windows) tally.bytes += st.isDirectory() ? 0n : st.size;
  else tally.bytes += st.blocks * 512n;
}

/** The child names of `dir`; a folder that cannot be read yields what was read so far and is noted. */
function readNames(fs: WalkFs, dir: string, tally: Tally): string[] {
  const names: string[] = [];
  let handle: WalkDir;
  try { handle = fs.opendirSync(dir, { bufferSize: 128 }); } catch (error) { noteFailure(tally, error); return names; }
  try {
    for (let entry = handle.readSync(); entry; entry = handle.readSync()) names.push(entry.name);
  } catch (error) {
    noteFailure(tally, error);
  } finally {
    handle.closeSync();
  }
  return names;
}

/** A callback that reports progress at most once per `opts.progressEveryMs` (default 250 ms). */
function throttledReporter(opts: WalkOptions, snapshot: () => WalkProgress): () => void {
  const now = opts.now ?? Date.now;
  const every = opts.progressEveryMs ?? 250;
  let last = now();
  return () => {
    if (!opts.onProgress || now() - last < every) return;
    last = now();
    opts.onProgress(snapshot());
  };
}

/** Walks `opts.root` iteratively and returns its size; never throws for file-system errors. */
export function walkSize(opts: WalkOptions): WalkProgress {
  const fs = opts.fs ?? nodeFs;
  const windows = opts.platform === 'win32';
  const fold = (p: string) => (windows ? p.toLowerCase() : p);
  const skip = new Set([...opts.exclude, join(opts.root, '.git')].map(fold));
  const tally: Tally = { bytes: 0n, approximate: windows, seen: new Set() };
  const snapshot = (): WalkProgress => ({ bytes: Number(tally.bytes), approximate: tally.approximate });
  const report = throttledReporter(opts, snapshot);
  const stack = [opts.root];
  for (let path = stack.pop(); path !== undefined; path = stack.pop()) {
    let st: WalkStats;
    try { st = fs.lstatSync(path, { bigint: true }); } catch (error) { noteFailure(tally, error); continue; }
    addEntry(tally, st, windows);
    const names = st.isDirectory() ? readNames(fs, path, tally) : [];
    if (path !== opts.root && names.some((name) => fold(name) === '.git')) opts.onNested?.(path);
    for (const child of names.map((name) => join(path, name))) if (!skip.has(fold(child))) stack.push(child);
    report();
  }
  return snapshot();
}
