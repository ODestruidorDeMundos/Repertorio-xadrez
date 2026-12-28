import { mkdir, copyFile, writeFile } from 'node:fs/promises';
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


await writeFile(resolve(target, 'SOURCE.txt'), [
  'Stockfish.js 19.0.2 — engine WebAssembly distribuído sob GNU GPL v3.',
  'Licença: https://www.gnu.org/licenses/gpl-3.0.html',
  'Código-fonte correspondente: https://github.com/nmrugg/stockfish.js/tree/v19.0.2',
  'O motor é carregado como Web Worker separado; consulte a licença e o código-fonte do Stockfish.'
].join('\\n') + '\\n');
