import { Chess } from 'chess.js';

const ENGINE_FILE = 'stockfish-19-lite-single.js';
const active = { worker: null, reject: null };

export function parseStockfishInfo(line) {
  if (!String(line).startsWith('info ')) return null;
  const depth = Number(line.match(/\\bdepth (\\d+)/)?.[1] ?? 0);
  const cp = line.match(/\\bscore cp (-?\\d+)/);
  const mate = line.match(/\\bscore mate (-?\\d+)/);
  const pv = line.match(/\\bpv (.+)$/)?.[1]?.trim().split(/\\s+/) ?? [];
  if (!cp && !mate && !depth) return null;
  return { depth, cp: cp ? Number(cp[1]) : null, mate: mate ? Number(mate[1]) : null, pv };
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
    let latest = null;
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
        worker.postMessage('ucinewgame');
        worker.postMessage('position fen ' + fen);
        worker.postMessage('go depth ' + Math.max(8, Math.min(20, Number(depth) || 14)));
        return;
      }
      const info = parseStockfishInfo(line);
      if (info) {
        latest = info;
        const whitePerspective = fen.trim().split(/\\s+/)[1] === 'b' ? -1 : 1;
        onInfo({ ...info, cp: info.cp === null ? null : info.cp * whitePerspective, mate: info.mate === null ? null : info.mate * whitePerspective });
      }
      const best = line.match(/^bestmove (\\S+)(?: ponder (\\S+))?/);
      if (!best) return;
      const chess = new Chess(fen);
      const bestSan = moveToSan(chess, best[1]);
      const pvSan = formatPrincipalVariation(fen, latest?.pv ?? [best[1]]);
      const whitePerspective = fen.trim().split(/\\s+/)[1] === 'b' ? -1 : 1;
      finish(null, {
        bestMove: best[1],
        bestSan,
        scoreCp: latest?.cp === null || latest?.cp === undefined ? null : latest.cp * whitePerspective,
        mate: latest?.mate === null || latest?.mate === undefined ? null : latest.mate * whitePerspective,
        depth: latest?.depth ?? Number(depth),
        pv: pvSan
      });
    });
    worker.postMessage('uci');
  });
}
