import { describe, it, expect, vi } from 'vitest';
import { parsePsOutput, parseWindowsOutput, ProcessSampler, windowsScript } from '@main/pty/process-stats';

describe('parsers', () => {
  it('reads ps output', () => {
    expect(parsePsOutput(' 101  2.5  20480\n 202 0.0 1024\n')).toEqual(new Map([
      [101, { cpuPercent: 2.5, rssKb: 20480 }],
      [202, { cpuPercent: 0, rssKb: 1024 }],
    ]));
  });

  it('reads the Windows sampler output and skips junk', () => {
    expect(parseWindowsOutput('28700 127906 246800384\r\n26844 171 56340480\r\nnot a line\r\n')).toEqual(new Map([
      [28700, { cpuMs: 127906, bytes: 246800384 }],
      [26844, { cpuMs: 171, bytes: 56340480 }],
    ]));
  });

  it('builds a Get-Process script from integer pids only, with locale-proof integer output', () => {
    const script = windowsScript([12, 34, -1, 1.5]);
    expect(script).toContain('Get-Process -Id 12,34 ');
    expect(script).toContain('[long]$_.TotalProcessorTime.TotalMilliseconds');
  });
});

describe('ProcessSampler on Windows', () => {
  function sampler(outputs: string[]) {
    let clock = 0;
    const exec = vi.fn(async () => ({ stdout: outputs.shift() ?? '' }));
    const s = new ProcessSampler('win32', exec, () => clock);
    return { s, exec, tick: (ms: number) => { clock += ms; } };
  }

  it('has no CPU figure on the first sample, then CPU % from the change since the last one', async () => {
    const { s, exec, tick } = sampler(['7 1000 2097152', '7 1500 2097152']);
    expect(await s.sample([7])).toEqual(new Map([[7, { cpuPercent: null, rssKb: 2048 }]]));
    tick(2000);
    expect(await s.sample([7])).toEqual(new Map([[7, { cpuPercent: 25, rssKb: 2048 }]]));
    expect(exec).toHaveBeenCalledWith('powershell.exe', expect.arrayContaining(['-NoProfile', '-Command']), expect.objectContaining({ windowsHide: true }));
  });

  it('forgets exited pids so a reused pid starts fresh', async () => {
    const { s, tick } = sampler(['7 1000 1024', '', '7 50 1024']);
    await s.sample([7]);
    tick(1000);
    await s.sample([7]); // 7 gone
    tick(1000);
    expect((await s.sample([7])).get(7)!.cpuPercent).toBeNull();
  });

  it('returns no stats instead of throwing when sampling fails', async () => {
    const s = new ProcessSampler('win32', async () => { throw new Error('powershell missing'); });
    expect(await s.sample([7])).toEqual(new Map());
  });
});

describe('ProcessSampler on macOS / Linux', () => {
  it('uses ps', async () => {
    const exec = vi.fn(async () => ({ stdout: '7 3.0 4096\n' }));
    const s = new ProcessSampler('darwin', exec);
    expect(await s.sample([7, 8])).toEqual(new Map([[7, { cpuPercent: 3, rssKb: 4096 }]]));
    expect(exec).toHaveBeenCalledWith('ps', ['-o', 'pid=,%cpu=,rss=', '-p', '7,8'], expect.anything());
  });

  it('does nothing for no pids', async () => {
    const exec = vi.fn();
    expect(await new ProcessSampler('linux', exec).sample([])).toEqual(new Map());
    expect(exec).not.toHaveBeenCalled();
  });
});
