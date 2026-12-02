/**
 * Prompt cache status for a Claude shell (METAI-13).
 *
 * Claude Code writes one JSONL line per API reply to its session transcript. Each assistant line
 * carries `message.usage` with the tokens read from and written to the prompt cache, and the write
 * is split into 5-minute and 1-hour buckets (`usage.cache_creation.ephemeral_{5m,1h}_input_tokens`).
 * Every request that touches the cache resets its TTL, so the cache stays warm until
 * `lastRequestAt + ttlMs`. After that, the next message re-writes the whole cached prefix, which is
 * roughly the last request's read + write + uncached input tokens.
 *
 * Pure: no IO, no clock. Main reads the transcript; the renderer ticks the countdown.
 */

export const CACHE_TTL_5M_MS = 5 * 60 * 1000;
export const CACHE_TTL_1H_MS = 60 * 60 * 1000;

/** What main reports for one shell; null fields never occur, the whole status is null instead. */
export interface PromptCacheStatus {
  /** Epoch ms of the last main-thread API reply that used the cache. */
  lastRequestAt: number;
  /** TTL that request's cache writes used (5 min or 1 h). */
  ttlMs: number;
  /** Size of the cached prompt prefix: what would be re-written if the cache has expired. */
  cachedTokens: number;
}

/** What the status bar shows. */
export type PromptCacheView =
  | { kind: 'warm'; msLeft: number; cachedTokens: number }
  | { kind: 'cold'; cachedTokens: number };

interface UsageLike {
  input_tokens?: unknown;
  cache_read_input_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  cache_creation?: { ephemeral_5m_input_tokens?: unknown; ephemeral_1h_input_tokens?: unknown } | null;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

interface Reply {
  at: number;
  usage: UsageLike;
}

/** The main-thread assistant reply on one JSONL line, or null for anything else (or a broken line). */
function replyOf(line: string): Reply | null {
  if (!line.includes('"assistant"') || !line.includes('"usage"')) return null;
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return null; }
  if (!isRecord(raw) || raw.type !== 'assistant' || raw.isSidechain === true) return null;
  const message = raw.message;
  if (!isRecord(message) || !isRecord(message.usage)) return null;
  if (message.model === '<synthetic>') return null;
  const at = typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : NaN;
  if (!Number.isFinite(at)) return null;
  const usage = message.usage as UsageLike;
  if (num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens) === 0) return null;
  return { at, usage };
}

/** 1 h when the write went to the 1-hour bucket, 5 min for the 5-minute bucket, null for a pure read. */
function ttlOf(usage: UsageLike): number | null {
  const creation = usage.cache_creation;
  if (isRecord(creation)) {
    if (num(creation.ephemeral_1h_input_tokens) > 0) return CACHE_TTL_1H_MS;
    if (num(creation.ephemeral_5m_input_tokens) > 0) return CACHE_TTL_5M_MS;
  }
  return null;
}

/**
 * Reads the cache status from the tail of a transcript. The text may start mid-line (it is a tail);
 * broken lines are skipped. Returns null when no main-thread reply in the text used the cache.
 * TTL comes from the newest reply that wrote to the cache; with none in view it falls back to
 * 5 minutes, the API default, so the chip never claims a cache is warm when it may not be.
 */
export function parsePromptCacheStatus(jsonlTail: string): PromptCacheStatus | null {
  const lines = jsonlTail.split('\n');
  let last: Reply | null = null;
  let ttlMs: number | null = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const reply = replyOf(lines[i]!.trim());
    if (!reply) continue;
    last ??= reply;
    ttlMs = ttlOf(reply.usage);
    if (ttlMs !== null) break;
  }
  if (!last) return null;
  const u = last.usage;
  return {
    lastRequestAt: last.at,
    ttlMs: ttlMs ?? CACHE_TTL_5M_MS,
    cachedTokens: num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens) + num(u.input_tokens),
  };
}

/** Warm with time left, or cold, at `now`. */
export function promptCacheView(status: PromptCacheStatus, now: number): PromptCacheView {
  const msLeft = status.lastRequestAt + status.ttlMs - now;
  return msLeft > 0
    ? { kind: 'warm', msLeft, cachedTokens: status.cachedTokens }
    : { kind: 'cold', cachedTokens: status.cachedTokens };
}

/** Whole minutes left, rounded up so "warm" never reads "0m"; under a minute reads "<1m". */
export function formatTimeLeft(msLeft: number): string {
  if (msLeft < 60_000) return '<1m';
  return `${Math.ceil(msLeft / 60_000)}m`;
}

/** Compact token count: 840, 8.4k, 84k, 1.2M. */
export function formatTokensShort(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  if (tokens < 10_000) return `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  if (tokens < 1_000_000) return `${Math.round(tokens / 1000)}k`;
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Chip label: "55m" while warm, "cold · ~84k" once expired. */
export function promptCacheLabel(view: PromptCacheView): string {
  return view.kind === 'warm' ? formatTimeLeft(view.msLeft) : `cold · ~${formatTokensShort(view.cachedTokens)}`;
}

/** Tooltip / accessible name for the chip. */
export function promptCacheTooltip(view: PromptCacheView): string {
  if (view.kind === 'warm') {
    const left = view.msLeft < 60_000 ? 'under a minute' : `about ${Math.ceil(view.msLeft / 60_000)} min`;
    return `Prompt cache warm, ${left} left.`;
  }
  return `Prompt cache expired. Sending a message now will re-cache about ${Math.round(view.cachedTokens).toLocaleString('en-US')} tokens.`;
}
