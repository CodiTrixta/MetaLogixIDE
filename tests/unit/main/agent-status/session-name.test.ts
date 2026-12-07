/** METAI-22: shell tabs show the agent's own session name, taken from its terminal title. */
import { describe, expect, it } from 'vitest';
import { agentSessionName, SESSION_NAME_MAX } from '@main/agent-status/session-name';

describe('agentSessionName', () => {
  it('strips Claude status and spinner glyphs so the name is stable while it works', () => {
    expect(agentSessionName('claude', '✳ Fix PR conflicts')).toBe('Fix PR conflicts');
    expect(agentSessionName('claude', '◐ Fix PR conflicts')).toBe('Fix PR conflicts');
    expect(agentSessionName('claude', '⠂ Fix PR conflicts')).toBe('Fix PR conflicts');
    expect(agentSessionName('claude', '  Rebuild   installer  ')).toBe('Rebuild installer');
  });

  it('ignores default agent and shell titles', () => {
    for (const title of ['', '✳', '✳ Claude Code', '◐ Claude Code', 'claude', 'Codex', 'opencode', 'bash', 'Windows PowerShell']) {
      expect(agentSessionName('claude', title)).toBeNull();
    }
  });

  it('ignores titles that are paths, prompts or executables', () => {
    for (const title of [String.raw`C:\Program Files\PowerShell\7\pwsh.exe`, 'D:/Work/MetaLogixIDE', '/home/me/project', '~/project', 'MINGW64:/d/Work/MetaLogixIDE', 'me@box:~/src', 'codex.exe']) {
      expect(agentSessionName('codex', title)).toBeNull();
    }
  });

  it('bounds very long names', () => {
    const name = agentSessionName('claude', `✳ ${'a'.repeat(500)}`);
    expect(name).toHaveLength(SESSION_NAME_MAX);
    expect(name?.endsWith('…')).toBe(true);
  });
});
