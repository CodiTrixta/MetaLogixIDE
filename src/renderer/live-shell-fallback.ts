/**
 * Which shell tab a project's Shell view should show when the remembered one
 * is no longer alive (it exited, was killed or evicted while the user was in
 * another project, or the app restarted). Returns `null` when the remembered
 * tab is alive and nothing should change.
 *
 * Prefers the primary Claude tab (0), then the lowest other live shell that
 * `skip` does not rule out (the split's right pane, a popped-out window).
 * With no usable live shell it returns 0, the slot a project launch fills.
 */
export function liveShellToShow(active: number, live: readonly number[], skip: (shellIndex: number) => boolean = () => false): number | null {
  if (live.includes(active)) return null;
  const usable = live.filter((index) => index === 0 || !skip(index)).sort((a, b) => a - b);
  const next = usable[0] ?? 0;
  return next === active ? null : next;
}
