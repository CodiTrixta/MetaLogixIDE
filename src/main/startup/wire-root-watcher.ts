/**
 * Translates the RootWatcher's chokidar add/remove events into project
 * discovery passes, so a folder created in Explorer / Finder / a plain
 * shell shows up in the IDE's Projects view by itself. One pass per
 * root per burst, debounced, with a prune so a deleted folder leaves
 * unless a live shell still holds it open.
 *
 * Injectable so the renderer-adjacent bits (projects.upsert, discovery,
 * pruning, broadcast) are swapped for stubs in unit tests.
 */
import type { EventEmitter } from 'node:events';

/** The minimum shape of a root this module cares about. Real callers pass the full `Root` and it flows through generically. */
export interface RootLike { readonly id: number; readonly path: string }

export interface WireRootWatcherDeps<R extends RootLike> {
  readonly watcher: Pick<EventEmitter, 'on' | 'off' | 'emit'>;
  readonly roots: () => ReadonlyArray<R>;
  readonly settings: { get: (key: 'scan_depth') => number };
  readonly upsert: (rootId: number, path: string, name: string) => unknown;
  readonly discoverProjects: (rootPath: string, scanDepth: number) => Iterable<{ path: string; name: string }>;
  /** Pre-bound prune for one root; caller supplies the full repo deps so this module stays unaware of them. */
  readonly prune: (root: R) => number;
  readonly broadcast: () => void;
  readonly debounceMs?: number;
}

type TimerHandle = ReturnType<typeof setTimeout>;

/** Subscribe to watcher events; returns a dispose() that removes the listeners and cancels pending debounces. */
export function wireRootWatcher<R extends RootLike>(d: WireRootWatcherDeps<R>): () => void {
  const timers = new Map<string, TimerHandle>();
  const debounceMs = d.debounceMs ?? 250;

  function rootFor(p: string): R | null {
    for (const r of d.roots()) {
      if (p === r.path) return r;
      if (p.startsWith(r.path + '/') || p.startsWith(r.path + '\\')) return r;
    }
    return null;
  }

  function schedule(root: R): void {
    const prev = timers.get(root.path);
    if (prev) clearTimeout(prev);
    timers.set(root.path, setTimeout(() => {
      timers.delete(root.path);
      try {
        const scanDepth = d.settings.get('scan_depth');
        for (const disc of d.discoverProjects(root.path, scanDepth)) {
          d.upsert(root.id, disc.path, disc.name);
        }
        d.prune(root);
        d.broadcast();
      } catch (e) {
        console.warn('[metaide] root watcher rescan failed', e);
      }
    }, debounceMs));
  }

  function onChange(p: string): void {
    const root = rootFor(p);
    if (!root) return;
    schedule(root);
  }

  d.watcher.on('add', onChange);
  d.watcher.on('remove', onChange);

  return function dispose(): void {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    d.watcher.off('add', onChange);
    d.watcher.off('remove', onChange);
  };
}
