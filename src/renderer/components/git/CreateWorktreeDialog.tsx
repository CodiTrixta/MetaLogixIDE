import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@renderer/api';
import { toast } from '@renderer/hooks/useToasts';
import { useDialogFocus } from '@renderer/hooks/useDialogFocus';
import type { OkList } from '@renderer/hooks/useWorktrees';
import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import { validateBranchName } from '@shared/branch-name';
import type { BranchOption, CreateInvalidReason } from '@shared/worktree-types';
import { branchToFolder } from '@shared/worktree-types';
import type { Project } from '@shared/types';
import { ModalFrame } from '../ModalFrame';

interface Props {
  readonly projectId: number;
  readonly list: OkList;
  readonly onClose: () => void;
  readonly onCreated: () => void;
  readonly onOpenProject: (project: Project) => unknown;
}

type Mode = 'new' | 'existing';

const BUTTON = 'min-h-11 px-4 rounded-lg text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';
const FIELD = 'w-full min-h-11 bg-[--panel-strong] border border-[--border] rounded-md px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

function defaultFolder(parent: string, branch: string): string {
  if (!branch) return '';
  const sep = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
  return `${parent}${sep}${branchToFolder(branch)}`;
}

function invalidText(reason: CreateInvalidReason): string {
  return reason in COPY.createInvalid ? COPY.createInvalid[reason as keyof typeof COPY.createInvalid] : COPY.branchInvalid[reason as keyof typeof COPY.branchInvalid];
}

const lastSegment = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function useFreeBranches(projectId: number): BranchOption[] {
  const [free, setFree] = useState<BranchOption[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await api.invoke('git:worktrees-branches', { projectId });
        if (live && Array.isArray(r?.branches)) setFree(r.branches.filter((b) => b.checkedOutAt === null));
      } catch { if (live) setFree([]); }
    })();
    return () => { live = false; };
  }, [projectId]);
  return free;
}

function ModeRadios({ mode, onChange, disabled, labelledBy }: { mode: Mode; onChange: (m: Mode) => void; disabled: boolean; labelledBy: string }): React.JSX.Element {
  const radio = (value: Mode, label: string, testId: string): React.JSX.Element => (
    <label className="flex items-center gap-2 min-h-11">
      <input type="radio" name="worktree-mode" data-testid={testId} checked={mode === value} disabled={disabled} onChange={() => onChange(value)} />
      {label}
    </label>
  );
  return <div role="radiogroup" aria-labelledby={labelledBy} className="flex flex-wrap gap-x-6">{radio('new', COPY.modeNew, IDS.modeNew)}{radio('existing', COPY.modeExisting, IDS.modeExisting)}</div>;
}

/**
 * The New worktree form: a new branch (named, checked with the shared validator before anything is
 * sent, started from the project's current branch or short sha) or an existing branch not checked
 * out elsewhere, plus the folder (pre-filled from the branch under `defaultParent` until edited)
 * and an Open as project option. While creating the form is disabled. A git error or timeout
 * toasts and leaves the dialog open; success toasts, calls `onCreated` (the caller recounts) and,
 * when ticked, opens the new worktree through `onOpenProject`.
 */
export function CreateWorktreeDialog({ projectId, list, onClose, onCreated, onOpenProject }: Props): React.JSX.Element {
  const [mode, setMode] = useState<Mode>('new');
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [openAfter, setOpenAfter] = useState(false);
  const [shown, setShown] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const free = useFreeBranches(projectId);
  const panelRef = useRef<HTMLElement>(null);
  const trapFocus = useDialogFocus(panelRef);
  const ids = { title: useId(), error: useId() };

  const branch = mode === 'new' ? name : chosen ?? free[0]?.name ?? '';
  const folderValue = folder ?? defaultFolder(list.defaultParent, branch);
  const check = mode === 'new' ? validateBranchName(name) : { ok: true as const };
  const nameError = shown && !check.ok ? COPY.branchInvalid[check.reason] : null;
  const noFree = mode === 'existing' && free.length === 0;
  const base = list.head.branch ?? list.head.sha?.slice(0, 7) ?? '';

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setShown(true);
    if (pending || noFree || !check.ok || !folderValue.trim()) return;
    setPending(true);
    setProblem(null);
    try {
      const r = await api.invoke('git:worktrees-create', { projectId, branch: { mode, name: branch }, path: folderValue });
      if (r.kind === 'created') { await finish(r.path); return; }
      if (r.kind === 'invalid') setProblem(invalidText(r.reason));
      else toast(r.kind === 'timeout' ? COPY.createTimeout : r.message, { kind: 'error' });
    } catch (e) {
      toast(String(e).replace(/^Error:\s*/, ''), { kind: 'error' });
    }
    setPending(false);
  }

  async function finish(path: string): Promise<void> {
    toast(COPY.created(lastSegment(path)), { kind: 'success' });
    if (openAfter) {
      try {
        const o = await api.invoke('git:worktrees-open', { projectId, path });
        if (o.kind === 'opened') onOpenProject(o.project);
      } catch (e) { toast(String(e).replace(/^Error:\s*/, ''), { kind: 'error' }); }
    }
    onCreated();
    onClose();
  }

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
          <ModeRadios mode={mode} onChange={setMode} disabled={pending} labelledBy={ids.title} />
          {mode === 'new' ? (
            <div className="space-y-1">
              <label htmlFor={`${ids.title}-branch`} className="block">{COPY.branchLabel}</label>
              <input id={`${ids.title}-branch`} data-testid={IDS.branchInput} className={FIELD} value={name} disabled={pending} autoComplete="off" spellCheck={false}
                aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? ids.error : undefined}
                onChange={(e) => { setName(e.target.value); setShown(true); }} />
              {nameError && <p id={ids.error} data-testid={IDS.branchError} className="text-[--danger]">{nameError}</p>}
              {base && <p className="text-[--text-muted]">{COPY.baseHint(base)}</p>}
            </div>
          ) : (
            <div className="space-y-1">
              <label htmlFor={`${ids.title}-branch`} className="block">{COPY.branchLabel}</label>
              {noFree ? <p className="text-[--text-muted]">{COPY.noFreeBranches}</p> : (
                <select id={`${ids.title}-branch`} data-testid={IDS.branchSelect} className={FIELD} value={branch} disabled={pending} onChange={(e) => setChosen(e.target.value)}>
                  {free.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
                </select>
              )}
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor={`${ids.title}-folder`} className="block">{COPY.folderLabel}</label>
            <input id={`${ids.title}-folder`} data-testid={IDS.folderInput} className={`${FIELD} font-mono text-sm`} value={folderValue} disabled={pending} autoComplete="off" spellCheck={false}
              onChange={(e) => setFolder(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 min-h-11">
            <input type="checkbox" data-testid={IDS.openAfter} checked={openAfter} disabled={pending} onChange={(e) => setOpenAfter(e.target.checked)} />
            {COPY.openAfter}
          </label>
          {problem && <p role="alert" className="text-[--danger] break-words">{problem}</p>}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <button type="button" onClick={onClose} disabled={pending} className={`${BUTTON} bg-[--panel-strong]`}>{COPY.cancel}</button>
            <button type="submit" data-testid={IDS.createSubmit} disabled={pending || noFree} className={`${BUTTON} bg-[color:var(--accent)] text-[--accent-text]`}>
              {pending ? COPY.creating : COPY.create}
            </button>
          </div>
        </form>
      </section>
    </ModalFrame>,
    document.body,
  );
}
