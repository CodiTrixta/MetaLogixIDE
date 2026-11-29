import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSizeJobData, runSizeJob } from '@main/git/worktrees/size-worker';

const temps: string[] = [];
afterEach(() => { for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('runSizeJob', () => {
  it('posts progress from the walk and then one done message with the final figure', () => {
    const posted: unknown[] = [];
    const calls: unknown[] = [];
    runSizeJob({ root: '/r', exclude: ['/r/n'], platform: 'linux' }, { postMessage: (m) => posted.push(m) }, (opts) => {
      calls.push({ root: opts.root, exclude: [...opts.exclude], platform: opts.platform });
      opts.onProgress?.({ bytes: 10, approximate: false });
      opts.onNested?.('/r/clone');
      opts.onProgress?.({ bytes: 20, approximate: true });
      return { bytes: 30, approximate: true };
    });
    expect(calls).toEqual([{ root: '/r', exclude: ['/r/n'], platform: 'linux' }]);
    expect(posted).toEqual([
      { type: 'progress', bytes: 10, approximate: false },
      { type: 'nested', path: '/r/clone' },
      { type: 'progress', bytes: 20, approximate: true },
      { type: 'done', bytes: 30, approximate: true },
    ]);
  });

  it('counts a real folder with the default walk', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'wt-worker-')));
    temps.push(base);
    mkdirSync(join(base, 'r'));
    writeFileSync(join(base, 'r', 'f'), 'x'.repeat(50));
    mkdirSync(join(base, 'r', 'c', '.git'), { recursive: true });
    const posted: unknown[] = [];
    runSizeJob({ root: join(base, 'r'), exclude: [], platform: 'win32' }, { postMessage: (m) => posted.push(m) });
    expect(posted).toContainEqual({ type: 'nested', path: join(base, 'r', 'c') });
    expect(posted.at(-1)).toEqual({ type: 'done', bytes: 50, approximate: true });
  });
});

describe('isSizeJobData', () => {
  it('accepts a well-formed job and rejects anything else (such as a test runner’s own workerData)', () => {
    expect(isSizeJobData({ root: '/r', exclude: ['/a'], platform: 'linux' })).toBe(true);
    expect(isSizeJobData(null)).toBe(false);
    expect(isSizeJobData({ root: '/r', exclude: [1], platform: 'linux' })).toBe(false);
    expect(isSizeJobData({ root: 1, exclude: [], platform: 'linux' })).toBe(false);
    expect(isSizeJobData({ root: '/r', exclude: [], platform: 7 })).toBe(false);
    expect(isSizeJobData({ root: '/r', exclude: 'x', platform: 'linux' })).toBe(false);
  });
});
