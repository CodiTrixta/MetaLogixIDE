import { describe, expect, it } from 'vitest';
import { formatSize } from '@renderer/format-size';
import { relativeAge } from '@renderer/relative-age';

describe('formatSize', () => {
  it.each([
    [0, '0 B'], [999, '999 B'], [1000, '1 KB'], [1500, '1.5 KB'], [812_000_000, '812 MB'],
    [2_400_000_000, '2.4 GB'], [99_900, '99.9 KB'], [100_000, '100 KB'], [150_400, '150 KB'],
    [999_960, '1 MB'], [1_000_000_000_000, '1 TB'], [5_000_000_000_000_000, '5000 TB'],
  ])('%d bytes is %s', (bytes, text) => { expect(formatSize(bytes)).toBe(text); });
});

describe('relativeAge', () => {
  const now = 10_000_000_000;
  const ago = (ms: number) => relativeAge(now - ms, now);
  it.each([
    [0, 'just now'], [59_000, 'just now'], [60_000, '1 min ago'], [119_000, '1 min ago'], [120_000, '2 min ago'],
    [59 * 60_000, '59 min ago'], [60 * 60_000, '1 h ago'], [23 * 3_600_000, '23 h ago'],
    [24 * 3_600_000, '1 d ago'], [48 * 3_600_000, '2 d ago'], [-5_000, 'just now'],
  ])('%d ms ago reads %s', (ms, text) => { expect(ago(ms)).toBe(text); });
});
