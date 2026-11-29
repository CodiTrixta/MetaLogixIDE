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
  isBare: false, locked: null, missing: false, busy: false, hasNestedWorktree: false, size: null,
};
const preview = (over: Partial<RemovePreview> = {}): RemovePreview => ({ missing: false, projects: [], loss: null, nested: [], scanComplete: true, ...over });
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
    expect(invoke).toHaveBeenCalledWith('git:worktrees-remove-preview', { projectId: 7, path: entry.path, ticket: expect.any(String) });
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
    expect(removeCalls()).toEqual([{ projectId: 7, path: entry.path, acknowledgedLoss: null, acknowledgedUnscanned: false }]);
    expect(toast).toHaveBeenCalledWith(C.removed('feat-x'), expect.objectContaining({ kind: 'success' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('needs-confirm moves to the loss step; only its button sends the acknowledged loss', async () => {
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
    expect(removeCalls()[1]).toEqual({ projectId: 7, path: entry.path, acknowledgedLoss: { modified: 2, untracked: 3, unreachableCommits: false }, acknowledgedUnscanned: false });
  });

  it('a loss that grew re-shows the loss step with the new numbers and sends the new loss only on the next click', async () => {
    answer(preview(),
      { kind: 'needs-confirm', loss: { modified: 1, untracked: 0, unreachableCommits: false } },
      { kind: 'needs-confirm', loss: { modified: 4, untracked: 2, unreachableCommits: true } },
      { kind: 'removed', deletedProjectIds: [] });
    const { onFinished, onClose } = open();
    fireEvent.click(await confirm());
    fireEvent.click(await screen.findByTestId(ID.removeForce));
    await waitFor(() => expect(screen.getByTestId(ID.lossStep).textContent).toContain(C.lossFiles(4, 2)));
    expect(screen.getByTestId(ID.lossStep).textContent).toContain(C.lossUnreachable);
    expect(onClose).not.toHaveBeenCalled();
    expect(removeCalls()).toHaveLength(2);
    expect((screen.getByTestId(ID.removeForce) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId(ID.removeForce));
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(true));
    expect(removeCalls()[1]).toMatchObject({ acknowledgedLoss: { modified: 1, untracked: 0, unreachableCommits: false } });
    expect(removeCalls()[2]).toMatchObject({ acknowledgedLoss: { modified: 4, untracked: 2, unreachableCommits: true } });
  });

  it('a rejected preview shows the preview-failed text, keeps the worktree in the list and offers no confirm', async () => {
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-remove-preview' ? Promise.reject(new Error('timeout')) : Promise.resolve({}));
    const { onFinished, onClose } = open();
    expect((await screen.findByRole('alert')).textContent).toBe(C.previewFailed);
    expect(toast).not.toHaveBeenCalledWith(C.stale, expect.anything());
    expect(onFinished).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: C.cancel }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a nested worktree shows the nested tip and its list and offers no confirm', async () => {
    answer(preview({ nested: ['/repo/.worktrees/feat-x/inner', '/repo/.worktrees/feat-x/deep/repo'] }));
    open();
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.textContent).toContain(C.nestedTip));
    expect(dialog.textContent).toContain('/repo/.worktrees/feat-x/inner');
    expect(dialog.textContent).toContain('/repo/.worktrees/feat-x/deep/repo');
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
    expect(removeCalls()).toEqual([]);
  });

  it('a blocked: nested reply shows the nested tip', async () => {
    answer(preview(), { kind: 'blocked', reason: 'nested' });
    open();
    fireEvent.click(await confirm());
    expect((await screen.findByRole('alert')).textContent).toBe(C.nestedTip);
  });

  it('says the size is not known for a null size even after a preview', async () => {
    answer(preview());
    open({ sizeBytes: null });
    await confirm();
    expect(screen.getByRole('dialog').textContent).toContain(C.sizeNotKnown);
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

  it('shows the scanning text, with no confirm, while the preview is pending', async () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    open();
    expect((await screen.findByRole('status')).textContent).toBe(C.scanning);
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
    expect(screen.queryByTestId(ID.removeForce)).toBeNull();
  });

  it('cancels the dialog ticket on close and never applies a preview that arrives later', async () => {
    let resolve: (v: unknown) => void = () => {};
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-remove-preview' ? new Promise((r) => { resolve = r; }) : Promise.resolve({ cancelled: 0 }));
    const { onFinished, onClose } = open();
    const ticket = (invoke.mock.calls.find((c) => c[0] === 'git:worktrees-remove-preview')?.[1] as { ticket: string }).ticket;
    cleanup();
    expect(invoke).toHaveBeenCalledWith('git:worktrees-size-cancel', { ticket });
    resolve({ kind: 'stale' });
    await new Promise((r) => setTimeout(r, 0));
    expect(toast).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the removing text and disables the buttons while a confirm runs', async () => {
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-remove-preview' ? Promise.resolve(preview()) : new Promise(() => {}));
    open();
    const btn = (await confirm()) as HTMLButtonElement;
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(btn);
    expect((await screen.findByRole('status')).textContent).toBe(C.removing);
    expect(btn.disabled).toBe(true);
    expect((screen.getByRole('button', { name: C.cancel }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('an incomplete scan shows the unscanned step; only its button sends acknowledgedUnscanned', async () => {
    answer(preview({ scanComplete: false }), { kind: 'removed', deletedProjectIds: [] });
    const { onFinished } = open();
    const button = await screen.findByTestId(ID.unscannedConfirm);
    expect(button.textContent).toBe(C.unscannedConfirm);
    expect(screen.getByRole('heading', { name: C.unscannedTitle })).toBeTruthy();
    expect(screen.getByTestId(ID.unscannedStep).textContent).toBe(C.unscannedBody);
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
    expect(removeCalls()).toEqual([]);
    fireEvent.click(button);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(true));
    expect(removeCalls()).toEqual([{ projectId: 7, path: entry.path, acknowledgedLoss: null, acknowledgedUnscanned: true }]);
  });

  it('a complete scan never shows the unscanned step', async () => {
    answer(preview());
    open();
    await confirm();
    expect(screen.queryByTestId(ID.unscannedStep)).toBeNull();
  });

  it('nested repositories take precedence over an incomplete scan', async () => {
    answer(preview({ scanComplete: false, nested: ['/repo/.worktrees/feat-x/inner'] }));
    open();
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain(C.nestedTip));
    expect(screen.queryByTestId(ID.unscannedConfirm)).toBeNull();
    expect(screen.queryByTestId(ID.removeConfirm)).toBeNull();
  });

  it('a needs-scan-confirm reply shows the unscanned step', async () => {
    answer(preview(), { kind: 'needs-scan-confirm' }, { kind: 'removed', deletedProjectIds: [] });
    open();
    fireEvent.click(await confirm());
    fireEvent.click(await screen.findByTestId(ID.unscannedConfirm));
    await waitFor(() => expect(removeCalls()).toHaveLength(2));
    expect(removeCalls()[0]).toMatchObject({ acknowledgedUnscanned: false });
    expect(removeCalls()[1]).toMatchObject({ acknowledgedUnscanned: true });
  });

  it('a loss confirm answered with needs-scan-confirm: the unscanned button sends the acknowledged loss and acknowledgedUnscanned', async () => {
    const loss = { modified: 1, untracked: 2, unreachableCommits: false };
    answer(preview(), { kind: 'needs-confirm', loss }, { kind: 'needs-scan-confirm' }, { kind: 'removed', deletedProjectIds: [] });
    open();
    fireEvent.click(await confirm());
    fireEvent.click(await screen.findByTestId(ID.removeForce));
    fireEvent.click(await screen.findByTestId(ID.unscannedConfirm));
    await waitFor(() => expect(removeCalls()).toHaveLength(3));
    expect(removeCalls()[2]).toMatchObject({ acknowledgedLoss: loss, acknowledgedUnscanned: true });
  });

  it('after Remove without checking, the loss step also sends acknowledgedUnscanned', async () => {
    const loss = { modified: 1, untracked: 0, unreachableCommits: false };
    answer(preview({ scanComplete: false }), { kind: 'needs-confirm', loss }, { kind: 'removed', deletedProjectIds: [] });
    open();
    fireEvent.click(await screen.findByTestId(ID.unscannedConfirm));
    fireEvent.click(await screen.findByTestId(ID.removeForce));
    await waitFor(() => expect(removeCalls()).toHaveLength(2));
    expect(removeCalls()[1]).toMatchObject({ acknowledgedLoss: loss, acknowledgedUnscanned: true });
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
