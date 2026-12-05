// @vitest-environment jsdom
/** Project Agent chat control (AC4-AC6, AC8, AC10) mounted through ProjectSettingsTab with a faked IPC bridge. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@shared/types';
import { ProjectSettingsTab } from '@renderer/components/ProjectSettingsTab';
import { AGENT_CHAT_COPY as COPY, AGENT_CHAT_TESTIDS as TESTIDS } from '@renderer/agent-chat-contract';

const bridge = vi.hoisted(() => ({
  ide: undefined as unknown,
  stored: undefined as unknown,
  failSave: false,
  failList: false,
  calls: [] as Array<{ channel: string; payload: unknown }>,
  listeners: new Map<string, Set<(p: unknown) => void>>(),
}));

const project = (agentChat?: unknown): Project => ({
  id: 7, rootId: 1, path: '/p', name: 'P', metaprojectProjectId: null, linkedChatChannelId: null,
  lastOpenedAt: null, pinned: false, hidden: false, firstLaunchedAt: null,
  config: agentChat === undefined ? {} : { agentChat },
} as unknown as Project);

vi.mock('@renderer/api', () => ({
  api: {
    on: (channel: string, fn: (p: unknown) => void) => {
      const set = bridge.listeners.get(channel) ?? new Set();
      set.add(fn);
      bridge.listeners.set(channel, set);
      return () => { set.delete(fn); };
    },
    invoke: async (channel: string, payload: { key?: string; choice?: unknown }) => {
      bridge.calls.push({ channel, payload });
      if (channel === 'settings:get') return { value: payload.key === 'agent_chat_enabled' ? bridge.ide : undefined };
      if (channel === 'projects:list' && bridge.failList) throw new Error('boom');
      if (channel === 'projects:list') return { projects: [project(bridge.stored)] };
      if (channel === 'shells:cli-profiles-list') return { profiles: [] };
      if (channel === 'projects:set-agent-chat') {
        if (bridge.failSave) throw new Error('boom');
        return { project: project(payload.choice ?? undefined) };
      }
      return {};
    },
  },
}));

const flush = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const saves = () => bridge.calls.filter((c) => c.channel === 'projects:set-agent-chat').map((c) => c.payload);
const select = () => screen.getByTestId(TESTIDS.projectSelect) as HTMLSelectElement;

async function mount(onSaved: (p: Project) => void = () => undefined) {
  render(<ProjectSettingsTab target={{ id: 7, name: 'P', path: '/p' }} onSaved={onSaved} assignmentVisible={false} />);
  await flush();
}

beforeEach(() => {
  bridge.ide = undefined; bridge.stored = undefined; bridge.failSave = false; bridge.failList = false;
  bridge.calls = []; bridge.listeners.clear();
});
afterEach(() => { cleanup(); });

describe('ProjectAgentChatRow', () => {
  it('offers three options, the first showing the IDE value (AC4)', async () => {
    bridge.ide = true;
    await mount();
    const labels = [...select().options].map((o) => o.textContent);
    expect(labels).toEqual(['Use IDE setting (On)', 'On', 'Off']);
  });

  it('shows Off in the first option when the IDE setting is off', async () => {
    bridge.ide = false;
    await mount();
    expect(select().options[0]?.textContent).toBe('Use IDE setting (Off)');
  });

  it.each([[undefined], ['maybe'], [3], [null]])('selects Use IDE setting for stored %j (AC3)', async (stored) => {
    bridge.stored = stored;
    await mount();
    expect(select().selectedIndex).toBe(0);
  });

  it.each([['on', 1], ['off', 2]] as const)('selects the stored %s choice', async (stored, index) => {
    bridge.stored = stored;
    await mount();
    expect(select().selectedIndex).toBe(index);
  });

  it('updates the first option live when the IDE value changes (AC5)', async () => {
    bridge.ide = true;
    await mount();
    bridge.ide = false;
    await act(async () => { bridge.listeners.get('settings:changed')?.forEach((fn) => fn({ key: 'agent_chat_enabled' })); });
    await flush();
    expect(select().options[0]?.textContent).toBe('Use IDE setting (Off)');
  });

  it.each([['on', 'on'], ['off', 'off']] as const)('choosing %s saves through projects:set-agent-chat (AC6)', async (value, choice) => {
    await mount();
    fireEvent.change(select(), { target: { value } });
    await flush();
    expect(saves()).toEqual([{ projectId: 7, choice }]);
  });

  it('choosing Use IDE setting saves null (AC6)', async () => {
    bridge.stored = 'off';
    await mount();
    fireEvent.change(select(), { target: { value: 'inherit' } });
    await flush();
    expect(saves()).toEqual([{ projectId: 7, choice: null }]);
  });

  it('passes the saved project to onSaved', async () => {
    const onSaved = vi.fn();
    await mount(onSaved);
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 7, config: { agentChat: 'off' } }));
  });

  it('shows the notice after each changed save, including to On, with the exact text (AC8)', async () => {
    await mount();
    expect(screen.queryByTestId(TESTIDS.projectNotice)).toBeNull();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    expect(screen.getByTestId(TESTIDS.projectNotice).textContent).toBe(COPY.notice);
    cleanup();
    bridge.stored = 'off';
    await mount();
    expect(screen.queryByTestId(TESTIDS.projectNotice)).toBeNull();
    fireEvent.change(select(), { target: { value: 'on' } });
    await flush();
    expect(screen.getByTestId(TESTIDS.projectNotice)).not.toBeNull();
  });

  it('keeps the notice through a later change until unmount (AC8)', async () => {
    await mount();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    fireEvent.change(select(), { target: { value: 'on' } });
    await flush();
    expect(screen.getByTestId(TESTIDS.projectNotice)).not.toBeNull();
  });

  it('shows the error, no notice, and keeps the previous choice when saving fails (AC8)', async () => {
    bridge.failSave = true;
    bridge.stored = 'on';
    await mount();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    expect(screen.getByTestId(TESTIDS.projectError).textContent).toBe(COPY.saveFailed);
    expect(screen.queryByTestId(TESTIDS.projectNotice)).toBeNull();
    expect(select().value).toBe('on');
  });

  it('shows the load-failed copy, not the save-failed copy, and keeps the select disabled when loading fails', async () => {
    bridge.failList = true;
    await mount();
    expect(screen.getByTestId(TESTIDS.projectError).textContent).toBe(COPY.loadFailed);
    expect(select().disabled).toBe(true);
  });

  it('reflects the saved choice in the select', async () => {
    await mount();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    expect(select().value).toBe('off');
  });

  it('keeps an earlier notice when a later save fails (AC8)', async () => {
    await mount();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    bridge.failSave = true;
    fireEvent.change(select(), { target: { value: 'on' } });
    await flush();
    expect(screen.getByTestId(TESTIDS.projectNotice)).not.toBeNull();
    expect(screen.getByTestId(TESTIDS.projectError)).not.toBeNull();
    expect(select().value).toBe('off');
  });

  it('clears the error after a later successful save', async () => {
    bridge.failSave = true;
    await mount();
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    bridge.failSave = false;
    fireEvent.change(select(), { target: { value: 'off' } });
    await flush();
    expect(screen.queryByTestId(TESTIDS.projectError)).toBeNull();
  });

  it('does not call IPC or show the notice when the already-stored value is chosen (AC8)', async () => {
    bridge.stored = 'on';
    await mount();
    fireEvent.change(select(), { target: { value: 'on' } });
    await flush();
    expect(saves()).toEqual([]);
    expect(screen.queryByTestId(TESTIDS.projectNotice)).toBeNull();
  });

  it('is a native, enabled, tabbable select named "Agent chat" (AC10)', async () => {
    await mount();
    const el = screen.getByRole('combobox', { name: 'Agent chat' }) as HTMLSelectElement;
    expect(el).toBe(select());
    expect(el.tagName).toBe('SELECT');
    expect(el.disabled).toBe(false);
    expect(el.tabIndex).toBeGreaterThanOrEqual(0);
    el.focus();
    expect(document.activeElement).toBe(el);
  });
});
