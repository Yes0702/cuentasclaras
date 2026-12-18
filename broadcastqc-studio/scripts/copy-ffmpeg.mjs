// Copia los núcleos de FFmpeg WASM a /public/ffmpeg para servirlos desde el mismo
// origen (necesario para COOP/COEP en GitHub Pages y para que la PWA funcione offline).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  { from: 'node_modules/@ffmpeg/core/dist/esm', to: 'public/ffmpeg/st' },
  { from: 'node_modules/@ffmpeg/core-mt/dist/esm', to: 'public/ffmpeg/mt' },
];

for (const { from, to } of targets) {
  const src = resolve(root, from);
  const dest = resolve(root, to);
  if (!existsSync(src)) {
    console.error(`[copy-ffmpeg] No se encontró ${from}. Ejecuta "npm install" primero.`);
    process.exit(1);
  }
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log(`[copy-ffmpeg] ${from} -> ${to}`);
}
