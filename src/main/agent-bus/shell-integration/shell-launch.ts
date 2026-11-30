/**
 * Rewrites a plain zsh/bash launch so the shell starts with metaIDE's startup files
 * (which source the user's own files first, then define `claude`/`codex`/`opencode` functions).
 * STUB: pass-through until slice A4 lands it.
 */
import type { ShellLaunchRewriter } from '../contract';

export const rewriteShellLaunch: ShellLaunchRewriter = (launch) => launch;
