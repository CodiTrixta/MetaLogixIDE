import { describe, expect, it } from 'vitest';
import { agentFunctions } from '@main/agent-bus/shell-integration/functions';
import { bashInitFile } from '@main/agent-bus/shell-integration/bash';

const text = bashInitFile();
const at = (needle: string): number => {
  const i = text.indexOf(needle);
  expect(i, needle).toBeGreaterThanOrEqual(0);
  return i;
};

describe('bash init file', () => {
  it('a login shell sources /etc/profile, then the first of .bash_profile, .bash_login, .profile', () => {
    const branch = at('if [ -n "${METAIDE_BASH_LOGIN-}" ]; then');
    const etc = at('if [ -r /etc/profile ]; then . /etc/profile; fi');
    const bp = at('if [ -r "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile"');
    const bl = at('elif [ -r "$HOME/.bash_login" ]; then . "$HOME/.bash_login"');
    const pr = at('elif [ -r "$HOME/.profile" ]; then . "$HOME/.profile"');
    expect([branch, etc, bp, bl, pr]).toEqual([...[branch, etc, bp, bl, pr]].sort((a, b) => a - b));
  });

  it('a non-login shell sources only .bashrc', () => {
    const elseAt = at('\nelse\n');
    const rc = at('if [ -r "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi');
    expect(rc).toBeGreaterThan(elseAt);
    expect(text.indexOf('.bashrc')).toBe(rc + 'if [ -r "$HOME/'.length);
  });

  it('drops METAIDE_BASH_LOGIN before any user file runs, in both branches', () => {
    const unsets = [...text.matchAll(/unset METAIDE_BASH_LOGIN/g)].map((m) => m.index ?? -1);
    expect(unsets).toHaveLength(2);
    expect(unsets[0]).toBeLessThan(at('/etc/profile'));
    expect(unsets[1]).toBeGreaterThan(at('\nelse\n'));
    expect(unsets[1]).toBeLessThan(at('.bashrc'));
  });

  it('defines the functions after the user files and restores their exit status last', () => {
    expect(at(agentFunctions('bash'))).toBeGreaterThan(at('.bashrc'));
    expect(at('_metaide_rc=$?')).toBeLessThan(at(agentFunctions('bash')));
    expect(text.trimEnd().endsWith(
      '__metaide_status() { unset -f __metaide_status; unset -v _metaide_rc; return "$1"; }; __metaide_status "$_metaide_rc"',
    )).toBe(true);
  });

  it('sources user files at top level, not inside a function', () => {
    const before = text.slice(0, at('.bashrc'));
    expect(before).not.toMatch(/\(\)\s*\{|\bfunction\b/);
  });
});
