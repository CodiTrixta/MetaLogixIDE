/**
 * Thrown by the main process when the user answers "Cancel" to the
 * "close another session to make room?" prompt. It is not a failure, so
 * renderer callers check for it and stay quiet instead of showing an error.
 * Electron wraps IPC errors ("Error invoking remote method ..."), so match
 * on the text rather than on equality.
 */
export const LAUNCH_CANCELLED = 'launch-cancelled';

export function isLaunchCancelled(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return text.includes(LAUNCH_CANCELLED);
}
