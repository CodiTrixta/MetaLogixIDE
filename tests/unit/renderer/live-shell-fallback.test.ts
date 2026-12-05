import { describe, expect, it } from 'vitest';
import { liveShellToShow } from '@renderer/live-shell-fallback';

describe('liveShellToShow', () => {
  it('keeps a remembered tab that is still alive', () => {
    expect(liveShellToShow(2, [0, 2])).toBeNull();
  });

  it('falls back to the Claude tab when the remembered tab died', () => {
    expect(liveShellToShow(1, [0, 3])).toBe(0);
  });

  it('falls back to the lowest live tab when Claude was closed', () => {
    expect(liveShellToShow(0, [3, 1])).toBe(1);
  });

  it('skips the split right pane and popped windows, but never skips Claude', () => {
    expect(liveShellToShow(0, [1, 2], (i) => i === 1)).toBe(2);
    expect(liveShellToShow(4, [0, 1], () => true)).toBe(0);
  });

  it('points at slot 0 when nothing is alive, so the project launch fills the view', () => {
    expect(liveShellToShow(2, [])).toBe(0);
    expect(liveShellToShow(0, [])).toBeNull();
  });
});
