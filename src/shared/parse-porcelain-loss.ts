/**
 * Counts what removing a worktree would lose, from `git status --porcelain=v1 -z -uall`. Each
 * record is `XY path`; `??` is an untracked file and every other status except ignored (`!!`)
 * is a modified one. A rename or copy carries its source path in the next record, which is skipped.
 */

/** Files that would be lost: changed tracked files, and untracked files. */
export interface PorcelainLoss { modified: number; untracked: number }

/** True when the status code names a rename or copy, whose source path follows as its own record. */
function hasSourceRecord(xy: string): boolean {
  return /[RC]/.test(xy);
}

/** Parses the whole `-z` output. */
export function parsePorcelainLoss(out: string): PorcelainLoss {
  const loss: PorcelainLoss = { modified: 0, untracked: 0 };
  const records = out.split('\0');
  for (let i = 0; i < records.length; i++) {
    const xy = (records[i] ?? '').slice(0, 2);
    if (xy.length < 2 || xy === '!!') continue;
    if (xy === '??') loss.untracked++;
    else loss.modified++;
    if (hasSourceRecord(xy)) i++;
  }
  return loss;
}
