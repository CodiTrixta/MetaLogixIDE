// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchOption, CreateResult } from '@shared/worktree-types';
import { WORKTREES_COPY as C, WORKTREES_TESTIDS as ID } from '@renderer/worktrees-copy';
import type { OkList } from '@renderer/hooks/useWorktrees';

const invoke = vi.fn();
const toast = vi.fn();
vi.mock('@renderer/api', () => ({ api: { invoke: (...a: unknown[]) => invoke(...a), on: () => () => {} } }));
vi.mock('@renderer/hooks/useToasts', () => ({ toast: (...a: unknown[]) => toast(...a), useToasts: () => ({ toasts: [], dismiss: vi.fn() }) }));
vi.mock('@shared/branch-name', () => ({
  validateBranchName: (n: string) => (n.trim() === '' ? { ok: false, reason: 'empty' } : n.includes(' ') ? { ok: false, reason: 'bad-char' } : { ok: true }),
}));

import { CreateWorktreeDialog } from '@renderer/components/git/CreateWorktreeDialog';

const LIST: OkList = {
  kind: 'ok', worktrees: [], shared: { path: '/repo/.git', size: null }, defaultParent: '/repo/.worktrees', hasCommits: true, head: { branch: 'main', sha: 'abcdef1234567' },
};
const BRANCHES: BranchOption[] = [
  { name: 'main', checkedOutAt: '/repo' }, { name: 'free-a', checkedOutAt: null }, { name: 'feature/b', checkedOutAt: null }, { name: 'busy', checkedOutAt: '/x' },
];
const createCalls = () => invoke.mock.calls.filter((c) => c[0] === 'git:worktrees-create').map((c) => c[1]);

function route(create: unknown = { kind: 'created', path: '/repo/.worktrees/x' }, branches: BranchOption[] = BRANCHES, open: unknown = { kind: 'opened', project: { id: 9 }, created: true }) {
  invoke.mockImplementation((channel: string) => {
    if (channel === 'git:worktrees-branches') return Promise.resolve({ branches });
    if (channel === 'git:worktrees-create') return Promise.resolve(create);
    if (channel === 'git:worktrees-open') return Promise.resolve(open);
    return Promise.resolve({});
  });
}
function open(list: OkList = LIST) {
  const fns = { onClose: vi.fn(), onCreated: vi.fn(), onOpenProject: vi.fn() };
  render(<CreateWorktreeDialog projectId={3} list={list} {...fns} />);
  return fns;
}
const input = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(input(id), { target: { value } });
const submit = () => fireEvent.click(screen.getByTestId(ID.createSubmit));

beforeEach(() => { invoke.mockReset(); toast.mockReset(); route(); });
afterEach(cleanup);

describe('CreateWorktreeDialog', () => {
  it('is a labelled modal in New branch mode with the base hint', async () => {
    open();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: C.createTitle })).toBeTruthy();
    expect(input(ID.modeNew).checked).toBe(true);
    expect(dialog.textContent).toContain(C.baseHint('main'));
    expect(screen.getByLabelText(C.branchLabel)).toBe(input(ID.branchInput));
    expect(screen.getByLabelText(C.folderLabel)).toBe(input(ID.folderInput));
  });

  it('shows the short sha as the base for a detached HEAD', () => {
    open({ ...LIST, head: { branch: null, sha: 'abcdef1234567' } });
    expect(screen.getByText(C.baseHint('abcdef1'))).toBeTruthy();
  });

  it('pre-fills the folder from the branch name until the folder is edited', () => {
    open();
    expect(input(ID.folderInput).value).toBe('');
    type(ID.branchInput, 'feature/x');
    expect(input(ID.folderInput).value).toBe('/repo/.worktrees/feature-x');
    type(ID.folderInput, '/elsewhere/mine');
    type(ID.branchInput, 'feature/y');
    expect(input(ID.folderInput).value).toBe('/elsewhere/mine');
  });

  it('an invalid name shows its reason inline and sends nothing', () => {
    open();
    type(ID.branchInput, 'bad name');
    expect(screen.getByTestId(ID.branchError).textContent).toBe(C.branchInvalid['bad-char']);
    expect(input(ID.branchInput).getAttribute('aria-invalid')).toBe('true');
    expect(input(ID.branchInput).getAttribute('aria-describedby')).toBe(screen.getByTestId(ID.branchError).id);
    submit();
    expect(createCalls()).toEqual([]);
  });

  it('submitting an empty name shows the empty reason and sends nothing', () => {
    open();
    expect(screen.queryByTestId(ID.branchError)).toBeNull();
    submit();
    expect(screen.getByTestId(ID.branchError).textContent).toBe(C.branchInvalid.empty);
    expect(createCalls()).toEqual([]);
  });

  it('creates a new branch at the folder, toasts, recounts and closes', async () => {
    const { onCreated, onClose, onOpenProject } = open();
    type(ID.branchInput, 'feature/x');
    submit();
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(createCalls()).toEqual([{ projectId: 3, branch: { mode: 'new', name: 'feature/x' }, path: '/repo/.worktrees/feature-x' }]);
    expect(toast).toHaveBeenCalledWith(C.created('x'), expect.objectContaining({ kind: 'success' }));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenProject).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some((c) => c[0] === 'git:worktrees-open')).toBe(false);
  });

  it('with Open as project ticked it opens the new worktree', async () => {
    const { onOpenProject, onCreated } = open();
    expect(input(ID.openAfter).checked).toBe(false);
    expect(screen.getByLabelText(C.openAfter)).toBe(input(ID.openAfter));
    fireEvent.click(input(ID.openAfter));
    type(ID.branchInput, 'x');
    submit();
    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith({ id: 9 }));
    expect(invoke).toHaveBeenCalledWith('git:worktrees-open', { projectId: 3, path: '/repo/.worktrees/x' });
    expect(onCreated).toHaveBeenCalled();
  });

  it.each([
    ['blocked', { kind: 'blocked', reason: 'missing' }, C.missingTip],
    ['stale', { kind: 'stale' }, C.stale],
  ] as const)('with Open as project ticked, a %s open result toasts and opens nothing', async (_n, result, text) => {
    route(undefined, BRANCHES, result);
    const { onOpenProject, onClose } = open();
    fireEvent.click(input(ID.openAfter));
    type(ID.branchInput, 'x');
    submit();
    await waitFor(() => expect(toast).toHaveBeenCalledWith(text, expect.objectContaining({ kind: 'warning' })));
    expect(onOpenProject).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it.each([
    ['path-invalid', C.createInvalid['path-invalid']],
    ['no-commits', C.createInvalid['no-commits']],
    ['branch-not-local', C.createInvalid['branch-not-local']],
    ['trailing', C.branchInvalid.trailing],
    ['at-brace', C.branchInvalid['at-brace']],
  ] as const)('an invalid reply %s shows its own text and stays open', async (reason, text) => {
    route({ kind: 'invalid', reason });
    const { onClose } = open();
    type(ID.branchInput, 'x');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Existing mode lists only branches not checked out elsewhere and uses the choice', async () => {
    open();
    fireEvent.click(input(ID.modeExisting));
    const select = (await screen.findByTestId(ID.branchSelect)) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['free-a', 'feature/b']);
    expect(screen.queryByTestId(ID.branchInput)).toBeNull();
    expect(input(ID.folderInput).value).toBe('/repo/.worktrees/free-a');
    fireEvent.change(select, { target: { value: 'feature/b' } });
    expect(input(ID.folderInput).value).toBe('/repo/.worktrees/feature-b');
    submit();
    await waitFor(() => expect(createCalls()).toHaveLength(1));
    expect(createCalls()[0]).toEqual({ projectId: 3, branch: { mode: 'existing', name: 'feature/b' }, path: '/repo/.worktrees/feature-b' });
  });

  it('Existing mode with no free branch says so and cannot submit', async () => {
    route(undefined, [{ name: 'main', checkedOutAt: '/repo' }]);
    open();
    fireEvent.click(input(ID.modeExisting));
    expect(await screen.findByText(C.noFreeBranches)).toBeTruthy();
    expect(screen.queryByTestId(ID.branchSelect)).toBeNull();
    submit();
    expect(createCalls()).toEqual([]);
  });

  it('Existing mode with a rejected branch list shows the no-free-branches text', async () => {
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-branches' ? Promise.reject(new Error('boom')) : Promise.resolve({}));
    open();
    fireEvent.click(input(ID.modeExisting));
    expect(await screen.findByText(C.noFreeBranches)).toBeTruthy();
    expect(screen.queryByTestId(ID.branchSelect)).toBeNull();
  });

  it('while creating, the form is disabled and cannot be sent twice', async () => {
    let finish: (v: CreateResult) => void = () => {};
    invoke.mockImplementation((channel: string) => channel === 'git:worktrees-create' ? new Promise((r) => { finish = r; }) : Promise.resolve({ branches: BRANCHES }));
    open();
    type(ID.branchInput, 'x');
    submit();
    const btn = screen.getByTestId(ID.createSubmit) as HTMLButtonElement;
    await waitFor(() => expect(btn.textContent).toBe(C.creating));
    expect(btn.disabled).toBe(true);
    expect(input(ID.branchInput).disabled).toBe(true);
    expect(input(ID.folderInput).disabled).toBe(true);
    expect(input(ID.modeExisting).disabled).toBe(true);
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');
    fireEvent.submit(screen.getByTestId(ID.createDialog).querySelector('form') as HTMLFormElement);
    expect(createCalls()).toHaveLength(1);
    finish({ kind: 'created', path: '/repo/.worktrees/x' });
  });

  it('a git error toasts git text, keeps the dialog open and re-enables the form', async () => {
    route({ kind: 'git-error', message: "'x' is already checked out" });
    const { onClose, onCreated } = open();
    type(ID.branchInput, 'x');
    submit();
    await waitFor(() => expect(toast).toHaveBeenCalledWith("'x' is already checked out", expect.objectContaining({ kind: 'error' })));
    expect(onClose).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect((screen.getByTestId(ID.createSubmit) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId(ID.createSubmit).textContent).toBe(C.create);
  });

  it('a timeout shows the timeout text and stays open', async () => {
    route({ kind: 'timeout' });
    const { onClose } = open();
    type(ID.branchInput, 'x');
    submit();
    await waitFor(() => expect(toast).toHaveBeenCalledWith(C.createTimeout, expect.objectContaining({ kind: 'error' })));
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['double-dot', C.branchInvalid['double-dot']],
    ['path-invalid', C.createInvalid['path-invalid']],
  ] as const)('an invalid answer from main (%s) shows its text inline', async (reason, text) => {
    route({ kind: 'invalid', reason });
    const { onClose } = open();
    type(ID.branchInput, 'x');
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Escape and Cancel close and send nothing', () => {
    const { onClose } = open();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: C.cancel }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(createCalls()).toEqual([]);
  });
});
