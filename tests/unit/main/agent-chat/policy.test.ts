import { describe, expect, it } from 'vitest';
import { createAgentChatPolicy, type AgentChatPolicyDeps } from '@main/agent-chat/policy';

type Choice = 'on' | 'off' | null | undefined | string;

function fakes(initial: { ide: unknown; projects: Record<number, Choice> }) {
  const state = { ide: initial.ide as unknown, projects: { ...initial.projects } };
  let settingsThrows = false;
  const settings = {
    get: (key: string) => {
      if (key !== 'agent_chat_enabled') throw new Error(`unexpected key ${key}`);
      if (settingsThrows) throw new Error('unreadable');
      return state.ide as boolean;
    },
  } as unknown as AgentChatPolicyDeps['settings'];
  const projects = {
    get: (id: number) =>
      id in state.projects ? ({ id, config: { agentChat: state.projects[id] } } as never) : null,
  };
  return { state, settings, projects, breakSettings: () => { settingsThrows = true; } };
}

describe('createAgentChatPolicy', () => {
  it('applies the precedence table per project', () => {
    const f = fakes({ ide: false, projects: { 1: null, 2: 'on', 3: 'off' } });
    const policy = createAgentChatPolicy({ settings: f.settings, projects: f.projects });
    expect(policy.isEnabled(1)).toBe(false);
    expect(policy.isEnabled(2)).toBe(true);
    expect(policy.isEnabled(3)).toBe(false);
  });

  it('re-reads both values on every call (no cache)', () => {
    const f = fakes({ ide: true, projects: { 1: null } });
    const policy = createAgentChatPolicy({ settings: f.settings, projects: f.projects });
    expect(policy.isEnabled(1)).toBe(true);
    f.state.ide = false;
    expect(policy.isEnabled(1)).toBe(false);
    f.state.projects[1] = 'on';
    expect(policy.isEnabled(1)).toBe(true);
    f.state.projects[1] = null;
    f.state.ide = true;
    expect(policy.isEnabled(1)).toBe(true);
  });

  it('treats an unknown project as enabled (today\'s behaviour)', () => {
    const f = fakes({ ide: false, projects: {} });
    const policy = createAgentChatPolicy({ settings: f.settings, projects: f.projects });
    expect(policy.isEnabled(99)).toBe(true);
  });

  it('treats an IDE value that cannot be read as on (AC3)', () => {
    const f = fakes({ ide: false, projects: { 1: null, 2: 'off' } });
    f.breakSettings();
    const policy = createAgentChatPolicy({ settings: f.settings, projects: f.projects });
    expect(policy.isEnabled(1)).toBe(true);
    expect(policy.isEnabled(2)).toBe(false);
  });

  it('treats an unreadable project value as Use IDE setting (AC3)', () => {
    const f = fakes({ ide: false, projects: { 1: 'garbage' } });
    const policy = createAgentChatPolicy({ settings: f.settings, projects: f.projects });
    expect(policy.isEnabled(1)).toBe(false);
  });
});
