/** Whether agent chat is on for a project: its own choice wins, otherwise the IDE setting (`agent_chat_enabled`, live via `settings:changed`). A null project follows the IDE setting alone. */
import type { Project } from '@shared/types';
import { AGENT_CHAT_SETTING, resolveAgentChat } from '@shared/agent-chat';
import { useBooleanSetting } from './useShowStatusBarPorts';

export function useAgentChatEnabled(project: Project | null): boolean {
  const ide = useBooleanSetting(AGENT_CHAT_SETTING);
  return resolveAgentChat(ide, project?.config.agentChat);
}
