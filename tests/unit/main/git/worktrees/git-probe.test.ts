import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runGit, type GitRunResult, type GitRunner } from '@main/git/run-git';
import { createGitVersionProbe, parseGitVersion, probeHead, probeRepo } from '@main/git/worktrees/git-probe';
import { commitAll, git, initRepo, stubGitEnv, tempProject } from '../temp-repo';
import { writeFileSync } from 'node:fs';

const ok = (stdout: string): GitRunResult => ({ stdout: Buffer.from(stdout), stderr: '', status: 0, tooLarge: false, timedOut: false });
const bases: string[] = [];
beforeEach(() => stubGitEnv());
afterEach(() => { vi.unstubAllEnvs(); for (const b of bases.splice(0)) rmSync(b, { recursive: true, force: true }); });

describe('parseGitVersion', () => {
  it.each([
    ['git version 2.56.0\n', [2, 56, 0]],
    ['git version 2.35.1.windows.2\n', [2, 35, 1]],
    ['git version 2.39.3 (Apple Git-145)\n', [2, 39, 3]],
    ['git version 2.36\n', [2, 36, 0]],
  ])('parses %j', (out, expected) => {
    expect(parseGitVersion(out)).toEqual(expected);
  });
  it('returns null for unrelated output', () => {
    expect(parseGitVersion('hello')).toBeNull();
  });
});

describe('createGitVersionProbe', () => {
  it('says ok for 2.36 and later, too old below it', async () => {
    expect(await createGitVersionProbe(async () => ok('git version 2.36.0\n'))()).toBe('ok');
    expect(await createGitVersionProbe(async () => ok('git version 3.0.0\n'))()).toBe('ok');
    expect(await createGitVersionProbe(async () => ok('git version 2.35.9\n'))()).toBe('git-too-old');
    expect(await createGitVersionProbe(async () => ok('git version 1.99.0\n'))()).toBe('git-too-old');
  });

  it('says git-missing when git cannot be spawned (null status, no timeout)', async () => {
    const run: GitRunner = async () => ({ stdout: Buffer.alloc(0), stderr: 'spawn git ENOENT', status: null, tooLarge: false, timedOut: false });
    expect(await createGitVersionProbe(run)()).toBe('git-missing');
  });

  it('runs git version once per probe and reuses the answer', async () => {
    const run = vi.fn<GitRunner>(async () => ok('git version 2.56.0\n'));
    const probe = createGitVersionProbe(run);
    await probe(); await probe();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![1]).toEqual(['version']);
  });

  it('does not remember a timed-out run', async () => {
    const run = vi.fn<GitRunner>()
      .mockResolvedValueOnce({ stdout: Buffer.alloc(0), stderr: '', status: null, tooLarge: false, timedOut: true })
      .mockResolvedValue(ok('git version 2.56.0\n'));
    const probe = createGitVersionProbe(run);
    expect(await probe()).toBe('git-missing');
    expect(await probe()).toBe('ok');
  });

  it('treats unparseable version output as usable git', async () => {
    expect(await createGitVersionProbe(async () => ok('git version custom-build\n'))()).toBe('ok');
  });
});

describe('probeRepo (real git)', () => {
  it('says not-repo outside a repository', async () => {
    const { base, root } = tempProject('wt-probe-');
    bases.push(base);
    expect(await probeRepo(runGit, root, process.platform)).toEqual({ kind: 'not-repo' });
  });

  it('gives the toplevel and the absolute common dir from a subfolder', async () => {
    const { base, root } = initRepo('wt-probe-');
    bases.push(base);
    mkdirSync(join(root, 'sub'));
    expect(await probeRepo(runGit, join(root, 'sub'), process.platform)).toEqual({ kind: 'repo', toplevel: root, commonDir: join(root, '.git') });
  });

  it('gives the main repository common dir from a linked worktree', async () => {
    const { base, root } = initRepo('wt-probe-');
    bases.push(base);
    writeFileSync(join(root, 'f'), 'x'); commitAll(root);
    git(root, 'worktree', 'add', '-q', join(base, 'linked'));
    expect(await probeRepo(runGit, join(base, 'linked'), process.platform)).toEqual({ kind: 'repo', toplevel: join(base, 'linked'), commonDir: join(root, '.git') });
  });

  it('keeps a toplevel with a newline in its name intact', async () => {
    const { base } = tempProject('wt-probe-');
    bases.push(base);
    const odd = join(base, 'new\nline');
    mkdirSync(odd);
    git(odd, 'init', '-q', '-b', 'main');
    expect(await probeRepo(runGit, odd, process.platform)).toEqual({ kind: 'repo', toplevel: odd, commonDir: join(odd, '.git') });
  });

  it('says submodule inside a submodule checkout', async () => {
    const { base, root } = initRepo('wt-probe-');
    bases.push(base);
    const sub = join(base, 'subsrc');
    mkdirSync(sub);
    git(sub, 'init', '-q', '-b', 'main');
    writeFileSync(join(sub, 'f'), 'x'); commitAll(sub);
    writeFileSync(join(root, 'f'), 'x'); commitAll(root);
    git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'mod');
    expect(await probeRepo(runGit, join(root, 'mod'), process.platform)).toEqual({ kind: 'submodule' });
    expect((await probeRepo(runGit, root, process.platform)).kind).toBe('repo');
  });
});

describe('probeHead (real git)', () => {
  it('says no commits in an empty repository', async () => {
    const { base, root } = initRepo('wt-probe-');
    bases.push(base);
    expect(await probeHead(runGit, root)).toEqual({ hasCommits: false, sha: null });
  });

  it('gives the HEAD sha once there is a commit', async () => {
    const { base, root } = initRepo('wt-probe-');
    bases.push(base);
    writeFileSync(join(root, 'f'), 'x'); commitAll(root);
    expect(await probeHead(runGit, root)).toEqual({ hasCommits: true, sha: git(root, 'rev-parse', 'HEAD').trim() });
  });
});
