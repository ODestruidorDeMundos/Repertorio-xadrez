const DAY = 86_400_000;

function validDate(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value ?? NaN);
  return Number.isFinite(date.getTime()) ? date : null;
}

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

export function buildPerformanceStats(positions = [], reviews = [], { now = new Date(), days = 30 } = {}) {
  const current = validDate(now) ?? new Date();
  const currentDay = dayKey(current);
  const positionIds = new Set(positions.map(position => position.id));
  const history = reviews
    .filter(review => positionIds.has(review.positionId))
    .map(review => ({ ...review, date: validDate(review.reviewedAt) }))
    .filter(review => review.date)
    .sort((a, b) => a.date - b.date);

  const ratings = { again: 0, hard: 0, good: 0, easy: 0 };
  for (const review of history) {
    if (review.rating === 1) ratings.again += 1;
    else if (review.rating === 2) ratings.hard += 1;
    else if (review.rating === 3) ratings.good += 1;
    else if (review.rating === 4) ratings.easy += 1;
  }

  const successful = ratings.hard + ratings.good + ratings.easy;
  const recognized = successful + ratings.again;
  const start = new Date(current);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - Math.max(1, days - 1));
  const daily = Array.from({ length: Math.max(1, days) }, (_, index) => {
    const date = new Date(start.getTime() + index * DAY);
    return { date: dayKey(date), count: 0 };
  });
  const dailyByDate = new Map(daily.map(item => [item.date, item]));
  for (const review of history) {
    const bucket = dailyByDate.get(dayKey(review.date));
    if (bucket) bucket.count += 1;
  }

  const upcoming = { overdue: 0, next7Days: 0, days8to30: 0, later: 0, unscheduled: 0 };
  for (const position of positions) {
    const due = validDate(position.schedule?.dueAt);
    if (!due) { upcoming.unscheduled += 1; continue; }
    const delta = due.getTime() - current.getTime();
    if (delta <= 0) upcoming.overdue += 1;
    else if (delta <= 7 * DAY) upcoming.next7Days += 1;
    else if (delta <= 30 * DAY) upcoming.days8to30 += 1;
    else upcoming.later += 1;
  }

  const byOpening = new Map();
  for (const position of positions) {
    const name = position.opening || 'Sem abertura identificada';
    if (!byOpening.has(name)) byOpening.set(name, { name, positions: 0, reviews: 0, lapses: 0 });
    const group = byOpening.get(name);
    group.positions += 1;
    group.reviews += Number(position.reps) || 0;
    group.lapses += Number(position.lapses) || 0;
  }

  const hardestPositions = [...positions]
    .filter(position => Number(position.lapses) > 0)
    .sort((a, b) => (Number(b.lapses) || 0) - (Number(a.lapses) || 0) || (Number(b.reps) || 0) - (Number(a.reps) || 0))
    .slice(0, 5)
    .map(position => ({
      id: position.id,
      opening: position.opening || 'Abertura não identificada',
      ply: position.ply,
      moveSan: position.moveSan ?? position.expectedSan ?? '',
      lapses: Number(position.lapses) || 0,
      reviews: Number(position.reps) || 0
    }));

  return {
    totalPositions: positions.length,
    reviewedPositions: positions.filter(position => Number(position.reps) > 0).length,
    newPositions: positions.filter(position => !(Number(position.reps) > 0)).length,
    totalReviews: history.length,
    successfulReviews: successful,
    againReviews: ratings.again,
    recallRate: recognized ? successful / recognized : null,
    ratings,
    daily,
    upcoming,
    byOpening: [...byOpening.values()].sort((a, b) => b.lapses - a.lapses || b.reviews - a.reviews).slice(0, 6),
    hardestPositions,
    periodStart: daily[0]?.date ?? currentDay,
    periodEnd: currentDay
  };
}
