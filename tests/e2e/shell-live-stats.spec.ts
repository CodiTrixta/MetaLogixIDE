/**
 * METAI-16: the status bar's shells popover gets real per-shell stats on every platform. On Windows
 * the stats used to come from a Unix-only `ps` call that always failed, so every shell read 0% CPU
 * and 0 MB, long-idle shells were badged "hanging", and a Claude launched through `claude.cmd`
 * was named by its full path.
 */
import { test, expect } from '@playwright/test';
import { launch, openProject, projectId, waitForShell, closeApp } from './helpers/claude-harness';

interface LiveShell { projectId: number; shellIndex: number; pid: number; cpuPercent: number; memMB: number; launchName: string; hanging: boolean }

test('METAI-16: live shell stats report real memory and a clean launch name', async () => {
  const h = await launch(['proja']);
  try {
    await openProject(h.win, 'proja');
    const proj = await projectId(h.win, 'proja');
    await waitForShell(h.win, proj, 0, 'mock-claude ready');
    const sample = async (): Promise<LiveShell | undefined> => (await h.win.evaluate(async () => {
      const api = (window as unknown as { api: { invoke: (c: string, r: unknown) => Promise<{ shells: LiveShell[] }> } }).api;
      return (await api.invoke('shells:live-stats', undefined)).shells;
    })).find((s) => s.projectId === proj && s.shellIndex === 0);
    await sample(); // the popover refreshes every 2 s; Windows CPU % needs a previous sample
    await h.win.waitForTimeout(1000);
    const row = await sample();
    expect(row, 'the project shell is listed').toBeDefined();
    expect(row!.memMB, 'a live process uses memory').toBeGreaterThan(0);
    expect(row!.cpuPercent, 'CPU is measured from the second sample on').not.toBeNull();
    expect(row!.cpuPercent!).toBeGreaterThanOrEqual(0);
    expect(row!.launchName, 'named like the tab, not by its launch path').toBe('Claude');
    expect(row!.hanging).toBe(false);
  } finally {
    await closeApp(h.app);
    h.cleanup();
  }
});
