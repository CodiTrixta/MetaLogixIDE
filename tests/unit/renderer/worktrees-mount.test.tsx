// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORKTREES_TESTIDS as ID } from '@renderer/worktrees-copy';

const invoke = vi.fn((channel: string) => channel === 'git:panel-status'
  ? Promise.resolve({ isRepo: true, branch: 'main', ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [] })
  : Promise.resolve({}));
vi.mock('@renderer/api', () => ({ api: { invoke: (c: string) => invoke(c), on: () => () => {} } }));
vi.mock('@renderer/hooks/useToasts', () => ({ toast: vi.fn(), useToasts: () => ({ toasts: [], dismiss: vi.fn() }) }));

import { GitPanel } from '@renderer/components/GitPanel';

afterEach(() => { cleanup(); invoke.mockClear(); localStorage.clear(); });

describe('GitPanel mounts the Worktrees section', () => {
  it('shows it collapsed, without listing anything, when the app passes onOpenProject', async () => {
    render(<GitPanel projectId={1} onOpenProject={() => {}} />);
    const toggle = await screen.findByTestId(ID.toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(invoke.mock.calls.some((c) => c[0] === 'git:worktrees-list')).toBe(false);
  });
  it('shows nothing of it for a non-repository', async () => {
    invoke.mockImplementationOnce(() => Promise.resolve({ isRepo: false }));
    render(<GitPanel projectId={1} onOpenProject={() => {}} />);
    await screen.findByText('Not a git repository.');
    expect(screen.queryByTestId(ID.section)).toBeNull();
  });
});
