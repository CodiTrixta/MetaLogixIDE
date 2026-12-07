import { describe, it, expect, vi } from 'vitest';
import type { ShellRow } from '@shared/types';
import { makeRoomForShell, type EvictionChoice, type MakeRoomDeps } from '@main/pty/make-room';
import { evictionDialogText } from '@main/pty/eviction-dialog';
import { isLaunchCancelled } from '@shared/launch-cancelled';

vi.mock('electron-log/main', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: vi.fn() }, dialog: { showMessageBox: vi.fn() } }));

const now = new Date('2026-07-18T12:00:00Z');

function row(projectId: number, lastActiveAt: string, opts: { shellIndex?: number; pinned?: boolean } = {}): ShellRow {
  return { projectId, shellIndex: opts.shellIndex ?? 0, model: null, launchArgv: [], startedAt: lastActiveAt, lastActiveAt, pinned: opts.pinned ?? false };
}

function setup(shells: ShellRow[], choice?: EvictionChoice, cap = 3) {
  const kill = vi.fn(async () => undefined);
  const remove = vi.fn();
  const confirm = vi.fn<NonNullable<MakeRoomDeps['confirmEviction']>>(async () => choice ?? 'over-cap');
  const deps: MakeRoomDeps = {
    settings: { get: () => cap },
    shells: { list: () => shells, remove },
    ptyManager: { kill },
    projects: { get: (id) => ({ name: `proj-${id}` }) },
    confirmEviction: choice ? confirm : undefined,
  };
  return { deps, kill, remove, confirm };
}

const OLD = '2026-07-18 10:00:00';
const FRESH = '2026-07-18 11:59:30';
const three = [row(1, OLD), row(2, '2026-07-18 11:00:00'), row(3, '2026-07-18 11:30:00')];
const event = { sender: {} };

describe('makeRoomForShell', () => {
  it('does nothing and does not ask when under the cap', async () => {
    const t = setup([row(1, OLD)], 'evict');
    await makeRoomForShell(t.deps, 9, { event, now });
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.kill).not.toHaveBeenCalled();
  });

  it('closes the oldest other session only when the user picks evict', async () => {
    const t = setup(three, 'evict');
    await makeRoomForShell(t.deps, 9, { event, now });
    expect(t.confirm).toHaveBeenCalledTimes(1);
    expect(t.confirm.mock.calls[0]![0]).toMatchObject({ projectId: 1, projectName: 'proj-1', tabNumber: 1, busy: false, idleMs: 2 * 3600_000 });
    expect(t.kill).toHaveBeenCalledWith(1, 0);
    expect(t.remove).toHaveBeenCalledWith(1, 0);
  });

  it('opens over the cap without closing anything when the user picks over-cap', async () => {
    const t = setup(three, 'over-cap');
    await makeRoomForShell(t.deps, 9, { event, now });
    expect(t.confirm).toHaveBeenCalled();
    expect(t.kill).not.toHaveBeenCalled();
    expect(t.remove).not.toHaveBeenCalled();
  });

  it('throws launch-cancelled and closes nothing on cancel', async () => {
    const t = setup(three, 'cancel');
    const err = await makeRoomForShell(t.deps, 9, { event, now }).catch((e: unknown) => e);
    expect(isLaunchCancelled(err)).toBe(true);
    expect(t.kill).not.toHaveBeenCalled();
    expect(t.remove).not.toHaveBeenCalled();
  });

  it('flags a session active in the last minute as busy', async () => {
    const t = setup([row(1, FRESH), row(2, FRESH), row(3, FRESH)], 'cancel');
    await makeRoomForShell(t.deps, 9, { event, now }).catch(() => undefined);
    const info = t.confirm.mock.calls[0]![0];
    expect(info.busy).toBe(true);
    const text = evictionDialogText(info);
    expect(text.detail).toContain('active in the last minute');
    expect(text.detail).toContain('claude --resume');
    expect(text.message).toContain('proj-1 (tab 1)');
  });

  it('words an idle session by how long ago it was active', async () => {
    const t = setup(three, 'cancel');
    await makeRoomForShell(t.deps, 9, { event, now }).catch(() => undefined);
    const text = evictionDialogText(t.confirm.mock.calls[0]![0]);
    expect(text.detail).toContain('2 hours ago');
    expect(text.detail).toContain('claude --resume');
  });

  it('still refuses when every other session is pinned, without asking', async () => {
    const t = setup([row(1, OLD, { pinned: true }), row(2, OLD, { pinned: true }), row(3, OLD, { pinned: true })], 'evict');
    await expect(makeRoomForShell(t.deps, 9, { event, now })).rejects.toThrow('all shells are pinned');
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.kill).not.toHaveBeenCalled();
  });

  it('goes over the cap without asking when every candidate is protected', async () => {
    const t = setup(three, 'evict');
    await makeRoomForShell(t.deps, 9, { event, now, isProtected: () => true });
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.kill).not.toHaveBeenCalled();
  });

  it('never closes anything when there is no window to ask', async () => {
    const t = setup(three, 'evict');
    await makeRoomForShell(t.deps, 9, { now });
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.kill).not.toHaveBeenCalled();
  });

  it('never closes anything when no prompt is wired up', async () => {
    const t = setup(three);
    await makeRoomForShell(t.deps, 9, { event, now });
    expect(t.kill).not.toHaveBeenCalled();
  });
});

describe('isLaunchCancelled', () => {
  it('matches the wrapped IPC error text', () => {
    expect(isLaunchCancelled(new Error("Error invoking remote method 'shells:launch': Error: launch-cancelled"))).toBe(true);
    expect(isLaunchCancelled(new Error('boom'))).toBe(false);
  });
});
