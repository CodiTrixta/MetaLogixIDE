import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseEnv } from './claude-harness';

/**
 * Environment for an agent-bus E2E launch: the ambient bus, opencode and zsh variables are stripped so
 * nothing from the developer's own shell leaks in, and HOME points at a temp directory the spec fills
 * with fixture rc files (never the real home).
 */
export function agentBusBaseEnv(home: string): NodeJS.ProcessEnv {
  const env = baseEnv();
  for (const name of ['METAIDE_BUS_URL', 'METAIDE_BUS_TOKEN', 'METAIDE_BUS_ROOT', 'METAIDE_BUS_SKIP_FILE', 'OPENCODE_CONFIG', 'ZDOTDIR', 'METAIDE_USER_ZDOTDIR', 'METAIDE_BASH_LOGIN', 'METAIDE_AGENT_BUS_FAIL']) {
    Reflect.deleteProperty(env, name);
  }
  env.HOME = home;
  if (process.platform === 'win32') env.USERPROFILE = home;
  return env;
}

/** Writes fixture rc files under `home`. Keys are paths relative to `home` (e.g. `.zshrc`). */
export function writeFixtureRc(home: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(home, rel);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
}
