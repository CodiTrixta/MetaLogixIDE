import { useId, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '@renderer/hooks/useDialogFocus';
import { useWorktreeCreate } from '@renderer/hooks/useWorktreeCreate';
import { useWorktreeCreateForm } from '@renderer/hooks/useWorktreeCreateForm';
import type { OkList } from '@renderer/hooks/useWorktrees';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { Project } from '@shared/types';
import { ModalFrame } from '../ModalFrame';
import { CreateWorktreeFields } from './CreateWorktreeFields';

interface Props {
  readonly projectId: number;
  readonly list: OkList;
  readonly onClose: () => void;
  readonly onCreated: () => void;
  readonly onOpenProject: (project: Project) => unknown;
}

const BUTTON = 'min-h-11 px-4 rounded-lg text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

/**
 * The New worktree form: a new branch (named, checked with the shared validator before anything is
 * sent, started from the project's current branch or short sha) or an existing branch not checked
 * out elsewhere, plus the folder (pre-filled from the branch under `defaultParent` until edited)
 * and an Open as project option. While creating the form is disabled. A git error or timeout
 * toasts and leaves the dialog open; success toasts, calls `onCreated` (the caller recounts) and,
 * when ticked, opens the new worktree through `onOpenProject`.
 */
export function CreateWorktreeDialog({ projectId, list, onClose, onCreated, onOpenProject }: Props): React.JSX.Element {
  const form = useWorktreeCreateForm(projectId, list);
  const { pending, problem, submit } = useWorktreeCreate({ projectId, form, onClose, onCreated, onOpenProject });
  const panelRef = useRef<HTMLElement>(null);
  const trapFocus = useDialogFocus(panelRef);
  const ids = { title: useId(), error: useId() };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    trapFocus(event);
    if (event.key === 'Escape' && !pending) { event.stopPropagation(); onClose(); }
  };

  return createPortal(
    <ModalFrame testId={IDS.createDialog} tier="modal" motion="none" layerClassName="flex items-center justify-center p-4" onDismiss={pending ? undefined : onClose}>
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={ids.title} aria-busy={pending} tabIndex={-1} onKeyDown={onKeyDown}
        className="modal-sheet w-full min-w-0 max-w-md max-h-full overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-[--accent] p-5 text-base text-[--text]">
        <form onSubmit={(e) => { void submit(e); }} className="space-y-4">
          <h2 id={ids.title} className="font-semibold">{COPY.createTitle}</h2>
          <CreateWorktreeFields form={form} pending={pending} titleId={ids.title} errorId={ids.error} />
          {problem && <p role="alert" className="text-[--danger] break-words">{problem}</p>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} className={`${BUTTON} bg-[--panel-strong]`}>{COPY.cancel}</button>
            <button type="submit" data-testid={IDS.createSubmit} disabled={pending || form.noFree} className={`${BUTTON} bg-[color:var(--accent)] text-[--accent-text]`}>
              {pending ? COPY.creating : COPY.create}
            </button>
          </div>
        </form>
      </section>
    </ModalFrame>,
    document.body,
  );
}
