const API_BASE = 'https://api.chess.com/pub';

function validUsername(value) {
  const username = String(value ?? '').trim();
  if (!/^[a-zA-Z0-9_-]{1,25}$/.test(username)) {
    throw new Error('Username Chess.com inválido. Use até 25 letras, números, _ ou -.');
  }
  return username;
}

function checkedTag(pgn, key, value) {
  const safe = String(value ?? '').replaceAll('\\', '\\\\').replaceAll('"', '\\"').replace(/[\r\n]/g, ' ');
  const line = '[' + key + ' "' + safe + '"]';
  const pattern = new RegExp('^\\[' + key + '\\s+"[^"]*"\\]$', 'mi');
  if (pattern.test(pgn)) return pgn.replace(pattern, line);
  const firstLineEnd = pgn.indexOf('\\n');
  if (firstLineEnd >= 0 && /^\\[[A-Za-z]+\\s+"/.test(pgn.slice(0, firstLineEnd))) {
    return pgn.slice(0, firstLineEnd + 1) + line + '\\n' + pgn.slice(firstLineEnd + 1);
  }
  return line + '\\n' + pgn;
}

function prepareGamePgn(game) {
  let pgn = String(game?.pgn ?? '').trim();
  if (!pgn) return '';
  const url = String(game.url ?? '');
  if (url.startsWith('https://www.chess.com/')) pgn = checkedTag(pgn, 'Site', url);
  const timeClass = String(game.time_class ?? '').toLowerCase();
  const eventName = timeClass === 'daily' ? 'Daily Chess game'
    : timeClass === 'rapid' ? 'Rated Rapid game'
    : timeClass === 'blitz' ? 'Rated Blitz game'
    : timeClass === 'bullet' ? 'Rated Bullet game'
    : '';
  if (eventName) pgn = checkedTag(pgn, 'Event', eventName);
  if (game.time_control && !/^\[TimeControl\s+"/mi.test(pgn)) pgn = checkedTag(pgn, 'TimeControl', game.time_control);
  if (game.end_time && !/^\[Date\s+"/mi.test(pgn)) {
    const date = new Date(Number(game.end_time) * 1000);
    if (Number.isFinite(date.getTime())) {
      const stamp = date.getUTCFullYear() + '.' + String(date.getUTCMonth() + 1).padStart(2, '0') + '.' + String(date.getUTCDate()).padStart(2, '0');
      pgn = checkedTag(pgn, 'Date', stamp);
    }
  }
  return pgn;
}

/**
 * Fetch recent public standard games from Chess.com's documented PubAPI.
 * Monthly archives are requested sequentially to respect the API's guidance.
 * The caller parses the returned PGN and keeps it in memory only.
 */
export async function fetchChessComGames(username, { max = 100 } = {}) {
  const target = validUsername(username);
  const limit = [20, 50, 100, 200, 300].includes(Number(max)) ? Number(max) : 100;
  const endpoint = API_BASE + '/player/' + encodeURIComponent(target) + '/games/archives';
  let archiveResponse;
  try {
    archiveResponse = await fetch(endpoint, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('Não foi possível acessar a API pública do Chess.com. O navegador pode ter bloqueado a consulta; tente novamente ou importe um PGN.');
  }
  if (archiveResponse.status === 404) throw new Error('Usuário Chess.com não encontrado ou perfil indisponível.');
  if (archiveResponse.status === 429) throw new Error('O Chess.com limitou temporariamente as consultas. Aguarde um pouco antes de tentar novamente.');
  if (!archiveResponse.ok) throw new Error('Falha ao consultar os arquivos públicos do Chess.com (HTTP ' + archiveResponse.status + ').');
  const archiveData = await archiveResponse.json().catch(() => null);
  if (!Array.isArray(archiveData?.archives)) throw new Error('A API do Chess.com não retornou a lista de arquivos esperada.');

  const archives = archiveData.archives.slice(-24).reverse();
  const collected = [];
  for (const archive of archives) {
    let url;
    try { url = new URL(archive); } catch { continue; }
    if (url.hostname !== 'api.chess.com' || !/^\/pub\/player\/[a-zA-Z0-9_-]+\/games\/\d{4}\/\d{2}\/?$/.test(url.pathname)) continue;
    let response;
    try {
      response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    } catch {
      throw new Error('A conexão com o arquivo mensal do Chess.com falhou. Tente novamente ou importe um PGN.');
    }
    if (response.status === 429) throw new Error('O Chess.com limitou temporariamente as consultas. Aguarde um pouco antes de tentar novamente.');
    if (response.status === 404) continue;
    if (!response.ok) throw new Error('Falha ao baixar um arquivo mensal do Chess.com (HTTP ' + response.status + ').');
    const month = await response.json().catch(() => null);
    if (!Array.isArray(month?.games)) continue;
    for (const game of [...month.games].reverse()) {
      if (game.rules && game.rules !== 'chess') continue;
      const pgn = prepareGamePgn(game);
      if (pgn) collected.push(pgn);
      if (collected.length >= limit) break;
    }
    if (collected.length >= limit) break;
  }
  if (!collected.length) throw new Error('Nenhuma partida pública Standard com PGN foi encontrada nos últimos 24 meses disponíveis.');
  return collected.join('\\n\\n');
}
