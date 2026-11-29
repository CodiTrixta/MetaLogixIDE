/** Whether the Git panel's Worktrees section is expanded, kept per project in `localStorage` (collapsed by default, as `sidebar-width.ts` does for its width). */
const keyFor = (projectId: number): string => `metaide.worktrees.open.${projectId}`;

export function readWorktreesOpen(projectId: number): boolean {
  try { return localStorage.getItem(keyFor(projectId)) === '1'; } catch { return false; }
}

export function writeWorktreesOpen(projectId: number, open: boolean): void {
  try { localStorage.setItem(keyFor(projectId), open ? '1' : '0'); } catch { /* storage unavailable: the state lasts until reload */ }
}
