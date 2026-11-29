/**
 * Real repositories and a real app launch for the Worktrees E2E suite
 * (docs/specs/2026-11-29-0720-git-worktrees.md; plan §9 "Agent 3: E2E").
 *
 * `launchWorld()` starts the app through claude-harness `launch()` (isolated HOME and userData, one
 * watched root = `demoRoot`), then replaces each project's empty `.git` with a real repository and
 * builds, under `git` with the global config switched off (GIT_ENV):
 *
 *   REPO (project "wtmain", branch `trunk`, commit with a 2 MB tracked file) and these worktrees
 *     sibling   <root>/wtmain-sib                 beside the repo, so root discovery finds it
 *     nested    <repo>/.worktrees/nest            inside the repo, discovery never finds it
 *     deep      <repo>/.worktrees/nest/deep       a worktree nested inside the nested one (depth 2)
 *     locked    <root>/wtmain-locked              `git worktree lock`
 *     missing   <root>/wtmain-missing             folder deleted behind git's back
 *     dirty     <root>/wtmain-dirty               2 modified tracked + 3 untracked files
 *     detached  <root>/wtmain-detached            clean, HEAD on a commit no branch holds
 *     links     <root>/wtmain-links               a 8 MB file, a hard link to it, a symlink to a 20 MB outside folder
 *     space     <repo>/.worktrees/sp ace é        a space and a non-ASCII character
 *   OTHER ("wtother")    a plain one-commit repository (second project for switching)
 *   CREATE ("wtcreate")  a repository with NO `.worktrees/` exclude, a `post-checkout` hook, and a free branch `spare`
 *   BIG ("wtbig")        a repository whose ignored `node_modules/` holds 20,000 files
 *   SUPER ("wtsuper")    a repository whose submodule folder `wtsuper/sub` is a project of its own
 *   PLAIN ("wtplain")    a project that is not in a git repository
 *
 * Every seeded-state assumption is asserted at seed time with a message naming the cause (`seedFail`),
 * so a wrong belief fails here and not as a confusing UI assertion.
 *
 * Paths are `realpathSync`ed (macOS tmp is a symlink) because the app matches worktrees to projects
 * by real path.
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { delimiter, join } from 'node:path';
import { baseEnv, closeApp, launch, type Api, type Harness } from './claude-harness';
import { git, porcelain } from './git-repo';

export const NAMES = {
  main: 'wtmain',
  other: 'wtother',
  create: 'wtcreate',
  big: 'wtbig',
  super: 'wtsuper',
  plain: 'wtplain',
  sib: 'wtmain-sib',
  locked: 'wtmain-locked',
  missing: 'wtmain-missing',
  dirty: 'wtmain-dirty',
  detached: 'wtmain-detached',
  links: 'wtmain-links',
  /** Folder names under `<repo>/.worktrees/`. */
  nest: 'nest',
  deep: 'deep',
  space: 'sp ace \u00e9',
} as const;

export const MB = 1_000_000;
const ASSET_BYTES = 2 * MB;
const PAYLOAD = { main: 1.5 * MB, sib: 3 * MB, nest: 5 * MB, deep: 0.5 * MB, links: 8 * MB } as const;
const OUTSIDE_BYTES = 20 * MB;
export const BIG_FILE_COUNT = 20_000;

export type WtKey = 'sib' | 'nest' | 'deep' | 'locked' | 'missing' | 'dirty' | 'detached' | 'links' | 'space';

export interface WtWorld {
  h: Harness;
  /** Real path of the main worktree of REPO. */
  main: string;
  wt: Record<WtKey, string>;
  /** `<main>/.worktrees` */
  parent: string;
  other: string;
  create: string;
  big: string;
  superRepo: string;
  submodule: string;
  plain: string;
  /** Short (7) hash HEAD of the detached worktree shows after "detached". */
  detachedHash: string;
  /** Where CREATE's post-checkout hook appends the working directory it ran in. */
  hookMarker: string;
  outside: string;
}

function seedFail(what: string, why: string): never {
  throw new Error(`worktree-fixture: ${what}: ${why}`);
}

function must(cond: boolean, what: string, why: string): void {
  if (!cond) seedFail(what, why);
}

export function ipc<T = unknown>(win: Page, channel: string, request?: unknown): Promise<T> {
  return win.evaluate(
    async (a) => (await (window as unknown as { api: Api }).api.invoke(a.channel, a.request)) as unknown,
    { channel, request },
  ) as Promise<T>;
}

/* ───────────────────────────── du ───────────────────────────── */

/** `du -sk` of one path, in KiB (allocated space). */
export function duKb(path: string): number {
  const out = execFileSync('du', ['-sk', '--', path], { encoding: 'utf8' });
  return Number(out.split('\t')[0]);
}

/**
 * `du -sk` of a worktree with the spec's exclusions applied: the tree minus its own git metadata and
 * minus every nested worktree. Subtraction (not `--exclude`) so it is identical on GNU and macOS du.
 */
export function expectedKb(root: string, excluded: string[]): number {
  let kb = duKb(root);
  for (const rel of excluded) kb -= duKb(join(root, rel));
  return kb;
}

export function expectedWorktreeKb(w: WtWorld, key: 'main' | WtKey): number {
  switch (key) {
    case 'main': return expectedKb(w.main, ['.git', join('.worktrees', NAMES.nest), join('.worktrees', NAMES.space)]);
    case 'nest': return expectedKb(w.wt.nest, ['.git', NAMES.deep]);
    default: return expectedKb(w.wt[key], ['.git']);
  }
}

/** The common git folder, which holds the admin folder git keeps for every linked worktree. */
export function expectedSharedKb(w: WtWorld): number {
  return duKb(join(w.main, '.git'));
}

/* ───────────────────────────── seeding ───────────────────────────── */

function rand(path: string, bytes: number): void {
  writeFileSync(path, randomBytes(bytes));
}

function initTrunk(dir: string): void {
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  git(dir, ['init', '-q', '-b', 'trunk']);
}

function commit(dir: string, msg: string): void {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', msg]);
}

function addExclude(repo: string, lines: string[]): void {
  const file = join(repo, '.git', 'info', 'exclude');
  mkdirSync(join(repo, '.git', 'info'), { recursive: true });
  writeFileSync(file, `${lines.join('\n')}\n`);
}

function worktreePaths(repo: string): string[] {
  return git(repo, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));
}

/** Tracked `tracked1.txt`, `tracked2.txt` (for the dirty worktree to modify), a 2 MB asset, one commit on `trunk`. */
function seedBaseRepo(dir: string): void {
  initTrunk(dir);
  writeFileSync(join(dir, 'README.md'), '# fixture\n');
  writeFileSync(join(dir, 'tracked1.txt'), 'one\n');
  writeFileSync(join(dir, 'tracked2.txt'), 'two\n');
  rand(join(dir, 'assets.dat'), ASSET_BYTES);
  commit(dir, 'baseline');
}

function seedMainRepo(w: WtWorld): void {
  const { main, wt } = w;
  seedBaseRepo(main);
  // Ignored payloads: sizes must include ignored files, and the main worktree must stay clean.
  addExclude(main, ['*.bin', '.worktrees/', 'deep/', 'outside-link']);
  rand(join(main, 'payload.bin'), PAYLOAD.main);

  mkdirSync(w.parent, { recursive: true });
  git(main, ['worktree', 'add', '-q', '-b', 'sib', wt.sib]);
  git(main, ['worktree', 'add', '-q', '-b', 'nest', wt.nest]);
  git(wt.nest, ['worktree', 'add', '-q', '-b', 'deep', wt.deep]);
  git(main, ['worktree', 'add', '-q', '-b', 'lock-b', wt.locked]);
  git(main, ['worktree', 'lock', '--reason', 'e2e', wt.locked]);
  git(main, ['worktree', 'add', '-q', '-b', 'missing-b', wt.missing]);
  git(main, ['worktree', 'add', '-q', '-b', 'dirty', wt.dirty]);
  git(main, ['worktree', 'add', '-q', '-b', 'links', wt.links]);
  git(main, ['worktree', 'add', '-q', '-b', 'uni', wt.space]);
  git(main, ['worktree', 'add', '-q', '--detach', wt.detached]);

  rand(join(wt.sib, 'payload.bin'), PAYLOAD.sib);
  rand(join(wt.nest, 'payload.bin'), PAYLOAD.nest);
  rand(join(wt.deep, 'payload.bin'), PAYLOAD.deep);

  // dirty: 2 modified tracked files, 3 untracked (none ignored).
  writeFileSync(join(wt.dirty, 'tracked1.txt'), 'one changed\n');
  writeFileSync(join(wt.dirty, 'tracked2.txt'), 'two changed\n');
  for (const n of ['u1.txt', 'u2.txt', 'u3.txt']) writeFileSync(join(wt.dirty, n), `${n}\n`);

  // detached: a commit no branch holds, then a clean tree.
  git(wt.detached, ['commit', '-q', '--allow-empty', '-m', 'orphan commit']);

  // links: one big file, a hard link to it, a symlink to a big folder outside.
  const big = join(wt.links, 'big.bin');
  rand(big, PAYLOAD.links);
  linkSync(big, join(wt.links, 'big-link.bin'));
  mkdirSync(w.outside, { recursive: true });
  rand(join(w.outside, 'huge.dat'), OUTSIDE_BYTES);
  symlinkSync(w.outside, join(wt.links, 'outside-link'));

  // missing: the folder disappears behind git's back (a drive that is not mounted).
  rmSync(wt.missing, { recursive: true, force: true });
}

function assertMainRepo(w: WtWorld): void {
  const { main, wt } = w;
  const listed = worktreePaths(main);
  for (const [key, path] of Object.entries(wt)) {
    must(listed.includes(path), `worktree ${key}`, `git worktree list lacks ${path}; it printed ${JSON.stringify(listed)}`);
  }
  must(listed.length === 1 + Object.keys(wt).length, 'worktree count', `expected ${1 + Object.keys(wt).length}, git lists ${listed.length}`);
  must(porcelain(main).length === 0, 'main is clean', `status: ${JSON.stringify(porcelain(main))}; ignored payload and .worktrees/ must not show`);
  must(readFileSync(join(main, '.git', 'info', 'exclude'), 'utf8').includes('.worktrees/'), 'main exclude', 'the main repo must already exclude .worktrees/ so only CREATE tests the app adding it');
  must(!existsSync(wt.missing), 'missing folder', 'the missing worktree folder still exists');
  must(git(main, ['worktree', 'list', '--porcelain']).includes('locked e2e'), 'locked', 'the lock reason is missing from the list');

  const d = porcelain(wt.dirty);
  must(d.filter((e) => e.xy === ' M').length === 2, 'dirty modified', `expected exactly 2 modified, got ${JSON.stringify(d)}`);
  must(d.filter((e) => e.xy === '??').length === 3, 'dirty untracked', `expected exactly 3 untracked, got ${JSON.stringify(d)}`);
  must(d.length === 5, 'dirty only', `unexpected extra status entries ${JSON.stringify(d)}`);

  must(porcelain(wt.detached).length === 0, 'detached clean', 'the detached worktree must be clean so only the unreachable commit asks for the loss step');
  must(git(wt.detached, ['for-each-ref', '--contains', 'HEAD', '--format=%(refname:short)', 'refs/heads']).trim() === '', 'detached unreachable', 'HEAD of the detached worktree is on a branch; it must be reachable from none');
  must(git(wt.detached, ['symbolic-ref', '-q', 'HEAD'], [1]).trim() === '', 'detached', 'HEAD is attached to a branch');

  for (const k of ['sib', 'nest', 'deep', 'links', 'space', 'locked'] as const) {
    must(porcelain(wt[k]).length === 0, `${k} clean`, `status: ${JSON.stringify(porcelain(wt[k]))}`);
  }

  const a = lstatSync(join(wt.links, 'big.bin'));
  const b = lstatSync(join(wt.links, 'big-link.bin'));
  must(a.ino === b.ino && a.nlink === 2, 'hard link', `nlink=${a.nlink}, same inode=${a.ino === b.ino}`);
  must(lstatSync(join(wt.links, 'outside-link')).isSymbolicLink(), 'symlink', 'outside-link is not a symlink');

  // Sizes must be tell-apart-able for the sort test, and the hard link / symlink must matter.
  const kb = (k: 'main' | WtKey): number => expectedWorktreeKb(w, k);
  const links = kb('links');
  const doubled = (ASSET_BYTES + 2 * PAYLOAD.links) / 1024;
  const followed = (ASSET_BYTES + PAYLOAD.links + OUTSIDE_BYTES) / 1024;
  must(links < (ASSET_BYTES + PAYLOAD.links) / 1024 * 1.1, 'links size', `du says ${links} KiB; a once-counted hard link must stay near ${(ASSET_BYTES + PAYLOAD.links) / 1024} KiB`);
  must(links * 1.05 < doubled && links * 1.05 < followed, 'links discriminate', `du ${links} KiB is too near the double-counted ${doubled} or symlink-followed ${followed} figure to tell them apart within 5%`);
  const order = [kb('links'), kb('nest'), kb('sib'), kb('main'), kb('locked')];
  for (let i = 0; i + 1 < order.length; i++) {
    must(order[i]! > order[i + 1]! * 1.1, 'size order', `links>nest>sib>main>locked by >10%: ${JSON.stringify(order)}`);
  }
  must(duKb(join(wt.nest, NAMES.deep)) > 0, 'deep present', 'the depth-2 worktree has no content, so exclusion proves nothing');
  must(expectedSharedKb(w) > 1000, 'shared size', 'the common git folder is too small for a 5% comparison');
}

function seedCreateRepo(w: WtWorld): void {
  const dir = w.create;
  seedBaseRepo(dir);
  git(dir, ['branch', 'spare']);
  mkdirSync(w.outside, { recursive: true });
  const hook = join(dir, '.git', 'hooks', 'post-checkout');
  mkdirSync(join(dir, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\nprintf '%s\\n' "$PWD" >> '${w.hookMarker}'\n`);
  chmodSync(hook, 0o755);

  // Positive controls for the later negative assertions, proven on a throwaway worktree:
  //  1. without the exclude, a worktree under .worktrees/ shows as untracked in the main worktree;
  //  2. the hook fires on a plain `git worktree add`.
  const ctl = join(dir, '.worktrees', 'ctl');
  git(dir, ['worktree', 'add', '-q', '-b', 'ctl', ctl]);
  must(porcelain(dir).some((e) => e.xy === '??' && e.path.startsWith('.worktrees/')), 'create control: untracked',
    `without an exclude .worktrees/ must show as untracked; status: ${JSON.stringify(porcelain(dir))}`);
  must(existsSync(w.hookMarker) && readFileSync(w.hookMarker, 'utf8').includes('ctl'), 'create control: hook',
    'the post-checkout hook did not fire on a plain `git worktree add`');
  git(dir, ['worktree', 'remove', '--force', ctl]);
  git(dir, ['branch', '-D', 'ctl']);
  rmSync(join(dir, '.worktrees'), { recursive: true, force: true });
  rmSync(w.hookMarker, { force: true });
  must(porcelain(dir).length === 0, 'create clean', `status after control cleanup: ${JSON.stringify(porcelain(dir))}`);
  must(!existsSync(join(dir, '.git', 'info', 'exclude')) || !readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8').includes('.worktrees'),
    'create exclude', 'CREATE must start without a .worktrees exclude so the app adding it is observable');
  must(git(dir, ['worktree', 'list']).trim().split('\n').length === 1, 'create worktrees', 'CREATE must start with only its main worktree');
}

function seedBigRepo(w: WtWorld): void {
  const dir = w.big;
  seedBaseRepo(dir);
  addExclude(dir, ['node_modules/']);
  let n = 0;
  for (let d = 0; d < 100; d++) {
    const sub = join(dir, 'node_modules', `pkg${d}`);
    mkdirSync(sub, { recursive: true });
    for (let f = 0; f < BIG_FILE_COUNT / 100; f++) {
      writeFileSync(join(sub, `f${f}.js`), `module.exports=${f};\n`);
      n++;
    }
  }
  must(n === BIG_FILE_COUNT, 'big count', `wrote ${n} files`);
  const onDisk = readdirSync(join(dir, 'node_modules')).reduce((a, p) => a + readdirSync(join(dir, 'node_modules', p)).length, 0);
  must(onDisk === BIG_FILE_COUNT, 'big on disk', `found ${onDisk} files`);
  must(porcelain(dir).length === 0, 'big clean', 'node_modules must be ignored');
}

async function seedSubmoduleProject(w: WtWorld): Promise<void> {
  const source = join(w.outside, 'sub-source');
  mkdirSync(source, { recursive: true });
  git(source, ['init', '-q', '-b', 'trunk']);
  writeFileSync(join(source, 'f.txt'), 'f\n');
  commit(source, 'sub baseline');

  mkdirSync(w.superRepo, { recursive: true });
  seedBaseRepo(w.superRepo);
  git(w.superRepo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, 'sub']);
  git(w.superRepo, ['commit', '-q', '-m', 'add submodule']);
  must(existsSync(join(w.superRepo, 'sub', '.git')), 'submodule', 'sub has no .git entry');
  must(git(join(w.superRepo, 'sub'), ['rev-parse', '--show-superproject-working-tree']).trim() !== '', 'submodule', 'git does not see sub as inside a superproject');

  const { project } = await ipc<{ project: { path: string; name: string } }>(w.h.win, 'projects:ensure-for-file', { path: join(w.submodule, 'f.txt') });
  must(realpathSync.native(project.path) === w.submodule, 'submodule project',
    `projects:ensure-for-file made a project at ${project.path}, expected ${w.submodule}; the submodule scenario needs a project whose folder is the submodule`);
}

/**
 * Launches the app and builds the whole world (`big: true` also writes the 20,000-file BIG repository, which takes seconds). The app is left with the main REPO project NOT yet
 * opened or selected; `roots:rescan` has run after seeding, so the sibling worktrees are projects.
 */
export async function launchWorld(opts: { big?: boolean } = {}): Promise<WtWorld> {
  const h = await launch([NAMES.main, NAMES.other, NAMES.create, NAMES.big]);
  try {
    const root = realpathSync.native(h.demoRoot);
    const outside = join(realpathSync.native(h.isolatedHome), 'outside');
    const main = join(root, NAMES.main);
    const parent = join(main, '.worktrees');
    const w: WtWorld = {
      h,
      main,
      parent,
      wt: {
        sib: join(root, NAMES.sib),
        nest: join(parent, NAMES.nest),
        deep: join(parent, NAMES.nest, NAMES.deep),
        locked: join(root, NAMES.locked),
        missing: join(root, NAMES.missing),
        dirty: join(root, NAMES.dirty),
        detached: join(root, NAMES.detached),
        links: join(root, NAMES.links),
        space: join(parent, NAMES.space),
      },
      other: join(root, NAMES.other),
      create: join(root, NAMES.create),
      big: join(root, NAMES.big),
      // Outside the watched root: ensure-for-file then adds the submodule folder itself as a root + project.
      superRepo: join(outside, NAMES.super),
      submodule: join(outside, NAMES.super, 'sub'),
      plain: join(root, NAMES.plain),
      detachedHash: '',
      hookMarker: join(outside, 'hook-marker.txt'),
      outside,
    };
    mkdirSync(outside, { recursive: true });

    seedMainRepo(w);
    w.detachedHash = git(w.wt.detached, ['rev-parse', '--short=7', 'HEAD']).trim();
    must(/^[0-9a-f]{7}$/.test(w.detachedHash), 'detached hash', `got ${JSON.stringify(w.detachedHash)}`);
    seedBaseRepo(w.other);
    seedCreateRepo(w);
    if (opts.big) seedBigRepo(w);

    const { roots } = await ipc<{ roots: { id: number; path: string }[] }>(h.win, 'roots:list');
    must(roots.length === 1, 'roots', `expected the one demo root, got ${roots.length}`);
    const rootId = roots[0]!.id;
    await ipc(h.win, 'projects:create', { rootId, name: NAMES.plain, initGit: false });
    must(existsSync(w.plain) && !existsSync(join(w.plain, '.git')), 'plain project', 'the plain project folder must exist and hold no .git');
    await ipc(h.win, 'roots:rescan', { id: rootId });
    await seedSubmoduleProject(w);

    assertMainRepo(w);

    const { projects } = await ipc<{ projects: { name: string; path: string }[] }>(h.win, 'projects:list');
    const names = projects.map((p) => p.name);
    for (const n of [NAMES.main, NAMES.other, NAMES.create, NAMES.big, NAMES.plain, NAMES.sib, NAMES.locked, NAMES.dirty, NAMES.detached, NAMES.links]) {
      must(names.includes(n), `project ${n}`, `root discovery did not find it; projects: ${JSON.stringify(names)}`);
    }
    for (const n of [NAMES.nest, NAMES.deep, NAMES.space, NAMES.missing]) {
      must(!names.includes(n), `project ${n}`, 'it must NOT be a project before "Open as project" (nested in a repo, or missing)');
    }
    return w;
  } catch (e) {
    await closeApp(h.app);
    h.cleanup();
    throw e;
  }
}

/** Closes the app and starts it again on the SAME userData and HOME, so persisted state is what the next run sees. */
export async function relaunch(h: Harness): Promise<void> {
  await closeApp(h.app);
  const app = await electron.launch({
    ...(process.env.METAIDE_PACKAGED_APP ? { executablePath: process.env.METAIDE_PACKAGED_APP } : {}),
    args: [...(process.env.METAIDE_PACKAGED_APP ? [] : ['.']), `--user-data-dir=${join(h.isolatedHome, 'userData')}`],
    env: {
      ...baseEnv(),
      HOME: h.isolatedHome,
      ...(process.platform === 'win32' ? { USERPROFILE: h.isolatedHome } : { SHELL: '/bin/bash' }),
      PATH: `${join(h.isolatedHome, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
      METAIDE_TEST_MODE: '1',
      METAIDE_CLAUDE_PERMISSION_MODE: 'bypass',
      METAIDE_DEFAULT_LAUNCH_FIRST: JSON.stringify({ argv: [h.shimPath], env: {} }),
      METAIDE_DEFAULT_LAUNCH_SUBSEQUENT: JSON.stringify({ argv: [h.shimPath, '--continue'], env: {} }),
    },
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1400, 900); });
  h.app = app;
  h.win = win;
}

/* ───────────────────────────── main-process probes ───────────────────────────── */

/** Holds or counts one IPC channel in the main process (swaps ipcMain's private handler map entry). */
export async function gateIpc(app: ElectronApplication, channel: string): Promise<void> {
  await app.evaluate(({ ipcMain }, ch) => {
    type Fn = (e: unknown, ...args: unknown[]) => unknown;
    const map = (ipcMain as unknown as { _invokeHandlers?: Map<string, Fn> })._invokeHandlers;
    if (!map || !map.has(ch)) throw new Error(`gateIpc: ipcMain._invokeHandlers has no "${ch}" (Electron internals changed, or the channel is not registered); the gate cannot be installed`);
    const orig = map.get(ch)!;
    const gate = { requests: [] as unknown[], held: false, waiters: [] as Array<() => void> };
    const g = globalThis as unknown as { __wtGates?: Record<string, typeof gate> };
    g.__wtGates = { ...(g.__wtGates ?? {}), [ch]: gate };
    map.set(ch, async (e: unknown, ...args: unknown[]) => {
      gate.requests.push(args[0]);
      if (gate.held) await new Promise<void>((r) => gate.waiters.push(r));
      return orig(e, ...args);
    });
  }, channel);
}

export async function gateRequests(app: ElectronApplication, channel: string): Promise<unknown[]> {
  return app.evaluate((_e, ch) => [...(globalThis as unknown as { __wtGates: Record<string, { requests: unknown[] }> }).__wtGates[ch]!.requests], channel);
}

export async function gateHold(app: ElectronApplication, channel: string, held: boolean): Promise<void> {
  await app.evaluate((_e, a) => {
    const gate = (globalThis as unknown as { __wtGates: Record<string, { held: boolean; waiters: Array<() => void> }> }).__wtGates[a.ch]!;
    gate.held = a.held;
    if (!a.held) gate.waiters.splice(0).forEach((r) => r());
  }, { ch: channel, held });
}

/** Starts a main-process event-loop delay histogram (10 ms resolution). */
export async function startLoopMonitor(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const ph = (process as unknown as { getBuiltinModule: (n: string) => unknown }).getBuiltinModule('node:perf_hooks');
    const hist = (ph as { monitorEventLoopDelay: (o: { resolution: number }) => { enable: () => void } }).monitorEventLoopDelay({ resolution: 10 });
    hist.enable();
    (globalThis as unknown as { __wtLoop?: unknown }).__wtLoop = hist;
  });
}

/** Stops the monitor; returns the maximum delay in ms and the sample count (a positive control that it ran). */
export async function stopLoopMonitor(app: ElectronApplication): Promise<{ maxMs: number; samples: number }> {
  return app.evaluate(() => {
    const hist = (globalThis as unknown as { __wtLoop?: { disable: () => void; max: number; count: number } }).__wtLoop;
    if (!hist) throw new Error('loop monitor was never started');
    hist.disable();
    return { maxMs: hist.max / 1e6, samples: hist.count };
  });
}
