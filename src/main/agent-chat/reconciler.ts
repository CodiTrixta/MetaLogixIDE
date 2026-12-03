/**
 * Agent chat reconciler. Keeps the chat, intent and feedback outbox watchers
 * watching exactly the projects whose agent chat is on, and stops a project's
 * group-chat rounds when it turns off. `reconcile()` compares the live project
 * list and policy with what it last applied, so it is safe to call on every
 * settings or project change and at start; repeated calls with nothing changed
 * do nothing. It never throws: a failure is logged and the next call retries.
 */
import log from 'electron-log/main';
import type { AgentChatPolicy } from './policy';

/** A project as the outbox watchers take it. */
export interface WatchedProject {
  id: number;
  path: string;
}

/** The add/remove surface shared by the three outbox watchers. */
export interface ReconcilerWatcher {
  addProject(project: WatchedProject): void;
  removeProject(projectId: number): void;
}

/** Collaborators; `watchers` is read on each reconcile and may hold watchers that are not running. */
export interface AgentChatReconcilerDeps {
  watchers: () => ReadonlyArray<ReconcilerWatcher | null | undefined>;
  projects: { list(): ReadonlyArray<WatchedProject> };
  policy: Pick<AgentChatPolicy, 'isEnabled'>;
  /** Stops every running group round of a project whose agent chat was just turned off. */
  stopGroups: (projectId: number) => void;
}

/** Applies the current agent chat state to the watchers and group chat. */
export interface AgentChatReconciler {
  reconcile(): void;
}

/** Builds the reconciler; nothing is watched until the first `reconcile()`. */
export function createAgentChatReconciler(deps: AgentChatReconcilerDeps): AgentChatReconciler {
  const watched = new Map<number, string>();

  const eachWatcher = (action: string, projectId: number, apply: (w: ReconcilerWatcher) => void): void => {
    for (const watcher of deps.watchers()) {
      if (!watcher) continue;
      try {
        apply(watcher);
      } catch (err) {
        log.warn(`[agent-chat] watcher ${action} failed`, { projectId, err });
      }
    }
  };

  const unwatch = (projectId: number): void => {
    eachWatcher('remove', projectId, (w) => w.removeProject(projectId));
    watched.delete(projectId);
  };

  const watch = (project: WatchedProject): void => {
    eachWatcher('add', project.id, (w) => w.addProject({ id: project.id, path: project.path }));
    watched.set(project.id, project.path);
  };

  const stopGroups = (projectId: number): void => {
    try {
      deps.stopGroups(projectId);
    } catch (err) {
      log.warn('[agent-chat] stopping group chat failed', { projectId, err });
    }
  };

  const apply = (): void => {
    const projects = deps.projects.list();
    const known = new Set(projects.map((p) => p.id));
    const enabled = projects.filter((p) => deps.policy.isEnabled(p.id));
    const enabledIds = new Set(enabled.map((p) => p.id));
    for (const projectId of [...watched.keys()]) {
      if (enabledIds.has(projectId)) continue;
      unwatch(projectId);
      if (!known.has(projectId)) continue;
      log.info('[agent-chat] turned off for project', { projectId });
      stopGroups(projectId);
    }
    for (const project of enabled) {
      const path = watched.get(project.id);
      if (path === project.path) continue;
      if (path !== undefined) unwatch(project.id);
      watch(project);
    }
  };

  return {
    reconcile() {
      try {
        apply();
      } catch (err) {
        log.warn('[agent-chat] reconcile failed', { err });
      }
    },
  };
}
