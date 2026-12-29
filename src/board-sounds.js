const STORAGE_KEY = 'repertorio-board-sounds-enabled';

export function readBoardSoundsEnabled(storage) {
  try {
    const target = storage ?? globalThis.localStorage;
    return target?.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function writeBoardSoundsEnabled(enabled, storage) {
  const value = Boolean(enabled);
  try {
    const target = storage ?? globalThis.localStorage;
    target?.setItem(STORAGE_KEY, String(value));
  } catch {
    // Audio is optional; the setting still applies for this session.
  }
  return value;
}

export function getBoardSoundKind(move, game) {
  if (!move) return null;
  if (game?.isCheckmate?.()) return 'checkmate';
  if (game?.isCheck?.()) return 'check';
  if (move.promotion) return 'promotion';
  if (move.flags?.includes('k') || move.flags?.includes('q')) return 'castle';
  if (move.flags?.includes('c') || move.flags?.includes('e')) return 'capture';
  return 'move';
}

let audioContext = null;

function tone(context, frequency, delay, duration, volume = 0.06, type = 'sine') {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const start = context.currentTime + delay;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

const patterns = {
  move: [[520, 0, 0.065, 0.045, 'triangle']],
  capture: [[260, 0, 0.11, 0.10, 'triangle'], [390, 0.035, 0.085, 0.065, 'sine']],
  castle: [[440, 0, 0.07, 0.055, 'triangle'], [590, 0.075, 0.085, 0.055, 'triangle']],
  promotion: [[520, 0, 0.11, 0.065, 'sine'], [690, 0.085, 0.12, 0.075, 'sine'], [880, 0.18, 0.16, 0.08, 'sine']],
  check: [[740, 0, 0.14, 0.085, 'square'], [980, 0.12, 0.18, 0.085, 'square']],
  checkmate: [[660, 0, 0.18, 0.095, 'sine'], [520, 0.18, 0.2, 0.095, 'sine'], [330, 0.4, 0.36, 0.11, 'sine']]
};

export function playBoardSound(move, game, enabled = readBoardSoundsEnabled()) {
  if (!enabled) return false;
  const kind = getBoardSoundKind(move, game);
  const AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!kind || !AudioContextClass) return false;
  try {
    audioContext ??= new AudioContextClass();
    if (audioContext.state === 'suspended') {
      const resumed = audioContext.resume?.();
      if (resumed?.catch) resumed.catch(() => {});
    }
    for (const [frequency, delay, duration, volume, type] of patterns[kind]) {
      tone(audioContext, frequency, delay, duration, volume, type);
    }
    return true;
  } catch {
    return false;
  }
}
