import { useId, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '@renderer/hooks/useDialogFocus';
import { useWorktreeRemove } from '@renderer/hooks/useWorktreeRemove';
import type { RemoveStep } from '@renderer/hooks/useWorktreeRemovePreview';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { LossSummary, WorktreeEntry } from '@shared/worktree-types';
import { ModalFrame } from '../ModalFrame';
import { lossConfirmLabel, RemoveWorktreeBody } from './RemoveWorktreeBody';

interface Props {
  readonly projectId: number;
  readonly entry: WorktreeEntry;
  readonly sizeBytes: number | null;
  readonly onClose: () => void;
  readonly onFinished: (recount: boolean) => void;
}

const BUTTON = 'min-h-11 px-4 rounded-lg text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

const TITLES: Record<RemoveStep['kind'], string> = {
  loading: COPY.removeTitle, ready: COPY.removeTitle, failed: COPY.removeTitle, loss: COPY.lossTitle, unscanned: COPY.unscannedTitle,
};
const titleOf = (step: RemoveStep): string => TITLES[step.kind];

function ConfirmButtons({ step, pending, remove }: { step: RemoveStep; pending: boolean; remove: (loss: LossSummary | null, unscanned: boolean) => void }): React.JSX.Element | null {
  if (step.kind === 'ready' && step.preview.nested.length === 0) {
    return <button type="button" data-testid={IDS.removeConfirm} onClick={() => remove(null, false)} disabled={pending} className={`${BUTTON} text-[--danger]`}>{COPY.confirm}</button>;
  }
  if (step.kind === 'unscanned') {
    return <button type="button" data-testid={IDS.unscannedConfirm} onClick={() => remove(null, true)} disabled={pending} className={`${BUTTON} text-[--danger]`}>{COPY.unscannedConfirm}</button>;
  }
  if (step.kind === 'loss') {
    return <button type="button" data-testid={IDS.removeForce} onClick={() => remove(step.loss, false)} disabled={pending} className={`${BUTTON} text-[--danger]`}>{lossConfirmLabel(step.loss)}</button>;
  }
  return null;
}

/**
 * Confirmation to remove one worktree. It first previews the folder (with its size, or a missing
 * note) and the metaIDE projects that go with it. Confirming sends no acknowledged loss; if git
 * would lose work the dialog moves to a second step naming the loss, and only that step's button
 * sends that exact loss back. When the scan for nested repositories did not finish, a separate
 * step warns of it and only its button sends `acknowledgedUnscanned`. A folder with a nested worktree or repository lists it and offers no
 * confirm; a preview that could not be read says so. `sizeBytes` is null while the size is not
 * known. A shell that started meanwhile is explained in place; a stale entry or git error toasts,
 * asks for a refresh (`onFinished(false)`) and closes. While a confirm runs (main checks the folder again, then git deletes it; the renderer cannot tell the phases apart) the removing text shows and the buttons are unavailable; the preview's pending read shows the scanning text. A removal reports `onFinished(true)` so every
 * size is recounted. Esc, Cancel and the scrim send nothing.
 */
export function RemoveWorktreeDialog({ projectId, entry, sizeBytes, onClose, onFinished }: Props): React.JSX.Element {
  const { step, pending, blocked, remove } = useWorktreeRemove({ projectId, entry, onClose, onFinished });
  const panelRef = useRef<HTMLElement>(null);
  const trapFocus = useDialogFocus(panelRef);
  const titleId = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    trapFocus(event);
    if (event.key === 'Escape' && !pending) { event.stopPropagation(); onClose(); }
  };

  return createPortal(
    <ModalFrame testId={IDS.removeDialog} tier="modal" motion="none" layerClassName="flex items-center justify-center p-4" onDismiss={pending ? undefined : onClose}>
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={pending} tabIndex={-1} onKeyDown={onKeyDown}
        className="modal-sheet w-full min-w-0 max-w-md max-h-full overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-[--accent] p-5 space-y-4 text-base text-[--text]">
        <h2 id={titleId} className="font-semibold">{titleOf(step)}</h2>
        <RemoveWorktreeBody step={step} entry={entry} sizeBytes={sizeBytes} />
        {pending && step.kind !== 'loading' && <p role="status" className="text-[--text-muted]">{COPY.removing}</p>}
        {blocked && <p role="alert" className="text-[--danger]">{blocked}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button type="button" onClick={onClose} disabled={pending} className={`${BUTTON} bg-[--panel-strong]`}>{COPY.cancel}</button>
          <ConfirmButtons step={step} pending={pending} remove={(loss, unscanned) => void remove(loss, unscanned)} />
        </div>
      </section>
    </ModalFrame>,
    document.body,
  );
}
