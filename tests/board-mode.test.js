import { describe, expect, it } from 'vitest';
import { normalizeStudyBoardMode, readStudyBoardMode, writeStudyBoardMode } from '../src/board-mode.js';

describe('preferência visual do tabuleiro', () => {
  it('usa 2D como padrão e aceita somente 3D como alternativa', () => {
    expect(normalizeStudyBoardMode(null)).toBe('2d');
    expect(normalizeStudyBoardMode('2d')).toBe('2d');
    expect(normalizeStudyBoardMode('3d')).toBe('3d');
    expect(normalizeStudyBoardMode('other')).toBe('2d');
  });

  it('persiste e recupera a preferência sem tocar nos dados dos cards', () => {
    const values = new Map();
    const storage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value)
    };
    expect(readStudyBoardMode(storage)).toBe('2d');
    expect(writeStudyBoardMode('3d', storage)).toBe('3d');
    expect(readStudyBoardMode(storage)).toBe('3d');
    expect([...values.keys()]).toEqual(['repertorio-study-board-mode']);
  });

  it('continua em 2D quando o armazenamento não está disponível', () => {
    const storage = { getItem(){ throw new Error('blocked'); }, setItem(){ throw new Error('blocked'); } };
    expect(readStudyBoardMode(storage)).toBe('2d');
    expect(writeStudyBoardMode('3d', storage)).toBe('3d');
  });
});
