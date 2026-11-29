import { WORKTREES_COPY } from './worktrees-copy';

/**
 * Formats a byte count in decimal units (1 KB = 1000 B) with at most one decimal, none from 100 up,
 * and a trailing `.0` dropped (`812 MB`, `2.4 GB`, `1 KB`, `999 B`). A value that rounds up to 1000
 * moves to the next unit.
 */
export function formatSize(bytes: number): string {
  const units = WORKTREES_COPY.units;
  let value = Math.max(0, bytes);
  let unit = 0;
  while (unit < units.length - 1 && roundSize(value) >= 1000) { value /= 1000; unit += 1; }
  return `${roundSize(value)} ${units[unit]}`;
}

function roundSize(value: number): number {
  return value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
}
