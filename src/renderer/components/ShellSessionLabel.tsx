import { useShellAgentState } from '@renderer/hooks/useAgentStates';
import { Tooltip } from './Tooltip';

export const SHELL_SESSION_LABEL_TEST_ID = 'shell-session-label';

interface Props {
  readonly projectId: number;
  readonly shellIndex: number;
  /** The launch label ("Claude", "Terminal 2"), shown when the agent has no session name. */
  readonly fallback: string;
  readonly className?: string;
}

/**
 * A local shell's display name: the agent's own session name (Claude Code's session title, …)
 * when it has one, otherwise the launch label. Long names truncate; hover shows the full name
 * and what is running it.
 */
export function ShellSessionLabel({ projectId, shellIndex, fallback, className = '' }: Props) {
  const { sessionName } = useShellAgentState(projectId, shellIndex);
  if (!sessionName) {
    return (
      <span data-testid={SHELL_SESSION_LABEL_TEST_ID} className={className}>
        {fallback}
      </span>
    );
  }
  return (
    <Tooltip label={`${sessionName} (${fallback})`}>
      <span
        data-testid={SHELL_SESSION_LABEL_TEST_ID}
        data-session-name={sessionName}
        className={`inline-block max-w-[180px] truncate align-bottom ${className}`}
      >
        {sessionName}
      </span>
    </Tooltip>
  );
}
