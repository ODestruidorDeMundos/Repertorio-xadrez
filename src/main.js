import './styles.css';
import { Chess } from 'chess.js';
import { addReview, exportData, getAllPositions, getAllRepertoires, importData, putPosition, putRepertoire, getSetting, setSetting, LEGACY_REPERTOIRE_ID } from './storage.js';
import { newScheduleCard, reviewCard, ReviewRating, isDue, hydrateSchedule } from './scheduler.js';
import { normalizeFen, parsePgnCollection, mergePosition, repertoirePositionKey } from './pgn.js';

const $ = selector => document.querySelector(selector);
const state = { view: 'study', positions: [], repertoires: [], activeRepertoireId: LEGACY_REPERTOIRE_ID, current: null, revealed: false, boardFen: null, lastPlayedMoves: [], game: new Chess(), stats: [] };
const piece = { p:'♟', r:'♜', n:'♞', b:'♝', q:'♛', k:'♚' };

function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}
function refreshCounts() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const due = state.positions.filter(p => (active?.color === 'both' || !active?.color || p.color === active.color) && isDue(p.schedule)).length;
  $('#due-count').textContent = due;
  const eligible = state.positions.filter(p => active?.color === 'both' || !active?.color || p.color === active.color);
  const done = eligible.filter(p => p.reps > 0).length;
  $('#daily-progress').style.width = eligible.length ? `${Math.min(100, done / eligible.length * 100)}%` : '0%';
}
function chooseCard() {
  const activeRepertoire = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const queue = state.positions.filter(p => (activeRepertoire?.color === 'both' || !activeRepertoire?.color || p.color === activeRepertoire.color) && isDue(p.schedule)).sort((a,b) => new Date(a.schedule?.dueAt ?? 0) - new Date(b.schedule?.dueAt ?? 0));
  if (!state.current || !queue.some(p => p.id === state.current.id)) {
    state.current = queue[0] ?? null;
    state.revealed = false;
    state.boardFen = state.current?.fen ?? null;
    state.lastPlayedMoves = [];
  }
}
function boardMarkup(fen) {
  const chess = new Chess(fen);
  const board = chess.board();
  return `<div class="board" role="img" aria-label="Tabuleiro de xadrez">${board.flatMap((rank,r) => rank.map((square,c) => {
    const light = (r+c)%2===0;
    const symbol = square ? piece[square.type] : '';
    const glyph = square && square.color === 'w' ? symbol.replace('♟','♙').replace('♜','♖').replace('♞','♘').replace('♝','♗').replace('♛','♕').replace('♚','♔') : symbol;
    return `<div class="square ${light?'light':'dark'}">${glyph}${c===0?`<span class="coord">${8-r}</span>`:''}</div>`;
  })).join('')}</div>`;
}
function renderStudy() {
  chooseCard();
  if (!state.current) {
    $('#view-root').innerHTML = `<div class="empty-state"><div class="empty-icon">♞</div><h2>Seu repertório começa aqui.</h2><p>Importe um arquivo PGN para transformar suas partidas e análises em posições de treino. Os lances são validados antes de entrar na fila.</p><button class="button" id="empty-import">＋ Importar primeiro PGN</button></div>`;
    $('#empty-import')?.addEventListener('click', () => $('#pgn-file').click());
    return;
  }
  const card = state.current;
  $('#view-root').innerHTML = `<div class="study-grid"><div class="card board-card"><div class="card-top"><span class="pill">REVISÃO · POSIÇÃO ${card.ply}</span><span class="muted" style="font-size:11px">${card.opening}</span></div>${boardMarkup(state.boardFen ?? card.fen)}<div class="board-controls"><span class="muted" style="font-size:11px">Sua vez: ${card.color==='w'?'brancas':'pretas'}${state.lastPlayedMoves.length ? ` · ${state.lastPlayedMoves.join(' · ')}` : ''}</span></div><div class="move-entry"><input id="move-answer" placeholder="Digite seu lance em SAN (ex.: Nf3)" autocomplete="off" ${state.revealed?'disabled':''}/><button class="button" id="check-move">${state.revealed?'Resposta':'Conferir'}</button></div><p class="hint" id="feedback">Informe o lance que faz parte do seu repertório. A validação considera a posição legal, não apenas o texto digitado.</p>${state.revealed?`<div class="rating-row" style="display:flex;gap:7px;flex-wrap:wrap;margin-top:14px"><button class="button" data-rating="1">De novo</button><button class="button button-quiet" data-rating="2">Difícil</button><button class="button button-quiet" data-rating="3">Bom</button><button class="button button-quiet" data-rating="4">Fácil</button></div>`:''}</div><div class="side-stack"><div class="card"><div class="eyebrow">NA FILA</div><div class="metric">${state.positions.filter(p=>(state.repertoires.find(item=>item.id===state.activeRepertoireId)?.color==='both' || !state.repertoires.find(item=>item.id===state.activeRepertoireId)?.color || p.color===state.repertoires.find(item=>item.id===state.activeRepertoireId)?.color) && isDue(p.schedule)).length}</div><div class="metric-label">posições vencidas ou novas</div></div><div class="card"><div class="eyebrow">REVISÕES FEITAS</div><div class="metric">${state.positions.reduce((n,p)=>n+p.reps,0)}</div><div class="metric-label">respostas registradas neste repertório</div></div><div class="card"><div class="eyebrow">COMO FUNCIONA</div><p class="hint">O agendador FSRS calcula o próximo intervalo. Sua avaliação registra a dificuldade de recuperação da posição.</p></div></div></div>`;
  $('#check-move').addEventListener('click', checkMove);
  $('#move-answer').addEventListener('keydown', e => { if(e.key==='Enter') checkMove(); });
  document.querySelectorAll('[data-rating]').forEach(btn => btn.addEventListener('click', () => rateCard(Number(btn.dataset.rating))));
}
function checkMove() {
  const card = state.current; if (!card || state.revealed) return;
  const answer = $('#move-answer').value.trim();
  if (!answer) { $('#feedback').textContent = 'Digite um lance primeiro.'; return; }
  try {
    const chess = new Chess(card.fen);
    const move = chess.move(answer, { strict: true });
    if (!move) throw new Error('Lance não reconhecido.');
    const uci = move.from + move.to + (move.promotion ?? '');
    const accepted = card.acceptedMoves ?? [{ san: card.expectedSan, uci: card.expectedUci }];
    const correct = accepted.some(answer => answer.uci === uci);
    if (correct) {
      const accepted = card.acceptedMoves ?? [{ san: card.expectedSan, uci: card.expectedUci }];
      const acceptedText = accepted.map(answer => answer.san).join(' / ');
      const continuation = (card.continuations ?? []).find(item => item.afterUci === uci);
      const playedGame = new Chess(card.fen);
      playedGame.move({ from: move.from, to: move.to, promotion: move.promotion });
      state.lastPlayedMoves = [move.san];
      let replyMessage = 'Não há resposta adversária cadastrada após este lance.';
      if (continuation) {
        const reply = continuation.replyUci;
        const replyMove = playedGame.move({ from: reply.slice(0,2), to: reply.slice(2,4), ...(reply.length > 4 ? { promotion: reply[4] } : {}) });
        if (replyMove) {
          state.lastPlayedMoves.push(replyMove.san);
          replyMessage = `Resposta do adversário reproduzida automaticamente: ${replyMove.san}.`;
        }
      }
      state.boardFen = playedGame.fen();
      state.revealed = true; renderStudy();
      $('#feedback').textContent = `Correto! ${replyMessage} Respostas aceitas: ${acceptedText}. Avalie sua recuperação.`;
    } else {
      $('#feedback').textContent = `Esse lance é legal, mas não é o lance cadastrado no seu repertório. Tente novamente.`;
      $('#feedback').style.color = 'var(--red)';
    }
  } catch {
    $('#feedback').textContent = 'Lance ilegal ou formato SAN inválido nesta posição. Tente novamente.';
    $('#feedback').style.color = 'var(--red)';
  }
}
async function rateCard(value) {
  const card = state.current; if (!card) return;
  const mapping = {1:ReviewRating.AGAIN,2:ReviewRating.HARD,3:ReviewRating.GOOD,4:ReviewRating.EASY};
  const now = new Date();
  const result = await reviewCard(card.schedule ?? await newScheduleCard(now), mapping[value], now);
  card.schedule = result.card; card.reps += 1;
  if (value === 1) card.lapses += 1;
  await putPosition(card);
  await addReview({ positionId: card.id, rating: value, reviewedAt: now.toISOString(), due: result.card.due, log: result.log });
  refreshCounts(); renderStudy();
}
async function importPgnFile(file) {
  const source = await file.text();
  const parsed = parsePgnCollection(source);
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
      const merged = mergePosition(existing, imported);
      addedAnswers += Math.max(0, merged.acceptedMoves.length - before);
      await putPosition(merged);
      existingByKey.set(key, merged);
    } else {
      imported.schedule = await newScheduleCard();
      await putPosition(imported);
      existingByKey.set(key, imported);
      newCards += 1;
    }
  }
  await loadPositions();
  const failures = parsed.errors.length ? ` ${parsed.errors.length} partida(s) não foram importadas.` : '';
  const variants = parsed.positions.reduce((sum, position) => sum + (position.lines?.filter(line => line.path !== 'mainline').length ?? 0), 0);
  toast(`${newCards} novas posições, ${addedAnswers} respostas adicionais e ${variants} linhas alternativas.${failures}`);
  renderStudy();
}
function renderRepertoire() {
  const active = state.repertoires.find(item => item.id === state.activeRepertoireId);
  const repertoireControls = `<div class="card" style="margin-bottom:16px"><div class="eyebrow">REPERTÓRIOS</div><div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-top:10px"><select id="repertoire-select" class="repertoire-select">${state.repertoires.filter(item=>!item.archived).map(item=>`<option value="${item.id}" ${item.id===state.activeRepertoireId?'selected':''}>${item.name} · ${item.color==='w'?'Brancas':item.color==='b'?'Pretas':'Ambas'}</option>`).join('')}</select><button class="button button-quiet" id="create-repertoire">＋ Novo repertório</button><button class="button button-quiet" id="rename-repertoire">Renomear</button><button class="button button-quiet" id="archive-repertoire">Arquivar</button></div><p class="hint" style="margin-bottom:0">${active?.opening ?? ''} · Cada repertório mantém seus próprios cartões e histórico FSRS.</p></div>`;
  $('#view-root').innerHTML = repertoireControls + (state.positions.length ? `<div class="stat-grid"><div class="stat-card"><span>POSIÇÕES</span><strong>${state.positions.length}</strong></div><div class="stat-card"><span>ABERTURAS</span><strong>${new Set(state.positions.map(p=>p.opening)).size}</strong></div><div class="stat-card"><span>LAPSOS</span><strong>${state.positions.reduce((n,p)=>n+p.lapses,0)}</strong></div></div><div style="height:16px"></div><div class="list">${state.positions.slice(0,100).map(p=>`<div class="list-row"><span>${p.opening} · ply ${p.ply}</span><small>${(p.acceptedMoves?.length ?? 1)} resposta(s) · ${(p.acceptedMoves ?? [{san:p.expectedSan}]).map(a=>a.san).join(' / ')} · ${p.color==='w'?'Brancas':'Pretas'}</small></div>`).join('')}</div>` : `<div class="empty-state"><div class="empty-icon">♜</div><h2>Nenhuma posição cadastrada</h2><p>Importe um PGN para começar a montar seu repertório.</p><button class="button" id="empty-import">Importar PGN</button></div>`);
  $('#empty-import')?.addEventListener('click',()=>$('#pgn-file').click());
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
}
function renderStats() {
  const total = state.positions.length, reviews = state.positions.reduce((n,p)=>n+p.reps,0), lapses = state.positions.reduce((n,p)=>n+p.lapses,0);
  $('#view-root').innerHTML = `<div class="stat-grid"><div class="stat-card"><span>POSIÇÕES NO REPERTÓRIO</span><strong>${total}</strong></div><div class="stat-card"><span>REVISÕES REGISTRADAS</span><strong>${reviews}</strong></div><div class="stat-card"><span>LAPSOS (DE NOVO)</span><strong>${lapses}</strong></div></div><div class="card" style="margin-top:14px"><div class="eyebrow">DADOS E PRIVACIDADE</div><p class="hint">O banco fica no IndexedDB deste navegador. Exporte um backup para transferir ou proteger seu repertório.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:15px"><button class="button" id="export-backup">Exportar backup JSON</button><button class="button button-quiet" id="import-backup">Restaurar backup</button><input type="file" id="backup-file" accept=".json,application/json" hidden></div></div>`;
  $('#export-backup').addEventListener('click', async()=>{const data=await exportData();downloadBlob(JSON.stringify(data,null,2),'repertorio-backup.json','application/json');});
  $('#import-backup').addEventListener('click',()=>$('#backup-file').click());
  $('#backup-file').addEventListener('change',async e=>{try{await importData(JSON.parse(await e.target.files[0].text()));await loadPositions();renderStats();toast('Backup restaurado.');}catch(err){toast(err.message);}});
}
function downloadBlob(text, name, type) { const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url); }
function render() {
  document.querySelectorAll('.nav-item').forEach(btn=>btn.classList.toggle('active',btn.dataset.view===state.view));
  const config={study:['TREINO DIÁRIO','Hora de jogar.','Recupere as posições do seu repertório.',renderStudy],repertoire:['SEU BANCO DE POSIÇÕES','Seu repertório.','As posições importadas e suas respostas esperadas.',renderRepertoire],stats:['ACOMPANHAMENTO','Consistência vence.','Acompanhe suas revisões e cuide dos seus dados.',renderStats]}[state.view];
  $('#section-kicker').textContent=config[0];$('#page-title').textContent=config[1];$('#page-subtitle').textContent=config[2];config[3]();
}
async function loadPositions(){
  state.repertoires=await getAllRepertoires();
  if(!state.repertoires.length){const legacy={id:LEGACY_REPERTOIRE_ID,name:'Meu repertório anterior',opening:'Importações anteriores',color:'both',archived:false,legacy:true,createdAt:new Date().toISOString()};await putRepertoire(legacy);state.repertoires=[legacy];}
  const saved=await getSetting('activeRepertoireId');
  if(saved && state.repertoires.some(item=>item.id===saved && !item.archived)) state.activeRepertoireId=saved;
  if(!state.repertoires.some(item=>item.id===state.activeRepertoireId && !item.archived)) state.activeRepertoireId=state.repertoires.find(item=>!item.archived)?.id ?? LEGACY_REPERTOIRE_ID;
  state.positions=(await getAllPositions()).filter(p=>(p.repertoireId??LEGACY_REPERTOIRE_ID)===state.activeRepertoireId).map(p=>({...p,schedule:hydrateSchedule(p.schedule)}));
  if(state.current && !state.positions.some(p=>p.id===state.current.id)) state.current=null;
  refreshCounts();
}
document.querySelectorAll('.nav-item').forEach(btn=>btn.addEventListener('click',()=>{state.view=btn.dataset.view;render();}));
$('#import-trigger').addEventListener('click',()=>$('#pgn-file').click());
$('#pgn-file').addEventListener('change',async e=>{try{if(e.target.files[0])await importPgnFile(e.target.files[0]);}catch(err){toast(`Erro no PGN: ${err.message}`);}finally{e.target.value='';}});
window.addEventListener('keydown',e=>{if(e.target.matches('input,textarea'))return;const view={'1':'study','2':'repertoire','3':'stats'}[e.key];if(view){state.view=view;render();}});
async function initialize() { await loadPositions(); render(); }
initialize().catch(error => toast(`Falha ao iniciar o banco local: ${error.message}`));
