import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { listBranches, listWorktrees, requestSize } from '@main/git/worktrees/worktree-service';
import { WorkspaceMethods } from '@shared/p2p-workspace-contract';
import type { WorktreeEntry, WorktreeListResult } from '@shared/worktree-types';
import { git, stubGitEnv } from '../temp-repo';
import { addWorktree, fixture, type Fixture } from './fixture';

let f: Fixture;
beforeEach(() => { stubGitEnv(); f = fixture(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

const posix = process.platform !== 'win32';

function ok(r: WorktreeListResult): Extract<WorktreeListResult, { kind: 'ok' }> {
  if (r.kind !== 'ok') throw new Error(`expected ok, got ${r.kind}`);
  return r;
}
const byName = (r: WorktreeListResult, name: string): WorktreeEntry => {
  const e = ok(r).worktrees.find((w) => w.name === name);
  if (!e) throw new Error(`no entry ${name}`);
  return e;
};

describe('listWorktrees', () => {
  it('lists every worktree with branch, detached, lock and main flags', async () => {
    addWorktree(f.main, join(f.base, 'feat'), 'feat');
    addWorktree(f.main, join(f.base, 'det'), null);
    addWorktree(f.main, join(f.base, 'lk'), 'lk');
    git(f.main, 'worktree', 'lock', '--reason', 'usb', join(f.base, 'lk'));
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const r = await listWorktrees(f.deps, p);
    const sha = git(f.main, 'rev-parse', 'HEAD').trim();
    expect(byName(r, 'proj')).toEqual({ path: f.main, name: 'proj', head: sha, branch: 'main', isMain: true, isCurrent: true, isBare: false, locked: null, missing: false, busy: false, hasNestedWorktree: false, size: null });
    expect(byName(r, 'feat')).toMatchObject({ path: join(f.base, 'feat'), branch: 'feat', isMain: false, isCurrent: false, locked: null });
    expect(byName(r, 'det')).toMatchObject({ branch: null, head: sha });
    expect(byName(r, 'lk').locked).toEqual({ reason: 'usb' });
  });

  it('flags a worktree that holds another listed worktree at any depth, not its prefix sibling or the nested one', async () => {
    const wt2 = join(f.base, 'wt2');
    addWorktree(f.main, wt2, 'wt2');
    addWorktree(f.main, join(f.base, 'wt'), 'wt');
    addWorktree(f.main, join(wt2, '.worktrees', 'deep', 'y'), 'y');
    const r = await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(byName(r, 'wt2').hasNestedWorktree).toBe(true);
    expect(byName(r, 'proj').hasNestedWorktree).toBe(false);
    expect(byName(r, 'wt').hasNestedWorktree).toBe(false);
    expect(byName(r, 'y').hasNestedWorktree).toBe(false);
  });

  it.runIf(posix)('flags nesting by real path when a worktree is listed through a symlinked parent', async () => {
    const wt2 = join(f.base, 'wt2');
    addWorktree(f.main, wt2, 'wt2');
    symlinkSync(wt2, join(f.base, 'link'));
    addWorktree(f.main, join(f.base, 'link', 'y'), 'y');
    const r = await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(byName(r, 'wt2').hasNestedWorktree).toBe(true);
  });

  it('marks the linked worktree current when viewed from its project, and the same list otherwise', async () => {
    addWorktree(f.main, join(f.base, 'feat'), 'feat');
    const mainP = f.projects.upsert(f.rootId, f.main, 'proj');
    const featP = f.projects.upsert(f.rootId, join(f.base, 'feat'), 'feat');
    const fromMain = ok(await listWorktrees(f.deps, mainP));
    const fromFeat = ok(await listWorktrees(f.deps, featP));
    expect(fromFeat.worktrees.map((w) => w.path)).toEqual(fromMain.worktrees.map((w) => w.path));
    expect(fromFeat.worktrees.filter((w) => w.isCurrent).map((w) => w.name)).toEqual(['feat']);
    expect(fromFeat.shared.path).toBe(join(f.main, '.git'));
    expect(fromMain.shared.path).toBe(join(f.main, '.git'));
    expect(fromFeat.defaultParent).toBe(join(f.main, '.worktrees'));
    expect(fromFeat.head).toEqual({ branch: 'feat', sha: git(f.main, 'rev-parse', 'HEAD').trim() });
  });

  it('marks the containing worktree current for a project in a subfolder', async () => {
    mkdirSync(join(f.main, 'pkg'));
    const p = f.projects.upsert(f.rootId, join(f.main, 'pkg'), 'pkg');
    const r = ok(await listWorktrees(f.deps, p));
    expect(r.worktrees.find((w) => w.isCurrent)?.path).toBe(f.main);
  });

  it.skipIf(!posix)('matches current through a symlinked project path', async () => {
    symlinkSync(f.main, join(f.base, 'alias'));
    const p = f.projects.upsert(f.rootId, join(f.base, 'alias'), 'alias');
    expect(ok(await listWorktrees(f.deps, p)).worktrees.find((w) => w.isCurrent)?.path).toBe(f.main);
  });

  it('marks a worktree whose folder is gone as missing', async () => {
    addWorktree(f.main, join(f.base, 'gone'), 'gone');
    rmSync(join(f.base, 'gone'), { recursive: true, force: true });
    const r = await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(byName(r, 'gone')).toMatchObject({ missing: true, path: join(f.base, 'gone') });
    expect(byName(r, 'proj').missing).toBe(false);
  });

  it('marks an entry missing when its folder is gone even if git does not call it prunable', async () => {
    const runGit: typeof f.deps.runGit = async (cwd, args, opts) => {
      const r = await f.deps.runGit(cwd, args, opts);
      if (args[0] !== 'worktree') return r;
      const extra = `worktree ${join(f.base, 'unmounted')}\0HEAD ${'c'.repeat(40)}\0branch refs/heads/x\0\0`;
      return { ...r, stdout: Buffer.concat([r.stdout, Buffer.from(extra)]) };
    };
    const r = await listWorktrees({ ...f.deps, runGit }, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(byName(r, 'unmounted').missing).toBe(true);
  });

  it('marks busy only the worktree that holds a live project (folder or subfolder)', async () => {
    addWorktree(f.main, join(f.base, 'wt'), 'wt');
    addWorktree(f.main, join(f.base, 'wt2'), 'wt2');
    mkdirSync(join(f.base, 'wt', 'sub'));
    const subP = f.projects.upsert(f.rootId, join(f.base, 'wt', 'sub'), 'sub');
    f.live.push(subP.id, 9999);
    const r = await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(byName(r, 'wt').busy).toBe(true);
    expect(byName(r, 'wt2').busy).toBe(false);
  });

  it('orders the main worktree first, then by path', async () => {
    addWorktree(f.main, join(f.base, 'b'), 'b');
    addWorktree(f.main, join(f.base, 'a'), 'a');
    addWorktree(f.main, join(f.main, '.worktrees', 'n'), 'n');
    const r = ok(await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj')));
    expect(r.worktrees.map((w) => w.path)).toEqual([f.main, join(f.base, 'a'), join(f.base, 'b'), join(f.main, '.worktrees', 'n')]);
  });

  it('attaches saved sizes and deletes saved rows of worktrees no longer listed', async () => {
    addWorktree(f.main, join(f.base, 'a'), 'a');
    const common = join(f.main, '.git');
    const snap = { bytes: 5, approximate: false, partial: false, countedAt: 9 };
    f.sizes.upsert({ path: join(f.base, 'a'), commonDir: common, kind: 'worktree' }, snap);
    f.sizes.upsert({ path: common, commonDir: common, kind: 'shared' }, { ...snap, bytes: 7 });
    f.sizes.upsert({ path: join(f.base, 'old'), commonDir: common, kind: 'worktree' }, snap);
    f.sizes.upsert({ path: '/elsewhere/x', commonDir: '/elsewhere/.git', kind: 'worktree' }, snap);
    const r = ok(await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj')));
    expect(byName(r, 'a').size).toEqual(snap);
    expect(r.shared).toEqual({ path: common, size: { ...snap, bytes: 7 } });
    expect([...f.sizes.getMany([join(f.base, 'old'), '/elsewhere/x']).keys()]).toEqual(['/elsewhere/x']);
  });

  it('reports hasCommits:false and a null sha in an empty repository', async () => {
    const empty = join(f.base, 'empty');
    mkdirSync(empty);
    git(empty, 'init', '-q', '-b', 'main');
    const r = ok(await listWorktrees(f.deps, f.projects.upsert(f.rootId, empty, 'empty')));
    expect(r.hasCommits).toBe(false);
    expect(r.head).toEqual({ branch: 'main', sha: null });
  });

  it('says not-repo for a folder outside git, and passes version failures through', async () => {
    const plain = join(f.base, 'plain');
    mkdirSync(plain);
    const p = f.projects.upsert(f.rootId, plain, 'plain');
    expect(await listWorktrees(f.deps, p)).toEqual({ kind: 'not-repo' });
    expect(await listWorktrees({ ...f.deps, gitVersion: async () => 'git-too-old' }, p)).toEqual({ kind: 'git-too-old' });
    expect(await listWorktrees({ ...f.deps, gitVersion: async () => 'git-missing' }, p)).toEqual({ kind: 'git-missing' });
  });

  it('lists paths with spaces, unicode and a newline', async () => {
    const odd = [join(f.base, 'with space'), join(f.base, 'ünï'), ...(posix ? [join(f.base, 'new\nline')] : [])];
    odd.forEach((p, i) => addWorktree(f.main, p, `b${i}`));
    const r = ok(await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj')));
    expect(r.worktrees.map((w) => w.path)).toEqual(expect.arrayContaining(odd));
    expect(r.worktrees.every((w) => !w.missing)).toBe(true);
  });

  it('runs no write commands while listing', async () => {
    addWorktree(f.main, join(f.base, 'a'), 'a');
    await listWorktrees(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'));
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });
});

describe('requestSize', () => {
  it('counts a listed worktree, excluding worktrees nested in it at any depth', async () => {
    const nested = join(f.main, '.worktrees', 'deep', 'x');
    addWorktree(f.main, nested, 'x');
    addWorktree(f.main, join(f.base, 'side'), 'side');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const result = await requestSize(f.deps, p, { kind: 'worktree', path: f.main }, 't');
    expect(result.status).toBe('ok');
    expect(f.countCalls).toEqual([{
      key: { path: f.main, commonDir: join(f.main, '.git'), kind: 'worktree' },
      data: { root: f.main, exclude: [nested], platform: process.platform },
      ticket: 't',
    }]);
  });

  it('counts the shared git data at the common dir', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await requestSize(f.deps, p, { kind: 'shared' }, 't');
    const common = join(f.main, '.git');
    expect(f.countCalls[0]!.key).toEqual({ path: common, commonDir: common, kind: 'shared' });
    expect(f.countCalls[0]!.data.root).toBe(common);
  });

  it.each([
    ['an unlisted folder', (b: string) => join(b, 'notawt')],
    ['an escape through ..', (b: string) => join(b, 'proj', '..', 'notawt')],
    ['the repository parent', (b: string) => b],
    ['a subfolder of a worktree', (b: string) => join(b, 'proj', 'sub')],
  ])('refuses %s without counting', async (_label, pathOf) => {
    mkdirSync(join(f.base, 'notawt'), { recursive: true });
    mkdirSync(join(f.main, 'sub'), { recursive: true });
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await requestSize(f.deps, p, { kind: 'worktree', path: pathOf(f.base) }, 't')).toEqual({ status: 'failed', reason: 'error' });
    expect(f.countCalls).toEqual([]);
  });

  it.skipIf(!posix)('accepts a symlink to a listed worktree and counts the real path', async () => {
    addWorktree(f.main, join(f.base, 'a'), 'a');
    symlinkSync(join(f.base, 'a'), join(f.base, 'alias'));
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await requestSize(f.deps, p, { kind: 'worktree', path: join(f.base, 'alias') }, 't');
    expect(f.countCalls[0]!.data.root).toBe(join(f.base, 'a'));
  });

  it.skipIf(!posix)('refuses a symlink that points outside every worktree', async () => {
    mkdirSync(join(f.base, 'outside'));
    symlinkSync(join(f.base, 'outside'), join(f.main, 'escape'));
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect((await requestSize(f.deps, p, { kind: 'worktree', path: join(f.main, 'escape') }, 't')).status).toBe('failed');
  });

  it('refuses a missing worktree', async () => {
    addWorktree(f.main, join(f.base, 'gone'), 'gone');
    rmSync(join(f.base, 'gone'), { recursive: true, force: true });
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect((await requestSize(f.deps, p, { kind: 'worktree', path: join(f.base, 'gone') }, 't')).status).toBe('failed');
    expect(f.countCalls).toEqual([]);
  });

  it('refuses when the project is not in a repository', async () => {
    mkdirSync(join(f.base, 'plain'));
    const p = f.projects.upsert(f.rootId, join(f.base, 'plain'), 'plain');
    expect(await requestSize(f.deps, p, { kind: 'shared' }, 't')).toEqual({ status: 'failed', reason: 'error' });
  });
});

describe('listBranches', () => {
  it('lists local branches only, with where each is checked out', async () => {
    addWorktree(f.main, join(f.base, 'feat'), 'feat');
    git(f.main, 'branch', 'free');
    git(f.main, 'update-ref', 'refs/remotes/origin/remote-only', 'HEAD');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await listBranches(f.deps, p)).toEqual({ branches: [
      { name: 'feat', checkedOutAt: join(f.base, 'feat') },
      { name: 'free', checkedOutAt: null },
      { name: 'main', checkedOutAt: f.main },
    ] });
  });

  it('gives no branches outside a repository', async () => {
    mkdirSync(join(f.base, 'plain'));
    expect(await listBranches(f.deps, f.projects.upsert(f.rootId, join(f.base, 'plain'), 'plain'))).toEqual({ branches: [] });
  });
});

describe('remote surface', () => {
  it('adds no worktree operation to the remote workspace contract', () => {
    expect(Object.keys(WorkspaceMethods).filter((k) => /worktree/i.test(k))).toEqual([]);
  });
});
