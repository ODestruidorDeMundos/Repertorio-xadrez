import { readFile, writeFile } from 'node:fs/promises';
import { Chess } from 'chess.js';

const sourceUrl = new URL('../src/data/chess-openings.tsv', import.meta.url);
const outputUrl = new URL('../src/data/openings-index.json', import.meta.url);
const text = await readFile(sourceUrl, 'utf8');
const positions = {};
const ecoFamilies = {};

function positionKey(fen) {
  const fields = String(fen ?? '').split(/\s+/).slice(0, 4);
  if (fields.length === 4 && fields[3] !== '-') {
    try {
      const board = new Chess(String(fen));
      if (!board.moves({ verbose: true }).some(move => move.flags.includes('e'))) fields[3] = '-';
    } catch {
      fields[3] = '-';
    }
  }
  return fields.join(' ');
}

for (const line of text.split(/\r?\n/).slice(1)) {
  if (!line) continue;
  const [eco, name, pgn] = line.split('\t');
  if (!eco || !name || !pgn) continue;
  if (!ecoFamilies[eco]) ecoFamilies[eco] = name.split(':')[0].trim();
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const key = positionKey(chess.fen());
    const candidate = { eco, name, plies: chess.history().length };
    const current = positions[key];
    if (!current || candidate.plies > current.plies || (candidate.plies === current.plies && candidate.name.length > current.name.length)) {
      positions[key] = candidate;
    }
  } catch {
    // Ignore malformed entries from the reference catalogue.
  }
}

await writeFile(outputUrl, JSON.stringify({ positions, ecoFamilies }), 'utf8');
process.stdout.write('Opening index generated: ' + Object.keys(positions).length + ' positions.\n');
