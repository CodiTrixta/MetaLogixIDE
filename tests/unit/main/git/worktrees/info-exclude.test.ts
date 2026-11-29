import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGitCommand as runGit } from '@main/git/run-git-command';
import { ensureWorktreesExcluded } from '@main/git/worktrees/info-exclude';
import { commitAll, git, initRepo, stubGitEnv } from '../temp-repo';

let base: string;
let main: string;
let exclude: string;
beforeEach(() => {
  stubGitEnv();
  ({ base, root: main } = initRepo('wt-excl-'));
  exclude = join(main, '.git', 'info', 'exclude');
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(base, { recursive: true, force: true }); });

describe('ensureWorktreesExcluded', () => {
  it('appends .worktrees/ once, keeping existing lines and the trailing newline', async () => {
    writeFileSync(exclude, '# mine\n*.log\n');
    expect(await ensureWorktreesExcluded(runGit, main, join(main, '.git'))).toBe('appended');
    expect(await ensureWorktreesExcluded(runGit, main, join(main, '.git'))).toBe('ignored');
    expect(readFileSync(exclude, 'utf8')).toBe('# mine\n*.log\n.worktrees/\n');
  });

  it('adds a newline first when the file lacks a trailing one', async () => {
    writeFileSync(exclude, '*.log');
    await ensureWorktreesExcluded(runGit, main, join(main, '.git'));
    expect(readFileSync(exclude, 'utf8')).toBe('*.log\n.worktrees/\n');
  });

  it('creates info/ and the file when they are missing', async () => {
    rmSync(join(main, '.git', 'info'), { recursive: true, force: true });
    expect(await ensureWorktreesExcluded(runGit, main, join(main, '.git'))).toBe('appended');
    expect(readFileSync(exclude, 'utf8')).toBe('.worktrees/\n');
  });

  it('writes nothing when check-ignore already ignores the folder, and never touches .gitignore', async () => {
    writeFileSync(join(main, '.gitignore'), '.worktrees/\n');
    commitAll(main);
    const before = readFileSync(exclude, 'utf8');
    const mtime = statSync(exclude).mtimeMs;
    expect(await ensureWorktreesExcluded(runGit, main, join(main, '.git'))).toBe('ignored');
    expect(readFileSync(exclude, 'utf8')).toBe(before);
    expect(statSync(exclude).mtimeMs).toBe(mtime);
    expect(readFileSync(join(main, '.gitignore'), 'utf8')).toBe('.worktrees/\n');
  });

  it('never adds the line twice, even when a .gitignore negation keeps git from honouring it', async () => {
    writeFileSync(exclude, '.worktrees/\n');
    writeFileSync(join(main, '.gitignore'), '!.worktrees/\n');
    await ensureWorktreesExcluded(runGit, main, join(main, '.git'));
    expect(readFileSync(exclude, 'utf8')).toBe('.worktrees/\n');
  });

  it('does not create a .gitignore when appending', async () => {
    await ensureWorktreesExcluded(runGit, main, join(main, '.git'));
    expect(existsSync(join(main, '.gitignore'))).toBe(false);
  });

  it('makes the folder ignored for git status in the main worktree', async () => {
    writeFileSync(join(main, 'f'), 'x'); commitAll(main);
    await ensureWorktreesExcluded(runGit, main, join(main, '.git'));
    git(main, 'worktree', 'add', '-q', '-b', 'x', join(main, '.worktrees', 'x'));
    expect(git(main, 'status', '--porcelain', '-uall')).toBe('');
  });
});
