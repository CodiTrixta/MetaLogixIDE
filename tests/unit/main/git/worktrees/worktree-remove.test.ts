import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { previewRemove, removeWorktree } from '@main/git/worktrees/worktree-remove';
import { git, stubGitEnv } from '../temp-repo';
import { addWorktree, fixture, gitArgs, type Fixture } from './fixture';

let f: Fixture;
beforeEach(() => { stubGitEnv(); f = fixture(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

const listed = (f: Fixture) => git(f.main, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
const removeCalls = (f: Fixture) => gitArgs(f).filter((a) => a[0] === 'worktree' && a[1] === 'remove');
const mainProject = (f: Fixture) => f.projects.upsert(f.rootId, f.main, 'proj');

describe('previewRemove', () => {
  it('lists projects at or inside the folder (hidden included), not a prefix sibling, with no loss for a clean tree', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    addWorktree(f.main, join(f.base, 'wt2'), 'wt2');
    mkdirSync(join(wt, 'pkg'));
    const atP = f.projects.upsert(f.rootId, wt, 'wt');
    const inP = f.projects.upsert(f.rootId, join(wt, 'pkg'), 'pkg');
    f.projects.setHidden(inP.id, true);
    f.projects.upsert(f.rootId, join(f.base, 'wt2'), 'wt2');
    const r = await previewRemove(f.deps, mainProject(f), wt);
    expect(r).toEqual({
      missing: false,
      projects: [{ id: atP.id, name: 'wt', path: wt }, { id: inP.id, name: 'pkg', path: join(wt, 'pkg') }],
      loss: { modified: 0, untracked: 0, unreachableCommits: false },
    });
  });

  it('counts modified and untracked files', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'f.txt'), 'changed\n');
    writeFileSync(join(wt, 'u1'), 'u');
    mkdirSync(join(wt, 'd'));
    writeFileSync(join(wt, 'd', 'u2'), 'u');
    writeFileSync(join(wt, 'd', 'u3'), 'u');
    expect((await previewRemove(f.deps, mainProject(f), wt))).toMatchObject({ loss: { modified: 1, untracked: 3, unreachableCommits: false } });
  });

  it('flags commits on no branch in a detached worktree', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'new.txt'), 'x');
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'orphan');
    expect(await previewRemove(f.deps, mainProject(f), wt)).toMatchObject({ loss: { modified: 0, untracked: 0, unreachableCommits: true } });
  });

  it('does not flag a detached worktree whose commit is on a branch', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    expect(await previewRemove(f.deps, mainProject(f), wt)).toMatchObject({ loss: { unreachableCommits: false } });
  });

  it('reports a missing worktree with no loss, and its projects', async () => {
    const wt = join(f.base, 'gone');
    addWorktree(f.main, wt, 'gone');
    const p = f.projects.upsert(f.rootId, wt, 'gone');
    rmSync(wt, { recursive: true, force: true });
    expect(await previewRemove(f.deps, mainProject(f), wt)).toEqual({ missing: true, projects: [{ id: p.id, name: 'gone', path: wt }], loss: null });
  });

  it('says stale for a path git does not list', async () => {
    mkdirSync(join(f.base, 'other'));
    expect(await previewRemove(f.deps, mainProject(f), join(f.base, 'other'))).toEqual({ kind: 'stale' });
  });
});

describe('removeWorktree', () => {
  it('removes a clean worktree without --force, deletes its projects and size row, and keeps the branch and a prefix sibling', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    addWorktree(f.main, join(f.base, 'wt2'), 'wt2');
    const atP = f.projects.upsert(f.rootId, wt, 'wt');
    const sib = f.projects.upsert(f.rootId, join(f.base, 'wt2'), 'wt2');
    const snap = { bytes: 1, approximate: false, partial: false, countedAt: 1 };
    f.sizes.upsert({ path: wt, commonDir: join(f.main, '.git'), kind: 'worktree' }, snap);
    f.sizes.upsert({ path: join(f.base, 'wt2'), commonDir: join(f.main, '.git'), kind: 'worktree' }, snap);
    const r = await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: false });
    expect(r).toEqual({ kind: 'removed', deletedProjectIds: [atP.id] });
    expect(existsSync(wt)).toBe(false);
    expect(listed(f)).not.toContain(wt);
    expect(f.projects.get(atP.id)).toBeNull();
    expect(f.projects.get(sib.id)).not.toBeNull();
    expect([...f.sizes.getMany([wt, join(f.base, 'wt2')]).keys()]).toEqual([join(f.base, 'wt2')]);
    expect(git(f.main, 'branch', '--list', 'wt').trim()).toBe('wt');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('asks for confirmation on a dirty worktree and runs no remove', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'f.txt'), 'changed\n');
    writeFileSync(join(wt, 'u'), 'u');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    expect(await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: false })).toEqual({ kind: 'needs-confirm', loss: { modified: 1, untracked: 1, unreachableCommits: false } });
    expect(removeCalls(f)).toEqual([]);
    expect(existsSync(join(wt, 'u'))).toBe(true);
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('passes --force only with the acknowledgement and file loss', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    expect((await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: true })).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--force', '--', wt]]);
    expect(existsSync(wt)).toBe(false);
  });

  it('does not pass --force for an acknowledged clean worktree', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: true });
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('asks for confirmation for a clean detached worktree with unreachable commits, then removes it without --force', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'n'), 'x');
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'orphan');
    expect(await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: false })).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 0, unreachableCommits: true } });
    expect(removeCalls(f)).toEqual([]);
    expect((await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: true })).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('clears the record of a missing worktree and touches nothing on disk', async () => {
    const wt = join(f.base, 'drive', 'gone');
    mkdirSync(join(f.base, 'drive'));
    addWorktree(f.main, wt, 'gone');
    rmSync(wt, { recursive: true, force: true });
    writeFileSync(join(f.base, 'drive', 'keep.txt'), 'k');
    const p = f.projects.upsert(f.rootId, wt, 'gone');
    expect(await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: false })).toEqual({ kind: 'removed', deletedProjectIds: [p.id] });
    expect(listed(f)).not.toContain(wt);
    expect(readdirSync(join(f.base, 'drive'))).toEqual(['keep.txt']);
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it.each([
    ['main', (f: Fixture) => f.main, () => {}],
    ['locked', (f: Fixture) => join(f.base, 'lk'), (f: Fixture) => { addWorktree(f.main, join(f.base, 'lk'), 'lk'); git(f.main, 'worktree', 'lock', join(f.base, 'lk')); }],
  ] as const)('refuses the %s worktree', async (reason, pathOf, setup) => {
    setup(f);
    expect(await removeWorktree(f.deps, mainProject(f), { path: pathOf(f), acknowledgeLoss: true })).toEqual({ kind: 'blocked', reason });
    expect(removeCalls(f)).toEqual([]);
  });

  it("refuses the invoking project's own worktree", async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    mkdirSync(join(wt, 'pkg'));
    const sub = f.projects.upsert(f.rootId, join(wt, 'pkg'), 'pkg');
    expect(await removeWorktree(f.deps, sub, { path: wt, acknowledgeLoss: true })).toEqual({ kind: 'blocked', reason: 'current' });
    expect(removeCalls(f)).toEqual([]);
  });

  it('refuses at confirm time when a shell started in the worktree after the preview', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    expect('kind' in (await previewRemove(f.deps, mainProject(f), wt))).toBe(false);
    f.live.push(p.id);
    expect(await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: true })).toEqual({ kind: 'blocked', reason: 'busy' });
    expect(existsSync(wt)).toBe(true);
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('says stale for an unlisted path, including one removed since the preview', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    git(f.main, 'worktree', 'remove', wt);
    expect(await removeWorktree(f.deps, mainProject(f), { path: wt, acknowledgeLoss: true })).toEqual({ kind: 'stale' });
    expect(await removeWorktree(f.deps, mainProject(f), { path: join(f.base, '..'), acknowledgeLoss: true })).toEqual({ kind: 'stale' });
    expect(removeCalls(f)).toEqual([]);
  });

  it("returns git's error without the fatal: prefix and deletes nothing", async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    const deps = { ...f.deps, runGitCommand: vi.fn(async () => ({ stdout: '', stderr: 'fatal: cannot remove: busy\n', status: 128, timedOut: false })) };
    expect(await removeWorktree(deps, mainProject(f), { path: wt, acknowledgeLoss: false })).toEqual({ kind: 'git-error', message: 'cannot remove: busy' });
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('reports a timed-out remove as a git error', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const deps = { ...f.deps, runGitCommand: vi.fn(async () => ({ stdout: '', stderr: '', status: null, timedOut: true })) };
    expect(await removeWorktree(deps, mainProject(f), { path: wt, acknowledgeLoss: false })).toEqual({ kind: 'git-error', message: 'git worktree remove timed out' });
  });
});
