/**
 * Generates metaIDE's bash init file, passed as `bash --init-file`. bash ignores `--init-file` for
 * login shells, so metaIDE drops `-l` and sets `METAIDE_BASH_LOGIN=1` instead; this file then runs the
 * login sequence itself (system profile, then the first readable per-user profile) or, for a
 * non-login shell, the per-user rc file. It then defines the agent functions and hands back the exit
 * status of the user's files. Known difference: `shopt login_shell` is off and `$0` is `bash`.
 * Pure and static: no path or user data is interpolated.
 */
import { agentFunctions } from './functions';

const RESTORE_STATUS =
  '__metaide_status() { unset -f __metaide_status; unset -v _metaide_rc; return "$1"; }; __metaide_status "$_metaide_rc"';

/** The content of `init.bash`. */
export function bashInitFile(): string {
  return [
    '# metaIDE shell integration for bash. Written by metaIDE; changes are overwritten.',
    'if [ -n "${METAIDE_BASH_LOGIN-}" ]; then',
    '  unset METAIDE_BASH_LOGIN',
    '  if [ -r /etc/profile ]; then . /etc/profile; fi',
    '  if [ -r "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile"',
    '  elif [ -r "$HOME/.bash_login" ]; then . "$HOME/.bash_login"',
    '  elif [ -r "$HOME/.profile" ]; then . "$HOME/.profile"',
    '  fi',
    'else',
    '  unset METAIDE_BASH_LOGIN',
    '  if [ -r "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi',
    'fi',
    '_metaide_rc=$?',
    agentFunctions('bash').trimEnd(),
    RESTORE_STATUS,
    '',
  ].join('\n');
}
