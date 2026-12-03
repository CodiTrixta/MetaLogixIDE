/** One project's agent chat choice for the project settings tab: loads it from `projects:list`, saves it through `projects:set-agent-chat` and hands the saved project to `onSaved`. `notice` turns on after a save that changed the value and stays until unmount; `failed` is set by a failed save and cleared by the next attempt; `loadFailed` is set when the project's choice cannot be loaded. The IDE value follows `settings:changed`. */
import { useEffect, useRef, useState } from 'react';
import type { Project } from '@shared/types';
import { AGENT_CHAT_SETTING, type AgentChatChoice } from '@shared/agent-chat';
import { api } from '@renderer/api';
import type { ProjectSettingsTarget } from '@renderer/project-settings-contract';
import { useBooleanSetting } from './useShowStatusBarPorts';

export interface ProjectAgentChatState {
  /** `undefined` until loaded; null means Use IDE setting. */
  readonly choice: AgentChatChoice | null | undefined;
  readonly ideOn: boolean;
  readonly saving: boolean;
  readonly notice: boolean;
  readonly failed: boolean;
  readonly loadFailed: boolean;
  choose(next: AgentChatChoice | null): void;
}

const normalise = (value: unknown): AgentChatChoice | null => (value === 'on' || value === 'off' ? value : null);

export function useProjectAgentChat(target: ProjectSettingsTarget, onSaved: (project: Project) => void): ProjectAgentChatState {
  const ideOn = useBooleanSetting(AGENT_CHAT_SETTING);
  const [choice, setChoice] = useState<AgentChatChoice | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    api.invoke('projects:list', undefined)
      .then(({ projects }) => {
        if (live.current) setChoice(normalise(projects.find((p) => p.id === target.id)?.config.agentChat));
      })
      .catch(() => { if (live.current) setLoadFailed(true); });
    return () => { live.current = false; };
  }, [target.id]);

  function choose(next: AgentChatChoice | null): void {
    if (choiceRef.current === undefined || next === choiceRef.current) return;
    setSaving(true);
    setFailed(false);
    api.invoke('projects:set-agent-chat', { projectId: target.id, choice: next })
      .then(({ project }) => {
        if (!live.current) return;
        setChoice(normalise(project.config.agentChat));
        setNotice(true);
        savedRef.current(project);
      })
      .catch(() => { if (live.current) setFailed(true); })
      .finally(() => { if (live.current) setSaving(false); });
  }

  return { choice, ideOn, saving, notice, failed, loadFailed, choose };
}
