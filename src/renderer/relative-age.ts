import { WORKTREES_COPY } from './worktrees-copy';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Words for how long ago `countedAt` was relative to `now` (both epoch ms): just now, minutes, hours, days. A time in the future reads as just now. */
export function relativeAge(countedAt: number, now: number): string {
  const age = now - countedAt;
  const { age: words } = WORKTREES_COPY;
  if (age < MINUTE) return words.justNow;
  if (age < 2 * MINUTE) return words.oneMinute;
  if (age < HOUR) return words.minutes(Math.floor(age / MINUTE));
  if (age < DAY) return words.hours(Math.floor(age / HOUR));
  return words.days(Math.floor(age / DAY));
}
