import { formatSize } from '@renderer/format-size';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { RemoveStep } from '@renderer/hooks/useWorktreeRemovePreview';
import type { LossSummary, RemovePreview, WorktreeEntry } from '@shared/worktree-types';

interface Props {
  readonly step: RemoveStep;
  readonly entry: WorktreeEntry;
  readonly sizeBytes: number | null;
}

const lossHasFiles = (loss: LossSummary): boolean => loss.modified + loss.untracked > 0;

/** Label of the loss step's confirm button: files lost, or only commits that no branch reaches. */
export const lossConfirmLabel = (loss: LossSummary): string => (lossHasFiles(loss) ? COPY.forceConfirm : COPY.unreachableConfirm);

function LossStep({ loss }: { loss: LossSummary }): React.JSX.Element {
  return (
    <div data-testid={IDS.lossStep} className="space-y-2 text-[--danger]">
      {lossHasFiles(loss) && <p>{COPY.lossFiles(loss.modified, loss.untracked)}</p>}
      {loss.unreachableCommits && <p>{COPY.lossUnreachable}</p>}
    </div>
  );
}

function NestedList({ paths }: { paths: string[] }): React.JSX.Element {
  return (
    <div className="space-y-1 text-[--danger]">
      <p>{COPY.nestedTip}</p>
      <ul className="list-disc pl-5">{paths.map((p) => <li key={p} className="break-all font-mono text-sm">{p}</li>)}</ul>
    </div>
  );
}

function Projects({ projects }: { projects: RemovePreview['projects'] }): React.JSX.Element | null {
  if (projects.length === 0) return null;
  return (
    <div data-testid={IDS.removeProjects} className="space-y-1 text-[--danger]">
      <p>{COPY.projectsWarning}</p>
      <ul className="list-disc pl-5">{projects.map((p) => <li key={p.id} title={p.path} className="break-words">{p.name}</li>)}</ul>
    </div>
  );
}

function Ready({ preview, entry, sizeBytes }: { preview: RemovePreview; entry: WorktreeEntry; sizeBytes: number | null }): React.JSX.Element {
  if (preview.nested.length > 0) return <NestedList paths={preview.nested} />;
  const missing = preview.missing || entry.missing;
  const size = sizeBytes == null ? COPY.sizeNotKnown : formatSize(sizeBytes);
  return (
    <>
      <p className="break-words">{missing ? COPY.missingBody(entry.path) : COPY.removeBody(entry.path, size)}</p>
      <Projects projects={preview.projects} />
    </>
  );
}

function Unscanned({ preview, entry, sizeBytes }: { preview: RemovePreview; entry: WorktreeEntry; sizeBytes: number | null }): React.JSX.Element {
  return (
    <>
      <p role="alert" data-testid={IDS.unscannedStep} className="text-[--danger]">{COPY.unscannedBody}</p>
      <Ready preview={preview} entry={entry} sizeBytes={sizeBytes} />
    </>
  );
}

/** The dialog's body for the current step: the preview, the loss to confirm, the unscanned warning, or why there is no preview. The scanning text while loading. */
export function RemoveWorktreeBody({ step, entry, sizeBytes }: Props): React.JSX.Element {
  if (step.kind === 'loss') return <LossStep loss={step.loss} />;
  if (step.kind === 'failed') return <p role="alert" className="text-[--danger]">{COPY.previewFailed}</p>;
  if (step.kind === 'unscanned') return <Unscanned preview={step.preview} entry={entry} sizeBytes={sizeBytes} />;
  if (step.kind === 'ready') return <Ready preview={step.preview} entry={entry} sizeBytes={sizeBytes} />;
  return <p role="status" className="text-[--text-muted]">{COPY.scanning}</p>;
}
