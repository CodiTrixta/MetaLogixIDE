/**
 * Coming back to a project after its remembered shell tab went away.
 *
 * Bug 1 — "Starting Claude…" forever: each project remembers which shell tab
 * was active (`metaide.projectStates` in localStorage). When that shell dies
 * while the user is in another project (killed from the live-stats popover,
 * evicted by the keep-alive cap, exited on its own, or an app restart), the
 * Shell view came back attached to the dead index: a blank terminal stuck on
 * the "Starting Claude…" overlay, with the live Claude tab not highlighted.
 *
 * Bug 2 — closed Claude tab comes back: closing the Claude tab (shell 0)
 * while another tab stays open, then leaving and returning to the project,
 * respawned shell 0 because every project pick called `shells:launch`.
 *
 * Uses claude-harness's `launch`, which isolates HOME and USERPROFILE so the
 * run never touches the real ~/.metaide database on Windows.
 */
import { test, expect, type Page } from '@playwright/test';
import { launch, type Api } from './helpers/claude-harness';

function projectRow(win: Page, name: string) {
  return win.locator('[data-testid="project-row"]').filter({ has: win.getByText(name, { exact: true }) }).first();
}

async function projectId(win: Page, name: string): Promise<number> {
  return win.evaluate(async (n: string) => {
    const { projects } = await ((window as unknown as { api: Api }).api.invoke('projects:list', undefined) as unknown as Promise<{ projects: { id: number; name: string }[] }>);
    return projects.find((p) => p.name === n)!.id;
  }, name);
}

async function aliveIndexes(win: Page, id: number): Promise<number[]> {
  return win.evaluate(async (pid: number) => {
    const { shells } = await ((window as unknown as { api: Api }).api.invoke('shells:alive-list', undefined) as unknown as Promise<{ shells: { projectId: number; shellIndex: number }[] }>);
    return shells.filter((s) => s.projectId === pid).map((s) => s.shellIndex).sort((a, b) => a - b);
  }, id);
}

async function activeIndex(win: Page, id: number): Promise<number> {
  return win.evaluate((pid: number) => {
    const raw = localStorage.getItem('metaide.projectStates');
    const all = raw ? JSON.parse(raw) as Record<string, { activeShellIndex?: number }> : {};
    return all[String(pid)]?.activeShellIndex ?? 0;
  }, id);
}

async function pick(win: Page, name: string): Promise<void> {
  await projectRow(win, name).click();
  await expect.poll(() => win.title(), { timeout: 10000 }).toBe(`${name} — MetaLogix IDE`);
}

async function openTerminalTab(win: Page, id: number): Promise<number> {
  const before = await activeIndex(win, id);
  await win.getByTestId('tabbar-new-shell').click();
  await win.locator('[data-new-shell-menu="1"] button', { hasText: 'Terminal' }).first().click();
  await expect.poll(() => activeIndex(win, id), { timeout: 8000 }).not.toBe(before);
  return activeIndex(win, id);
}

test.describe('returning to a project whose shells changed', () => {
  test('a remembered tab that died while away falls back to a live shell instead of a blank "Starting Claude…"', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta']);
    try {
      await pick(win, 'alpha');
      const alpha = await projectId(win, 'alpha');
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 10000 }).toEqual([0]);

      const extra = await openTerminalTab(win, alpha);
      expect(extra).toBe(1);

      await pick(win, 'beta');
      // The shell dies while the user is elsewhere (as a live-stats "Kill" or a keep-alive eviction does).
      await win.evaluate(async (pid: number) => {
        await (window as unknown as { api: Api }).api.invoke('shells:kill', { projectId: pid, shellIndex: 1 });
      }, alpha);
      await expect.poll(() => aliveIndexes(win, alpha)).toEqual([0]);
      await win.waitForTimeout(3000); // let the killed pty's exit event arrive while still away (slow on Windows ConPTY)

      await pick(win, 'alpha');
      // The view must show a shell that is alive, and never sit on the "Starting" overlay.
      await win.waitForTimeout(4000); // past the overlay's 3 s silence threshold
      await expect(win.getByText('Starting Claude…')).toHaveCount(0);
      await expect(win.getByText(/Shell exited/)).toHaveCount(0);
      expect(await activeIndex(win, alpha)).toBe(0);
    } finally {
      await app.close();
      cleanup();
    }
  });

  test('a closed Claude tab stays closed after leaving and returning to the project', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta']);
    try {
      await pick(win, 'alpha');
      const alpha = await projectId(win, 'alpha');
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 10000 }).toEqual([0]);
      await openTerminalTab(win, alpha);
      await expect.poll(() => aliveIndexes(win, alpha)).toEqual([0, 1]);

      const claudeChip = win.locator('[data-testid="shell-tab-button"][data-shell-index="0"]').first();
      await claudeChip.hover();
      await claudeChip.locator('button[aria-label^="Close"]').click();
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 8000 }).toEqual([1]);

      await pick(win, 'beta');
      await pick(win, 'alpha');
      await win.waitForTimeout(2000);
      expect(await aliveIndexes(win, alpha)).toEqual([1]);
    } finally {
      await app.close();
      cleanup();
    }
  });

  test('closing the Claude tab while viewing it moves to the remaining tab, also after leaving and returning', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta']);
    try {
      await pick(win, 'alpha');
      const alpha = await projectId(win, 'alpha');
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 10000 }).toEqual([0]);
      await openTerminalTab(win, alpha);
      const claudeChip = win.locator('[data-testid="shell-tab-button"][data-shell-index="0"]').first();
      await claudeChip.click();
      await expect.poll(() => activeIndex(win, alpha)).toBe(0);

      await claudeChip.hover();
      await claudeChip.locator('button[aria-label^="Close"]').click();
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 8000 }).toEqual([1]);
      await expect.poll(() => activeIndex(win, alpha), { timeout: 5000 }).toBe(1);

      await pick(win, 'beta');
      await pick(win, 'alpha');
      await win.waitForTimeout(4000);
      expect(await aliveIndexes(win, alpha)).toEqual([1]);
      expect(await activeIndex(win, alpha)).toBe(1);
      await expect(win.getByText('Starting Claude…')).toHaveCount(0);
    } finally {
      await app.close();
      cleanup();
    }
  });

  test('a project with no live shells still launches Claude when picked', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta']);
    try {
      await pick(win, 'alpha');
      const alpha = await projectId(win, 'alpha');
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 10000 }).toEqual([0]);
      await pick(win, 'beta');
      await win.evaluate(async (pid: number) => {
        await (window as unknown as { api: Api }).api.invoke('shells:kill', { projectId: pid, shellIndex: 0 });
      }, alpha);
      await expect.poll(() => aliveIndexes(win, alpha)).toEqual([]);
      await pick(win, 'alpha');
      await expect.poll(() => aliveIndexes(win, alpha), { timeout: 10000 }).toEqual([0]);
    } finally {
      await app.close();
      cleanup();
    }
  });
});
