import { test, expect, type Locator, type Page } from '@playwright/test';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WORKTREES_COPY as C, WORKTREES_TESTIDS as T } from '../../src/renderer/worktrees-copy';
import { closeApp, openProject, projectId, sendLine, waitForShell } from './helpers/claude-harness';
import { git, porcelain } from './helpers/git-repo';
import {
  BIG_FILE_COUNT, MB, NAMES, expectedSharedKb, expectedWorktreeKb, gateHold, gateIpc, gateRequests, ipc,
  launchWorld, relaunch, startLoopMonitor, stopLoopMonitor, type WtKey, type WtWorld,
} from './helpers/worktree-fixture';

/**
 * Git worktrees (docs/specs/2026-11-29-0720-git-worktrees.md; plan §9 "Agent 3: E2E").
 *
 * Why this home can observe the behaviour: the suite drives the built Electron app (real main process,
 * real `git` against real repositories built by helpers/worktree-fixture.ts, real IPC, real React, a real
 * size-counting worker, real PTY shells). Nothing is stubbed. The only test-side interventions are
 * (a) holding or recording an IPC channel in the main process (`gateIpc`), which makes "Calculating…" and
 * cancellation deterministic and shows whether a recount was requested, and (b) running git or writing
 * files from the test process, which is what an agent on the command line does. The default harness gives
 * a project an empty `.git` that no git call accepts, so any spec relying on it could not fail; the
 * fixture replaces it with real repositories and asserts them at seed time.
 *
 * Selectors and strings come only from WORKTREES_TESTIDS / WORKTREES_COPY plus the `data-path` attribute a
 * row carries, and the existing activity-bar / project-row / toast test ids.
 *
 * Not covered here (named so it is not mistaken for coverage): the 10-minute stale-size recount (needs a
 * clock the app does not expose), Windows approximations, git missing or older than 2.36, the 60-second
 * partial limit, and newline paths.
 */

let w: WtWorld | undefined;
/** Folders a test made unreadable; made readable again before the fixture is deleted. */
let unreadable: string[] = [];

test.afterEach(async () => {
  for (const d of unreadable) { try { chmodSync(d, 0o755); } catch { /* already gone */ } }
  unreadable = [];
  if (w) await closeApp(w.h.app);
  w?.h.cleanup();
  w = undefined;
});

const SIZE_CH = 'git:worktrees-size';
const CANCEL_CH = 'git:worktrees-size-cancel';
const ALL_KEYS: WtKey[] = ['sib', 'nest', 'deep', 'locked', 'missing', 'dirty', 'detached', 'links', 'space'];
const AGE = /just now|\d+ min ago|\d+ h ago|\d+ d ago/;

/* ═══════════════════════════════ helpers ═══════════════════════════════ */

const win = (): Page => w!.h.win;
const section = (): Locator => win().getByTestId(T.section);
const rows = (): Locator => section().getByTestId(T.row);
const rowAt = (path: string): Locator => section().locator(`[data-testid="${T.row}"][data-path=${JSON.stringify(path)}]`);
const rowPaths = (): Promise<(string | null)[]> => rows().evaluateAll((els) => els.map((e) => e.getAttribute('data-path')));

/** Opens the Git panel for the project that is currently selected. */
async function showGit(): Promise<void> {
  await win().getByTestId('ab-projects').click();
  await win().getByTestId('ab-git').click();
}

/** Selects a project from the sidebar and then shows the Git panel for it. */
async function selectProject(name: string): Promise<void> {
  await win().getByTestId('ab-projects').click();
  const row = win().locator('[data-testid="project-row"]').filter({ has: win().getByText(name, { exact: true }) }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect.poll(() => win().title(), { timeout: 10000 }).toBe(`${name} — MetaLogix IDE`);
  await win().getByTestId('ab-git').click();
}

/** Expands the Worktrees section if it is collapsed. */
async function expand(): Promise<void> {
  const toggle = win().getByTestId(T.toggle);
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

async function settled(): Promise<void> {
  await expect(section().getByText(C.calculating, { exact: true }), 'every size has been counted').toHaveCount(0, { timeout: 90_000 });
  await expect(section().getByText(C.unavailable)).toHaveCount(0);
}

function parseSize(text: string): number {
  const m = /(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB)\b/.exec(text);
  if (!m) throw new Error(`no size in ${JSON.stringify(text)}`);
  const unit = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2] as 'B' | 'KB' | 'MB' | 'GB' | 'TB'];
  return Number(m[1]) * unit;
}

/** The exact byte count from a size cell's `title` tooltip (first line). */
async function exactBytes(el: Locator): Promise<number> {
  const title = await el.getAttribute('title');
  const m = /^([\d,]+) bytes/.exec(title ?? '');
  if (!m) throw new Error(`size cell has no bytes tooltip: ${JSON.stringify(title)}`);
  return Number(m[1]!.replace(/,/g, ''));
}

const within = (actual: number, expected: number, frac: number): boolean => Math.abs(actual - expected) <= expected * frac;

/** A refused action stays focusable: `aria-disabled` plus the reason as its `title`. */
async function expectTip(btn: Locator, text: string): Promise<void> {
  await expect(btn).toHaveAttribute('aria-disabled', 'true');
  await expect(btn).toHaveAttribute('title', text);
}

const toastText = (): Promise<string[]> => win().getByTestId('toast').allInnerTexts();

async function projectsAt(path: string): Promise<number> {
  const { projects } = await ipc<{ projects: { path: string }[] }>(win(), 'projects:list');
  return projects.filter((p) => p.path === path).length;
}

async function projectCount(): Promise<number> {
  const { projects } = await ipc<{ projects: unknown[] }>(win(), 'projects:list');
  return projects.length;
}

/** Waits for the dialog, runs Remove on the row and returns the dialog. */
async function startRemove(path: string): Promise<Locator> {
  const row = rowAt(path);
  await expect(row).toBeVisible();
  await expect(row.getByTestId(T.remove)).toBeEnabled();
  await row.getByTestId(T.remove).click();
  const dlg = win().getByTestId(T.removeDialog);
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText(C.removeTitle);
  return dlg;
}

/** Marks a plain shell in the project's folder and checks where it really is (`$PWD`). */
async function expectShellCwd(projId: number, path: string): Promise<void> {
  expect(path, 'the probe quotes the path with single quotes').not.toContain("'");
  const { shellIndex } = await ipc<{ shellIndex: number }>(win(), 'shells:launch-plain', { projectId: projId });
  await sendLine(win(), projId, shellIndex, `echo CWD_$([ "$PWD" = '${path}' ] && echo OK || echo BAD)_END`);
  await waitForShell(win(), projId, shellIndex, 'CWD_OK_END');
}

/* ═══════════════════════════════ 1. list ═══════════════════════════════ */

test('1. list: collapsed by default; expanding shows every entry; "current" moves; open state is per project', async () => {
  w = await launchWorld();
  const { main } = w;
  await openProject(win(), NAMES.main);
  await showGit();

  const toggle = win().getByTestId(T.toggle);
  await expect(section(), 'positive control: the section is there').toBeVisible();
  await expect(toggle).toContainText(C.title);
  await expect(toggle, 'collapsed by default').toHaveAttribute('aria-expanded', 'false');
  await expect(rows()).toHaveCount(0);

  await expand();
  await expect(rows(), 'main + 9 linked entries').toHaveCount(10);

  // Order: the main worktree first, then the others by path.
  const paths = (await rowPaths()) as string[];
  expect(paths[0]).toBe(main);
  expect(paths.slice(1)).toEqual([...paths.slice(1)].sort());
  expect(new Set(paths)).toEqual(new Set([main, ...Object.values(w.wt)]));

  const mainRow = rowAt(main);
  await expect(mainRow).toContainText('trunk');
  await expect(mainRow.getByText(C.badge.main, { exact: true })).toHaveCount(1);
  await expect(mainRow.getByText(C.badge.current, { exact: true })).toHaveCount(1);

  await expect(rowAt(w.wt.sib)).toContainText('sib');
  await expect(rowAt(w.wt.sib).getByText(C.badge.main, { exact: true }), 'a linked worktree has no main badge').toHaveCount(0);
  await expect(rowAt(w.wt.sib).getByText(C.badge.current, { exact: true })).toHaveCount(0);
  await expect(rowAt(w.wt.locked).getByText(C.badge.locked, { exact: true })).toHaveCount(1);
  await expect(rowAt(w.wt.sib).getByText(C.badge.locked, { exact: true }), 'only the locked one carries the badge').toHaveCount(0);
  await expect(rowAt(w.wt.missing).getByText(C.badge.missing, { exact: true })).toHaveCount(1);
  await expect(rowAt(w.wt.sib).getByText(C.badge.missing, { exact: true })).toHaveCount(0);
  await expect(rowAt(w.wt.detached)).toContainText(C.detached(w.detachedHash));
  await expect(rowAt(w.wt.sib), 'an attached worktree is not shown as detached').not.toContainText('detached');
  await expect(rowAt(w.wt.space)).toContainText(NAMES.space);
  await expect(rowAt(w.wt.deep)).toContainText(NAMES.deep);
  await expect(section().getByText(C.badge.current, { exact: true }), 'exactly one current row').toHaveCount(1);

  // Viewed from a linked worktree's project the list is the same and only "current" moves.
  await selectProject(NAMES.sib);
  await expect(win().getByTestId(T.toggle), 'a project never opened has its own, collapsed state').toHaveAttribute('aria-expanded', 'false');
  await expand();
  await expect(rows()).toHaveCount(10);
  expect(new Set(await rowPaths())).toEqual(new Set(paths));
  await expect(rowAt(w.wt.sib).getByText(C.badge.current, { exact: true })).toHaveCount(1);
  await expect(rowAt(main).getByText(C.badge.current, { exact: true })).toHaveCount(0);
  await expect(rowAt(main).getByText(C.badge.main, { exact: true }), 'main stays main').toHaveCount(1);
  await expect(section().getByText(C.badge.current, { exact: true })).toHaveCount(1);

  // The open state is remembered per project.
  await selectProject(NAMES.main);
  await expect(win().getByTestId(T.toggle)).toHaveAttribute('aria-expanded', 'true');
  await expect(rows()).toHaveCount(10);
  await selectProject(NAMES.other);
  await expect(section(), 'a different repository has the section too').toBeVisible();
  await expect(win().getByTestId(T.toggle)).toHaveAttribute('aria-expanded', 'false');
  await expect(rows()).toHaveCount(0);
  await selectProject(NAMES.sib);
  await expect(win().getByTestId(T.toggle)).toHaveAttribute('aria-expanded', 'true');
});

/* ═══════════════════════════════ 2. non-repo and submodule ═══════════════════════════════ */

test('2. a project outside git has no section; a submodule shows the exact message', async () => {
  w = await launchWorld();
  await selectProject(NAMES.plain);
  await expect(win().getByText('Not a git repository.'), 'positive control: the Git panel rendered for this project').toBeVisible();
  await expect(section()).toHaveCount(0);
  await expect(win().getByTestId(T.message)).toHaveCount(0);
  await expect(win().getByText('Worktrees', { exact: true }), 'no Worktrees text anywhere').toHaveCount(0);
  await expect(win().getByTestId('toast'), 'no error appears').toHaveCount(0);

  await selectProject('sub');
  await expect(section(), 'the submodule has the section').toBeVisible();
  const toggle = win().getByTestId(T.toggle);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(win().getByTestId(T.message)).toHaveText(C.submodule);
  await expect(rows()).toHaveCount(0);

  await selectProject(NAMES.other);
  await expect(section(), 'positive control: an ordinary repository gets no submodule message').toBeVisible();
  await expect(win().getByText(C.submodule)).toHaveCount(0);
});

/* ═══════════════════════════════ 3. sizes ═══════════════════════════════ */

test('3. sizes: Calculating…, then figures within 5% of du; hard link once; shared row; total; sort by size', async () => {
  test.setTimeout(240_000);
  w = await launchWorld();
  const { main } = w;
  await openProject(win(), NAMES.main);
  await gateIpc(w.h.app, SIZE_CH);
  await gateHold(w.h.app, SIZE_CH, true);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  // While the counts are held: "Calculating…" on every countable row, none on the missing one.
  await expect(rowAt(main).getByTestId(T.size)).toHaveText(C.calculating);
  await expect(rowAt(w.wt.links).getByTestId(T.size)).toHaveText(C.calculating);
  await expect(section().getByText(C.calculating, { exact: true }), '9 worktrees + shared').toHaveCount(10, { timeout: 15_000 });
  await expect(rowAt(w.wt.missing).getByText(C.calculating, { exact: true }), 'a missing worktree is not counted').toHaveCount(0);
  await expect(win().getByTestId(T.total), 'an unfinished total says so').toContainText(/at least/i);

  await gateHold(w.h.app, SIZE_CH, false);
  await settled();

  // Every figure is within 5% of du with the same exclusions.
  const keys: ('main' | WtKey)[] = ['main', ...ALL_KEYS.filter((k) => k !== 'missing')];
  const got: Record<string, number> = {};
  for (const k of keys) {
    const path = k === 'main' ? main : w.wt[k];
    const el = rowAt(path).getByTestId(T.size);
    expect(await el.innerText(), `${k}: a decimal-unit figure with at most one decimal`).toMatch(/\d+(\.\d)? (B|KB|MB|GB|TB)/);
    got[k] = await exactBytes(el);
    const want = expectedWorktreeKb(w, k) * 1024;
    expect(within(got[k]!, want, 0.05), `${k}: app ${got[k]} B vs du ${want} B (5%)`).toBe(true);
  }
  await expect(rowAt(w.wt.missing).getByTestId(T.size)).toHaveCount(0);

  // The hard link counts once (a double count is ~18 MB) and the symlink is not followed (+20 MB).
  expect(got.links!, 'hard link counted once, symlink not followed').toBeLessThan(13 * MB);
  expect(got.links!, 'positive control: the 8 MB file and the 2 MB asset are counted').toBeGreaterThan(9 * MB);
  // Nested worktrees are not counted twice: main excludes nest and deep, nest excludes deep.
  expect(got.main!, 'main excludes the nested worktrees').toBeLessThan(5 * MB);

  // Shared git data.
  const shared = win().getByTestId(T.shared);
  await expect(shared).toContainText(C.sharedLabel);
  const sharedBytes = await exactBytes(shared.getByTestId(T.size));
  expect(within(sharedBytes, expectedSharedKb(w) * 1024, 0.05), `shared ${sharedBytes} B vs du of .git`).toBe(true);

  // Total: sum of worktrees plus shared, no "at least" once everything is counted.
  const total = win().getByTestId(T.total);
  await expect(total).not.toContainText(/at least/i);
  await expect(total, 'nothing was unreadable, so the total is not marked approximate').not.toContainText('~');
  const sum = Object.values(got).reduce((a, b) => a + b, 0) + sharedBytes;
  expect(within(parseSize(await total.innerText()), sum, 0.06), `total ${await total.innerText()} vs ${sum} B`).toBe(true);

  // Sort by size, largest first; unknown sizes last.
  const before = (await rowPaths()) as string[];
  expect(before[0], 'default order starts with main').toBe(main);
  await win().getByTestId(T.sort).click();
  await expect.poll(async () => (await rowPaths())[0]).toBe(w!.wt.links);
  const after = (await rowPaths()) as string[];
  expect(after.slice(0, 4)).toEqual([w.wt.links, w.wt.nest, w.wt.sib, main]);
  expect(after[after.length - 1], 'the row with no size goes last').toBe(w.wt.missing);
});

/* ═══════════════════════════════ 4. responsiveness ═══════════════════════════════ */

test('4. counting 20,000 files never stalls the main process (event-loop delay under 250 ms)', async () => {
  test.setTimeout(240_000);
  w = await launchWorld({ big: true });
  await openProject(win(), NAMES.big);
  await showGit();
  await expect(win().getByTestId(T.toggle)).toBeVisible();
  expect(BIG_FILE_COUNT).toBe(20_000);

  await startLoopMonitor(w.h.app);
  await expand();
  await expect(rows()).toHaveCount(1);
  await settled();
  const { maxMs, samples } = await stopLoopMonitor(w.h.app);

  const bytes = await exactBytes(rows().first().getByTestId(T.size));
  expect(bytes, 'positive control: the 20,000 files were really counted (each takes at least one 4 KiB block)').toBeGreaterThan(70 * MB);
  expect(samples, 'positive control: the monitor sampled the loop').toBeGreaterThan(0);
  expect(maxMs, `max event-loop delay ${maxMs} ms`).toBeLessThan(250);
});

/* ═══════════════════════════════ 5. persistence ═══════════════════════════════ */

test('5. persistence: sizes survive a restart with their age, and a fresh size is not recounted', async () => {
  test.setTimeout(240_000);
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  await settled();

  const figures = new Map<string, string>();
  for (const p of (await rowPaths()) as string[]) {
    if (p === w.wt.missing) continue;
    figures.set(p, (await rowAt(p).getByTestId(T.size).innerText()).match(/\d+(\.\d)? (B|KB|MB|GB|TB)/)![0]);
  }
  expect(figures.size).toBe(9);
  const sharedBefore = (await win().getByTestId(T.shared).innerText()).match(/\d+(\.\d)? (B|KB|MB|GB|TB)/)![0];

  await relaunch(w.h);
  await gateIpc(w.h.app, SIZE_CH);
  await selectProject(NAMES.main);
  await expand();
  await expect(rows()).toHaveCount(10);

  for (const [p, fig] of figures) {
    const row = rowAt(p);
    await expect(row.getByTestId(T.size), `${p}: the saved figure shows at once`).toContainText(fig);
    await expect(row, `${p}: with its age`).toContainText(AGE);
  }
  await expect(win().getByTestId(T.shared)).toContainText(sharedBefore);
  await win().waitForTimeout(2000);
  expect(await gateRequests(w.h.app, SIZE_CH), 'fresh saved sizes are not recounted when the section is shown').toHaveLength(0);

  // Positive control: Refresh recounts.
  await win().getByTestId(T.refresh).click();
  await expect.poll(async () => (await gateRequests(w!.h.app, SIZE_CH)).length, { timeout: 15_000 }).toBeGreaterThan(0);
});

/* ═══════════════════════════════ 6. cancel ═══════════════════════════════ */

test('6. cancel: switching project during a count cancels it; coming back counts again; no error toast', async () => {
  test.setTimeout(240_000);
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await gateIpc(w.h.app, SIZE_CH);
  await gateIpc(w.h.app, CANCEL_CH);
  await gateHold(w.h.app, SIZE_CH, true);
  await showGit();
  await expand();
  await expect(rowAt(w.main).getByTestId(T.size)).toHaveText(C.calculating);
  await expect.poll(async () => (await gateRequests(w!.h.app, SIZE_CH)).length).toBeGreaterThan(0);
  const first = (await gateRequests(w.h.app, SIZE_CH)) as { ticket: string }[];
  const firstTickets = new Set(first.map((r) => r.ticket));
  expect(firstTickets.size, 'a ticket per counting session').toBeGreaterThan(0);

  await selectProject(NAMES.other);
  await expect.poll(async () => {
    const cancelled = ((await gateRequests(w!.h.app, CANCEL_CH)) as { ticket: string }[]).map((r) => r.ticket);
    return [...firstTickets].every((t) => cancelled.includes(t));
  }, { message: 'every in-flight ticket was cancelled when the project changed' }).toBe(true);

  await selectProject(NAMES.main);
  await expand();
  await expect(rows()).toHaveCount(10);
  await expect.poll(async () => (await gateRequests(w!.h.app, SIZE_CH)).length, { message: 'the count restarted' }).toBeGreaterThan(first.length);
  const second = (await gateRequests(w.h.app, SIZE_CH)) as { ticket: string }[];
  expect(second.slice(first.length).every((r) => !firstTickets.has(r.ticket)), 'the restart uses new tickets').toBe(true);

  await gateHold(w.h.app, SIZE_CH, false);
  await settled();
  await expect(rowAt(w.main).getByTestId(T.size), 'positive control: the restarted count completed').toContainText(/\d+(\.\d)? (B|KB|MB|GB|TB)/);
  const toasts = await toastText();
  expect(toasts.filter((t) => /error|fail|could not|unable|cancel/i.test(t)), `no error toast; toasts: ${JSON.stringify(toasts)}`).toEqual([]);
});

/* ═══════════════════════════════ 7. remove ═══════════════════════════════ */

test('7a. remove a clean worktree: folder, row and its project go; the branch stays', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  await expect(rowAt(w.wt.sib).getByTestId(T.size)).toContainText(/\d/);

  const dlg = await startRemove(w.wt.sib);
  await expect(dlg).toContainText(NAMES.sib);
  await expect(dlg).not.toContainText(C.sizeNotKnown);
  await expect(win().getByTestId(T.removeProjects), 'the discovered project goes with it').toContainText(NAMES.sib);
  await expect(dlg).toContainText(C.projectsWarning);
  await expect(win().getByTestId(T.lossStep), 'a clean worktree has no loss step').toHaveCount(0);

  await win().getByTestId(T.removeConfirm).click();
  await expect(dlg).toBeHidden();
  await expect(rowAt(w.wt.sib)).toHaveCount(0);
  await expect(rows(), 'positive control: the other entries are still listed').toHaveCount(9);
  await expect(rowAt(w.main)).toHaveCount(1);
  expect(existsSync(w.wt.sib), 'the folder is deleted').toBe(false);
  expect(git(w.main, ['branch', '--list', 'sib']).trim(), 'the branch is kept').toContain('sib');
  expect(git(w.main, ['worktree', 'list']), 'git forgot it').not.toContain(NAMES.sib);
  await expect(win().getByTestId('toast').filter({ hasText: 'Removed worktree' })).toHaveCount(1);

  await win().getByTestId('ab-projects').click();
  const sidebarRows = (name: string) => win().locator('[data-testid="project-row"]').filter({ has: win().getByText(name, { exact: true }) });
  await expect(sidebarRows(NAMES.sib), 'its project is gone from the sidebar').toHaveCount(0);
  await expect(sidebarRows(NAMES.main).first(), 'positive control: the main project is still there').toBeVisible();
});

test('7b. remove: the size is "not known yet" while counting', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await gateIpc(w.h.app, SIZE_CH);
  await gateHold(w.h.app, SIZE_CH, true);
  await showGit();
  await expand();
  await expect(rowAt(w.wt.sib).getByTestId(T.size)).toHaveText(C.calculating);
  const dlg = await startRemove(w.wt.sib);
  await expect(dlg).toContainText(C.sizeNotKnown);
  await gateHold(w.h.app, SIZE_CH, false);
});

test('7c. remove a dirty worktree: a second step states "2 modified, 3 untracked files will be lost"', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  const dlg = await startRemove(w.wt.dirty);
  await expect(win().getByTestId(T.lossStep), 'not before the first confirmation').toHaveCount(0);
  await win().getByTestId(T.removeConfirm).click();
  const loss = win().getByTestId(T.lossStep);
  await expect(loss).toBeVisible();
  await expect(dlg, 'the dialog title becomes the loss title').toContainText(C.lossTitle);
  await expect(loss).toContainText(C.lossFiles(2, 3));
  await expect(loss, 'an attached branch has no unreachable-commits warning').not.toContainText(C.lossUnreachable);
  expect(existsSync(w.wt.dirty), 'nothing is removed before the second confirmation').toBe(true);
  await expect(rowAt(w.wt.dirty)).toHaveCount(1);
  await expect(win().getByTestId(T.removeForce)).toHaveText(C.forceConfirm);

  await win().getByTestId(T.removeForce).click();
  await expect(dlg).toBeHidden();
  await expect(rowAt(w.wt.dirty)).toHaveCount(0);
  expect(existsSync(w.wt.dirty)).toBe(false);
  expect(git(w.main, ['branch', '--list', 'dirty']).trim(), 'the branch is kept').toContain('dirty');
});

test('7d. remove a clean detached worktree whose commit is on no branch: the loss step warns', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  const dlg = await startRemove(w.wt.detached);
  await win().getByTestId(T.removeConfirm).click();
  const loss = win().getByTestId(T.lossStep);
  await expect(loss).toBeVisible();
  await expect(loss).toContainText(C.lossUnreachable);
  await expect(loss, 'it is clean: no file counts').not.toContainText(/modified|untracked/);
  await expect(win().getByTestId(T.removeForce)).toHaveText(C.unreachableConfirm);
  expect(existsSync(w.wt.detached), 'nothing removed yet').toBe(true);

  await win().getByTestId(T.removeForce).click();
  await expect(dlg).toBeHidden();
  await expect(rowAt(w.wt.detached)).toHaveCount(0);
  expect(existsSync(w.wt.detached)).toBe(false);
});

test('7e. remove a missing worktree: only the record is cleared', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  const dlg = await startRemove(w.wt.missing);
  await expect(dlg).toContainText('was not found');
  await expect(dlg).toContainText('Only git\'s record of this worktree is cleared. Nothing on disk is touched.');
  await expect(dlg, 'a missing folder has no size to delete').not.toContainText(/This deletes the folder/);
  await win().getByTestId(T.removeConfirm).click();
  await expect(dlg).toBeHidden();
  await expect(rowAt(w.wt.missing)).toHaveCount(0);
  await expect(rows(), 'positive control: the rest remain').toHaveCount(9);
  expect(git(w.main, ['worktree', 'list', '--porcelain'])).not.toContain(w.wt.missing);
  expect(existsSync(w.wt.missing)).toBe(false);
});

test('7f. remove is disabled, with a reason, for main, locked, current and busy worktrees', async () => {
  w = await launchWorld();
  await selectProject(NAMES.sib);
  await expand();
  await expect(rows()).toHaveCount(10);
  const rm = (path: string): Locator => rowAt(path).getByTestId(T.remove);

  await expectTip(rm(w.main), C.mainTip);
  await expectTip(rm(w.wt.locked), C.lockedTip);
  await expectTip(rm(w.wt.sib), C.currentTip);
  await expectTip(rm(w.wt.nest), C.nestedTip);
  await expect(rm(w.wt.space), 'positive control: a worktree inside main, with nothing inside it, is removable').toBeEnabled();
  await expect(rm(w.wt.detached), 'positive control: an ordinary worktree can be removed').toBeEnabled();
  await expect(rm(w.wt.dirty), 'not busy yet').toBeEnabled();

  // A shell metaIDE started in the dirty worktree's project makes it busy.
  const { shellIndex } = await ipc<{ shellIndex: number }>(win(), 'shells:launch-plain', { projectId: await projectId(win(), NAMES.dirty) });
  expect(shellIndex).toBeGreaterThanOrEqual(0);
  await win().getByTestId(T.refresh).click();
  await expectTip(rm(w.wt.dirty), C.busyTip);
  await expect(rm(w.wt.detached), 'positive control: the idle worktree is still removable').toBeEnabled();
});

test('7g. a shell started while the dialog is open blocks the confirm', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  const dlg = await startRemove(w.wt.sib);
  await ipc(win(), 'shells:launch-plain', { projectId: await projectId(win(), NAMES.sib) });
  await win().getByTestId(T.removeConfirm).click();
  await expect(dlg).toContainText(C.blockedBusyNow);
  expect(existsSync(w.wt.sib), 'nothing was removed').toBe(true);
  expect(git(w.main, ['worktree', 'list'])).toContain(NAMES.sib);
  await expect(rowAt(w.wt.sib), 'positive control: the row is still listed').toHaveCount(1);
});

test('7h. remove is refused while a git repository sits inside the folder, even under an ignored folder', async () => {
  w = await launchWorld();
  const clone = join(w.wt.sib, 'vendor-ignored', 'clone');
  mkdirSync(clone, { recursive: true });
  git(clone, ['init', '-q', '-b', 'trunk']);
  writeFileSync(join(clone, 'f.txt'), 'precious\n');
  git(clone, ['add', '-A']);
  git(clone, ['commit', '-q', '-m', 'precious work']);
  appendFileSync(join(w.main, '.git', 'info', 'exclude'), 'vendor-ignored/\n');
  expect(porcelain(w.wt.sib), 'the clone is hidden from git status (ignored), so only the nested scan can find it').toEqual([]);
  expect(existsSync(join(clone, '.git'))).toBe(true);

  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  const dlg = await startRemove(w.wt.sib);
  await expect(dlg, 'the nested repository is listed').toContainText(clone, { timeout: 70_000 });
  await expect(dlg).toContainText(C.nestedTip);
  await expect(win().getByTestId(T.removeConfirm), 'no confirm is offered').toHaveCount(0);
  await expect(win().getByTestId(T.removeForce)).toHaveCount(0);
  await expect(dlg.getByRole('button', { name: C.cancel }), 'positive control: the dialog is live and can be cancelled').toBeEnabled();
  await dlg.getByRole('button', { name: C.cancel }).click();
  await expect(dlg).toBeHidden();
  expect(existsSync(join(clone, 'f.txt')), 'the nested repository is still on disk').toBe(true);
  expect(existsSync(w.wt.sib)).toBe(true);
  await expect(rowAt(w.wt.sib)).toHaveCount(1);
});

test('7i. a size that skipped an unreadable folder is marked approximate, and so is the total', async () => {
  test.skip(process.platform === 'win32', 'chmod 000 does not hide folders on Windows');
  w = await launchWorld();
  const hidden = join(w.wt.sib, 'noaccess');
  mkdirSync(hidden);
  writeFileSync(join(hidden, 'x.txt'), 'x');
  chmodSync(hidden, 0o000);
  unreadable.push(hidden);
  let readable = true;
  try { readdirSync(hidden); } catch { readable = false; }
  expect(readable, 'seed: the folder must really be unreadable (is the suite running as root?)').toBe(false);

  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  await settled();
  const sibTitle = await rowAt(w.wt.sib).getByTestId(T.size).getAttribute('title');
  expect(sibTitle, 'the worktree with the unreadable folder says its size may be low').toContain(C.approximateTip);
  const mainTitle = await rowAt(w.main).getByTestId(T.size).getAttribute('title');
  expect(mainTitle, 'positive control: a fully readable worktree has no such note').not.toContain(C.approximateTip);
  const total = win().getByTestId(T.total);
  await expect(total.getByText('~')).toBeVisible();
  await expect(total.locator('[tabindex="0"]')).toHaveAttribute('title', C.approximateTotalTip);
});

/* ═══════════════════════════════ 8. open as project ═══════════════════════════════ */

test('8. open: a nested worktree becomes one new selected project whose shell starts in it; a discovered one is reused', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  // Disabled where the spec says (control: the sibling's is enabled in the same render).
  await expect(rowAt(w.wt.sib).getByTestId(T.open)).toBeEnabled();
  await expectTip(rowAt(w.main).getByTestId(T.open), C.currentTip);
  await expectTip(rowAt(w.wt.missing).getByTestId(T.open), C.missingTip);

  // Nested worktree: not a project yet; opening adds exactly it.
  expect(await projectsAt(w.wt.nest)).toBe(0);
  const before = await projectCount();
  await rowAt(w.wt.nest).getByTestId(T.open).click();
  await expect.poll(() => win().title(), { timeout: 15000 }).toBe(`${NAMES.nest} — MetaLogix IDE`);
  expect(await projectsAt(w.wt.nest), 'exactly one project at the worktree').toBe(1);
  expect(await projectCount(), 'and no other folder was added').toBe(before + 1);
  await expectShellCwd(await projectId(win(), NAMES.nest), w.wt.nest);

  // A worktree beside the repository was discovered: Open reuses it.
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  expect(await projectsAt(w.wt.sib)).toBe(1);
  const mid = await projectCount();
  await rowAt(w.wt.sib).getByTestId(T.open).click();
  await expect.poll(() => win().title(), { timeout: 15000 }).toBe(`${NAMES.sib} — MetaLogix IDE`);
  expect(await projectCount(), 'nothing added').toBe(mid);
  expect(await projectsAt(w.wt.sib)).toBe(1);

  // A rescan never creates a second project or a second row.
  const { roots } = await ipc<{ roots: { id: number }[] }>(win(), 'roots:list');
  await ipc(win(), 'roots:rescan', { id: roots[0]!.id });
  expect(await projectsAt(w.wt.nest), 'still one project after a rescan').toBe(1);
  expect(await projectsAt(w.wt.sib)).toBe(1);
  await showGit();
  await expand();
  await win().getByTestId(T.refresh).click();
  await expect(rows()).toHaveCount(10);
  await expect(rowAt(w.wt.nest)).toHaveCount(1);
});

/* ═══════════════════════════════ 9. create ═══════════════════════════════ */

async function openCreate(): Promise<Locator> {
  await win().getByTestId(T.newWorktree).click();
  const dlg = win().getByTestId(T.createDialog);
  await expect(dlg).toBeVisible();
  return dlg;
}

test('9a. create: default folder, local exclude, post-checkout hook, inline branch error', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.create);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(1);
  const folder = join(w.create, '.worktrees', 'feature-x');

  const dlg = await openCreate();
  await expect(dlg).toContainText(C.createTitle);
  await win().getByTestId(T.modeNew).click();
  await win().getByTestId(T.branchInput).fill('-bad');
  await expect(win().getByTestId(T.branchError)).toHaveText(C.branchInvalid['leading-dash']);
  expect(existsSync(join(w.create, '.worktrees', '-bad')), 'git never ran, nothing was created').toBe(false);
  expect(git(w.create, ['branch', '--list']), 'no -bad branch').not.toContain('-bad');

  await win().getByTestId(T.branchInput).fill('feature/x');
  await expect(win().getByTestId(T.branchError), 'positive control: a valid name clears the error').toHaveCount(0);
  await expect(win().getByTestId(T.folderInput)).toHaveValue(folder);

  await win().getByTestId(T.createSubmit).click();
  await expect(dlg).toBeHidden({ timeout: 30_000 });
  await expect(rowAt(folder)).toHaveCount(1);
  await expect(rows()).toHaveCount(2);
  expect(existsSync(folder)).toBe(true);
  expect(git(w.create, ['branch', '--list', 'feature/x']).trim()).toContain('feature/x');
  await expect(win().getByTestId('toast').filter({ hasText: 'Created worktree' })).toHaveCount(1);

  expect(readFileSync(join(w.create, '.git', 'info', 'exclude'), 'utf8'), 'the local exclude holds .worktrees/').toContain('.worktrees/');
  expect(porcelain(w.create).filter((e) => e.path.startsWith('.worktrees')), 'the new worktree is not untracked in the main one').toEqual([]);
  expect(existsSync(join(w.create, '.gitignore')), 'a committed .gitignore is never touched').toBe(false);
  expect(readFileSync(w.hookMarker, 'utf8'), 'the post-checkout hook ran in the new worktree').toContain('feature-x');
});

test('9b. create: git refuses a branch that became checked out elsewhere; nothing is created', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.create);
  await showGit();
  await expand();
  const dlg = await openCreate();
  await win().getByTestId(T.modeExisting).click();
  await win().getByTestId(T.branchSelect).selectOption('spare');
  const folder = join(w.create, '.worktrees', 'spare');
  await expect(win().getByTestId(T.folderInput)).toHaveValue(folder);

  // The branch is taken after the dialog read its list: git has the final say.
  git(w.create, ['worktree', 'add', '-q', join(w.outside, 'taker'), 'spare']);
  await win().getByTestId(T.createSubmit).click();
  await expect(win().getByTestId('toast').filter({ hasText: /already (checked out|used by worktree)/i }), "git's error is shown").toHaveCount(1, { timeout: 30_000 });
  await expect(dlg, 'the dialog stays open so the user can fix it').toBeVisible();
  expect(existsSync(folder), 'no folder was created').toBe(false);
  expect(git(w.create, ['worktree', 'list']), 'positive control: the taker really holds the branch').toContain('taker');
  expect(git(w.create, ['worktree', 'list']), 'and git created no worktree at the folder').not.toContain(folder);
});

test('9c. create with "Open as project" opens the new worktree', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.create);
  await showGit();
  await expand();
  const dlg = await openCreate();
  await win().getByTestId(T.modeNew).click();
  await win().getByTestId(T.branchInput).fill('feature-y');
  await win().getByTestId(T.openAfter).check();
  const folder = join(w.create, '.worktrees', 'feature-y');
  expect(await projectsAt(folder)).toBe(0);
  await win().getByTestId(T.createSubmit).click();
  await expect(dlg).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => win().title(), { timeout: 15000 }).toBe('feature-y — MetaLogix IDE');
  expect(await projectsAt(folder)).toBe(1);
  expect(existsSync(folder)).toBe(true);
});

/* ═══════════════════════════════ 10. CLI worktree, unicode paths ═══════════════════════════════ */

test('10a. a worktree made on the command line appears after Refresh', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  const cli = join(dirname(w.main), 'wtmain-cli');

  git(w.main, ['worktree', 'add', '-q', '-b', 'cli', cli]);
  await expect(rowAt(cli), 'not listed until the list refreshes').toHaveCount(0);
  await win().getByTestId(T.refresh).click();
  await expect(rowAt(cli)).toHaveCount(1);
  await expect(rows()).toHaveCount(11);
  await expect(rowAt(cli)).toContainText('cli');
});

test('10b. a path with a space and a non-ASCII character works in Open', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);
  await expect(rowAt(w.wt.space)).toContainText(NAMES.space);

  await rowAt(w.wt.space).getByTestId(T.open).click();
  await expect.poll(() => win().title(), { timeout: 15000 }).toBe(`${NAMES.space} — MetaLogix IDE`);
  expect(await projectsAt(w.wt.space)).toBe(1);
  await expectShellCwd(await projectId(win(), NAMES.space), w.wt.space);
});

test('10c. a path with a space and a non-ASCII character works in Remove', async () => {
  w = await launchWorld();
  await openProject(win(), NAMES.main);
  await showGit();
  await expand();
  await expect(rows()).toHaveCount(10);

  const dlg = await startRemove(w.wt.space);
  await expect(dlg).toContainText(NAMES.space);
  await win().getByTestId(T.removeConfirm).click();
  await expect(dlg).toBeHidden();
  await expect(rowAt(w.wt.space)).toHaveCount(0);
  await expect(rows(), 'positive control: the others remain').toHaveCount(9);
  expect(existsSync(w.wt.space)).toBe(false);
  expect(git(w.main, ['worktree', 'list', '--porcelain'])).not.toContain(NAMES.space);
});
