/**
 * Per-shell prompt cache status for the status bar (METAI-13). Learns which transcript a Claude
 * shell writes from its hook events (`transcript_path`, validated to sit under
 * `~/.claude/projects`), then reads only the tail of that file on request. A `/clear` or resumed
 * session sends a new path with its next hook, so the mapping follows the conversation.
 */
import { open } from 'node:fs/promises';
import { parsePromptCacheStatus, type PromptCacheStatus } from '@shared/prompt-cache';
import { isClaudeTranscriptPath } from './hook-event';
import type { ReceivedHook } from './receiver';
import type { ShellKey } from './session-registry';

/** Bytes read from the end of the transcript first; one reply line is usually well under this. */
const TAIL_BYTES = 256 * 1024;
/** Second, larger read when the first tail holds no reply (e.g. a huge tool result came last). */
const WIDE_TAIL_BYTES = 4 * 1024 * 1024;

/** Reads up to `bytes` from the end of `path`. */
export type ReadTail = (path: string, bytes: number) => Promise<string>;

export const readFileTail: ReadTail = async (path, bytes) => {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const length = Math.min(size, bytes);
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, size - length);
    return buf.toString('utf8');
  } finally {
    await fh.close();
  }
};

export interface PromptCacheTrackerOptions {
  homeDir: string;
  /** False once the shell's Claude hook session is gone (PTY exited); its status is then unknown. */
  isLive?: (shell: ShellKey) => boolean;
  readTail?: ReadTail;
}

const keyOf = (shell: ShellKey): string => `${shell.projectId}:${shell.shellIndex}`;

export class PromptCacheTracker {
  private readonly paths = new Map<string, string>();
  private readonly readTail: ReadTail;

  constructor(private readonly opts: PromptCacheTrackerOptions) {
    this.readTail = opts.readTail ?? readFileTail;
  }

  /**
   * Hook listener: remembers the shell's transcript path. Returns true when the event may have
   * changed the cache status (a turn ended or a session started), so callers can notify the UI.
   */
  observe(hook: ReceivedHook): boolean {
    const path = hook.event.transcriptPath;
    if (path && isClaudeTranscriptPath(path, this.opts.homeDir)) this.paths.set(keyOf(hook.shell), path);
    const name = hook.event.hookEventName;
    return name === 'Stop' || name === 'SessionStart';
  }

  /** Drops the shell's mapping (shell exited). */
  forget(shell: ShellKey): void {
    this.paths.delete(keyOf(shell));
  }

  /** The shell's current cache status, or null when unknown (no hooks yet, no cached reply, unreadable file). */
  async status(shell: ShellKey): Promise<PromptCacheStatus | null> {
    const path = this.paths.get(keyOf(shell));
    if (!path) return null;
    if (this.opts.isLive && !this.opts.isLive(shell)) { this.paths.delete(keyOf(shell)); return null; }
    try {
      const tail = await this.readTail(path, TAIL_BYTES);
      // A small file is read whole both times, so the retry only costs anything on a big transcript.
      return parsePromptCacheStatus(tail) ?? parsePromptCacheStatus(await this.readTail(path, WIDE_TAIL_BYTES));
    } catch {
      return null;
    }
  }
}
