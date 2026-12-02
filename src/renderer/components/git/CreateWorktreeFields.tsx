import { WORKTREES_COPY as COPY, WORKTREES_TESTIDS as IDS } from '@renderer/worktrees-copy';
import type { CreateForm, CreateMode } from '@renderer/hooks/useWorktreeCreateForm';

interface FieldsProps {
  readonly form: CreateForm;
  readonly pending: boolean;
  readonly titleId: string;
  readonly errorId: string;
}

export const FIELD = 'w-full min-h-11 bg-[--panel-strong] border border-[--border] rounded-md px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

function ModeRadios({ mode, onChange, disabled, labelledBy }: { mode: CreateMode; onChange: (m: CreateMode) => void; disabled: boolean; labelledBy: string }): React.JSX.Element {
  const radio = (value: CreateMode, label: string, testId: string): React.JSX.Element => (
    <label className="flex items-center gap-2 min-h-11">
      <input type="radio" name="worktree-mode" data-testid={testId} checked={mode === value} disabled={disabled} onChange={() => onChange(value)} />
      {label}
    </label>
  );
  return <div role="radiogroup" aria-labelledby={labelledBy} className="flex flex-wrap gap-x-6">{radio('new', COPY.modeNew, IDS.modeNew)}{radio('existing', COPY.modeExisting, IDS.modeExisting)}</div>;
}

function NewBranch({ form, pending, inputId, errorId }: { form: CreateForm; pending: boolean; inputId: string; errorId: string }): React.JSX.Element {
  const { nameError } = form;
  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block">{COPY.branchLabel}</label>
      <input id={inputId} data-testid={IDS.branchInput} className={FIELD} value={form.name} disabled={pending} autoComplete="off" spellCheck={false}
        aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? errorId : undefined} onChange={(e) => form.setName(e.target.value)} />
      {nameError && <p id={errorId} data-testid={IDS.branchError} className="text-[--danger]">{nameError}</p>}
      {form.base && <p className="text-[--text-muted]">{COPY.baseHint(form.base)}</p>}
    </div>
  );
}

function ExistingBranch({ form, pending, inputId }: { form: CreateForm; pending: boolean; inputId: string }): React.JSX.Element {
  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block">{COPY.branchLabel}</label>
      {form.noFree ? <p className="text-[--text-muted]">{COPY.noFreeBranches}</p> : (
        <select id={inputId} data-testid={IDS.branchSelect} className={FIELD} value={form.branch} disabled={pending} onChange={(e) => form.setChosen(e.target.value)}>
          {form.free.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
        </select>
      )}
    </div>
  );
}

/** The New worktree form's controls: mode radios, the branch field for the mode, the folder, and Open as project. All disabled while `pending`. */
export function CreateWorktreeFields({ form, pending, titleId, errorId }: FieldsProps): React.JSX.Element {
  const branchId = `${titleId}-branch`;
  const folderId = `${titleId}-folder`;
  return (
    <>
      <ModeRadios mode={form.mode} onChange={form.setMode} disabled={pending} labelledBy={titleId} />
      {form.mode === 'new' ? <NewBranch form={form} pending={pending} inputId={branchId} errorId={errorId} /> : <ExistingBranch form={form} pending={pending} inputId={branchId} />}
      <div className="space-y-1">
        <label htmlFor={folderId} className="block">{COPY.folderLabel}</label>
        <input id={folderId} data-testid={IDS.folderInput} className={`${FIELD} font-mono text-sm`} value={form.folderValue} disabled={pending} autoComplete="off" spellCheck={false}
          onChange={(e) => form.setFolder(e.target.value)} />
      </div>
      <label className="flex items-center gap-2 min-h-11">
        <input type="checkbox" data-testid={IDS.openAfter} checked={form.openAfter} disabled={pending} onChange={(e) => form.setOpenAfter(e.target.checked)} />
        {COPY.openAfter}
      </label>
    </>
  );
}
