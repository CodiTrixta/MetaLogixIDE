/**
 * METAI-13: the status bar shows the visible Claude shell's prompt cache timer. Warm shows minutes
 * left; once the TTL passes it shows "cold" and how many tokens the next message would re-cache.
 * Drives the real app with the mock Claude: a hook event carries a transcript path under the
 * isolated HOME, and the transcript's last reply sets the cache time, TTL and size.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openProject, projectId, hookCredentials, postRawHook, closeApp } from './helpers/claude-harness';

function transcriptLine(at: Date): string {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: at.toISOString(),
    message: {
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: 2,
        cache_read_input_tokens: 84_000,
        cache_creation_input_tokens: 319,
        cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 319 },
      },
    },
  });
}

test('METAI-13: status bar prompt cache chip goes from warm countdown to cold with tokens to re-cache', async () => {
  const h = await launch(['proja']);
  try {
    await openProject(h.win, 'proja');
    const projA = await projectId(h.win, 'proja');
    const creds = await hookCredentials(h.win, projA, 0);
    const dir = join(h.isolatedHome, '.claude', 'projects', 'proja');
    mkdirSync(dir, { recursive: true });
    const transcript = join(dir, 'session.jsonl');
    const chip = h.win.getByTestId('prompt-cache-chip');

    // Before any hook names a transcript, there is nothing to show.
    await expect(h.win.getByTestId('status-bar')).toBeVisible();
    await expect(chip).toHaveCount(0);

    // Last cached request 5 minutes ago with a 1-hour TTL: warm, 55 minutes left.
    writeFileSync(transcript, `${transcriptLine(new Date(Date.now() - 5 * 60_000))}\n`);
    expect((await postRawHook(creds, { hook_event_name: 'Stop', session_id: 'session', transcript_path: transcript })).status).toBe(204);
    await expect(chip).toHaveAttribute('data-state', 'warm', { timeout: 5000 });
    await expect(chip).toHaveText('55m');
    await expect(chip).toHaveAttribute('title', 'Prompt cache warm, about 55 min left.');
    await h.win.getByTestId('status-bar').screenshot({ path: 'test-results/prompt-cache-warm.png' });

    // Last cached request 2 hours ago: the 1-hour cache has expired.
    writeFileSync(transcript, `${transcriptLine(new Date(Date.now() - 2 * 60 * 60_000))}\n`);
    expect((await postRawHook(creds, { hook_event_name: 'Stop', session_id: 'session', transcript_path: transcript })).status).toBe(204);
    await expect(chip).toHaveAttribute('data-state', 'cold', { timeout: 5000 });
    await expect(chip).toHaveText('cold · ~84k');
    await expect(chip).toHaveAttribute('title', 'Prompt cache expired. Sending a message now will re-cache about 84,321 tokens.');
    await h.win.getByTestId('status-bar').screenshot({ path: 'test-results/prompt-cache-cold.png' });

    // A transcript outside ~/.claude/projects is ignored: the chip keeps the last good status.
    expect((await postRawHook(creds, { hook_event_name: 'Stop', transcript_path: join(h.isolatedHome, 'evil.jsonl') })).status).toBe(204);
    await h.win.waitForTimeout(1000);
    await expect(chip).toHaveAttribute('data-state', 'cold');
  } finally {
    await closeApp(h.app);
    h.cleanup();
  }
});
