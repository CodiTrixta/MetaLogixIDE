import { describe, it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PromptCacheTracker, readFileTail } from '@main/claude-hooks/prompt-cache-tracker';
import { CACHE_TTL_1H_MS } from '@shared/prompt-cache';
import type { ReceivedHook } from '@main/claude-hooks/receiver';
import type { HookEvent } from '@main/claude-hooks/hook-event';

const home = join(tmpdir(), 'home');
const goodPath = join(home, '.claude', 'projects', 'p', 's.jsonl');
const shell = { projectId: 1, shellIndex: 0 };

function hook(hookEventName: string, transcriptPath: string | null, s = shell): ReceivedHook {
  const event: HookEvent = {
    hookEventName, notificationType: null, message: null, backgroundTaskCount: 0,
    claudeSessionId: 'sid', transcriptPath, toolName: null, toolTarget: null, toolOk: null,
  };
  return { sessionId: 'x', shell: s, event };
}

const line = JSON.stringify({
  type: 'assistant', timestamp: '2026-12-02T07:00:00.000Z',
  message: { model: 'm', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 9, cache_creation: { ephemeral_1h_input_tokens: 9 } } },
});

describe('PromptCacheTracker', () => {
  it('learns the transcript from a hook and reads its tail', async () => {
    const readTail = vi.fn(async () => `${line}\n`);
    const t = new PromptCacheTracker({ homeDir: home, readTail });
    expect(t.observe(hook('SessionStart', goodPath))).toBe(true);
    expect(await t.status(shell)).toEqual({ lastRequestAt: Date.parse('2026-12-02T07:00:00.000Z'), ttlMs: CACHE_TTL_1H_MS, cachedTokens: 110 });
    expect(readTail).toHaveBeenCalledWith(goodPath, expect.any(Number));
  });

  it('reports only turn-end and session-start events as changes', () => {
    const t = new PromptCacheTracker({ homeDir: home, readTail: async () => '' });
    expect(t.observe(hook('Stop', goodPath))).toBe(true);
    expect(t.observe(hook('PostToolUse', goodPath))).toBe(false);
    expect(t.observe(hook('UserPromptSubmit', goodPath))).toBe(false);
  });

  it('ignores a transcript path outside ~/.claude/projects', async () => {
    const readTail = vi.fn(async () => line);
    const t = new PromptCacheTracker({ homeDir: home, readTail });
    t.observe(hook('Stop', join(tmpdir(), 'elsewhere', 'evil.jsonl')));
    expect(await t.status(shell)).toBeNull();
    expect(readTail).not.toHaveBeenCalled();
  });

  it('follows a new transcript (e.g. after /clear) and keeps shells apart', async () => {
    const other = join(home, '.claude', 'projects', 'p', 'new.jsonl');
    const readTail = vi.fn(async (p: string) => (p === other ? line : ''));
    const t = new PromptCacheTracker({ homeDir: home, readTail });
    t.observe(hook('Stop', goodPath));
    t.observe(hook('SessionStart', other));
    expect(await t.status(shell)).not.toBeNull();
    expect(await t.status({ projectId: 1, shellIndex: 1 })).toBeNull();
  });

  it('retries with a wider tail when the first one holds no reply', async () => {
    const readTail = vi.fn(async (_p: string, bytes: number) => (bytes > 256 * 1024 ? line : 'x'.repeat(10)));
    const t = new PromptCacheTracker({ homeDir: home, readTail });
    t.observe(hook('Stop', goodPath));
    expect(await t.status(shell)).not.toBeNull();
    expect(readTail).toHaveBeenCalledTimes(2);
  });

  it('is unknown once the shell is no longer live, and on read errors', async () => {
    let live = true;
    const t = new PromptCacheTracker({ homeDir: home, isLive: () => live, readTail: async () => { throw new Error('ENOENT'); } });
    t.observe(hook('Stop', goodPath));
    expect(await t.status(shell)).toBeNull();
    live = false;
    expect(await t.status(shell)).toBeNull();
  });
});

describe('readFileTail', () => {
  it('returns the last bytes of a file, or all of a small one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tail-'));
    const f = join(dir, 'a.jsonl');
    writeFileSync(f, 'abcdef');
    expect(await readFileTail(f, 3)).toBe('def');
    expect(await readFileTail(f, 100)).toBe('abcdef');
  });
});
