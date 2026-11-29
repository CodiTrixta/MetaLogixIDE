/**
 * Path identity for worktrees. Git reports worktree paths in its own form (`C:/…` on Windows), the
 * renderer echoes them back, and projects store the path a root scan built; these helpers decide
 * when two of those name the same folder. Windows compares case-insensitively; every other platform
 * compares exactly. The platform is a parameter so both rule sets are testable everywhere.
 */
import { realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

type PathApi = typeof path.posix;

/** The path module whose rules match `platform`. */
function api(platform: NodeJS.Platform): PathApi {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** A comparison key: resolved, and case-folded on Windows. */
function key(p: string, platform: NodeJS.Platform): string {
  const resolved = api(platform).resolve(p);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** The key two paths share when `samePath` says they are the same folder. */
export function pathKey(p: string, platform: NodeJS.Platform): string {
  return key(p, platform);
}

/** Synchronous `pathKey` of `p`'s real path; a path that cannot be resolved keeps its lexical form. */
export function realPathKeySync(p: string, platform: NodeJS.Platform): string {
  try {
    return key(realpathSync.native(p), platform);
  } catch {
    return key(p, platform);
  }
}

/** A path from git output in the platform's native form, without a trailing separator. */
export function nativeGitPath(p: string, platform: NodeJS.Platform): string {
  return api(platform).resolve(p);
}

/** True when `a` and `b` name the same folder lexically (resolve real paths first for symlinks). */
export function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return key(a, platform) === key(b, platform);
}

/** True when `child` is `parent` or lies below it; `wt2` is never inside `wt`. */
export function isInside(child: string, parent: string, platform: NodeJS.Platform): boolean {
  const p = api(platform);
  const rel = p.relative(key(parent, platform), key(child, platform));
  const escapes = rel === '..' || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel);
  return !escapes;
}

/**
 * The real path of `p` (symlinks resolved by the OS). A path that cannot be resolved, usually
 * because it no longer exists, reports `exists: false` and keeps its missing tail lexically under
 * the real path of its nearest existing ancestor.
 */
export async function realPathOf(p: string): Promise<{ path: string; exists: boolean }> {
  const resolved = path.resolve(p);
  try {
    return { path: await realpath(resolved), exists: true };
  } catch {
    return { path: await realAncestorForm(resolved), exists: false };
  }
}

/** `resolved` with its deepest resolvable ancestor replaced by that ancestor's real path. */
async function realAncestorForm(resolved: string): Promise<string> {
  const tail: string[] = [];
  for (let dir = resolved; ; dir = path.dirname(dir)) {
    try {
      return path.join(await realpath(dir), ...tail);
    } catch {
      if (path.dirname(dir) === dir) return resolved;
      tail.unshift(path.basename(dir));
    }
  }
}

/**
 * The string a root rescan would store for the folder at real path `real`: the deepest root whose
 * real path contains it, joined with the relative rest. Null when no root contains it.
 */
export function toRootForm(real: string, roots: readonly { path: string; real: string }[], platform: NodeJS.Platform): string | null {
  const p = api(platform);
  const containing = roots.filter((r) => isInside(real, r.real, platform));
  if (containing.length === 0) return null;
  const deepest = containing.reduce((a, b) => (key(b.real, platform).length > key(a.real, platform).length ? b : a));
  const rel = p.relative(p.resolve(deepest.real), p.resolve(real));
  const relInOriginalCase = rel === '' ? '' : p.resolve(real).slice(-rel.length);
  return relInOriginalCase === '' ? deepest.path : p.join(deepest.path, relInOriginalCase);
}
