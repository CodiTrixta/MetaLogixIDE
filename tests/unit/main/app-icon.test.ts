import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { dockIconPath, windowIconOption, windowIconPath } from '@main/app-icon';

const appRoot = resolve('.');

describe('app icon (METAI-14)', () => {
  it('uses the .ico on Windows and the .png on Linux', () => {
    expect(windowIconPath('win32', '/app')).toBe(join('/app', 'resources', 'icon.ico'));
    expect(windowIconPath('linux', '/app')).toBe(join('/app', 'resources', 'icon.png'));
  });

  it('leaves macOS windows to the app bundle', () => {
    expect(windowIconPath('darwin', '/app')).toBeNull();
    expect(windowIconOption('darwin', '/app')).toEqual({});
    expect(windowIconOption('win32', '/app')).toEqual({ icon: join('/app', 'resources', 'icon.ico') });
  });

  it('points at icon files that exist in the repo', () => {
    expect(existsSync(windowIconPath('win32', appRoot)!)).toBe(true);
    expect(existsSync(windowIconPath('linux', appRoot)!)).toBe(true);
    expect(existsSync(dockIconPath(appRoot))).toBe(true);
    for (const f of ['icon.ico', 'icon.icns', 'icon.png']) expect(existsSync(join(appRoot, 'build', f)), f).toBe(true);
  });
});
