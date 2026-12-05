const fixedPrizes = { 0: 2, 5: 3, 6: 5, 7: 80, 8: 720, 9: 8000 };
const prizeHits = new Set([0, 5, 6, 7, 8, 9, 10]);

function positiveAmount(value, limit = Infinity) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const amount = Number(String(value).replaceAll(',', '').trim());
  return Number.isFinite(amount) && amount > 0 && amount <= limit ? amount : null;
}

export function parseHappy8Prizes(grades) {
  const awards = {};
  let top = null;
  for (const grade of Array.isArray(grades) ? grades : []) {
    const match = /^x10z(10|[0-9])$/i.exec(String(grade?.type || ''));
    if (!match || !prizeHits.has(Number(match[1]))) continue;
    const hits = Number(match[1]);
    const amount = positiveAmount(grade.typemoney, hits === 10 ? 5000000 : Infinity);
    if (amount === null) continue;
    if (hits === 10) top = amount;
    else awards[hits] = amount;
  }
  return { top, awards };
}

export function settleHappy8Plan(rows, draw, issue) {
  const drawn = new Set(draw?.numbers);
  const results = draw ? rows.map(row => {
    const hits = row.filter(number => drawn.has(number)).length;
    const won = prizeHits.has(hits);
    const reported = hits === 10 ? positiveAmount(draw.top, 5000000) : positiveAmount(draw.awards?.[hits]);
    const fixed = hits === 8 && /^20\d{5}$/.test(String(issue)) && Number(issue) < 2025350 ? 800 : fixedPrizes[hits];
    const money = won ? reported ?? fixed ?? null : 0;
    return { hits, won, money, estimated: won && reported === null && fixed !== undefined };
  }) : [];
  const wonCount = results.filter(row => row.won).length;
  const total = results.reduce((sum, row) => sum + (row.money ?? 0), 0);
  const confirmed = results.reduce((sum, row) => sum + (row.estimated ? 0 : row.money ?? 0), 0);
  return {
    results, wonCount, total, confirmed,
    unknown: results.some(row => row.money === null),
    estimated: results.some(row => row.estimated),
    state: !draw ? 'pending' : wonCount ? 'won' : 'lost'
  };
}

export function mergeHappy8Draw(previous, incoming) {
  if (!previous) return incoming;
  const hasAmounts = incoming.top !== null || Object.keys(incoming.awards).length > 0;
  const sameNumbers = incoming.numbers.length === previous.numbers.length &&
    incoming.numbers.every(number => previous.numbers.includes(number));
  if (!hasAmounts && (previous.manual || !sameNumbers &&
      (positiveAmount(previous.top) !== null || Object.keys(previous.awards || {}).length))) return previous;
  if (!sameNumbers) return incoming;
  if (!hasAmounts && previous.awardsConfirmed !== false && (positiveAmount(previous.top) !== null ||
      Object.keys(previous.awards || {}).length)) return previous;
  return {
    ...incoming,
    awards: { ...previous.awards, ...incoming.awards },
    top: incoming.top ?? previous.top ?? null
  };
}
