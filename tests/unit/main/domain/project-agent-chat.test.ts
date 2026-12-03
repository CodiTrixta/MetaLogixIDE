import { describe, expect, it, vi } from 'vitest';
import { setProjectAgentChat } from '@main/domain/project-agent-chat';
import type { Project, ProjectConfig } from '@shared/types';

function rig(config: ProjectConfig = {}) {
  const project: Project = {
    id: 7, rootId: 1, path: '/projects/a', name: 'a',
    metaprojectProjectId: null, linkedChatChannelId: null,
    lastOpenedAt: '2026-12-03 10:00:00', pinned: false, hidden: false,
    firstLaunchedAt: null, config,
  };
  const projects = {
    get: vi.fn((id: number) => (id === project.id ? project : null)),
    updateConfig: vi.fn((_id: number, patch: Partial<ProjectConfig>): Project => ({
      ...project, config: { ...project.config, ...patch },
    })),
  };
  return { project, projects };
}

describe('setProjectAgentChat', () => {
  it.each([
    ['on' as const], ['off' as const], [null],
  ])('persists choice %j through updateConfig and returns the saved project', (choice) => {
    const r = rig({ defaultCliName: 'Agent' });
    const result = setProjectAgentChat(r, { projectId: 7, choice });
    expect(r.projects.updateConfig).toHaveBeenCalledTimes(1);
    expect(r.projects.updateConfig).toHaveBeenCalledWith(7, { agentChat: choice });
    expect(result).toStrictEqual({ project: { ...r.project, config: { defaultCliName: 'Agent', agentChat: choice } } });
  });

  it.each([
    ['null request', null],
    ['array request', []],
    ['string request', 'on'],
    ['missing choice', { projectId: 7 }],
    ['missing projectId', { choice: 'on' }],
    ['unknown choice', { projectId: 7, choice: 'yes' }],
    ['boolean choice', { projectId: 7, choice: true }],
    ['undefined choice', { projectId: 7, choice: undefined }],
    ['upper-case choice', { projectId: 7, choice: 'ON' }],
    ['string id', { projectId: '7', choice: 'on' }],
    ['fractional id', { projectId: 7.5, choice: 'on' }],
    ['negative id', { projectId: -7, choice: 'on' }],
    ['zero id', { projectId: 0, choice: 'on' }],
    ['NaN id', { projectId: Number.NaN, choice: 'on' }],
    ['unsafe id', { projectId: Number.MAX_SAFE_INTEGER + 1, choice: 'on' }],
    ['extra field', { projectId: 7, choice: 'on', defaultCliName: 'x' }],
    ['prototype-polluting extra field', JSON.parse('{"projectId":7,"choice":"on","__proto__":{"x":1}}')],
  ])('rejects %s before any lookup or write', (_label, request) => {
    const r = rig();
    expect(() => setProjectAgentChat(r, request)).toThrow(Error);
    expect(r.projects.get).not.toHaveBeenCalled();
    expect(r.projects.updateConfig).not.toHaveBeenCalled();
  });

  it('rejects an unknown project without writing', () => {
    const r = rig();
    expect(() => setProjectAgentChat(r, { projectId: 8, choice: 'off' })).toThrow(/project 8/);
    expect(r.projects.get).toHaveBeenCalledWith(8);
    expect(r.projects.updateConfig).not.toHaveBeenCalled();
  });
});
