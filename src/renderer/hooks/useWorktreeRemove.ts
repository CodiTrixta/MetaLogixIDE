import { useRef, useState } from 'react';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { blockTip } from '@renderer/components/git/worktree-block';
import { WORKTREES_COPY as COPY } from '@renderer/worktrees-copy';
import type { LossSummary, RemovePreview, RemoveResult, WorktreeEntry } from '@shared/worktree-types';
import { useWorktreeRemovePreview, type RemoveStep } from './useWorktreeRemovePreview';

interface Options {
  readonly projectId: number;
  readonly entry: WorktreeEntry;
  readonly onClose: () => void;
  readonly onFinished: (recount: boolean) => void;
}

const messageOf = (e: unknown): string => String(e).replace(/^Error:\s*/, '');

const unscannedStep = (preview: RemovePreview | null): RemoveStep => (preview ? { kind: 'unscanned', preview } : { kind: 'failed' });

let ticketCounter = 0;
const newTicket = (): string => `wt-remove-${Date.now().toString(36)}-${(ticketCounter += 1)}`;

type Stay = { step: RemoveStep } | { blocked: string };

function stayOf(r: RemoveResult, preview: RemovePreview | null): Stay | null {
  if (r.kind === 'needs-confirm') return { step: { kind: 'loss', loss: r.loss } };
  if (r.kind === 'needs-scan-confirm') return { step: unscannedStep(preview) };
  if (r.kind === 'blocked') return { blocked: r.reason === 'busy' ? COPY.blockedBusyNow : blockTip(r.reason) };
  return null;
}

function toastEnd(r: RemoveResult, name: string): boolean {
  if (r.kind === 'removed') { toast(COPY.removed(name), { kind: 'success' }); return true; }
  if (r.kind === 'stale') toast(COPY.stale, { kind: 'warning' });
  else if (r.kind === 'git-error') toast(r.message, { kind: 'error' });
  return false;
}

/**
 * The remove dialog's flow for one worktree. It reads the preview once (a rejected read becomes the
 * `failed` step and leaves the list alone; only a `stale` answer toasts and asks for a refresh).
 * `remove(null, false)` is the first confirm; `remove(loss, false)` the loss step's confirm, which
 * sends the exact loss that step showed; `remove(null, true)` is the unscanned step's confirm (it re-sends the last loss the user acknowledged, so a loss confirm answered with `needs-scan-confirm` does not lose it), shown
 * when the nested-repository scan did not finish or main answers `needs-scan-confirm`, and once
 * pressed every later request in the same dialog also sends `acknowledgedUnscanned: true`. A
 * `needs-confirm` answer (also from the loss step, when the loss grew) shows the loss step with the
 * new numbers. One ticket per dialog covers the preview scan and is cancelled when the dialog goes away, and a preview still pending then is never applied. A shell that
 * started meanwhile or a nested folder is explained in `blocked`; stale or a git error toasts,
 * reports `onFinished(false)` and closes; a removal reports `onFinished(true)` and closes.
 */
export function useWorktreeRemove({ projectId, entry, onClose, onFinished }: Options): {
  step: RemoveStep;
  pending: boolean;
  blocked: string | null;
  remove: (acknowledgedLoss: LossSummary | null, acknowledgedUnscanned: boolean) => Promise<void>;
} {
  const [pending, setPending] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [ticket] = useState(newTicket);
  const unscannedAck = useRef(false);
  const lossAck = useRef<LossSummary | null>(null);
  const handlers = useRef({ onClose, onFinished });
  handlers.current = { onClose, onFinished };
  const finish = (recount: boolean): void => { handlers.current.onFinished(recount); handlers.current.onClose(); };
  const { step, setStep, previewRef } = useWorktreeRemovePreview(projectId, entry.path, ticket, () => finish(false));

  function applyReply(r: RemoveResult): boolean {
    const stay = stayOf(r, previewRef.current);
    if (!stay) { finish(toastEnd(r, entry.name)); return true; }
    if ('step' in stay) setStep(stay.step); else setBlocked(stay.blocked);
    return false;
  }

  async function remove(acknowledgedLoss: LossSummary | null, acknowledgedUnscanned: boolean): Promise<void> {
    setPending(true);
    setBlocked(null);
    unscannedAck.current ||= acknowledgedUnscanned;
    lossAck.current = acknowledgedLoss ?? lossAck.current;
    try {
      if (applyReply(await api.invoke('git:worktrees-remove', { projectId, path: entry.path, acknowledgedLoss: lossAck.current, acknowledgedUnscanned: unscannedAck.current }))) return;
    } catch (e) {
      toast(messageOf(e), { kind: 'error' });
    }
    setPending(false);
  }

  return { step, pending, blocked, remove };
}
