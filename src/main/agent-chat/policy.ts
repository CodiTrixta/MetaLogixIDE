import { AGENT_CHAT_SETTING, resolveAgentChat } from '@shared/agent-chat';
import type { ProjectsRepo } from '@main/repos/projects-repo';
import type { SettingsRepo } from '@main/repos/settings-repo';

/** Answers whether agent chat runs for a project, from the live settings and project config. */
export interface AgentChatPolicy {
  isEnabled(projectId: number): boolean;
}

export interface AgentChatPolicyDeps {
  settings: Pick<SettingsRepo, 'get'>;
  projects: Pick<ProjectsRepo, 'get'>;
}

/**
 * Builds the main-process agent chat policy. Both values are read on every
 * call, so a change applies at the next event with no cache to refresh.
 * An unknown project counts as enabled, which keeps today's behaviour.
 */
export function createAgentChatPolicy({ settings, projects }: AgentChatPolicyDeps): AgentChatPolicy {
  return {
    isEnabled(projectId) {
      const project = projects.get(projectId);
      if (!project) return true;
      return resolveAgentChat(readIdeValue(settings), project.config.agentChat);
    },
  };
}

/** A stored value that cannot be read counts as on (AC3); `resolveAgentChat` handles non-boolean values. */
function readIdeValue(settings: Pick<SettingsRepo, 'get'>): unknown {
  try {
    return settings.get(AGENT_CHAT_SETTING);
  } catch {
    return true;
  }
}
