/**
 * Parser for `git worktree list --porcelain -z`. Every attribute is NUL-terminated and every entry
 * ends with an extra NUL, so paths and lock reasons may hold spaces, unicode or newlines. The first
 * entry is always the main worktree; order is preserved.
 */

/** One worktree as git reports it, before any path resolution. `branch` drops `refs/heads/`. */
export interface RawWorktree {
  path: string;
  head: string | null;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  locked: { reason: string | null } | null;
  prunable: boolean;
}

const HEADS = 'refs/heads/';

/** Splits `attr` into its label and the text after the first space (null when there is none). */
function splitAttr(attr: string): { label: string; value: string | null } {
  const space = attr.indexOf(' ');
  return space < 0 ? { label: attr, value: null } : { label: attr.slice(0, space), value: attr.slice(space + 1) };
}

/** Applies one non-`worktree` attribute to `entry`; unknown labels are ignored for forward compatibility. */
function applyAttr(entry: RawWorktree, label: string, value: string | null): void {
  if (label === 'HEAD') entry.head = value;
  else if (label === 'branch' && value !== null) entry.branch = value.startsWith(HEADS) ? value.slice(HEADS.length) : value;
  else if (label === 'detached') entry.detached = true;
  else if (label === 'bare') entry.bare = true;
  else if (label === 'locked') entry.locked = { reason: value };
  else if (label === 'prunable') entry.prunable = true;
}

/** Parses the whole `-z` output into entries; records before the first `worktree` line are dropped. */
export function parseWorktreeList(out: string): RawWorktree[] {
  const entries: RawWorktree[] = [];
  let current: RawWorktree | null = null;
  for (const attr of out.split('\0')) {
    if (attr === '') { current = null; continue; }
    const { label, value } = splitAttr(attr);
    if (label === 'worktree') {
      current = { path: value ?? '', head: null, branch: null, detached: false, bare: false, locked: null, prunable: false };
      entries.push(current);
    } else if (current) {
      applyAttr(current, label, value);
    }
  }
  return entries;
}
