/**
 * SQLite store for the last known size of each worktree and of each repository's shared git data
 * (`worktree_sizes`, migration 0006). Rows are keyed by real path, or by the common dir for the
 * shared figure, and grouped by common dir so a list can drop rows of worktrees that are gone.
 * Path lists travel as one JSON parameter, so every statement stays prepared.
 */
import type { Database } from 'better-sqlite3';
import type { SizeSnapshot } from '@shared/worktree-types';

/** Identifies one saved size: the counted folder, its repository's common dir, and what it is. */
export interface SizeRowKey { path: string; commonDir: string; kind: 'worktree' | 'shared' }

interface Row { path: string; bytes: number; approximate: number; partial: number; counted_at: number }

/** Reads and writes saved worktree sizes. */
export class WorktreeSizesRepo {
  constructor(private readonly db: Database) {}

  /** Saves `snapshot` for `key.path`, replacing any earlier row. */
  upsert(key: SizeRowKey, snapshot: SizeSnapshot): void {
    this.db.prepare(`INSERT INTO worktree_sizes (path, common_dir, kind, bytes, approximate, partial, counted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET common_dir = excluded.common_dir, kind = excluded.kind, bytes = excluded.bytes,
        approximate = excluded.approximate, partial = excluded.partial, counted_at = excluded.counted_at`)
      .run(key.path, key.commonDir, key.kind, snapshot.bytes, snapshot.approximate ? 1 : 0, snapshot.partial ? 1 : 0, snapshot.countedAt);
  }

  /** The saved snapshots for `paths`; paths with no row are absent from the map. */
  getMany(paths: readonly string[]): Map<string, SizeSnapshot> {
    if (paths.length === 0) return new Map();
    const rows = this.db.prepare(`SELECT path, bytes, approximate, partial, counted_at FROM worktree_sizes
      WHERE path IN (SELECT value FROM json_each(?))`).all(JSON.stringify(paths)) as Row[];
    return new Map(rows.map((r) => [r.path, { bytes: r.bytes, approximate: r.approximate === 1, partial: r.partial === 1, countedAt: r.counted_at }]));
  }

  /** Deletes the worktree rows of `commonDir` whose path is not in `keep`; the shared row stays. */
  deleteUnlisted(commonDir: string, keep: readonly string[]): void {
    this.db.prepare(`DELETE FROM worktree_sizes WHERE common_dir = ? AND kind = 'worktree'
      AND path NOT IN (SELECT value FROM json_each(?))`).run(commonDir, JSON.stringify(keep));
  }

  /** Deletes the row for `path`, if any. */
  deletePath(path: string): void {
    this.db.prepare('DELETE FROM worktree_sizes WHERE path = ?').run(path);
  }
}
