// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { readWorktreesOpen, writeWorktreesOpen } from '@renderer/worktrees-open-store';

beforeEach(() => localStorage.clear());

describe('worktrees open store', () => {
  it('is collapsed by default', () => { expect(readWorktreesOpen(1)).toBe(false); });
  it('keeps the state per project and across reads', () => {
    writeWorktreesOpen(1, true);
    expect(readWorktreesOpen(1)).toBe(true);
    expect(readWorktreesOpen(2)).toBe(false);
  });
  it('survives a reload (stored under the plan key)', () => {
    writeWorktreesOpen(3, true);
    expect(localStorage.getItem('metaide.worktrees.open.3')).toBe('1');
  });
  it('collapsing again is remembered', () => {
    writeWorktreesOpen(1, true); writeWorktreesOpen(1, false);
    expect(readWorktreesOpen(1)).toBe(false);
  });
  it('an unreadable store reads as collapsed', () => {
    localStorage.setItem('metaide.worktrees.open.1', '{bad');
    expect(readWorktreesOpen(1)).toBe(false);
  });
});
