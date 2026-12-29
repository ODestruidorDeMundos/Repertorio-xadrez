import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { getLocalGameStatus, groupLocalMoveHistory } from '../v6-prototype/local-game.js';

describe('V6.3 — partida presencial 3D', () => {
  it('indica corretamente quem começa e alterna o turno', () => {
    const game = new Chess();
    expect(getLocalGameStatus(game)).toEqual({ kind: 'playing', text: 'Vez das Brancas.' });
    game.move('e4');
    expect(getLocalGameStatus(game)).toEqual({ kind: 'playing', text: 'Vez das Negras.' });
  });

  it('identifica xeque e xeque-mate com o vencedor correto', () => {
    const check = new Chess('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1');
    expect(getLocalGameStatus(check).kind).toBe('check');
    const mate = new Chess('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
    expect(getLocalGameStatus(mate)).toEqual({ kind: 'checkmate', text: 'Xeque-mate! Brancas venceram.' });
  });

  it('identifica empate por afogamento', () => {
    const stalemate = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(stalemate.isDraw()).toBe(true);
    expect(getLocalGameStatus(stalemate).kind).toBe('draw');
  });

  it('agrupa os lances em pares e mantém um lance branco pendente', () => {
    const game = new Chess();
    game.move('e4');
    game.move('e5');
    game.move('Nf3');
    expect(groupLocalMoveHistory(game.history({ verbose: true }))).toEqual([
      { number: 1, white: 'e4', black: 'e5' },
      { number: 2, white: 'Nf3', black: '' }
    ]);
  });
});
