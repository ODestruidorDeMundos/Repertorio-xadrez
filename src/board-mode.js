export function normalizeStudyBoardMode(value) {
  return value === '3d' ? '3d' : '2d';
}

export function readStudyBoardMode(storage) {
  try {
    const target = storage ?? globalThis.localStorage;
    return normalizeStudyBoardMode(target?.getItem('repertorio-study-board-mode'));
  } catch {
    return '2d';
  }
}

export function writeStudyBoardMode(value, storage) {
  const mode = normalizeStudyBoardMode(value);
  try {
    const target = storage ?? globalThis.localStorage;
    target?.setItem('repertorio-study-board-mode', mode);
  } catch {
    // A preferência é opcional; o seletor continua funcionando nesta sessão.
  }
  return mode;
}
