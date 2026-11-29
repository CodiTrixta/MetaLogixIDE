import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorktree } from '@main/git/worktrees/worktree-create';
import { listWorktrees } from '@main/git/worktrees/worktree-service';
import type { CreateWorktreeRequest } from '@shared/worktree-types';
import { git, stubGitEnv } from '../temp-repo';
import { addWorktree, fixture, gitArgs, type Fixture } from './fixture';

let f: Fixture;
beforeEach(() => { stubGitEnv(); f = fixture(); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(f.base, { recursive: true, force: true }); });

const posix = process.platform !== 'win32';
const req = (projectId: number, mode: 'new' | 'existing', name: string, path: string): CreateWorktreeRequest => ({ projectId, branch: { mode, name }, path });
const headOf = (dir: string) => git(dir, 'rev-parse', 'HEAD').trim();

describe('createWorktree', () => {
  it("starts a new branch from the selected project's HEAD, even a detached one at an older commit", async () => {
    const older = headOf(f.main);
    writeFileSync(join(f.main, 'g.txt'), 'second'); git(f.main, 'add', '-A'); git(f.main, 'commit', '-q', '-m', 'second');
    const det = join(f.base, 'det');
    git(f.main, 'worktree', 'add', '-q', '--detach', det, older);
    const detP = f.projects.upsert(f.rootId, det, 'det');
    const target = join(f.base, 'nb');
    expect(await createWorktree(f.deps, detP, req(detP.id, 'new', 'feature/x', target))).toEqual({ kind: 'created', path: target });
    expect(headOf(target)).toBe(older);
    expect(git(target, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('feature/x');
  });

  it('checks out an existing free local branch', async () => {
    git(f.main, 'branch', 'free');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const target = join(f.base, 'free');
    expect(await createWorktree(f.deps, p, req(p.id, 'existing', 'free', target))).toEqual({ kind: 'created', path: target });
    expect(git(target, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('free');
  });

  it("gives git's error and creates nothing for a branch checked out elsewhere", async () => {
    addWorktree(f.main, join(f.base, 'busy'), 'busy');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const target = join(f.base, 'dup');
    const r = await createWorktree(f.deps, p, req(p.id, 'existing', 'busy', target));
    expect(r.kind).toBe('git-error');
    expect(r.kind === 'git-error' && r.message).toMatch(/busy/);
    expect(r.kind === 'git-error' && r.message).not.toMatch(/^fatal: /m);
    expect(existsSync(target)).toBe(false);
  });

  it("gives git's error for a non-empty folder and leaves it as it was", async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const target = join(f.base, 'full');
    mkdirSync(target);
    writeFileSync(join(target, 'keep'), 'k');
    expect((await createWorktree(f.deps, p, req(p.id, 'new', 'nb', target))).kind).toBe('git-error');
    expect(readdirSync(target)).toEqual(['keep']);
    expect(git(f.main, 'branch', '--list', 'nb').trim()).toBe('');
  });

  it('refuses a target that is a file, creating no branch', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    writeFileSync(join(f.base, 'afile'), 'x');
    expect((await createWorktree(f.deps, p, req(p.id, 'new', 'fb', join(f.base, 'afile')))).kind).toBe('git-error');
    expect(git(f.main, 'branch', '--list', 'fb').trim()).toBe('');
  });

  it('creates into an existing empty folder', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    mkdirSync(join(f.base, 'emptydir'));
    expect((await createWorktree(f.deps, p, req(p.id, 'new', 'eb', join(f.base, 'emptydir')))).kind).toBe('created');
  });

  it("gives git's error when the branch vanishes between the check and the add", async () => {
    git(f.main, 'branch', 'gone');
    const runGit: typeof f.deps.runGit = async (cwd, args, opts) => {
      const r = await f.deps.runGit(cwd, args, opts);
      if (args.includes('refs/heads/gone')) git(f.main, 'branch', '-D', 'gone');
      return r;
    };
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const target = join(f.base, 'g');
    expect((await createWorktree({ ...f.deps, runGit }, p, req(p.id, 'existing', 'gone', target))).kind).toBe('git-error');
    expect(existsSync(target)).toBe(false);
  });

  it('refuses an existing-mode branch that is not a local branch', async () => {
    git(f.main, 'update-ref', 'refs/remotes/origin/r', 'HEAD');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await createWorktree(f.deps, p, req(p.id, 'existing', 'origin/r', join(f.base, 'r')))).toEqual({ kind: 'invalid', reason: 'branch-not-local' });
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });

  it.each([
    ['-b', 'leading-dash'], ['--upload-pack=x', 'leading-dash'], ['a..b', 'double-dot'], ['', 'empty'],
  ] as const)('refuses the name %j as %s without spawning git', async (name, reason) => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await createWorktree(f.deps, p, req(p.id, 'new', name, join(f.base, 'x')))).toEqual({ kind: 'invalid', reason });
    expect(f.runGit).not.toHaveBeenCalled();
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });

  it.each([['relative/path'], ['/abs/with\0nul'], ['']])('refuses the path %j without spawning git', async (path) => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await createWorktree(f.deps, p, req(p.id, 'new', 'ok', path))).toEqual({ kind: 'invalid', reason: 'path-invalid' });
    expect(f.runGit).not.toHaveBeenCalled();
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });

  it('refuses a repository with no commits', async () => {
    const empty = join(f.base, 'empty');
    mkdirSync(empty);
    git(empty, 'init', '-q', '-b', 'main');
    const p = f.projects.upsert(f.rootId, empty, 'empty');
    expect(await createWorktree(f.deps, p, req(p.id, 'new', 'x', join(f.base, 'ex')))).toEqual({ kind: 'invalid', reason: 'no-commits' });
    expect(f.runGitCommand).not.toHaveBeenCalled();
  });

  it("puts the default folder under the main worktree from a linked worktree's project, and keeps it out of the main worktree's status", async () => {
    addWorktree(f.main, join(f.base, 'linked'), 'linked');
    const linkedP = f.projects.upsert(f.rootId, join(f.base, 'linked'), 'linked');
    const list = await listWorktrees(f.deps, linkedP);
    if (list.kind !== 'ok') throw new Error(list.kind);
    expect(list.defaultParent).toBe(join(f.main, '.worktrees'));
    const target = join(list.defaultParent, 'feature-y');
    expect((await createWorktree(f.deps, linkedP, req(linkedP.id, 'new', 'feature/y', target))).kind).toBe('created');
    expect(git(f.main, 'status', '--porcelain', '-uall')).toBe('');
    expect(readFileSync(join(f.main, '.git', 'info', 'exclude'), 'utf8')).toContain('.worktrees/\n');
    expect(existsSync(join(f.main, '.gitignore'))).toBe(false);
  });

  it('does not touch info/exclude for a folder outside .worktrees/', async () => {
    const exclude = join(f.main, '.git', 'info', 'exclude');
    const before = readFileSync(exclude, 'utf8');
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await createWorktree(f.deps, p, req(p.id, 'new', 'side', join(f.base, 'side')));
    expect(readFileSync(exclude, 'utf8')).toBe(before);
  });

  it.skipIf(!posix)('runs the post-checkout hook', async () => {
    const marker = join(f.base, 'hook.marker');
    const hook = join(f.main, '.git', 'hooks', 'post-checkout');
    mkdirSync(join(f.main, '.git', 'hooks'), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await createWorktree(f.deps, p, req(p.id, 'new', 'h', join(f.base, 'h')));
    expect(existsSync(marker)).toBe(true);
  });

  it('passes the arguments as an array, with the branch after -b and the path after --', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    const target = join(f.base, 'argv');
    await createWorktree(f.deps, p, req(p.id, 'new', 'nb', target));
    expect(gitArgs(f).filter((a) => a[0] === 'worktree' && a[1] === 'add')).toEqual([['worktree', 'add', '-b', 'nb', '--', target, headOf(f.main)]]);
  });

  it.skipIf(!posix)('gives timeout when the add runs past the injected limit', async () => {
    const hook = join(f.main, '.git', 'hooks', 'post-checkout');
    mkdirSync(join(f.main, '.git', 'hooks'), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\nsleep 3\n');
    chmodSync(hook, 0o755);
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    expect(await createWorktree(f.deps, p, req(p.id, 'new', 'slow', join(f.base, 'slow')), { timeoutMs: 300 })).toEqual({ kind: 'timeout' });
    expect(f.runGitCommand.mock.calls.at(-1)?.[2]).toEqual({ timeout: 300 });
  });

  it('uses a five-minute limit by default', async () => {
    const p = f.projects.upsert(f.rootId, f.main, 'proj');
    await createWorktree(f.deps, p, req(p.id, 'new', 'd', join(f.base, 'd')));
    expect(f.runGitCommand.mock.calls.at(-1)?.[2]).toEqual({ timeout: 300_000 });
  });
});
