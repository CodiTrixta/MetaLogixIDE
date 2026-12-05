/**
 * Agent chat on/off switch: shared contract.
 *
 * Agent chat is the agents dock, chat typed into agent shells, the
 * `.metaide/*-outbox.jsonl` files, the agent-bus MCP tools, group-chat
 * rounds and the cross-machine chat relay. One IDE-wide setting (default on)
 * and one optional per-project choice decide whether it runs for a project.
 *
 * Pure code: no imports from main or renderer.
 */

/** Settings key of the IDE-wide switch. Default true (settings-repo DEFAULT_SETTINGS). */
export const AGENT_CHAT_SETTING = 'agent_chat_enabled' as const;

/** A project's own choice. Unset / null means "Use IDE setting". */
export type AgentChatChoice = 'on' | 'off';

/** Text after `refused: ` in a refused bus-tool call, and the message of every other refusal. */
export const AGENT_CHAT_OFF_REASON = 'agent chat is off for this project';

/** `who` passed to the group-chat stop path; the log reads "Stopped by agent chat being turned off". */
export const GROUP_STOP_WHO = 'agent chat being turned off';

/** Reason recorded on each member turn a disable aborts. */
export const GROUP_STOP_REASON = 'agent chat was turned off for this project';

/** Request of the `projects:set-agent-chat` IPC channel. `null` restores "Use IDE setting". */
export interface SetProjectAgentChatRequest {
  projectId: number;
  choice: AgentChatChoice | null;
}

/** True for exactly the values the project choice may be saved as: 'on', 'off' or null. */
export function isAgentChatChoice(value: unknown): value is AgentChatChoice | null {
  return value === 'on' || value === 'off' || value === null;
}

/**
 * Effective state of agent chat for one project.
 *
 * - A project choice of 'on' or 'off' wins in both directions (D1).
 * - Any other project value means "Use IDE setting" (AC3).
 * - The IDE value counts as on unless it is exactly `false` (AC3).
 */
export function resolveAgentChat(ideValue: unknown, choice: unknown): boolean {
  if (choice === 'on') return true;
  if (choice === 'off') return false;
  return ideValue !== false;
}
