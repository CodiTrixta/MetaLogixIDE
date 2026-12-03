import { describe, expect, it } from 'vitest';
import {
  AGENT_CHAT_OFF_REASON,
  AGENT_CHAT_SETTING,
  GROUP_STOP_REASON,
  GROUP_STOP_WHO,
  isAgentChatChoice,
  resolveAgentChat,
} from '@shared/agent-chat';

describe('resolveAgentChat — precedence (AC7, D1)', () => {
  it('IDE on + use IDE setting → enabled', () => {
    expect(resolveAgentChat(true, null)).toBe(true);
  });
  it('IDE off + use IDE setting → disabled', () => {
    expect(resolveAgentChat(false, null)).toBe(false);
  });
  it('IDE off + project on → enabled', () => {
    expect(resolveAgentChat(false, 'on')).toBe(true);
  });
  it('IDE on + project off → disabled', () => {
    expect(resolveAgentChat(true, 'off')).toBe(false);
  });
});

describe('resolveAgentChat — unreadable values (AC3)', () => {
  it.each([undefined, null, 'false', 0, 1, {}, 'yes'])('IDE value %p counts as on', (v) => {
    expect(resolveAgentChat(v, undefined)).toBe(true);
  });
  it.each([undefined, '', 'ON', 'Off', true, false, 1, {}])('project value %p means use IDE setting', (c) => {
    expect(resolveAgentChat(false, c)).toBe(false);
    expect(resolveAgentChat(true, c)).toBe(true);
  });
});

describe('isAgentChatChoice', () => {
  it('accepts exactly on, off and null', () => {
    expect(isAgentChatChoice('on')).toBe(true);
    expect(isAgentChatChoice('off')).toBe(true);
    expect(isAgentChatChoice(null)).toBe(true);
    for (const bad of [undefined, '', 'ON', true, 0, 'inherit', {}]) expect(isAgentChatChoice(bad)).toBe(false);
  });
});

describe('pinned strings (AC21, AC26, AC27)', () => {
  it('match the spec word for word', () => {
    expect(AGENT_CHAT_SETTING).toBe('agent_chat_enabled');
    expect(`refused: ${AGENT_CHAT_OFF_REASON}`).toBe('refused: agent chat is off for this project');
    expect(`Stopped by ${GROUP_STOP_WHO}`).toBe('Stopped by agent chat being turned off');
    expect(GROUP_STOP_REASON).toBe('agent chat was turned off for this project');
  });
});
