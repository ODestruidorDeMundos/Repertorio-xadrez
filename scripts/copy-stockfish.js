import { mkdir, copyFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'node_modules/stockfish');
const target = resolve(root, process.argv.includes('--public') ? 'public/stockfish' : 'dist/stockfish');
const files = [
  'bin/stockfish-19-lite-single.js',
  'bin/stockfish-19-lite-single.wasm',
  'Copying.txt'
];

await mkdir(target, { recursive: true });
for (const file of files) {
  const outputName = file.split('/').at(-1);
  await copyFile(resolve(source, file), resolve(target, outputName));
}
