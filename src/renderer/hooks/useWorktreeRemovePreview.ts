import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { WORKTREES_COPY as COPY } from '@renderer/worktrees-copy';
import type { LossSummary, RemovePreview } from '@shared/worktree-types';

/**
 * Where the remove dialog is: reading the preview (which also scans for nested repositories),
 * confirming, confirming that the scan did not finish, confirming a loss, or unable to read the preview.
 */
export type RemoveStep =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: RemovePreview }
  | { kind: 'unscanned'; preview: RemovePreview }
  | { kind: 'loss'; loss: LossSummary }
  | { kind: 'failed' };

type Preview = RemovePreview | 'stale' | 'failed';

async function loadPreview(projectId: number, path: string, ticket: string): Promise<Preview> {
  try {
    const result = await api.invoke('git:worktrees-remove-preview', { projectId, path, ticket });
    return 'projects' in result ? result : 'stale';
  } catch {
    return 'failed';
  }
}

const readyStep = (preview: RemovePreview): RemoveStep => ({ kind: preview.scanComplete || preview.nested.length > 0 ? 'ready' : 'unscanned', preview });

/**
 * Reads the remove preview of the worktree at `path` once, under `ticket` (which is cancelled when the
 * dialog goes away, and an answer arriving after that is never applied). The step becomes `ready` or,
 * when the nested-repository scan did not finish and nothing nested was found, `unscanned`; a rejected
 * read becomes `failed` and leaves the list alone; a `stale` answer toasts and calls `onStale`.
 * `previewRef` holds the last preview read.
 */
export function useWorktreeRemovePreview(projectId: number, path: string, ticket: string, onStale: () => void): {
  step: RemoveStep;
  setStep: Dispatch<SetStateAction<RemoveStep>>;
  previewRef: MutableRefObject<RemovePreview | null>;
} {
  const [step, setStep] = useState<RemoveStep>({ kind: 'loading' });
  const previewRef = useRef<RemovePreview | null>(null);
  const staleRef = useRef(onStale);
  staleRef.current = onStale;

  useEffect(() => {
    let live = true;
    void loadPreview(projectId, path, ticket).then((preview) => {
      if (!live) return;
      if (preview === 'failed') { setStep({ kind: 'failed' }); return; }
      if (preview === 'stale') { toast(COPY.stale, { kind: 'warning' }); staleRef.current(); return; }
      previewRef.current = preview;
      setStep(readyStep(preview));
    });
    return () => {
      live = false;
      void (async () => { try { await api.invoke('git:worktrees-size-cancel', { ticket }); } catch { /* nothing to cancel */ } })();
    };
  }, [projectId, path, ticket]);

  return { step, setStep, previewRef };
}
