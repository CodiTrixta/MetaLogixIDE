/* eslint-disable @typescript-eslint/no-unused-vars -- stub; slice A2 replaces this file */
/**
 * Writes every private bus file (Claude plugin, opencode config, shell-integration scripts) under
 * `busPaths().root`, atomically and idempotently, mode 0600 in 0700 directories. Called once by
 * `installAgentBus` before the first spawn. STUB until slice A2 lands it.
 */
import type { BusPaths } from './contract';

export async function writeBusFiles(_paths: BusPaths, _opts: { platform?: NodeJS.Platform } = {}): Promise<void> {
  /* stub */
}
