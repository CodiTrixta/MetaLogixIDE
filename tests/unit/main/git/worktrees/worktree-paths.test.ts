import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isInside, nativeGitPath, pathKey, realPathKeySync, realPathOf, samePath, toRootForm } from '@main/git/worktrees/worktree-paths';

const posix = process.platform !== 'win32';
const temps: string[] = [];
function temp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'wt-paths-')));
  temps.push(d);
  return d;
}
afterEach(() => { for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('nativeGitPath', () => {
  it('turns git C:/ paths into backslash form on win32', () => {
    expect(nativeGitPath('C:/Users/me/repo', 'win32')).toBe('C:\\Users\\me\\repo');
  });
  it('leaves posix paths alone', () => {
    expect(nativeGitPath('/home/me/repo', 'linux')).toBe('/home/me/repo');
  });
  it('drops a trailing separator', () => {
    expect(nativeGitPath('/home/me/repo/', 'linux')).toBe('/home/me/repo');
    expect(nativeGitPath('C:/repo/', 'win32')).toBe('C:\\repo');
  });
});

describe('samePath', () => {
  it('is exact on posix', () => {
    expect(samePath('/a/b', '/a/b', 'linux')).toBe(true);
    expect(samePath('/a/B', '/a/b', 'linux')).toBe(false);
  });
  it('folds case on win32 and ignores separator style', () => {
    expect(samePath('C:\\Repo\\WT', 'c:/repo/wt', 'win32')).toBe(true);
  });
  it('normalises . and .. segments', () => {
    expect(samePath('/a/x/../b', '/a/b', 'linux')).toBe(true);
  });
  it('does not treat a prefix as the same path', () => {
    expect(samePath('/a/wt', '/a/wt2', 'linux')).toBe(false);
  });
});

describe('isInside', () => {
  it('counts the folder itself and anything below it', () => {
    expect(isInside('/r/wt', '/r/wt', 'linux')).toBe(true);
    expect(isInside('/r/wt/sub/deep', '/r/wt', 'linux')).toBe(true);
  });
  it('rejects a sibling whose name merely starts with the folder name', () => {
    expect(isInside('/r/wt2', '/r/wt', 'linux')).toBe(false);
    expect(isInside('/r/wt2/x', '/r/wt', 'linux')).toBe(false);
  });
  it('rejects the parent and escapes through ..', () => {
    expect(isInside('/r', '/r/wt', 'linux')).toBe(false);
    expect(isInside('/r/wt/../other', '/r/wt', 'linux')).toBe(false);
  });
  it('treats a child folder named ..x as inside', () => {
    expect(isInside('/r/wt/..x', '/r/wt', 'linux')).toBe(true);
  });
  it('rejects another drive on win32', () => {
    expect(isInside('D:\\r\\wt', 'C:\\r\\wt', 'win32')).toBe(false);
  });
  it('folds case on win32', () => {
    expect(isInside('C:\\R\\WT\\sub', 'c:\\r\\wt', 'win32')).toBe(true);
    expect(isInside('C:\\R\\WT2', 'c:\\r\\wt', 'win32')).toBe(false);
  });
  it('does not fold case on linux', () => {
    expect(isInside('/R/wt/sub', '/r/wt', 'linux')).toBe(false);
  });
});

describe('realPathOf', () => {
  it.skipIf(!posix)('resolves symlinks to the real folder', async () => {
    const base = temp();
    mkdirSync(join(base, 'real'));
    symlinkSync(join(base, 'real'), join(base, 'link'));
    expect(await realPathOf(join(base, 'link'))).toEqual({ path: join(base, 'real'), exists: true });
  });
  it.skipIf(!posix)('resolves the existing ancestor of a missing path through its symlink', async () => {
    const base = temp();
    mkdirSync(join(base, 'real'));
    symlinkSync(join(base, 'real'), join(base, 'link'));
    expect(await realPathOf(join(base, 'link', 'gone', 'deeper'))).toEqual({ path: join(base, 'real', 'gone', 'deeper'), exists: false });
  });
  it('keeps the lexical, resolved form for a path that does not exist', async () => {
    const base = temp();
    expect(await realPathOf(join(base, 'gone', '..', 'gone2'))).toEqual({ path: join(base, 'gone2'), exists: false });
  });
});

describe('toRootForm', () => {
  it('rebuilds the path under the root as the user added it', () => {
    const roots = [{ path: '/home/me/code', real: '/data/code' }];
    expect(toRootForm('/data/code/app/.worktrees/x', roots, 'linux')).toBe('/home/me/code/app/.worktrees/x');
  });
  it('returns the root path itself for the root folder', () => {
    expect(toRootForm('/data/code', [{ path: '/home/me/code', real: '/data/code' }], 'linux')).toBe('/home/me/code');
  });
  it('picks the deepest matching root', () => {
    const roots = [{ path: '/c', real: '/c' }, { path: '/link/app', real: '/c/app' }];
    expect(toRootForm('/c/app/wt', roots, 'linux')).toBe('/link/app/wt');
  });
  it('returns null when no root contains the path, prefix siblings included', () => {
    expect(toRootForm('/data/code2/x', [{ path: '/c', real: '/data/code' }], 'linux')).toBeNull();
  });
  it('works with win32 case folding', () => {
    expect(toRootForm('C:\\Code\\App\\wt', [{ path: 'D:\\link', real: 'c:\\code' }], 'win32')).toBe('D:\\link\\App\\wt');
  });
});

describe('pathKey and realPathKeySync', () => {
  it('folds case only on win32', () => {
    expect(pathKey('C:\\Repo', 'win32')).toBe('c:\\repo');
    expect(pathKey('/Repo', 'linux')).toBe('/Repo');
  });
  it.skipIf(!posix)('resolves a symlink to the real key, and keeps a missing path lexical', () => {
    const base = temp();
    mkdirSync(join(base, 'real'));
    symlinkSync(join(base, 'real'), join(base, 'link'));
    expect(realPathKeySync(join(base, 'link'), 'linux')).toBe(join(base, 'real'));
    expect(realPathKeySync(join(base, 'nope', '..', 'gone'), 'linux')).toBe(join(base, 'gone'));
  });
});
