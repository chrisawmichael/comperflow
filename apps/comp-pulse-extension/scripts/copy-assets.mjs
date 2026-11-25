import { cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(appRoot, 'dist');

await mkdir(dist, { recursive: true });
await cp(resolve(appRoot, 'manifest.json'), resolve(dist, 'manifest.json'));
await cp(resolve(appRoot, 'src/popup.html'), resolve(dist, 'popup.html'));
console.log('Copied manifest.json into dist/ — load unpacked from apps/comp-pulse-extension/dist');
