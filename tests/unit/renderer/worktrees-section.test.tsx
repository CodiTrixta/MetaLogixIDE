// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SizeSnapshot, WorktreeEntry, WorktreeListResult } from '@shared/worktree-types';
import { WORKTREES_COPY as C, WORKTREES_TESTIDS as ID } from '@renderer/worktrees-copy';

const invoke = vi.fn();
vi.mock('@renderer/api', () => ({ api: { invoke: (...a: unknown[]) => invoke(...a), on: () => () => {} } }));
vi.mock('@renderer/hooks/useToasts', () => ({ toast: vi.fn(), useToasts: () => ({ toasts: [], dismiss: vi.fn() }) }));

vi.mock('@shared/branch-name', () => ({ validateBranchName: () => ({ ok: true }) }));

import { WorktreesSection } from '@renderer/components/git/WorktreesSection';
import { toast } from '@renderer/hooks/useToasts';

const snap = (bytes: number, over: Partial<SizeSnapshot> = {}): SizeSnapshot => ({ bytes, approximate: false, partial: false, countedAt: Date.now() - 60_000, ...over });
const entry = (path: string, over: Partial<WorktreeEntry> = {}): WorktreeEntry => ({
  path, name: path.split('/').pop() ?? path, head: 'abc1234', branch: path.split('/').pop() ?? null, isMain: false, isCurrent: false,
  isBare: false, locked: null, missing: false, busy: false, hasNestedWorktree: false, size: snap(1000), ...over,
});
const okList = (worktrees: WorktreeEntry[], over: Partial<Extract<WorktreeListResult, { kind: 'ok' }>> = {}): WorktreeListResult => ({
  kind: 'ok', worktrees, shared: { path: '/repo/.git', size: snap(4000) }, defaultParent: '/repo/.worktrees', hasCommits: true, head: { branch: 'main', sha: 'abc' }, ...over,
});
const LIST = okList([
  entry('/repo', { isMain: true, size: snap(1000) }),
  entry('/repo/.worktrees/big', { size: snap(9_000_000) }),
  entry('/repo/.worktrees/small', { size: snap(50_000) }),
]);
const calls = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel);

function route(list: unknown = LIST) {
  invoke.mockImplementation((channel: string) => {
    if (channel === 'git:worktrees-list') return Promise.resolve(list);
    if (channel === 'git:worktrees-size') return Promise.resolve({ status: 'ok', ...snap(7), countedAt: Date.now() });
    return Promise.resolve({ cancelled: 0 });
  });
}
const onOpenProject = vi.fn();
const mount = (projectId = 1) => render(<WorktreesSection projectId={projectId} onOpenProject={onOpenProject} />);
const expand = async () => {
  fireEvent.click(screen.getByTestId(ID.toggle));
  await screen.findAllByTestId(ID.row);
};
const rowPaths = () => screen.getAllByTestId(ID.row).map((r) => r.getAttribute('data-path'));

beforeEach(() => { invoke.mockReset(); onOpenProject.mockReset(); vi.mocked(toast).mockReset(); localStorage.clear(); route(); });
afterEach(cleanup);

describe('WorktreesSection', () => {
  it('is collapsed by default and asks for nothing', () => {
    mount();
    const toggle = screen.getByTestId(ID.toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain(C.title);
    expect(invoke).not.toHaveBeenCalled();
    expect(screen.queryByTestId(ID.row)).toBeNull();
  });

  it('expands to list every worktree, and collapses again', async () => {
    mount();
    await expand();
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('true');
    expect(rowPaths()).toEqual(['/repo', '/repo/.worktrees/big', '/repo/.worktrees/small']);
    fireEvent.click(screen.getByTestId(ID.toggle));
    expect(screen.queryByTestId(ID.row)).toBeNull();
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('false');
  });

  it('remembers the open state per project across a remount', async () => {
    const first = mount(1);
    await expand();
    first.unmount();
    mount(1);
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('true');
    cleanup();
    mount(2);
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('false');
  });

  it('switching project reads that project open state', async () => {
    localStorage.setItem('metaide.worktrees.open.2', '1');
    const { rerender } = mount(1);
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('false');
    rerender(<WorktreesSection projectId={2} onOpenProject={() => {}} />);
    expect(screen.getByTestId(ID.toggle).getAttribute('aria-expanded')).toBe('true');
    await screen.findAllByTestId(ID.row);
    expect(calls('git:worktrees-list').at(-1)?.[1]).toEqual({ projectId: 2 });
  });

  it('shows the total in the header, the shared row and its size', async () => {
    mount();
    await expand();
    expect(screen.getByTestId(ID.total).textContent).toBe(C.total('9.1 MB'));
    const shared = screen.getByTestId(ID.shared);
    expect(shared.textContent).toContain(C.sharedLabel);
    expect(shared.textContent).toContain('4 KB');
  });

  it('marks the total "at least" while a part is unknown', async () => {
    route(okList([entry('/repo', { isMain: true, size: null })]));
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-size' ? new Promise(() => {}) : Promise.resolve(channel === 'git:worktrees-list' ? okList([entry('/repo', { isMain: true, size: null })]) : { cancelled: 0 }));
    mount();
    await expand();
    expect(screen.getByTestId(ID.total).textContent).toBe(C.total(C.atLeast('4 KB')));
  });

  it('marks the total approximate, with its note reachable, when a part is approximate', async () => {
    route(okList([entry('/repo', { isMain: true, size: snap(1000, { approximate: true }) })]));
    mount();
    await expand();
    const total = screen.getByTestId(ID.total);
    expect(total.textContent).toContain(C.approximateTotalTip);
    expect(total.querySelector('[tabindex="0"]')?.getAttribute('title')).toBe(C.approximateTotalTip);
  });

  it('does not mark the total approximate when every part is exact', async () => {
    mount();
    await expand();
    expect(screen.getByTestId(ID.total).textContent).not.toContain(C.approximateTotalTip);
  });

  it('a failed list request shows the list-failed text with Refresh, which lists again', async () => {
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-list' ? Promise.reject(new Error('boom')) : Promise.resolve({ cancelled: 0 }));
    mount();
    fireEvent.click(screen.getByTestId(ID.toggle));
    expect((await screen.findByTestId(ID.message)).textContent).toBe(C.listFailed);
    expect(screen.queryByTestId(ID.row)).toBeNull();
    route();
    fireEvent.click(screen.getByTestId(ID.refresh));
    expect((await screen.findAllByTestId(ID.row)).length).toBe(3);
    expect(screen.queryByTestId(ID.message)).toBeNull();
  });

  it('sort by size toggles largest-first and back', async () => {
    mount();
    await expand();
    const sort = screen.getByTestId(ID.sort);
    expect(sort.textContent).toBe(C.sortBySize);
    expect(sort.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(sort);
    expect(sort.getAttribute('aria-pressed')).toBe('true');
    expect(rowPaths()).toEqual(['/repo/.worktrees/big', '/repo/.worktrees/small', '/repo']);
    fireEvent.click(sort);
    expect(rowPaths()[0]).toBe('/repo');
  });

  it('Refresh lists again and recounts every size', async () => {
    mount();
    await expand();
    expect(calls('git:worktrees-size')).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByTestId(ID.refresh)); });
    await waitFor(() => expect(calls('git:worktrees-size')).toHaveLength(4));
    expect(calls('git:worktrees-list')).toHaveLength(2);
  });

  it('shows the exact message for a submodule and rows for none', async () => {
    route({ kind: 'submodule' });
    mount();
    fireEvent.click(screen.getByTestId(ID.toggle));
    expect((await screen.findByTestId(ID.message)).textContent).toBe(C.submodule);
    expect(screen.queryByTestId(ID.row)).toBeNull();
  });

  it('shows nothing under the header for a non-repository or an unknown answer', async () => {
    route({});
    mount();
    fireEvent.click(screen.getByTestId(ID.toggle));
    await waitFor(() => expect(calls('git:worktrees-list')).toHaveLength(1));
    expect(screen.queryByTestId(ID.message)).toBeNull();
    expect(screen.queryByTestId(ID.row)).toBeNull();
  });

  it('every control is a labelled button in the tab order', async () => {
    mount();
    await expand();
    const section = screen.getByTestId(ID.section);
    for (const id of [ID.toggle, ID.sort, ID.refresh]) {
      const el = within(section).getByTestId(id);
      expect(el.tagName).toBe('BUTTON');
      expect((el as HTMLButtonElement).disabled).toBe(false);
      expect(el.getAttribute('tabindex')).not.toBe('-1');
      expect((el.textContent || el.getAttribute('aria-label') || '').length).toBeGreaterThan(0);
    }
    expect(screen.getByTestId(ID.refresh).textContent).toBe(C.refresh);
  });
});

const rowOf = (path: string) => screen.getAllByTestId(ID.row).find((r) => r.getAttribute('data-path') === path) as HTMLElement;

describe('WorktreesSection open', () => {
  const project = { id: 42, name: 'small', path: '/repo/.worktrees/small' };
  function routeOpen(result: unknown) {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'git:worktrees-list') return Promise.resolve(LIST);
      if (channel === 'git:worktrees-open') return Promise.resolve(result);
      return Promise.resolve({ status: 'ok', ...snap(7), countedAt: Date.now() });
    });
  }
  it('opened hands the project to onOpenProject', async () => {
    routeOpen({ kind: 'opened', project, created: true });
    mount();
    await expand();
    fireEvent.click(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.open));
    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith(project));
    expect(invoke).toHaveBeenCalledWith('git:worktrees-open', { projectId: 1, path: '/repo/.worktrees/small' });
  });
  it('stale toasts and refreshes the list', async () => {
    routeOpen({ kind: 'stale' });
    mount();
    await expand();
    fireEvent.click(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.open));
    await waitFor(() => expect(calls('git:worktrees-list')).toHaveLength(2));
    expect(toast).toHaveBeenCalledWith(C.stale, expect.anything());
    expect(onOpenProject).not.toHaveBeenCalled();
  });
  it('blocked toasts the reason and opens nothing', async () => {
    routeOpen({ kind: 'blocked', reason: 'missing' });
    mount();
    await expand();
    fireEvent.click(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.open));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(C.missingTip, expect.anything()));
    expect(onOpenProject).not.toHaveBeenCalled();
  });
});

describe('WorktreesSection remove', () => {
  function routeRemove(result: unknown) {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'git:worktrees-list') return Promise.resolve(LIST);
      if (channel === 'git:worktrees-remove-preview') return Promise.resolve({ missing: false, projects: [], loss: null, nested: [], scanComplete: true });
      if (channel === 'git:worktrees-remove') return Promise.resolve(result);
      return Promise.resolve({ status: 'ok', ...snap(7), countedAt: Date.now() });
    });
  }
  async function startRemove() {
    mount();
    await expand();
    fireEvent.click(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.remove));
    return screen.findByTestId(ID.removeConfirm);
  }
  it('opens the dialog for that row with its size, and a disabled row opens nothing', async () => {
    routeRemove({ kind: 'removed', deletedProjectIds: [] });
    await startRemove();
    expect(screen.getByRole('dialog').textContent).toContain(C.removeBody('/repo/.worktrees/small', '50 KB'));
    expect(invoke).toHaveBeenCalledWith('git:worktrees-remove-preview', { projectId: 1, path: '/repo/.worktrees/small', ticket: expect.any(String) });
    cleanup();
    mount();
    await screen.findAllByTestId(ID.row);
    fireEvent.click(within(rowOf('/repo')).getByTestId(ID.remove));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('the remove dialog says the size is not known while that row is counting', async () => {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'git:worktrees-list') return Promise.resolve(okList([entry('/repo', { isMain: true }), entry('/repo/.worktrees/small', { size: snap(50_000, { partial: true }) })]));
      if (channel === 'git:worktrees-size') return new Promise(() => {});
      if (channel === 'git:worktrees-remove-preview') return Promise.resolve({ missing: false, projects: [], loss: null, nested: [], scanComplete: true });
      return Promise.resolve({ cancelled: 0 });
    });
    await startRemove();
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toContain(C.sizeNotKnown);
    expect(text).not.toContain('50 KB');
  });
  it('the remove dialog says the size is not known after a failed count, not the prior figure', async () => {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'git:worktrees-list') return Promise.resolve(okList([entry('/repo', { isMain: true }), entry('/repo/.worktrees/small', { size: snap(50_000, { partial: true }) })]));
      if (channel === 'git:worktrees-size') return Promise.resolve({ status: 'failed', reason: 'error' });
      if (channel === 'git:worktrees-remove-preview') return Promise.resolve({ missing: false, projects: [], loss: null, nested: [], scanComplete: true });
      return Promise.resolve({ cancelled: 0 });
    });
    mount();
    await expand();
    await waitFor(() => expect(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.size).textContent).toContain(C.unavailable));
    fireEvent.click(within(rowOf('/repo/.worktrees/small')).getByTestId(ID.remove));
    await screen.findByTestId(ID.removeConfirm);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toContain(C.sizeNotKnown);
    expect(text).not.toContain('50 KB');
  });
  it('after a removal refreshes the list and recounts every size', async () => {
    routeRemove({ kind: 'removed', deletedProjectIds: [] });
    fireEvent.click(await startRemove());
    await waitFor(() => expect(calls('git:worktrees-size')).toHaveLength(4));
    expect(calls('git:worktrees-list')).toHaveLength(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('after a stale answer refreshes the list without recounting', async () => {
    routeRemove({ kind: 'stale' });
    fireEvent.click(await startRemove());
    await waitFor(() => expect(calls('git:worktrees-list')).toHaveLength(2));
    expect(calls('git:worktrees-size')).toHaveLength(0);
  });
  it('Cancel leaves the list alone', async () => {
    routeRemove({ kind: 'removed', deletedProjectIds: [] });
    await startRemove();
    fireEvent.click(screen.getByRole('button', { name: C.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls('git:worktrees-list')).toHaveLength(1);
  });
});

describe('WorktreesSection create', () => {
  it('New worktree opens the create dialog', async () => {
    mount();
    await expand();
    const btn = screen.getByTestId(ID.newWorktree);
    expect(btn.textContent).toBe(C.newWorktree);
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(btn);
    expect(await screen.findByTestId(ID.createDialog)).toBeTruthy();
  });
  it('is disabled with the no-commits tooltip in a repository without commits', async () => {
    route(okList([entry('/repo', { isMain: true })], { hasCommits: false }));
    mount();
    await expand();
    const btn = screen.getByTestId(ID.newWorktree);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.getAttribute('title')).toBe(C.noCommitsTip);
    fireEvent.click(btn);
    expect(screen.queryByTestId(ID.createDialog)).toBeNull();
  });
  it('after a create refreshes the list and recounts every size', async () => {
    invoke.mockImplementation((channel: string) => {
      if (channel === 'git:worktrees-list') return Promise.resolve(LIST);
      if (channel === 'git:worktrees-branches') return Promise.resolve({ branches: [] });
      if (channel === 'git:worktrees-create') return Promise.resolve({ kind: 'created', path: '/repo/.worktrees/n' });
      return Promise.resolve({ status: 'ok', ...snap(7), countedAt: Date.now() });
    });
    mount();
    await expand();
    fireEvent.click(screen.getByTestId(ID.newWorktree));
    fireEvent.change(await screen.findByTestId(ID.branchInput), { target: { value: 'n' } });
    fireEvent.click(screen.getByTestId(ID.createSubmit));
    await waitFor(() => expect(calls('git:worktrees-size')).toHaveLength(4));
    expect(calls('git:worktrees-list')).toHaveLength(2);
    await waitFor(() => expect(screen.queryByTestId(ID.createDialog)).toBeNull());
  });
});
