/**
 * Keeps the default `.worktrees/` folder out of the main worktree's `git status`. When git does not
 * already ignore it, the fixed line `.worktrees/` is appended to `<common dir>/info/exclude`, the
 * repository's own uncommitted exclude file (per gitignore(5), `$GIT_COMMON_DIR/info/exclude`). The
 * common dir comes from git, never from the renderer, and a committed `.gitignore` is never touched.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { runGitCommand } from '@main/git/run-git-command';

const LINE = '.worktrees/';
const PROBE = { timeout: 5000 };

/** The file's text, or '' when it does not exist yet. */
async function readOrEmpty(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  }
}

/**
 * Ensures `.worktrees/` is ignored in the main worktree at `mainPath`; says whether a line was appended.
 * `check-ignore` goes through the plain command runner because it refuses `runGit`'s literal-pathspec flag.
 */
export async function ensureWorktreesExcluded(run: typeof runGitCommand, mainPath: string, commonDir: string): Promise<'ignored' | 'appended'> {
  const check = await run(mainPath, ['check-ignore', '-q', LINE], PROBE);
  if (check.status === 0) return 'ignored';
  const file = join(commonDir, 'info', 'exclude');
  const text = await readOrEmpty(file);
  if (text.split(/\r?\n/).includes(LINE)) return 'ignored';
  await mkdir(join(commonDir, 'info'), { recursive: true });
  await appendFile(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${LINE}\n`);
  return 'appended';
}
