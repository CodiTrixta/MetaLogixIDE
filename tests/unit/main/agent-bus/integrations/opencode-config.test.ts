import { describe, expect, it } from 'vitest';
import { opencodeArgv, opencodeConfigFile, OPENCODE_CONFIG_ENV } from '@main/agent-bus/integrations/opencode-config';
import { busPaths } from '@main/agent-bus/contract';

const paths = busPaths('/home/u');

describe('opencodeConfigFile', () => {
  it('is written at paths.opencodeConfig with mode 0600', () => {
    const file = opencodeConfigFile(paths);
    expect(file.path).toBe('/home/u/.metaide/agent-bus/opencode.json');
    expect(file.mode).toBe(0o600);
  });

  it('declares only mcp.servers.metaide as a remote server reading URL and token from the env', () => {
    expect(JSON.parse(opencodeConfigFile(paths).content)).toEqual({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          metaide: {
            type: 'remote',
            url: '{env:METAIDE_BUS_URL}/opencode',
            headers: { Authorization: 'Bearer {env:METAIDE_BUS_TOKEN}' },
            oauth: false,
          },
        },
      },
    });
  });

  it('adds no permission rules', () => {
    const doc = JSON.parse(opencodeConfigFile(paths).content) as Record<string, unknown>;
    expect(doc).not.toHaveProperty('permission');
    expect(opencodeConfigFile(paths).content).not.toMatch(/permission/);
  });

  it('exports the env name opencode reads', () => {
    expect(OPENCODE_CONFIG_ENV).toBe('OPENCODE_CONFIG');
  });
});

describe('opencodeArgv — --standalone only per the argv[1] rule', () => {
  it.each([
    [['opencode'], ['opencode', '--standalone']],
    [['opencode', '--continue'], ['opencode', '--standalone', '--continue']],
    [['opencode', '-c'], ['opencode', '--standalone', '-c']],
    [['/usr/bin/opencode', '--prompt', 'hi'], ['/usr/bin/opencode', '--standalone', '--prompt', 'hi']],
    [['opencode', 'run', 'hello'], ['opencode', 'run', '--standalone', 'hello']],
    [['opencode', 'run'], ['opencode', 'run', '--standalone']],
  ])('%j -> %j', (argv, expected) => {
    expect(opencodeArgv(argv)).toEqual(expected);
  });

  it.each([
    [['opencode', 'service', 'status']],
    [['opencode', 'mcp', 'list']],
    [['opencode', 'auth', 'login']],
    [['opencode', 'serve']],
    [['opencode', 'runner']],
  ])('%j passes through untouched', (argv) => {
    expect(opencodeArgv(argv)).toEqual(argv);
  });

  it.each([
    [['opencode', '--standalone']],
    [['opencode', '--continue', '--standalone']],
    [['opencode', 'run', '--standalone', 'x']],
  ])('%j already standalone is not doubled', (argv) => {
    expect(opencodeArgv(argv)).toEqual(argv);
  });

  it('never mutates its input', () => {
    const argv = ['opencode', 'run', 'x'];
    opencodeArgv(argv);
    expect(argv).toEqual(['opencode', 'run', 'x']);
  });
});
