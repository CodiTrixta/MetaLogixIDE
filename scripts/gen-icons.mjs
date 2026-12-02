#!/usr/bin/env node
/**
 * Builds every app icon from the SVG sources in build/, on any OS, with no native tools:
 *
 *   build/icon.svg          → build/icon.icns (macOS), build/icon.png (Linux, 1024),
 *                             resources/icon.png (runtime window / dock icon, 512)
 *   build/icon-windows.svg  → build/icon.ico (Windows: taskbar, title bar, Start menu,
 *                             installer, shortcuts; 16–256 px) and resources/icon.ico
 *                             (runtime window icon on Windows)
 *   build/logo-mark.svg     → mobile/assets/* (Expo app: iOS icon, Android adaptive icon
 *                             layers incl. the monochrome themed icon, web favicon, splash)
 *
 * SVG → PNG uses Playwright's Chromium (already a dev dependency). The .ico and .icns
 * containers are written directly: both formats accept embedded PNG images, so no
 * ImageMagick or iconutil is needed.
 *
 * Usage: `pnpm gen:icons` or `node scripts/gen-icons.mjs`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const build = (f) => resolve(root, 'build', f);

/** Rasterises `svgPath` at each size; returns Map<size, PNG Buffer>. */
async function rasterise(browser, svgPath, sizes) {
  return rasteriseSvg(browser, readFileSync(svgPath, 'utf8'), sizes);
}

/** Rasterises SVG markup at each size; returns Map<size, PNG Buffer>. `opaque` drops the alpha channel. */
async function rasteriseSvg(browser, svg, sizes, opaque = false) {
  const out = new Map();
  for (const size of sizes) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent">` +
      svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `) +
      `</body></html>`,
    );
    out.set(size, await page.screenshot(opaque ? { type: 'jpeg', quality: 100 } : { omitBackground: true, type: 'png' }));
    await page.close();
  }
  return out;
}

/** Windows .ico with PNG-encoded entries (supported since Vista). */
function buildIco(pngs) {
  const entries = [...pngs.entries()].sort((a, b) => a[0] - b[0]);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(([size, data], i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o); // 0 means 256
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2); // palette
    dir.writeUInt8(0, o + 3); // reserved
    dir.writeUInt16LE(1, o + 4); // colour planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...entries.map(([, d]) => d)]);
}

/** macOS .icns with PNG-encoded entries (supported since 10.7). */
const ICNS_TYPES = [
  ['icp4', 16], ['icp5', 32], ['icp6', 64],
  ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
  ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
];
function buildIcns(pngs) {
  const chunks = ICNS_TYPES.map(([type, size]) => {
    const data = pngs.get(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log(`  ${path.slice(root.length + 1).replaceAll('\\', '/')}  (${(data.length / 1024).toFixed(0)} KB)`);
}

/** The mark's inner markup and viewBox from build/logo-mark.svg. */
function readMark() {
  const svg = readFileSync(build('logo-mark.svg'), 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(svg)[1];
  const paths = svg.match(/<path[^>]*\/>/g).join('');
  const [, , w, h] = viewBox.split(/\s+/).map(Number);
  return { viewBox, paths, aspect: h / w };
}

/**
 * A square 1024 canvas with the mark centred at `markWidth` px wide, in `fill`, on `background`
 * (a colour, or null for transparent). Platform safe zones are expressed through `markWidth`.
 */
function markCanvas({ markWidth, fill = '#4452e3', background = null }) {
  const { viewBox, paths, aspect } = readMark();
  const w = markWidth, h = markWidth * aspect;
  const bg = background ? `<rect width="1024" height="1024" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${bg}` +
    `<svg x="${(1024 - w) / 2}" y="${(1024 - h) / 2}" width="${w}" height="${h}" viewBox="${viewBox}">` +
    `<g fill="${fill}">${paths}</g></svg></svg>`;
}

/** Re-encodes an opaque JPEG screenshot as PNG via a page canvas (iOS icons must have no alpha). */
async function jpegToOpaquePng(browser, jpeg, size) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0"><img src="data:image/jpeg;base64,${jpeg.toString('base64')}" style="display:block"></body>`);
  const png = await page.screenshot({ type: 'png' });
  await page.close();
  return png;
}

/** Background behind the mark on phones: the mobile app's dark theme colour (mobile/app.json). */
const MOBILE_BG = '#0d1014';

const browser = await chromium.launch();
try {
  console.log('▸ Rendering icons…');
  const mac = await rasterise(browser, build('icon.svg'), [16, 32, 64, 128, 256, 512, 1024]);
  const win = await rasterise(browser, build('icon-windows.svg'), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  write(build('icon.icns'), buildIcns(mac));
  write(build('icon.ico'), buildIco(win));
  write(build('icon.png'), mac.get(1024));
  write(resolve(root, 'resources', 'icon.png'), mac.get(512));
  write(resolve(root, 'resources', 'icon.ico'), buildIco(win));

  console.log('▸ Rendering mobile (Expo) icons…');
  const assets = (f) => resolve(root, 'mobile', 'assets', f);
  // Phones can't show a transparent icon (iOS fills alpha with black and the App Store rejects it;
  // Android always draws the background layer), so the mark sits on the app's dark background.
  // iOS: full-bleed and opaque (the OS rounds the corners).
  const ios = await rasteriseSvg(browser, markCanvas({ markWidth: 640, background: MOBILE_BG }), [1024], true);
  write(assets('icon.png'), await jpegToOpaquePng(browser, ios.get(1024), 1024));
  // Android adaptive icon: the launcher masks to a shape and only the centre 66% is safe,
  // so the mark stays inside that circle (diagonal under 66% of the canvas).
  write(assets('android-icon-foreground.png'), (await rasteriseSvg(browser, markCanvas({ markWidth: 450 }), [512])).get(512));
  write(assets('android-icon-background.png'), (await rasteriseSvg(browser, markCanvas({ markWidth: 0, background: MOBILE_BG }), [512])).get(512));
  // Android 13+ themed icon: single-colour silhouette the system tints.
  write(assets('android-icon-monochrome.png'), (await rasteriseSvg(browser, markCanvas({ markWidth: 450, fill: '#ffffff' }), [432])).get(432));
  // Web favicon and splash.
  write(assets('favicon.png'), (await rasterise(browser, build('icon-windows.svg'), [48])).get(48));
  write(assets('splash-icon.png'), (await rasteriseSvg(browser, markCanvas({ markWidth: 560 }), [1024])).get(1024));
  console.log('✓ Done.');
} finally {
  await browser.close();
}
