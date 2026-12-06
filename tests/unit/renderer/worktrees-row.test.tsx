// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SizeSnapshot, WorktreeEntry } from '@shared/worktree-types';
import { WORKTREES_COPY as C, WORKTREES_TESTIDS as ID } from '@renderer/worktrees-copy';
import { WorktreeSizeCell } from '@renderer/components/git/WorktreeSizeCell';
import { WorktreeRow } from '@renderer/components/git/WorktreeRow';
import type { SizeView } from '@renderer/worktree-total';

afterEach(cleanup);
const NOW = 1_800_000_000_000;
const snap = (bytes: number, over: Partial<SizeSnapshot> = {}): SizeSnapshot => ({ bytes, approximate: false, partial: false, countedAt: NOW - 3 * 60_000, ...over });
const view = (over: Partial<SizeView> = {}): SizeView => ({ snapshot: null, counting: false, failed: false, ...over });
const entry = (over: Partial<WorktreeEntry> = {}): WorktreeEntry => ({
  path: '/repo/.worktrees/feat-x', name: 'feat-x', head: 'abcdef1234567', branch: 'feature/x', isMain: false, isCurrent: false,
  isBare: false, locked: null, missing: false, busy: false, hasNestedWorktree: false, size: null, ...over,
});

describe('WorktreeSizeCell', () => {
  const cell = (v: SizeView, over: { windows?: boolean; onRetry?: () => void } = {}) =>
    render(<WorktreeSizeCell view={v} now={NOW} windows={over.windows ?? false} onRetry={over.onRetry ?? (() => {})} />);

  it('is right-aligned with tabular numbers', () => {
    cell(view({ snapshot: snap(812_000_000) }));
    const el = screen.getByTestId(ID.size);
    expect(el.className).toContain('text-right');
    expect(el.className).toContain('tabular-nums');
  });
  it('says Calculating while counting with nothing saved', () => {
    cell(view({ counting: true }));
    expect(screen.getByTestId(ID.size).textContent).toBe(C.calculating);
  });
  it('shows the figure, its age and the exact bytes in the tooltip', () => {
    cell(view({ snapshot: snap(812_000_000) }));
    const el = screen.getByTestId(ID.size);
    expect(el.textContent).toContain('812 MB');
    expect(el.textContent).toContain('3 min ago');
    expect(el.getAttribute('title')).toContain(C.bytesTip(812_000_000));
  });
  it('keeps the saved figure and its age while recounting', () => {
    cell(view({ snapshot: snap(2_400_000_000), counting: true }));
    const el = screen.getByTestId(ID.size);
    expect(el.textContent).toContain('2.4 GB');
    expect(el.textContent).toContain('3 min ago');
    expect(el.getAttribute('aria-busy')).toBe('true');
  });
  it('partial reads "at least" with its tooltip and a working Retry', () => {
    const onRetry = vi.fn();
    cell(view({ snapshot: snap(5_000, { partial: true }) }), { onRetry });
    const el = screen.getByTestId(ID.size);
    expect(el.textContent).toContain(C.atLeast('5 KB'));
    expect(el.getAttribute('title')).toContain(C.partialTip);
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it('failed says Size unavailable with Retry, even with an older figure', () => {
    const onRetry = vi.fn();
    cell(view({ failed: true, snapshot: snap(1) }), { onRetry });
    expect(screen.getByTestId(ID.size).textContent).toContain(C.unavailable);
    fireEvent.click(screen.getByTestId(ID.retry));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it('a normal figure has no Retry', () => {
    cell(view({ snapshot: snap(10) }));
    expect(screen.queryByTestId(ID.retry)).toBeNull();
  });
  it('approximate adds its tooltip, and Windows adds the file-size note', () => {
    cell(view({ snapshot: snap(10, { approximate: true }) }));
    expect(screen.getByTestId(ID.size).getAttribute('title')).toContain(C.approximateTip);
    expect(screen.getByTestId(ID.size).getAttribute('title')).not.toContain(C.windowsTip);
    cleanup();
    cell(view({ snapshot: snap(10, { approximate: true }) }), { windows: true });
    expect(screen.getByTestId(ID.size).getAttribute('title')).toContain(C.windowsTip);
  });
  it('Windows alone adds no file-size note to an exact figure', () => {
    cell(view({ snapshot: snap(10) }), { windows: true });
    expect(screen.getByTestId(ID.size).getAttribute('title')).not.toContain(C.windowsTip);
  });
  it('the notes are reachable by keyboard: a focusable size carries them as text too', () => {
    cell(view({ snapshot: snap(1500, { approximate: true, partial: true }) }), { windows: true });
    const el = screen.getByTestId(ID.size);
    expect(el.getAttribute('tabindex')).toBe('0');
    const text = el.textContent ?? '';
    for (const note of [C.bytesTip(1500), C.partialTip, C.approximateTip, C.windowsTip]) expect(text).toContain(note);
  });
  it('an exact figure has no approximate tooltip', () => {
    cell(view({ snapshot: snap(10) }));
    expect(screen.getByTestId(ID.size).getAttribute('title')).not.toContain(C.approximateTip);
  });
});

describe('WorktreeRow', () => {
  const row = (e: WorktreeEntry, v: SizeView = view({ snapshot: snap(1000) }), fns: { onOpen?: () => void; onRemove?: () => void } = {}) =>
    render(<WorktreeRow entry={e} size={v} now={NOW} windows={false} onRetry={() => {}} onOpen={fns.onOpen ?? (() => {})} onRemove={fns.onRemove ?? (() => {})} />);

  it('shows the folder name with the full path as its tooltip, and the branch', () => {
    row(entry());
    const r = screen.getByTestId(ID.row);
    expect(within(r).getByText('feat-x').getAttribute('title')).toBe('/repo/.worktrees/feat-x');
    expect(r.textContent).toContain('feature/x');
    expect(r.getAttribute('data-path')).toBe('/repo/.worktrees/feat-x');
  });
  it('the full path is reachable by keyboard, not only by hover', () => {
    row(entry());
    const name = screen.getByText('feat-x', { selector: '[title]' });
    expect(name.getAttribute('tabindex')).toBe('0');
    expect(name.textContent).toContain('/repo/.worktrees/feat-x');
  });
  it('shows a detached head with its short hash', () => {
    row(entry({ branch: null }));
    expect(screen.getByTestId(ID.row).textContent).toContain(C.detached('abcdef1'));
  });
  it('shows badges as text: main, locked, current', () => {
    row(entry({ isMain: true, isCurrent: true, locked: { reason: null } }));
    const text = screen.getByTestId(ID.row).textContent ?? '';
    expect(text).toContain(C.badge.main);
    expect(text).toContain(C.badge.locked);
    expect(text).toContain(C.badge.current);
    expect(text).not.toContain(C.badge.missing);
  });
  it('a missing worktree has the badge, no size and a marked state', () => {
    row(entry({ missing: true }));
    const r = screen.getByTestId(ID.row);
    expect(r.textContent).toContain(C.badge.missing);
    expect(r.getAttribute('data-state')).toBe('missing');
    expect(within(r).queryByTestId(ID.size)).toBeNull();
  });
  it('a bare worktree has the badge and no size', () => {
    row(entry({ isBare: true, branch: null }));
    const r = screen.getByTestId(ID.row);
    expect(r.textContent).toContain(C.badge.bare);
    expect(r.getAttribute('data-state')).toBe('bare');
    expect(within(r).queryByTestId(ID.size)).toBeNull();
  });
  it('a normal row has a size cell', () => {
    row(entry());
    expect(screen.getByTestId(ID.row).getAttribute('data-state')).toBe('ok');
    expect(screen.getByTestId(ID.size)).toBeTruthy();
  });
});

describe('WorktreeRow actions', () => {
  const removeBtn = () => screen.getByTestId(ID.remove) as HTMLButtonElement;
  const openBtn = () => screen.getByTestId(ID.open) as HTMLButtonElement;
  const row = (e: WorktreeEntry, fns: { onOpen?: () => void; onRemove?: () => void } = {}) =>
    render(<WorktreeRow entry={e} size={view({ snapshot: snap(1) })} now={NOW} windows={false} onRetry={() => {}} onOpen={fns.onOpen ?? (() => {})} onRemove={fns.onRemove ?? (() => {})} />);

  it('has named Open and Remove buttons that call back', () => {
    const onOpen = vi.fn(); const onRemove = vi.fn();
    row(entry(), { onOpen, onRemove });
    expect(openBtn().textContent).toBe(C.open);
    expect(removeBtn().textContent).toBe(C.remove);
    fireEvent.click(openBtn()); fireEvent.click(removeBtn());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(removeBtn().getAttribute('aria-disabled')).toBeNull();
  });

  it.each([
    ['main', { isMain: true }, C.mainTip],
    ['locked', { locked: { reason: 'r' } }, C.lockedTip],
    ['current', { isCurrent: true }, C.currentTip],
    ['busy', { busy: true }, C.busyTip],
  ] as const)('Remove is disabled for %s with its exact tooltip and does nothing', (_n, over, tip) => {
    const onRemove = vi.fn();
    row(entry(over as Partial<WorktreeEntry>), { onRemove });
    expect(removeBtn().getAttribute('aria-disabled')).toBe('true');
    expect(removeBtn().getAttribute('title')).toBe(tip);
    fireEvent.click(removeBtn());
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('a missing worktree can still be removed', () => {
    const onRemove = vi.fn();
    row(entry({ missing: true }), { onRemove });
    expect(removeBtn().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(removeBtn());
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('Remove keeps the first reason when several apply', () => {
    row(entry({ isMain: true, locked: { reason: null }, busy: true }));
    expect(removeBtn().getAttribute('title')).toBe(C.mainTip);
  });

  it.each([
    ['missing', { missing: true }, C.missingTip],
    ['current', { isCurrent: true }, C.currentTip],
  ] as const)('Open is disabled for %s with its tooltip and does nothing', (_n, over, tip) => {
    const onOpen = vi.fn();
    row(entry(over as Partial<WorktreeEntry>), { onOpen });
    expect(openBtn().getAttribute('aria-disabled')).toBe('true');
    expect(openBtn().getAttribute('title')).toBe(tip);
    fireEvent.click(openBtn());
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a bare row renders no Open or Remove action', () => {
    row(entry({ isBare: true, branch: null }));
    expect(screen.queryByTestId(ID.open)).toBeNull();
    expect(screen.queryByTestId(ID.remove)).toBeNull();
  });

  it('Remove is disabled with the nested tip when another worktree is inside', () => {
    const onRemove = vi.fn();
    row(entry({ hasNestedWorktree: true }), { onRemove });
    expect(removeBtn().getAttribute('aria-disabled')).toBe('true');
    expect(removeBtn().getAttribute('title')).toBe(C.nestedTip);
    fireEvent.click(removeBtn());
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('nested comes after main, locked, current and busy in precedence', () => {
    row(entry({ hasNestedWorktree: true, busy: true }));
    expect(removeBtn().getAttribute('title')).toBe(C.busyTip);
  });

  it('Open stays enabled for a nested worktree', () => {
    row(entry({ hasNestedWorktree: true }));
    expect(openBtn().getAttribute('aria-disabled')).toBeNull();
  });

  it('Open stays enabled for main, locked and busy worktrees', () => {
    row(entry({ isMain: true, locked: { reason: null }, busy: true }));
    expect(openBtn().getAttribute('aria-disabled')).toBeNull();
  });
});
