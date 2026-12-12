import { describe, expect, it } from 'vitest';
import { normalizeFen, parsePgnCollection } from '../src/pgn.js';

describe('PGN import', () => {
  it('validates a legal main line and creates one card per ply', () => {
    const result = parsePgnCollection('[Event "Test"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *');
    expect(result.errors).toHaveLength(0);
    expect(result.positions).toHaveLength(4);
    expect(result.positions[0].expectedSan).toBe('e4');
    expect(result.positions[2].expectedSan).toBe('Nf3');
  });
  it('rejects illegal SAN rather than silently adding positions', () => {
    const result = parsePgnCollection('[Event "Bad"]\n\n1. e5 *');
    expect(result.positions).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
  });
  it('normalizes FEN to its four position-defining fields', () => {
    expect(normalizeFen('8/8/8/8/8/8/8/K6k w - - 0 1')).toBe('8/8/8/8/8/8/8/K6k w - -');
  });
});
