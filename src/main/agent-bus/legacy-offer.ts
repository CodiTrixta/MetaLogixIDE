/* eslint-disable @typescript-eslint/no-unused-vars -- stub; the owning slice replaces this file */
/**
 * Offers to remove an old `# metaide-chat-bus@vN` block from a project's CLAUDE.md / AGENTS.md.
 * STUB until slice A3 lands it.
 */
import type { Services } from '../services';

export interface LegacyOfferHandle {
  stop(): void;
}

export function installLegacyBlockOffer(_deps: { services: Services; broadcast: (channel: 'agent-bus:legacy-offer', payload: { projectId: number; file: 'CLAUDE.md' | 'AGENTS.md'; removable: boolean }) => void }): LegacyOfferHandle {
  return { stop() { /* stub */ } };
}
