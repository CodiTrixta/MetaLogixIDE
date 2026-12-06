import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { openWorktree } from '@main/git/worktrees/worktree-open';
import { discoverProjects } from '@main/domain/discovery';
import { git, stubGitEnv } from '../temp-repo';
import { addWorktree, fixture, type Fixture } from './fixture';

const syncRealpath = vi.hoisted(() => ({ calls: 0 }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const native = (p: string) => { syncRealpath.calls++; return real.realpathSync.native(p); };
  const realpathSync = Object.assign((p: string) => { syncRealpath.calls++; return real.realpathSync(p); }, { native });
  return { ...real, realpathSync, default: { ...real, realpathSync } };
});

const posix = process.platform !== 'win32';
let f: Fixture;
beforeEach(() => { stubGitEnv(); f = fixture(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

const rowsAt = (f: Fixture, path: string) => f.roots.list().flatMap((r) => f.projects.listByRoot(r.id)).filter((p) => p.path === path);
const allRows = (f: Fixture) => f.roots.list().flatMap((r) => f.projects.listByRoot(r.id));

describe('openWorktree', () => {
  it('reuses the project already at the worktree and creates nothing', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const existing = f.projects.upsert(f.rootId, wt, 'wt');
    const before = allRows(f).length + 1;
    const r = await openWorktree(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'), wt);
    expect(r).toMatchObject({ kind: 'opened', created: false, project: { id: existing.id, path: wt } });
    expect(allRows(f)).toHaveLength(before);
  });

  it('matches stored projects by real path without a blocking realpath call per row', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    for (const name of ['a', 'b', 'c']) f.projects.upsert(f.rootId, join(f.base, name), name);
    const existing = f.projects.upsert(f.rootId, join(f.base, 'x', '..', 'wt'), 'wt');
    const invoking = f.projects.upsert(f.rootId, f.main, 'proj');
    syncRealpath.calls = 0;
    expect(await openWorktree(f.deps, invoking, wt)).toMatchObject({ kind: 'opened', created: false, project: { id: existing.id } });
    expect(syncRealpath.calls).toBe(0);
  });

  it('unhides a hidden project at the worktree', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const existing = f.projects.upsert(f.rootId, wt, 'wt');
    f.projects.setHidden(existing.id, true);
    const r = await openWorktree(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'), wt);
    expect(r).toMatchObject({ kind: 'opened', created: false, project: { id: existing.id, hidden: false } });
    expect(f.projects.get(existing.id)?.hidden).toBe(false);
  });

  it.skipIf(!posix)('matches an existing project stored through a symlinked root by real path', async () => {
    const link = join(f.base, '..', `${f.base.split('/').pop()}-link`);
    symlinkSync(f.base, link);
    try {
      const linkRoot = f.roots.add(link);
      const wt = join(f.base, 'wt');
      addWorktree(f.main, wt, 'wt');
      const viaLink = f.projects.upsert(linkRoot.id, join(link, 'wt'), 'wt');
      const r = await openWorktree(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'), wt);
      expect(r).toMatchObject({ kind: 'opened', created: false, project: { id: viaLink.id } });
    } finally {
      rmSync(link, { force: true });
    }
  });

  it("adds one row under the invoking project's root, in root form, and leaves the roots alone", async () => {
    const link = join(f.base, '..', `${f.base.split('/').pop()}-lnk`);
    symlinkSync(f.base, link);
    try {
      const linkRoot = f.roots.add(link);
      const invoking = f.projects.upsert(linkRoot.id, join(link, 'proj'), 'proj');
      const nested = join(f.main, '.worktrees', 'x');
      addWorktree(f.main, nested, 'x');
      const rootsBefore = f.roots.list();
      const r = await openWorktree(f.deps, invoking, nested);
      expect(r).toMatchObject({ kind: 'opened', created: true, project: { rootId: linkRoot.id, path: join(link, 'proj', '.worktrees', 'x'), name: 'x' } });
      expect(f.roots.list()).toEqual(rootsBefore);
    } finally {
      rmSync(link, { force: true });
    }
  });

  it('stores the real path when no root contains the worktree', async () => {
    const outside = join(f.base, '..', `${f.base.split('/').pop()}-outside`);
    addWorktree(f.main, outside, 'out');
    try {
      const r = await openWorktree(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'), outside);
      expect(r).toMatchObject({ kind: 'opened', created: true, project: { rootId: f.rootId, path: outside } });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('adds nothing on a repeat call', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const invoking = f.projects.upsert(f.rootId, f.main, 'proj');
    const first = await openWorktree(f.deps, invoking, wt);
    const count = allRows(f).length;
    const second = await openWorktree(f.deps, invoking, wt);
    expect(first).toMatchObject({ created: true });
    expect(second).toMatchObject({ created: false });
    expect(second.kind === 'opened' && first.kind === 'opened' && second.project.id === first.project.id).toBe(true);
    expect(allRows(f)).toHaveLength(count);
  });

  it('leaves one row for the folder after a later root rescan', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const invoking = f.projects.upsert(f.rootId, f.main, 'proj');
    await openWorktree(f.deps, invoking, wt);
    for (const d of discoverProjects(f.base, 2)) f.projects.upsert(f.rootId, d.path, d.name);
    expect(rowsAt(f, wt)).toHaveLength(1);
  });

  it('refuses the current worktree', async () => {
    expect(await openWorktree(f.deps, f.projects.upsert(f.rootId, f.main, 'proj'), f.main)).toEqual({ kind: 'blocked', reason: 'current' });
  });

  it('refuses a missing worktree and adds no row', async () => {
    const wt = join(f.base, 'gone');
    addWorktree(f.main, wt, 'gone');
    rmSync(wt, { recursive: true, force: true });
    const invoking = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await openWorktree(f.deps, invoking, wt)).toEqual({ kind: 'blocked', reason: 'missing' });
    expect(rowsAt(f, wt)).toEqual([]);
  });

  it('refuses the bare repository entry', async () => {
    const bare = join(f.base, 'bare.git');
    git(f.base, 'clone', '-q', '--bare', f.main, bare);
    const bwt = join(f.base, 'bwt');
    git(bare, 'worktree', 'add', '-q', bwt, 'main');
    const invoking = f.projects.upsert(f.rootId, bwt, 'bwt');
    expect(await openWorktree(f.deps, invoking, bare)).toEqual({ kind: 'blocked', reason: 'bare' });
  });

  it('says stale for a folder git does not list', async () => {
    mkdirSync(join(f.base, 'plain'));
    const invoking = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await openWorktree(f.deps, invoking, join(f.base, 'plain'))).toEqual({ kind: 'stale' });
    expect(rowsAt(f, join(f.base, 'plain'))).toEqual([]);
  });
});
