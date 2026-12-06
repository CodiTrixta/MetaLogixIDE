import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { previewRemove, removeWorktree } from '@main/git/worktrees/worktree-remove';
import { git, stubGitEnv } from '../temp-repo';
import type { LossSummary } from '@shared/worktree-types';
import { addWorktree, fixture, gitArgs, type Fixture } from './fixture';

let f: Fixture;
beforeEach(() => { stubGitEnv(); f = fixture(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

const listed = (f: Fixture) => git(f.main, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9));
const removeCalls = (f: Fixture) => gitArgs(f).filter((a) => a[0] === 'worktree' && a[1] === 'remove');
const mainProject = (f: Fixture) => f.projects.upsert(f.rootId, f.main, 'proj');
const EVERYTHING: LossSummary = { modified: 99, untracked: 99, unreachableCommits: true };
const preview = (f: Fixture, path: string, project = mainProject(f)) => previewRemove(f.deps, project, path, 'tk');
const remove = (f: Fixture, path: string, acknowledgedLoss: LossSummary | null = null, acknowledgedUnscanned = false, deps = f.deps) =>
  removeWorktree(deps, mainProject(f), { path, acknowledgedLoss, acknowledgedUnscanned });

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
    const r = await preview(f, wt);
    expect(r).toEqual({
      missing: false,
      projects: [{ id: atP.id, name: 'wt', path: wt }, { id: inP.id, name: 'pkg', path: join(wt, 'pkg') }],
      loss: { modified: 0, untracked: 0, unreachableCommits: false },
      nested: [], scanComplete: true,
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
    expect((await preview(f, wt))).toMatchObject({ loss: { modified: 1, untracked: 3, unreachableCommits: false } });
  });

  it('flags commits on no branch in a detached worktree', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'new.txt'), 'x');
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'orphan');
    expect(await preview(f, wt)).toMatchObject({ loss: { modified: 0, untracked: 0, unreachableCommits: true } });
  });

  it('does not flag a detached worktree whose commit is on a branch', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    expect(await preview(f, wt)).toMatchObject({ loss: { unreachableCommits: false } });
  });

  it('reports a missing worktree with no loss, and its projects', async () => {
    const wt = join(f.base, 'gone');
    addWorktree(f.main, wt, 'gone');
    const p = f.projects.upsert(f.rootId, wt, 'gone');
    rmSync(wt, { recursive: true, force: true });
    expect(await preview(f, wt)).toEqual({ missing: true, projects: [{ id: p.id, name: 'gone', path: wt }], loss: null, nested: [], scanComplete: true });
    expect(f.scan.calls).toEqual([]);
  });

  it('says stale for a path git does not list', async () => {
    mkdirSync(join(f.base, 'other'));
    expect(await preview(f, join(f.base, 'other'))).toEqual({ kind: 'stale' });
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
    const r = await remove(f, wt);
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
    expect(await remove(f, wt)).toEqual({ kind: 'needs-confirm', loss: { modified: 1, untracked: 1, unreachableCommits: false } });
    expect(removeCalls(f)).toEqual([]);
    expect(existsSync(join(wt, 'u'))).toBe(true);
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('passes --force only with the acknowledgement and file loss', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    expect((await remove(f, wt, { modified: 0, untracked: 1, unreachableCommits: false })).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--force', '--', wt]]);
    expect(existsSync(wt)).toBe(false);
  });

  it('does not pass --force for an acknowledged clean worktree', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    await remove(f, wt, EVERYTHING, true);
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('asks for confirmation for a clean detached worktree with unreachable commits, then removes it without --force', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'n'), 'x');
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'orphan');
    expect(await remove(f, wt)).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 0, unreachableCommits: true } });
    expect(removeCalls(f)).toEqual([]);
    expect((await remove(f, wt, { modified: 0, untracked: 0, unreachableCommits: true })).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('clears the record of a missing worktree and touches nothing on disk', async () => {
    const wt = join(f.base, 'drive', 'gone');
    mkdirSync(join(f.base, 'drive'));
    addWorktree(f.main, wt, 'gone');
    rmSync(wt, { recursive: true, force: true });
    writeFileSync(join(f.base, 'drive', 'keep.txt'), 'k');
    const p = f.projects.upsert(f.rootId, wt, 'gone');
    expect(await remove(f, wt)).toEqual({ kind: 'removed', deletedProjectIds: [p.id] });
    expect(listed(f)).not.toContain(wt);
    expect(readdirSync(join(f.base, 'drive'))).toEqual(['keep.txt']);
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it.each([
    ['main', (f: Fixture) => f.main, () => {}],
    ['locked', (f: Fixture) => join(f.base, 'lk'), (f: Fixture) => { addWorktree(f.main, join(f.base, 'lk'), 'lk'); git(f.main, 'worktree', 'lock', join(f.base, 'lk')); }],
  ] as const)('refuses the %s worktree', async (reason, pathOf, setup) => {
    setup(f);
    expect(await remove(f, pathOf(f), EVERYTHING, true)).toEqual({ kind: 'blocked', reason });
    expect(removeCalls(f)).toEqual([]);
  });

  it("refuses the invoking project's own worktree", async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    mkdirSync(join(wt, 'pkg'));
    const sub = f.projects.upsert(f.rootId, join(wt, 'pkg'), 'pkg');
    expect(await removeWorktree(f.deps, sub, { path: wt, acknowledgedLoss: EVERYTHING, acknowledgedUnscanned: true })).toEqual({ kind: 'blocked', reason: 'current' });
    expect(removeCalls(f)).toEqual([]);
  });

  it('refuses at confirm time when a shell started in the worktree after the preview', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    expect('kind' in (await preview(f, wt))).toBe(false);
    f.live.push(p.id);
    expect(await remove(f, wt, EVERYTHING, true)).toEqual({ kind: 'blocked', reason: 'busy' });
    expect(existsSync(wt)).toBe(true);
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('says stale for an unlisted path, including one removed since the preview', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    git(f.main, 'worktree', 'remove', wt);
    expect(await remove(f, wt, EVERYTHING, true)).toEqual({ kind: 'stale' });
    expect(await remove(f, join(f.base, '..'), EVERYTHING, true)).toEqual({ kind: 'stale' });
    expect(removeCalls(f)).toEqual([]);
  });

  it("returns git's error without the fatal: prefix and deletes nothing", async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    const deps = { ...f.deps, runGitCommand: vi.fn(async () => ({ stdout: '', stderr: 'fatal: cannot remove: busy\n', status: 128, timedOut: false })) };
    expect(await remove(f, wt, null, false, deps)).toEqual({ kind: 'git-error', message: 'cannot remove: busy' });
    expect(f.projects.get(p.id)).not.toBeNull();
  });

  it('reports a timed-out remove as a git error', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const deps = { ...f.deps, runGitCommand: vi.fn(async () => ({ stdout: '', stderr: '', status: null, timedOut: true })) };
    expect(await remove(f, wt, null, false, deps)).toEqual({ kind: 'git-error', message: 'git worktree remove timed out' });
  });
});

/** A clone of the main repository at `dir` with one commit no other repository has, and a dirty file. */
function unpushedClone(f: Fixture, dir: string): string {
  git(f.base, 'clone', '-q', f.main, dir);
  writeFileSync(join(dir, 'mine.txt'), 'only here\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'unpushed');
  writeFileSync(join(dir, 'f.txt'), 'dirty\n');
  return git(dir, 'rev-parse', 'HEAD').trim();
}

describe('nested worktrees and repositories (never deleted)', () => {
  it('blocks a worktree holding a listed worktree, at preview and at confirm, even with every acknowledgement, and leaves it intact', async () => {
    const wt2 = join(f.base, 'wt2');
    addWorktree(f.main, wt2, 'wt2');
    const y = join(wt2, '.worktrees', 'y');
    addWorktree(wt2, y, 'y');
    writeFileSync(join(y, 'f.txt'), 'changed\n');
    writeFileSync(join(y, 'u1'), 'u');
    writeFileSync(join(y, 'u2'), 'u');
    expect(await preview(f, wt2)).toMatchObject({ nested: [y], scanComplete: true });
    expect(await remove(f, wt2, EVERYTHING, true)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(removeCalls(f)).toEqual([]);
    expect(readFileSync(join(y, 'f.txt'), 'utf8')).toBe('changed\n');
    expect(existsSync(join(y, 'u2'))).toBe(true);
    expect(git(f.main, 'worktree', 'list', '--porcelain')).not.toContain('prunable');
  });

  it('blocks a worktree holding a listed worktree in an ignored folder, which only the worktree list names', async () => {
    const wt2 = join(f.base, 'wt2');
    addWorktree(f.main, wt2, 'wt2');
    writeFileSync(join(wt2, '.gitignore'), '.worktrees/\n');
    git(wt2, 'add', '.gitignore'); git(wt2, 'commit', '-q', '-m', 'ignore');
    const y = join(wt2, '.worktrees', 'y');
    addWorktree(wt2, y, 'y');
    writeFileSync(join(y, 'u1'), 'u');
    expect(git(wt2, 'status', '--porcelain')).toBe('');
    expect(await preview(f, wt2)).toMatchObject({ nested: [y] });
    expect(await remove(f, wt2)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(existsSync(join(y, 'u1'))).toBe(true);
  });

  it('blocks a worktree holding an untracked clone with an unpushed commit and keeps the commit', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const clone = join(wt, 'clone');
    const sha = unpushedClone(f, clone);
    expect(await preview(f, wt)).toMatchObject({ nested: [clone], loss: { modified: 0, untracked: 0 } });
    expect(await remove(f, wt, EVERYTHING, true)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(removeCalls(f)).toEqual([]);
    expect(git(clone, 'rev-parse', 'HEAD').trim()).toBe(sha);
    expect(readFileSync(join(clone, 'f.txt'), 'utf8')).toBe('dirty\n');
  });

  it('finds a clone under a git-ignored folder, which git status does not show, and blocks without running git remove', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, '.gitignore'), 'ign/\n');
    git(wt, 'add', '.gitignore'); git(wt, 'commit', '-q', '-m', 'ignore');
    const clone = join(wt, 'ign', 'deep', 'c2');
    mkdirSync(join(wt, 'ign', 'deep'), { recursive: true });
    const sha = unpushedClone(f, clone);
    expect(git(wt, 'status', '--porcelain')).toBe('');
    expect(await preview(f, wt)).toMatchObject({ nested: [clone], loss: { modified: 0, untracked: 0, unreachableCommits: false }, scanComplete: true });
    expect(await remove(f, wt, null, true)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(removeCalls(f)).toEqual([]);
    expect(git(clone, 'rev-parse', 'HEAD').trim()).toBe(sha);
  });

  it('blocks a nested repository created after the preview found none', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, '.gitignore'), 'ign/\n');
    git(wt, 'add', '.gitignore'); git(wt, 'commit', '-q', '-m', 'ignore');
    expect(await preview(f, wt)).toMatchObject({ nested: [] });
    mkdirSync(join(wt, 'ign'));
    unpushedClone(f, join(wt, 'ign', 'late'));
    expect(await remove(f, wt)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(existsSync(join(wt, 'ign', 'late', 'mine.txt'))).toBe(true);
  });

  it('lists each nested repository once when the listing, git status and the search all name it', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const y = join(wt, 'y');
    addWorktree(f.main, y, 'y');
    const clone = join(wt, 'clone');
    unpushedClone(f, clone);
    expect((await preview(f, wt) as { nested: string[] }).nested.sort()).toEqual([clone, y].sort());
  });

  it("searches the worktree under the preview's ticket, skipping listed nested worktrees, and confirms with a ticket of its own", async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    await preview(f, wt);
    await remove(f, wt);
    expect(f.scan.calls.map((c) => c.key)).toEqual([
      { path: wt, commonDir: join(f.main, '.git'), kind: 'worktree' },
      { path: wt, commonDir: join(f.main, '.git'), kind: 'worktree' },
    ]);
    expect(f.scan.calls[0]!.ticket).toBe('tk');
    expect(f.scan.calls[1]!.ticket).not.toBe('tk');
    expect(f.scan.calls[1]!.ticket).not.toBe('');
  });

  it('does not search before the loss is confirmed, so a dirty first click costs no walk', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    expect((await remove(f, wt)).kind).toBe('needs-confirm');
    expect(f.scan.calls).toEqual([]);
  });
});

describe('a search that hit its time limit', () => {
  it('says so in the preview, and the remove needs the explicit acknowledgement', async () => {
    f.scan.complete = false;
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'keep'), 'k');
    git(wt, 'add', 'keep'); git(wt, 'commit', '-q', '-m', 'k');
    expect(await preview(f, wt)).toMatchObject({ nested: [], scanComplete: false });
    expect(await remove(f, wt)).toEqual({ kind: 'needs-scan-confirm' });
    expect(removeCalls(f)).toEqual([]);
    expect(existsSync(join(wt, 'keep'))).toBe(true);
    expect((await remove(f, wt, null, true)).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });

  it('still blocks on what the partial search found, acknowledgement or not', async () => {
    f.scan.complete = false;
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, '.gitignore'), 'ign/\n');
    git(wt, 'add', '.gitignore'); git(wt, 'commit', '-q', '-m', 'ignore');
    mkdirSync(join(wt, 'ign'));
    unpushedClone(f, join(wt, 'ign', 'c'));
    expect(await remove(f, wt, null, true)).toEqual({ kind: 'blocked', reason: 'nested' });
    expect(removeCalls(f)).toEqual([]);
  });

  it('needs the scan acknowledgement after a confirmed file loss too, and keeps the files', async () => {
    f.scan.complete = false;
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    const loss = { modified: 0, untracked: 1, unreachableCommits: false };
    expect(await remove(f, wt, loss)).toEqual({ kind: 'needs-scan-confirm' });
    expect(existsSync(join(wt, 'u'))).toBe(true);
    expect((await remove(f, wt, loss, true)).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--force', '--', wt]]);
  });
});

describe('the acknowledged loss covers only what it showed', () => {
  it('asks again, with the fresh loss, when files appear after "Remove anyway", and keeps them', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'n'), 'x');
    git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'orphan');
    const shown = await remove(f, wt);
    expect(shown).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 0, unreachableCommits: true } });
    writeFileSync(join(wt, 'late.txt'), 'written by an agent');
    const acknowledged = (shown as { loss: LossSummary }).loss;
    expect(await remove(f, wt, acknowledged)).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 1, unreachableCommits: true } });
    expect(removeCalls(f)).toEqual([]);
    expect(readFileSync(join(wt, 'late.txt'), 'utf8')).toBe('written by an agent');
  });

  it.each([
    ['a new untracked file', { modified: 1, untracked: 0, unreachableCommits: false }, (wt: string) => writeFileSync(join(wt, 'u'), 'u'), { modified: 1, untracked: 1, unreachableCommits: false }],
    ['a new modified file', { modified: 0, untracked: 1, unreachableCommits: false }, (wt: string) => writeFileSync(join(wt, 'f.txt'), 'changed\n'), { modified: 1, untracked: 1, unreachableCommits: false }],
  ] as const)('asks again on %s beyond the acknowledged counts', async (_label, acknowledged, change, fresh) => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    if (acknowledged.modified) writeFileSync(join(wt, 'f.txt'), 'changed\n');
    if (acknowledged.untracked) writeFileSync(join(wt, 'u0'), 'u');
    change(wt);
    expect(await remove(f, wt, acknowledged)).toEqual({ kind: 'needs-confirm', loss: fresh });
    expect(removeCalls(f)).toEqual([]);
  });

  it('asks again when commits became unreachable after a files-only acknowledgement', async () => {
    const wt = join(f.base, 'det');
    addWorktree(f.main, wt, null);
    writeFileSync(join(wt, 'u'), 'u');
    writeFileSync(join(wt, 'n'), 'x');
    git(wt, 'add', 'n'); git(wt, 'commit', '-q', '-m', 'orphan');
    expect(await remove(f, wt, { modified: 0, untracked: 1, unreachableCommits: false })).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 1, unreachableCommits: true } });
    expect(removeCalls(f)).toEqual([]);
  });

  it('forces when the loss shrank but files remain, and not when no file is left', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    const wide = { modified: 1, untracked: 2, unreachableCommits: false };
    expect((await remove(f, wt, wide)).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--force', '--', wt]]);
    const wt2 = join(f.base, 'wt2');
    addWorktree(f.main, wt2, 'wt2');
    expect((await remove(f, wt2, wide)).kind).toBe('removed');
    expect(removeCalls(f).at(-1)).toEqual(['worktree', 'remove', '--', wt2]);
  });

  it('never forces on a "Remove anyway" acknowledgement with no files', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    expect((await remove(f, wt, { modified: 0, untracked: 0, unreachableCommits: true })).kind).toBe('removed');
    expect(removeCalls(f)).toEqual([['worktree', 'remove', '--', wt]]);
  });
});

describe('changes made while the confirm search runs', () => {
  const scanThen = (f: Fixture, during: () => void) => {
    const real = f.deps.pool.scan;
    return { ...f.deps, pool: { ...f.deps.pool, scan: async (r: Parameters<typeof real>[0]) => { during(); return real(r); } } };
  };

  it('asks again with the new loss when a file is written during the search, and keeps it', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    writeFileSync(join(wt, 'u'), 'u');
    const shown = { modified: 0, untracked: 1, unreachableCommits: false };
    const deps = scanThen(f, () => writeFileSync(join(wt, 'agent.txt'), 'written during the walk'));
    expect(await remove(f, wt, shown, false, deps)).toEqual({ kind: 'needs-confirm', loss: { modified: 0, untracked: 2, unreachableCommits: false } });
    expect(removeCalls(f)).toEqual([]);
    expect(readFileSync(join(wt, 'agent.txt'), 'utf8')).toBe('written during the walk');
  });

  it('refuses as busy when a shell starts in the worktree during the search', async () => {
    const wt = join(f.base, 'wt');
    addWorktree(f.main, wt, 'wt');
    const p = f.projects.upsert(f.rootId, wt, 'wt');
    const deps = scanThen(f, () => f.live.push(p.id));
    expect(await remove(f, wt, EVERYTHING, true, deps)).toEqual({ kind: 'blocked', reason: 'busy' });
    expect(removeCalls(f)).toEqual([]);
    expect(existsSync(wt)).toBe(true);
    expect(f.projects.get(p.id)).not.toBeNull();
  });
});

describe('unreachable commits and remote-tracking refs', () => {
  it('does not flag a detached worktree whose commit is only on a remote-tracking ref', async () => {
    git(f.main, 'checkout', '-q', '-b', 'tmp');
    writeFileSync(join(f.main, 'r.txt'), 'remote only\n');
    git(f.main, 'add', '-A'); git(f.main, 'commit', '-q', '-m', 'remote');
    git(f.main, 'update-ref', 'refs/remotes/origin/x', 'HEAD');
    git(f.main, 'checkout', '-q', 'main');
    git(f.main, 'branch', '-q', '-D', 'tmp');
    const wt = join(f.base, 'rt');
    git(f.main, 'worktree', 'add', '-q', '--detach', wt, 'origin/x');
    expect(await preview(f, wt)).toMatchObject({ loss: { modified: 0, untracked: 0, unreachableCommits: false } });
    expect((await remove(f, wt)).kind).toBe('removed');
  });
});

