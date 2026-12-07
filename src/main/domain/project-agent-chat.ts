/** Validates and saves one project's agent chat choice (`projects:set-agent-chat`). */
import { isAgentChatChoice, type SetProjectAgentChatRequest } from '@shared/agent-chat';
import type { Project } from '@shared/types';
import type { ProjectsRepo } from '@main/repos/projects-repo';

export interface ProjectAgentChatDependencies {
  projects: Pick<ProjectsRepo, 'get' | 'updateConfig'>;
}

const REQUEST_KEYS = ['choice', 'projectId'];

/**
 * Validates and saves a project's agent chat choice ('on' | 'off' | null).
 * Throws for anything else, including extra fields, a non-positive or
 * non-integer id and unknown projects; the IPC handler surfaces the error.
 */
export function setProjectAgentChat(
  dependencies: ProjectAgentChatDependencies,
  request: unknown,
): { project: Project } {
  const { projectId, choice } = parseRequest(request);
  if (!dependencies.projects.get(projectId)) throw new Error(`No project ${projectId}`);
  return { project: dependencies.projects.updateConfig(projectId, { agentChat: choice }) };
}

/** Narrows the untrusted IPC payload to exactly `{ projectId, choice }`. */
function parseRequest(request: unknown): SetProjectAgentChatRequest {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    throw new Error('Agent chat request must be an object');
  }
  const keys = Object.keys(request).sort();
  if (keys.length !== REQUEST_KEYS.length || keys.some((key, i) => key !== REQUEST_KEYS[i])) {
    throw new Error('Agent chat request must have exactly projectId and choice');
  }
  const { projectId, choice } = request as Record<string, unknown>;
  if (typeof projectId !== 'number' || !Number.isSafeInteger(projectId) || projectId <= 0) {
    throw new Error('Agent chat project ID must be a positive integer');
  }
  if (!isAgentChatChoice(choice)) throw new Error("Agent chat choice must be 'on', 'off' or null");
  return { projectId, choice };
}
