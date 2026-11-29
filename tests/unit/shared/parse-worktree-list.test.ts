import { describe, it, expect } from 'vitest';
import { parseWorktreeList } from '@shared/parse-worktree-list';

/** Builds `git worktree list --porcelain -z` output: each attribute NUL-terminated, each entry closed by an extra NUL. */
function z(...entries: string[][]): string {
  return entries.map((attrs) => attrs.map((a) => `${a}\0`).join('') + '\0').join('');
}

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);

describe('parseWorktreeList', () => {
  it('parses the main worktree on a branch', () => {
    expect(parseWorktreeList(z(['worktree /r/main', `HEAD ${SHA}`, 'branch refs/heads/main']))).toEqual([
      { path: '/r/main', head: SHA, branch: 'main', detached: false, bare: false, locked: null, prunable: false },
    ]);
  });

  it('keeps nested branch names after refs/heads/', () => {
    const [e] = parseWorktreeList(z(['worktree /r/x', `HEAD ${SHA}`, 'branch refs/heads/feature/x']));
    expect(e!.branch).toBe('feature/x');
  });

  it('parses a detached entry', () => {
    const [e] = parseWorktreeList(z(['worktree /r/d', `HEAD ${SHA2}`, 'detached']));
    expect(e).toMatchObject({ head: SHA2, branch: null, detached: true });
  });

  it('parses a bare entry with no HEAD', () => {
    const [e] = parseWorktreeList(z(['worktree /r/bare.git', 'bare']));
    expect(e).toEqual({ path: '/r/bare.git', head: null, branch: null, detached: false, bare: true, locked: null, prunable: false });
  });

  it('parses locked with and without a reason', () => {
    const list = parseWorktreeList(z(
      ['worktree /r/a', `HEAD ${SHA}`, 'branch refs/heads/a', 'locked'],
      ['worktree /r/b', `HEAD ${SHA}`, 'branch refs/heads/b', 'locked on usb stick'],
    ));
    expect(list.map((e) => e.locked)).toEqual([{ reason: null }, { reason: 'on usb stick' }]);
  });

  it('keeps a newline inside a lock reason (only -z can carry it)', () => {
    const [e] = parseWorktreeList(z(['worktree /r/a', `HEAD ${SHA}`, 'detached', 'locked line1\nline2']));
    expect(e!.locked).toEqual({ reason: 'line1\nline2' });
  });

  it('parses prunable with and without a reason', () => {
    const list = parseWorktreeList(z(
      ['worktree /r/a', `HEAD ${SHA}`, 'detached', 'prunable gitdir file points to non-existent location'],
      ['worktree /r/b', `HEAD ${SHA}`, 'detached', 'prunable'],
      ['worktree /r/c', `HEAD ${SHA}`, 'detached'],
    ));
    expect(list.map((e) => e.prunable)).toEqual([true, true, false]);
  });

  it('keeps paths with spaces, unicode and newlines intact', () => {
    const list = parseWorktreeList(z(
      ['worktree /r/main', `HEAD ${SHA}`, 'branch refs/heads/main'],
      ['worktree /r/with space/ünï cødé', `HEAD ${SHA}`, 'branch refs/heads/u'],
      ['worktree /r/new\nline', `HEAD ${SHA}`, 'branch refs/heads/n'],
    ));
    expect(list.map((e) => e.path)).toEqual(['/r/main', '/r/with space/ünï cødé', '/r/new\nline']);
  });

  it('keeps entry order, so the main worktree stays first', () => {
    const list = parseWorktreeList(z(
      ['worktree /r/z-main', `HEAD ${SHA}`, 'branch refs/heads/main'],
      ['worktree /r/a', `HEAD ${SHA}`, 'branch refs/heads/a'],
    ));
    expect(list.map((e) => e.path)).toEqual(['/r/z-main', '/r/a']);
  });

  it('returns an empty list for empty output', () => {
    expect(parseWorktreeList('')).toEqual([]);
  });

  it('ignores unknown attributes and records without a worktree line', () => {
    const out = z(['HEAD x'], ['worktree /r/a', `HEAD ${SHA}`, 'branch refs/heads/a', 'future-attr value']);
    expect(parseWorktreeList(out)).toEqual([
      { path: '/r/a', head: SHA, branch: 'a', detached: false, bare: false, locked: null, prunable: false },
    ]);
  });

  it('does not attach attributes after an entry terminator to the entry before it', () => {
    const out = z(['worktree /r/a', `HEAD ${SHA}`, 'branch refs/heads/a'], ['locked stray', 'prunable']);
    expect(parseWorktreeList(out)).toEqual([
      { path: '/r/a', head: SHA, branch: 'a', detached: false, bare: false, locked: null, prunable: false },
    ]);
  });

  it('tolerates output missing the final entry terminator', () => {
    const list = parseWorktreeList(`worktree /r/a\0HEAD ${SHA}\0detached\0`);
    expect(list).toHaveLength(1);
    expect(list[0]!.detached).toBe(true);
  });

  it('keeps a branch outside refs/heads as the full ref', () => {
    const [e] = parseWorktreeList(z(['worktree /r/a', `HEAD ${SHA}`, 'branch refs/remotes/o/x']));
    expect(e!.branch).toBe('refs/remotes/o/x');
  });
});
