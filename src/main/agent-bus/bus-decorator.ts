/* eslint-disable @typescript-eslint/no-unused-vars -- stub; the owning slice replaces this file */
/**
 * Spawn decorator: gives every local spawn the bus URL and its own bearer token,
 * and adds the per-agent options after argv[0]. STUB: pass-through until slice A2 lands it.
 */
import type { SpawnDecorator } from '@main/pty/manager';
import type { AgentBusHandle, ShellLaunchRewriter } from './contract';

export interface BusDecoratorDeps {
  /** Late-bound: null until the service has started (or when it failed to). */
  handle: () => AgentBusHandle | null;
  /** The `agent_bus_shell_integration` setting. */
  shellIntegrationEnabled: () => boolean;
  rewriteShell: ShellLaunchRewriter;
  platform?: NodeJS.Platform;
}

export function createBusDecorator(_deps: BusDecoratorDeps): SpawnDecorator {
  return (_projectId, _shellIndex, launch) => launch;
}
