import { describe, it, expect, afterEach } from 'vitest';
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walkSize } from '@main/git/worktrees/size-walk';

const posix = process.platform !== 'win32';
const isRoot = process.getuid?.() === 0;
const temps: string[] = [];
function temp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'wt-walk-')));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) {
    try { chmodSync(join(d, 'root', 'locked'), 0o755); } catch { /* not every test locks a folder */ }
    rmSync(d, { recursive: true, force: true });
  }
});

/** Allocated bytes of each path, as `du` counts them: blocks × 512 of the entry itself. */
function allocated(...paths: string[]): number {
  return paths.reduce((sum, p) => sum + Number(lstatSync(p, { bigint: true }).blocks) * 512, 0);
}

const KB64 = Buffer.alloc(64 * 1024, 7);

describe.skipIf(!posix)('walkSize (posix allocation)', () => {
  it('sums blocks × 512 over the folder, its subfolders and files', () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(root, 'a.bin'), KB64);
    writeFileSync(join(root, 'sub', 'b.bin'), Buffer.alloc(200 * 1024, 1));
    const expected = allocated(root, join(root, 'sub'), join(root, 'a.bin'), join(root, 'sub', 'b.bin'));
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' })).toEqual({ bytes: expected, approximate: false });
  });

  it('counts a file with two hard links once', () => {
    const root = join(temp(), 'root');
    mkdirSync(root);
    writeFileSync(join(root, 'a.bin'), KB64);
    linkSync(join(root, 'a.bin'), join(root, 'b.bin'));
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' }).bytes).toBe(allocated(root, join(root, 'a.bin')));
  });

  it('counts a symlink itself and never follows it', () => {
    const base = temp();
    const root = join(base, 'root');
    mkdirSync(root);
    mkdirSync(join(base, 'big'));
    writeFileSync(join(base, 'big', 'x.bin'), Buffer.alloc(512 * 1024, 2));
    symlinkSync(join(base, 'big'), join(root, 'link'));
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' }).bytes).toBe(allocated(root, join(root, 'link')));
  });

  it('terminates on a symlink loop', () => {
    const root = join(temp(), 'root');
    mkdirSync(root);
    symlinkSync(root, join(root, 'self'));
    symlinkSync(join(root, 'b'), join(root, 'a'));
    symlinkSync(join(root, 'a'), join(root, 'b'));
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' }).bytes).toBe(
      allocated(root, join(root, 'self'), join(root, 'a'), join(root, 'b')));
  });

  it("skips the worktree's own top-level .git and listed nested worktrees at depth 2", () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, '.git', 'pack'), Buffer.alloc(300 * 1024, 3));
    const nested = join(root, '.worktrees', 'deep', 'wt');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, 'n.bin'), Buffer.alloc(300 * 1024, 4));
    writeFileSync(join(root, 'keep.bin'), KB64);
    const expected = allocated(root, join(root, '.worktrees'), join(root, '.worktrees', 'deep'), join(root, 'keep.bin'));
    expect(walkSize({ root, exclude: new Set([nested]), platform: 'linux' }).bytes).toBe(expected);
  });

  it('counts a .git below the top level (an inner repository, not this worktree’s metadata)', () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, 'vendor', '.git'), { recursive: true });
    writeFileSync(join(root, 'vendor', '.git', 'x'), KB64);
    const expected = allocated(root, join(root, 'vendor'), join(root, 'vendor', '.git'), join(root, 'vendor', '.git', 'x'));
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' }).bytes).toBe(expected);
  });

  it('reports every folder below the top level holding a .git folder or file, at any depth, once each', () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(join(root, 'vendor', '.git'), { recursive: true });
    mkdirSync(join(root, 'ignored', 'deep', 'clone'), { recursive: true });
    writeFileSync(join(root, 'ignored', 'deep', 'clone', '.git'), 'gitdir: /elsewhere\n');
    mkdirSync(join(root, 'plain', 'sub'), { recursive: true });
    writeFileSync(join(root, 'plain', 'sub', 'git'), 'x');
    const nested: string[] = [];
    walkSize({ root, exclude: new Set(), platform: 'linux', onNested: (p) => nested.push(p) });
    expect(nested.sort()).toEqual([join(root, 'ignored', 'deep', 'clone'), join(root, 'vendor')]);
  });

  it('never follows a symlink to a repository and skips excluded worktrees when looking for nested ones', () => {
    const base = temp();
    const root = join(base, 'root');
    mkdirSync(join(base, 'outside', '.git'), { recursive: true });
    mkdirSync(root);
    symlinkSync(join(base, 'outside'), join(root, 'link'));
    const listed = join(root, '.worktrees', 'y');
    mkdirSync(listed, { recursive: true });
    writeFileSync(join(listed, '.git'), 'gitdir: /x\n');
    const nested: string[] = [];
    walkSize({ root, exclude: new Set([listed]), platform: 'linux', onNested: (p) => nested.push(p) });
    expect(nested).toEqual([]);
  });

  it.skipIf(isRoot)('skips an unreadable folder and marks the size approximate', () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, 'locked'), { recursive: true });
    writeFileSync(join(root, 'locked', 'x.bin'), KB64);
    chmodSync(join(root, 'locked'), 0o000);
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' })).toEqual({
      bytes: allocated(root, join(root, 'locked')), approximate: true,
    });
  });

  it('reports a missing root as zero bytes, not approximate', () => {
    const root = join(temp(), 'nope');
    expect(walkSize({ root, exclude: new Set(), platform: 'linux' })).toEqual({ bytes: 0, approximate: false });
  });
});

describe('walkSize (win32 rules)', () => {
  it('sums file sizes, ignores folder entries, and always marks approximate', () => {
    const root = join(temp(), 'root');
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(root, 'a.txt'), 'x'.repeat(1000));
    writeFileSync(join(root, 'sub', 'b.txt'), 'y'.repeat(234));
    expect(walkSize({ root, exclude: new Set(), platform: 'win32' })).toEqual({ bytes: 1234, approximate: true });
  });

  it('still dedupes hard links', () => {
    const root = join(temp(), 'root');
    mkdirSync(root);
    writeFileSync(join(root, 'a.txt'), 'x'.repeat(1000));
    linkSync(join(root, 'a.txt'), join(root, 'b.txt'));
    expect(walkSize({ root, exclude: new Set(), platform: 'win32' }).bytes).toBe(1000);
  });
});

describe('walkSize progress', () => {
  it('reports progress at most once per interval of the injected clock', () => {
    const root = join(temp(), 'root');
    mkdirSync(root);
    for (let i = 0; i < 10; i++) writeFileSync(join(root, `f${i}`), 'x'.repeat(100));
    let t = 0;
    const seen: number[] = [];
    walkSize({ root, exclude: new Set(), platform: 'win32', now: () => (t += 100), progressEveryMs: 250, onProgress: (p) => seen.push(p.bytes) });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.length).toBeLessThanOrEqual(5);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it('reports nothing when the clock never advances past the interval', () => {
    const root = join(temp(), 'root');
    mkdirSync(root);
    writeFileSync(join(root, 'f'), 'x');
    const seen: number[] = [];
    walkSize({ root, exclude: new Set(), platform: 'win32', now: () => 0, onProgress: (p) => seen.push(p.bytes) });
    expect(seen).toEqual([]);
  });
});

describe('walkSize with an injected fs', () => {
  it('counts the blocks of folders themselves, as du does', () => {
    const st = (dir: boolean, blocks: bigint, ino: bigint) => ({ isDirectory: () => dir, isSymbolicLink: () => false, size: 0n, blocks, nlink: dir ? 2n : 1n, dev: 1n, ino });
    const tree: Record<string, string[]> = { '/r': ['d'], '/r/d': ['f'] };
    const fs = {
      opendirSync: (p: string) => { const names = [...(tree[p] ?? [])]; return { readSync: () => { const n = names.shift(); return n ? { name: n } : null; }, closeSync: () => {} }; },
      lstatSync: (p: string) => (p === '/r/d/f' ? st(false, 2n, 3n) : st(true, 8n, BigInt(p.length))),
    };
    expect(walkSize({ root: '/r', exclude: new Set(), platform: 'linux', fs })).toEqual({ bytes: (8 + 8 + 2) * 512, approximate: false });
  });

  it('marks approximate and goes on when a folder read fails with EPERM, but not ENOENT', () => {
    const err = (code: string) => Object.assign(new Error(code), { code });
    const stat = (dir: boolean, size: number) => ({ isDirectory: () => dir, isSymbolicLink: () => false, size: BigInt(size), blocks: dir ? 0n : 2n, nlink: 1n, dev: 1n, ino: BigInt(size) });
    const tree: Record<string, string[]> = { '/r': ['gone', 'perm', 'f'] };
    const fs = {
      opendirSync: (p: string) => {
        if (p === '/r/perm') throw err('EPERM');
        if (p === '/r/gone') throw err('ENOENT');
        const names = [...(tree[p] ?? [])];
        return { readSync: () => { const n = names.shift(); return n ? { name: n } : null; }, closeSync: () => {} };
      },
      lstatSync: (p: string) => (p === '/r/f' ? stat(false, 10) : stat(true, p.length)),
    };
    expect(walkSize({ root: '/r', exclude: new Set(), platform: 'linux', fs })).toEqual({ bytes: 1024, approximate: true });
    const noPerm = { ...fs, opendirSync: (p: string) => (p === '/r/perm' ? fs.opendirSync('/r/gone') : fs.opendirSync(p)) };
    expect(walkSize({ root: '/r', exclude: new Set(), platform: 'linux', fs: noPerm })).toEqual({ bytes: 1024, approximate: false });
  });

  it('matches .git case-insensitively on Windows only', () => {
    const st = (dir: boolean) => ({ isDirectory: () => dir, isSymbolicLink: () => false, size: 1n, blocks: 0n, nlink: 1n, dev: 1n, ino: 1n });
    const tree: Record<string, string[]> = { '/r': ['a'], '/r/a': ['.GIT'] };
    const fs = {
      opendirSync: (p: string) => { const names = [...(tree[p] ?? [])]; return { readSync: () => { const n = names.shift(); return n ? { name: n } : null; }, closeSync: () => {} }; },
      lstatSync: (p: string) => st(p in tree),
    };
    const seen = (platform: NodeJS.Platform) => { const n: string[] = []; walkSize({ root: '/r', exclude: new Set(), platform, fs, onNested: (p) => n.push(p) }); return n; };
    expect(seen('win32')).toEqual([join('/r', 'a')]);
    expect(seen('linux')).toEqual([]);
  });
});
