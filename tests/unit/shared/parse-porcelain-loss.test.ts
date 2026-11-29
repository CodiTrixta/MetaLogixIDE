import { describe, it, expect } from 'vitest';
import { parsePorcelainLoss } from '@shared/parse-porcelain-loss';

const z = (...records: string[]) => records.map((r) => `${r}\0`).join('');

describe('parsePorcelainLoss', () => {
  it('counts nothing for a clean tree', () => {
    expect(parsePorcelainLoss('')).toEqual({ modified: 0, untracked: 0, nestedRepos: [] });
  });

  it('counts ?? as untracked and every other status as modified', () => {
    expect(parsePorcelainLoss(z(' M a', 'M  b', 'MM c', 'A  d', ' D e', 'D  f', 'UU g', '?? h', '?? i', ' T j'))).toEqual({ modified: 8, untracked: 2, nestedRepos: [] });
  });

  it('counts a rename or copy once and skips its source record', () => {
    expect(parsePorcelainLoss(z('R  new', 'old', 'C  copy', 'src', '?? u'))).toEqual({ modified: 2, untracked: 1, nestedRepos: [] });
  });

  it('handles a rename in the worktree column', () => {
    expect(parsePorcelainLoss(z(' R new', 'old', ' M x'))).toEqual({ modified: 2, untracked: 0, nestedRepos: [] });
  });

  it('does not count ignored entries', () => {
    expect(parsePorcelainLoss(z('!! build/', '?? a'))).toEqual({ modified: 0, untracked: 1, nestedRepos: [] });
  });

  it('keeps paths with spaces and newlines in one record', () => {
    expect(parsePorcelainLoss(z('?? with space', '?? new\nline', ' M ü'))).toEqual({ modified: 1, untracked: 2, nestedRepos: [] });
  });

  it('treats a rename source that looks like a status line as a path', () => {
    expect(parsePorcelainLoss(z('R  new', '?? old-named-oddly'))).toEqual({ modified: 1, untracked: 0, nestedRepos: [] });
  });

  it('reports an untracked directory record (a nested repository or worktree) as nested, not as an untracked file', () => {
    expect(parsePorcelainLoss(z('?? a', '?? .worktrees/y/', '?? clone/', ' M b'))).toEqual({ modified: 1, untracked: 1, nestedRepos: ['.worktrees/y', 'clone'] });
  });

  it('does not treat an ignored directory or a rename source ending in a slash as nested', () => {
    expect(parsePorcelainLoss(z('!! build/', 'R  new', 'old/'))).toEqual({ modified: 1, untracked: 0, nestedRepos: [] });
  });
});
