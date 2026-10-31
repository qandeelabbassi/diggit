// Renders the extension icon tiles (white pickaxe on an indigo rounded square) to public/icon/*.png.
// Run once with `node scripts/render-icons.mjs` and commit the PNGs; WXT picks them up by name.
// The pickaxe paths are the ones in src/components/pickaxe-mark.tsx (keep them in step).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const BLADE = 'M8.6 2.6Q19.4 4.6 21.4 15.4Q17.3 6.7 8.6 2.6Z';
const HANDLE = 'M4.2 19.8 15.6 8.4';
const PRIMARY = '#4f46e5';
const SIZES = [16, 32, 48, 128];

// Same rule as strokeFor() in pickaxe-mark.tsx: thicker strokes on smaller marks.
const strokeFor = (px) => (px <= 20 ? 2.4 : px <= 32 ? 2 : 1.6);

function tile(size) {
  const mark = size * 0.64;
  const offset = (size - mark) / 2;
  const scale = mark / 24;
  const w = strokeFor(mark);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * 0.22}" fill="${PRIMARY}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})" color="#ffffff">
    <path d="${BLADE}" fill="currentColor"/>
    <path d="${HANDLE}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round"/>
    <circle cx="15.9" cy="8.1" r="${w * 0.75}" fill="currentColor"/>
  </g>
</svg>`;
}

const outDir = path.resolve(import.meta.dirname, '..', 'public', 'icon');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${tile(size)}`);
    await page.screenshot({ path: path.join(outDir, `${size}.png`), omitBackground: true });
    await page.close();
    process.stdout.write(`wrote public/icon/${size}.png\n`);
  }
} finally {
  await browser.close();
}
