/**
 * `chat:append` composer gate (AC14, D8): a disabled project's composer post
 * is refused before it reaches the chat service, so chat.jsonl stays as is.
 */
import { describe, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  app: { getPath: () => tmpdir(), on: () => {}, whenReady: () => Promise.resolve(), isReady: () => true },
  dialog: {},
  nativeImage: {},
  nativeTheme: {},
  shell: {},
}));

import { handlers } from '@main/ipc/register';
import type { Services } from '@main/services';
import { AGENT_CHAT_OFF_REASON } from '@shared/agent-chat';

function rig(enabled: (projectId: number) => boolean) {
  const append = vi.fn(async () => ({ entry: { id: 'e1' } }));
  const isEnabled = vi.fn(enabled);
  const services = { chat: { append }, agentChat: { isEnabled } } as unknown as Services;
  return { services, append, isEnabled };
}

const request = (projectId: number) => ({ projectId, from: { agent: 'human' }, to: [], body: 'hi' });

describe("handlers['chat:append'] agent chat gate", () => {
  it('rejects a disabled project with the exact message and does not append', async () => {
    const r = rig(() => false);
    await expect(handlers['chat:append'](r.services, request(4) as never)).rejects.toThrow(
      new Error(AGENT_CHAT_OFF_REASON),
    );
    expect(r.isEnabled).toHaveBeenCalledWith(4);
    expect(r.append).not.toHaveBeenCalled();
  });

  it('appends for an enabled project as before', async () => {
    const r = rig(() => true);
    await expect(handlers['chat:append'](r.services, request(4) as never)).resolves.toEqual({ entry: { id: 'e1' } });
    expect(r.append).toHaveBeenCalledWith(request(4));
  });

  it('gates on the request project only', async () => {
    const r = rig((id) => id !== 4);
    await expect(handlers['chat:append'](r.services, request(5) as never)).resolves.toBeDefined();
    await expect(handlers['chat:append'](r.services, request(4) as never)).rejects.toThrow(AGENT_CHAT_OFF_REASON);
    expect(r.append).toHaveBeenCalledTimes(1);
  });
});
