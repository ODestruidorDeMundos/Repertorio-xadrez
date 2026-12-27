import { normalizeFen } from './pgn.js';
import { formatExplorerMoveLabel } from './explorer.js';

function moveGames(move) {
  if (Number.isFinite(move?.games)) return Math.max(0, move.games);
  return Math.max(0, Number(move?.white ?? 0) + Number(move?.draws ?? 0) + Number(move?.black ?? 0));
}

function readStats(statsByFen, fen) {
  const key = normalizeFen(fen);
  if (statsByFen instanceof Map) return statsByFen.get(key) ?? statsByFen.get(fen) ?? null;
  return statsByFen?.[key] ?? statsByFen?.[fen] ?? null;
}

function collectNodes(graph) {
  const nodes = new Map();
  const paths = new Map();
  const queue = (graph?.roots ?? []).map(node => ({ node, path: [] }));
  const visited = new Set();
  while (queue.length) {
    const { node, path } = queue.shift();
    if (!node?.key || !node?.fen || visited.has(node.key)) continue;
    visited.add(node.key);
    if (!nodes.has(node.key)) nodes.set(node.key, node);
    paths.set(node.key, path);
    for (const edge of node.edges ?? []) {
      if (edge?.target && !visited.has(edge.target.key)) queue.push({ node: edge.target, path: [...path, edge.san] });
    }
  }
  for (const node of graph?.nodes ?? []) if (node?.key && node?.fen && !nodes.has(node.key)) nodes.set(node.key, node);
  return { nodes: [...nodes.values()], paths };
}

/**
 * Finds popular moves for the repertoire owner's side that are absent from
 * every path/transposition of the same normalized position.
 */
export function findExpansionSuggestions(graph, statsByFen, {
  repertoireColor = 'white',
  minFrequency = 0.01,
  minGames = 20,
  maxResults = 30,
  repertoirePositions = []
} = {}) {
  const { nodes, paths } = collectNodes(graph);
  const savedMovesByFen = new Map();
  for (const node of nodes) {
    const key = normalizeFen(node.fen);
    if (!savedMovesByFen.has(key)) savedMovesByFen.set(key, new Set());
    const saved = savedMovesByFen.get(key);
    for (const answer of node.position?.acceptedMoves ?? []) {
      if (answer?.uci) saved.add(String(answer.uci).trim().toLowerCase());
    }
    if (node.position?.expectedUci) saved.add(String(node.position.expectedUci).trim().toLowerCase());
    for (const edge of node.edges ?? []) if (edge?.uci) saved.add(String(edge.uci).trim().toLowerCase());
  }

  // IndexedDB may hold more than one card/record for the same FEN.
  // Include all accepted answers, not only the single node.position chosen by the graph.
  for (const position of repertoirePositions) {
    const fen = position?.fen ?? position?.positionKey;
    if (!fen) continue;
    const key = normalizeFen(fen);
    if (!savedMovesByFen.has(key)) savedMovesByFen.set(key, new Set());
    const saved = savedMovesByFen.get(key);
    const answers = position.acceptedMoves?.length
      ? position.acceptedMoves
      : position.expectedUci ? [{ uci: position.expectedUci }] : [];
    for (const answer of answers) if (answer?.uci) saved.add(String(answer.uci).trim().toLowerCase());
  }

  const bestByMove = new Map();
  const bestPathLengthByFen = new Map();
  for (const node of nodes) {
    const fen = node.fen;
    const side = String(fen).trim().split(/\s+/)[1];
    const isOwnerTurn = repertoireColor === 'both'
      || (repertoireColor === 'white' && side === 'w')
      || (repertoireColor === 'black' && side === 'b');
    const isStandardInitialPosition = paths.get(node.key)?.length === 0
      && fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w ');
    if (!isOwnerTurn || isStandardInitialPosition || !node.position?.id) continue;

    const snapshot = readStats(statsByFen, fen);
    const moves = Array.isArray(snapshot?.moves) ? snapshot.moves : [];
    if (!moves.length) continue;
    const totalFromMoves = moves.reduce((sum, move) => sum + moveGames(move), 0);
    const reportedTotal = Number(snapshot.total) || 0;
    const total = Math.max(reportedTotal, totalFromMoves);
    if (!total) continue;

    const fenKey = normalizeFen(fen);
    const saved = savedMovesByFen.get(fenKey) ?? new Set();
    const path = paths.get(node.key) ?? [];
    const previousPathLength = bestPathLengthByFen.get(fenKey);
    if (previousPathLength === undefined || path.length < previousPathLength) bestPathLengthByFen.set(fenKey, path.length);

    for (const move of moves) {
      const uci = String(move.uci ?? '').trim().toLowerCase();
      const games = moveGames(move);
      const frequency = games / total;
      if (!uci || saved.has(uci) || games < minGames || frequency < minFrequency) continue;
      const key = fenKey + '|' + uci;
      const candidate = {
        fen,
        nodeKey: node.key,
        positionId: node.position.id,
        uci,
        san: String(move.san ?? uci),
        label: formatExplorerMoveLabel(fen, String(move.san ?? uci)),
        games,
        frequency,
        whiteWins: Number(move.white ?? 0),
        draws: Number(move.draws ?? 0),
        blackWins: Number(move.black ?? 0),
        path
      };
      const previous = bestByMove.get(key);
      if (!previous || candidate.path.length < previous.path.length) bestByMove.set(key, candidate);
    }
  }

  return [...bestByMove.values()]
    .sort((a, b) => b.frequency - a.frequency || b.games - a.games)
    .slice(0, Math.max(1, maxResults));
}

/** Add one explicitly selected Lichess move while preserving FSRS and history. */
export function mergeExpansionSuggestion(position, suggestion) {
  if (!position?.id || !suggestion?.uci || !suggestion?.san) throw new Error('Sugestão ou posição inválida.');
  const current = position.acceptedMoves?.length
    ? position.acceptedMoves
    : position.expectedUci ? [{ san: position.expectedSan, uci: position.expectedUci }] : [];
  const uci = String(suggestion.uci).trim().toLowerCase();
  if (current.some(answer => String(answer.uci ?? '').trim().toLowerCase() === uci)) return position;
  const acceptedMoves = [...current, { san: suggestion.san, uci, source: 'lichess-expansion' }];
  return {
    ...position,
    acceptedMoves,
    expectedSan: position.expectedSan ?? acceptedMoves[0]?.san,
    expectedUci: position.expectedUci ?? acceptedMoves[0]?.uci,
    updatedAt: new Date().toISOString()
  };
}
