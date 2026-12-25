import { parse } from '@echecs/pgn';
import { Chess } from 'chess.js';
import { activeDeletedMoveUcis, restoreImportedMoves } from './move-tombstones.js';

const PIECE = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `pos-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Ignore move counters: they do not change the legal position. */
export function normalizeFen(fen) {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error('FEN incompleta.');
  return parts.slice(0, 4).join(' ');
}

function fromMatches(moveFrom, disambiguation) {
  if (!disambiguation) return true;
  if (disambiguation.length === 2) return moveFrom === disambiguation;
  if (disambiguation.length === 1) return moveFrom[0] === disambiguation || moveFrom[1] === disambiguation;
  return false;
}

/** Resolve a parsed SAN descriptor against the legal move list for this exact position. */
function resolveLegalMove(chess, notation) {
  const candidates = chess.moves({ verbose: true }).filter(move => {
    if (notation.castling) {
      return notation.long ? move.san === 'O-O-O' : move.san === 'O-O';
    }
    if (move.to !== notation.to || move.piece !== PIECE[notation.piece]) return false;
    if (!fromMatches(move.from, notation.from)) return false;
    const givesCheck = move.san.endsWith('+') || move.san.endsWith('#');
    const givesMate = move.san.endsWith('#');
    if (notation.check && !givesCheck) return false;
    if (notation.checkmate && !givesMate) return false;
    const capture = move.isCapture() || move.isEnPassant();
    if (Boolean(notation.capture) !== capture) return false;
    if ((move.promotion ?? undefined) !== (notation.promotion ? PIECE[notation.promotion] : undefined)) return false;
    return true;
  });
  if (candidates.length !== 1) {
    throw new Error(candidates.length ? 'Notação ambígua na posição.' : `Lance ilegal ou incompatível com a posição: ${notation.piece} ${notation.to ?? 'roque'}.`);
  }
  return candidates[0];
}

function addPosition(index, fen, move, metadata, branchPath, notation) {
  const key = normalizeFen(fen);
  let position = index.get(key);
  if (!position) {
    position = {
      id: makeId(), positionKey: key, fen,
      expectedSan: move.san,
      expectedUci: move.from + move.to + (move.promotion ?? ''),
      acceptedMoves: [],
      ply: metadata.ply, color: move.color,
      opening: metadata.opening,
      replayStartFen: metadata.replayStartFen ?? null,
      replayMoves: metadata.replayMoves ?? [],
      sourceGames: [], lines: [], continuations: [], comments: [], annotations: [],
      schedule: null, lapses: 0, reps: 0,
      createdAt: new Date().toISOString()
    };
    index.set(key, position);
  }
  const uci = move.from + move.to + (move.promotion ?? '');
  if (!position.acceptedMoves.some(answer => answer.uci === uci)) {
    position.acceptedMoves.push({ san: move.san, uci });
  }
  if (!position.sourceGames.includes(metadata.gameIndex + 1)) position.sourceGames.push(metadata.gameIndex + 1);
  if (notation?.comment && !position.comments.includes(notation.comment)) position.comments.push(notation.comment);
  for (const annotation of notation?.annotations ?? []) {
    if (!position.annotations.includes(annotation)) position.annotations.push(annotation);
  }
  const line = {
    game: metadata.gameIndex + 1,
    path: branchPath,
    replayStartFen: metadata.replayStartFen ?? new Chess().fen(),
    replayMoves: [...(metadata.replayMoves ?? [])],
    uci,
    san: move.san,
    fen,
    sourceGroupId: metadata.sourceGroupId ?? null,
    rootUci: metadata.rootUci ?? null,
    rootSan: metadata.rootSan ?? null
  };
  if (!position.lines.some(item => item.sourceGroupId === line.sourceGroupId && item.game === line.game && item.path === line.path)) position.lines.push(line);
  // Compatibility with earlier V3 cards: first accepted move remains the display default.
  position.expectedSan = position.acceptedMoves[0].san;
  position.expectedUci = position.acceptedMoves[0].uci;
  return position;
}

function walkNotationList(chess, notationList, metadata, branchPath, index, plyState, initialPreviousMove = null, replayContext = null) {
  let previousMove = initialPreviousMove;
  const replayStartFen = replayContext?.startFen ?? metadata.replayStartFen ?? new Chess().fen();
  let replayMovesSoFar = [...(replayContext?.moves ?? [])];
  for (const tuple of notationList ?? []) {
    const [moveNumber, whiteMove, blackMove] = tuple;
    for (const notation of [whiteMove, blackMove]) {
      if (!notation) continue;
      const before = chess.fen();
      const replayMoves = [...replayMovesSoFar];
      const legal = resolveLegalMove(chess, notation);
      const played = chess.move({ from: legal.from, to: legal.to, promotion: legal.promotion });
      if (!played) throw new Error(`Falha ao aplicar ${legal.san}.`);
      plyState.value += 1;
      const position = addPosition(index, before, played, {
        ...metadata,
        ply: (moveNumber - 1) * 2 + (played.color === 'w' ? 1 : 2),
        replayStartFen,
        replayMoves
      }, branchPath, notation);
      const playedUci = played.from + played.to + (played.promotion ?? '');
      const previousMoveBeforeCurrent = previousMove;
      if (previousMove) {
        const continuation = {
          afterUci: previousMove.uci,
          replySan: played.san,
          replyUci: playedUci,
          resultingFen: chess.fen(),
          game: metadata.gameIndex + 1,
          path: branchPath,
          sourceGroupId: metadata.sourceGroupId ?? null
        };
        if (!previousMove.position.continuations.some(item => item.afterUci === continuation.afterUci && item.replyUci === continuation.replyUci && item.resultingFen === continuation.resultingFen && item.sourceGroupId === continuation.sourceGroupId)) {
          previousMove.position.continuations.push(continuation);
        }
      }
      previousMove = { position, uci: playedUci };
      replayMovesSoFar.push(playedUci);

      // A RAV is an alternative to this move, so it starts from the pre-move FEN.
      for (let variantIndex = 0; variantIndex < (notation.variants ?? []).length; variantIndex += 1) {
        const branch = new Chess(before);
        const nextPath = `${branchPath} / ${moveNumber}${played.color === 'w' ? '.' : '...'} ${played.san} → var ${variantIndex + 1}`;
        walkNotationList(branch, notation.variants[variantIndex], metadata, nextPath, index, { value: plyState.value }, previousMoveBeforeCurrent, { startFen: replayStartFen, moves: replayMoves });
      }
    }
  }
}

/**
 * Parse multi-game PGN including recursive RAVs, comments and NAGs.
 * Every move is replayed against chess.js legal moves before a card is emitted.
 * Transpositions are merged by canonical FEN while preserving all accepted UCI moves.
 */
export function parsePgnCollection(source, { importId = null } = {}) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('O arquivo PGN está vazio.');
  const errors = [];
  const warnings = [];
  const games = parse(source, {
    onError(error) { errors.push({ game: null, message: error.message, line: error.line, column: error.column }); },
    onWarning(warning) { warnings.push({ message: warning.message, line: warning.line, column: warning.column }); }
  });
  if (!games.length) return { games: [], errors: errors.length ? errors : [{ game: null, message: 'Nenhuma partida PGN reconhecida.' }], warnings, positions: [] };

  const index = new Map();
  const validGames = [];
  games.forEach((game, gameIndex) => {
    try {
      const gameIndexMap = new Map();
      const headers = game.meta ?? {};
      const initialFen = headers.FEN && headers.SetUp === '1' ? headers.FEN : undefined;
      const chess = initialFen ? new Chess(initialFen) : new Chess();
      const firstNotation = (game.moves ?? []).flatMap(tuple => [tuple[1], tuple[2]]).find(Boolean);
      const firstLegal = firstNotation ? resolveLegalMove(chess, firstNotation) : null;
      const sourceGroupId = importId ? `${importId}:${gameIndex + 1}` : null;
      walkNotationList(chess, game.moves, {
        gameIndex,
        sourceGroupId,
        rootUci: firstLegal ? firstLegal.from + firstLegal.to + (firstLegal.promotion ?? '') : null,
        rootSan: firstLegal?.san ?? null,
        opening: headers.Opening ?? headers.ECO ?? 'Sem classificação',
        replayStartFen: initialFen ?? new Chess().fen()
      }, 'mainline', gameIndexMap, { value: 0 });
      if (!gameIndexMap.size && !game.moves?.length) {
        throw new Error('A partida não contém lances.');
      }
      for (const [key, incoming] of gameIndexMap) {
        const existing = index.get(key);
        if (!existing) index.set(key, incoming);
        else {
          existing.acceptedMoves = [...existing.acceptedMoves, ...incoming.acceptedMoves.filter(answer => !existing.acceptedMoves.some(old => old.uci === answer.uci))];
          existing.sourceGames = [...new Set([...existing.sourceGames, ...incoming.sourceGames])];
          if (!existing.replayMoves?.length && incoming.replayMoves?.length) {
            existing.replayStartFen = incoming.replayStartFen;
            existing.replayMoves = incoming.replayMoves;
          }
          existing.continuations = [...(existing.continuations ?? []), ...(incoming.continuations ?? []).filter(item => !(existing.continuations ?? []).some(old => old.afterUci === item.afterUci && old.replyUci === item.replyUci && old.resultingFen === item.resultingFen && old.sourceGroupId === item.sourceGroupId))];
          existing.lines.push(...incoming.lines.filter(line => !existing.lines.some(old => old.sourceGroupId === line.sourceGroupId && old.game === line.game && old.path === line.path)));
          existing.comments = [...new Set([...existing.comments, ...incoming.comments])];
          existing.annotations = [...new Set([...existing.annotations, ...incoming.annotations])];
        }
      }
      validGames.push({
        headers,
        result: game.result,
        moveCount: game.moves.reduce((sum, tuple) => sum + Number(Boolean(tuple[1])) + Number(Boolean(tuple[2])), 0)
      });
    } catch (error) {
      errors.push({ game: gameIndex + 1, message: error.message });
    }
  });

  const positions = [...index.values()];
  return { games: validGames, errors, warnings, positions };
}

/** Merge imported answers into existing cards without resetting FSRS history. */
export function mergePosition(existing, incoming) {
  if (!existing) return incoming;
  const acceptedMoves = [...(existing.acceptedMoves ?? [{ san: existing.expectedSan, uci: existing.expectedUci }])];
  for (const answer of incoming.acceptedMoves ?? []) {
    if (!acceptedMoves.some(item => item.uci === answer.uci)) acceptedMoves.push(answer);
  }
  const moveTombstones = restoreImportedMoves(existing, incoming);
  const deletedMoveUcis = activeDeletedMoveUcis(moveTombstones);
  const deletedMoves = new Set(deletedMoveUcis);
  const merged = {
    ...existing,
    moveTombstones,
    deletedMoveUcis,
    acceptedMoves,
    expectedSan: acceptedMoves[0].san,
    expectedUci: acceptedMoves[0].uci,
    replayStartFen: existing.replayMoves?.length ? existing.replayStartFen : incoming.replayStartFen,
    replayMoves: existing.replayMoves?.length ? existing.replayMoves : (incoming.replayMoves ?? []),
    sourceGames: [...new Set([...(existing.sourceGames ?? []), ...(incoming.sourceGames ?? [])])],
    continuations: [...(existing.continuations ?? []), ...(incoming.continuations ?? []).filter(item => !(existing.continuations ?? []).some(old => old.afterUci === item.afterUci && old.replyUci === item.replyUci && old.resultingFen === item.resultingFen && old.sourceGroupId === item.sourceGroupId))].filter(item => !deletedMoves.has(String(item.afterUci))),
    lines: [...(existing.lines ?? []).filter(old => !(incoming.lines ?? []).some(line => line.sourceGroupId === old.sourceGroupId && line.game === old.game && line.path === old.path)), ...(incoming.lines ?? [])].filter(line => !deletedMoves.has(String(line.uci))),
    comments: [...new Set([...(existing.comments ?? []), ...(incoming.comments ?? [])])],
    annotations: [...new Set([...(existing.annotations ?? []), ...(incoming.annotations ?? [])])]
  };
  // PGN metadata is part of the synchronized position payload too. Advance
  // its version when imported lines/comments/continuations change, but keep
  // per-move FSRS timestamps and schedules untouched.
  const syncedContent = record => JSON.stringify({
    acceptedMoves: record.acceptedMoves ?? [],
    replayStartFen: record.replayStartFen ?? null,
    replayMoves: record.replayMoves ?? [],
    sourceGames: record.sourceGames ?? [],
    continuations: record.continuations ?? [],
    lines: record.lines ?? [],
    comments: record.comments ?? [],
    annotations: record.annotations ?? []
  });
  if (syncedContent(merged) !== syncedContent(existing)) {
    const stamp = new Date().toISOString();
    merged.updatedAt = stamp;
    if (Array.isArray(existing.moveCards)) merged.moveCardsUpdatedAt = stamp;
  }
  return merged;
}

/** A transposition is shared only inside the same repertoire. */
export function repertoirePositionKey(repertoireId, fen) {
  if (!repertoireId) throw new Error('Identificador do repertório obrigatório.');
  return `${repertoireId}::${normalizeFen(fen)}`;
}
