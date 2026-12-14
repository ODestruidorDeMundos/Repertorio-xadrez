import { Chess } from 'chess.js';
import { normalizeFen } from './pgn.js';

/** Resolve a SAN move sequence and scope the explorer graph to that position. */
export function scopeExplorerGraph(graph, moveSequence = '') {
  const input = String(moveSequence ?? '').trim();
  if (!input) return { graph, fen: null, label: 'Repertório inteiro' };

  const clean = input
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\.(?:\.\.)?/g, ' ');
  const tokens = clean.split(/\s+/).filter(token => token && !['*', '1-0', '0-1', '1/2-1/2'].includes(token));
  if (!tokens.length) throw new Error('Digite uma sequência de lances em notação SAN, por exemplo: 1. e4 e5 2. f4.');

  const chess = new Chess();
  for (const token of tokens) {
    try {
      const move = chess.move(token, { strict: false });
      if (!move) throw new Error('Lance inválido: ' + token);
    } catch {
      throw new Error('Não consegui interpretar o lance "' + token + '". Confira a sequência em notação SAN.');
    }
  }

  const fen = chess.fen();
  const roots = (graph?.nodes ?? []).filter(node => node?.fen && normalizeFen(node.fen) === normalizeFen(fen));
  if (!roots.length) {
    throw new Error('Essa posição não foi encontrada no repertório. Confira se a sequência digitada está cadastrada.');
  }

  const reachable = new Map();
  const pending = [...roots];
  while (pending.length) {
    const node = pending.pop();
    if (!node?.key || reachable.has(node.key)) continue;
    reachable.set(node.key, node);
    for (const edge of node.edges ?? []) pending.push(edge.target);
  }
  return {
    graph: { ...graph, roots, nodes: [...reachable.values()] },
    fen,
    label: tokens.join(' ')
  };
}
