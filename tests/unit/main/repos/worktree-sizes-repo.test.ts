import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb } from '@main/db/connection';
import { runMigrations } from '@main/db/migrator';
import { WorktreeSizesRepo } from '@main/repos/worktree-sizes-repo';
import type { SizeSnapshot } from '@shared/worktree-types';

const migrationsDir = resolve(__dirname, '../../../../migrations');

function fresh(): WorktreeSizesRepo {
  const db = openDb(join(mkdtempSync(join(tmpdir(), 'wts-')), 'db'));
  runMigrations(db, migrationsDir);
  return new WorktreeSizesRepo(db);
}

const snap = (bytes: number, over: Partial<SizeSnapshot> = {}): SizeSnapshot =>
  ({ bytes, approximate: false, partial: false, countedAt: 1_700_000_000_000, ...over });

describe('WorktreeSizesRepo', () => {
  it('reads back an upserted snapshot by path, booleans included', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(4096, { approximate: true, partial: true }));
    expect(repo.getMany(['/r/a'])).toEqual(new Map([['/r/a', snap(4096, { approximate: true, partial: true })]]));
  });

  it('stores approximate and partial independently', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1, { approximate: true }));
    repo.upsert({ path: '/r/b', commonDir: '/r/.git', kind: 'worktree' }, snap(1, { partial: true }));
    const got = repo.getMany(['/r/a', '/r/b']);
    expect([got.get('/r/a'), got.get('/r/b')]).toEqual([snap(1, { approximate: true }), snap(1, { partial: true })]);
  });

  it('replaces the row on a second upsert for the same path', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(2, { countedAt: 5 }));
    expect(repo.getMany(['/r/a']).get('/r/a')).toEqual(snap(2, { countedAt: 5 }));
  });

  it('keeps byte counts above 2^32 exact', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(12_345_678_901_234));
    expect(repo.getMany(['/r/a']).get('/r/a')?.bytes).toBe(12_345_678_901_234);
  });

  it('returns only the requested paths and nothing for an empty request', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.upsert({ path: '/r/b', commonDir: '/r/.git', kind: 'worktree' }, snap(2));
    expect([...repo.getMany(['/r/b', '/r/missing']).keys()]).toEqual(['/r/b']);
    expect(repo.getMany([]).size).toBe(0);
  });

  it('treats paths with quotes and unicode as data', () => {
    const repo = fresh();
    const odd = "/r/it's ünï'; DROP TABLE worktree_sizes; --";
    repo.upsert({ path: odd, commonDir: '/r/.git', kind: 'worktree' }, snap(7));
    expect(repo.getMany([odd]).get(odd)?.bytes).toBe(7);
  });

  it('deletes worktree rows of the same common dir that are no longer listed', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.upsert({ path: '/r/gone', commonDir: '/r/.git', kind: 'worktree' }, snap(2));
    repo.upsert({ path: '/r/.git', commonDir: '/r/.git', kind: 'shared' }, snap(3));
    repo.upsert({ path: '/o/x', commonDir: '/o/.git', kind: 'worktree' }, snap(4));
    repo.deleteUnlisted('/r/.git', ['/r/a']);
    expect([...repo.getMany(['/r/a', '/r/gone', '/r/.git', '/o/x']).keys()].sort()).toEqual(['/o/x', '/r/.git', '/r/a']);
  });

  it('deletes every worktree row of the common dir when none are listed', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.deleteUnlisted('/r/.git', []);
    expect(repo.getMany(['/r/a']).size).toBe(0);
  });

  it('deletes one row by path', () => {
    const repo = fresh();
    repo.upsert({ path: '/r/a', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.upsert({ path: '/r/b', commonDir: '/r/.git', kind: 'worktree' }, snap(1));
    repo.deletePath('/r/a');
    expect([...repo.getMany(['/r/a', '/r/b']).keys()]).toEqual(['/r/b']);
  });
});
