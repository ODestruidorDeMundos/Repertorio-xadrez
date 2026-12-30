function fenKey(value) {
  const fields = String(value ?? '').trim().split(/\s+/);
  return fields.length >= 4 ? fields.slice(0, 4).join(' ') : '';
}

function opposite(color) {
  return color === 'w' ? 'b' : 'w';
}

function outcomeFor(result, color) {
  if (result === '1/2-1/2') return 'draw';
  if (result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (result === '0-1') return color === 'b' ? 'win' : 'loss';
  return 'unknown';
}

function sample(count) {
  if (count < 5) return { level: 'insufficient', label: 'Amostra insuficiente' };
  if (count < 10) return { level: 'low', label: 'Amostra pequena' };
  if (count < 20) return { level: 'limited', label: 'Evidência limitada' };
  return { level: 'descriptive', label: 'Amostra descritiva' };
}

function summarize(games) {
  const completed = games.filter(game => game.outcome !== 'unknown');
  const wins = completed.filter(game => game.outcome === 'win').length;
  const draws = completed.filter(game => game.outcome === 'draw').length;
  const losses = completed.filter(game => game.outcome === 'loss').length;
  return {
    games: games.length, decisiveGames: completed.length, wins, draws, losses,
    scorePercent: completed.length ? Math.round((wins + draws * 0.5) / completed.length * 100) : null
  };
}

function cardReviewState(card, now) {
  const schedule = card.schedule ?? {};
  const dueAt = schedule.dueAt ? Date.parse(schedule.dueAt) : NaN;
  const due = !Number.isFinite(dueAt) || dueAt <= now;
  const lapses = Number(schedule.lapses ?? card.lapses ?? 0);
  const reps = Number(schedule.reps ?? card.reps ?? 0);
  return { due, overdue: Number.isFinite(dueAt) && dueAt < now, lapses, reps, dueAt: Number.isFinite(dueAt) ? new Date(dueAt).toISOString() : null };
}

/**
 * Cross-reference a scouted opponent's games with active repertoire positions.
 * A match is counted when the opponent's move leads to a position where the
 * repertoire owner is expected to play. All calculations are read-only.
 */
export function buildOpponentPreparation(games = [], repertoires = [], positions = [], username = '', { now = Date.now(), repertoireIds = null } = {}) {
  const target = String(username ?? '').trim().toLocaleLowerCase();
  if (!target) throw new Error('Informe o username do adversário.');
  const active = (repertoires ?? []).filter(rep => !rep.archived);
  const selected = repertoireIds ? new Set(repertoireIds.map(String)) : null;
  const eligible = active.filter(rep => (!selected || selected.has(String(rep.id))) && ['w', 'b', 'both'].includes(rep.color));
  const byFen = new Map();
  for (const position of positions ?? []) {
    const rep = eligible.find(item => String(item.id) === String(position.repertoireId));
    if (!rep) continue;
    const key = fenKey(position.fen ?? position.positionKey);
    if (!key) continue;
    if (!byFen.has(key)) byFen.set(key, []);
    byFen.get(key).push({ position, repertoire: rep });
  }

  const matches = new Map();
  const seenGames = new Set();
  for (const game of games ?? []) {
    const headers = game.headers ?? {};
    const white = String(headers.White ?? '').trim().toLocaleLowerCase();
    const black = String(headers.Black ?? '').trim().toLocaleLowerCase();
    const opponentColor = white === target ? 'w' : black === target ? 'b' : null;
    if (!opponentColor) continue;
    const ourColor = opposite(opponentColor);
    const moves = game.moves ?? [];
    for (let index = 0; index < moves.length; index++) {
      const move = moves[index];
      if (move.color !== opponentColor) continue;
      const candidates = byFen.get(fenKey(move.after)) ?? [];
      for (const { position, repertoire } of candidates) {
        if (repertoire.color !== 'both' && repertoire.color !== ourColor) continue;
        const key = String(repertoire.id) + '|' + String(position.id);
        if (!matches.has(key)) matches.set(key, { repertoire, position, games: [], moveCounts: new Map(), cards: position.moveCards ?? [] });
        const bucket = matches.get(key);
        const gameKey = game.id ?? game.url ?? (String(game.date ?? '') + '|' + String(headers.White) + '|' + String(headers.Black) + '|' + index);
        if (bucket.games.some(item => item.gameKey === gameKey)) continue;
        const record = {
          gameKey, url: game.url ?? null, date: game.date ?? null,
          opening: game.opening ?? 'Abertura não identificada',
          opponentMove: move.san, opponentUci: move.uci,
          outcome: outcomeFor(game.result ?? headers.Result ?? '*', opponentColor)
        };
        bucket.games.push(record);
        const moveKey = move.uci ?? move.san;
        if (!bucket.moveCounts.has(moveKey)) bucket.moveCounts.set(moveKey, { uci: move.uci, san: move.san, games: 0, records: [] });
        const moveStat = bucket.moveCounts.get(moveKey);
        moveStat.games++;
        moveStat.records.push(record);
        seenGames.add(gameKey);
      }
    }
  }

  const findings = [...matches.values()].map(bucket => {
    const records = bucket.games;
    const moves = [...bucket.moveCounts.values()].map(item => ({
      uci: item.uci, san: item.san, games: item.games,
      frequency: records.length ? Math.round(item.games / records.length * 100) : 0,
      ...summarize(item.records), sample: sample(item.games),
      recentDate: item.records.map(record => record.date).filter(Boolean).sort().at(-1) ?? null,
      links: item.records.filter(record => record.url).slice(0, 5).map(record => record.url)
    })).sort((a, b) => b.games - a.games || a.san.localeCompare(b.san));
    const cards = (bucket.cards ?? []).map(card => ({
      cardId: card.cardId ?? card.id ?? null,
      san: card.san ?? card.expectedSan ?? '',
      uci: card.uci ?? card.moveUci ?? '',
      ...cardReviewState(card, now)
    }));
    const dueCards = cards.filter(card => card.due).sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.lapses - a.lapses || a.reps - b.reps);
    const summary = summarize(records);
    return {
      repertoireId: bucket.repertoire.id,
      repertoireName: bucket.repertoire.name,
      repertoireColor: bucket.repertoire.color,
      positionId: bucket.position.id,
      fen: bucket.position.fen ?? bucket.position.positionKey,
      line: bucket.position.opening ?? bucket.position.openingName ?? bucket.repertoire.opening ?? '',
      games: records.length,
      ...summary,
      sample: sample(records.length),
      moves,
      cards,
      dueCards: dueCards.length,
      recommendedCards: dueCards.slice(0, 8),
      overdueCards: dueCards.filter(card => card.overdue).length,
      lapses: cards.reduce((total, card) => total + card.lapses, 0),
      recentGames: records.slice().sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).slice(0, 5)
    };
  }).sort((a, b) => b.overdueCards - a.overdueCards || b.dueCards - a.dueCards || b.lapses - a.lapses || b.games - a.games || a.repertoireName.localeCompare(b.repertoireName));

  const repertoireIdsMatched = [...new Set(findings.map(item => item.repertoireId))];
  const totalMatches = findings.reduce((total, item) => total + item.games, 0);
  return {
    username: String(username).trim(),
    gamesWithMatches: seenGames.size,
    matchedOccurrences: totalMatches,
    findings,
    repertoireIdsMatched,
    sample: sample(totalMatches),
    limitations: 'Só são contadas posições exatas alcançadas por lances do adversário e presentes nos repertórios ativos da cor correspondente. Ausência de correspondência não significa que o adversário desconheça a linha.'
  };
}
