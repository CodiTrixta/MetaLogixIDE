/** Turns an agent terminal's OSC 0/2 title into the session name shown on its tab, or null. */
import type { AgentKind } from '@shared/agent-state';

/** Longest name kept; the tab truncates visually, this only bounds what crosses IPC. */
export const SESSION_NAME_MAX = 120;

// Leading spinner/status glyphs (Claude's ✳, ◐, braille spinners, emoji) and whitespace.
const LEADING_GLYPHS = /^[^\p{L}\p{N}]+/u;

// Titles an agent or shell sets before a session has a name of its own.
const DEFAULT_TITLES = new Set([
  'claude',
  'claude code',
  'codex',
  'openai codex',
  'opencode',
  'bash',
  'zsh',
  'sh',
  'fish',
  'pwsh',
  'powershell',
  'windows powershell',
  'cmd',
  'command prompt',
]);

function looksLikePath(text: string): boolean {
  return (
    /^[a-z]:[\\/]/i.test(text) || // C:\… or C:/…
    /^(?:~|\.{0,2})?[\\/]/.test(text) || // /…, ~/…, ./…, \\server
    /^MINGW(?:32|64)?:/i.test(text) || // Git Bash: "MINGW64:/d/Work"
    /^[^\s@]+@[^\s:]+:/.test(text) || // user@host:~/dir
    /\.exe$/i.test(text)
  );
}

/** A human session name from a live title, or null for empty, default or shell-ish titles. */
export function agentSessionName(_agent: AgentKind, title: string): string | null {
  const name = title.replace(LEADING_GLYPHS, '').replace(/\s+/g, ' ').trim();
  if (!name) return null;
  if (DEFAULT_TITLES.has(name.toLowerCase())) return null;
  // Check the raw title too: stripping glyphs also strips a path's leading "/" or "~".
  if (looksLikePath(name) || looksLikePath(title.trim())) return null;
  return name.length > SESSION_NAME_MAX ? `${name.slice(0, SESSION_NAME_MAX - 1)}…` : name;
}
