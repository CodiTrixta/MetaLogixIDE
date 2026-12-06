import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { api } from '@renderer/api';
import type { SizeState } from '@renderer/worktree-total';

/** One counting session: a ticket that cancels every count under it, and whether the first list has been requested. */
export interface SizeSession { ticket: string; started: boolean }

let ticketCounter = 0;
const newTicket = (): string => `wt-${Date.now().toString(36)}-${(ticketCounter += 1)}`;

/**
 * Holds the current session in a ref: a new one starts while `enabled` for a project, and collapse,
 * unmount or a project change ends it, clears `setStates` and tells main to cancel its ticket.
 */
export function useWorktreeSizeSession(
  projectId: number | null,
  enabled: boolean,
  setStates: Dispatch<SetStateAction<ReadonlyMap<string, SizeState>>>,
): MutableRefObject<SizeSession | null> {
  const sessionRef = useRef<SizeSession | null>(null);
  useEffect(() => {
    if (!enabled || projectId == null) return;
    const session: SizeSession = { ticket: newTicket(), started: false };
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      setStates(new Map());
      void (async () => { try { await api.invoke('git:worktrees-size-cancel', { ticket: session.ticket }); } catch { /* nothing to cancel */ } })();
    };
  }, [enabled, projectId, setStates]);
  return sessionRef;
}
