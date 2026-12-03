import { cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(appRoot, 'dist');

await mkdir(dist, { recursive: true });
await cp(resolve(appRoot, 'manifest.json'), resolve(dist, 'manifest.json'));
await cp(resolve(appRoot, 'src/popup.html'), resolve(dist, 'popup.html'));
await cp(resolve(appRoot, 'src/icons'), resolve(dist, 'icons'), { recursive: true });
console.log('Copied manifest.json, popup.html and icons/ into dist/ — load unpacked from apps/comperflow-extension/dist');
