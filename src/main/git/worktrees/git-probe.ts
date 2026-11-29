/**
 * Read-only git probes the Worktrees section runs before listing: is git installed and new enough
 * (2.36, for `worktree list -z`), is the project folder in a repository and not a submodule, and
 * does HEAD point at a commit. Each rev-parse query is its own call, so a path holding a newline is
 * never split; only git's single trailing newline is stripped.
 */
import type { GitRunner } from '@main/git/run-git';
import { nativeGitPath } from './worktree-paths';

export type GitVersionStatus = 'ok' | 'git-missing' | 'git-too-old';

export type RepoProbe =
  | { kind: 'not-repo' }
  | { kind: 'submodule' }
  | { kind: 'repo'; toplevel: string; commonDir: string };

const PROBE = { maxBuffer: 64 * 1024, timeout: 5000 };
const MIN_VERSION: readonly [number, number] = [2, 36];

/** `[major, minor, patch]` from `git version` output (Windows and Apple suffixes allowed), else null. */
export function parseGitVersion(stdout: string): [number, number, number] | null {
  const m = /^git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(stdout.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** Classifies one `git version` run; unparseable output from a git that ran counts as usable. */
function classifyVersion(status: number | null, stdout: string): GitVersionStatus {
  if (status !== 0) return 'git-missing';
  const v = parseGitVersion(stdout);
  if (!v) return 'ok';
  const [major, minor] = v;
  return major > MIN_VERSION[0] || (major === MIN_VERSION[0] && minor >= MIN_VERSION[1]) ? 'ok' : 'git-too-old';
}

/** A probe that runs `git version` once and remembers the answer; a timed-out run is not remembered. */
export function createGitVersionProbe(run: GitRunner): () => Promise<GitVersionStatus> {
  let known: GitVersionStatus | null = null;
  return async () => {
    if (known) return known;
    const r = await run(process.cwd(), ['version'], PROBE);
    const status = classifyVersion(r.status, r.stdout.toString('utf8'));
    if (!r.timedOut) known = status;
    return status;
  };
}

/** Output of a successful one-value rev-parse, without git's trailing newline; null on failure. */
async function revParse(run: GitRunner, cwd: string, args: readonly string[]): Promise<string | null> {
  const r = await run(cwd, ['rev-parse', ...args], PROBE);
  if (r.status !== 0) return null;
  return r.stdout.toString('utf8').replace(/\n$/, '');
}

/** Whether `cwd` is in a repository, a submodule, or neither; with the worktree toplevel and the absolute common dir. */
export async function probeRepo(run: GitRunner, cwd: string, platform: NodeJS.Platform): Promise<RepoProbe> {
  const superproject = await revParse(run, cwd, ['--show-superproject-working-tree']);
  if (superproject === null) return { kind: 'not-repo' };
  if (superproject !== '') return { kind: 'submodule' };
  const [toplevel, commonDir] = await Promise.all([
    revParse(run, cwd, ['--show-toplevel']),
    revParse(run, cwd, ['--path-format=absolute', '--git-common-dir']),
  ]);
  if (!toplevel || !commonDir) return { kind: 'not-repo' };
  return { kind: 'repo', toplevel: nativeGitPath(toplevel, platform), commonDir: nativeGitPath(commonDir, platform) };
}

/** Whether HEAD in `cwd` resolves to a commit, and its sha. */
export async function probeHead(run: GitRunner, cwd: string): Promise<{ hasCommits: boolean; sha: string | null }> {
  const sha = await revParse(run, cwd, ['--verify', '-q', 'HEAD']);
  return sha ? { hasCommits: true, sha } : { hasCommits: false, sha: null };
}
