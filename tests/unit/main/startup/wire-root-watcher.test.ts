import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { wireRootWatcher } from '@main/startup/wire-root-watcher';

// The root watcher wiring listens to chokidar add/remove events on each
// registered root and translates a burst of filesystem events into a
// single discovery pass + broadcast, so a folder created outside MetaIDE
// shows up in the Projects view by itself.

function services(opts: {
  rootsList?: Array<{ id: number; path: string }>;
  discovered?: (rootPath: string) => Array<{ path: string; name: string }>;
  pruneSpy?: (root: { id: number; path: string }) => number;
} = {}) {
  const watcher = new EventEmitter();
  const discoverProjects = vi.fn((rootPath: string) => (opts.discovered ?? (() => []))(rootPath));
  const prune = vi.fn((root: { id: number; path: string }) => (opts.pruneSpy ?? (() => 0))(root));
  const upsert = vi.fn();
  const broadcast = vi.fn();
  return {
    watcher,
    deps: {
      watcher,
      roots: () => opts.rootsList ?? [],
      settings: { get: vi.fn(() => 3) },
      upsert,
      discoverProjects,
      prune,
      broadcast,
      debounceMs: 50,
    },
    upsert,
    discoverProjects,
    prune,
    broadcast,
  };
}

describe('wireRootWatcher', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('after a folder is added under a watched root, discovery runs and projects:changed is broadcast', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }],
      discovered: () => [{ path: '/root1/new-thing', name: 'new-thing' }],
    });
    wireRootWatcher(s.deps);
    s.watcher.emit('add', '/root1/new-thing');
    vi.advanceTimersByTime(60);
    expect(s.discoverProjects).toHaveBeenCalledWith('/root1', 3);
    expect(s.upsert).toHaveBeenCalledWith(1, '/root1/new-thing', 'new-thing');
    expect(s.prune).toHaveBeenCalledTimes(1);
    expect(s.prune.mock.calls[0]?.[0]).toEqual({ id: 1, path: '/root1' });
    expect(s.broadcast).toHaveBeenCalledTimes(1);
  });

  it('a burst of add events on the same root collapses to one discovery and one broadcast', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }],
      discovered: () => [{ path: '/root1/a', name: 'a' }, { path: '/root1/b', name: 'b' }],
    });
    wireRootWatcher(s.deps);
    s.watcher.emit('add', '/root1/a');
    s.watcher.emit('add', '/root1/b');
    s.watcher.emit('add', '/root1/c');
    vi.advanceTimersByTime(49);
    expect(s.discoverProjects).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(s.discoverProjects).toHaveBeenCalledTimes(1);
    expect(s.broadcast).toHaveBeenCalledTimes(1);
  });

  it('a remove event triggers the same discover + prune + broadcast cycle so a vanished folder disappears from the list', () => {
    const s = services({
      rootsList: [{ id: 2, path: '/root2' }],
      discovered: () => [],
      pruneSpy: () => 1,
    });
    wireRootWatcher(s.deps);
    s.watcher.emit('remove', '/root2/was-here');
    vi.advanceTimersByTime(60);
    expect(s.discoverProjects).toHaveBeenCalledWith('/root2', 3);
    expect(s.prune).toHaveBeenCalledTimes(1);
    expect(s.broadcast).toHaveBeenCalledTimes(1);
  });

  it('ignores an event for a path outside any registered root', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }],
      discovered: () => [{ path: '/root1/x', name: 'x' }],
    });
    wireRootWatcher(s.deps);
    s.watcher.emit('add', '/somewhere/else');
    vi.advanceTimersByTime(100);
    expect(s.discoverProjects).not.toHaveBeenCalled();
    expect(s.broadcast).not.toHaveBeenCalled();
  });

  it('two different roots debounce independently and each fires its own broadcast', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }, { id: 2, path: '/root2' }],
      discovered: (p) => p === '/root1' ? [{ path: '/root1/a', name: 'a' }] : [{ path: '/root2/b', name: 'b' }],
    });
    wireRootWatcher(s.deps);
    s.watcher.emit('add', '/root1/a');
    s.watcher.emit('add', '/root2/b');
    vi.advanceTimersByTime(60);
    expect(s.discoverProjects).toHaveBeenCalledWith('/root1', 3);
    expect(s.discoverProjects).toHaveBeenCalledWith('/root2', 3);
    expect(s.broadcast).toHaveBeenCalledTimes(2);
  });

  it('dispose() stops listening for further events and cancels any pending debounce', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }],
      discovered: () => [{ path: '/root1/a', name: 'a' }],
    });
    const dispose = wireRootWatcher(s.deps);
    s.watcher.emit('add', '/root1/a');
    dispose();
    vi.advanceTimersByTime(100);
    expect(s.discoverProjects).not.toHaveBeenCalled();
    s.watcher.emit('add', '/root1/b');
    vi.advanceTimersByTime(100);
    expect(s.discoverProjects).not.toHaveBeenCalled();
  });

  it('a discovery failure is logged and swallowed; the wiring keeps listening', () => {
    const s = services({
      rootsList: [{ id: 1, path: '/root1' }],
      discovered: () => { throw new Error('disk gone'); },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    wireRootWatcher(s.deps);
    s.watcher.emit('add', '/root1/a');
    vi.advanceTimersByTime(60);
    expect(warn).toHaveBeenCalled();
    // a later event still schedules a new attempt
    s.watcher.emit('add', '/root1/b');
    vi.advanceTimersByTime(60);
    expect(s.discoverProjects).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
