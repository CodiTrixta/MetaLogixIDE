/**
 * Shared contract for the agent chat on/off switch: test ids and the
 * user-facing copy. The implementation and the E2E suite both read from here
 * so they never re-infer these strings separately. Wording is fixed by the
 * spec (AC1, AC4, AC8).
 */
export { AGENT_CHAT_SETTING } from '@shared/agent-chat';

export const AGENT_CHAT_TESTIDS = {
  /** IDE switch in Settings > General. */
  ideToggle: 'agent-chat-toggle',
  /** Notice under the IDE switch after a changed save (AC8). */
  ideNotice: 'agent-chat-notice',
  /** Save error under the IDE switch. */
  ideError: 'agent-chat-error',
  /** Project choice select in the local project settings tab. */
  projectSelect: 'project-settings-agent-chat',
  /** Notice under the project select after a changed save (AC8). */
  projectNotice: 'project-settings-agent-chat-notice',
  /** Save error under the project select. */
  projectError: 'project-settings-agent-chat-error',
} as const;

export const AGENT_CHAT_COPY = {
  ideLabel: 'Agent chat',
  ideAriaLabel: 'Agent chat',
  ideHint:
    'Turns off the agents dock, chat messages in agent shells, and metaIDE tools for agents. A project can override this in its own settings.',
  projectLabel: 'Agent chat',
  /** First option of the project select; shows the current IDE value. */
  useIde: (ideOn: boolean): string => `Use IDE setting (${ideOn ? 'On' : 'Off'})`,
  on: 'On',
  off: 'Off',
  notice:
    'Running agents are not restarted. Agents in shells that are already open keep the tools they had (or lack) until you open a new shell.',
  saveFailed: 'Could not save agent chat. The previous choice is still in use.',
  /** Shown under the project select when the project's current choice could not be loaded. */
  loadFailed: 'Could not load the agent chat setting for this project.',
} as const;
