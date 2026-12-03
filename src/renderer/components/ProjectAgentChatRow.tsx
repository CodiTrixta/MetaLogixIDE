/** Project-level Agent chat choice: a native select with Use IDE setting (live IDE value), On and Off. Shows the restart notice after a changed save and an error line after a failed one. Presentational; state comes from `useProjectAgentChat`. */
import { useId, type ReactElement } from 'react';
import { AGENT_CHAT_COPY as COPY, AGENT_CHAT_TESTIDS as TESTIDS } from '@renderer/agent-chat-contract';
import type { ProjectAgentChatState } from '@renderer/hooks/useProjectAgentChat';
import { SettingRow } from './settings/primitives';

const INHERIT = 'inherit';
const SELECT_CLASS = 'min-h-11 w-full min-w-0 rounded-lg border border-[--border] bg-[--surface-field] px-3 text-base text-[--text] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--accent] disabled:opacity-50';

export function ProjectAgentChatRow({ choice, ideOn, saving, notice, failed, loadFailed, choose }: ProjectAgentChatState): ReactElement {
  const id = useId();
  return <>
    <SettingRow label={COPY.projectLabel} htmlFor={id}>
      <select id={id} value={choice ?? INHERIT} disabled={choice === undefined || saving} aria-busy={saving}
        aria-describedby={`${id}-status`} className={SELECT_CLASS} data-testid={TESTIDS.projectSelect}
        onChange={(event) => choose(event.target.value === 'on' || event.target.value === 'off' ? event.target.value : null)}>
        <option value={INHERIT}>{COPY.useIde(ideOn)}</option>
        <option value="on">{COPY.on}</option>
        <option value="off">{COPY.off}</option>
      </select>
    </SettingRow>
    <div id={`${id}-status`} role="status" aria-live="polite" className="space-y-2 text-sm text-[--text-muted]">
      {notice && <p data-testid={TESTIDS.projectNotice}>{COPY.notice}</p>}
      {(failed || loadFailed) && <p role="alert" data-testid={TESTIDS.projectError} className="text-[--hue-orange-text]">{loadFailed ? COPY.loadFailed : COPY.saveFailed}</p>}
    </div>
  </>;
}
