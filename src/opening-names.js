import { Chess } from 'chess.js';
import openingData from './data/chess-openings.tsv?raw';

function positionKey(fen) {
  const fields = String(fen ?? '').split(/\s+/).slice(0, 4);
  if (fields.length === 4) fields[3] = '-'; // Ignore non-capturable en-passant targets in FENs.
  return fields.join(' ');
}

const commonFamilies = new Map([
  ['Sicilian Defense', 'Defesa Siciliana'],
  [\"King's Pawn Game\", 'Abertura do Peão do Rei'],
  [\"Queen's Pawn Game\", 'Abertura do Peão da Dama'],
  ['French Defense', 'Defesa Francesa'],
  ['Caro-Kann Defense', 'Defesa Caro-Kann'],
  ['Nimzo-Indian Defense', 'Defesa Nimzo-Índia'],
  ["King's Indian Defense", 'Defesa Índia do Rei'],
  ["Queen's Indian Defense", 'Defesa Índia da Dama'],
  ['Slav Defense', 'Defesa Eslava'],
  ['Semi-Slav Defense', 'Defesa Semi-Eslava'],
  ['Grunfeld Defense', 'Defesa Grünfeld'],
  ['Dutch Defense', 'Defesa Holandesa'],
  ['Scandinavian Defense', 'Defesa Escandinava'],
  ['Pirc Defense', 'Defesa Pirc'],
  ['Modern Defense', 'Defesa Moderna'],
  ["Alekhine's Defense", 'Defesa Alekhine'],
  ['Benoni Defense', 'Defesa Benoni'],
  ['Ruy Lopez', 'Abertura Ruy López'],
  ['Italian Game', 'Abertura Italiana'],
  ['English Opening', 'Abertura Inglesa'],
  ['Catalan Opening', 'Abertura Catalã'],
  ['Réti Opening', 'Abertura Réti'],
  ['Vienna Game', 'Abertura Vienense'],
  ['Four Knights Game', 'Abertura dos Quatro Cavalos'],
  ["King's Gambit", 'Gambito do Rei'],
  ["Queen's Gambit", 'Gambito da Dama'],
  ['Benko Gambit', 'Gambito Benko'],
  ['Trompowsky Attack', 'Ataque Trompowsky'],
  ['Nimzo-Larsen Attack', 'Ataque Nimzo-Larsen']
]);

function translateOpeningName(value) {
  let name = String(value ?? '').trim();
  if (!name) return '';
  for (const [english, portuguese] of commonFamilies) {
    if (name === english) return portuguese;
    if (name.startsWith(english + ':')) {
      name = portuguese + name.slice(english.length);
      break;
    }
  }
  const replacements = [
    [/\bDefense\b/g, 'Defesa'],
    [/\bOpening\b/g, 'Abertura'],
    [/\bAttack\b/g, 'Ataque'],
    [/\bVariation\b/g, 'Variante'],
    [/\bGambit\b/g, 'Gambito'],
    [/\bAccepted\b/g, 'Aceito'],
    [/\bDeclined\b/g, 'Recusado'],
    [/\bSystem\b/g, 'Sistema'],
    [/\bExchange\b/g, 'da Troca'],
    [/\bFianchetto\b/g, 'Fianqueto'],
    [/\bCounterattack\b/g, 'Contra-ataque'],
    [/\bCountergambit\b/g, 'Contra-gambito'],
    [/\bGame\b/g, 'Partida']
  ];
  for (const [pattern, replacement] of replacements) name = name.replace(pattern, replacement);
  return name;
}

const positionNames = new Map();
const ecoFamilies = new Map();
for (const line of openingData.split(/\r?\n/).slice(1)) {
  if (!line) continue;
  const [eco, rawName, pgn] = line.split('\t');
  if (!eco || !rawName || !pgn) continue;
  if (!ecoFamilies.has(eco)) ecoFamilies.set(eco, rawName.split(':')[0].trim());
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    const key = positionKey(chess.fen());
    const current = positionNames.get(key);
    const candidate = { eco, name: translateOpeningName(rawName), plies: chess.history().length };
    if (!current || candidate.plies > current.plies || (candidate.plies === current.plies && candidate.name.length > current.name.length)) {
      positionNames.set(key, candidate);
    }
  } catch {
    // Ignore an invalid row in the bundled reference catalogue.
  }
}

/**
 * Identify the deepest named opening position reached in the actual game.
 * Position matching naturally recognizes transpositions.
 */
export function identifyOpening(moves = [], eco = '') {
  let match = null;
  for (const move of moves) {
    const candidate = positionNames.get(positionKey(move.after));
    if (candidate) match = candidate;
  }
  if (match) return { ...match, source: 'moves' };
  const code = String(eco ?? '').trim().toUpperCase();
  const family = ecoFamilies.get(code);
  if (family) return { eco: code, name: translateOpeningName(family), plies: 0, source: 'eco' };
  return null;
}

export { translateOpeningName };
