import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { chromium } from 'playwright';
import { publicConfig } from './server.mjs';

// Build the private function with the exact photo workshop that produced the village portraits.
const site = process.argv[2];
if (!site) throw new Error('dist와 public이 있는 홈페이지 프로젝트 폴더를 지정해 주세요.');
const worker = await readFile(path.join(site, 'dist/client/_next/static/auto-photo-worker-Bza5gQqe.js'));
const template = await readFile(path.join(site, 'public/morphs/buckskin.png'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (hash(worker) !== '4bd6c06830d294f5280593a6457de7e7e812e4fb598ccc432d9620afadff7061' ||
    hash(template) !== '20e7191a9da51e43e85ab56477b98027965af45577e0951fccb7a2f05c02e847') {
  throw new Error('홈페이지 사진 변환기 또는 캐릭터 원본의 버전을 확인해 주세요.');
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const base = await page.evaluate(async source => {
    const img = new Image();
    img.src = source;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 147;
    canvas.height = 107;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, 147, 107);
    return canvas.toDataURL('image/png').split(',')[1];
  }, 'data:image/png;base64,' + template.toString('base64'));
  const { owner } = await publicConfig();
  const module = [
    'export const ownerId = ' + JSON.stringify(owner),
    'export const templatePng = ' + JSON.stringify(base),
    'export const workerGzip = ' + JSON.stringify(gzipSync(worker, {level:9}).toString('base64')),
  ].join(';\n') + ';\n';
  await writeFile(new URL('../../supabase/functions/crevalue-photo-workshop/assets.ts', import.meta.url), module);
} finally {
  await browser.close();
}
