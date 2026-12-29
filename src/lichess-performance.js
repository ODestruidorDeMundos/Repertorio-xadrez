function outcomeForPlayer(result) {
  if (result === 'Vitória') return 1;
  if (result === 'Empate') return 0.5;
  if (result === 'Derrota') return 0;
  return null;
}

function openingName(game) {
  const value = String(game?.opening ?? game?.headers?.Opening ?? '').trim();
  if (value) return value;
  const eco = String(game?.headers?.ECO ?? '').trim();
  return eco ? 'Abertura ' + eco : 'Sem classificação';
}

function summarize(items) {
  const known = items.map(item => outcomeForPlayer(item.result)).filter(value => value !== null);
  const wins = known.filter(value => value === 1).length;
  const draws = known.filter(value => value === 0.5).length;
  const losses = known.filter(value => value === 0).length;
  return {
    games: items.length,
    decidedGames: known.length,
    wins,
    draws,
    losses,
    scorePercent: known.length ? Math.round((wins + draws * 0.5) / known.length * 100) : null
  };
}

/** Aggregate only the already-fetched, already-analyzed Lichess games. */
export function buildLichessPerformanceStats(results = []) {
  const applicable = (results ?? []).filter(item =>
    ['covered', 'deviation'].includes(item.status) && item.playerColor && outcomeForPlayer(item.result) !== null
  );
  const overall = summarize(applicable);
  const covered = applicable.filter(item => item.status === 'covered').length;
  const deviations = applicable.filter(item => item.status === 'deviation');
  const ownDeviations = deviations.filter(item => item.deviation?.actor === 'player');
  const deviationPlies = deviations.map(item => Number(item.deviation?.moveNumber)).filter(value => Number.isFinite(value) && value > 0);
  const ownDeviationPlies = ownDeviations.map(item => Number(item.deviation?.moveNumber)).filter(value => Number.isFinite(value) && value > 0);
  const byOpeningMap = new Map();
  for (const game of applicable) {
    const name = openingName(game);
    if (!byOpeningMap.has(name)) byOpeningMap.set(name, []);
    byOpeningMap.get(name).push(game);
  }
  const byOpening = [...byOpeningMap.entries()].map(([name, games]) => ({
    name,
    ...summarize(games),
    covered: games.filter(game => game.status === 'covered').length,
    coveragePercent: Math.round(games.filter(game => game.status === 'covered').length / games.length * 100)
  })).sort((a, b) => (b.scorePercent ?? -1) - (a.scorePercent ?? -1) || b.games - a.games || a.name.localeCompare(b.name));
  const byColor = ['w', 'b'].map(color => ({
    color,
    ...summarize(applicable.filter(game => game.playerColor === color)),
    covered: applicable.filter(game => game.playerColor === color && game.status === 'covered').length
  }));
  const average = values => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 10) / 10 : null;
  return {
    totalGames: (results ?? []).length,
    applicableGames: applicable.length,
    excludedGames: (results ?? []).length - applicable.length,
    ...overall,
    covered,
    coveragePercent: applicable.length ? Math.round(covered / applicable.length * 100) : null,
    deviations: deviations.length,
    playerDeviations: ownDeviations.length,
    averageMovesToFirstDeviation: average(deviationPlies),
    averageMovesToPlayerDeviation: average(ownDeviationPlies),
    byColor,
    byOpening,
    bestOpenings: byOpening.filter(item => item.name !== 'Sem classificação' && item.games >= 2 && item.scorePercent !== null).slice(0, 5),
    worstOpenings: [...byOpening].filter(item => item.name !== 'Sem classificação' && item.games >= 2 && item.scorePercent !== null).sort((a, b) => a.scorePercent - b.scorePercent || b.games - a.games).slice(0, 5)
  };
}
