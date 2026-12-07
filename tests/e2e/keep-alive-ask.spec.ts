/**
 * METAI-23: going over the keep-alive cap must ask before closing a running
 * session in another project, instead of killing it silently.
 *
 * The native message box is stubbed in the main process (it cannot be driven
 * by Playwright); the stub records what the user would have been asked and
 * answers with a chosen button. Everything else is the real app.
 *
 * Uses claude-harness's `launch`, which isolates HOME and USERPROFILE so the
 * run never touches the real ~/.metaide database on Windows.
 */
import { test, expect, type Page, type ElectronApplication } from '@playwright/test';
import { launch, projectId, type Api } from './helpers/claude-harness';

type Asked = { message: string; detail: string; buttons: string[]; defaultId?: number; cancelId?: number };

function projectRow(win: Page, name: string) {
  return win.locator('[data-testid="project-row"]').filter({ has: win.getByText(name, { exact: true }) }).first();
}

async function pick(win: Page, name: string): Promise<void> {
  await projectRow(win, name).click();
  await expect.poll(() => win.title(), { timeout: 10000 }).toBe(`${name} — MetaLogix IDE`);
}

async function alive(win: Page): Promise<string[]> {
  return win.evaluate(async () => {
    const api = (window as unknown as { api: Api }).api;
    const { shells } = await (api.invoke('shells:alive-list', undefined) as unknown as Promise<{ shells: { projectId: number; shellIndex: number }[] }>);
    const { projects } = await (api.invoke('projects:list', undefined) as unknown as Promise<{ projects: { id: number; name: string }[] }>);
    return shells.map((s) => `${projects.find((p) => p.id === s.projectId)?.name}:${s.shellIndex}`).sort();
  });
}

/** Replaces dialog.showMessageBox: records each call and answers with `response`. */
async function stubDialog(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, r) => {
    const g = globalThis as unknown as { __asked: unknown[] };
    g.__asked = [];
    (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async (_win: unknown, opts: unknown) => {
      g.__asked.push(opts);
      return { response: r, checkboxChecked: false };
    };
  }, response);
}

async function asked(app: ElectronApplication): Promise<Asked[]> {
  return app.evaluate(() => (globalThis as unknown as { __asked: Asked[] }).__asked);
}

/** alpha and beta each running one session, with the cap at 2, so opening gamma needs room. */
async function atCap(win: Page): Promise<void> {
  await win.evaluate(async () => {
    await (window as unknown as { api: Api }).api.invoke('settings:set', { key: 'keep_alive_cap', value: 2 });
  });
  await pick(win, 'alpha');
  await expect.poll(() => alive(win), { timeout: 15000 }).toEqual(['alpha:0']);
  await pick(win, 'beta');
  await expect.poll(() => alive(win), { timeout: 15000 }).toEqual(['alpha:0', 'beta:0']);
}

test.describe('keep-alive cap asks before closing a session (METAI-23)', () => {
  test('Cancel closes nothing, opens nothing, and shows no error', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta', 'gamma']);
    try {
      await atCap(win);
      await stubDialog(app, 2);
      await pick(win, 'gamma');
      await expect.poll(async () => (await asked(app)).length, { timeout: 10000 }).toBe(1);
      const [q] = await asked(app);
      expect(q!.message).toContain('Close alpha (tab 1) to make room?');
      expect(q!.detail).toContain('claude --resume');
      expect(q!.buttons).toEqual(['Close alpha tab 1 and continue', 'Open anyway', 'Cancel']);
      expect(q!.defaultId).toBe(2);
      expect(q!.cancelId).toBe(2);
      await win.waitForTimeout(2000);
      expect(await alive(win)).toEqual(['alpha:0', 'beta:0']);
      await expect(win.getByText('Failed to launch shell')).toHaveCount(0);
      await win.screenshot({ path: 'test-results/keep-alive-ask-cancel.png' });
    } finally {
      await app.close();
      cleanup();
    }
  });

  test('Open anyway keeps every session and goes over the cap', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta', 'gamma']);
    try {
      await atCap(win);
      await stubDialog(app, 1);
      await pick(win, 'gamma');
      await expect.poll(() => alive(win), { timeout: 15000 }).toEqual(['alpha:0', 'beta:0', 'gamma:0']);
      expect((await asked(app)).length).toBe(1);
    } finally {
      await app.close();
      cleanup();
    }
  });

  test('Close and continue closes the oldest other session and opens the new one', async () => {
    const { app, win, cleanup } = await launch(['alpha', 'beta', 'gamma']);
    try {
      await atCap(win);
      await stubDialog(app, 0);
      await pick(win, 'gamma');
      await expect.poll(() => alive(win), { timeout: 15000 }).toEqual(['beta:0', 'gamma:0']);
      expect((await asked(app)).length).toBe(1);
      const gamma = await projectId(win, 'gamma');
      expect(gamma).toBeGreaterThan(0);
    } finally {
      await app.close();
      cleanup();
    }
  });
});
