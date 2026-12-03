import type { Project } from '@shared/types';
import type { ProjectsRepo } from '@main/repos/projects-repo';

export interface ProjectAgentChatDependencies {
  projects: Pick<ProjectsRepo, 'get' | 'updateConfig'>;
}

/**
 * Validates and saves a project's agent chat choice ('on' | 'off' | null).
 * Rejects anything else, including extra fields and unknown projects.
 * Stub until Agent 1 implements it; the IPC handler surfaces the error.
 */
export function setProjectAgentChat(
  dependencies: ProjectAgentChatDependencies,
  request: unknown,
): { project: Project } {
  void dependencies;
  void request;
  throw new Error('not implemented');
}
