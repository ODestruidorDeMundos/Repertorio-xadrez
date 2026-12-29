import './styles.css';
import { formatCardMoveNumbers } from './move-number.js';
import { cloudConfigured, supabase, sendMagicLink, signOutCloud, syncAll } from './cloud.js';
import { Chess } from 'chess.js';
import { saveReview, undoReview, deleteRepertoireData, deleteLineGroup, exportData, getAllPositions, getAllRepertoires, getAllReviews, importData, putPosition, putRepertoire, getSetting, setSetting, LEGACY_REPERTOIRE_ID } from './storage.js';
import { newScheduleCard, reviewCard, ReviewRating, isDue, hydrateSchedule } from './scheduler.js';
import { ensureMoveCards, flattenStudyCards, reviewedMoveCardSnapshot, restoreMoveCardSnapshot, classifyMoveAttempt } from './study-cards.js';
import { normalizeFen, parsePgnCollection, mergePosition, repertoirePositionKey } from './pgn.js';
import { buildExplorerGraph, countUniqueExplorerPositions, findExplorerMoveEdges, formatExplorerMoveLabel } from './explorer.js';
import { buildPerformanceStats } from './performance.js';
import { buildLichessPerformanceStats } from './lichess-performance.js';
import { findGameRepertoireGaps } from './game-gaps.js';
import { beginLichessLogin, completeLichessLogin, signOutLichess, isLichessConnected, fetchLichessAccount, fetchLichessGames, fetchPublicLichessGames } from './lichess.js';
import { parseOpponentPgnGames, buildOpponentProfile } from './opponent-scout.js';
import { fetchChessComGames } from './chesscom.js';
import { parseLichessPgnGames, analyzeLichessGames } from './game-analysis.js';
import { getLichessStatsCached, ratingsForMinimum } from './lichess-cache.js';
import { scanBlindSpots, formatProbability } from './blind-spots.js';
import { calculateRepertoireCoverage, findLargestCoverageDrops } from './repertoire-coverage.js';
import { scopeExplorerGraph } from './analysis-scope.js';
import { findSharedTranspositions, mergeSharedMove, classifySharedBlindSpots } from './shared-transpositions.js';
import { findExpansionSuggestions, mergeExpansionSuggestion } from './expansion-suggestions.js';
import { selectExplorerPositions, aggregateExplorerPositions } from './explorer-scope.js';
import { analyzeStockfishPosition, stopStockfishAnalysis, describeStockfishEvaluation } from './stockfish.js';
import { readStudyBoardMode, writeStudyBoardMode } from './board-mode.js';
import { planCardIntro } from './card-intro.js';
import { buildEndgameCard, mirrorEndgameFen } from './endgame-cards.js';
import { readBoardSoundsEnabled, writeBoardSoundsEnabled, playBoardSound } from './board-sounds.js';

const $ = selector => document.querySelector(selector);
const state = { view: 'study', positions: [], studyCards: [], endgameCards: [], endgameMode: 'list', endgameActiveId: null, endgameRevealed: false, endgamePly: 0, endgameMirrored: false, endgameCameraFlipped: false, repertoires: [], activeRepertoireId: LEGACY_REPERTOIRE_ID, current: null, revealed: false, boardFen: null, lastPlayedMoves: [], boardFlipped: false, selectedSquare: null, legalTargets: [], lastMoveSquares: [], hintArrow: null, game: new Chess(), stats: [], isPlayingLine: false, playbackTimer: null, isRating: false, explorerFen: null, explorerSelectedKey: null, explorerLastMove: [], explorerExpanded: new Set(), explorerInitialized: false, explorerFlipped: false, explorerNodes: [], explorerEdges: [], explorerHistory: [], explorerHistoryIndex: 0, explorerSelectedSquare: null, explorerLegalTargets: [], explorerMatchedEdgeKeys: [], explorerOffBook: false, explorerBlindSpot: null, statsPeriod: 30, statsRepertoireIds: null, blindSpotReport: null, blindSpotBusy: false, blindSpotStatus: '', blindSpotStartMoves: '', explorerSource: 'lichess', explorerMinRating: 2000, explorerSpeeds: ['rapid', 'classical'], explorerStatsRequestId: 0, explorerScopeColor: 'single', explorerScopeIds: [], lastRatedReview: null, gameAnalysis: { status: 'idle', busy: false, limit: 50, username: '', targetUsername: '', results: [], error: '' }, opponentScout: { username: '', platform: 'lichess', max: 100, speed: 'all', status: 'idle', games: [], profile: null, source: '', error: '' }, stockfish: { status: 'idle', fen: '', label: '', depth: 14, result: null, progress: null, error: '', panelOpen: false, comparisonPositions: null } };
const piece = { p:'♟', r:'♜', n:'♞', b:'♝', q:'♛', k:'♚' };
let studyBoardMode = readStudyBoardMode();
let boardSoundsEnabled = readBoardSoundsEnabled();
let study3dController = null;
let study3dLoadToken = 0;
let study3dTransitions = [];
let studyIntroCardId = null;
let studyIntroPreviousCard = null;
let endgame3dController = null;
let endgame3dLoadToken = 0;

function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}
function refreshCounts() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const cards = state.studyCards ?? [];
  const endgames = state.endgameCards ?? [];
  const due = cards.filter(card => (active?.color === 'both' || !active?.color || card.color === active.color) && isDue(card.schedule)).length
    + endgames.filter(card => isDue(card.schedule)).length;
  $('#due-count').textContent = due;
  const eligible = [...cards.filter(card => active?.color === 'both' || !active?.color || card.color === active.color), ...endgames];
  const done = eligible.filter(card => card.reps > 0).length;
  $('#daily-progress').style.width = eligible.length ? `${Math.min(100, done / eligible.length * 100)}%` : '0%';
}
function chooseCard() {
  const activeRepertoire = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const queue = (state.studyCards ?? []).filter(card => (activeRepertoire?.color === 'both' || !activeRepertoire?.color || card.color === activeRepertoire.color) && isDue(card.schedule)).sort((a,b) => new Date(a.schedule?.dueAt ?? 0) - new Date(b.schedule?.dueAt ?? 0));
  if (!state.current || !queue.some(card => card.cardId === state.current.cardId)) {
    if (state.playbackTimer) clearTimeout(state.playbackTimer);
    state.playbackTimer = null; state.isPlayingLine = false;
    state.current = queue[0] ?? null;
    state.revealed = false;
    state.boardFlipped = state.current?.color === 'b';
    state.boardFen = state.current?.fen ?? null;
    state.lastPlayedMoves = [];
    state.lastMoveSquares = [];
    // Do not reveal the expected move before the learner attempts the position.
    state.hintArrow = null;
  }
}
function expectedMoveUci(card) {
  return card?.moveUci ?? (card?.acceptedMoves ?? []).find(answer => answer.uci)?.uci ?? card?.expectedUci ?? null;
}
function nextReviewLabel() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const eligible = (state.studyCards ?? []).filter(card => active?.color === 'both' || !active?.color || card.color === active.color);
  if (!eligible.length) return 'Nenhum card cadastrado neste repertório';
  const dueCount = eligible.filter(card => isDue(card.schedule)).length;
  if (dueCount) return dueCount === 1 ? '1 card disponível para revisar agora' : dueCount + ' cards disponíveis para revisar agora';
  const next = eligible.map(card => card.schedule?.dueAt ? new Date(card.schedule.dueAt) : null)
    .filter(date => date && Number.isFinite(date.getTime())).sort((a,b) => a-b)[0];
  if (!next) return 'Ainda não há revisão futura agendada';
  const ms = next.getTime() - Date.now();
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return 'Em aproximadamente ' + minutes + ' min';
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return 'Em aproximadamente ' + hours + ' h';
  const days = Math.ceil(hours / 24);
  return 'Em aproximadamente ' + days + ' dia(s)';
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function formatCardMoveSequence(card) {
  const moves = Array.isArray(card?.replayMoves) ? card.replayMoves : [];
  if (!moves.length) return '';
  try {
    const chess = new Chess(card.replayStartFen || new Chess().fen());
    const tokens = [];
    for (const uci of moves) {
      const move = chess.move({ from: String(uci).slice(0, 2), to: String(uci).slice(2, 4), ...(String(uci).length > 4 ? { promotion: String(uci)[4] } : {}) });
      if (!move) break;
      tokens.push((move.color === 'w' ? moveNumberLabel(chess, move) : '') + move.san);
    }
    return tokens.join(' ');
  } catch { return ''; }
}
function moveNumberLabel(chessAfterMove, move) {
  return String(chessAfterMove.moveNumber()) + '. ';
}


function stockfishPanelMarkup(fen, label = 'Posição atual', comparisonPositions = null) {
  if (!fen) return '';
  if (state.stockfish.fen !== fen || state.stockfish.label !== label) {
    state.stockfish = { ...state.stockfish, fen, label };
  }
  if (Array.isArray(comparisonPositions)) state.stockfish = { ...state.stockfish, comparisonPositions };
  const engine = state.stockfish;
  const busy = engine.status === 'loading' || engine.status === 'analyzing';
  const result = engine.result;
  const formatScore = item => item?.mate !== null && item?.mate !== undefined
    ? 'M' + Math.abs(item.mate)
    : item?.cp !== null && item?.cp !== undefined
      ? (item.cp > 0 ? '+' : '') + (item.cp / 100).toFixed(2).replace('.', ',')
      : '—';
  const score = result
    ? (result.mate !== null && result.mate !== undefined
      ? 'Mate em ' + Math.abs(result.mate) + (result.mate < 0 ? ' (Pretas)' : ' (Brancas)')
      : result.scoreCp !== null && result.scoreCp !== undefined
        ? (result.scoreCp > 0 ? '+' : '') + (result.scoreCp / 100).toFixed(2).replace('.', ',') + ' peões'
        : '—')
    : '';
  const progress = engine.progress
    ? 'Profundidade ' + engine.progress.depth
      + (engine.progress.nodes ? ' · ' + engine.progress.nodes.toLocaleString('pt-BR') + ' posições' : '')
      + (engine.progress.timeMs ? ' · ' + (engine.progress.timeMs / 1000).toFixed(1).replace('.', ',') + ' s' : '')
    : '';
  const matchingPositions = (engine.comparisonPositions ?? state.positions ?? []).filter(position => {
    const positionFen = position.fen ?? position.positionKey;
    return positionFen && normalizeFen(positionFen) === normalizeFen(fen);
  });
  const repertoireMoves = new Set(matchingPositions.flatMap(position =>
    (position.acceptedMoves ?? []).map(move => String(move.uci ?? '').toLowerCase())
      .concat(position.expectedUci ? [String(position.expectedUci).toLowerCase()] : [])
  ));
  const bestIsInRepertoire = result?.bestMove && repertoireMoves.has(String(result.bestMove).toLowerCase());
  const comparison = result
    ? '<div class="stockfish-repertoire-check ' + (bestIsInRepertoire ? 'is-covered' : 'is-new') + '"><strong>' + (bestIsInRepertoire ? '✓ Melhor lance já está no repertório' : '＋ Melhor lance ainda não está cadastrado') + '</strong><small>' + (matchingPositions.length ? 'Comparação feita com ' + matchingPositions.length + ' posição(ões) correspondente(s) dos seus repertórios.' : 'Não há posição correspondente cadastrada para comparar.') + '</small></div>'
    : '';
  const variations = result?.variations?.length
    ? '<div class="stockfish-variations"><div class="stockfish-section-title">MELHORES CONTINUAÇÕES</div>' + result.variations.slice(0, 3).map((item, index) =>
        '<details class="stockfish-variation" ' + (index === 0 ? 'open' : '') + '><summary><span>' + (index + 1) + '. ' + escapeHtml(item.pv[0] ?? '—') + '</span><strong>' + escapeHtml(formatScore(item)) + '</strong></summary><p>' + escapeHtml(item.pv.join(' ') || 'Variação indisponível') + '</p></details>'
      ).join('') + '</div>'
    : '';
  const telemetry = result
    ? '<div class="stockfish-telemetry"><span>Profundidade <strong>' + result.depth + '</strong></span><span>Posições <strong>' + (result.nodes ?? 0).toLocaleString('pt-BR') + '</strong></span><span>Tempo <strong>' + ((result.timeMs ?? 0) / 1000).toFixed(1).replace('.', ',') + ' s</strong></span><span>Velocidade <strong>' + (result.nps ?? 0).toLocaleString('pt-BR') + '/s</strong></span></div>'
    : '';
  const summaryScore = result
    ? (result.mate !== null && result.mate !== undefined
      ? 'Mate ' + Math.abs(result.mate)
      : result.scoreCp !== null && result.scoreCp !== undefined
        ? (result.scoreCp > 0 ? '+' : '') + (result.scoreCp / 100).toFixed(2).replace('.', ',')
        : 'Análise concluída')
    : busy ? 'Analisando…' : engine.status === 'error' ? 'Falha na análise' : 'Pronto para analisar';
  const panelOpen = engine.panelOpen ? ' open' : '';
  const advantage = result ? describeStockfishEvaluation(result.scoreCp, result.mate).label : '';
  const panel = '<section class="stockfish-panel"><div class="stockfish-panel-heading"><div><span class="eyebrow">MOTOR DE ANÁLISE</span><strong>Stockfish 19</strong><small>' + escapeHtml(engine.label || label) + '</small></div><button type="button" class="stockfish-panel-toggle" id="stockfish-panel-toggle">' + (busy ? '■ Parar' : '▶ Analisar') + '</button><span class="stockfish-engine-status">' + (busy ? 'Analisando…' : engine.status === 'done' ? 'Concluído' : engine.status === 'error' ? 'Indisponível' : engine.status === 'stopped' ? 'Interrompido' : 'Sob demanda') + '</span></div><div class="stockfish-controls"><label for="stockfish-depth">PROFUNDIDADE</label><select id="stockfish-depth" ' + (busy ? 'disabled' : '') + '><option value="10" ' + (engine.depth === 10 ? 'selected' : '') + '>10 · rápida</option><option value="14" ' + (engine.depth === 14 ? 'selected' : '') + '>14 · padrão</option><option value="18" ' + (engine.depth === 18 ? 'selected' : '') + '>18 · mais profunda</option><option value="20" ' + (engine.depth === 20 ? 'selected' : '') + '>20 · intensa</option></select><button type="button" class="button" id="stockfish-run" ' + (busy ? 'disabled' : '') + '>' + (busy ? 'Analisando…' : '♟ Acionar Stockfish') + '</button>' + (busy ? '<button type="button" class="button button-quiet" id="stockfish-stop">Parar</button>' : '') + '</div><p class="stockfish-progress" id="stockfish-progress">' + escapeHtml(engine.error || progress || 'O motor só será carregado quando você solicitar a análise.') + '</p>' + (result ? '<div class="stockfish-result"><div><small>AVALIAÇÃO (PONTO DE VISTA DAS BRANCAS)</small><strong>' + escapeHtml(score) + '</strong><small class="stockfish-advantage">' + escapeHtml(advantage) + '</small></div><div><small>MELHOR LANCE</small><strong>' + escapeHtml(result.bestSan || result.bestMove || '—') + '</strong></div><div class="stockfish-pv"><small>LINHA PRINCIPAL</small><strong>' + escapeHtml(result.pv.join(' ') || result.bestSan || '—') + '</strong></div></div>' + comparison + variations + telemetry : '') + '<small class="stockfish-disclaimer">Análise local no navegador. Nenhum dado do repertório, card ou histórico FSRS é alterado.</small></section>';
  return '<details class="stockfish-dock"' + panelOpen + '><summary class="stockfish-dock-summary"><span class="stockfish-dock-title">♟ Stockfish 19</span><span class="stockfish-dock-score">' + escapeHtml(summaryScore) + '</span><span class="stockfish-dock-hint">' + (engine.panelOpen ? 'Recolher ▲' : 'Ver análise ▼') + '</span></summary>' + panel + '</details>';
}
async function runStockfishAnalysis(fen, label, comparisonPositions = null) {
  if (!fen || ['loading','analyzing'].includes(state.stockfish.status)) return;
  state.stockfish = { ...state.stockfish, status: 'loading', fen, label, result: null, progress: null, error: '', panelOpen: true, ...(Array.isArray(comparisonPositions) ? { comparisonPositions } : {}) };
  if (state.view === 'explorer') renderExplorer(); else if (state.view === 'games') renderGamesAnalysis();
  try {
    state.stockfish.status = 'analyzing';
    const result = await analyzeStockfishPosition(fen, { depth: state.stockfish.depth, onInfo: info => {
      state.stockfish.progress = info;
      const el = $('#stockfish-progress');
      if (el) el.textContent = 'Profundidade ' + info.depth
        + (info.nodes ? ' · ' + info.nodes.toLocaleString('pt-BR') + ' posições' : '')
        + (info.timeMs ? ' · ' + (info.timeMs / 1000).toFixed(1).replace('.', ',') + ' s' : '')
        + (info.variations?.length ? ' · ' + info.variations.length + ' linhas calculadas' : '');
    }});
    state.stockfish = { ...state.stockfish, status: 'done', result, progress: null, error: '' };
  } catch (error) {
    const stopped = /interrompida/i.test(error.message);
    state.stockfish = { ...state.stockfish, status: stopped ? 'stopped' : 'error', result: null, progress: null, error: stopped ? 'Análise interrompida pelo usuário.' : error.message };
  }
  if (state.view === 'explorer') renderExplorer(); else if (state.view === 'games') renderGamesAnalysis();
}

function bindStockfishPanel() {
  $('.stockfish-dock')?.addEventListener('toggle', event => { state.stockfish.panelOpen = event.currentTarget.open; });
  $('#stockfish-quick-toggle')?.addEventListener('click', () => {
    if (['loading', 'analyzing'].includes(state.stockfish.status)) stopStockfishAnalysis();
    else runStockfishAnalysis(state.stockfish.fen, state.stockfish.label);
  });
  $('#stockfish-panel-toggle')?.addEventListener('click', () => {
    if (['loading', 'analyzing'].includes(state.stockfish.status)) stopStockfishAnalysis();
    else runStockfishAnalysis(state.stockfish.fen, state.stockfish.label);
  });
  $('#stockfish-run')?.addEventListener('click', () => runStockfishAnalysis(state.stockfish.fen, state.stockfish.label));
  $('#stockfish-stop')?.addEventListener('click', () => stopStockfishAnalysis());
  $('#stockfish-depth')?.addEventListener('change', event => {
    const depth = Number(event.target.value);
    if ([10,14,18,20].includes(depth)) state.stockfish.depth = depth;
  });
}

function annotationLabels(card) {
  const nagLabels = {
    '1': { symbol: '!', label: 'Bom lance' },
    '2': { symbol: '?', label: 'Erro' },
    '3': { symbol: '!!', label: 'Lance brilhante' },
    '4': { symbol: '??', label: 'Erro grave' },
    '5': { symbol: '!?', label: 'Lance interessante' },
    '6': { symbol: '?!', label: 'Lance duvidoso' },
    '10': { symbol: '=', label: 'Posição equilibrada' },
    '11': { symbol: '=', label: 'Posição equilibrada' },
    '12': { symbol: '=', label: 'Chances iguais, posição ativa' },
    '13': { symbol: '∞', label: 'Posição incerta' },
    '14': { symbol: '⩲', label: 'Pequena vantagem das brancas' },
    '15': { symbol: '⩱', label: 'Pequena vantagem das negras' },
    '16': { symbol: '±', label: 'Vantagem das brancas' },
    '17': { symbol: '∓', label: 'Vantagem das negras' },
    '18': { symbol: '+−', label: 'Vantagem decisiva das brancas' },
    '19': { symbol: '−+', label: 'Vantagem decisiva das negras' },
    '20': { symbol: '+−−', label: 'Vantagem esmagadora das brancas' },
    '21': { symbol: '−−+', label: 'Vantagem esmagadora das negras' }
  };
  return (card?.annotations ?? []).map(value => {
    const key = String(value).replace(/^\$/, '');
    return nagLabels[key] ?? { symbol: String(value), label: 'Anotação PGN' };
  }).filter(item => item.symbol);
}
function boardMarkup(fen, interactive = true, animateLastMove = false) {
  const chess = new Chess(fen);
  const board = chess.board();
  const files = state.boardFlipped ? 'hgfedcba'.split('') : 'abcdefgh'.split('');
  const squares = [];
  for (let displayRow = 0; displayRow < 8; displayRow++) {
    const rankIndex = state.boardFlipped ? 7 - displayRow : displayRow;
    for (let displayCol = 0; displayCol < 8; displayCol++) {
      const file = files[displayCol];
      const squareName = file + (8-rankIndex);
      const square = board[rankIndex][file.charCodeAt(0)-97];
      const isLight = (rankIndex + (file.charCodeAt(0)-97)) % 2 === 0;
      const symbol = square ? piece[square.type] : '';
      const glyph = square && square.color === 'w' ? symbol.replace('♟','♙').replace('♜','♖').replace('♞','♘').replace('♝','♗').replace('♛','♕').replace('♚','♔') : symbol;
      const selected = state.selectedSquare === squareName;
      const target = state.legalTargets.includes(squareName);
      const last = state.lastMoveSquares.includes(squareName);
      const movedTo = state.lastMoveSquares.length === 2 && state.lastMoveSquares[1] === squareName;
      const fromSquare = movedTo ? state.lastMoveSquares[0] : null;
      const fromFile = fromSquare ? fromSquare.charCodeAt(0)-97 : 0;
      const fromRank = fromSquare ? Number(fromSquare[1]) : 1;
      const toFile = file.charCodeAt(0)-97;
      const toRank = Number(squareName[1]);
      const screenCol = value => state.boardFlipped ? 7-value : value;
      const screenRow = value => state.boardFlipped ? value-1 : 8-value;
      const moveStyle = movedTo ? ' style="--move-x:'+((screenCol(fromFile)-screenCol(toFile))*100)+'%;--move-y:'+((screenRow(fromRank)-screenRow(toRank))*100)+'%"' : '';
      const fileLabel = displayRow === 7;
      const rankLabel = state.boardFlipped ? displayCol === 7 : displayCol === 0;
      squares.push('<button type="button" class="square '+(isLight?'light':'dark')+' '+(selected?'selected':'')+' '+(last?'last-move':'')+' '+(target?'legal-target':'')+'" data-square="'+squareName+'" aria-label="'+squareName+(square?', peça '+square.type:', vazia')+'" draggable="'+Boolean(interactive && square && square.color === chess.turn() && !state.revealed)+'" tabindex="'+(interactive ? '0' : '-1')+'">'+(glyph?'<span class="piece-glyph '+(square.color==='w'?'piece-white':'piece-black')+(movedTo && animateLastMove?' piece-animate':'')+'"'+moveStyle+'>'+glyph+'</span>':'')+(fileLabel?'<span class="coord file-coord">'+file+'</span>':'')+(rankLabel?'<span class="coord rank-coord">'+(8-rankIndex)+'</span>':'')+'</button>');
    }
  }
  let arrow = '';
  if (state.hintArrow) {
    const fromFile = state.hintArrow.slice(0,1).charCodeAt(0)-97;
    const fromRank = Number(state.hintArrow[1]);
    const toFile = state.hintArrow.slice(2,3).charCodeAt(0)-97;
    const toRank = Number(state.hintArrow[3]);
    const col = file => state.boardFlipped ? 7-file : file;
    const row = rank => state.boardFlipped ? rank-1 : 8-rank;
    const x1 = (col(fromFile)+0.5)*100, y1 = (row(fromRank)+0.5)*100;
    const x2 = (col(toFile)+0.5)*100, y2 = (row(toRank)+0.5)*100;
    arrow = '<svg class="board-arrow" viewBox="0 0 800 800" aria-label="Lance esperado"><defs><marker id="expected-arrow-head" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 Z" fill="#f05b43"/></marker></defs><path d="M'+x1+','+y1+' L'+x2+','+y2+'" marker-end="url(#expected-arrow-head)"/></svg>';
  }
  return '<div class="board-shell"><div class="board '+(state.boardFlipped?'board-flipped':'')+'" id="interactive-board" role="group" aria-label="Tabuleiro de xadrez interativo">'+squares.join('')+arrow+'</div></div>';
}
function selectBoardSquare(squareName) {
  if (!state.current || state.revealed || state.isPlayingLine) return;
  const chess = new Chess(state.boardFen ?? state.current.fen);
  const pieceAt = chess.get(squareName);
  if (state.selectedSquare && state.legalTargets.includes(squareName)) {
    const moves = chess.moves({ square: state.selectedSquare, verbose: true }).filter(move => move.to === squareName);
    if (moves.length) {
      let promotion = moves[0].promotion;
      if (promotion) promotion = (prompt('Promoção: q (dama), r (torre), b (bispo), n (cavalo)', 'q') ?? 'q').toLowerCase();
      if (!['q','r','b','n'].includes(promotion ?? 'q')) { toast('Promoção inválida.'); return; }
      const move = chess.move({ from: state.selectedSquare, to: squareName, ...(promotion ? { promotion } : {}) });
      state.selectedSquare = null; state.legalTargets = [];
      submitMove(move);
      return;
    }
  }
  if (pieceAt && pieceAt.color === chess.turn()) {
    state.selectedSquare = squareName;
    state.legalTargets = chess.moves({ square: squareName, verbose: true }).map(move => move.to);
  } else {
    state.selectedSquare = null; state.legalTargets = [];
  }
  renderStudy();
}
function bindInteractiveBoard() {
  const board = $('#interactive-board');
  if (!board) return;
  board.addEventListener('click', event => {
    const square = event.target.closest('[data-square]');
    if (square) selectBoardSquare(square.dataset.square);
  });
  board.querySelectorAll('[data-square]').forEach(square => {
    square.addEventListener('dragstart', event => {
      if (state.revealed || state.isPlayingLine) { event.preventDefault(); return; }
      state.selectedSquare = square.dataset.square;
      const chess = new Chess(state.boardFen ?? state.current.fen);
      state.legalTargets = chess.moves({ square: state.selectedSquare, verbose: true }).map(move => move.to);
      event.dataTransfer.setData('text/plain', square.dataset.square);
      event.dataTransfer.effectAllowed = 'move';
    });
    square.addEventListener('dragover', event => {
      if (state.legalTargets.includes(square.dataset.square)) { event.preventDefault(); event.dataTransfer.dropEffect='move'; }
    });
    square.addEventListener('drop', event => {
      event.preventDefault();
      const from = event.dataTransfer.getData('text/plain');
      if (from !== state.selectedSquare || !state.legalTargets.includes(square.dataset.square)) return;
      const chess = new Chess(state.boardFen ?? state.current.fen);
      const moves = chess.moves({ square: from, verbose: true }).filter(move=>move.to===square.dataset.square);
      if (!moves.length) return;
      let promotion = moves[0].promotion;
      if (promotion) promotion=(prompt('Promoção: q (dama), r (torre), b (bispo), n (cavalo)','q')??'q').toLowerCase();
      const move=chess.move({from,to:square.dataset.square,...(promotion?{promotion}:{})});
      state.selectedSquare=null;state.legalTargets=[];submitMove(move);
    });
  });
}
function scheduleStudyPlayback(card, moves) {
  const sequence = [...moves];
  const step = async () => {
    if (!state.isPlayingLine || state.current?.cardId !== card.cardId) return;
    if (studyBoardMode === '3d' && !study3dController) {
      const waitStarted = performance.now();
      while (!study3dController && performance.now() - waitStarted < 12000) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (!state.isPlayingLine || state.current?.cardId !== card.cardId) return;
      }
    }
    if (state.replayIndex >= sequence.length) {
      state.boardFen = card.fen;
      state.isPlayingLine = false;
      state.playbackTimer = null;
      if (studyBoardMode === '3d' && study3dController) {
        study3dController.update({ fen: card.fen, interactive: !state.revealed });
      } else {
        renderStudy();
      }
      const feedback = $('#feedback');
      if (feedback) feedback.textContent = 'Chegamos à posição ' + formatCardMoveNumbers(card) + '. Agora tente lembrar o lance do repertório.';
      return;
    }
    const uci = sequence[state.replayIndex++];
    try {
      const fromFen = state.boardFen;
      const chess = new Chess(fromFen);
      const move = chess.move({ from: uci.slice(0,2), to: uci.slice(2,4), ...(uci.length > 4 ? { promotion: uci[4].toLowerCase() } : {}) });
      if (!move) throw new Error('Lance inválido na sequência');
      playBoardSound(move, chess, boardSoundsEnabled);
      const transition = { fromFen, move: { from: move.from, to: move.to, promotion: move.promotion } };
      study3dTransitions = [transition];
      state.boardFen = chess.fen();
      state.lastPlayedMoves = [move.san];
      state.lastMoveSquares = [move.from, move.to];
      if (studyBoardMode === '3d') {
        if (!study3dController) throw new Error('O tabuleiro 3D ainda está sendo preparado. Tente novamente.');
        await study3dController.playTransitions([transition], state.boardFen);
      } else {
        renderStudy({ animateLastMove: true });
      }
      if (!state.isPlayingLine || state.current?.cardId !== card.cardId) return;
      state.playbackTimer = setTimeout(step, studyBoardMode === '3d' ? 70 : 310);
    } catch (error) {
      state.isPlayingLine = false; state.playbackTimer = null; state.boardFen = card.fen;
      if (studyBoardMode === '3d' && study3dController) study3dController.update({ fen: card.fen, interactive: !state.revealed });
      else renderStudy();
      toast('Não foi possível reproduzir esta linha: ' + error.message);
    }
  };
  state.playbackTimer = setTimeout(step, studyBoardMode === '3d' ? 350 : 90);
}
function startLinePlayback() {
  const card = state.current;
  if (!card?.replayMoves?.length || state.isPlayingLine) return;
  if (state.playbackTimer) clearTimeout(state.playbackTimer);
  state.isPlayingLine = true;
  state.replayIndex = 0;
  state.boardFen = card.replayStartFen ?? new Chess().fen();
  state.lastPlayedMoves = [];
  state.lastMoveSquares = [];
  renderStudy();
  scheduleStudyPlayback(card, card.replayMoves);
}
function studyBoardMarkup(fen, animateLastMove = false) {
  const is3d = studyBoardMode === '3d';
  return '<div class="study-board-mode" role="group" aria-label="Aparência do tabuleiro"><span>Tabuleiro</span>'
    + '<button type="button" data-board-mode="2d" aria-pressed="'+(!is3d)+'" class="'+(!is3d?'active':'')+'">2D</button>'
    + '<button type="button" data-board-mode="3d" aria-pressed="'+is3d+'" class="'+(is3d?'active':'')+'">3D</button>'
    + '<button type="button" data-board-sounds aria-pressed="'+boardSoundsEnabled+'" class="'+(boardSoundsEnabled?'active':'')+'" aria-label="'+(boardSoundsEnabled?'Desativar sons':'Ativar sons')+'">Som: '+(boardSoundsEnabled?'ligado':'desligado')+'</button></div>'
    + (is3d ? '<div class="study-board-3d" id="study-board-3d" aria-label="Tabuleiro tridimensional"></div>' : boardMarkup(fen, true, animateLastMove));
}
function bindStudyBoardMode() {
  document.querySelectorAll('[data-board-mode]').forEach(button => button.addEventListener('click', () => {
    const next = button.dataset.boardMode;
    if ((next !== '2d' && next !== '3d') || next === studyBoardMode) return;
    studyBoardMode = next;
    writeStudyBoardMode(next);
    renderStudy();
  }));
  document.querySelector('[data-board-sounds]')?.addEventListener('click', event => {
    boardSoundsEnabled = writeBoardSoundsEnabled(!boardSoundsEnabled);
    event.currentTarget.setAttribute('aria-pressed', String(boardSoundsEnabled));
    event.currentTarget.classList.toggle('active', boardSoundsEnabled);
    event.currentTarget.textContent = 'Som: ' + (boardSoundsEnabled ? 'ligado' : 'desligado');
    event.currentTarget.setAttribute('aria-label', boardSoundsEnabled ? 'Desativar sons' : 'Ativar sons');
  });
}
async function mountStudy3dBoard(fen) {
  const host = $('#study-board-3d'); if (!host) return;
  const token = ++study3dLoadToken;
  try {
    const module = await import('./three-board.js');
    if (token !== study3dLoadToken || !$('#study-board-3d')) return;
    const transitions = study3dTransitions;
    study3dTransitions = [];
    const controller = await module.mountChessboard3D(host, { fen, transitions, flipped: state.boardFlipped, interactive: !state.revealed && !state.isPlayingLine, onMove: move => {
      if (!state.current || state.revealed || state.isPlayingLine) return;
      const game = new Chess(state.boardFen ?? state.current.fen);
      const legal = game.moves({ square: move.from, verbose: true }).find(item => item.to === move.to);
      if (!legal) { toast('Movimento ilegal. Tente novamente.'); renderStudy(); return; }
      let promotion = legal.promotion;
      if (promotion) { promotion = (prompt('Promoção: q (dama), r (torre), b (bispo), n (cavalo)', 'q') ?? 'q').toLowerCase(); if (!['q','r','b','n'].includes(promotion)) { toast('Promoção inválida.'); renderStudy(); return; } }
      submitMove(game.move({ from: move.from, to: move.to, ...(promotion ? { promotion } : {}) }));
    }});
    if (token !== study3dLoadToken || !host.isConnected) controller.destroy();
    else study3dController = controller;
  } catch (error) {
    if (token !== study3dLoadToken) return;
    studyBoardMode = writeStudyBoardMode('2d');
    renderStudy(); toast('Não foi possível carregar o tabuleiro 3D: ' + error.message + '. O modo 2D foi mantido.');
  }
}
function destroyStudy3dBoard() {
  study3dLoadToken++;
  study3dController?.destroy(); study3dController = null;
  study3dTransitions = [];
}
function renderStudy({ preserve3d = false, animateLastMove = false } = {}) {
  const preserved3dHost = preserve3d && studyBoardMode === '3d' ? $('#study-board-3d') : null;
  if (!preserved3dHost) destroyStudy3dBoard();
  chooseCard();
  let pendingIntro = null;
  if (state.current && state.current.cardId !== studyIntroCardId) {
    const card = state.current;
    pendingIntro = planCardIntro(studyIntroPreviousCard, card);
    studyIntroCardId = card.cardId;
    studyIntroPreviousCard = card;
    if (pendingIntro.moves.length) {
      state.isPlayingLine = true;
      state.replayIndex = 0;
      state.boardFen = pendingIntro.startFen;
      state.lastPlayedMoves = [];
      state.lastMoveSquares = [];
      state.hintArrow = null;
    } else {
      state.boardFen = card.fen;
    }
  }
  if (!state.current) {
    $('#view-root').innerHTML = `<div class="empty-state"><div class="empty-icon">♞</div><h2>Seu repertório está em dia!</h2><p>Não há posições pendentes para revisar neste momento. Quando chegar o próximo vencimento, o treino aparecerá aqui automaticamente.</p><div class="empty-next-review"><span>PRÓXIMA SESSÃO DE TREINO</span><strong id="next-review-countdown">${escapeHtml(nextReviewLabel())}</strong></div>${state.lastRatedReview ? '<button type="button" class="button button-quiet undo-review-button" id="undo-last-review">↶ Desfazer última avaliação</button>' : ''}<button class="button" id="empty-import">＋ Importar PGN</button></div>`;
    $('#empty-import')?.addEventListener('click', () => $('#pgn-file').click());
    renderWorkspaceRails();
    $('#undo-last-review')?.addEventListener('click', undoLastReview);
    return;
  }
  const card = state.current;
  $('#view-root').innerHTML = `<div class="study-grid"><div class="card board-card"><div class="card-top"><span class="pill">REVISÃO · POSIÇÃO ${formatCardMoveNumbers(card)}</span><span class="muted" style="font-size:11px">${card.opening}</span></div>${formatCardMoveSequence(card) ? '<div class="study-card-line"><span>LINHA ATÉ ESTA POSIÇÃO</span><strong>' + escapeHtml(formatCardMoveSequence(card)) + '</strong></div>' : ''}${studyBoardMarkup(state.boardFen ?? card.fen, animateLastMove)}<div class="board-controls"><button class="icon-button" id="flip-board" type="button" aria-label="Girar tabuleiro 180 graus">↻ Girar tabuleiro</button>${card.replayMoves?.length ? '<button class="icon-button" id="play-line" type="button" '+(state.isPlayingLine?'disabled':'')+'>'+(state.isPlayingLine?'▶ Reproduzindo…':'▶ Reproduzir linha até aqui')+'</button>' : ''}<span class="muted" style="font-size:11px">Sua vez: ${card.color==='w'?'brancas':'pretas'}${state.lastPlayedMoves.length ? ` · ${state.lastPlayedMoves.join(' · ')}` : ''}</span></div></div></div>`;
  bindStudyBoardMode();
  if (studyBoardMode === '3d') {
    const nextHost = $('#study-board-3d');
    if (preserved3dHost && nextHost && study3dController) {
      nextHost.replaceWith(preserved3dHost);
      study3dController.update({ fen: state.boardFen ?? card.fen, interactive: !state.revealed && !state.isPlayingLine });
    } else mountStudy3dBoard(state.boardFen ?? card.fen);
  } else { study3dTransitions = []; bindInteractiveBoard(); }
  $('#flip-board').addEventListener('click',()=>{state.boardFlipped=!state.boardFlipped;renderStudy();});
  $('#play-line')?.addEventListener('click', startLinePlayback);
  renderWorkspaceRails();
  if (pendingIntro?.moves.length) scheduleStudyPlayback(card, pendingIntro.moves);
}
function checkMove() {
  const card = state.current; if (!card || state.revealed || state.isPlayingLine) return;
  const answer = $('#move-answer').value.trim();
  if (!answer) { $('#feedback').textContent = 'Digite um lance ou mova uma peça no tabuleiro.'; return; }
  try {
    const chess = new Chess(card.fen);
    const move = chess.move(answer, { strict: true });
    if (!move) throw new Error('Lance não reconhecido.');
    submitMove(move);
  } catch {
    showExpectedMoveHint();
    $('#feedback').textContent = 'Lance ilegal ou formato SAN inválido nesta posição. Veja a seta: ela indica o lance esperado.';
    $('#feedback').style.color = 'var(--red)';
  }
}
function showExpectedMoveHint() {
  const expected = expectedMoveUci(state.current);
  if (!expected || expected.length < 4) return;
  state.hintArrow = expected;
  renderStudy();
}
function submitMove(move) {
  const card = state.current; if (!card || state.revealed || !move) return;
  const uci = move.from + move.to + (move.promotion ?? '');
  const accepted = card.acceptedMoves ?? [{ san: card.expectedSan, uci: card.expectedUci }];
  const attempt = classifyMoveAttempt(card, uci);
  if (attempt === 'outside') {
    state.selectedSquare=null;state.legalTargets=[];
    state.hintArrow = expectedMoveUci(card);
    renderStudy({ preserve3d: studyBoardMode === '3d' });
    $('#feedback').textContent='Esse lance é legal, mas não faz parte do repertório nesta posição. A seta mostra o lance esperado neste card.';
    $('#feedback').style.color='var(--red)';
    return;
  }
  if (attempt === 'alternative') {
    state.selectedSquare=null;state.legalTargets=[];state.hintArrow=null;
    const answer = $('#move-answer');
    if (answer) answer.value = '';
    renderStudy({ preserve3d: studyBoardMode === '3d' });
    $('#feedback').textContent='Esse lance também pertence ao repertório, mas não é o esperado neste card. Há outra alternativa cadastrada para esta posição.';
    $('#feedback').style.color='var(--blue, #2563eb)';
    return;
  }
  state.hintArrow = null;
  const playedGame = new Chess(card.fen);
  const playedMove = playedGame.move({ from: move.from, to: move.to, promotion: move.promotion });
  playBoardSound(playedMove, playedGame, boardSoundsEnabled);
  state.lastPlayedMoves = [move.san];
  state.lastMoveSquares = [move.from,move.to];
  let replyMessage = 'Não há resposta adversária cadastrada após este lance.';
  const animationMoves = [{ from: move.from, to: move.to, promotion: move.promotion }];
  const continuation=(card.continuations ?? []).find(item=>item.afterUci===uci);
  if (continuation) {
    const reply=continuation.replyUci;
    const replyMove=playedGame.move({from:reply.slice(0,2),to:reply.slice(2,4),...(reply.length>4?{promotion:reply[4]}:{})});
    if(replyMove){playBoardSound(replyMove, playedGame, boardSoundsEnabled);animationMoves.push({ from: replyMove.from, to: replyMove.to, promotion: replyMove.promotion });state.lastPlayedMoves.push(replyMove.san);state.lastMoveSquares=[replyMove.from,replyMove.to];replyMessage='Resposta do adversário reproduzida automaticamente: '+replyMove.san+'.';}
  }
  const animationGame = new Chess(state.boardFen ?? card.fen);
  study3dTransitions = animationMoves.map(item => {
    const fromFen = animationGame.fen();
    animationGame.move({ from: item.from, to: item.to, ...(item.promotion ? { promotion: item.promotion } : {}) });
    return { fromFen, move: item };
  });
  state.boardFen=playedGame.fen();
  state.selectedSquare=null;state.legalTargets=[];
  state.revealed=true;renderStudy({ preserve3d: studyBoardMode === '3d', animateLastMove: true });
  $('#feedback').textContent='Correto! '+replyMessage+' Avalie sua recuperação.';
}
async function rateCard(value) {
  const card = state.current;
  if (!card || !state.revealed || state.isRating || ![1,2,3,4].includes(value)) return;
  const position = state.positions.find(item => String(item.id) === String(card.id));
  if (!position) { toast('Não foi possível localizar a posição deste card.'); return; }

  // Lock synchronously before the first await: clicks and keyboard shortcuts share this guard.
  state.isRating = true;
  document.querySelectorAll('[data-rating]').forEach(button => { button.disabled = true; });
  const previousSchedule = card.schedule ? JSON.parse(JSON.stringify(card.schedule)) : null;
  const previousReps = Number(card.reps) || 0;
  const previousLapses = Number(card.lapses) || 0;

  try {
    const mapping = {1:ReviewRating.AGAIN,2:ReviewRating.HARD,3:ReviewRating.GOOD,4:ReviewRating.EASY};
    const now = new Date();
    const result = await reviewCard(card.schedule ?? await newScheduleCard(now), mapping[value], now);
    const reviewId = globalThis.crypto.randomUUID();
    const updatedPosition = reviewedMoveCardSnapshot(position, card.moveUci, result.card, mapping[value], now);
    const review = {
      id: reviewId, positionId: position.id, cardId: card.cardId, moveUci: card.moveUci, rating: value,
      reviewedAt: now.toISOString(), due: result.card.dueAt.toISOString(),
      log: result.log, previousSchedule, previousReps, previousLapses,
      afterSchedule: result.card
    };

    // Both records commit or neither does. Do not mutate in-memory state before success.
    await saveReview(updatedPosition, review);

    const positionIndex = state.positions.findIndex(item => String(item.id) === String(position.id));
    if (positionIndex !== -1) state.positions[positionIndex] = updatedPosition;
    const allPositionIndex = state.allPositions.findIndex(item => String(item.id) === String(position.id));
    if (allPositionIndex !== -1) state.allPositions[allPositionIndex] = updatedPosition;
    state.studyCards = flattenStudyCards(state.positions);
    state.current = state.studyCards.find(item => item.cardId === card.cardId) ?? null;
    state.lastRatedReview = {
      id: reviewId, positionId: position.id, cardId: card.cardId, moveUci: card.moveUci,
      previousSchedule, previousReps, previousLapses, afterSchedule: result.card
    };

    // A completed rating ends any stale playback and advances from the committed queue.
    if (state.playbackTimer) clearTimeout(state.playbackTimer);
    state.playbackTimer = null;
    state.isPlayingLine = false;
    state.revealed = false;
    state.boardFen = updatedPosition.fen;
    state.lastPlayedMoves = [];
    state.lastMoveSquares = [];
    state.hintArrow = null;
    state.selectedSquare = null;
    state.legalTargets = [];
    refreshCounts();
    renderStudy();
  } catch (error) {
    toast('Não foi possível salvar a avaliação. Nenhuma alteração parcial foi aplicada: ' + error.message);
    // Keep the revealed position available for a safe retry.
    document.querySelectorAll('[data-rating]').forEach(button => { button.disabled = false; });
  } finally {
    state.isRating = false;
  }
}
async function undoLastReview() {
  const review = state.lastRatedReview;
  if (!review || state.isRating) return;
  const position = state.positions.find(item => String(item.id) === String(review.positionId));
  if (!position) { toast('O card desta avaliação não está neste repertório.'); return; }
  const moveUci = review.moveUci ?? position.acceptedMoves?.[0]?.uci;
  const moveCard = position.moveCards?.find(item => item.uci === moveUci);
  if (!moveCard) { toast('Não foi possível localizar a alternativa desta avaliação.'); return; }
  const time = value => value ? new Date(value).getTime() : null;
  if (time(moveCard.schedule?.dueAt) !== time(review.afterSchedule?.dueAt) ||
      time(moveCard.schedule?.lastReviewAt) !== time(review.afterSchedule?.lastReviewAt)) {
    toast('Este card mudou depois da avaliação. Para proteger seus dados, não foi possível desfazer.');
    return;
  }
  try {
    const restored = restoreMoveCardSnapshot(
      position, moveUci, hydrateSchedule(review.previousSchedule),
      review.previousReps, review.previousLapses, new Date()
    );
    await undoReview(review.id, restored);
    await loadPositions();
    state.current = state.studyCards.find(item => item.cardId === (review.cardId ?? (String(position.id) + '::' + moveUci))) ?? null;
    state.revealed = false;
    state.boardFen = state.current?.fen ?? null;
    state.lastPlayedMoves = [];
    state.lastMoveSquares = [];
    state.hintArrow = null;
    state.selectedSquare = null;
    state.legalTargets = [];
    renderStudy();
    toast('Última avaliação desfeita. O card voltou para o treino.');
  } catch (error) {
    toast('Não foi possível desfazer a avaliação: ' + error.message);
  }
}
async function importPgnFile(file) {
  const source = await file.text();
  const importId = globalThis.crypto?.randomUUID?.() ?? `import-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const parsed = parsePgnCollection(source, { importId });
  if (!parsed.positions.length) throw new Error(parsed.errors[0]?.message ?? 'Nenhuma posição válida encontrada.');
  const existingPositions = (await getAllPositions()).filter(position => position.repertoireId === state.activeRepertoireId);
  const existingByKey = new Map(existingPositions.map(position => [repertoirePositionKey(state.activeRepertoireId, position.positionKey ?? position.fen), position]));
  let newCards = 0;
  let addedAnswers = 0;
  for (const imported of parsed.positions) {
    const key = repertoirePositionKey(state.activeRepertoireId, imported.positionKey ?? imported.fen);
    imported.repertoireId = state.activeRepertoireId;
    const existing = existingByKey.get(key);
    if (existing) {
      const before = (existing.acceptedMoves ?? [{ uci: existing.expectedUci }]).length;
      const merged = await ensureMoveCards(mergePosition(existing, imported));
      addedAnswers += Math.max(0, merged.acceptedMoves.length - before);
      await putPosition(merged);
      existingByKey.set(key, merged);
    } else {
      imported.schedule = await newScheduleCard();
      const withMoveCards = await ensureMoveCards(imported);
      await putPosition(withMoveCards);
      existingByKey.set(key, withMoveCards);
      newCards += 1;
    }
  }
  await loadPositions();
  const failures = parsed.errors.length ? ` ${parsed.errors.length} partida(s) não foram importadas.` : '';
  const variants = parsed.positions.reduce((sum, position) => sum + (position.lines?.filter(line => line.path !== 'mainline').length ?? 0), 0);
  const alternativeCards = parsed.positions.reduce((sum, position) => sum + Math.max(0, (position.acceptedMoves?.length ?? 1) - 1), 0);
  toast(`${newCards} novas posições, ${addedAnswers} respostas adicionais (${alternativeCards} cards alternativos) e ${variants} linhas alternativas.${failures}`);
  renderStudy();
}


async function runBlindSpotAnalysis(graph, moveSequence = '', explorerPositions = state.positions) {
  if (state.blindSpotBusy) return;
  const analyzedRepertoireId = state.activeRepertoireId;
  const analysisFilters = state.explorerSource === 'masters'
    ? { source: 'masters' }
    : { source: 'lichess', ratings: ratingsForMinimum(state.explorerMinRating), speeds: state.explorerSpeeds };
  if (!isLichessConnected()) {
    toast('Conecte sua conta Lichess antes de analisar os pontos cegos.');
    return;
  }
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const collective = state.explorerScopeColor !== 'single';
  const repertoireColor = collective
    ? (state.explorerScopeColor === 'w' ? 'white' : 'black')
    : active?.color === 'w' || active?.color === 'white' ? 'white'
      : active?.color === 'b' || active?.color === 'black' ? 'black' : 'both';
  let scoped;
  try {
    scoped = scopeExplorerGraph(graph, moveSequence);
  } catch (error) {
    state.blindSpotStatus = error.message;
    state.blindSpotReport = null;
    renderExplorer();
    return;
  }
  const analysisGraph = scoped.graph;
  const positions = [...new Map(analysisGraph.nodes
    .filter(node => node?.fen)
    .map(node => [normalizeFen(node.fen), node.fen])).values()];
  if (!positions.length) {
    state.blindSpotReport = { blindSpots: [], scannedPositions: 0, missingStatistics: 0, queried: 0, cached: 0 };
    state.blindSpotStatus = 'Não há posições de resposta adversária nesta árvore.';
    renderExplorer();
    return;
  }

  state.blindSpotBusy = true;
  state.blindSpotReport = null;
  state.blindSpotStatus = 'Preparando consulta…';
  renderExplorer();
  const statsByFen = new Map();
  let cachedCount = 0;
  let queriedCount = 0;
  try {
    for (let index = 0; index < positions.length; index += 1) {
      const fen = positions[index];
      state.blindSpotStatus = 'Consultando posição ' + (index + 1) + ' de ' + positions.length + '…';
      const status = $('#blind-spot-status');
      if (status) status.textContent = state.blindSpotStatus;
      const result = await getLichessStatsCached(fen, analysisFilters);
      if (state.activeRepertoireId !== analyzedRepertoireId) return;
      if (result.cached) cachedCount += 1; else queriedCount += 1;
      const snapshot = result.stats;
      if (Array.isArray(snapshot?.moves) && snapshot.moves.length) statsByFen.set(normalizeFen(fen), snapshot);
    }
    const report = scanBlindSpots(analysisGraph, { statsByFen, repertoirePositions: explorerPositions, repertoireColor });
    const coverage = {
      10: calculateRepertoireCoverage(analysisGraph, statsByFen, { repertoireColor, maxPlies: 20 }),
      12: calculateRepertoireCoverage(analysisGraph, statsByFen, { repertoireColor, maxPlies: 24 })
    };
    const classification = classifySharedBlindSpots(report.blindSpots, analyzedRepertoireId, state.allPositions, state.repertoires);
    const expansionSuggestions = findExpansionSuggestions(analysisGraph, statsByFen, { repertoireColor });
    state.blindSpotReport = { ...report, ...classification, expansionSuggestions, coverage, queried: queriedCount, cached: cachedCount, positionsChecked: positions.length, source: analysisFilters.source, ratings: analysisFilters.ratings ?? null, speeds: analysisFilters.speeds ?? null };
    state.blindSpotStatus = classification.blindSpots.length
      ? classification.blindSpots.length + ' ponto(s) cego(s) restante(s) em ' + scoped.label + '. '
      : 'Análise concluída em ' + scoped.label + '. ';
    state.blindSpotStatus += classification.sharedKnowledge.length + ' resposta(s) já existem em outros repertórios e ' + expansionSuggestions.length + ' sugestão(ões) de expansão foram encontradas.';
  } catch (error) {
    state.blindSpotStatus = 'Não foi possível concluir a análise: ' + error.message;
    state.blindSpotReport = null;
  } finally {
    state.blindSpotBusy = false;
    renderExplorer();
  }
}

function blindSpotPanelMarkup(collective = false) {
  const report = state.blindSpotReport;
  const rows = report?.blindSpots ?? [];
  const resultMarkup = rows.length
    ? '<div class="blind-spot-results">' + rows.map((item, index) => {
        const total = item.whiteWins + item.draws + item.blackWins;
        const outcomes = total ? 'Brancas ' + formatProbability(item.whiteWins / total) + ' · Empates ' + formatProbability(item.draws / total) + ' · Pretas ' + formatProbability(item.blackWins / total) : 'Resultados não informados';
        return '<button type="button" class="blind-spot-row" data-blind-spot-index="' + index + '" title="Ver esta posição no tabuleiro"><div><strong>' + (index + 1) + '. ' + escapeHtml(item.san) + '</strong><small>' + escapeHtml(item.path.join(' · ')) + '</small><small>' + item.games.toLocaleString('pt-BR') + ' partidas · Frequência ' + formatProbability(item.frequency) + '</small><small>' + outcomes + '</small></div><span class="blind-spot-probability">' + formatProbability(item.occurrenceProbability) + '<small>chance acumulada</small></span></button>';
      }).join('') + '</div>'
    : report ? '<p class="blind-spot-empty">Nenhum lance popular sem cobertura foi identificado com os filtros atuais.</p>' : '';
  const suggestions = report?.expansionSuggestions ?? [];
  const suggestionsMarkup = suggestions.length
    ? '<section class="expansion-suggestions"><div class="expansion-suggestions-heading"><strong>Sugestões de expansão</strong><p>Lances populares para o seu lado que ainda não estão cadastrados. Cada sugestão pode ser adicionada individualmente.</p></div>' +
      suggestions.map((item, index) => {
        const path = item.path.length ? item.path.join(' · ') + ' · ' : '';
        return '<div class="expansion-suggestion-row"><button type="button" class="expansion-suggestion-main" data-expansion-view="' + index + '" title="Ver a posição no tabuleiro"><strong>' + escapeHtml(item.label) + '</strong><small>' + escapeHtml(path || 'Posição inicial') + '</small><small>' + item.games.toLocaleString('pt-BR') + ' partidas · ' + formatProbability(item.frequency) + ' nesta posição</small></button>' + (collective ? '' : '<button type="button" class="button button-quiet expansion-suggestion-add" data-expansion-add="' + index + '">＋ Adicionar</button>') + '</div>';
      }).join('') + '</section>'
    : report ? '<section class="expansion-suggestions"><strong>Sugestões de expansão</strong><p class="blind-spot-empty">Nenhuma alternativa popular nova encontrada com os filtros atuais.</p></section>' : '';
  const sharedRows = report?.sharedKnowledge ?? [];
  const sharedMarkup = sharedRows.length
    ? '<section class="shared-blind-spot-results"><strong>Conhecimento encontrado em outros repertórios</strong><p>Estes lances não são pontos cegos: já estão cadastrados em outra abertura.</p>' +
      sharedRows.map((item, index) => '<button type="button" class="shared-blind-spot-row" data-shared-knowledge-index="' + index + '"><span><strong>' + escapeHtml(item.san) + '</strong><small>' + escapeHtml(item.path.join(' · ')) + '</small><small>Disponível em: ' + escapeHtml(item.sharedSources.map(source => source.repertoireName).join(', ')) + '</small></span><span>' + formatProbability(item.occurrenceProbability) + '<small>chance acumulada</small></span></button>').join('') + '</section>'
    : '';
  const reportMeta = report
    ? '<p class="blind-spot-meta">' + report.scannedPositions + ' posições com estatísticas · ' + report.missingStatistics + ' sem dados · ' + report.queried + ' consultas novas · ' + report.cached + ' leituras do cache · ' + sharedRows.length + ' respostas compartilhadas · ' + suggestions.length + ' sugestões de expansão</p>'
    : '';
  const coverageProgress = report?.coverage?.[12]?.progress ?? [];
  const coverageDrops = findLargestCoverageDrops(coverageProgress, 3);
  const coverageDropMarkup = coverageDrops.length
    ? '<div class="coverage-drop-panel"><strong>Onde a cobertura mais cai</strong><p>Maiores quedas entre meios-lances consecutivos:</p>' + coverageDrops.map(drop => {
        const fromSide = drop.fromPly % 2 ? 'B' : 'P';
        const toSide = drop.toPly % 2 ? 'B' : 'P';
        const fromLabel = Math.ceil(drop.fromPly / 2) + fromSide;
        const toLabel = Math.ceil(drop.toPly / 2) + toSide;
        return '<div class="coverage-drop-row"><span><strong>' + fromLabel + ' → ' + toLabel + '</strong><small>' + formatProbability(drop.coverageBefore) + ' → ' + formatProbability(drop.coverageAfter) + '</small></span><b>−' + formatProbability(drop.drop) + '</b></div>';
      }).join('') + '</div>'
    : '';
  const coverageChart = coverageProgress.length
    ? '<div class="coverage-chart-wrap"><div class="coverage-chart-heading"><strong>Como a cobertura evolui lance a lance</strong><span>Até o lance 12</span></div><div class="coverage-chart-legend"><span><i class="coverage-legend-covered"></i>Cobertura</span><span><i class="coverage-legend-evaluable"></i>Caminhos avaliáveis</span></div><div class="coverage-ply-chart">' + coverageProgress.map(item => {
        const coverageValue = item.coverage === null ? 0 : Math.round(item.coverage * 100);
        const evaluableValue = Math.round(item.dataCompleteness * 100);
        const side = item.ply % 2 ? 'B' : 'P';
        const title = 'Meio-lance ' + item.ply + ' (' + (side === 'B' ? 'brancas' : 'pretas') + ') · cobertura ' + (item.coverage === null ? 'sem dados' : formatProbability(item.coverage)) + ' · caminhos avaliáveis ' + formatProbability(item.dataCompleteness);
        return '<div class="coverage-ply" title="' + title + '"><div class="coverage-ply-bars"><span class="coverage-ply-covered" style="height:' + coverageValue + '%"></span><span class="coverage-ply-evaluable" style="height:' + evaluableValue + '%"></span></div><small>' + Math.ceil(item.ply / 2) + side + '</small></div>';
      }).join('') + '</div><p class="coverage-chart-note">Cada coluna representa um meio-lance: B = brancas, P = pretas. Passe o cursor sobre uma coluna para ver os percentuais exatos.</p></div>' + coverageDropMarkup
    : '';
  const coverageMarkup = report?.coverage
    ? '<div class="coverage-metrics"><div class="coverage-metric"><span>COBERTURA ATÉ O LANCE 10</span><strong>' + (report.coverage[10].coverage === null ? '—' : formatProbability(report.coverage[10].coverage)) + '</strong><small>Caminhos avaliáveis: ' + formatProbability(report.coverage[10].dataCompleteness) + '</small></div><div class="coverage-metric"><span>COBERTURA ATÉ O LANCE 12</span><strong>' + (report.coverage[12].coverage === null ? '—' : formatProbability(report.coverage[12].coverage)) + '</strong><small>Caminhos avaliáveis: ' + formatProbability(report.coverage[12].dataCompleteness) + '</small></div></div>' + coverageChart + '<p class="blind-spot-meta">Estimativa ponderada pelas partidas do Lichess. No seu turno, só entram as alternativas salvas; transposições são contadas uma única vez.</p>'
    : '';
  const sourceOptions = '<option value="lichess" ' + (state.explorerSource === 'lichess' ? 'selected' : '') + '>Base geral do Lichess</option><option value="masters" ' + (state.explorerSource === 'masters' ? 'selected' : '') + '>Base Masters (mestres)</option>';
  const ratingOptions = [1600, 1800, 2000, 2200, 2500].map(value => '<option value="' + value + '" ' + (Number(state.explorerMinRating) === value ? 'selected' : '') + '>' + value + '+</option>').join('');
  const filterMarkup = '<div class="blind-spot-filters"><label for="explorer-source">FONTE DAS PARTIDAS</label><select id="explorer-source" ' + (state.blindSpotBusy ? 'disabled' : '') + '>' + sourceOptions + '</select>' +
    (state.explorerSource === 'lichess' ? '<label for="explorer-min-rating">RATING MÍNIMO</label><select id="explorer-min-rating" ' + (state.blindSpotBusy ? 'disabled' : '') + '>' + ratingOptions + '</select><small>Inclui os grupos de rating a partir do selecionado. Ex.: 2000+ = 2000, 2200 e 2500. Partidas rapid e classical.</small>' : '<small>Base independente de partidas de mestres; não possui filtro por faixa de rating.</small>') + '</div>';
  return '<section class="card blind-spot-panel"><div class="blind-spot-heading"><div><div class="eyebrow">ANÁLISE DE PONTOS CEGOS</div><strong>O que o adversário pode jogar?</strong><p>As estatísticas, a cobertura e os pontos cegos usam a mesma fonte e os mesmos filtros. A base Masters é independente e nunca substitui automaticamente a base geral.</p></div><button type="button" class="button" id="blind-spot-scan" ' + (state.blindSpotBusy ? 'disabled' : '') + '>' + (state.blindSpotBusy ? 'Analisando…' : 'Analisar repertório') + '</button></div>' + filterMarkup + '<label class="blind-spot-scope-label" for="blind-spot-start">Analisar a partir de uma sequência (opcional)</label><input class="blind-spot-scope-input" id="blind-spot-start" type="text" value="' + escapeHtml(state.blindSpotStartMoves) + '" placeholder="Ex.: 1. e4 e5 2. f4" ' + (state.blindSpotBusy ? 'disabled' : '') + ' /><small class="blind-spot-scope-help">Deixe vazio para analisar o repertório inteiro. A sequência precisa existir na sua árvore.</small>' + coverageMarkup + '<p class="blind-spot-status" id="blind-spot-status">' + escapeHtml(state.blindSpotStatus || 'A análise consulta as posições necessárias da árvore e guarda os resultados no cache local.') + '</p>' + reportMeta + resultMarkup + sharedMarkup + suggestionsMarkup + '</section>';
}

function renderExplorerNode(node, depth, rendered, arrivedBy = '') {
  const nodeId = state.explorerNodes.push(node) - 1;
  if (rendered.has(node.key)) {
    return '<button type="button" class="tree-transposition" data-tree-select="' + nodeId + '" title="Esta posição já aparece em outro ramo">↗ Posição compartilhada · ver</button>';
  }
  rendered.add(node.key);
  const hasMoves = node.edges.length > 0;
  const expanded = state.explorerExpanded.has(node.key);
  const heading = arrivedBy ? 'Após ' + arrivedBy : 'Posição inicial';
  const turn = node.position ? (node.position.color === 'w' ? 'Brancas jogam' : 'Pretas jogam') : 'Fim da linha';
  const selected = state.explorerSelectedKey === node.key ? ' tree-node-selected' : '';
  const status = node.position ? (Number(node.position.reps ?? 0) > 0 ? 'REVISADA' : 'NOVA') : 'FINAL';
  const branches = expanded && hasMoves
    ? '<div class="tree-branches">' + node.edges.map((edge, index) => renderExplorerBranch(edge, depth + 1, rendered, index, node.edges.length)).join('') + '</div>'
    : hasMoves
      ? '<div class="tree-collapsed-note">' + node.edges.length + ' continuação(ões) recolhida(s)</div>'
      : '<div class="tree-collapsed-note">Nenhum lance seguinte cadastrado.</div>';
  return '<section class="tree-node' + selected + '" style="--tree-depth:' + Math.min(depth, 12) + '"><div class="tree-node-heading"><button type="button" class="tree-node-toggle" data-tree-toggle="' + nodeId + '" ' + (!hasMoves ? 'disabled' : '') + '>' + (hasMoves ? (expanded ? '⊖' : '⊕') : '•') + '</button><button type="button" class="tree-node-title" data-tree-select="' + nodeId + '">' + escapeHtml(heading) + '</button><span class="tree-turn">' + turn + '</span><span class="tree-status">' + status + '</span></div>' + branches + '</section>';
}
function renderExplorerBranch(firstEdge, depth, rendered, branchIndex, siblingCount) {
  const parts = [];
  let edge = firstEdge;
  let first = true;
  let nested = '';
  while (edge) {
    const edgeId = state.explorerEdges.push(edge) - 1;
    const moveLabel = formatExplorerMoveLabel(edge.source.fen, edge.san);
    const edgeKey = edge.source.key + '|' + edge.uci + '|' + edge.target.key;
    const matched = state.explorerMatchedEdgeKeys.includes(edgeKey);
    const active = matched || state.explorerSelectedKey === edge.target.key ? ' tree-move-selected' : '';
    const autoMatch = matched ? ' tree-move-auto-match' : '';
    const annotations = annotationLabels({ annotations: edge.annotations });
    const annotationMarkup = annotations.length
      ? '<span class="tree-annotations">' + annotations.map(item => '<span title="' + escapeHtml(item.label) + '">' + escapeHtml(item.symbol) + '</span>').join('') + '</span>'
      : '';
    const comments = edge.comments.length
      ? '<span class="tree-comment">' + edge.comments.map(escapeHtml).join(' · ') + '</span>'
      : '';
    const kind = first && siblingCount > 1
      ? '<span class="tree-line-kind">' + (branchIndex === 0 ? 'Principal' : 'Alternativa') + '</span>'
      : '';
    const source = first && edge.sourceGames.length ? '<span class="tree-source">PGN ' + edge.sourceGames.join(', ') + '</span>' : '';
    const transposition = edge.transposition
      ? '<button type="button" class="tree-transposition" data-tree-edge="' + edgeId + '" title="Ir para a posição equivalente na linha principal">↗ Transpõe para a linha principal</button>'
      : '';
    const lineSelector = edge.lineSelector ?? (edge.sourceGroupId ? { sourceGroupId: edge.sourceGroupId } : null);
    const lineSources = edge.lineSources?.length ? edge.lineSources : lineSelector ? [lineSelector] : [];
    const canDeleteInCurrentScope = state.explorerScopeColor === 'single';
    const deleteLineAction = canDeleteInCurrentScope && first
      ? lineSources.filter(selector => selector.sourceGroupId && selector.prefixUci?.length === 1).map(selector =>
          '<button type="button" class="tree-line-delete" data-line-delete="' + escapeHtml(JSON.stringify({ sourceGroupId: selector.sourceGroupId, path: selector.path ?? 'mainline' })) + '" data-line-label="' + escapeHtml(edge.rootSan || moveLabel) + '" title="Excluir esta importação sem remover as outras linhas compartilhadas">Excluir linha</button>'
        ).join('')
      : '';
    const deleteBranchAction = canDeleteInCurrentScope && lineSelector?.prefixUci?.length
      ? '<button type="button" class="tree-line-delete" data-line-branch="' + escapeHtml(JSON.stringify(lineSelector)) + '" data-line-label="' + escapeHtml(moveLabel) + '" title="Excluir somente este lance e suas continuações">Excluir ramo</button>'
      : '';
    parts.push('<span class="tree-ply"><button type="button" class="tree-move' + active + autoMatch + '" data-tree-edge="' + edgeId + '"><span>' + escapeHtml(moveLabel) + '</span>' + annotationMarkup + '</button>' + kind + source + comments + deleteLineAction + deleteBranchAction + '</span>');
    if (edge.transposition) {
      nested = transposition;
      break;
    }
    const target = edge.target;
    if (rendered.has(target.key)) {
      const targetId = state.explorerNodes.push(target) - 1;
      nested = '<button type="button" class="tree-transposition" data-tree-select="' + targetId + '" title="Esta posição já aparece em outro ramo">↗ Posição compartilhada · ver</button>';
      break;
    }
    if (target.edges.length === 1) {
      rendered.add(target.key);
      edge = target.edges[0];
      first = false;
      continue;
    }
    nested = renderExplorerNode(target, depth, rendered, moveLabel);
    break;
  }
  return '<div class="tree-branch"><div class="tree-line' + (branchIndex === 0 ? ' tree-line-principal' : '') + '">' + parts.join('<span class="tree-sequence-link" aria-hidden="true"></span>') + '</div>' + (nested ? '<div class="tree-line-continuation">' + nested + '</div>' : '') + '</div>';
}

function sharedTranspositionPanelMarkup() {
  const fen = state.explorerFen;
  const groups = findSharedTranspositions(fen, state.activeRepertoireId, state.allPositions, state.repertoires);
  if (!groups.length) return '';
  const activeCard = state.positions.find(position => {
    const positionFen = position.fen ?? position.positionKey;
    return positionFen && normalizeFen(positionFen) === normalizeFen(fen);
  });
  const existing = new Set((activeCard?.acceptedMoves ?? (activeCard?.expectedUci ? [{ uci: activeCard.expectedUci }] : []))
    .map(move => String(move.uci ?? '').trim().toLowerCase()));
  const groupMarkup = groups.map(group =>
    '<section class="shared-transposition-source"><div class="shared-source-heading"><strong>' + escapeHtml(group.name) + '</strong><span>' + escapeHtml(group.opening) + '</span></div>' +
    group.moves.map(move => {
      const already = existing.has(move.uci);
      const disabled = !activeCard || already;
      return '<div class="shared-move-row"><div><strong>' + escapeHtml(move.san) + '</strong><small>' + escapeHtml(move.uci) + '</small></div><button type="button" class="shared-move-action" data-shared-move="' + escapeHtml(move.uci) + '" data-shared-source-id="' + escapeHtml(move.sourcePositionId ?? '') + '" ' + (disabled ? 'disabled' : '') + '>' + (already ? 'Já disponível' : activeCard ? 'Adicionar ao atual' : 'Cadastre a posição primeiro') + '</button></div>';
    }).join('') + '</section>'
  ).join('');
  return '<section class="card shared-transposition-panel"><div class="eyebrow">TRANSPOSIÇÃO ENTRE REPERTÓRIOS</div><strong>Você já conhece esta posição em outro repertório</strong><p>As respostas abaixo vêm de outros repertórios. Escolha individualmente quais deseja aproveitar; o repertório de origem não será alterado.</p>' +
    groupMarkup + (activeCard ? '<small class="shared-transposition-note">Os lances adicionados serão aceitos neste cartão, sem reiniciar o FSRS nem alterar o histórico.</small>' : '<small class="shared-transposition-note">Esta posição ainda não tem um cartão neste repertório. Importe uma linha que a contenha para poder aproveitar as respostas.</small>') + '</section>';
}

async function loadExplorerPositionComparison() {
  const panel = $('#explorer-position-stats');
  if (!panel) return;
  const requestId = ++state.explorerStatsRequestId;
  const fen = state.explorerFen;
  const minimum = state.explorerMinRating;
  const generalFilters = {
    source: 'lichess',
    ratings: ratingsForMinimum(minimum),
    speeds: state.explorerSpeeds
  };
  panel.innerHTML = '<p class="explorer-stats-status">Comparando Lichess ' + minimum + '+ com a base Masters…</p>';
  if (!isLichessConnected()) {
    panel.innerHTML = '<p class="explorer-stats-status">Conecte sua conta Lichess para consultar as duas bases.</p>';
    return;
  }

  const [generalResult, mastersResult] = await Promise.allSettled([
    getLichessStatsCached(fen, generalFilters),
    getLichessStatsCached(fen, { source: 'masters' })
  ]);
  if (requestId !== state.explorerStatsRequestId || fen !== state.explorerFen
    || minimum !== state.explorerMinRating || !$('#explorer-position-stats')) return;

  const summarize = result => {
    if (result.status !== 'fulfilled') return { error: result.reason?.message || 'Falha na consulta.' };
    const stats = result.value.stats;
    const total = Number(stats?.white ?? 0) + Number(stats?.draws ?? 0) + Number(stats?.black ?? 0);
    const moves = Array.isArray(stats?.moves) ? stats.moves : [];
    const byMove = new Map();
    for (const move of moves) {
      const key = move.uci || move.san;
      if (!key) continue;
      const games = Number(move.white ?? 0) + Number(move.draws ?? 0) + Number(move.black ?? 0);
      byMove.set(key, {
        san: move.san || key,
        games,
        probability: total > 0 ? games / total : 0,
        averageRating: Number(move.averageRating ?? 0)
      });
    }
    return { total, byMove, cached: result.value.cached };
  };

  const general = summarize(generalResult);
  const masters = summarize(mastersResult);
  const sourceCard = (label, summary) => {
    if (summary.error) return '<div class="explorer-compare-source"><strong>' + label + '</strong><p class="explorer-stats-status">Não foi possível consultar: ' + escapeHtml(summary.error) + '</p></div>';
    return '<div class="explorer-compare-source"><strong>' + label + '</strong><b>' + summary.total.toLocaleString('pt-BR') + '</b><small>partidas nesta posição · ' + (summary.cached ? 'cache local' : 'consulta atualizada') + '</small></div>';
  };
  if (general.error && masters.error) {
    panel.innerHTML = '<div class="explorer-stats-heading"><strong>Comparativo de popularidade</strong></div>' + sourceCard('Lichess ' + minimum + '+', general) + sourceCard('Masters', masters);
    return;
  }

  const union = new Set([
    ...(!general.error ? general.byMove.keys() : []),
    ...(!masters.error ? masters.byMove.keys() : [])
  ]);
  const rows = [...union].map(key => {
    const g = general.error ? null : general.byMove.get(key);
    const m = masters.error ? null : masters.byMove.get(key);
    return { key, san: g?.san || m?.san || key, general: g, masters: m,
      delta: (m?.probability ?? 0) - (g?.probability ?? 0) };
  }).sort((a, b) => Math.max(b.general?.probability ?? 0, b.masters?.probability ?? 0)
    - Math.max(a.general?.probability ?? 0, a.masters?.probability ?? 0)).slice(0, 12);

  const percent = value => (value * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
  const probabilityCell = item => item
    ? '<strong>' + percent(item.probability) + '</strong><small>' + item.games.toLocaleString('pt-BR') + ' partidas</small>'
    : '<span class="explorer-compare-missing">—</span>';
  const tableRows = rows.map(row => {
    const delta = row.delta * 100;
    const deltaLabel = (delta > 0 ? '+' : '') + delta.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' p.p.';
    const deltaClass = delta > 0.005 ? 'is-higher' : delta < -0.005 ? 'is-lower' : '';
    return '<tr><th scope="row"><strong>' + escapeHtml(row.san) + '</strong></th><td>' + probabilityCell(row.general) + '</td><td>' + probabilityCell(row.masters) + '</td><td class="' + deltaClass + '">' + deltaLabel + '</td></tr>';
  }).join('');
  panel.innerHTML = '<div class="explorer-stats-heading"><strong>Comparativo de popularidade dos lances</strong><small>Mesma posição · duas bases independentes</small></div>' +
    '<div class="explorer-compare-sources">' + sourceCard('Lichess ' + minimum + '+', general) + sourceCard('Masters', masters) + '</div>' +
    '<p class="explorer-stats-status">Frequência = partidas que escolheram o lance ÷ total de partidas na posição. A diferença é Masters menos Lichess, em pontos percentuais.</p>' +
    (rows.length ? '<div class="explorer-compare-table-wrap"><table class="explorer-compare-table"><thead><tr><th>Lance</th><th>Lichess ' + minimum + '+</th><th>Masters</th><th>Diferença</th></tr></thead><tbody>' + tableRows + '</tbody></table></div>' : '<p class="explorer-stats-status">Ainda não há lances com estatísticas para comparar nesta posição.</p>');
}

function resetExplorerForScopeChange() {
  state.explorerInitialized = false;
  state.explorerFen = null;
  state.explorerSelectedKey = null;
  state.explorerHistory = [];
  state.explorerHistoryIndex = 0;
  state.explorerExpanded = new Set();
  state.explorerBlindSpot = null;
  state.explorerMatchedEdgeKeys = [];
  state.blindSpotReport = null;
  state.blindSpotStatus = '';
}


// Shared 2D/3D controls for the Explorer and game review screens.
let explorer3dController = null;
let explorer3dToken = 0;
let games3dController = null;
let games3dToken = 0;
let selectedGameBoardIndex = -1;
let selectedGamePly = 0;
function auxiliaryBoardControlsMarkup() {
  const is3d = studyBoardMode === '3d';
  return '<div class="study-board-mode" role="group" aria-label="Aparência do tabuleiro"><span>Tabuleiro</span>'
    + '<button type="button" data-aux-board-mode="2d" aria-pressed="'+(!is3d)+'" class="'+(!is3d?'active':'')+'">2D</button>'
    + '<button type="button" data-aux-board-mode="3d" aria-pressed="'+is3d+'" class="'+(is3d?'active':'')+'">3D</button>'
    + '<button type="button" data-aux-board-sounds aria-pressed="'+boardSoundsEnabled+'" class="'+(boardSoundsEnabled?'active':'')+'">Som: '+(boardSoundsEnabled?'ligado':'desligado')+'</button></div>';
}
function bindAuxiliaryBoardControls(root, rerender) {
  root.querySelectorAll('[data-aux-board-mode]').forEach(button => button.addEventListener('click', () => {
    const mode = button.dataset.auxBoardMode;
    if (mode !== '2d' && mode !== '3d' || mode === studyBoardMode) return;
    studyBoardMode = writeStudyBoardMode(mode);
    rerender();
  }));
  root.querySelector('[data-aux-board-sounds]')?.addEventListener('click', () => {
    boardSoundsEnabled = writeBoardSoundsEnabled(!boardSoundsEnabled);
    rerender();
  });
}
function destroyExplorer3d() { explorer3dToken++; explorer3dController?.destroy(); explorer3dController = null; }
function destroyGames3d() { games3dToken++; games3dController?.destroy(); games3dController = null; }
async function mountExplorer3d(host, fen, graph) {
  const token = ++explorer3dToken;
  try {
    const module = await import('./three-board.js');
    if (token !== explorer3dToken || !$('#explorer-board-3d')) return;
    explorer3dController = await module.mountChessboard3D(host, { fen, flipped: state.explorerFlipped, interactive: true, onMove: move => {
      if (token !== explorer3dToken) return;
      const game = new Chess(state.explorerFen);
      const legal = game.moves({ square: move.from, verbose: true }).find(item => item.to === move.to && (!item.promotion || item.promotion === move.promotion));
      if (!legal) return;
      const played = game.move({ from: move.from, to: move.to, ...(legal.promotion ? { promotion: legal.promotion } : {}) });
      if (!played) return;
      playBoardSound(played, game, boardSoundsEnabled);
      const uci = played.from + played.to + (played.promotion ?? '');
      const matches = findExplorerMoveEdges(graph, state.explorerFen, uci, state.explorerSelectedKey);
      const nextFen = game.fen();
      state.explorerFen = nextFen;
      state.explorerSelectedKey = matches[0]?.target.key ?? null;
      state.explorerLastMove = [played.from, played.to];
      state.explorerMatchedEdgeKeys = matches.map(edge => edge.source.key + '|' + edge.uci + '|' + edge.target.key);
      state.explorerOffBook = matches.length === 0;
      state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
      state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
      state.explorerHistory.push({ fen: nextFen, key: state.explorerSelectedKey, lastMove: [played.from, played.to], matchedEdgeKeys: [...state.explorerMatchedEdgeKeys], offBook: state.explorerOffBook });
      state.explorerHistoryIndex = state.explorerHistory.length - 1;
      renderExplorer();
    }});
  } catch (error) { if (token === explorer3dToken) toast('Não foi possível carregar o tabuleiro 3D: ' + error.message); }
}
async function mountGames3d(host, fen, flipped) {
  const token = ++games3dToken;
  try {
    const module = await import('./three-board.js');
    if (token !== games3dToken || !$('#games-board-3d')) return;
    games3dController = await module.mountChessboard3D(host, { fen, flipped, interactive: false });
  } catch (error) { if (token === games3dToken) toast('Não foi possível carregar o tabuleiro 3D: ' + error.message); }
}

function renderExplorer() {
  const explorerPositions = state.explorerScopeColor === 'single'
    ? state.positions
    : aggregateExplorerPositions(selectExplorerPositions(state.allPositions, state.repertoires, state.explorerScopeColor, state.explorerScopeIds));
  const graph = buildExplorerGraph(explorerPositions);
  if (!explorerPositions.length || !graph.roots.length) {
    $('#view-root').innerHTML = '<div class="empty-state"><div class="empty-icon">♜</div><h2>Seu explorador está vazio</h2><p>Importe um PGN para visualizar as linhas, variantes e transposições do repertório.</p><button class="button" id="explorer-import">＋ Importar PGN</button></div>';
    $('#explorer-import')?.addEventListener('click', () => $('#pgn-file').click());
    return;
  }
  if (!state.explorerInitialized) {
    graph.roots.forEach(root => state.explorerExpanded.add(root.key));
    state.explorerFen = graph.roots[0].fen;
    state.explorerSelectedKey = graph.roots[0].key;
    state.explorerHistory = [{ fen: graph.roots[0].fen, key: graph.roots[0].key, lastMove: [] }];
    state.explorerHistoryIndex = 0;
    const activeRepertoire = state.repertoires.find(item => item.id === state.activeRepertoireId);
    state.explorerFlipped = state.explorerScopeColor === 'b' || (state.explorerScopeColor === 'single' && activeRepertoire?.color === 'b');
    state.explorerInitialized = true;
  }
  const selectedKey = state.explorerSelectedKey;
  if (selectedKey && !graph.byKey.has(selectedKey)) {
    state.explorerFen = graph.roots[0].fen;
    state.explorerSelectedKey = graph.roots[0].key;
    state.explorerHistory = [{ fen: graph.roots[0].fen, key: graph.roots[0].key, lastMove: [] }];
    state.explorerHistoryIndex = 0;
  }
  state.boardFlipped = state.explorerFlipped;
  state.selectedSquare = state.explorerSelectedSquare; state.legalTargets = [...state.explorerLegalTargets]; state.hintArrow = state.explorerBlindSpot?.uci ?? null;
  state.lastMoveSquares = [...state.explorerLastMove];
  const explorerBoardMarkup = studyBoardMode === '3d'
    ? auxiliaryBoardControlsMarkup() + '<div class="study-board-3d" id="explorer-board-3d" aria-label="Tabuleiro tridimensional"></div>'
    : auxiliaryBoardControlsMarkup() + boardMarkup(state.explorerFen, true, state.explorerAnimateMove === true);
  state.explorerAnimateMove = false;
  state.explorerNodes = [];
  state.explorerEdges = [];
  const rendered = new Set();
  const treeMarkup = '<section class="tree-root-aggregate"><div class="tree-root-heading"><strong>INÍCIO DO REPERTÓRIO</strong><span>' + graph.roots.length + (graph.roots.length === 1 ? ' posição inicial' : ' posições iniciais') + '</span></div><div class="tree-branches">' +
    graph.roots.map(root => renderExplorerNode(root, 1, rendered)).join('') + '</div></section>';
  const transpositions = graph.nodes.reduce((count, node) => count + node.edges.filter(edge => edge.transposition).length, 0);
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const collective = state.explorerScopeColor !== 'single';
  const scopedRepertoires = collective
    ? state.repertoires.filter(item => !item.archived && item.color === state.explorerScopeColor && state.explorerScopeIds.includes(item.id))
    : [];
  const scopeOptions = '<option value="single" ' + (!collective ? 'selected' : '') + '>Um repertório</option><option value="w" ' + (state.explorerScopeColor === 'w' ? 'selected' : '') + '>Repertórios de Brancas</option><option value="b" ' + (state.explorerScopeColor === 'b' ? 'selected' : '') + '>Repertórios de Negras</option>';
  const scopeMarkup = '<section class="card explorer-scope-card"><label for="explorer-scope-mode">ESCOPO DA EXPLORAÇÃO</label><select id="explorer-scope-mode">' + scopeOptions + '</select>' +
    (collective ? '<label for="explorer-scope-repertoires">REPERTÓRIOS INCLUÍDOS</label><select id="explorer-scope-repertoires" multiple size="' + Math.min(5, Math.max(2, state.repertoires.filter(item => !item.archived && item.color === state.explorerScopeColor).length)) + '">' +
      state.repertoires.filter(item => !item.archived && item.color === state.explorerScopeColor).map(item => '<option value="' + escapeHtml(item.id) + '" ' + (state.explorerScopeIds.includes(item.id) ? 'selected' : '') + '>' + escapeHtml(item.name) + '</option>').join('') +
      '</select><small>Use Ctrl (ou ⌘ no Mac) para selecionar vários. Sem seleção, nenhum repertório será incluído.</small>' : '') +
    '</section>';
  const explorerTitle = collective
    ? (state.explorerScopeColor === 'w' ? 'Brancas' : 'Negras') + ' · ' + scopedRepertoires.length + ' repertório(s)'
    : active?.name ?? 'Repertório';
  const previousExplorerHost = $('#explorer-board-3d');
  $('#view-root').innerHTML = scopeMarkup + '<div class="explorer-summary"><span>' + countUniqueExplorerPositions(graph) + ' posições cadastradas</span><span>' + transpositions + ' transposições reconhecidas</span><span>' + graph.roots.length + ' início(s) de partida</span></div>' + blindSpotPanelMarkup(collective) + '<div class="explorer-layout"><section class="card explorer-tree-card"><div class="card-top"><div><div class="eyebrow">ÁRVORE DE VARIANTES</div><strong>' + escapeHtml(explorerTitle) + '</strong></div><button type="button" class="icon-button" id="tree-expand-roots">Expandir uma camada</button></div><div class="explorer-tree-scroll">' + treeMarkup + '</div></section><section class="card board-card explorer-board-card"><div class="card-top"><span class="pill">' + (state.explorerOffBook ? 'FORA DO REPERTÓRIO' : 'POSIÇÃO SELECIONADA') + '</span><button type="button" class="stockfish-quick-toggle" id="stockfish-quick-toggle" aria-label="' + (['loading','analyzing'].includes(state.stockfish.status) ? 'Interromper Stockfish' : 'Ativar Stockfish') + '">' + (['loading','analyzing'].includes(state.stockfish.status) ? '■' : '▶') + ' <span>' + (['loading','analyzing'].includes(state.stockfish.status) ? 'Parar' : state.stockfish.result ? escapeHtml(state.stockfish.result.mate !== null && state.stockfish.result.mate !== undefined ? '#' + Math.abs(state.stockfish.result.mate) : ((state.stockfish.result.scoreCp > 0 ? '+' : '') + (state.stockfish.result.scoreCp / 100).toFixed(2))) : 'Stockfish') + '</span></button><span class="muted">' + escapeHtml(collective ? (state.explorerScopeColor === 'w' ? 'Brancas' : 'Pretas') : active?.color === 'b' ? 'Pretas' : active?.color === 'w' ? 'Brancas' : 'Ambas') + '</span></div>' + explorerBoardMarkup + '<div class="board-controls"><button class="icon-button" id="explorer-back" type="button">← Voltar</button><button class="icon-button" id="explorer-forward" type="button">Avançar →</button><button class="icon-button" id="explorer-flip" type="button">↻ Girar</button><button class="icon-button" id="explorer-start" type="button">⌂ Início</button></div><div class="explorer-move-feedback">' + (state.explorerBlindSpot ? 'Ponto cego: ' + escapeHtml(state.explorerBlindSpot.san) + ' é uma resposta popular que ainda não está cadastrada. A seta marca o lance no tabuleiro.' : (state.explorerOffBook ? 'Esse lance é legal, mas não encontrei uma continuação cadastrada a partir dele. Você pode continuar explorando livremente.' : state.explorerMatchedEdgeKeys.length ? 'Continuação encontrada: as linhas correspondentes estão destacadas na árvore.' : 'Faça um lance no tabuleiro para localizar automaticamente as linhas que continuam.')) + '</div><div id="explorer-position-stats" class="explorer-position-stats"></div><div class="explorer-fen"><span>FEN DA POSIÇÃO</span><code>' + escapeHtml(state.explorerFen) + '</code></div>' + stockfishPanelMarkup(state.explorerFen, 'Explorador', explorerPositions) + (collective ? '' : sharedTranspositionPanelMarkup()) + '</section></div>';
  bindStockfishPanel();
  bindAuxiliaryBoardControls($('#view-root'), () => renderExplorer());
  if (studyBoardMode === '3d') {
    const freshHost = $('#explorer-board-3d');
    if (previousExplorerHost && explorer3dController) {
      freshHost?.replaceWith(previousExplorerHost);
      explorer3dController.update({ fen: state.explorerFen, flipped: state.explorerFlipped, interactive: true });
    } else if (freshHost) mountExplorer3d(freshHost, state.explorerFen, graph);
  } else destroyExplorer3d();
  $('#explorer-scope-mode')?.addEventListener('change', event => {
    state.explorerScopeColor = event.target.value;
    state.explorerScopeIds = state.explorerScopeColor === 'single' ? [] : state.repertoires.filter(item => !item.archived && item.color === state.explorerScopeColor).map(item => item.id);
    resetExplorerForScopeChange();
    renderExplorer();
  });
  $('#explorer-scope-repertoires')?.addEventListener('change', event => {
    state.explorerScopeIds = [...event.target.selectedOptions].map(option => option.value);
    resetExplorerForScopeChange();
    renderExplorer();
  });
  loadExplorerPositionComparison();
  $('#view-root').querySelectorAll('[data-shared-move]').forEach(button => button.addEventListener('click', async () => {
    const uci = button.dataset.sharedMove;
    const sourcePositionId = button.dataset.sharedSourceId;
    const sourcePosition = state.allPositions.find(position => position.id === sourcePositionId);
    const sourceRepertoireId = sourcePosition?.repertoireId ?? LEGACY_REPERTOIRE_ID;
    const group = findSharedTranspositions(state.explorerFen, state.activeRepertoireId, state.allPositions, state.repertoires)
      .find(item => item.repertoireId === sourceRepertoireId);
    const move = group?.moves.find(item => item.uci === uci && item.sourcePositionId === sourcePositionId);
    const target = state.allPositions.find(position => {
      const positionFen = position.fen ?? position.positionKey;
      return (position.repertoireId ?? LEGACY_REPERTOIRE_ID) === state.activeRepertoireId
        && positionFen && normalizeFen(positionFen) === normalizeFen(state.explorerFen);
    });
    if (!target || !move) { toast('Não foi possível localizar a posição ou a resposta compartilhada.'); return; }
    const merged = mergeSharedMove(target, move);
    if (merged === target) { toast('Esse lance já está cadastrado neste repertório.'); return; }
    try {
      const withMoveCards = await ensureMoveCards(merged);
      await putPosition(withMoveCards);
      state.positions = state.positions.map(position => position.id === withMoveCards.id
        ? { ...withMoveCards, schedule: hydrateSchedule(withMoveCards.schedule), moveCards: withMoveCards.moveCards.map(card => ({ ...card, schedule: hydrateSchedule(card.schedule) })) } : position);
      state.allPositions = state.allPositions.map(position => position.id === withMoveCards.id ? withMoveCards : position);
      state.studyCards = flattenStudyCards(state.positions);
      refreshCounts();
      renderExplorer();
      toast('Lance compartilhado adicionado. Histórico FSRS preservado!');
    } catch (error) {
      toast('Não foi possível adicionar o lance: ' + error.message);
    }
  }));
  $('#view-root').querySelectorAll('[data-expansion-view]').forEach(button => button.addEventListener('click', () => {
    const item = state.blindSpotReport?.expansionSuggestions?.[Number(button.dataset.expansionView)];
    if (!item?.fen) return;
    const node = (item.nodeKey && graph.byKey.get(item.nodeKey))
      || graph.nodes.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen))
      || graph.roots.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen));
    const key = node?.key ?? item.nodeKey ?? null;
    state.explorerFen = item.fen;
    state.explorerSelectedKey = key;
    state.explorerBlindSpot = null;
    state.explorerOffBook = false;
    state.explorerMatchedEdgeKeys = [];
    state.explorerSelectedSquare = null;
    state.explorerLegalTargets = [];
    state.explorerLastMove = [];
    state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
    state.explorerHistory.push({ fen: item.fen, key, lastMove: [] });
    state.explorerHistoryIndex = state.explorerHistory.length - 1;
    if (key) state.explorerExpanded.add(key);
    renderExplorer();
    $('#interactive-board')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }));
  $('#view-root').querySelectorAll('[data-expansion-add]').forEach(button => button.addEventListener('click', async () => {
    const item = state.blindSpotReport?.expansionSuggestions?.[Number(button.dataset.expansionAdd)];
    if (!item?.positionId) return;
    const position = state.allPositions.find(candidate => String(candidate.id) === String(item.positionId));
    if (!position || (position.repertoireId ?? LEGACY_REPERTOIRE_ID) !== state.activeRepertoireId) {
      toast('A posição desta sugestão não pertence mais ao repertório ativo.');
      return;
    }
    const merged = mergeExpansionSuggestion(position, item);
    if (merged === position) { toast('Esse lance já está cadastrado.'); return; }
    try {
      const withMoveCards = await ensureMoveCards(merged);
      await putPosition(withMoveCards);
      state.allPositions = state.allPositions.map(candidate => candidate.id === withMoveCards.id ? withMoveCards : candidate);
      state.positions = state.positions.map(candidate => candidate.id === withMoveCards.id
        ? { ...withMoveCards, schedule: hydrateSchedule(withMoveCards.schedule), moveCards: withMoveCards.moveCards.map(card => ({ ...card, schedule: hydrateSchedule(card.schedule) })) }
        : candidate);
      state.studyCards = flattenStudyCards(state.positions);
      refreshCounts();
      renderExplorer();
      toast('Alternativa adicionada ao repertório! O agendamento FSRS e o histórico foram preservados.');
    } catch (error) {
      toast('Não foi possível adicionar a sugestão: ' + error.message);
    }
  }));
  $('#explorer-source')?.addEventListener('change', async event => {
    state.explorerSource = event.target.value === 'masters' ? 'masters' : 'lichess';
    state.blindSpotReport = null;
    state.blindSpotStatus = 'Fonte alterada. Execute a análise para consultar as novas estatísticas.';
    await setSetting('explorerSource', state.explorerSource);
    renderExplorer();
  });
  $('#explorer-min-rating')?.addEventListener('change', async event => {
    const value = Number(event.target.value);
    if (![1600, 1800, 2000, 2200, 2500].includes(value)) return;
    state.explorerMinRating = value;
    state.blindSpotReport = null;
    state.blindSpotStatus = 'Rating mínimo alterado. Execute a análise para atualizar as estatísticas.';
    await setSetting('explorerMinRating', value);
    renderExplorer();
  });
  $('#blind-spot-start')?.addEventListener('input', event => { state.blindSpotStartMoves = event.target.value; });
  $('#blind-spot-scan')?.addEventListener('click', () => runBlindSpotAnalysis(graph, state.blindSpotStartMoves, explorerPositions));
  $('#view-root').querySelectorAll('[data-shared-knowledge-index]').forEach(button => button.addEventListener('click', () => {
    const item = state.blindSpotReport?.sharedKnowledge?.[Number(button.dataset.sharedKnowledgeIndex)];
    if (!item?.fen) return;
    const node = (item.nodeKey && graph.byKey.get(item.nodeKey))
      || graph.nodes.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen))
      || graph.roots.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen));
    const key = node?.key ?? item.nodeKey ?? null;
    state.explorerFen = item.fen;
    state.explorerSelectedKey = key;
    state.explorerBlindSpot = null;
    state.explorerOffBook = false;
    state.explorerMatchedEdgeKeys = [];
    state.explorerSelectedSquare = null;
    state.explorerLegalTargets = [];
    state.explorerLastMove = [];
    state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
    state.explorerHistory.push({ fen: item.fen, key, lastMove: [] });
    state.explorerHistoryIndex = state.explorerHistory.length - 1;
    if (key) state.explorerExpanded.add(key);
    renderExplorer();
    $('#interactive-board')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }));
  $('#view-root').querySelectorAll('[data-blind-spot-index]').forEach(button => button.addEventListener('click', () => {
    const item = state.blindSpotReport?.blindSpots?.[Number(button.dataset.blindSpotIndex)];
    if (!item?.fen) return;
    const node = (item.nodeKey && graph.byKey.get(item.nodeKey))
      || graph.nodes.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen))
      || graph.roots.find(candidate => normalizeFen(candidate.fen) === normalizeFen(item.fen));
    const key = node?.key ?? item.nodeKey ?? null;
    state.explorerFen = item.fen;
    state.explorerSelectedKey = key;
    state.explorerBlindSpot = { san: item.san, uci: item.uci, fen: item.fen };
    state.explorerOffBook = false;
    state.explorerMatchedEdgeKeys = [];
    state.explorerSelectedSquare = null;
    state.explorerLegalTargets = [];
    state.explorerLastMove = [];
    state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
    state.explorerHistory.push({ fen: item.fen, key, lastMove: [] });
    state.explorerHistoryIndex = state.explorerHistory.length - 1;
    if (key) state.explorerExpanded.add(key);
    renderExplorer();
    $('#interactive-board')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }));
  $('#explorer-back').disabled = state.explorerHistoryIndex <= 0;
  const explorerBoard = $('#interactive-board');
  explorerBoard?.addEventListener('click', event => {
    const squareButton = event.target.closest('[data-square]');
    if (!squareButton) return;
    const square = squareButton.dataset.square;
    const chess = new Chess(state.explorerFen);
    const pieceAt = chess.get(square);
    if (state.explorerSelectedSquare && state.explorerLegalTargets.includes(square)) {
      const choices = chess.moves({ square: state.explorerSelectedSquare, verbose: true }).filter(move => move.to === square);
      if (choices.length) {
        let promotion = choices[0].promotion;
        if (promotion) promotion = (prompt('Promoção: q (dama), r (torre), b (bispo), n (cavalo)', 'q') ?? 'q').toLowerCase();
        if (promotion && !['q','r','b','n'].includes(promotion)) { toast('Promoção inválida.'); return; }
        const move = chess.move({ from: state.explorerSelectedSquare, to: square, ...(promotion ? { promotion } : {}) });
        if (move) {
          playBoardSound(move, chess, boardSoundsEnabled);
          const uci = move.from + move.to + (move.promotion ?? '');
          const matches = findExplorerMoveEdges(graph, state.explorerFen, uci, state.explorerSelectedKey);
          const nextFen = chess.fen();
          const expandPathTo = targetKey => {
            const visit = (node, ancestors, seen) => {
              if (node.key === targetKey) {
                ancestors.forEach(key => state.explorerExpanded.add(key));
                state.explorerExpanded.add(node.key);
                return true;
              }
              if (seen.has(node.key)) return false;
              seen.add(node.key);
              return node.edges.some(edge => visit(edge.target, [...ancestors, node.key], seen));
            };
            graph.roots.some(root => visit(root, [], new Set()));
          };
          [...new Set(matches.map(edge => edge.source.key))].forEach(expandPathTo);
          [...new Set(matches.map(edge => edge.target.key))].forEach(expandPathTo);
          state.explorerFen = nextFen;
          state.explorerSelectedKey = matches[0]?.target.key ?? null;
          state.explorerLastMove = [move.from, move.to];
          state.explorerAnimateMove = true;
          state.explorerMatchedEdgeKeys = matches.map(edge => edge.source.key + '|' + edge.uci + '|' + edge.target.key);
          state.explorerOffBook = matches.length === 0;
          state.explorerSelectedSquare = null;
          state.explorerLegalTargets = [];
          state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
          state.explorerHistory.push({ fen: nextFen, key: state.explorerSelectedKey, lastMove: [move.from, move.to], matchedEdgeKeys: [...state.explorerMatchedEdgeKeys], offBook: state.explorerOffBook });
          state.explorerHistoryIndex = state.explorerHistory.length - 1;
          renderExplorer();
          return;
        }
      }
    }
    if (pieceAt && pieceAt.color === chess.turn()) {
      state.explorerSelectedSquare = square;
      state.explorerLegalTargets = chess.moves({ square, verbose: true }).map(move => move.to);
    } else {
      state.explorerSelectedSquare = null;
      state.explorerLegalTargets = [];
    }
    renderExplorer();
  });

  $('#explorer-forward').disabled = state.explorerHistoryIndex >= state.explorerHistory.length - 1;
  $('#view-root').querySelectorAll('[data-line-branch]').forEach(button => button.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    if (state.explorerScopeColor !== 'single') return;
    let selector;
    try { selector = JSON.parse(button.dataset.lineBranch || 'null'); } catch { selector = null; }
    const label = button.dataset.lineLabel || 'este ramo';
    if (!selector?.prefixUci?.length) return;
    const confirmed = confirm('Excluir ' + label + ' e todas as continuações deste ramo?\\n\\nOutras alternativas e posições compartilhadas serão preservadas. Os cards e históricos exclusivos deste ramo serão removidos. Esta ação não pode ser desfeita. Recomendamos exportar um backup antes.');
    if (!confirmed) return;
    button.disabled = true;
    try {
      const result = await deleteLineGroup(state.activeRepertoireId, selector);
      if (!result?.matchedLines) throw new Error('Nenhuma linha correspondente foi encontrada; nada foi excluído.');
      await loadPositions();
      state.blindSpotReport = null;
      state.blindSpotStatus = '';
      render();
      toast('Ramo excluído. ' + (result?.positions ?? 0) + ' posição(ões) exclusiva(s) removida(s); posições compartilhadas preservadas.');
    } catch (error) {
      button.disabled = false;
      toast('Não foi possível excluir o ramo: ' + error.message);
    }
  }));
  $('#view-root').querySelectorAll('[data-line-delete]').forEach(button => button.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    if (state.explorerScopeColor !== 'single') return;
    let lineSelector;
    try { lineSelector = JSON.parse(button.dataset.lineDelete || 'null'); } catch { lineSelector = null; }
    const label = button.dataset.lineLabel || 'esta linha';
    if (!lineSelector) return;
    const confirmed = confirm('Excluir ' + label + ' e todas as suas variantes deste repertório?\n\nPosições que também pertencem a outras linhas serão preservadas. Esta ação não pode ser desfeita. Recomendamos exportar um backup antes.');
    if (!confirmed) return;
    button.disabled = true;
    try {
      const result = await deleteLineGroup(state.activeRepertoireId, lineSelector);
      await loadPositions();
      state.blindSpotReport = null;
      state.blindSpotStatus = '';
      render();
      toast('Linha excluída. ' + (result?.positions ?? 0) + ' posição(ões) exclusiva(s) removida(s); posições compartilhadas preservadas.');
    } catch (error) {
      button.disabled = false;
      toast('Não foi possível excluir a linha: ' + error.message);
    }
  }));
  $('#view-root').querySelectorAll('[data-tree-edge]').forEach(button => button.addEventListener('click', () => {
    const edge = state.explorerEdges[Number(button.dataset.treeEdge)];
    if (!edge) return;
    const current = state.explorerHistory[state.explorerHistoryIndex];
    if (!current || current.key !== edge.source.key) {
      state.explorerHistory = [{ fen: edge.source.fen, key: edge.source.key, lastMove: [] }];
      state.explorerHistoryIndex = 0;
    } else {
      state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
    }
    state.explorerHistory.push({ fen: edge.fen, key: edge.target.key, lastMove: [edge.from, edge.to] });
    state.explorerHistoryIndex = state.explorerHistory.length - 1;
    state.explorerFen = edge.fen;
    state.explorerSelectedKey = edge.target.key;
    state.explorerMatchedEdgeKeys = [edge.source.key + '|' + edge.uci + '|' + edge.target.key];
    state.explorerOffBook = false;
    state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
    state.explorerLastMove = [edge.from, edge.to];
    state.explorerAnimateMove = true;
    state.explorerExpanded.add(edge.target.key);
    renderExplorer();
  }));
  $('#view-root').querySelectorAll('[data-tree-toggle]').forEach(button => button.addEventListener('click', () => {
    const node = state.explorerNodes[Number(button.dataset.treeToggle)];
    if (!node) return;
    if (state.explorerExpanded.has(node.key)) state.explorerExpanded.delete(node.key);
    else state.explorerExpanded.add(node.key);
    renderExplorer();
  }));
  $('#view-root').querySelectorAll('[data-tree-select]').forEach(button => button.addEventListener('click', () => {
    const node = state.explorerNodes[Number(button.dataset.treeSelect)];
    if (!node) return;
    const current = state.explorerHistory[state.explorerHistoryIndex];
    if (!current) {
      state.explorerHistory = [{ fen: node.fen, key: node.key, lastMove: [] }];
      state.explorerHistoryIndex = 0;
    } else if (current.key !== node.key) {
      state.explorerHistory = state.explorerHistory.slice(0, state.explorerHistoryIndex + 1);
      state.explorerHistory.push({ fen: node.fen, key: node.key, lastMove: [] });
      state.explorerHistoryIndex = state.explorerHistory.length - 1;
    }
    state.explorerFen = node.fen;
    state.explorerSelectedKey = node.key;
    state.explorerMatchedEdgeKeys = [];
    state.explorerOffBook = false;
    state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
    state.explorerLastMove = [];
    state.explorerExpanded.add(node.key);
    renderExplorer();
  }));
  $('#explorer-back').addEventListener('click', () => {
    if (state.explorerHistoryIndex <= 0) return;
    state.explorerHistoryIndex -= 1;
    const entry = state.explorerHistory[state.explorerHistoryIndex];
    state.explorerFen = entry.fen; state.explorerSelectedKey = entry.key; state.explorerLastMove = [...entry.lastMove]; state.explorerMatchedEdgeKeys = [...(entry.matchedEdgeKeys ?? [])]; state.explorerOffBook = Boolean(entry.offBook); state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
    renderExplorer();
  });
  $('#explorer-forward').addEventListener('click', () => {
    if (state.explorerHistoryIndex >= state.explorerHistory.length - 1) return;
    state.explorerHistoryIndex += 1;
    const entry = state.explorerHistory[state.explorerHistoryIndex];
    state.explorerFen = entry.fen; state.explorerSelectedKey = entry.key; state.explorerLastMove = [...entry.lastMove]; state.explorerMatchedEdgeKeys = [...(entry.matchedEdgeKeys ?? [])]; state.explorerOffBook = Boolean(entry.offBook); state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
    renderExplorer();
  });
  $('#explorer-flip').addEventListener('click', () => {
    state.explorerFlipped = !state.explorerFlipped;
    renderExplorer();
  });
  $('#explorer-start').addEventListener('click', () => {
    state.explorerFen = graph.roots[0].fen;
    state.explorerSelectedKey = graph.roots[0].key;
    state.explorerLastMove = [];
    state.explorerMatchedEdgeKeys = []; state.explorerOffBook = false; state.explorerSelectedSquare = null; state.explorerLegalTargets = [];
    state.explorerHistory = [{ fen: graph.roots[0].fen, key: graph.roots[0].key, lastMove: [] }];
    state.explorerHistoryIndex = 0;
    renderExplorer();
  });
  if (state.explorerMatchedEdgeKeys.length) {
    $('#view-root').querySelector('.tree-move-auto-match')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  $('#tree-expand-roots').addEventListener('click', () => {
    graph.roots.forEach(root => {
      state.explorerExpanded.add(root.key);
      root.edges.forEach(edge => state.explorerExpanded.add(edge.target.key));
    });
    renderExplorer();
  });
}


function destroyEndgame3dBoard() {
  endgame3dLoadToken++;
  endgame3dController?.destroy();
  endgame3dController = null;
}
async function mountEndgame3dBoard(fen) {
  const host = $('#endgame-board-3d');
  if (!host) return;
  destroyEndgame3dBoard();
  const token = endgame3dLoadToken;
  try {
    const module = await import('./three-board.js');
    const controller = await module.mountChessboard3D(host, {
      fen,
      flipped: state.endgameCameraFlipped,
      interactive: false
    });
    if (token !== endgame3dLoadToken || !host.isConnected) controller.destroy();
    else endgame3dController = controller;
  } catch (error) {
    if (token !== endgame3dLoadToken) return;
    host.innerHTML = '<div class="endgame-board-fallback">Tabuleiro 3D indisponível: ' + escapeHtml(error.message) + '<br><code>' + escapeHtml(fen) + '</code></div>';
  }
}
function renderEndgames() {
  destroyEndgame3dBoard();
  const root = $('#view-root');
  const cards = state.endgameCards ?? [];
  const active = cards.find(card => card.id === state.endgameActiveId);
  if (state.endgameMode === 'editor') {
    const editing = active;
    root.innerHTML =
      '<section class="card endgame-editor"><div class="endgame-editor-heading"><div><span class="eyebrow">BIBLIOTECA PESSOAL</span><h2>' + (editing ? 'Editar card de final' : 'Criar card de final') + '</h2><p class="hint">Monte uma posição com FEN e escreva a solução em PGN, incluindo comentários entre chaves.</p></div></div>' +
      '<form id="endgame-editor-form" class="endgame-form">' +
      '<label>TÍTULO<input name="title" required maxlength="100" value="' + escapeHtml(editing?.title ?? '') + '" placeholder="Ex.: Oposição distante"></label>' +
      '<label>PERGUNTA<textarea name="question" required rows="2" maxlength="500" placeholder="Qual é o plano correto para as brancas?">' + escapeHtml(editing?.question ?? '') + '</textarea></label>' +
      '<div class="endgame-form-grid"><label>TEMA<input name="theme" maxlength="80" value="' + escapeHtml(editing?.theme ?? '') + '" placeholder="Oposição, triangulação..."></label><label>DIFICULDADE<select name="difficulty"><option value="beginner" ' + (editing?.difficulty === 'beginner' ? 'selected' : '') + '>Iniciante</option><option value="intermediate" ' + (!editing || editing.difficulty === 'intermediate' ? 'selected' : '') + '>Intermediário</option><option value="advanced" ' + (editing?.difficulty === 'advanced' ? 'selected' : '') + '>Avançado</option></select></label></div>' +
      '<label>POSIÇÃO INICIAL — FEN<textarea name="fen" required rows="2" spellcheck="false">' + escapeHtml(editing?.fen ?? '8/8/8/3k4/8/4K3/4P3/8 w - - 0 1') + '</textarea></label>' +
      '<label>SOLUÇÃO — PGN COMENTADO<textarea name="solutionPgn" rows="5" spellcheck="false" placeholder="1. Kf2 Kd4 2. Ke2 ... {Comentário sobre o plano.}">' + escapeHtml(editing?.solutionPgn ?? '') + '</textarea><small>Os lances são validados. Comentários PGN entre {chaves} serão associados às posições.</small></label>' +
      '<label>COMENTÁRIO GERAL<textarea name="solutionComment" rows="3" placeholder="Ideia-chave, regra técnica ou erro a evitar...">' + escapeHtml(editing?.solutionComment ?? '') + '</textarea></label>' +
      '<label class="endgame-check"><input name="mirrorEnabled" type="checkbox" ' + (editing?.mirrorEnabled ? 'checked' : '') + '> Permitir estudar também a posição espelhada (cores invertidas)</label>' +
      '<label>ORIENTAÇÃO INICIAL<select name="orientationMode"><option value="white" ' + (!editing || editing.orientationMode !== 'random' ? 'selected' : '') + '>Brancas embaixo</option><option value="random" ' + (editing?.orientationMode === 'random' ? 'selected' : '') + '>Aleatória</option></select></label>' +
      '<div class="endgame-form-actions"><button type="button" class="button button-quiet" id="endgame-cancel">Cancelar</button><button type="submit" class="button">' + (editing ? 'Salvar alterações' : 'Criar card') + '</button></div></form></section>';
    $('#endgame-cancel').addEventListener('click', () => { state.endgameMode = 'list'; state.endgameActiveId = null; render(); });
    $('#endgame-editor-form').addEventListener('submit', async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const values = Object.fromEntries(form.entries());
      values.mirrorEnabled = form.get('mirrorEnabled') === 'on';
      try {
        const card = buildEndgameCard(values, editing);
        if (!card.schedule) card.schedule = await newScheduleCard();
        await putPosition(card);
        await loadPositions();
        state.endgameMode = 'list';
        state.endgameActiveId = null;
        render();
        toast(editing ? 'Card atualizado.' : 'Card criado e salvo.');
      } catch (error) { toast(error.message); }
    });
    return;
  }
  if (state.endgameMode === 'study' && active) {
    const moves = active.solutionMoves ?? [];
    const shownPly = state.endgameRevealed ? Math.min(state.endgamePly, moves.length) : 0;
    let currentFen = shownPly ? moves[shownPly - 1].fen : active.fen;
    if (state.endgameMirrored) currentFen = mirrorEndgameFen(currentFen);
    const currentComment = shownPly ? moves[shownPly - 1]?.comment : '';
    const moveRows = state.endgameRevealed
      ? moves.map((move, index) => '<div class="endgame-move-row ' + (index === shownPly - 1 ? 'current' : '') + '"><strong>' + (index + 1) + '. ' + escapeHtml(move.san) + '</strong>' + (move.comment ? '<span>' + escapeHtml(move.comment) + '</span>' : '') + '</div>').join('')
      : '<p class="hint">A solução e os comentários ficam ocultos até você tentar resolver.</p>';
    const finished = state.endgameRevealed && shownPly >= moves.length;
    root.innerHTML =
      '<div class="endgame-study-layout"><section class="card endgame-board-card"><div class="card-top"><span class="pill">FINAL · ' + escapeHtml(active.theme || 'ESTUDO') + '</span><span class="muted">' + escapeHtml(active.difficulty) + '</span></div><div id="endgame-board-3d" class="endgame-board-3d"></div><div class="board-controls"><button class="button button-quiet" id="endgame-camera">↻ Girar perspectiva</button>' +
      (active.mirrorEnabled ? '<button class="button button-quiet" id="endgame-mirror">' + (state.endgameMirrored ? 'Ver posição original' : 'Ver posição espelhada') + '</button>' : '') +
      '</div><p class="hint">A perspectiva da câmera e o espelhamento da posição são controles independentes.</p></section>' +
      '<section class="card endgame-solution-card"><span class="eyebrow">EXERCÍCIO</span><h2>' + escapeHtml(active.title) + '</h2><p class="endgame-question">' + escapeHtml(active.question) + '</p>' +
      (state.endgameRevealed ? '<div class="endgame-solution"><div class="eyebrow">SOLUÇÃO COMENTADA</div>' + moveRows + (currentComment ? '<p class="endgame-current-comment">' + escapeHtml(currentComment) + '</p>' : '') + (finished && active.solutionComment ? '<p class="endgame-general-comment">' + escapeHtml(active.solutionComment) + '</p>' : '') + '</div>' : '<button class="button" id="endgame-reveal">Revelar solução e comentários</button>') +
      (state.endgameRevealed && moves.length ? '<div class="endgame-step-controls"><button class="button button-quiet" id="endgame-prev" ' + (shownPly <= 0 ? 'disabled' : '') + '>← Anterior</button><button class="button" id="endgame-next" ' + (finished ? 'disabled' : '') + '>Próximo lance →</button></div>' : '') +
      (finished ? '<div class="endgame-rating"><span class="eyebrow">COMO FOI?</span><div><button data-endgame-rating="1">Errei</button><button data-endgame-rating="2">Difícil</button><button data-endgame-rating="3">Bom</button><button data-endgame-rating="4">Fácil</button></div></div>' : '') +
      '<div class="endgame-form-actions"><button class="button button-quiet" id="endgame-back">Voltar à biblioteca</button><button class="button button-quiet" id="endgame-edit">Editar card</button></div></section></div>';
    mountEndgame3dBoard(currentFen);
    $('#endgame-camera')?.addEventListener('click', () => { state.endgameCameraFlipped = !state.endgameCameraFlipped; renderEndgames(); });
    $('#endgame-mirror')?.addEventListener('click', () => { state.endgameMirrored = !state.endgameMirrored; renderEndgames(); });
    $('#endgame-reveal')?.addEventListener('click', () => { state.endgameRevealed = true; state.endgamePly = 0; renderEndgames(); });
    $('#endgame-prev')?.addEventListener('click', () => { state.endgamePly = Math.max(0, state.endgamePly - 1); renderEndgames(); });
    $('#endgame-next')?.addEventListener('click', () => { state.endgamePly = Math.min(moves.length, state.endgamePly + 1); renderEndgames(); });
    $('#endgame-back')?.addEventListener('click', () => { state.endgameMode = 'list'; render(); });
    $('#endgame-edit')?.addEventListener('click', () => { state.endgameMode = 'editor'; render(); });
    root.querySelectorAll('[data-endgame-rating]').forEach(button => button.addEventListener('click', async () => {
      try {
        const rating = Number(button.dataset.endgameRating);
        const result = await reviewCard(active.schedule, rating);
        const now = new Date().toISOString();
        const updated = { ...active, schedule: result.card, reps: (Number(active.reps) || 0) + 1, lapses: (Number(active.lapses) || 0) + (rating === ReviewRating.AGAIN ? 1 : 0), updatedAt: now };
        await saveReview(updated, {
          id: globalThis.crypto?.randomUUID?.() ?? 'review-' + Date.now(),
          positionId: active.id, cardId: active.id, rating, reviewedAt: now,
          previousSchedule: active.schedule, afterSchedule: result.card,
          previousReps: Number(active.reps) || 0, previousLapses: Number(active.lapses) || 0,
          reviewLog: result.log
        });
        await loadPositions();
        state.endgameMode = 'list';
        state.endgameActiveId = null;
        render();
        toast('Revisão registrada no FSRS-7.');
      } catch (error) { toast('Não foi possível registrar a revisão: ' + error.message); }
    }));
    return;
  }
  root.innerHTML =
    '<div class="endgame-library-heading"><div><span class="eyebrow">SUA BIBLIOTECA DE FINAIS</span><p class="hint">Crie posições próprias, com soluções legais e comentários, e revise no tabuleiro 3D.</p></div><button class="button" id="endgame-new">＋ Novo card</button></div>' +
    (cards.length ? '<div class="endgame-card-list">' + cards.map(card => '<article class="card endgame-list-card"><div><span class="eyebrow">' + escapeHtml(card.theme || 'FINAL') + ' · ' + escapeHtml(({beginner:'INICIANTE',intermediate:'INTERMEDIÁRIO',advanced:'AVANÇADO'})[card.difficulty] || 'INTERMEDIÁRIO') + '</span><h3>' + escapeHtml(card.title) + '</h3><p>' + escapeHtml(card.question) + '</p><small>' + (card.solutionMoves?.length ?? 0) + ' lances comentados · ' + (card.reps ?? 0) + ' revisões · ' + (isDue(card.schedule) ? 'Disponível para revisar' : 'Agendado') + '</small></div><div class="endgame-card-actions"><button class="button" data-endgame-open="' + escapeHtml(card.id) + '">Estudar</button><button class="button button-quiet" data-endgame-edit="' + escapeHtml(card.id) + '">Editar</button><button class="button button-danger button-quiet" data-endgame-delete="' + escapeHtml(card.id) + '">Excluir</button></div></article>').join('') + '</div>' : '<div class="empty-state"><div class="empty-icon">♔</div><h2>Sua biblioteca de finais começa aqui</h2><p>Crie seu primeiro card com uma FEN, uma pergunta e uma solução comentada em PGN.</p><button class="button" id="endgame-empty-new">＋ Criar primeiro card</button></div>');
  $('#endgame-new')?.addEventListener('click', () => { state.endgameActiveId = null; state.endgameMode = 'editor'; render(); });
  $('#endgame-empty-new')?.addEventListener('click', () => { state.endgameActiveId = null; state.endgameMode = 'editor'; render(); });
  root.querySelectorAll('[data-endgame-open]').forEach(button => button.addEventListener('click', () => {
    const card = cards.find(item => item.id === button.dataset.endgameOpen);
    state.endgameActiveId = card?.id ?? null; state.endgameMode = 'study'; state.endgameRevealed = false; state.endgamePly = 0;
    state.endgameMirrored = Boolean(card?.mirrorEnabled && card.orientationMode === 'random' && Math.random() < .5);
    state.endgameCameraFlipped = card?.orientationMode === 'random' && Math.random() < .5;
    render();
  }));
  root.querySelectorAll('[data-endgame-edit]').forEach(button => button.addEventListener('click', () => { state.endgameActiveId = button.dataset.endgameEdit; state.endgameMode = 'editor'; render(); }));
  root.querySelectorAll('[data-endgame-delete]').forEach(button => button.addEventListener('click', async () => {
    const card = cards.find(item => item.id === button.dataset.endgameDelete);
    if (!card || !confirm('Excluir "' + card.title + '" e seu histórico de revisões?')) return;
    try { await deletePosition(card.id); await loadPositions(); render(); toast('Card excluído.'); }
    catch (error) { toast('Não foi possível excluir o card: ' + error.message); }
  }));
}

function renderRepertoire() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const repertoireControls = `<div class="card" style="margin-bottom:16px"><div class="eyebrow">REPERTÓRIOS</div><div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-top:10px"><select id="repertoire-select" class="repertoire-select">${state.repertoires.filter(item=>!item.archived).map(item=>`<option value="${item.id}" ${item.id===state.activeRepertoireId?'selected':''}>${item.name} · ${item.color==='w'?'Brancas':item.color==='b'?'Pretas':'Ambas'}</option>`).join('')}</select><button class="button button-quiet" id="create-repertoire">＋ Novo repertório</button><button class="button button-quiet" id="rename-repertoire">Renomear</button><button class="button button-quiet" id="archive-repertoire">Arquivar</button><button class="button button-danger" id="delete-repertoire">Excluir</button></div><p class="hint" style="margin-bottom:0">${active?.opening ?? ''} · Cada repertório mantém seus próprios cartões e histórico FSRS.</p></div>`;
  const lineGroups = new Map();
  for (const position of state.positions) {
    for (const line of position.lines ?? []) {
      if (!line.sourceGroupId) continue;
      if (!lineGroups.has(line.sourceGroupId)) lineGroups.set(line.sourceGroupId, { id: line.sourceGroupId, san: line.rootSan ?? line.san, uci: line.rootUci ?? line.uci, positions: new Set() });
      lineGroups.get(line.sourceGroupId).positions.add(position.id);
    }
  }
  const lineManager = `<section class="card line-manager" style="margin-bottom:16px"><div class="eyebrow">LINHAS IMPORTADAS</div><p class="hint">Exclua uma linha principal e todas as suas variantes. Posições compartilhadas com outras linhas serão mantidas.</p>${lineGroups.size ? '<div class="list">' + [...lineGroups.values()].map(line => `<div class="list-row"><span><strong>1. ${escapeHtml(line.san)}</strong><small> · ${line.positions.size} posições</small></span><button type="button" class="button button-danger button-quiet" data-delete-line="${escapeHtml(line.id)}">Excluir linha</button></div>`).join('') + '</div>' : '<p class="hint">Não há linhas importadas individualmente nesta versão. Linhas antigas sem identificação de origem são preservadas.</p>'}</section>`;
  $('#view-root').innerHTML = repertoireControls + lineManager + (state.positions.length ? `<div class="stat-grid"><div class="stat-card"><span>POSIÇÕES</span><strong>${state.positions.length}</strong></div><div class="stat-card"><span>ABERTURAS</span><strong>${new Set(state.positions.map(p=>p.opening)).size}</strong></div><div class="stat-card"><span>LAPSOS</span><strong>${state.positions.reduce((n,p)=>n+p.lapses,0)}</strong></div></div><div style="height:16px"></div><div class="list">${state.positions.slice(0,100).map(p=>`<div class="list-row"><span>${p.opening} · ply ${p.ply}</span><small>${(p.acceptedMoves?.length ?? 1)} resposta(s) · ${(p.acceptedMoves ?? [{san:p.expectedSan}]).map(a=>a.san).join(' / ')} · ${p.color==='w'?'Brancas':'Pretas'}</small></div>`).join('')}</div>` : `<div class="empty-state"><div class="empty-icon">♜</div><h2>Nenhuma posição cadastrada</h2><p>Importe um PGN para começar a montar seu repertório.</p><button class="button" id="empty-import">Importar PGN</button></div>`);
  $('#empty-import')?.addEventListener('click',()=>$('#pgn-file').click());
  $('#view-root').querySelectorAll('[data-delete-line]').forEach(button => button.addEventListener('click', async () => {
    const groupId = button.dataset.deleteLine;
    const line = lineGroups.get(groupId);
    if (!line) return;
    const label = '1. ' + line.san;
    if (!confirm('Excluir a linha ' + label + ' e todas as suas variantes? Posições compartilhadas com outras linhas serão preservadas. O histórico FSRS das posições exclusivas também será excluído. Esta ação não pode ser desfeita. Recomendamos exportar um backup antes.')) return;
    try {
      const result = await deleteLineGroup(state.activeRepertoireId, groupId);
      await loadPositions();
      render();
      toast('Linha excluída: ' + result.positions + ' posições removidas; ' + result.updatedPositions + ' compartilhadas preservadas.');
    } catch (error) { toast('Não foi possível excluir a linha: ' + error.message); }
  }));
  $('#repertoire-select')?.addEventListener('change', async e => { state.activeRepertoireId=e.target.value; await setSetting('activeRepertoireId', state.activeRepertoireId); await loadPositions(); render(); });
  $('#create-repertoire')?.addEventListener('click', async () => {
    const name = prompt('Nome do repertório (ex.: Defesa Siciliana)'); if (!name?.trim()) return;
    const opening = prompt('Abertura ou descrição (opcional)', name.trim()) ?? name.trim();
    const color = prompt('Cor para estudar: w = Brancas, b = Pretas, both = Ambas', 'w');
    if (!['w','b','both'].includes(color)) { toast('Cor inválida. Use w, b ou both.'); return; }
    const repertoire = { id: globalThis.crypto?.randomUUID?.() ?? `rep-${Date.now()}`, name:name.trim(), opening:opening.trim(), color, archived:false, createdAt:new Date().toISOString() };
    await putRepertoire(repertoire); state.activeRepertoireId=repertoire.id; await setSetting('activeRepertoireId', repertoire.id); await loadPositions(); render();
  });
  $('#rename-repertoire')?.addEventListener('click', async () => { const active=state.repertoires.find(item=>item.id===state.activeRepertoireId); if(!active)return; const name=prompt('Novo nome do repertório',active.name); if(name?.trim()){await putRepertoire({...active,name:name.trim()});await loadPositions();render();} });
  $('#archive-repertoire')?.addEventListener('click', async () => { const active=state.repertoires.find(item=>item.id===state.activeRepertoireId); if(!active || active.legacy){toast('O repertório com dados anteriores não pode ser arquivado.');return;} if(!confirm('Arquivar este repertório? Os cartões e o histórico serão preservados.'))return; await putRepertoire({...active,archived:true}); state.activeRepertoireId=LEGACY_REPERTOIRE_ID; await setSetting('activeRepertoireId',state.activeRepertoireId); await loadPositions(); render(); });
  $('#delete-repertoire')?.addEventListener('click', async () => {
    const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
    if (!active) { toast('Selecione um repertório para excluir.'); return; }
    const count = state.positions.length;
    const legacyWarning = active.legacy
      ? ' ATENÇÃO: este é o repertório legado, com seus estudos anteriores. '
      : ' ';
    const confirmation = 'Excluir definitivamente "' + active.name + '"?' + legacyWarning +
      'Serão apagadas ' + count + ' posições e todo o histórico FSRS ligado a elas. ' +
      'Os outros repertórios e os arquivos de backup exportados continuarão intactos. ' +
      'Esta ação não pode ser desfeita. Recomendamos exportar um backup JSON antes.';
    if (!confirm(confirmation)) return;
    try {
      await deleteRepertoireData(active.id);
      let next = state.repertoires.find(item => item.id !== active.id && !item.archived);
      if (!next) {
        next = {
          id: globalThis.crypto?.randomUUID?.() ?? `rep-${Date.now()}`,
          name: 'Meu novo repertório', opening: 'Novo repertório', color: 'both',
          archived: false, createdAt: new Date().toISOString()
        };
        await putRepertoire(next);
      }
      state.activeRepertoireId = next.id;
      state.current = null; state.revealed = false; state.boardFen = null;
      state.selectedSquare = null; state.legalTargets = []; state.lastPlayedMoves = []; state.lastMoveSquares = [];
      await setSetting('activeRepertoireId', state.activeRepertoireId);
      await loadPositions(); render();
      toast('Repertório excluído. Os demais foram preservados.');
    } catch (error) { toast('Não foi possível excluir: ' + error.message); }
  });
}
async function renderStats() {
  const repertoireId = state.activeRepertoireId;
  const availableRepertoires = (state.repertoires ?? []).filter(item => !item.archived);
  const defaultIds = availableRepertoires.some(item => item.id === repertoireId) ? [repertoireId] : availableRepertoires.map(item => item.id);
  const selectedIds = Array.isArray(state.statsRepertoireIds)
    ? state.statsRepertoireIds.filter(id => availableRepertoires.some(item => String(item.id) === String(id)))
    : defaultIds;
  const selectedSet = new Set(selectedIds.map(String));
  const allPositions = state.allPositions ?? state.positions ?? [];
  const selectedPositions = allPositions.filter(position => selectedSet.has(String(position.repertoireId ?? LEGACY_REPERTOIRE_ID)));
  const positions = flattenStudyCards(selectedPositions);
  const period = [7, 30, 90].includes(state.statsPeriod) ? state.statsPeriod : 30;
  $('#view-root').innerHTML = '<div class="empty-state"><div class="empty-icon">▥</div><h2>Preparando seu painel…</h2><p>Reunindo o histórico dos repertórios selecionados.</p></div>';
  let allReviews;
  try { allReviews = await getAllReviews(); }
  catch (error) {
    $('#view-root').innerHTML = '<div class="empty-state"><h2>Não foi possível carregar as estatísticas</h2><p>' + escapeHtml(error.message) + '</p></div>';
    return;
  }
  if (state.view !== 'stats' || state.activeRepertoireId !== repertoireId) return;
  const stats = buildPerformanceStats(positions, allReviews, { now: new Date(), days: period });
  const selectedGameResults = state.gameAnalysis.results?.length
    ? analyzeLichessGames(state.gameAnalysis.results, state.repertoires, allPositions, state.gameAnalysis.username, { repertoireIds: selectedIds })
    : [];
  const lichess = buildLichessPerformanceStats(selectedGameResults);
  const ratingTotal = stats.ratings.again + stats.ratings.hard + stats.ratings.good + stats.ratings.easy;
  const percent = value => ratingTotal ? Math.round(value / ratingTotal * 100) : 0;
  const maxDaily = Math.max(1, ...stats.daily.map(item => item.count));
  const chart = stats.daily.map((item, index) => {
    const height = item.count ? Math.max(5, item.count / maxDaily * 100) : 2;
    const label = new Date(item.date + 'T12:00:00Z').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
    const showLabel = period <= 7 || index === 0 || index === stats.daily.length - 1 || index % (period <= 30 ? 5 : 15) === 0;
    return '<div class="performance-bar-column" title="' + label + ': ' + item.count + ' revisão(ões)"><span class="performance-bar-value">' + (item.count || '') + '</span><div class="performance-bar-track"><span style="height:' + height + '%"></span></div><small>' + (showLabel ? label : '') + '</small></div>';
  }).join('');
  const openingRows = stats.byOpening.length
    ? stats.byOpening.map(item => '<div class="performance-list-row"><div><strong>' + escapeHtml(item.name) + '</strong><small>' + item.positions + ' posições · ' + item.reviews + ' revisões</small></div><span class="performance-lapse">' + item.lapses + ' lapsos</span></div>').join('')
    : '<p class="hint">As aberturas aparecerão aqui conforme você importar e revisar posições.</p>';
  const hardestRows = stats.hardestPositions.length
    ? stats.hardestPositions.map(item => '<div class="performance-list-row"><div><strong>' + escapeHtml(item.opening) + '</strong><small>Posição ' + escapeHtml(item.ply ?? '—') + (item.moveSan ? ' · Lance ' + escapeHtml(item.moveSan) : '') + ' · ' + item.reviews + ' revisões</small></div><span class="performance-lapse">' + item.lapses + ' ' + (item.lapses === 1 ? 'lapso' : 'lapsos') + '</span></div>').join('')
    : '<p class="hint">Ainda não há lapsos registrados nos repertórios selecionados.</p>';
  const upcomingRows = [
    ['Vencidas ou disponíveis agora', stats.upcoming.overdue],
    ['Próximos 7 dias', stats.upcoming.next7Days],
    ['De 8 a 30 dias', stats.upcoming.days8to30],
    ['Depois de 30 dias', stats.upcoming.later],
    ['Sem agendamento', stats.upcoming.unscheduled]
  ].map(item => '<div class="performance-list-row"><span>' + item[0] + '</span><strong>' + item[1] + '</strong></div>').join('');
  const recall = stats.recallRate === null ? '—' : Math.round(stats.recallRate * 100) + '%';
  const periodButtons = [7, 30, 90].map(value => '<button type="button" data-stats-period="' + value + '" class="' + (period === value ? 'active' : '') + '">' + value + ' dias</button>').join('');
  const ratingRows = [['De novo',stats.ratings.again,'again'],['Difícil',stats.ratings.hard,'hard'],['Bom',stats.ratings.good,'good'],['Fácil',stats.ratings.easy,'easy']].map(item =>
    '<div class="rating-distribution-row"><div><span>' + item[0] + '</span><strong>' + item[1] + ' · ' + percent(item[1]) + '%</strong></div><div class="rating-distribution-track"><span class="rating-segment-' + item[2] + '" style="width:' + percent(item[1]) + '%"></span></div></div>'
  ).join('');
  const repertoireFilters = availableRepertoires.map(item =>
    '<label class="stats-repertoire-option"><input type="checkbox" data-stats-repertoire="' + escapeHtml(item.id) + '" ' + (selectedSet.has(String(item.id)) ? 'checked' : '') + '><span>' + escapeHtml(item.name) + '</span><small>' + (item.color === 'w' ? 'Brancas' : item.color === 'b' ? 'Negras' : 'Ambos') + '</small></label>'
  ).join('');
  const openingPerformanceRows = (items, empty) => items.length
    ? items.map(item => '<div class="performance-list-row"><div><strong>' + escapeHtml(item.name) + '</strong><small>' + item.games + ' partidas · ' + item.wins + 'V ' + item.draws + 'E ' + item.losses + 'D</small></div><span class="performance-lapse">' + item.scorePercent + '%</span></div>').join('')
    : '<p class="hint">' + empty + '</p>';
  const colorRows = lichess.byColor.map(item => '<div class="performance-list-row"><div><strong>' + (item.color === 'w' ? 'Com Brancas' : 'Com Negras') + '</strong><small>' + item.games + ' partidas · ' + item.wins + 'V ' + item.draws + 'E ' + item.losses + 'D</small></div><span class="performance-lapse">' + (item.scorePercent === null ? '—' : item.scorePercent + '%') + '</span></div>').join('');
  const gameStatsMarkup = lichess.applicableGames
    ? '<div class="stat-grid performance-kpis"><div class="stat-card"><span>APROVEITAMENTO</span><strong>' + lichess.scorePercent + '%</strong><small>' + lichess.wins + ' vitórias · ' + lichess.draws + ' empates · ' + lichess.losses + ' derrotas</small></div><div class="stat-card"><span>PREPARAÇÃO SEGUIDA</span><strong>' + lichess.coveragePercent + '%</strong><small>' + lichess.covered + ' de ' + lichess.applicableGames + ' partidas comparáveis</small></div><div class="stat-card"><span>ATÉ O PRIMEIRO DESVIO</span><strong>' + (lichess.averageMovesToFirstDeviation ?? '—') + '</strong><small>Média do número do lance, quando houve desvio</small></div><div class="stat-card"><span>SEUS PRÓPRIOS DESVIOS</span><strong>' + lichess.playerDeviations + '</strong><small>Média até seu desvio: ' + (lichess.averageMovesToPlayerDeviation ?? '—') + ' lances</small></div></div><div class="performance-two-columns"><section class="card performance-section"><div class="eyebrow">MELHORES ABERTURAS/DEFESAS</div><h2>Maior aproveitamento</h2><div class="performance-list">' + openingPerformanceRows(lichess.bestOpenings, 'São necessárias pelo menos duas partidas concluídas por abertura.') + '</div></section><section class="card performance-section"><div class="eyebrow">PONTOS A MELHORAR</div><h2>Menor aproveitamento</h2><div class="performance-list">' + openingPerformanceRows(lichess.worstOpenings, 'Ainda não há amostras suficientes para comparar.') + '</div></section></div><section class="card performance-section"><div class="eyebrow">DESEMPENHO POR COR</div><h2>Brancas e Negras</h2><div class="performance-list">' + colorRows + '</div></section><p class="hint">Base: ' + lichess.applicableGames + ' partidas concluídas e comparáveis entre as ' + lichess.totalGames + ' analisadas nesta sessão. Partidas sem repertório correspondente ou sem resultado final ficam fora do aproveitamento. As classificações por abertura exigem ao menos duas partidas concluídas.</p>'
    : '<section class="card performance-section"><div class="eyebrow">LICHESS · PARTIDAS REAIS</div><h2>Transforme suas partidas em estatísticas</h2><p class="hint">' + (lichess.totalGames ? 'As partidas carregadas ainda não têm resultados concluídos e comparáveis com seus repertórios.' : 'Analise suas partidas na tela Partidas para descobrir seu aproveitamento por abertura, fidelidade à preparação e momento dos desvios.') + '</p><button type="button" class="button" data-stats-open-games>Ir para Partidas</button></section>';
  const html = [
    '<section class="card performance-section stats-repertoire-filter"><div class="performance-section-heading"><div><div class="eyebrow">ESCOPO DAS ESTATÍSTICAS</div><h2>Quais repertórios analisar?</h2></div><span class="muted">' + selectedIds.length + ' selecionado(s)</span></div><div class="stats-repertoire-options">' + (repertoireFilters || '<p class="hint">Nenhum repertório ativo.</p>') + '</div><div class="performance-period"><button type="button" data-stats-select="all">Selecionar todos</button><button type="button" data-stats-select="active">Somente atual</button><button type="button" data-stats-select="none">Limpar seleção</button></div></section>',
    '<div class="performance-intro"><div><div class="eyebrow">VISÃO GERAL DOS REPERTÓRIOS</div><p>Consolidado de ' + selectedIds.length + ' repertório(s). O histórico FSRS é apenas consultado; os agendamentos não são alterados.</p></div><div class="performance-period" role="group" aria-label="Período do gráfico">' + periodButtons + '</div></div>',
    '<div class="stat-grid performance-kpis"><div class="stat-card"><span>CARDS DE LANCES</span><strong>' + stats.totalPositions + '</strong><small>' + stats.newPositions + ' novos · ' + stats.reviewedPositions + ' já revisados</small></div><div class="stat-card"><span>REVISÕES REGISTRADAS</span><strong>' + stats.totalReviews + '</strong><small>Histórico dos repertórios selecionados</small></div><div class="stat-card"><span>RECUPERAÇÃO BEM-SUCEDIDA</span><strong>' + recall + '</strong><small>' + stats.successfulReviews + ' de ' + ratingTotal + ' avaliações sem “De novo”</small></div><div class="stat-card"><span>LAPSOS REGISTRADOS</span><strong>' + positions.reduce((sum, item) => sum + (Number(item.lapses) || 0), 0) + '</strong><small>Cards avaliados como “De novo”</small></div></div>',
    '<div class="performance-section card"><div class="performance-section-heading"><div><div class="eyebrow">RITMO DE ESTUDO</div><h2>Revisões por dia</h2></div><span class="muted">' + period + ' dias</span></div><div class="performance-chart" role="img" aria-label="Quantidade de revisões por dia nos últimos ' + period + ' dias">' + chart + '</div><p class="hint">Cada barra representa a quantidade de avaliações salvas naquele dia.</p></div>',
    '<div class="performance-two-columns"><section class="card performance-section"><div class="eyebrow">COMO VOCÊ RECUPERA</div><h2>Distribuição das avaliações</h2><div class="rating-distribution">' + ratingRows + '</div><p class="hint">Difícil, Bom e Fácil contam como recuperação bem-sucedida; De novo conta como lapso. Isso descreve suas avaliações, não uma medição independente da memória.</p></section><section class="card performance-section"><div class="eyebrow">CALENDÁRIO FSRS</div><h2>Próximas revisões</h2><div class="performance-list">' + upcomingRows + '</div><p class="hint">Vencimentos atuais, sem recalcular intervalos.</p></section></div>',
    '<div class="performance-two-columns"><section class="card performance-section"><div class="eyebrow">PONTOS DE ATENÇÃO</div><h2>Cards com mais lapsos</h2><div class="performance-list">' + hardestRows + '</div></section><section class="card performance-section"><div class="eyebrow">VISÃO POR ABERTURA</div><h2>Onde estão os lapsos</h2><div class="performance-list">' + openingRows + '</div></section></div>',
    '<section class="performance-section"><div class="performance-section-heading"><div><div class="eyebrow">LICHESS · DESEMPENHO NAS PARTIDAS</div><h2>Seu repertório na prática</h2></div><span class="muted">' + (lichess.totalGames ? lichess.totalGames + ' partidas carregadas' : 'Aguardando análise') + '</span></div>' + gameStatsMarkup + '</section>',
    '<div class="card performance-section performance-privacy"><div class="eyebrow">DADOS E PRIVACIDADE</div><p class="hint">As estatísticas do repertório leem o IndexedDB local. As estatísticas Lichess usam somente as partidas já analisadas na tela Partidas (até 20, 50 ou 100 por consulta); não importam partidas nem alteram cards, FSRS, sincronização ou backups.</p><div class="performance-actions"><button class="button" id="export-backup">Exportar backup JSON</button><button class="button button-quiet" id="import-backup">Restaurar backup</button><input type="file" id="backup-file" accept=".json,application/json" hidden></div></div>'
  ].join('');
  $('#view-root').innerHTML = html;
  $('#view-root').querySelectorAll('[data-stats-period]').forEach(button => button.addEventListener('click', () => { state.statsPeriod = Number(button.dataset.statsPeriod); renderStats(); }));
  $('#view-root').querySelectorAll('[data-stats-repertoire]').forEach(input => input.addEventListener('change', () => {
    state.statsRepertoireIds = [...$('#view-root').querySelectorAll('[data-stats-repertoire]:checked')].map(item => item.dataset.statsRepertoire);
    renderStats();
  }));
  $('#view-root').querySelectorAll('[data-stats-select]').forEach(button => button.addEventListener('click', () => {
    const mode = button.dataset.statsSelect;
    state.statsRepertoireIds = mode === 'all' ? availableRepertoires.map(item => item.id)
      : mode === 'active' ? defaultIds : [];
    renderStats();
  }));
  $('[data-stats-open-games]')?.addEventListener('click', () => { state.view = 'games'; render(); });
  $('#export-backup').addEventListener('click', async()=>{const data=await exportData();downloadBlob(JSON.stringify(data,null,2),'repertorio-backup.json','application/json');});
  $('#import-backup').addEventListener('click',()=>$('#backup-file').click());
  $('#backup-file').addEventListener('change',async e=>{try{if(e.target.files[0]){await importData(JSON.parse(await e.target.files[0].text()));await loadPositions();renderStats();toast('Backup restaurado.');}}catch(err){toast(err.message);}finally{e.target.value='';}});
}

function renderOpponentScout() {
  const scout = state.opponentScout;
  const profile = scout.profile;
  const formatDate = value => value ? new Date(value).toLocaleDateString('pt-BR') : 'Data não informada';
  const outcomeLabel = value => value === 'win' ? 'Vitória' : value === 'draw' ? 'Empate' : value === 'loss' ? 'Derrota' : 'Sem resultado';
  const colorPanel = item => {
    const colorName = item.color === 'w' ? 'Adversário de Brancas' : 'Adversário de Negras';
    const rows = item.openings.length ? item.openings.map(opening =>
      '<tr><td><strong>' + escapeHtml(opening.name) + '</strong><small>' + (opening.eco ? 'ECO ' + escapeHtml(opening.eco) + ' · ' : '') + opening.games + ' partida(s) · ' + opening.sample.label + '</small></td><td>' + opening.frequency + '%</td><td>' + (opening.scorePercent === null ? '—' : opening.scorePercent + '%') + '<small>' + opening.wins + 'V · ' + opening.draws + 'E · ' + opening.losses + 'D</small></td><td>' + escapeHtml(formatDate(opening.latestDate)) + '</td></tr>'
    ).join('') : '<tr><td colspan="4">Nenhuma partida encontrada para esta cor.</td></tr>';
    return '<section class="card scout-color-panel"><div class="scout-color-heading"><div><span class="eyebrow">' + colorName.toUpperCase() + '</span><h3>' + item.games + ' partidas</h3></div><span class="scout-sample">' + item.sample.label + '</span></div><p class="scout-sample-note">' + escapeHtml(item.sample.note) + '</p><div class="scout-summary-strip"><span><strong>' + (item.scorePercent === null ? '—' : item.scorePercent + '%') + '</strong><small>Pontuação</small></span><span><strong>' + item.wins + ' / ' + item.draws + ' / ' + item.losses + '</strong><small>Vitórias / empates / derrotas</small></span><span><strong>' + escapeHtml(formatDate(item.latestDate)) + '</strong><small>Partida mais recente</small></span></div><div class="scout-table-wrap"><table class="scout-table"><thead><tr><th>Abertura</th><th>Freq.</th><th>Pontuação</th><th>Recência</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
  };
  const games = profile?.games ?? [];
  const recent = games.slice(0, 20).map(game =>
    '<article class="scout-game-row"><div><strong>' + escapeHtml(game.opponent) + '</strong><small>' + escapeHtml(formatDate(game.date)) + ' · ' + (game.playerColor === 'w' ? 'Brancas' : 'Negras') + ' · ' + escapeHtml(game.speed) + ' · ' + escapeHtml(outcomeLabel(game.outcome)) + '</small><small>' + escapeHtml(game.opening) + '</small></div>' + (game.url ? '<a href="' + escapeHtml(game.url) + '" target="_blank" rel="noopener noreferrer">Abrir ↗</a>' : '<span>Sem link</span>') + '</article>'
  ).join('');
  const speedNames = { ultrabullet: 'UltraBullet', bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rápidas', classical: 'Clássicas', unknown: 'Ritmo desconhecido', daily: 'Diárias' };
  const speedMarkup = profile ? '<section class="scout-speed-breakdown"><span class="eyebrow">AMOSTRA POR RITMO</span><div>' + profile.bySpeed.map(item => '<span><strong>' + escapeHtml(speedNames[item.speed] ?? item.speed) + '</strong><small>' + item.games + ' partidas · Brancas ' + item.byColor[0].games + ' / Negras ' + item.byColor[1].games + ' · pontuação ' + (item.scorePercent === null ? '—' : item.scorePercent + '%') + '</small></span>').join('') + '</div></section>' : '';
  const resultMarkup = profile ? '<div class="scout-profile-heading"><div><span class="eyebrow">PERFIL ANALISADO</span><h2>' + escapeHtml(profile.username) + '</h2><p>' + profile.totalGames + ' partidas · fonte: ' + escapeHtml(scout.source) + ' · última partida: ' + escapeHtml(formatDate(profile.latestDate)) + '</p></div><span class="scout-sample">' + profile.sample.label + '</span></div><p class="scout-sample-note">' + escapeHtml(profile.sample.note) + ' Os resultados descrevem somente a amostra importada. As tabelas de abertura agregam os ritmos selecionados; use o filtro para comparar uma categoria isoladamente.</p>' + speedMarkup + '<div class="scout-color-grid">' + profile.byColor.map(colorPanel).join('') + '</div><section class="card scout-games-panel"><div class="eyebrow">PARTIDAS DE ORIGEM</div><h3>Partidas mais recentes</h3><p>Links e metadados que permitem conferir a origem das estatísticas.</p>' + (recent || '<p>Nenhuma partida disponível.</p>') + '</section>' : '<section class="card scout-empty"><div class="empty-icon">◎</div><h2>Conheça o próximo adversário.</h2><p>Informe o username Lichess para consultar partidas públicas do Lichess ou Chess.com, ou importe um PGN de qualquer plataforma. A análise acontece em memória e não altera seus repertórios, cards ou FSRS.</p></section>';
  $('#view-root').innerHTML = '<div class="scout-page"><section class="card scout-controls-card"><div class="eyebrow">PREPARAÇÃO INDIVIDUAL</div><h2>Scout de adversários</h2><p>Perfil de abertura separado por cor, com frequência, recência, resultados e tamanho da amostra.</p><div class="scout-controls"><label>Plataforma<select id="scout-platform"><option value="lichess"' + (scout.platform === 'lichess' ? ' selected' : '') + '>Lichess</option><option value="chesscom"' + (scout.platform === 'chesscom' ? ' selected' : '') + '>Chess.com</option></select></label><label>Username do adversário<input id="scout-username" maxlength="30" autocomplete="off" placeholder="Ex.: jogador123" value="' + escapeHtml(scout.username) + '"></label><label>Quantidade de partidas<select id="scout-max"><option value="20"' + (scout.max === 20 ? ' selected' : '') + '>20</option><option value="50"' + (scout.max === 50 ? ' selected' : '') + '>50</option><option value="100"' + (scout.max === 100 ? ' selected' : '') + '>100</option><option value="200"' + (scout.max === 200 ? ' selected' : '') + '>200</option><option value="300"' + (scout.max === 300 ? ' selected' : '') + '>300</option></select></label><label>Ritmo<select id="scout-speed"><option value="all"' + (scout.speed === 'all' ? ' selected' : '') + '>Todos, separados no relatório</option><option value="bullet"' + (scout.speed === 'bullet' ? ' selected' : '') + '>Bullet</option><option value="blitz"' + (scout.speed === 'blitz' ? ' selected' : '') + '>Blitz</option><option value="rapid"' + (scout.speed === 'rapid' ? ' selected' : '') + '>Rápidas</option><option value="classical"' + (scout.speed === 'classical' ? ' selected' : '') + '>Clássicas</option><option value="daily"' + (scout.speed === 'daily' ? ' selected' : '') + '>Diárias</option></select></label><div class="scout-actions"><button class="button" id="scout-fetch" ' + (scout.status === 'loading' ? 'disabled' : '') + '>' + (scout.status === 'loading' ? 'Consultando…' : (scout.platform === 'chesscom' ? 'Buscar partidas Chess.com' : 'Buscar partidas Lichess')) + '</button><button class="button button-quiet" id="scout-import">Importar PGN</button></div></div><p class="scout-privacy">Somente partidas públicas. Não é necessário conectar sua conta. Chess.com e Lichess são consultados sem OAuth; o PGN importado não é salvo no banco do aplicativo. Ferramenta independente, sem afiliação com essas plataformas.</p>' + (scout.error ? '<p class="scout-error">' + escapeHtml(scout.error) + '</p>' : '') + '</section>' + resultMarkup + '</div>';
  $('#scout-fetch')?.addEventListener('click', async () => {
    const username = $('#scout-username').value.trim();
    const max = Number($('#scout-max').value);
    scout.username = username; scout.max = max; scout.speed = $('#scout-speed').value;
    scout.error = ''; scout.status = 'loading'; renderOpponentScout();
    try {
      const pgn = scout.platform === 'chesscom'
        ? await fetchChessComGames(username, { max })
        : await fetchPublicLichessGames(username, { max });
      const imported = parseOpponentPgnGames(pgn);
      if (!imported.length) throw new Error('A plataforma não retornou partidas Standard com lances para esse perfil.');
      scout.games = imported;
      scout.source = scout.platform === 'chesscom' ? 'Chess.com público' : 'Lichess público';
      scout.profile = buildOpponentProfile(imported, username, { speeds: scout.speed === 'all' ? null : [scout.speed] });
      scout.status = 'done';
    } catch (error) { scout.status = 'error'; scout.error = error.message; }
    renderOpponentScout();
  });
  $('#scout-platform')?.addEventListener('change', event => {
    scout.platform = event.target.value === 'chesscom' ? 'chesscom' : 'lichess';
    renderOpponentScout();
  });
  $('#scout-import')?.addEventListener('click', () => $('#scout-pgn-file').click());
  $('#scout-speed')?.addEventListener('change', event => {
    scout.speed = event.target.value;
    if (scout.games.length && scout.username) scout.profile = buildOpponentProfile(scout.games, scout.username, { speeds: scout.speed === 'all' ? null : [scout.speed] });
    renderOpponentScout();
  });
}

function renderGamesAnalysis() {
  const analysis = state.gameAnalysis;
  const connected = isLichessConnected();
  const counts = {
    deviations: analysis.results.filter(item => item.status === 'deviation').length,
    covered: analysis.results.filter(item => item.status === 'covered').length,
    unavailable: analysis.results.filter(item => item.status === 'no-repertoire' || item.status === 'unknown-player').length
  };
  const rows = analysis.results.map(item => {
    const side = item.playerColor === 'w' ? 'Brancas' : item.playerColor === 'b' ? 'Negras' : '—';
    const date = item.date && item.date !== '????.??.??' ? item.date.split('.').reverse().join('/') : 'Data não informada';
    const result = item.status === 'deviation'
      ? '<span class="game-analysis-status game-analysis-deviation">' + (item.deviation.actor === 'player' ? 'Seu desvio' : 'Desvio do adversário') + '</span>'
      : item.status === 'covered'
        ? '<span class="game-analysis-status game-analysis-covered">Repertório seguido</span>'
        : '<span class="game-analysis-status game-analysis-muted">Sem repertório correspondente</span>';
    const deviation = item.deviation
      ? '<div class="game-analysis-detail"><strong>' + item.deviation.moveNumber + (item.deviation.color === 'w' ? '. ' : '... ') + escapeHtml(item.deviation.san) + '</strong><span>' +
        (item.deviation.actor === 'player'
          ? 'Seu lance não está entre as respostas cadastradas.' + (item.deviation.expectedMoves.length ? ' Esperado: ' + item.deviation.expectedMoves.map(move => escapeHtml(move.san)).join(', ') + '.' : ' Não havia card nesta posição.')
          : 'O adversário saiu da linha: a posição resultante não tem uma resposta cadastrada para você.') +
        '</span></div>'
      : item.status === 'covered'
        ? '<div class="game-analysis-detail"><span>Todos os seus lances permaneceram dentro das respostas cadastradas.</span></div>'
        : '<div class="game-analysis-detail"><span>Não foi possível comparar esta partida com um repertório ativo da cor correspondente.</span></div>';
    const link = item.url ? '<a class="game-analysis-link" href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener noreferrer">Abrir partida ↗</a>' : '';
    const movePicker = item.moves?.length ? '<details class="game-move-picker"><summary>Escolher posição para analisar · ' + item.moves.length + ' lances</summary><div class="game-move-picker-list">' + item.moves.map((move, index) => '<button type="button" data-game-index="' + analysis.results.indexOf(item) + '" data-move-color="' + move.color + '" data-stockfish-game-fen="' + escapeHtml(move.before) + '" data-stockfish-game-label="' + escapeHtml(item.opponent + ' · ' + (move.moveNumber ?? Math.ceil((index + 1) / 2)) + (move.color === 'w' ? '. ' : '... ') + move.san) + '">' + (move.moveNumber ?? Math.ceil((index + 1) / 2)) + (move.color === 'w' ? '. ' : '... ') + escapeHtml(move.san) + '</button>').join('') + '</div></details>' : '';
    const boardButton = '<button type="button" class="icon-button" data-open-game-board="' + analysis.results.indexOf(item) + '">Ver tabuleiro</button>';
    return '<article class="game-analysis-row"><div class="game-analysis-row-top"><div><strong>' + escapeHtml(item.opponent) + '</strong><small>' + escapeHtml(date) + ' · ' + side + ' · ' + escapeHtml(item.result) + '</small></div>' + result + '</div>' + deviation + boardButton + movePicker + '<div class="game-analysis-row-footer">' + escapeHtml(item.event) + link + '</div></article>';
  }).join('');
  const gapReport = analysis.status === 'done'
    ? findGameRepertoireGaps(analysis.results, state.repertoires, state.allPositions ?? [], analysis.username)
    : { missingCards: [], noContinuations: [] };
  const gapRows = (items, label) => items.length
    ? '<div class="game-gap-list">' + items.slice(0, 12).map(item =>
        '<article class="game-gap-row"><div><strong>' + escapeHtml(item.moveNumber + (item.color === 'w' ? '. ' : '... ') + item.san) + '</strong><small>' + escapeHtml(item.line.join(' ')) + '</small><small>' + item.games + (item.games === 1 ? ' partida' : ' partidas') + (item.opponents.length ? ' · ' + item.opponents.length + ' adversário(s)' : '') + '</small></div><span>' + label + '</span></article>'
      ).join('') + '</div>'
    : '<p class="game-gap-empty">Nenhum caso identificado nesta amostra.</p>';
  const gapsMarkup = analysis.status === 'done' && analysis.results.length
    ? '<section class="card game-gaps-panel"><div class="eyebrow">OPORTUNIDADES DE PREPARAÇÃO</div><h3>Lances adversários que merecem atenção</h3><p>As ocorrências são agrupadas por posição e lance. A contagem mostra em quantas partidas da amostra esse cenário apareceu.</p><div class="game-gap-section"><strong>Posições sem card</strong><small>O adversário jogou e não existe uma posição cadastrada para sua resposta.</small>' + gapRows(gapReport.missingCards, 'Sem card') + '</div><div class="game-gap-section"><strong>Cards sem continuação</strong><small>A posição existe no repertório, mas não há lance seu preparado depois da resposta adversária.</small>' + gapRows(gapReport.noContinuations, 'Sem lance seguinte') + '</div></section>'
    : '';
  const resultsMarkup = analysis.status === 'done'
    ? (analysis.results.length
      ? '<div class="game-analysis-summary"><div><strong>' + analysis.results.length + '</strong><small>partidas analisadas</small></div><div><strong>' + counts.deviations + '</strong><small>com desvio</small></div><div><strong>' + counts.covered + '</strong><small>seguiram o repertório</small></div><div><strong>' + counts.unavailable + '</strong><small>sem comparação</small></div></div>' + gapsMarkup + '<div class="game-analysis-results">' + rows + '</div>'
      : '<p class="hint">Nenhuma partida recente de xadrez padrão foi encontrada para esta conta.</p>')
    : '';
  const selectedGame = analysis.results[selectedGameBoardIndex];
  if (selectedGame) { state.boardFlipped = selectedGame.playerColor === 'b'; state.lastMoveSquares = selectedGamePly > 0 ? [selectedGame.moves[selectedGamePly - 1]?.uci?.slice(0,2), selectedGame.moves[selectedGamePly - 1]?.uci?.slice(2,4)].filter(Boolean) : []; }
  const selectedGameFen = selectedGame
    ? (selectedGamePly > 0 ? selectedGame.moves?.[selectedGamePly - 1]?.after : new Chess().fen()) || new Chess().fen()
    : '';
  const gameBoardMarkup = selectedGame ? '<section class="card board-card game-review-board"><div class="card-top"><strong>Tabuleiro da partida · ' + escapeHtml(selectedGame.opponent) + '</strong><span class="muted">' + selectedGamePly + ' / ' + (selectedGame.moves?.length ?? 0) + ' lances</span></div>' + auxiliaryBoardControlsMarkup() + (studyBoardMode === '3d' ? '<div class="study-board-3d" id="games-board-3d" aria-label="Tabuleiro da partida em 3D"></div>' : boardMarkup(selectedGameFen, false, selectedGamePly > 0)) + '<div class="board-controls"><button type="button" id="game-board-back" ' + (selectedGamePly <= 0 ? 'disabled' : '') + '>← Lance anterior</button><button type="button" id="game-board-forward" ' + (selectedGamePly >= (selectedGame.moves?.length ?? 0) ? 'disabled' : '') + '>Próximo lance →</button><button type="button" id="game-board-start">⌂ Início</button></div><p class="muted">' + escapeHtml(selectedGamePly ? selectedGame.moves[selectedGamePly - 1]?.san ?? '' : 'Posição inicial') + '</p></section>' : '';
  const previousGamesHost = $('#games-board-3d');
  $('#view-root').innerHTML =
    '<section class="card game-analysis-intro"><div class="eyebrow">LICHESS · ANÁLISE DE PARTIDAS</div><h2>Seu repertório na prática.</h2><p>Compare suas partidas recentes com os repertórios ativos. A análise identifica o primeiro lance em que você ou o adversário saiu da preparação.</p>' +
    '<div class="game-analysis-controls game-analysis-account-controls"><label for="game-analysis-username">USUÁRIO DA LICHESS</label><input id="game-analysis-username" type="text" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Sua conta conectada" value="' + escapeHtml(analysis.targetUsername) + '"><label for="game-analysis-limit">PARTIDAS RECENTES</label><select id="game-analysis-limit"><option value="20" ' + (analysis.limit === 20 ? 'selected' : '') + '>20 partidas</option><option value="50" ' + (analysis.limit === 50 ? 'selected' : '') + '>50 partidas</option><option value="100" ' + (analysis.limit === 100 ? 'selected' : '') + '>100 partidas</option></select><button class="button" id="run-game-analysis" ' + (!connected || analysis.busy ? 'disabled' : '') + '> ' + (analysis.busy ? 'Analisando…' : 'Analisar partidas') + '</button></div>' +
    '<p class="game-analysis-notice">Deixe o campo vazio para usar a conta conectada ou informe outro usuário público da Lichess. A conexão atual não será alterada.</p>' +
    (!connected ? '<p class="game-analysis-notice">Conecte sua conta Lichess pelo botão no topo para buscar suas partidas.</p>' : '') +
    (analysis.username ? '<p class="game-analysis-notice">Partidas de: <strong>' + escapeHtml(analysis.username) + '</strong></p>' : '') +
    (analysis.error ? '<p class="game-analysis-error">' + escapeHtml(analysis.error) + '</p>' : '') +
    '</section>' +
    gameBoardMarkup + (state.stockfish.fen ? stockfishPanelMarkup(state.stockfish.fen, state.stockfish.label, state.stockfish.comparisonPositions) : '') +
    (analysis.busy ? '<div class="empty-state"><div class="empty-icon">♟</div><h2>Analisando suas partidas…</h2><p>Buscando os jogos na Lichess e comparando os lances com seus repertórios.</p></div>' : resultsMarkup) +
    (analysis.status === 'done' && analysis.results.length ? '<p class="game-analysis-footnote">A análise para no primeiro desvio de cada partida. Sair do repertório não significa necessariamente cometer um erro: significa apenas que a partida deixou a preparação cadastrada.</p>' : '');
  bindStockfishPanel();
  bindAuxiliaryBoardControls($('#view-root'), () => renderGamesAnalysis());
  if (selectedGame && studyBoardMode === '3d') {
    const freshHost = $('#games-board-3d');
    if (previousGamesHost && games3dController) {
      freshHost?.replaceWith(previousGamesHost);
      games3dController.update({ fen: selectedGameFen, flipped: selectedGame.playerColor === 'b', interactive: false });
    } else if (freshHost) mountGames3d(freshHost, selectedGameFen, selectedGame.playerColor === 'b');
  } else destroyGames3d();
  $('#game-board-back')?.addEventListener('click', () => { selectedGamePly = Math.max(0, selectedGamePly - 1); renderGamesAnalysis(); });
  $('#game-board-forward')?.addEventListener('click', () => {
    const move = selectedGame?.moves?.[selectedGamePly];
    if (!move) return;
    const game = new Chess(move.before);
    const played = game.move({ from: move.uci.slice(0,2), to: move.uci.slice(2,4), ...(move.uci.length > 4 ? { promotion: move.uci[4] } : {}) });
    if (played) playBoardSound(played, game, boardSoundsEnabled);
    if (studyBoardMode === '3d' && games3dController && played) {
      const transition = { fromFen: move.before, move: { from: played.from, to: played.to, promotion: played.promotion } };
      games3dController.playTransitions([transition], move.after).then(() => {
        if (selectedGameBoardIndex === Number(analysis.results.indexOf(selectedGame))) {
          selectedGamePly = Math.min(selectedGame.moves.length, selectedGamePly + 1);
          renderGamesAnalysis();
        }
      }).catch(() => toast('Não foi possível animar este lance da partida.'));
      return;
    }
    selectedGamePly = Math.min(selectedGame.moves.length, selectedGamePly + 1);
    renderGamesAnalysis();
  });
  $('#game-board-start')?.addEventListener('click', () => { selectedGamePly = 0; renderGamesAnalysis(); });
  $('#view-root').querySelectorAll('[data-stockfish-game-fen]').forEach(button => button.addEventListener('click', () => {
    const game = state.gameAnalysis.results[Number(button.dataset.gameIndex)];
    const moveColor = button.dataset.moveColor;
    const applicableIds = new Set(state.repertoires
      .filter(repertoire => !repertoire.archived && (repertoire.color === game?.playerColor || repertoire.color === 'both'))
      .map(repertoire => String(repertoire.id)));
    const comparisonPositions = game && moveColor === game.playerColor
      ? (state.allPositions ?? []).filter(position => applicableIds.has(String(position.repertoireId ?? LEGACY_REPERTOIRE_ID)))
      : [];
    runStockfishAnalysis(button.dataset.stockfishGameFen, button.dataset.stockfishGameLabel, comparisonPositions);
  }));
  $('#view-root').querySelectorAll('[data-open-game-board]').forEach(button => button.addEventListener('click', () => { selectedGameBoardIndex = Number(button.dataset.openGameBoard); selectedGamePly = 0; renderGamesAnalysis(); $('#games-board-3d, #interactive-board')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }));
    $('#game-analysis-username')?.addEventListener('input', event => {
    state.gameAnalysis.targetUsername = event.target.value.trim();
  });
  $('#game-analysis-limit')?.addEventListener('change', event => {
    const value = Number(event.target.value);
    if ([20, 50, 100].includes(value)) state.gameAnalysis.limit = value;
  });
  $('#run-game-analysis')?.addEventListener('click', runLichessGameAnalysis);
}

async function runLichessGameAnalysis() {
  if (state.gameAnalysis.busy) return;
  state.gameAnalysis.busy = true;
  state.gameAnalysis.error = '';
  state.gameAnalysis.status = 'loading';
  renderGamesAnalysis();
  try {
    const requestedUsername = String(state.gameAnalysis.targetUsername ?? '').trim();
    if (requestedUsername && !/^[a-zA-Z0-9_-]{2,30}$/.test(requestedUsername)) {
      throw new Error('Informe um nome de usuário Lichess válido (2 a 30 letras, números, _ ou -).');
    }
    const targetUsername = requestedUsername || (await fetchLichessAccount()).username;
    const pgn = await fetchLichessGames(targetUsername, { max: state.gameAnalysis.limit });
    const games = parseLichessPgnGames(pgn);
    const results = analyzeLichessGames(games, state.repertoires, state.allPositions ?? [], targetUsername);
    state.gameAnalysis = {
      ...state.gameAnalysis,
      busy: false,
      status: 'done',
      username: targetUsername,
      results,
      error: ''
    };
  } catch (error) {
    state.gameAnalysis = { ...state.gameAnalysis, busy: false, status: 'error', error: error.message };
  }
  if (state.view === 'games') render();
}

function downloadBlob(text, name, type) { const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url); }
function repertoireDueSummary(repertoire) {
  const positions = (state.allPositions ?? state.positions)
    .filter(position => (position.repertoireId ?? LEGACY_REPERTOIRE_ID) === repertoire.id);
  const cards = flattenStudyCards(positions).filter(card =>
    repertoire.color === 'both' || !repertoire.color || card.color === repertoire.color
  );
  const due = cards.filter(card => isDue(card.schedule));
  if (due.length) return due.length + (due.length === 1 ? ' card para treinar' : ' cards para treinar');
  const next = cards.map(card => card.schedule?.dueAt ? new Date(card.schedule.dueAt) : null)
    .filter(date => date && Number.isFinite(date.getTime()))
    .sort((a, b) => a - b)[0];
  if (!cards.length) return 'Sem posições cadastradas';
  if (!next) return 'Sem revisão agendada';
  const minutes = Math.max(1, Math.ceil((next.getTime() - Date.now()) / 60000));
  if (minutes < 60) return 'Próxima em ' + minutes + ' min';
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return 'Próxima em ' + hours + ' h';
  const days = Math.ceil(hours / 24);
  if (days === 1) return 'Próxima amanhã';
  return 'Próxima em ' + days + ' dias';
}
function renderWorkspaceRails() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const list = $('#repertoire-list');
  if (list) {
    const available = state.repertoires.filter(item => !item.archived);
    const renderGroup = (title, items) => items.length
      ? '<div class="repertoire-rail-group"><div class="repertoire-rail-group-title">' + title + '</div>' + items.map(item =>
          '<button type="button" class="repertoire-rail-item ' + (item.id === state.activeRepertoireId ? 'selected' : '') + '" data-repertoire-id="' + escapeHtml(item.id) + '"><span class="repertoire-rail-name">' + escapeHtml(item.name) + '</span><span class="repertoire-rail-meta">' + escapeHtml(repertoireDueSummary(item)) + '</span></button>'
        ).join('') + '</div>'
      : '';
    const white = available.filter(item => item.color === 'w');
    const black = available.filter(item => item.color === 'b');
    const both = available.filter(item => item.color !== 'w' && item.color !== 'b');
    list.innerHTML = renderGroup('REPERTÓRIOS DE BRANCAS', white)
      + renderGroup('REPERTÓRIOS DE NEGRAS', black)
      + renderGroup('AMBOS OS LADOS', both)
      || '<p class="rail-empty">Importe um PGN para começar.</p>';
  }
  const eligible = (state.studyCards ?? []).filter(card => active?.color === 'both' || !active?.color || card.color === active.color);
  const due = eligible.filter(card => isDue(card.schedule)).length;
  const reviewed = eligible.filter(card => (card.reps ?? 0) > 0).length;
  const rail = $('#workspace-rail');
  if (!rail) return;
  const heading = '<div class="workspace-rail-heading"><span class="eyebrow">PAINEL DE CONTEXTO</span><strong>' + escapeHtml(active?.name ?? 'Seu repertório') + '</strong><span class="workspace-rail-subtitle">' + (active?.color === 'w' ? 'Repertório de brancas' : active?.color === 'b' ? 'Repertório de pretas' : 'Repertório para ambos os lados') + '</span></div>';
  const summary = '<section class="rail-card"><span class="eyebrow">PARA REVISAR</span><strong class="rail-number">' + due + '</strong><span class="rail-caption">cards disponíveis agora</span></section><section class="rail-card"><span class="eyebrow">JÁ ESTUDADOS</span><strong class="rail-number">' + reviewed + '<small> / ' + eligible.length + '</small></strong><div class="rail-progress"><span style="width:' + (eligible.length ? Math.min(100, reviewed / eligible.length * 100) : 0) + '%"></span></div></section>';
  if (state.view === 'study' && state.current) {
    const card = state.current;
    const annotations = annotationLabels(card);
    rail.innerHTML = heading +
      '<section class="rail-card contextual-card"><span class="eyebrow">POSIÇÃO EM ESTUDO</span><strong class="context-title">Lance ' + formatCardMoveNumbers(card) + '</strong><span class="rail-caption">' + escapeHtml(card.opening ?? active?.name ?? '') + '</span>' +
      (annotations.length ? '<div class="context-tags">' + annotations.map(item => '<span title="' + escapeHtml(item.label) + '">' + escapeHtml(item.symbol) + ' ' + escapeHtml(item.label) + '</span>').join('') + '</div>' : '') +
      (card.comments?.length ? '<div class="context-comments">' + card.comments.map(escapeHtml).join('<br>') + '</div>' : '<p class="rail-caption">Sem comentários nesta posição.</p>') +
      '<div class="context-divider"></div><label class="context-input-label" for="move-answer">SEU LANCE</label><div class="move-entry context-move-entry"><input id="move-answer" placeholder="Ex.: Nf3" autocomplete="off" ' + (state.revealed ? 'disabled' : '') + '/><button class="button" id="check-move">' + (state.revealed ? 'Lance registrado' : 'Conferir') + '</button></div><p class="hint context-feedback" id="feedback">' + (state.revealed ? 'Lance registrado! Avalie sua recuperação para salvar no FSRS.' : 'Mova uma peça no tabuleiro ou digite o lance em SAN.') + '</p>' +
      (state.revealed ? '<div class="rating-row context-rating-row" role="group" aria-label="Avalie sua recuperação"><button class="button rating-again" data-rating="1"><kbd>1</kbd> De novo</button><button class="button button-quiet" data-rating="2"><kbd>2</kbd> Difícil</button><button class="button button-quiet" data-rating="3"><kbd>3</kbd> Bom</button><button class="button rating-easy" data-rating="4"><kbd>4</kbd> Fácil</button></div>' : '<div class="context-divider"></div><span class="eyebrow">ATALHOS DEPOIS DO LANCE</span><div class="shortcut-row"><kbd>1</kbd> De novo</div><div class="shortcut-row"><kbd>2</kbd> Difícil</div><div class="shortcut-row"><kbd>3</kbd> Bom</div><div class="shortcut-row"><kbd>4</kbd> Fácil</div>') + '</section>' +
      (state.lastRatedReview ? '<button type="button" class="button button-quiet undo-review-button" id="undo-last-review">↶ Desfazer última avaliação</button>' : '') + summary + '<section class="rail-card"><span class="eyebrow">PRÓXIMA REVISÃO</span><p class="rail-next-review">' + escapeHtml(nextReviewLabel()) + '</p><span class="rail-caption">Calculada pelo FSRS</span></section>';
    $('#undo-last-review')?.addEventListener('click', undoLastReview);
    $('#check-move')?.addEventListener('click', checkMove);
    $('#move-answer')?.addEventListener('keydown', event => { if (event.key === 'Enter') checkMove(); });
    rail.querySelectorAll('[data-rating]').forEach(button => button.addEventListener('click', () => rateCard(Number(button.dataset.rating))));
  } else if (state.view === 'explorer' && state.positions.length) {
    const explorerPositions = state.explorerScopeColor === 'single' ? state.positions : selectExplorerPositions(state.allPositions, state.repertoires, state.explorerScopeColor, state.explorerScopeIds);
    const graph = buildExplorerGraph(explorerPositions);
    const node = graph.nodes.find(item => item.key === state.explorerSelectedKey);
    const moves = node?.edges ?? [];
    const transpositions = graph.nodes.reduce((count, item) => count + item.edges.filter(edge => edge.transposition).length, 0);
    rail.innerHTML = heading + '<section class="rail-card"><span class="eyebrow">POSIÇÃO ATUAL</span><strong class="context-title">' + (state.explorerOffBook ? 'Fora do repertório' : node ? 'Na árvore de variantes' : 'Exploração livre') + '</strong><span class="rail-caption">' + moves.length + ' continuações cadastradas</span></section><section class="rail-card"><span class="eyebrow">ESTRUTURA DO REPERTÓRIO</span><strong class="rail-number">' + countUniqueExplorerPositions(graph) + '</strong><span class="rail-caption">posições cadastradas · ' + transpositions + ' transposições</span><div class="context-divider"></div><span class="eyebrow">PRÓXIMOS LANCES</span>' + (moves.length ? moves.slice(0,8).map(edge => '<div class="shortcut-row"><strong>' + escapeHtml(edge.san) + '</strong><span>' + (edge.transposition ? '↗ transposição' : 'continuação') + '</span></div>').join('') : '<p class="rail-caption">Faça um lance no tabuleiro para encontrar continuações.</p>') + '</section>' + summary;
  } else if (state.view === 'stats') {
    rail.innerHTML = heading + '<section class="rail-card"><span class="eyebrow">REPERTÓRIO ATIVO</span><strong class="rail-number">' + eligible.length + '</strong><span class="rail-caption">posições disponíveis para análise</span></section>' + summary + '<section class="rail-tip"><span class="eyebrow">COMO LER OS DADOS</span><p>Observe os lapsos e a frequência de revisões. O FSRS ajusta os intervalos conforme suas avaliações.</p></section>';
  } else {
    rail.innerHTML = heading + summary + '<section class="rail-card"><span class="eyebrow">PRÓXIMA REVISÃO</span><p class="rail-next-review">' + escapeHtml(nextReviewLabel()) + '</p><span class="rail-caption">Calculada pelo FSRS</span></section><section class="rail-tip"><span class="eyebrow">DICA DE ESTUDO</span><p>Use o Explorador para percorrer variantes e identificar transposições. No treino, avalie sua lembrança com honestidade.</p></section>';
  }
}
function render() {
  if (state.view !== 'study') destroyStudy3dBoard();
  if (state.view !== 'explorer') destroyExplorer3d();
  if (state.view !== 'games') destroyGames3d();
  if (state.view !== 'endgames') destroyEndgame3dBoard();
  document.querySelectorAll('.nav-item').forEach(btn=>btn.classList.toggle('active',btn.dataset.view===state.view));
  const config={study:['TREINO DIÁRIO','Hora de jogar.','Recupere as posições do seu repertório.',renderStudy],repertoire:['SEU BANCO DE POSIÇÕES','Seu repertório.','As posições importadas e suas respostas esperadas.',renderRepertoire],endgames:['ESTUDOS DE FINAIS','Sua biblioteca de finais.','Crie, comente e revise posições no tabuleiro 3D.',renderEndgames],explorer:['EXPLORADOR DE REPERTÓRIO','Explore suas variantes.','Navegue pelos lances, comentários e posições transpostas.',renderExplorer],stats:['ACOMPANHAMENTO','Consistência vence.','Acompanhe suas revisões e cuide dos seus dados.',renderStats],games:['ANÁLISE DE PARTIDAS','O repertório na prática.','Compare suas partidas recentes com as linhas que você preparou.',renderGamesAnalysis],'opponent-scout':['PREPARAÇÃO COMPETITIVA','Conheça seu adversário.','Investigue tendências reais antes do confronto.',renderOpponentScout]}[state.view];
  $('#section-kicker').textContent=config[0];$('#page-title').textContent=config[1];$('#page-subtitle').textContent=config[2];config[3]();
  renderWorkspaceRails();
}
async function loadPositions({ preserveExplorer = false } = {}) {
  // A sincronização em segundo plano também recarrega os dados locais.
  // Não deixe esse refresh apagar a navegação que o usuário já fez no tabuleiro.
  const explorerSnapshot = preserveExplorer && state.view === 'explorer'
    ? {
        fen: state.explorerFen,
        selectedKey: state.explorerSelectedKey,
        lastMove: [...state.explorerLastMove],
        expanded: new Set(state.explorerExpanded),
        initialized: state.explorerInitialized,
        flipped: state.explorerFlipped,
        history: state.explorerHistory.map(entry => ({ ...entry, lastMove: [...(entry.lastMove ?? [])], matchedEdgeKeys: [...(entry.matchedEdgeKeys ?? [])] })),
        historyIndex: state.explorerHistoryIndex,
        selectedSquare: state.explorerSelectedSquare,
        legalTargets: [...state.explorerLegalTargets],
        matchedEdgeKeys: [...state.explorerMatchedEdgeKeys],
        offBook: state.explorerOffBook,
        blindSpot: state.explorerBlindSpot
      }
    : null;
  const previousActiveRepertoireId = state.activeRepertoireId;
  state.repertoires=await getAllRepertoires();
  if(!state.repertoires.length){const legacy={id:LEGACY_REPERTOIRE_ID,name:'Meu repertório anterior',opening:'Importações anteriores',color:'both',archived:false,legacy:true,createdAt:new Date().toISOString()};await putRepertoire(legacy);state.repertoires=[legacy];}
  const savedSource = await getSetting('explorerSource');
  state.explorerSource = savedSource === 'masters' ? 'masters' : 'lichess';
  const savedMinimum = Number(await getSetting('explorerMinRating'));
  state.explorerMinRating = [1600, 1800, 2000, 2200, 2500].includes(savedMinimum) ? savedMinimum : 2000;
  const saved=await getSetting('activeRepertoireId');
  if(saved && state.repertoires.some(item=>item.id===saved && !item.archived)) state.activeRepertoireId=saved;
  if(!state.repertoires.some(item=>item.id===state.activeRepertoireId && !item.archived)) state.activeRepertoireId=state.repertoires.find(item=>!item.archived)?.id ?? LEGACY_REPERTOIRE_ID;
  if (previousActiveRepertoireId !== state.activeRepertoireId) { state.blindSpotReport = null; state.blindSpotStatus = ''; }
  const storedPositions = await getAllPositions();
  state.allPositions = [];
  for (const stored of storedPositions) {
    const accepted = stored.acceptedMoves?.length ? stored.acceptedMoves : stored.expectedUci ? [{ uci: stored.expectedUci, san: stored.expectedSan }] : [];
    const needsMoveCards = !Array.isArray(stored.moveCards)
      || !stored.moveCardsUpdatedAt
      || (Date.parse(stored.updatedAt) || 0) > (Date.parse(stored.moveCardsUpdatedAt) || 0)
      || stored.moveCards.length !== accepted.length
      || accepted.some((answer, index) => stored.moveCards?.[index]?.uci !== answer.uci);
    const normalized = await ensureMoveCards(stored);
    if (needsMoveCards) await putPosition(normalized);
    state.allPositions.push(normalized);
  }
  state.endgameCards = state.allPositions.filter(p => p.contentType === 'endgame').map(p => ({ ...p, schedule: hydrateSchedule(p.schedule) }));
  state.positions = state.allPositions
    .filter(p => p.contentType !== 'endgame' && (p.repertoireId ?? LEGACY_REPERTOIRE_ID) === state.activeRepertoireId)
    .map(p => ({
      ...p,
      schedule: hydrateSchedule(p.schedule),
      moveCards: (p.moveCards ?? []).map(card => ({ ...card, schedule: hydrateSchedule(card.schedule) }))
    }));
  state.studyCards = flattenStudyCards(state.positions);
  const activePositionIds = new Set(state.positions.map(position => String(position.id)));
  const repertoireReviews = (await getAllReviews()).filter(review => activePositionIds.has(String(review.positionId))).sort((a, b) => (Date.parse(a.reviewedAt) || 0) - (Date.parse(b.reviewedAt) || 0));
  const latestReview = repertoireReviews.at(-1);
  const latestPosition = latestReview ? state.positions.find(position => String(position.id) === String(latestReview.positionId)) : null;
  const latestMoveUci = latestReview?.moveUci ?? latestPosition?.acceptedMoves?.[0]?.uci;
  state.lastRatedReview = latestReview && Object.hasOwn(latestReview, 'previousSchedule') && latestReview.afterSchedule
    ? { id: latestReview.id, positionId: latestReview.positionId, cardId: latestReview.cardId ?? (latestMoveUci ? String(latestReview.positionId) + '::' + latestMoveUci : null), moveUci: latestMoveUci, previousSchedule: latestReview.previousSchedule, previousReps: latestReview.previousReps, previousLapses: latestReview.previousLapses, afterSchedule: latestReview.afterSchedule }
    : null;
  if (explorerSnapshot) {
    state.explorerFen = explorerSnapshot.fen;
    state.explorerSelectedKey = explorerSnapshot.selectedKey;
    state.explorerLastMove = explorerSnapshot.lastMove;
    state.explorerExpanded = explorerSnapshot.expanded;
    state.explorerInitialized = explorerSnapshot.initialized;
    state.explorerFlipped = explorerSnapshot.flipped;
    state.explorerHistory = explorerSnapshot.history;
    state.explorerHistoryIndex = explorerSnapshot.historyIndex;
    state.explorerSelectedSquare = explorerSnapshot.selectedSquare;
    state.explorerLegalTargets = explorerSnapshot.legalTargets;
    state.explorerMatchedEdgeKeys = explorerSnapshot.matchedEdgeKeys;
    state.explorerOffBook = explorerSnapshot.offBook;
    state.explorerBlindSpot = explorerSnapshot.blindSpot;
  } else {
    state.explorerFen = null; state.explorerSelectedKey = null; state.explorerLastMove = []; state.explorerExpanded = new Set(); state.explorerInitialized = false; state.explorerHistory = []; state.explorerHistoryIndex = 0;
  }
  if (state.current) state.current = state.studyCards.find(card => card.cardId === state.current.cardId) ?? null;
  refreshCounts();
}
document.querySelectorAll('.nav-item').forEach(btn=>btn.addEventListener('click',()=>{state.view=btn.dataset.view;render();}));
$('#import-trigger').addEventListener('click',()=>$('#pgn-file').click());
$('#rail-import')?.addEventListener('click',()=>$('#pgn-file').click());
$('#repertoire-list')?.addEventListener('click', async event => {
  const button = event.target.closest('[data-repertoire-id]');
  if (!button || button.dataset.repertoireId === state.activeRepertoireId) return;
  state.activeRepertoireId = button.dataset.repertoireId;
  await setSetting('activeRepertoireId', state.activeRepertoireId);
  await loadPositions();
  render();
});
$('#pgn-file').addEventListener('change',async e=>{try{if(e.target.files[0])await importPgnFile(e.target.files[0]);}catch(err){toast(`Erro no PGN: ${err.message}`);}finally{e.target.value='';}});
$('#scout-pgn-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  try {
    if (!file) return;
    const username = $('#scout-username')?.value.trim() || state.opponentScout.username;
    if (!/^[a-zA-Z0-9_-]{2,30}$/.test(username)) throw new Error('Informe primeiro o username do adversário (2 a 30 caracteres).');
    const parsed = parseOpponentPgnGames(await file.text());
    if (!parsed.length) throw new Error('Nenhuma partida Standard válida foi encontrada no PGN.');
    const scout = state.opponentScout;
    scout.username = username;
    scout.speed = $('#scout-speed')?.value ?? scout.speed;
    scout.games = parsed;
    scout.source = 'PGN: ' + file.name;
    scout.profile = buildOpponentProfile(parsed, username, { speeds: scout.speed === 'all' ? null : [scout.speed] });
    scout.status = 'done'; scout.error = '';
    state.view = 'opponent-scout'; render();
  } catch (error) {
    state.opponentScout.error = error.message;
    state.view = 'opponent-scout'; render();
  } finally { event.target.value = ''; }
});
document.addEventListener('keydown', e => {
  const ratingKey = ({ Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4' })[e.code] ?? e.key;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  // Depois de conferir o lance, o foco pode continuar no campo de SAN (agora desabilitado).
  // Nesse estado, os atalhos de avaliação precisam funcionar mesmo com esse campo focado.
  if (state.view === 'study' && state.revealed && ['1','2','3','4'].includes(ratingKey)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    rateCard(Number(ratingKey));
    return;
  }
  const target = e.target;
  if (target instanceof Element && target.closest('input,textarea,select,[contenteditable="true"]')) return;
  const view = { '1': 'study', '2': 'repertoire', '3': 'stats' }[ratingKey];
  if (view && !state.revealed) { state.view = view; render(); }
}, true);
async function initialize() { await loadPositions(); render(); }
setInterval(() => {
  const countdown = $('#next-review-countdown');
  if (countdown && state.view === 'study') countdown.textContent = nextReviewLabel();
}, 60000);
initialize().catch(error => toast(`Falha ao iniciar o banco local: ${error.message}`));


const lichessStatus = $('#lichess-status');
const lichessLogin = $('#lichess-login');
const lichessLogout = $('#lichess-logout');
function showLichessSession(connected, message = '') {
  if (!lichessStatus) return;
  lichessStatus.textContent = message || (connected ? 'Lichess conectada · somente leitura' : 'Banco de partidas Lichess');
  lichessLogin.hidden = connected;
  lichessLogout.hidden = !connected;
}
lichessLogin?.addEventListener('click', async () => {
  try {
    lichessLogin.disabled = true;
    lichessStatus.textContent = 'Abrindo autorização segura…';
    await beginLichessLogin();
  } catch (error) {
    showLichessSession(isLichessConnected(), error.message);
    lichessLogin.disabled = false;
  }
});
lichessLogout?.addEventListener('click', async () => {
  lichessLogout.disabled = true;
  try {
    await signOutLichess();
    showLichessSession(false, 'Conta Lichess desconectada');
  } catch (error) {
    showLichessSession(false, 'Não foi possível revogar a autorização: ' + error.message);
  } finally {
    lichessLogout.disabled = false;
  }
});
(async () => {
  try {
    const completed = await completeLichessLogin();
    showLichessSession(isLichessConnected(), completed ? 'Lichess conectada · autorização concluída' : '');
  } catch (error) {
    showLichessSession(isLichessConnected(), error.message);
  }
})();

const cloudStatus = $('#cloud-status');
const cloudLogin = $('#cloud-login');
const cloudSync = $('#cloud-sync');
const cloudLogout = $('#cloud-logout');
const cloudEmail = $('#cloud-email');
let cloudBusy = false;
function showCloudSession(session) {
  if (!cloudStatus) return;
  if (!cloudConfigured) {
    cloudStatus.textContent = 'Sincronização aguardando configuração';
    cloudLogin.disabled = true;
    cloudEmail.disabled = true;
    return;
  }
  const signedIn = Boolean(session);
  cloudStatus.textContent = signedIn ? 'Conta conectada: ' + (session.user.email ?? 'ativa') : 'Entre para sincronizar seus aparelhos';
  cloudLogin.hidden = signedIn;
  cloudSync.hidden = !signedIn;
  cloudLogout.hidden = !signedIn;
  cloudEmail.hidden = signedIn;
}
async function runCloudSync() {
  if (cloudBusy || !supabase) return;
  cloudBusy = true;
  cloudSync.disabled = true;
  cloudStatus.textContent = 'Sincronizando…';
  try {
    const result = await syncAll();
    const describeSync = (label, item) =>
      label + ': local ' + item.localCount + ' / nuvem ' + item.remoteCount +
      ' · env ' + item.uploaded + ' / rec ' + item.downloaded +
      ' · sem data ' + item.missingUpdatedAt +
      ' · bloqueados ' + item.blockedByTombstone;
    const details = result.diagnostics;
    cloudStatus.textContent =
      'Sincronizado · ' + result.uploaded + ' enviados, ' + result.downloaded + ' recebidos. ' +
      describeSync('Repertórios', details.repertoires) + ' | ' +
      describeSync('Posições', details.positions) + ' | ' +
      describeSync('Revisões', details.reviews);
    await loadPositions({ preserveExplorer: true });
    // A sincronização pode atualizar metadados/FSRS sem alterar a posição exibida.
    // Preserve a cena WebGL no treino 3D; só redesenhe as peças se a FEN realmente mudou.
    if (state.view === 'study' && studyBoardMode === '3d' && state.current) renderStudy({ preserve3d: true });
    else render();
  } catch (error) {
    cloudStatus.textContent = 'Falha na sincronização: ' + error.message;
  } finally {
    cloudBusy = false;
    cloudSync.disabled = false;
  }
}
cloudLogin?.addEventListener('click', async () => {
  try {
    const email = cloudEmail.value.trim();
    if (!email) { toast('Informe seu e-mail.'); return; }
    await sendMagicLink(email);
    cloudStatus.textContent = 'Confira seu e-mail para entrar pelo link enviado.';
  } catch (error) { cloudStatus.textContent = error.message; }
});
cloudSync?.addEventListener('click', runCloudSync);
cloudLogout?.addEventListener('click', async () => {
  try { await signOutCloud(); showCloudSession(null); }
  catch (error) { cloudStatus.textContent = error.message; }
});
if (supabase) {
  supabase.auth.getSession().then(({ data }) => {
    showCloudSession(data.session);
    if (data.session) runCloudSync();
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    showCloudSession(session);
    if (session) setTimeout(runCloudSync, 0);
  });
  window.addEventListener('online', runCloudSync);
  window.addEventListener('focus', runCloudSync);
  setInterval(runCloudSync, 60000);
} else {
  showCloudSession(null);
}
