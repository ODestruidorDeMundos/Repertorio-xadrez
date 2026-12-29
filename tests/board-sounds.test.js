import { describe, expect, it } from 'vitest';
import { getBoardSoundKind, readBoardSoundsEnabled, writeBoardSoundsEnabled } from '../src/board-sounds.js';

describe('sons do tabuleiro', () => {
  it('classifica movimento, captura, roque e promoção', () => {
    expect(getBoardSoundKind({ flags: 'n' }, {})).toBe('move');
    expect(getBoardSoundKind({ flags: 'c' }, {})).toBe('capture');
    expect(getBoardSoundKind({ flags: 'k' }, {})).toBe('castle');
    expect(getBoardSoundKind({ flags: '', promotion: 'q' }, {})).toBe('promotion');
  });

  it('prioriza xeque-mate e xeque sobre o tipo do lance', () => {
    expect(getBoardSoundKind({ flags: 'c' }, { isCheckmate: () => true, isCheck: () => true })).toBe('checkmate');
    expect(getBoardSoundKind({ flags: 'c' }, { isCheckmate: () => false, isCheck: () => true })).toBe('check');
  });

  it('mantém o áudio ligado por padrão e persiste a preferência separadamente', () => {
    const values = new Map();
    const storage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value)
    };
    expect(readBoardSoundsEnabled(storage)).toBe(true);
    expect(writeBoardSoundsEnabled(false, storage)).toBe(false);
    expect(readBoardSoundsEnabled(storage)).toBe(false);
    expect(writeBoardSoundsEnabled(true, storage)).toBe(true);
    expect(readBoardSoundsEnabled(storage)).toBe(true);
    expect([...values.keys()]).toEqual(['repertorio-board-sounds-enabled']);
  });

  it('continua funcional quando localStorage está bloqueado', () => {
    const storage = { getItem(){ throw new Error('blocked'); }, setItem(){ throw new Error('blocked'); } };
    expect(readBoardSoundsEnabled(storage)).toBe(true);
    expect(writeBoardSoundsEnabled(false, storage)).toBe(false);
  });
});
