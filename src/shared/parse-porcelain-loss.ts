/**
 * Counts what removing a worktree would lose, from `git status --porcelain=v1 -z -uall`. Each
 * record is `XY path`; `??` is an untracked file and every other status except ignored (`!!`)
 * is a modified one. With `-uall` git lists untracked files one by one, so a `??` record ending in
 * `/` is a nested repository or worktree that git treats as a unit; it is reported in
 * `nestedRepos` (relative, without the slash) instead of as a file. A rename or copy carries its
 * source path in the next record, which is skipped.
 */

/** Files that would be lost (changed tracked files, untracked files), and nested repositories found. */
export interface PorcelainLoss { modified: number; untracked: number; nestedRepos: string[] }

/** True when the status code names a rename or copy, whose source path follows as its own record. */
function hasSourceRecord(xy: string): boolean {
  return /[RC]/.test(xy);
}

/** Adds one untracked record to `loss`: a directory record is nested, anything else is a file. */
function addUntracked(loss: PorcelainLoss, path: string): void {
  if (path.endsWith('/')) loss.nestedRepos.push(path.slice(0, -1));
  else loss.untracked++;
}

/** Parses the whole `-z` output. */
export function parsePorcelainLoss(out: string): PorcelainLoss {
  const loss: PorcelainLoss = { modified: 0, untracked: 0, nestedRepos: [] };
  const records = out.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? '';
    const xy = record.slice(0, 2);
    if (xy.length < 2 || xy === '!!') continue;
    if (xy === '??') addUntracked(loss, record.slice(3));
    else loss.modified++;
    if (hasSourceRecord(xy)) i++;
  }
  return loss;
}
