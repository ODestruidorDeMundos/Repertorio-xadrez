import { Chess } from 'chess.js';
import { normalizeFen } from './pgn.js';

const START_FEN = new Chess().fen();

export function formatExplorerMoveLabel(fen, san) {
  const fields = String(fen ?? '').trim().split(/\s+/);
  const sideToMove = fields[1];
  const moveNumber = Number(fields[5]);
  if (!Number.isInteger(moveNumber) || moveNumber < 1 || !['w', 'b'].includes(sideToMove)) return san;
  return sideToMove === 'b' ? moveNumber + '... ' + san : moveNumber + '. ' + san;
}

function moveFromUci(chess, uci) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) });
  } catch {
    return null;
  }
}

/**
 * Builds a path-oriented tree. Equal positions reached by different move
 * orders remain separate path nodes; alternative paths point to the
 * corresponding node on the principal line instead of merging into it.
 */
export function findExplorerMoveEdges(graph, fen, uci, sourceKey = null) {
  const positionKey = normalizeFen(fen);
  const exact = sourceKey ? graph.byKey.get(sourceKey) : null;
  // A transposed position can be represented by multiple path nodes. Search
  // every node for the same board position so a move recorded on another
  // repertoire path is not incorrectly reported as outside the repertoire.
  const sources = graph.nodes.filter(node => normalizeFen(node.fen) === positionKey);
  if (exact && !sources.some(node => node.key === exact.key)) sources.unshift(exact);
  return sources.flatMap(node => node.edges.filter(edge => edge.uci === uci));
}

export function buildExplorerGraph(positions = []) {
  const cardsByFen = new Map();
  for (const position of positions) {
    const fen = position.fen ?? position.positionKey;
    if (fen) cardsByFen.set(normalizeFen(fen), position);
  }

  const groups = new Map();
  for (const position of positions) {
    const fen = position.fen ?? position.positionKey;
    if (!fen) continue;
    const lines = (position.lines ?? []).filter(line => line.uci && Array.isArray(line.replayMoves));
    if (lines.length) {
      for (const line of lines) {
        const id = (line.sourceGroupId ?? 'legacy') + '|' + line.game + '|' + line.path;
        if (!groups.has(id)) groups.set(id, { id, sourceGroupId: line.sourceGroupId ?? null, lineSelector: { sourceGroupId: line.sourceGroupId ?? null, game: Number(line.game) || 1, path: line.path ?? 'mainline', replayStartFen: line.replayStartFen ?? position.replayStartFen ?? START_FEN }, rootSan: line.rootSan ?? null, game: Number(line.game) || 1, path: line.path, startFen: line.replayStartFen ?? position.replayStartFen ?? START_FEN, records: [] });
        groups.get(id).records.push({ sequence: [...line.replayMoves, line.uci], position, line });
      }
    } else {
      const uci = position.expectedUci ?? position.acceptedMoves?.[0]?.uci;
      if (!uci) continue;
      const game = Number(position.sourceGames?.[0]) || 1;
      const legacyPath = position.lines?.[0]?.path ?? 'mainline';
      const id = 'legacy|' + game + '|' + legacyPath;
      if (!groups.has(id)) groups.set(id, { id, game, path: legacyPath, startFen: position.replayStartFen ?? START_FEN, records: [] });
      groups.get(id).records.push({ sequence: [...(position.replayMoves ?? []), uci], position, line: null });
    }
  }

  const orderedGroups = [...groups.values()].map(group => {
    group.records.sort((a, b) => a.sequence.length - b.sequence.length);
    group.sequence = group.records.reduce((best, item) => item.sequence.length > best.length ? item.sequence : best, []);
    return group;
  }).filter(group => group.sequence.length)
    .sort((a, b) => {
      const aFields = String(a.startFen ?? '').trim().split(/\s+/);
      const bFields = String(b.startFen ?? '').trim().split(/\s+/);
      const aPly = Math.max(1, Number(aFields[5]) || 1) * 2 - (aFields[1] === 'w' ? 1 : 0);
      const bPly = Math.max(1, Number(bFields[5]) || 1) * 2 - (bFields[1] === 'w' ? 1 : 0);
      return aPly - bPly || Number(b.path === 'mainline') - Number(a.path === 'mainline') || a.game - b.game || a.sequence.length - b.sequence.length;
    });

  const rootsByFen = new Map();
  const nodes = [];
  const byKey = new Map();
  const prefixNodes = new Map();
  const principalByFen = new Map();
  const principalRoots = new Set();
  const nodesByFen = new Map();
  const registerNode = node => {
    const key = normalizeFen(node.fen);
    if (!nodesByFen.has(key)) nodesByFen.set(key, []);
    nodesByFen.get(key).push(node);
  };
  const findNodeForFen = fen => {
    const matches = nodesByFen.get(normalizeFen(fen)) ?? [];
    return matches.find(node => node.primary) ?? matches[0] ?? null;
  };
  const ensureRoot = fen => {
    const fenKey = normalizeFen(fen);
    const existing = findNodeForFen(fen);
    if (existing) return existing;
    if (!rootsByFen.has(fenKey)) {
      const node = { key: 'root:' + fenKey, fen, position: cardsByFen.get(fenKey) ?? null, edges: [], primary: true };
      rootsByFen.set(fenKey, node); nodes.push(node); byKey.set(node.key, node);
      prefixNodes.set('root:' + fenKey, node);
      registerNode(node);
    }
    return rootsByFen.get(fenKey);
  };

  for (const group of orderedGroups) {
    const root = ensureRoot(group.startFen);
    const rootKey = normalizeFen(group.startFen);
    const isPrincipal = group.path === 'mainline' && !principalRoots.has(rootKey);
    if (isPrincipal) principalRoots.add(rootKey);
    let node = root;
    const chess = new Chess(group.startFen);
    const prefix = [];
    for (const uci of group.sequence) {
      const sourceFen = chess.fen();
      const move = moveFromUci(chess, uci);
      if (!move) break;
      prefix.push(uci);
      const targetFen = chess.fen();
      const targetFenKey = normalizeFen(targetFen);
      const sourceCard = cardsByFen.get(normalizeFen(sourceFen));
      const targetPrincipal = principalByFen.get(targetFenKey);
      const edge = {
        uci, san: move.san, from: move.from, to: move.to, fen: targetFen, sourceGroupId: group.sourceGroupId, lineSelector: group.lineSelector ? { ...group.lineSelector, prefixUci: [...prefix] } : null, rootSan: group.rootSan,
        source: node, annotations: [...(sourceCard?.annotations ?? [])],
        comments: [...(sourceCard?.comments ?? [])],
        sourceGames: [...(sourceCard?.sourceGames ?? [group.game])],
        target: null, transposition: false
      };

      const prefixKey = normalizeFen(group.startFen) + '|' + prefix.join(' ');
      const existingPathTarget = prefixNodes.get(prefixKey);
      if (!isPrincipal && targetPrincipal && targetPrincipal !== node && !existingPathTarget) {
        edge.target = targetPrincipal;
        edge.transposition = true;
        const existingEdge = node.edges.find(item => item.uci === uci && item.target?.key === targetPrincipal.key);
        if (!existingEdge) node.edges.push(edge);
        else if (group.lineSelector) {
          existingEdge.lineSources ??= [];
          const selector = { ...group.lineSelector, prefixUci: [...prefix] };
          if (!existingEdge.lineSources.some(item => item.sourceGroupId === selector.sourceGroupId && item.game === selector.game && item.path === selector.path)) {
            existingEdge.lineSources.push(selector);
          }
        }
        node = targetPrincipal;
        continue;
      }

      let target = existingPathTarget;
      if (!target) {
        target = {
          key: 'path:' + normalizeFen(group.startFen) + ':' + prefix.join('-'),
          fen: targetFen,
          position: cardsByFen.get(targetFenKey) ?? null,
          lineSelector: group.lineSelector ? { ...group.lineSelector, prefixUci: [...prefix] } : null,
          edges: [],
          primary: isPrincipal
        };
        prefixNodes.set(prefixKey, target);
        nodes.push(target); byKey.set(target.key, target);
        registerNode(target);
      }
      edge.target = target;
      edge.lineSources = group.lineSelector ? [{ ...group.lineSelector, prefixUci: [...prefix] }] : [];
      const existingEdge = node.edges.find(item => item.uci === uci && item.target?.key === target.key);
      if (!existingEdge) node.edges.push(edge);
      else if (group.lineSelector) {
        existingEdge.lineSources ??= existingEdge.lineSelector ? [existingEdge.lineSelector] : [];
        const selector = { ...group.lineSelector, prefixUci: [...prefix] };
        if (!existingEdge.lineSources.some(item => item.sourceGroupId === selector.sourceGroupId && item.game === selector.game && item.path === selector.path)) {
          existingEdge.lineSources.push(selector);
        }
        existingEdge.sourceGames = [...new Set([...(existingEdge.sourceGames ?? []), ...(edge.sourceGames ?? [])])];
      }
      node = target;
      if (isPrincipal && !principalByFen.has(targetFenKey)) principalByFen.set(targetFenKey, target);
    }
  }

  // Keep standalone cards with replay origins visible even when no legal
  // replay sequence could be assembled for them. Connected origins were
  // already attached to an existing node by ensureRoot above.
  for (const position of positions) {
    if (position.replayStartFen) ensureRoot(position.replayStartFen);
    else if (Number(position.ply) === 1 && position.fen) ensureRoot(position.fen);
  }

  // Include explicitly accepted alternatives (for example, a move selected
  // from expansion suggestions) even when they were not present in imported PGNs.
  const nodesToAugment = [...nodes];
  const firstNodeByFen = new Map();
  for (const node of nodesToAugment) {
    const key = normalizeFen(node.fen);
    if (!firstNodeByFen.has(key)) firstNodeByFen.set(key, node);
  }
  for (const source of nodesToAugment) {
    const answers = source.position?.acceptedMoves?.length
      ? source.position.acceptedMoves
      : source.position?.expectedUci ? [{ san: source.position.expectedSan, uci: source.position.expectedUci }] : [];
    for (const answer of answers) {
      const uci = String(answer.uci ?? '').trim().toLowerCase();
      if (!uci || source.edges.some(edge => edge.uci === uci)) continue;
      const chess = new Chess(source.fen);
      const move = moveFromUci(chess, uci);
      if (!move) continue;
      const targetFen = chess.fen();
      const targetFenKey = normalizeFen(targetFen);
      let target = principalByFen.get(targetFenKey) ?? firstNodeByFen.get(targetFenKey) ?? null;
      const isTransposition = Boolean(target);
      if (!target) {
        target = {
          key: 'accepted:' + source.key + ':' + uci,
          fen: targetFen,
          position: cardsByFen.get(targetFenKey) ?? null,
          edges: [],
          primary: false
        };
        nodes.push(target);
        byKey.set(target.key, target);
        firstNodeByFen.set(targetFenKey, target);
        registerNode(target);
      }
      source.edges.push({
        uci,
        san: move.san,
        from: move.from,
        to: move.to,
        fen: targetFen,
        source,
        annotations: [...(source.position?.annotations ?? [])],
        comments: [...(source.position?.comments ?? [])],
        sourceGames: [...(source.position?.sourceGames ?? [])],
        lineSelector: source.lineSelector
          ? { ...source.lineSelector, prefixUci: [...source.lineSelector.prefixUci, uci] }
          : source.position?.replayStartFen && Array.isArray(source.position?.replayMoves)
            ? {
                sourceGroupId: null,
                game: Number(source.position.sourceGames?.[0]) || 1,
                path: 'mainline',
                replayStartFen: source.position.replayStartFen,
                prefixUci: [...source.position.replayMoves, uci]
              }
            : null,
        target,
        transposition: isTransposition
      });
    }
  }

  const roots = [...rootsByFen.values()];
  return { roots, nodes, byKey, principalByFen };
}

/** Count stored cards once, even when the path-oriented tree repeats them. */
export function countUniqueExplorerPositions(graph) {
  const ids = new Set();
  for (const node of graph?.nodes ?? []) {
    if (!node?.position) continue;
    const position = node.position;
    ids.add(position.id ?? normalizeFen(position.fen ?? position.positionKey ?? node.fen));
  }
  return ids.size;
}
