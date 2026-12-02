/**
 * Per-process CPU and memory for the shells popover (METAI-16).
 *
 * macOS / Linux: one `ps -o pid=,%cpu=,rss=` call, as before.
 * Windows: `ps` doesn't exist there (Git's `ps` rejects `-o`), so one PowerShell `Get-Process`
 * call returns each process's total CPU time and working set. CPU % is the CPU time used since the
 * previous sample divided by the wall time between them (percent of one core, like `ps`), so the
 * first sample of a process has no CPU figure yet. WMI perf counters were rejected: ~4 s per call.
 *
 * A process with no stats (sampling failed, or it exited) is simply absent from the result.
 */

/** One process's figures; `cpuPercent` is null until it can be measured. */
export interface ProcessStat {
  cpuPercent: number | null;
  rssKb: number;
}

/** `execFile` returning stdout. */
export type ExecFileFn = (file: string, args: string[], opts: { encoding: 'utf8'; timeout: number; windowsHide?: boolean }) => Promise<{ stdout: string }>;

/** Parses `ps -o pid=,%cpu=,rss=` output. */
export function parsePsOutput(stdout: string): Map<number, ProcessStat> {
  const out = new Map<number, ProcessStat>();
  for (const line of stdout.trim().split('\n')) {
    const [pid, cpu, rss] = line.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(pid)) continue;
    out.set(pid!, { cpuPercent: Number.isFinite(cpu) ? cpu! : 0, rssKb: Number.isFinite(rss) ? rss! : 0 });
  }
  return out;
}

/** Parses the Windows sampler's `pid cpuMs workingSetBytes` lines (integers, locale-independent). */
export function parseWindowsOutput(stdout: string): Map<number, { cpuMs: number; bytes: number }> {
  const out = new Map<number, { cpuMs: number; bytes: number }>();
  for (const line of stdout.trim().split(/\r?\n/)) {
    const [pid, cpuMs, bytes] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isFinite(cpuMs) || !Number.isFinite(bytes)) continue;
    out.set(pid!, { cpuMs: cpuMs!, bytes: bytes! });
  }
  return out;
}

/** PowerShell that prints `pid cpuMs workingSetBytes` per live pid, as integers. */
export function windowsScript(pids: readonly number[]): string {
  const list = pids.filter((p) => Number.isInteger(p) && p > 0).join(',');
  return `Get-Process -Id ${list} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1} {2}' -f $_.Id, [long]$_.TotalProcessorTime.TotalMilliseconds, [long]$_.WorkingSet64 }`;
}

/** Samples process stats, remembering Windows CPU times between calls. */
export class ProcessSampler {
  private readonly lastCpu = new Map<number, { cpuMs: number; at: number }>();

  constructor(
    private readonly platform: NodeJS.Platform,
    private readonly exec: ExecFileFn,
    private readonly now: () => number = Date.now,
  ) {}

  /** Stats for each pid that could be sampled. Never throws. */
  async sample(pids: readonly number[]): Promise<Map<number, ProcessStat>> {
    if (pids.length === 0) return new Map();
    try {
      return this.platform === 'win32' ? await this.sampleWindows(pids) : await this.samplePs(pids);
    } catch {
      return new Map();
    }
  }

  private async samplePs(pids: readonly number[]): Promise<Map<number, ProcessStat>> {
    const r = await this.exec('ps', ['-o', 'pid=,%cpu=,rss=', '-p', pids.join(',')], { encoding: 'utf8', timeout: 3000 });
    return parsePsOutput(r.stdout);
  }

  private async sampleWindows(pids: readonly number[]): Promise<Map<number, ProcessStat>> {
    const r = await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsScript(pids)], {
      encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    const at = this.now();
    const out = new Map<number, ProcessStat>();
    for (const [pid, { cpuMs, bytes }] of parseWindowsOutput(r.stdout)) {
      const prev = this.lastCpu.get(pid);
      const elapsed = prev ? at - prev.at : 0;
      const cpuPercent = prev && elapsed > 0 && cpuMs >= prev.cpuMs ? ((cpuMs - prev.cpuMs) / elapsed) * 100 : null;
      this.lastCpu.set(pid, { cpuMs, at });
      out.set(pid, { cpuPercent, rssKb: Math.round(bytes / 1024) });
    }
    // Forget pids that are gone so a reused pid starts fresh.
    for (const pid of this.lastCpu.keys()) if (!out.has(pid)) this.lastCpu.delete(pid);
    return out;
  }
}
