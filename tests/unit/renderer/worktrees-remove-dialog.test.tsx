// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemovePreview, RemoveResult, WorktreeEntry } from '@shared/worktree-types';
import { WORKTREES_COPY as C, WORKTREES_TESTIDS as ID } from '@renderer/worktrees-copy';

const invoke = vi.fn();
const toast = vi.fn();
vi.mock('@renderer/api', () => ({ api: { invoke: (...a: unknown[]) => invoke(...a), on: () => () => {} } }));
vi.mock('@renderer/hooks/useToasts', () => ({ toast: (...a: unknown[]) => toast(...a), useToasts: () => ({ toasts: [], dismiss: vi.fn() }) }));

import { RemoveWorktreeDialog } from '@renderer/components/git/RemoveWorktreeDialog';

const entry: WorktreeEntry = {
  path: '/repo/.worktrees/feat-x', name: 'feat-x', head: 'abc1234', branch: 'feature/x', isMain: false, isCurrent: false,
  isBare: false, locked: null, missing: false, busy: false, size: null,
};
const preview = (over: Partial<RemovePreview> = {}): RemovePreview => ({ missing: false, projects: [], loss: null, ...over });
const removeCalls = () => invoke.mock.calls.filter((c) => c[0] === 'git:worktrees-remove').map((c) => c[1]);

function answer(p: RemovePreview | { kind: 'stale' }, ...removes: RemoveResult[]) {
  const queue = [...removes];
  invoke.mockImplementation((channel: string) => {
    if (channel === 'git:worktrees-remove-preview') return Promise.resolve(p);
    if (channel === 'git:worktrees-remove') return Promise.resolve(queue.shift());
    return Promise.resolve({});
  });
}
function open(over: { sizeBytes?: number | null; e?: WorktreeEntry } = {}) {
  const onClose = vi.fn(); const onFinished = vi.fn();
  render(<RemoveWorktreeDialog projectId={7} entry={over.e ?? entry} sizeBytes={over.sizeBytes === undefined ? 812_000_000 : over.sizeBytes} onClose={onClose} onFinished={onFinished} />);
  return { onClose, onFinished };
}
const confirm = () => screen.findByTestId(ID.removeConfirm);

beforeEach(() => { invoke.mockReset(); toast.mockReset(); });
afterEach(cleanup);

describe('RemoveWorktreeDialog', () => {
  it('is a labelled modal dialog that previews the folder and its size', async () => {
    answer(preview());
    open();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: C.removeTitle })).toBeTruthy();
    expect(dialog.textContent).toContain(C.removeBody(entry.path, '812 MB'));
    expect(invoke).toHaveBeenCalledWith('git:worktrees-remove-preview', { projectId: 7, path: entry.path });
  });

  it('says the size is not known yet when there is none', async () => {
    answer(preview());
    open({ sizeBytes: null });
    expect((await screen.findByRole('dialog')).textContent).toContain(C.removeBody(entry.path, C.sizeNotKnown));
  });

  it('uses the missing text, with no size, for a missing worktree', async () => {
    answer(preview({ missing: true }));
    open({ e: { ...entry, missing: true } });
    const text = (await screen.findByRole('dialog')).textContent ?? '';
    expect(text).toContain(C.missingBody(entry.path));
    expect(text).not.toContain('deletes the folder');
  });

  it('lists the projects that go with it, under the warning', async () => {
    answer(preview({ projects: [{ id: 1, name: 'Alpha', path: '/repo/.worktrees/feat-x' }, { id: 2, name: 'Beta', path: '/repo/.worktrees/feat-x/sub' }] }));
    open();
    const list = await screen.findByTestId(ID.removeProjects);
    expect(list.textContent).toContain(C.projectsWarning);
    expect(list.textContent).toContain('Alpha');
    expect(list.textContent).toContain('Beta');
  });

  it('shows no project list when no project goes with it', async () => {
    answer(preview());
    open();
    await confirm();
    expect(screen.queryByTestId(ID.removeProjects)).toBeNull();
  });

  it('confirm removes without acknowledging loss, toasts, and finishes with a recount', async () => {
    answer(preview(), { kind: 'removed', deletedProjectIds: [] });
    const { onFinished, onClose } = open();
    fireEvent.click(await confirm());
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(true));
    expect(removeCalls()).toEqual([{ projectId: 7, path: entry.path, acknowledgeLoss: false }]);
    expect(toast).toHaveBeenCalledWith(C.removed('feat-x'), expect.objectContaining({ kind: 'success' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('needs-confirm moves to the loss step; only its button sends acknowledgeLoss', async () => {
    answer(preview(), { kind: 'needs-confirm', loss: { modified: 2, untracked: 3, unreachableCommits: false } }, { kind: 'removed', deletedProjectIds: [] });
    const { onFinished } = open();
    fireEvent.click(await confirm());
    const step = await screen.findByTestId(ID.lossStep);
    expect(step.textContent).toContain(C.lossFiles(2, 3));
    expect(step.textContent).not.toContain(C.lossUnreachable);
    expect(screen.getByRole('heading', { name: C.lossTitle })).toBeTruthy();
    expect(removeCalls()).toHaveLength(1);
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
    const force = screen.getByTestId(ID.removeForce);
    expect(force.textContent).toBe(C.forceConfirm);
    fireEvent.click(force);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(true));
    expect(removeCalls()[1]).toEqual({ projectId: 7, path: entry.path, acknowledgeLoss: true });
  });

  it('unreachable commits only: names them and offers Remove anyway', async () => {
    answer(preview(), { kind: 'needs-confirm', loss: { modified: 0, untracked: 0, unreachableCommits: true } });
    open();
    fireEvent.click(await confirm());
    const step = await screen.findByTestId(ID.lossStep);
    expect(step.textContent).toContain(C.lossUnreachable);
    expect(step.textContent).not.toContain(C.lossFiles(0, 0));
    expect(screen.getByTestId(ID.removeForce).textContent).toBe(C.unreachableConfirm);
  });

  it('files and unreachable commits together show both lines', async () => {
    answer(preview(), { kind: 'needs-confirm', loss: { modified: 1, untracked: 0, unreachableCommits: true } });
    open();
    fireEvent.click(await confirm());
    const step = await screen.findByTestId(ID.lossStep);
    expect(step.textContent).toContain(C.lossFiles(1, 0));
    expect(step.textContent).toContain(C.lossUnreachable);
    expect(screen.getByTestId(ID.removeForce).textContent).toBe(C.forceConfirm);
  });

  it('blocked by a new shell says so and stays open without finishing', async () => {
    answer(preview(), { kind: 'blocked', reason: 'busy' });
    const { onClose, onFinished } = open();
    fireEvent.click(await confirm());
    expect((await screen.findByRole('alert')).textContent).toBe(C.blockedBusyNow);
    expect(onClose).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('another block reason shows its own tooltip text', async () => {
    answer(preview(), { kind: 'blocked', reason: 'locked' });
    open();
    fireEvent.click(await confirm());
    expect((await screen.findByRole('alert')).textContent).toBe(C.lockedTip);
  });

  it('stale at preview toasts, refreshes without recount and closes', async () => {
    answer({ kind: 'stale' });
    const { onClose, onFinished } = open();
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith(C.stale, expect.anything());
    expect(onClose).toHaveBeenCalled();
  });

  it('stale at confirm toasts and refreshes', async () => {
    answer(preview(), { kind: 'stale' });
    const { onFinished, onClose } = open();
    fireEvent.click(await confirm());
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith(C.stale, expect.anything());
    expect(onClose).toHaveBeenCalled();
  });

  it('a git error toasts its message, refreshes and closes', async () => {
    answer(preview(), { kind: 'git-error', message: 'contains modified files' });
    const { onFinished, onClose } = open();
    fireEvent.click(await confirm());
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith('contains modified files', expect.objectContaining({ kind: 'error' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('Cancel closes and sends nothing', async () => {
    answer(preview());
    const { onClose, onFinished } = open();
    await confirm();
    fireEvent.click(screen.getByRole('button', { name: C.cancel }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(removeCalls()).toEqual([]);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('Escape closes and sends nothing', async () => {
    answer(preview());
    const { onClose } = open();
    await confirm();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(removeCalls()).toEqual([]);
  });

  it('Escape in the loss step also sends nothing more', async () => {
    answer(preview(), { kind: 'needs-confirm', loss: { modified: 1, untracked: 0, unreachableCommits: false } });
    const { onClose } = open();
    fireEvent.click(await confirm());
    await screen.findByTestId(ID.lossStep);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(removeCalls()).toHaveLength(1);
  });

  it('disables Confirm while the removal runs so it cannot be sent twice', async () => {
    let finish: (v: RemoveResult) => void = () => {};
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-remove-preview' ? Promise.resolve(preview()) : new Promise((r) => { finish = r; }));
    open();
    const btn = (await confirm()) as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect(btn.disabled).toBe(true));
    fireEvent.click(btn);
    expect(removeCalls()).toHaveLength(1);
    finish({ kind: 'removed', deletedProjectIds: [] });
  });
});
