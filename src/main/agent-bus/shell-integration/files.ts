/* eslint-disable @typescript-eslint/no-unused-vars -- stub; the owning slice replaces this file */
/**
 * Static shell-integration files (zsh startup files, bash init file), mode 0600 under `paths.shellDir`.
 * STUB: empty until slice A4 lands it. Slice A2's `files.ts` writes this output.
 */
import type { BusFile, BusPaths } from '../contract';

export function shellIntegrationFiles(_paths: BusPaths): BusFile[] {
  return [];
}
