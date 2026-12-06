import { describe, it, expect } from 'vitest';
import {
  CACHE_TTL_1H_MS,
  CACHE_TTL_5M_MS,
  formatTimeLeft,
  formatTokensShort,
  parsePromptCacheStatus,
  promptCacheLabel,
  promptCacheTooltip,
  promptCacheView,
} from '@shared/prompt-cache';

interface ReplyOpts {
  at: string;
  read?: number;
  write?: number;
  input?: number;
  w5m?: number;
  w1h?: number;
  sidechain?: boolean;
  model?: string;
}

function reply(o: ReplyOpts): string {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: o.sidechain ?? false,
    timestamp: o.at,
    message: {
      model: o.model ?? 'claude-opus-5-5',
      usage: {
        input_tokens: o.input ?? 2,
        cache_read_input_tokens: o.read ?? 0,
        cache_creation_input_tokens: o.write ?? 0,
        cache_creation: { ephemeral_5m_input_tokens: o.w5m ?? 0, ephemeral_1h_input_tokens: o.w1h ?? 0 },
      },
    },
  });
}

const user = JSON.stringify({ type: 'user', timestamp: '2026-12-02T07:50:00.000Z', message: { content: 'hi' } });

describe('parsePromptCacheStatus', () => {
  it('reads the last main-thread reply: time, 1h TTL and cached prefix size', () => {
    const text = [
      reply({ at: '2026-12-02T07:44:17.886Z', read: 90_597, write: 9054, w1h: 9054 }),
      reply({ at: '2026-12-02T07:44:21.213Z', read: 99_651, write: 855, w1h: 855 }),
      user,
    ].join('\n');
    expect(parsePromptCacheStatus(text)).toEqual({
      lastRequestAt: Date.parse('2026-12-02T07:44:21.213Z'),
      ttlMs: CACHE_TTL_1H_MS,
      cachedTokens: 99_651 + 855 + 2,
    });
  });

  it('takes the TTL from the newest reply that wrote to the cache when the last one only read', () => {
    const text = [
      reply({ at: '2026-12-02T07:40:00.000Z', read: 10, write: 500, w5m: 500 }),
      reply({ at: '2026-12-02T07:41:00.000Z', read: 510 }),
    ].join('\n');
    const status = parsePromptCacheStatus(text);
    expect(status?.ttlMs).toBe(CACHE_TTL_5M_MS);
    expect(status?.lastRequestAt).toBe(Date.parse('2026-12-02T07:41:00.000Z'));
    expect(status?.cachedTokens).toBe(512);
  });

  it('falls back to the 5-minute TTL when no reply in view wrote to the cache', () => {
    expect(parsePromptCacheStatus(reply({ at: '2026-12-02T07:41:00.000Z', read: 510 }))?.ttlMs).toBe(CACHE_TTL_5M_MS);
  });

  it('skips subagent (sidechain) and synthetic replies, broken lines and a cut-off first line', () => {
    const main = reply({ at: '2026-12-02T07:00:00.000Z', read: 100, write: 10, w1h: 10 });
    const text = [
      '"partial line from the tail cut',
      main,
      reply({ at: '2026-12-02T07:05:00.000Z', read: 9, write: 9, w5m: 9, sidechain: true }),
      reply({ at: '2026-12-02T07:06:00.000Z', read: 9, model: '<synthetic>' }),
      '{"type":"assistant","usage" not json',
    ].join('\n');
    expect(parsePromptCacheStatus(text)?.lastRequestAt).toBe(Date.parse('2026-12-02T07:00:00.000Z'));
  });

  it('returns null when nothing used the cache', () => {
    expect(parsePromptCacheStatus('')).toBeNull();
    expect(parsePromptCacheStatus([user, reply({ at: '2026-12-02T07:00:00.000Z' })].join('\n'))).toBeNull();
  });

  it('handles CRLF line endings', () => {
    const text = `${reply({ at: '2026-12-02T07:00:00.000Z', read: 5, write: 5, w1h: 5 })}\r\n`;
    expect(parsePromptCacheStatus(text)?.ttlMs).toBe(CACHE_TTL_1H_MS);
  });
});

describe('promptCacheView and copy', () => {
  const status = { lastRequestAt: 1_000_000, ttlMs: CACHE_TTL_1H_MS, cachedTokens: 84_321 };

  it('is warm until the TTL passes, then cold', () => {
    expect(promptCacheView(status, 1_000_000 + 5 * 60_000)).toEqual({ kind: 'warm', msLeft: 55 * 60_000, cachedTokens: 84_321 });
    expect(promptCacheView(status, 1_000_000 + CACHE_TTL_1H_MS)).toEqual({ kind: 'cold', cachedTokens: 84_321 });
  });

  it('labels warm with minutes left and cold with tokens to re-cache', () => {
    expect(promptCacheLabel({ kind: 'warm', msLeft: 55 * 60_000, cachedTokens: 1 })).toBe('55m');
    expect(promptCacheLabel({ kind: 'cold', cachedTokens: 84_321 })).toBe('cold · ~84k');
  });

  it('writes the tooltips', () => {
    expect(promptCacheTooltip({ kind: 'warm', msLeft: 55 * 60_000, cachedTokens: 1 })).toBe('Prompt cache warm, about 55 min left.');
    expect(promptCacheTooltip({ kind: 'warm', msLeft: 20_000, cachedTokens: 1 })).toBe('Prompt cache warm, under a minute left.');
    expect(promptCacheTooltip({ kind: 'cold', cachedTokens: 84_321 })).toBe(
      'Prompt cache expired. Sending a message now will re-cache about 84,321 tokens.',
    );
  });

  it.each([
    [59_999, '<1m'], [60_000, '1m'], [60_001, '2m'], [55 * 60_000, '55m'],
  ])('formatTimeLeft(%d) = %s', (ms, out) => { expect(formatTimeLeft(ms)).toBe(out); });

  it.each([
    [840, '840'], [8400, '8.4k'], [9000, '9k'], [84_321, '84k'], [1_200_000, '1.2M'],
  ])('formatTokensShort(%d) = %s', (n, out) => { expect(formatTokensShort(n)).toBe(out); });
});
