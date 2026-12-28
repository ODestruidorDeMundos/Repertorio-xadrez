import { Chess } from 'chess.js';

const ENGINE_FILE = 'stockfish-19-lite-single.js';

/** Convert a white-perspective engine score into a concise human evaluation. */
export function describeStockfishEvaluation(scoreCp, mate, balanceThresholdCp = 25) {
  if (mate !== null && mate !== undefined) {
    if (mate > 0) return { key: 'white', label: 'Mate forçado para as Brancas' };
    if (mate < 0) return { key: 'black', label: 'Mate forçado para as Negras' };
    return { key: 'draw', label: 'Mate/resultado forçado' };
  }
  if (scoreCp === null || scoreCp === undefined || !Number.isFinite(Number(scoreCp))) {
    return { key: 'unknown', label: 'Vantagem ainda não determinada' };
  }
  const score = Number(scoreCp);
  if (Math.abs(score) < balanceThresholdCp) return { key: 'equal', label: 'Posição equilibrada' };
  return score > 0
    ? { key: 'white', label: 'Vantagem das Brancas' }
    : { key: 'black', label: 'Vantagem das Negras' };
}


const active = { worker: null, reject: null };

export function parseStockfishInfo(line) {
  if (!String(line).startsWith('info ')) return null;
  const read = pattern => line.match(pattern)?.[1];
  const depth = Number(read(/\bdepth (\d+)/) ?? 0);
  const multipv = Number(read(/\bmultipv (\d+)/) ?? 1);
  const cp = read(/\bscore cp (-?\d+)/);
  const mate = read(/\bscore mate (-?\d+)/);
  const nodes = Number(read(/\bnodes (\d+)/) ?? 0);
  const timeMs = Number(read(/\btime (\d+)/) ?? 0);
  const nps = Number(read(/\bnps (\d+)/) ?? 0);
  const pv = read(/\bpv (.+)$/)?.trim().split(/\s+/) ?? [];
  if (!cp && !mate && !depth) return null;
  return { depth, multipv, cp: cp ? Number(cp) : null, mate: mate ? Number(mate) : null, nodes, timeMs, nps, pv };
}
function moveToSan(chess, uci) {
  if (!uci || uci === '0000') return null;
  const moves = chess.moves({ verbose: true });
  const move = moves.find(item => item.from === uci.slice(0,2) && item.to === uci.slice(2,4)
    && (item.promotion ?? '') === (uci[4] ?? ''));
  return move ? chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) }).san : null;
}

function formatPrincipalVariation(fen, uciMoves) {
  const chess = new Chess(fen);
  const san = [];
  for (const uci of uciMoves) {
    const notation = moveToSan(chess, uci);
    if (!notation) break;
    san.push(notation);
  }
  return san;
}

export function stopStockfishAnalysis() {
  if (!active.worker) return false;
  const worker = active.worker;
  active.worker = null;
  worker.terminate();
  const reject = active.reject;
  active.reject = null;
  reject?.(new Error('Análise interrompida.'));
  return true;
}

export function analyzeStockfishPosition(fen, { depth = 14, onInfo = () => {} } = {}) {
  stopStockfishAnalysis();
  if (typeof Worker === 'undefined') return Promise.reject(new Error('Este navegador não oferece suporte a Web Workers.'));
  const workerUrl = new URL(import.meta.env.BASE_URL + 'stockfish/' + ENGINE_FILE, window.location.origin);
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl);
    active.worker = worker;
    active.reject = reject;
    let ready = false;
    const latestByLine = new Map();
    const finish = (error, value) => {
      if (active.worker === worker) active.worker = null;
      if (active.reject === reject) active.reject = null;
      worker.terminate();
      if (error) reject(error); else resolve(value);
    };
    worker.addEventListener('error', event => finish(new Error(event.message || 'Falha ao carregar o Stockfish.')));
    worker.addEventListener('message', event => {
      const line = String(event.data ?? '').trim();
      if (line === 'uciok') { worker.postMessage('isready'); return; }
      if (line === 'readyok' && !ready) {
        ready = true;
        worker.postMessage('setoption name Threads value 1');
        worker.postMessage('setoption name Hash value 32');
        worker.postMessage('setoption name MultiPV value 3');
        worker.postMessage('ucinewgame');
        worker.postMessage('position fen ' + fen);
        worker.postMessage('go depth ' + Math.max(8, Math.min(20, Number(depth) || 14)));
        return;
      }
      const info = parseStockfishInfo(line);
      if (info) {
        latestByLine.set(info.multipv, info);
        const whitePerspective = fen.trim().split(/\s+/)[1] === 'b' ? -1 : 1;
        const variations = [...latestByLine.values()].sort((a, b) => a.multipv - b.multipv).map(item => ({
          multipv: item.multipv,
          cp: item.cp === null ? null : item.cp * whitePerspective,
          mate: item.mate === null ? null : item.mate * whitePerspective,
          depth: item.depth,
          pv: formatPrincipalVariation(fen, item.pv)
        }));
        onInfo({
          depth: info.depth,
          cp: info.cp === null ? null : info.cp * whitePerspective,
          mate: info.mate === null ? null : info.mate * whitePerspective,
          nodes: info.nodes,
          timeMs: info.timeMs,
          nps: info.nps,
          variations
        });
      }
      const best = line.match(/^bestmove (\S+)(?: ponder (\S+))?/);
      if (!best) return;
      const whitePerspective = fen.trim().split(/\s+/)[1] === 'b' ? -1 : 1;
      const variations = [...latestByLine.values()].sort((a, b) => a.multipv - b.multipv).map(item => ({
        multipv: item.multipv,
        cp: item.cp === null ? null : item.cp * whitePerspective,
        mate: item.mate === null ? null : item.mate * whitePerspective,
        depth: item.depth,
        pv: formatPrincipalVariation(fen, item.pv)
      }));
      const primary = latestByLine.get(1) ?? latestByLine.values().next().value;
      const chess = new Chess(fen);
      const bestSan = moveToSan(chess, best[1]);
      finish(null, {
        bestMove: best[1],
        bestSan,
        scoreCp: primary?.cp === null || primary?.cp === undefined ? null : primary.cp * whitePerspective,
        mate: primary?.mate === null || primary?.mate === undefined ? null : primary.mate * whitePerspective,
        depth: primary?.depth ?? Number(depth),
        nodes: primary?.nodes ?? 0,
        timeMs: primary?.timeMs ?? 0,
        nps: primary?.nps ?? 0,
        pv: formatPrincipalVariation(fen, primary?.pv ?? [best[1]]),
        variations
      });
    });
    worker.postMessage('uci');
  });
}
