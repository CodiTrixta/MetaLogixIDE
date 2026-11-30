/**
 * Rewrites a plain zsh/bash launch so the shell starts with metaIDE's startup files, which source the
 * user's own files first and then define the `claude`/`codex`/`opencode` functions. Only a plain shell
 * (`[shell]` or `[shell, -l]`, shell basename `zsh` or `bash`) on a non-Windows platform, with the bus
 * up and the `agent_bus_shell_integration` setting on, is rewritten; every other launch is returned
 * as the same object. zsh keeps its argv and gets `ZDOTDIR` plus `METAIDE_USER_ZDOTDIR`; bash gets
 * `--init-file` in place of `-l`, plus `METAIDE_BASH_LOGIN=1` when `-l` was asked for.
 */
import { posix } from 'node:path';
import type { ResolvedLaunch } from '@main/domain/launch';
import type { BusPaths, ShellLaunchRewriter, ShellRewriteContext } from '../contract';
import { ZDOTDIR_UNSET } from './zsh';

type PlainShell = { bin: string; kind: 'zsh' | 'bash'; login: boolean };

function plainShell(argv: readonly string[], ctx: ShellRewriteContext): PlainShell | null {
  if (!ctx.enabled || ctx.platform === 'win32' || !ctx.baseUrl) return null;
  const [bin, ...rest] = argv;
  if (bin === undefined || rest.length > 1 || (rest.length === 1 && rest[0] !== '-l')) return null;
  const name = posix.basename(bin);
  if (name !== 'zsh' && name !== 'bash') return null;
  return { bin, kind: name, login: rest.length === 1 };
}

/** The ZDOTDIR the shell would have seen: the launch env wins over the inherited one. Ours counts as none. */
function userZdotdir(launch: ResolvedLaunch, paths: BusPaths): string {
  const value = launch.env.ZDOTDIR ?? process.env.ZDOTDIR;
  return value === undefined || value === paths.zshDir ? ZDOTDIR_UNSET : value;
}

function zshLaunch(launch: ResolvedLaunch, paths: BusPaths): ResolvedLaunch {
  return {
    ...launch,
    env: { ...launch.env, METAIDE_USER_ZDOTDIR: userZdotdir(launch, paths), ZDOTDIR: paths.zshDir },
  };
}

function bashLaunch(launch: ResolvedLaunch, paths: BusPaths, shell: PlainShell): ResolvedLaunch {
  return {
    ...launch,
    argv: [shell.bin, '--init-file', paths.bashInit],
    env: shell.login ? { ...launch.env, METAIDE_BASH_LOGIN: '1' } : { ...launch.env },
  };
}

/** See the module docblock. Never mutates `launch`. */
export const rewriteShellLaunch: ShellLaunchRewriter = (launch, ctx) => {
  const shell = plainShell(launch.argv, ctx);
  if (shell === null) return launch;
  return shell.kind === 'zsh' ? zshLaunch(launch, ctx.paths) : bashLaunch(launch, ctx.paths, shell);
};
