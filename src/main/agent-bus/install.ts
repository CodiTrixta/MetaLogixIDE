/* eslint-disable @typescript-eslint/no-unused-vars -- stub; the owning slice replaces this file */
/**
 * Composition root for the agent bus. STUB until slice A1 lands it: starts nothing and
 * returns null, so `services.agentBus` stays unset and every launch passes through.
 */
import type { Services } from '../services';
import type { AgentBusHandle } from './contract';

export async function installAgentBus(_services: Services): Promise<AgentBusHandle | null> {
  return null;
}
