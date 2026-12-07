import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import log from 'electron-log/main';
import { AGENT_CHAT_SETTING } from '@shared/agent-chat';
import { changesAgentChat, createAgentChatReconciler, type ReconcilerWatcher } from '@main/agent-chat/reconciler';

interface Row { id: number; path: string }

function fakeWatcher(): ReconcilerWatcher & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    addProject: vi.fn((p: Row) => { calls.push(`add ${p.id} ${p.path}`); }),
    removeProject: vi.fn((id: number) => { calls.push(`remove ${id}`); }),
  };
}

function rig(initial: Row[], disabled: number[] = []) {
  const rows = [...initial];
  const off = new Set(disabled);
  const watchers = [fakeWatcher(), fakeWatcher(), fakeWatcher()];
  const stopGroups = vi.fn<(projectId: number) => void>();
  const reconciler = createAgentChatReconciler({
    watchers: () => watchers,
    projects: { list: () => rows },
    policy: { isEnabled: (id) => !off.has(id) },
    stopGroups,
  });
  return { rows, off, watchers, stopGroups, reconciler };
}

const A = { id: 1, path: '/p/a' };
const B = { id: 2, path: '/p/b' };

beforeEach(() => {
  vi.spyOn(log, 'info').mockImplementation(() => undefined);
  vi.spyOn(log, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('createAgentChatReconciler', () => {
  it('first reconcile adds only enabled projects to every watcher (AC17)', () => {
    const r = rig([A, B], [2]);
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a']);
    expect(r.stopGroups).not.toHaveBeenCalled();
  });

  it('disable removes the project from all three watchers and stops its groups once (AC16, AC26)', () => {
    const r = rig([A, B]);
    r.reconciler.reconcile();
    r.off.add(1);
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a', 'add 2 /p/b', 'remove 1']);
    expect(r.stopGroups.mock.calls).toEqual([[1]]);
  });

  it('enable adds the project again (AC18)', () => {
    const r = rig([A, B], [1]);
    r.reconciler.reconcile();
    r.off.delete(1);
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 2 /p/b', 'add 1 /p/a']);
    expect(r.stopGroups).not.toHaveBeenCalled();
  });

  it('a project added later is watched only when enabled (AC19)', () => {
    const r = rig([A]);
    r.reconciler.reconcile();
    r.rows.push(B, { id: 3, path: '/p/c' });
    r.off.add(3);
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a', 'add 2 /p/b']);
  });

  it('a removed project is unwatched without stopping groups', () => {
    const r = rig([A, B]);
    r.reconciler.reconcile();
    r.rows.splice(0, 1);
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a', 'add 2 /p/b', 'remove 1']);
    expect(r.stopGroups).not.toHaveBeenCalled();
  });

  it('a moved project is re-watched at its new path', () => {
    const r = rig([A]);
    r.reconciler.reconcile();
    r.rows[0] = { id: 1, path: '/p/renamed' };
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a', 'remove 1', 'add 1 /p/renamed']);
    expect(r.stopGroups).not.toHaveBeenCalled();
  });

  it('repeating reconcile with no change does nothing (idempotent)', () => {
    const r = rig([A, B], [2]);
    r.reconciler.reconcile();
    r.off.add(1);
    r.reconciler.reconcile();
    r.reconciler.reconcile();
    r.reconciler.reconcile();
    for (const w of r.watchers) expect(w.calls).toEqual(['add 1 /p/a', 'remove 1']);
    expect(r.stopGroups).toHaveBeenCalledTimes(1);
  });

  it('a watcher that throws does not stop the others or the group stop', () => {
    const r = rig([A]);
    r.reconciler.reconcile();
    vi.mocked(r.watchers[0]!.removeProject).mockImplementation(() => { throw new Error('boom'); });
    r.off.add(1);
    r.reconciler.reconcile();
    expect(r.watchers[1]!.calls).toEqual(['add 1 /p/a', 'remove 1']);
    expect(r.watchers[2]!.calls).toEqual(['add 1 /p/a', 'remove 1']);
    expect(r.stopGroups).toHaveBeenCalledWith(1);
    expect(log.warn).toHaveBeenCalled();
  });

  it('a group stop that throws is logged and the next reconcile still runs', () => {
    const r = rig([A, B]);
    r.reconciler.reconcile();
    r.stopGroups.mockImplementationOnce(() => { throw new Error('boom'); });
    r.off.add(1);
    expect(() => r.reconciler.reconcile()).not.toThrow();
    r.off.add(2);
    r.reconciler.reconcile();
    expect(r.stopGroups.mock.calls).toEqual([[1], [2]]);
  });

  it('a failing project list or policy read is logged, not thrown, and the next reconcile recovers', () => {
    let broken = true;
    const w = fakeWatcher();
    const reconciler = createAgentChatReconciler({
      watchers: () => [w],
      projects: { list: () => { if (broken) throw new Error('db closed'); return [A]; } },
      policy: { isEnabled: () => true },
      stopGroups: vi.fn(),
    });
    expect(() => reconciler.reconcile()).not.toThrow();
    expect(log.warn).toHaveBeenCalledWith('[agent-chat] reconcile failed', expect.objectContaining({ err: expect.any(Error) }));
    broken = false;
    reconciler.reconcile();
    expect(w.calls).toEqual(['add 1 /p/a']);
  });

  it('skips watchers that are not running', () => {
    const w = fakeWatcher();
    const reconciler = createAgentChatReconciler({
      watchers: () => [undefined, w, null],
      projects: { list: () => [A] },
      policy: { isEnabled: () => true },
      stopGroups: vi.fn(),
    });
    reconciler.reconcile();
    expect(w.calls).toEqual(['add 1 /p/a']);
  });
});

describe('changesAgentChat', () => {
  it('is true for projects:changed whatever the payload', () => {
    expect(changesAgentChat('projects:changed', undefined)).toBe(true);
    expect(changesAgentChat('projects:changed', null)).toBe(true);
  });

  it('is true for settings:changed on the agent chat key', () => {
    expect(changesAgentChat('settings:changed', { key: AGENT_CHAT_SETTING })).toBe(true);
  });

  it('is false for settings:changed on another key', () => {
    expect(changesAgentChat('settings:changed', { key: 'theme' })).toBe(false);
  });

  it('is false for other channels, even with the agent chat key', () => {
    expect(changesAgentChat('chat:changed', { key: AGENT_CHAT_SETTING })).toBe(false);
  });

  it.each([null, undefined, 'agent_chat_enabled', 42, {}, { key: 1 }])(
    'is false for settings:changed with garbage payload %j',
    (payload) => {
      expect(changesAgentChat('settings:changed', payload)).toBe(false);
    },
  );
});
