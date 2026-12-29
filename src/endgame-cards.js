import { Chess } from 'chess.js';
import { LEGACY_REPERTOIRE_ID } from './storage.js';

const id = () => globalThis.crypto?.randomUUID?.() ?? `endgame-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function mirrorEndgameFen(fen) {
  const parts = String(fen ?? '').trim().split(/\s+/);
  if (parts.length < 4) throw new Error('FEN incompleta.');
  const placement = parts[0].split('/').reverse().map(rank =>
    [...rank].map(piece => /[a-z]/.test(piece) ? piece.toUpperCase() : /[A-Z]/.test(piece) ? piece.toLowerCase() : piece).join('')
  ).join('/');
  const turn = parts[1] === 'w' ? 'b' : 'w';
  const rights = parts[2] === '-' ? '-' : [
    parts[2].includes('k') ? 'K' : '',
    parts[2].includes('q') ? 'Q' : '',
    parts[2].includes('K') ? 'k' : '',
    parts[2].includes('Q') ? 'q' : ''
  ].join('') || '-';
  const ep = parts[3] === '-' ? '-' : parts[3][0] + String(9 - Number(parts[3][1]));
  return [placement, turn, rights, ep, parts[4] ?? '0', parts[5] ?? '1'].join(' ');
}

export function buildEndgameCard(input, existing = null) {
  const title = String(input.title ?? '').trim();
  const question = String(input.question ?? '').trim();
  const theme = String(input.theme ?? '').trim();
  const difficulty = String(input.difficulty ?? 'intermediate');
  const fen = String(input.fen ?? '').trim();
  const solutionPgn = String(input.solutionPgn ?? '').trim();
  if (!title) throw new Error('Dê um título ao card.');
  if (!question) throw new Error('Escreva a pergunta do exercício.');
  let start;
  try { start = new Chess(fen); } catch (error) { throw new Error('FEN inválida: ' + error.message); }
  const initialFen = start.fen();
  const solution = new Chess(initialFen);
  try {
    if (solutionPgn) {
      const body = solutionPgn.replace(/^\s*(?:\[[^\]]+\]\s*)+/, '');
      solution.loadPgn('[SetUp "1"]\n[FEN "' + initialFen + '"]\n\n' + body, { strict: false });
    }
  } catch (error) {
    throw new Error('A solução contém PGN ou lance ilegal: ' + error.message);
  }
  const comments = solution.getComments();
  const replay = new Chess(initialFen);
  const moves = solution.history({ verbose: true }).map(move => {
    const played = replay.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
    return {
      uci: played.from + played.to + (played.promotion ?? ''),
      san: played.san,
      fen: replay.fen(),
      comment: comments.find(item => item.fen === replay.fen())?.comment ?? ''
    };
  });
  const now = new Date().toISOString();
  return {
    ...(existing ?? {}),
    id: existing?.id ?? id(),
    contentType: 'endgame',
    repertoireId: LEGACY_REPERTOIRE_ID,
    title,
    question,
    theme,
    difficulty: ['beginner', 'intermediate', 'advanced'].includes(difficulty) ? difficulty : 'intermediate',
    fen: initialFen,
    positionKey: initialFen.split(/\s+/).slice(0, 4).join(' '),
    solutionPgn,
    solutionMoves: moves,
    solutionComment: String(input.solutionComment ?? '').trim(),
    mirrorEnabled: Boolean(input.mirrorEnabled),
    orientationMode: input.orientationMode === 'random' ? 'random' : 'white',
    acceptedMoves: [],
    moveCards: [],
    moveCardsUpdatedAt: now,
    schedule: existing?.schedule ?? null,
    reps: Number(existing?.reps) || 0,
    lapses: Number(existing?.lapses) || 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };
}

export function validateEndgameFen(fen) {
  try { return new Chess(String(fen ?? '').trim()).fen(); }
  catch (error) { throw new Error('FEN inválida: ' + error.message); }
}
