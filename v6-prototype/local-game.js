export function getLocalGameStatus(game) {
  if (!game) return { kind: 'idle', text: 'Inicie uma partida para jogar com as regras do xadrez.' };

  const sideToMove = game.turn() === 'w' ? 'Brancas' : 'Negras';
  if (game.isCheckmate()) {
    const winner = game.turn() === 'w' ? 'Negras' : 'Brancas';
    return { kind: 'checkmate', text: 'Xeque-mate! ' + winner + ' venceram.' };
  }
  if (game.isDraw()) {
    return { kind: 'draw', text: 'Partida empatada. Você pode iniciar outra ou revisar os lances.' };
  }
  if (game.isCheck()) {
    return { kind: 'check', text: 'Xeque! Vez das ' + sideToMove + '.' };
  }
  return { kind: 'playing', text: 'Vez das ' + sideToMove + '.' };
}

export function groupLocalMoveHistory(moves) {
  const history = moves ?? [];
  const rows = [];
  for (let i = 0; i < history.length; i += 2) {
    rows.push({
      number: Math.floor(i / 2) + 1,
      white: typeof history[i] === 'string' ? history[i] : history[i]?.san ?? '',
      black: typeof history[i + 1] === 'string' ? history[i + 1] : history[i + 1]?.san ?? ''
    });
  }
  return rows;
}
