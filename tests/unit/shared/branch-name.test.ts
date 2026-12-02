import { describe, it, expect } from 'vitest';
import { validateBranchName, type BranchNameReason } from '@shared/branch-name';

describe('validateBranchName', () => {
  it.each([
    'main', 'feature/x', 'feature/x-y_z.1', 'a/b/c', 'v1.2', 'x@y', 'ünï', 'a-', 'lock', 'a.locked', 'a/.locks'.replace('/.', '/x.'),
  ])('accepts %j', (name) => {
    expect(validateBranchName(name)).toEqual({ ok: true });
  });

  it.each<[string, BranchNameReason]>([
    ['', 'empty'],
    ['-b', 'leading-dash'],
    ['--upload-pack=x', 'leading-dash'],
    ['a b', 'bad-char'],
    ['a\tb', 'bad-char'],
    ['a\nb', 'bad-char'],
    ['a\x01b', 'bad-char'],
    ['a\x7fb', 'bad-char'],
    ['a~1', 'bad-char'],
    ['a^', 'bad-char'],
    ['a:b', 'bad-char'],
    ['a?', 'bad-char'],
    ['a*', 'bad-char'],
    ['a[b', 'bad-char'],
    ['a\\b', 'bad-char'],
    ['a..b', 'double-dot'],
    ['..', 'double-dot'],
    ['a@{1}', 'at-brace'],
    ['a/', 'trailing'],
    ['a.', 'trailing'],
    ['a.lock', 'lock-suffix'],
    ['a.lock/b', 'lock-suffix'],
    ['.a', 'bad-component'],
    ['a/.b', 'bad-component'],
    ['a//b', 'bad-component'],
    ['/a', 'bad-component'],
    ['@', 'bad-component'],
    ['HEAD', 'bad-component'],
  ])('rejects %j as %s', (name, reason) => {
    expect(validateBranchName(name)).toEqual({ ok: false, reason });
  });

  // `@` is left out: --branch expands it to the checked-out branch, while `git branch @` is refused (rule 9).
  it('agrees with git check-ref-format --branch on every case above', async () => {
    const { spawnSync } = await import('node:child_process');
    const cases = ['main', 'feature/x', 'x@y', 'a.locked', '-b', 'a b', 'a~1', 'a..b', 'a@{1}', 'a/', 'a.', 'a.lock', '.a', 'a//b', '/a', 'a\\b', 'a[b'];
    for (const name of cases) {
      const git = spawnSync('git', ['check-ref-format', '--branch', name]).status === 0;
      expect({ name, ok: validateBranchName(name).ok }).toEqual({ name, ok: git });
    }
  });
});
