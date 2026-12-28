import { mkdir, copyFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, process.argv.includes('--public') ? 'public/stockfish' : 'dist/stockfish');
const cache = resolve(root, 'public/stockfish');
const sameDirectory = target === cache;
const release = 'https://github.com/nmrugg/stockfish.js/releases/download/v19.0.2/';
const files = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm'
];

await mkdir(target, { recursive: true });
for (const name of files) {
  const destination = resolve(target, name);
  try {
    if (sameDirectory) await access(destination);
    else await copyFile(resolve(cache, name), destination);
    continue;
  } catch { /* First build: download only the small single-threaded engine. */ }
  const response = await fetch(release + name);
  if (!response.ok) throw new Error('Não foi possível baixar ' + name + ' do Stockfish: HTTP ' + response.status);
  await writeFile(destination, Buffer.from(await response.arrayBuffer()));
}

const licensePath = resolve(target, 'Copying.txt');
try {
  if (sameDirectory) await access(licensePath);
  else await copyFile(resolve(cache, 'Copying.txt'), licensePath);
} catch {
  const response = await fetch('https://raw.githubusercontent.com/nmrugg/stockfish.js/v19.0.2/Copying.txt');
  if (!response.ok) throw new Error('Não foi possível baixar a licença GPL do Stockfish.');
  await writeFile(licensePath, await response.text());
}

await writeFile(resolve(target, 'SOURCE.txt'), [
  'Stockfish.js 19.0.2 — engine WebAssembly distribuído sob GNU GPL v3.',
  'Licença: https://www.gnu.org/licenses/gpl-3.0.html',
  'Código-fonte correspondente: https://github.com/nmrugg/stockfish.js/tree/v19.0.2',
  'O motor é carregado como Web Worker separado; consulte a licença e o código-fonte do Stockfish.'
].join('\n') + '\n');
