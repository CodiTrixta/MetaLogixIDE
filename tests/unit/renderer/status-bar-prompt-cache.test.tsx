import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@renderer/api', () => ({ api: { invoke: vi.fn(async () => ({})), on: vi.fn(() => () => undefined) } }));

const { PromptCacheChip } = await import('@renderer/components/StatusBar');

describe('PromptCacheChip', () => {
  it('shows minutes left and the warm tooltip while the cache is warm', () => {
    const html = renderToStaticMarkup(<PromptCacheChip view={{ kind: 'warm', msLeft: 55 * 60_000, cachedTokens: 1000 }} />);
    expect(html).toContain('data-testid="prompt-cache-chip"');
    expect(html).toContain('data-state="warm"');
    expect(html).toContain('>55m<');
    expect(html).toContain('title="Prompt cache warm, about 55 min left."');
  });

  it('shows cold with the tokens to re-cache once expired', () => {
    const html = renderToStaticMarkup(<PromptCacheChip view={{ kind: 'cold', cachedTokens: 84_321 }} />);
    expect(html).toContain('data-state="cold"');
    expect(html).toContain('cold · ~84k');
    expect(html).toContain('Sending a message now will re-cache about 84,321 tokens.');
  });
});
