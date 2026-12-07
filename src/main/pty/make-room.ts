import log from 'electron-log/main';
import type { ShellRow } from '@shared/types';
import { LAUNCH_CANCELLED } from '@shared/launch-cancelled';
import { chooseEvictee } from './keep-alive';

export type EvictionChoice = 'evict' | 'over-cap' | 'cancel';

/** What the user is told before a live session is closed to make room. */
export interface EvictionPrompt {
  projectId: number;
  projectName: string;
  shellIndex: number;
  /** 1-based tab number shown to the user. */
  tabNumber: number;
  /** Milliseconds since the session was last active. */
  idleMs: number;
  /** True when it was active in the last minute. */
  busy: boolean;
  cap: number;
  liveCount: number;
}

/** The parts of Services the helper needs, so tests can pass plain stubs. */
export interface MakeRoomDeps {
  settings: { get(key: 'keep_alive_cap'): number };
  shells: { list(): ShellRow[]; remove(projectId: number, shellIndex: number): void };
  ptyManager: { kill(projectId: number, shellIndex: number): Promise<unknown> };
  projects: { get(id: number): { name: string } | null | undefined };
  /** Asks the user. Absent when nothing can show a prompt: we then never close anything. */
  confirmEviction?: (info: EvictionPrompt, event?: unknown) => Promise<EvictionChoice>;
}

function toMs(iso: string): number {
  return new Date(iso.replace(' ', 'T') + 'Z').getTime();
}

/** "2 minutes", "3 hours" ... for the prompt text. */
export function describeIdle(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return 'less than a minute';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  return `${Math.round(h / 24)} days`;
}

/**
 * Called before any launch. Under the keep-alive cap it does nothing. Over the
 * cap it asks the user whether to close the least recently used session in
 * another project, open anyway, or cancel (throws `launch-cancelled`).
 * It never closes a session without an explicit "evict" answer.
 */
export async function makeRoomForShell(
  s: MakeRoomDeps,
  projectId: number,
  opts: { isProtected?: (sh: { projectId: number; shellIndex: number }) => boolean; event?: unknown; now?: Date } = {},
): Promise<void> {
  const cap = s.settings.get('keep_alive_cap');
  const alive = s.shells.list();
  if (alive.length < cap) return;
  const now = opts.now ?? new Date();
  const decision = chooseEvictee(alive, cap, projectId, now, opts.isProtected);
  if (decision.reason === 'all-pinned') throw new Error('all shells are pinned — unpin one or raise cap');
  const evictee = decision.evictee;
  if (!evictee) {
    // all-protected: a running group chat holds the rest, so go over the cap quietly.
    log.info('[keep-alive] over cap, every other session is in a running group chat', { projectId, cap });
    return;
  }
  const row = alive.find(r => r.projectId === evictee.projectId && r.shellIndex === evictee.shellIndex);
  const idleMs = row ? now.getTime() - toMs(row.lastActiveAt) : 0;
  const info: EvictionPrompt = {
    ...evictee,
    projectName: s.projects.get(evictee.projectId)?.name ?? `project ${evictee.projectId}`,
    tabNumber: evictee.shellIndex + 1,
    idleMs,
    busy: decision.reason === 'lru-busy',
    cap,
    liveCount: alive.length,
  };
  let choice: EvictionChoice = 'over-cap';
  if (s.confirmEviction && opts.event) {
    choice = await s.confirmEviction(info, opts.event);
  } else {
    log.info('[keep-alive] no window to ask, opening over the cap instead of closing anything', { projectId, cap });
  }
  if (choice === 'cancel') {
    log.info('[keep-alive] launch cancelled', { projectId, wouldHaveClosed: evictee });
    throw new Error(LAUNCH_CANCELLED);
  }
  if (choice === 'over-cap') {
    log.info('[keep-alive] over cap by user choice', { projectId, cap, liveCount: alive.length });
    return;
  }
  log.info('[keep-alive] evicted', { ...evictee, reason: decision.reason, idleMs });
  await s.ptyManager.kill(evictee.projectId, evictee.shellIndex);
  s.shells.remove(evictee.projectId, evictee.shellIndex);
}
