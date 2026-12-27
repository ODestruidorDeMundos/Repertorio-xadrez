/** Versioned move-level tombstones: the newest explicit delete/restore event wins. */
export function moveTombstonesFor(position) {
  const result = { ...(position?.moveTombstones ?? {}) };
  for (const uci of position?.deletedMoveUcis ?? []) {
    if (!result[String(uci)]) {
      result[String(uci)] = {
        deletedAt: position?.updatedAt ?? position?.createdAt ?? '1970-01-01T00:00:00.000Z',
        restoredAt: null
      };
    }
  }
  return result;
}

export function mergeMoveTombstones(...positions) {
  const merged = {};
  for (const position of positions) {
    const entries = moveTombstonesFor(position);
    for (const [uci, event] of Object.entries(entries)) {
      const current = merged[uci] ?? { deletedAt: null, restoredAt: null };
      const deletedAt = [current.deletedAt, event?.deletedAt].filter(Boolean).sort().at(-1) ?? null;
      const restoredAt = [current.restoredAt, event?.restoredAt].filter(Boolean).sort().at(-1) ?? null;
      merged[uci] = { deletedAt, restoredAt };
    }
  }
  return merged;
}

export function isMoveDeleted(tombstones, uci) {
  const event = tombstones?.[String(uci)];
  if (!event?.deletedAt) return false;
  return !event.restoredAt || Date.parse(event.deletedAt) >= Date.parse(event.restoredAt);
}

export function activeDeletedMoveUcis(tombstones) {
  return Object.keys(tombstones ?? {}).filter(uci => isMoveDeleted(tombstones, uci));
}

/** A PGN import is an explicit restore event for each move it contains. */
export function restoreImportedMoves(existing, incoming, restoredAt = new Date().toISOString()) {
  const tombstones = mergeMoveTombstones(existing);
  const imported = new Set([
    ...(incoming?.acceptedMoves ?? []).map(move => move?.uci),
    ...(incoming?.lines ?? []).map(line => line?.uci)
  ].filter(Boolean).map(String));
  for (const uci of imported) {
    const event = tombstones[uci];
    if (event?.deletedAt && Date.parse(restoredAt) > Date.parse(event.restoredAt ?? '1970-01-01T00:00:00.000Z')) {
      tombstones[uci] = { ...event, restoredAt };
    }
  }
  return tombstones;
}
