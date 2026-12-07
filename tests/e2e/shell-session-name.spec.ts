/** METAI-22: a shell tab shows the agent's own session name (from its terminal title) instead of just "Claude". */
import { test, expect, type Page } from '@playwright/test';
import { SHELL_TAB_TEST_ID } from '../../src/shared/agent-state';
import {
  launchStatus,
  launchPlain,
  openProject,
  projectId,
  sendLine,
  expectAgentDot,
  tabDot,
} from './helpers/agent-status-harness';

const SHOTS = process.env.METAI22_SHOTS;

function tab(win: Page, index: number) {
  return win.locator(`[data-testid="${SHELL_TAB_TEST_ID}"][data-shell-index="${index}"]`);
}
function label(win: Page, index: number) {
  return tab(win, index).getByTestId('shell-session-label');
}

test('METAI-22: Claude tab shows its session name, keeps it while working, and falls back without one', async () => {
  const h = await launchStatus(['proja']);
  try {
    await openProject(h.win, 'proja');
    const a = await projectId(h.win, 'proja');
    const claude = label(h.win, 0);

    // No session name yet: the usual launch label.
    await expect(claude).toHaveText('Claude');
    await expect(claude).not.toHaveAttribute('data-session-name', /.+/);
    if (SHOTS) await tab(h.win, 0).screenshot({ path: `${SHOTS}/1-before.png` });

    // Claude names the session: the tab shows it, without the status glyph.
    await sendLine(h.win, a, 0, '/title ✳ Fix PR conflicts');
    await expect(claude).toHaveText('Fix PR conflicts');
    await expect(claude).toHaveAttribute('data-session-name', 'Fix PR conflicts');
    if (SHOTS) await tab(h.win, 0).screenshot({ path: `${SHOTS}/2-named.png` });

    // While working the spinner changes but the name stays put, and the dot still tracks state.
    await sendLine(h.win, a, 0, '/status-title-work');
    await expectAgentDot(tabDot(h.win, 0), 'claude', 'busy');
    await sendLine(h.win, a, 0, '/title ◐ Fix PR conflicts');
    await expect(claude).toHaveText('Fix PR conflicts');
    await expectAgentDot(tabDot(h.win, 0), 'claude', 'busy');

    // Hover shows the full name and what runs it.
    await claude.hover();
    await expect(h.win.getByRole('tooltip')).toHaveText('Fix PR conflicts (Claude)');
    if (SHOTS) await h.win.screenshot({ path: `${SHOTS}/3-tooltip.png`, clip: await clipAround(h.win, 0) });
    await h.win.mouse.move(5, 5);

    // A long name is truncated on the tab.
    const long = 'Investigate why the Windows installer keeps the app asar locked after an update';
    await sendLine(h.win, a, 0, `/title ✳ ${long}`);
    await expect(claude).toHaveAttribute('data-session-name', long);
    const box = await claude.boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(181);
    expect(await claude.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    if (SHOTS) await tab(h.win, 0).screenshot({ path: `${SHOTS}/4-long.png` });

    // Back to a default title: back to "Claude".
    await sendLine(h.win, a, 0, '/title ✳ Claude Code');
    await expect(claude).toHaveText('Claude');
    await expect(claude).not.toHaveAttribute('data-session-name', /.+/);

    // A plain terminal tab is untouched (control).
    const plain = await launchPlain(h.win, a);
    await expect(label(h.win, plain)).not.toHaveAttribute('data-session-name', /.+/);
    await expect(label(h.win, plain)).not.toHaveText('');
    if (SHOTS) {
      await sendLine(h.win, a, 0, '/title ✳ Fix PR conflicts');
      await expect(claude).toHaveText('Fix PR conflicts');
      await h.win.screenshot({ path: `${SHOTS}/5-strip.png`, clip: await clipAround(h.win, 0, 520) });
    }
  } finally {
    await h.close();
  }
});

async function clipAround(win: Page, index: number, width = 360) {
  const box = (await tab(win, index).boundingBox())!;
  return { x: Math.max(0, box.x - 10), y: Math.max(0, box.y - 8), width, height: box.height + 50 };
}
