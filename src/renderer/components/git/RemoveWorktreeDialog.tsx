import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { useDialogFocus } from '@renderer/hooks/useDialogFocus';
import { formatSize } from '@renderer/format-size';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { LossSummary, RemovePreview, WorktreeEntry } from '@shared/worktree-types';
import { ModalFrame } from '../ModalFrame';
import { blockTip } from './WorktreeRow';

interface Props {
  readonly projectId: number;
  readonly entry: WorktreeEntry;
  readonly sizeBytes: number | null;
  readonly onClose: () => void;
  readonly onFinished: (recount: boolean) => void;
}

type Step = { kind: 'loading' } | { kind: 'ready'; preview: RemovePreview } | { kind: 'loss'; loss: LossSummary };

const BUTTON = 'min-h-11 px-4 rounded-lg text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

function LossStep({ loss }: { loss: LossSummary }): React.JSX.Element {
  return (
    <div data-testid={IDS.lossStep} className="space-y-2 text-[--danger]">
      {loss.modified + loss.untracked > 0 && <p>{COPY.lossFiles(loss.modified, loss.untracked)}</p>}
      {loss.unreachableCommits && <p>{COPY.lossUnreachable}</p>}
    </div>
  );
}

/**
 * Confirmation to remove one worktree. It first previews the folder (with its size, or a missing
 * note) and the metaIDE projects that go with it. Confirming sends `acknowledgeLoss:false`; if git
 * would lose work the dialog moves to a second step naming the loss, and only that step's button
 * sends `acknowledgeLoss:true`. A shell that started meanwhile is explained in place; a stale entry
 * or git error toasts, asks for a refresh (`onFinished(false)`) and closes. A removal reports
 * `onFinished(true)` so every size is recounted. Esc, Cancel and the scrim send nothing.
 */
export function RemoveWorktreeDialog({ projectId, entry, sizeBytes, onClose, onFinished }: Props): React.JSX.Element {
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [pending, setPending] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const trapFocus = useDialogFocus(panelRef);
  const titleId = useId();
  const handlers = useRef({ onClose, onFinished });
  handlers.current = { onClose, onFinished };

  useEffect(() => {
    let live = true;
    void (async () => {
      let result: RemovePreview | { kind: 'stale' } | undefined;
      try { result = await api.invoke('git:worktrees-remove-preview', { projectId, path: entry.path }); } catch { result = undefined; }
      if (!live) return;
      if (result && 'projects' in result) { setStep({ kind: 'ready', preview: result }); return; }
      toast(COPY.stale, { kind: 'warning' });
      handlers.current.onFinished(false);
      handlers.current.onClose();
    })();
    return () => { live = false; };
  }, [projectId, entry.path]);

  async function remove(acknowledgeLoss: boolean): Promise<void> {
    setPending(true);
    setBlocked(null);
    try {
      const r = await api.invoke('git:worktrees-remove', { projectId, path: entry.path, acknowledgeLoss });
      if (r.kind === 'removed') { toast(COPY.removed(entry.name), { kind: 'success' }); onFinished(true); onClose(); return; }
      if (r.kind === 'needs-confirm') setStep({ kind: 'loss', loss: r.loss });
      else if (r.kind === 'blocked') setBlocked(r.reason === 'busy' ? COPY.blockedBusyNow : blockTip(r.reason));
      else {
        toast(r.kind === 'stale' ? COPY.stale : r.message, { kind: r.kind === 'stale' ? 'warning' : 'error' });
        onFinished(false);
        onClose();
        return;
      }
    } catch (e) {
      toast(String(e).replace(/^Error:\s*/, ''), { kind: 'error' });
    }
    setPending(false);
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    trapFocus(event);
    if (event.key === 'Escape' && !pending) { event.stopPropagation(); onClose(); }
  };
  const loss = step.kind === 'loss' ? step.loss : null;
  const preview = step.kind === 'ready' ? step.preview : null;
  const folder = entry.path;
  const body = preview?.missing || entry.missing ? COPY.missingBody(folder) : COPY.removeBody(folder, sizeBytes == null ? COPY.sizeNotKnown : formatSize(sizeBytes));

  return createPortal(
    <ModalFrame testId={IDS.removeDialog} tier="modal" motion="none" layerClassName="flex items-center justify-center p-4" onDismiss={pending ? undefined : onClose}>
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={pending} tabIndex={-1} onKeyDown={onKeyDown}
        className="modal-sheet w-full min-w-0 max-w-md max-h-full overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-[--accent] p-5 space-y-4 text-base text-[--text]">
        <h2 id={titleId} className="font-semibold">{loss ? COPY.lossTitle : COPY.removeTitle}</h2>
        {loss ? <LossStep loss={loss} /> : step.kind === 'ready' && <p className="break-words">{body}</p>}
        {preview && !loss && preview.projects.length > 0 && (
          <div data-testid={IDS.removeProjects} className="space-y-1 text-[--danger]">
            <p>{COPY.projectsWarning}</p>
            <ul className="list-disc pl-5">{preview.projects.map((p) => <li key={p.id} title={p.path} className="break-words">{p.name}</li>)}</ul>
          </div>
        )}
        {blocked && <p role="alert" className="text-[--danger]">{blocked}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button type="button" onClick={onClose} disabled={pending} className={`${BUTTON} bg-[--panel-strong]`}>{COPY.cancel}</button>
          {step.kind === 'ready' && <button type="button" data-testid={IDS.removeConfirm} onClick={() => void remove(false)} disabled={pending} className={`${BUTTON} text-[--danger]`}>{COPY.confirm}</button>}
          {loss && <button type="button" data-testid={IDS.removeForce} onClick={() => void remove(true)} disabled={pending} className={`${BUTTON} text-[--danger]`}>
            {loss.modified + loss.untracked > 0 ? COPY.forceConfirm : COPY.unreachableConfirm}
          </button>}
        </div>
      </section>
    </ModalFrame>,
    document.body,
  );
}
