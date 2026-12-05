// Each draw is an equally likely 20-element subset of 1..80.
const poolSize = 80;
const drawSize = 20;
const ticketSize = 10;
const maxExact = 10;
const maxBatch = 50;
const defaultSmallPrizeWeight = 0;
const defaultAntiPopTrials = 32;
const numbers = Array.from({ length: poolSize }, (_, index) => index + 1);

function choose(n, k) {
  let result = 1n;
  for (let i = 1; i <= k; i++) {
    result = result * BigInt(n - k + i) / BigInt(i);
  }
  return result;
}

// Number of draws containing the specified set, indexed by its size.
const containing = Array.from({ length: drawSize + 1 }, (_, size) =>
  choose(poolSize - size, drawSize - size));
// Two tickets sharing r numbers can win together in C(60+r,r) draws.
const pairWins = Array.from({ length: ticketSize + 1 }, (_, r) =>
  Number(containing[2 * ticketSize - r]));
const extraPairWins = pairWins.slice(1).map((value, r) => value - pairWins[r]);
const completionsAfterPick = Array.from({ length: ticketSize }, (_, step) =>
  Number(choose(poolSize - step - 1, ticketSize - step - 1)));

function normalizeRows(rows, label) {
  if (!Array.isArray(rows)) throw new RangeError(label + '格式无效');
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== ticketSize ||
        new Set(row).size !== ticketSize ||
        row.some(value => !Number.isInteger(value) || value < 1 || value > poolSize)) {
      throw new RangeError(label + '格式无效');
    }
    return [...row];
  });
}

function maskOf(row) {
  return row.reduce((mask, value) => mask | (1n << BigInt(value - 1)), 0n);
}

function distinctRows(rows, label) {
  return [...new Map(normalizeRows(rows, label).map(row => [maskOf(row), row])).values()];
}

export function winningDrawCount(rows) {
  const masks = [...new Set(normalizeRows(rows, '核算号码').map(maskOf))];
  if (masks.length > maxExact) throw new RangeError('精确核算最多支持 10 组不同号码');
  // Inclusion–exclusion. A union larger than 20 cannot fit in any draw.
  function countFrom(start, union) {
    let count = 0n;
    for (let i = start; i < masks.length; i++) {
      const combined = union | masks[i];
      let size = 0;
      for (let bits = combined; bits; bits &= bits - 1n) size++;
      if (size <= drawSize) count += containing[size] - countFrom(i + 1, combined);
    }
    return count;
  }
  return countFrom(0, 0n);
}

function shuffle(values) {
  const copy = values.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function extendOptimal(count, previous, smallPrizeWeight = defaultSmallPrizeWeight) {
  const usage = Array(poolSize + 1).fill(0);
  for (const row of previous) for (const value of row) usage[value]++;
  const unused = shuffle(numbers.filter(value => usage[value] === 0));
  if (smallPrizeWeight === 0 && unused.length >= count * ticketSize) {
    return Array.from({ length: count }, (_, i) => unused.slice(i * ticketSize, (i + 1) * ticketSize));
  }

  const total = previous.length + count;
  if (total > maxExact || usage.some(uses => uses > 2)) return null;
  for (let i = 0; i < previous.length; i++) {
    for (let j = 0; j < i; j++) {
      if (previous[i].filter(value => previous[j].includes(value)).length > 1) return null;
    }
  }

  // With at most one shared number per pair, three winning tickets would need
  // at least 27 balls. The exact overcount is C(total,2) + 60 per shared pair.
  // At least max(0,10*total-80) repeated placements are necessary. Increasing
  // 1-number shared pairs up to C(total,2) raises small/medium prize coverage
  // while keeping pairwise overlap <= 1 (far above pure random on jackpot too).
  const existingShared = usage.filter(uses => uses === 2).length;
  const minShared = Math.max(0, total * ticketSize - poolSize) - existingShared;
  if (minShared < 0) return null;
  const pairs = [];
  for (let right = previous.length; right < total; right++) {
    for (let left = 0; left < right; left++) pairs.push([left, right]);
  }
  if (minShared > pairs.length) return null;
  const shared = minShared + Math.round((pairs.length - minShared) * smallPrizeWeight);

  const privateNumbers = previous.map(row => shuffle(row.filter(value => usage[value] === 1)));
  const additions = Array.from({ length: count }, () => []);
  let selected = 0;
  for (const [left, right] of shuffle(pairs)) {
    if (selected === shared) break;
    const value = left < previous.length ? privateNumbers[left].pop() : unused.pop();
    if (value === undefined) continue;
    if (left >= previous.length) additions[left - previous.length].push(value);
    additions[right - previous.length].push(value);
    selected++;
  }
  if (selected < minShared) return null;
  for (const row of additions) {
    while (row.length < ticketSize) {
      const value = unused.pop();
      if (value === undefined) return null;
      row.push(value);
    }
    if (row.length > ticketSize) return null;
  }
  return additions;
}

// A prefix remains eligible only while at least one unused ticket extends it.
function allCompletionsUsed(members, overlap, step) {
  const required = completionsAfterPick[step];
  if (members.length < required) return false;
  let matching = 0;
  for (const index of members) {
    if (overlap[index] === step && ++matching === required) return true;
  }
  return false;
}

function effectivePairCosts(smallPrizeWeight) {
  const costs = pairWins.slice();
  if (smallPrizeWeight > 0) {
    // Favor 1-number overlap slightly over 0-overlap while keeping r>=2 heavily penalized.
    costs[1] = pairWins[0] - smallPrizeWeight;
  }
  return costs;
}

function lowOverlapCandidate(count, previous, smallPrizeWeight = defaultSmallPrizeWeight) {
  const pairCosts = effectivePairCosts(smallPrizeWeight);
  const extraCosts = pairCosts.slice(1).map((value, r) => value - pairCosts[r]);
  const tickets = [];
  const members = Array.from({ length: poolSize + 1 }, () => []);
  function indexRow(row) {
    for (const value of row) members[value].push(tickets.length);
    tickets.push(row);
  }
  previous.forEach(indexRow);
  let pairLoss = 0;
  for (let next = 0; next < count; next++) {
    const row = [];
    const order = shuffle(numbers);
    const overlap = new Uint8Array(tickets.length);
    const costs = members.map(indices => indices.length * extraCosts[0]);
    pairLoss += tickets.length * pairCosts[0];
    for (let step = 0; step < ticketSize; step++) {
      let bestCost = Infinity;
      let pick;
      for (const value of order) {
        if (costs[value] >= bestCost || allCompletionsUsed(members[value], overlap, step)) continue;
        bestCost = costs[value];
        pick = value;
      }
      if (pick === undefined) throw new Error('已用完所有可选组合');
      row.push(pick);
      pairLoss += bestCost;
      costs[pick] = Infinity;
      for (const index of members[pick]) {
        const before = overlap[index]++;
        if (step + 1 === ticketSize) continue;
        const increase = extraCosts[before + 1] - extraCosts[before];
        for (const value of tickets[index]) costs[value] += increase;
      }
    }
    indexRow(row);
  }
  return { rows: tickets.slice(previous.length), pairLoss };
}

function swapPairDelta(tickets, ticketSets, rowIndex, oldValue, newValue, pairCosts = pairWins) {
  const row = tickets[rowIndex];
  let delta = 0;
  for (let i = 0; i < tickets.length; i++) {
    if (i === rowIndex) continue;
    const other = ticketSets[i];
    const overlap = row.filter(value => other.has(value)).length;
    const nextOverlap = overlap - (other.has(oldValue) ? 1 : 0) +
      (other.has(newValue) ? 1 : 0);
    delta += pairCosts[nextOverlap] - pairCosts[overlap];
  }
  return delta;
}

// Exact change in the covered-draw count when one generated number is replaced.
// Only subsets containing that ticket can change their inclusion–exclusion term.
export function exactSwapDelta(tickets, rowIndex, oldValue, newValue) {
  const otherMasks = [];
  for (let i = 0; i < tickets.length; i++) {
    if (i !== rowIndex) otherMasks.push(maskOf(tickets[i]));
  }
  const rowMask = maskOf(tickets[rowIndex]);
  const oldBit = 1n << BigInt(oldValue - 1);
  const newBit = 1n << BigInt(newValue - 1);
  const unions = new Array(1 << otherMasks.length);
  unions[0] = 0n;
  const sizes = new Uint8Array(unions.length);
  const ticketCounts = new Uint8Array(unions.length);
  let delta = 0n;
  for (let subset = 1; subset < unions.length; subset++) {
    const bit = subset & -subset;
    const index = 31 - Math.clz32(bit);
    const earlier = subset ^ bit;
    unions[subset] = unions[earlier] | otherMasks[index];
    ticketCounts[subset] = ticketCounts[earlier] + 1;
    const combined = unions[subset] | rowMask;
    let size = 0;
    for (let bits = combined; bits; bits &= bits - 1n) size++;
    sizes[subset] = size;
    const keepsOld = (unions[subset] & oldBit) !== 0n;
    const hasNew = (unions[subset] & newBit) !== 0n;
    const sizeChange = (keepsOld ? 0 : -1) + (hasNew ? 0 : 1);
    if (!sizeChange) continue;
    const nextSize = size + sizeChange;
    const current = size <= drawSize ? containing[size] : 0n;
    const next = nextSize <= drawSize ? containing[nextSize] : 0n;
    const sign = ticketCounts[subset] % 2 === 0 ? 1n : -1n;
    delta += sign * (next - current);
  }
  return delta;
}

function improveCandidate(rows, previous, exact, smallPrizeWeight = defaultSmallPrizeWeight) {
  const pairCosts = effectivePairCosts(smallPrizeWeight);
  let current = rows.map(row => [...row]);
  for (let pass = 0; pass < (exact ? 4 : 2); pass++) {
    const tickets = [...previous, ...current];
    const ticketSets = tickets.map(row => new Set(row));
    const offset = previous.length;
    const options = [];
    for (let rowIndex = 0; rowIndex < current.length; rowIndex++) {
      const row = tickets[offset + rowIndex];
      const used = new Set(tickets.filter((_, i) => i !== offset + rowIndex).map(ticket => ticket.join(',')));
      for (const oldValue of row) {
        for (let newValue = 1; newValue <= poolSize; newValue++) {
          if (row.includes(newValue)) continue;
          const pairDelta = swapPairDelta(tickets, ticketSets, offset + rowIndex, oldValue, newValue, pairCosts);
          if (exact && smallPrizeWeight === 0 ? pairDelta > 0 : pairDelta >= 0) continue;
          const next = row.map(value => value === oldValue ? newValue : value).sort((a, b) => a - b);
          if (used.has(next.join(','))) continue;
          options.push({ rowIndex, oldValue, newValue, next, pairDelta });
        }
      }
    }
    if (!options.length) break;
    options.sort((a, b) => a.pairDelta - b.pairDelta);
    const trials = options.slice(0, exact && smallPrizeWeight === 0 ? 32 : 12);
    let best = null;
    let bestScore = 0;
    for (const option of trials) {
      const score = exact && smallPrizeWeight === 0
        ? Number(exactSwapDelta(tickets, offset + option.rowIndex, option.oldValue, option.newValue))
        : -option.pairDelta;
      if (score > bestScore) {
        bestScore = score;
        best = option;
      }
    }
    if (!best) break;
    current[best.rowIndex] = best.next;
  }
  return current;
}

function normalizeRecentDraw(recentDraw) {
  if (!Array.isArray(recentDraw) || !recentDraw.length) return null;
  const set = new Set();
  for (const value of recentDraw) {
    if (Number.isInteger(value) && value >= 1 && value <= poolSize) set.add(value);
  }
  return set.size ? set : null;
}

export function popularityPenalty(row, recentDraw = null) {
  const sorted = [...row].sort((a, b) => a - b);
  const recentSet = recentDraw instanceof Set ? recentDraw : normalizeRecentDraw(recentDraw);
  let penalty = 0;

  // 1. 1..31 birthday-number clustering penalty (expected mean ~3.875 per 10-ball ticket).
  let lowCount = 0;
  const tailCounts = new Uint8Array(10);
  const decadeCounts = new Uint8Array(8);
  let recentHits = 0;
  for (const value of sorted) {
    if (value <= 31) lowCount++;
    tailCounts[value % 10]++;
    decadeCounts[Math.floor((value - 1) / 10)]++;
    if (recentSet && recentSet.has(value)) recentHits++;
  }
  if (lowCount > 4) penalty += (lowCount - 4) * (lowCount - 4) * 12;

  // 2. Consecutive runs (3+ in a row) and excessive adjacent pairs.
  let run = 1;
  let adjPairs = 0;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) {
      run++;
      adjPairs++;
    } else {
      if (run >= 3) penalty += (run - 2) * 18;
      run = 1;
    }
  }
  if (run >= 3) penalty += (run - 2) * 18;
  if (adjPairs >= 3) penalty += (adjPairs - 2) * 8;

  // 3. Same last digit (4+) and same 10-number decade band (5+).
  for (let i = 0; i < 10; i++) {
    if (tailCounts[i] >= 4) penalty += (tailCounts[i] - 3) * 16;
  }
  for (let i = 0; i < 8; i++) {
    if (decadeCounts[i] >= 5) penalty += (decadeCounts[i] - 4) * 14;
  }

  // 4. Arithmetic progressions (step >= 2, length >= 4) such as 05,10,15,20.
  const valueSet = new Set(sorted);
  let maxAp = 2;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const step = sorted[j] - sorted[i];
      if (step < 2) continue;
      let len = 2;
      let next = sorted[j] + step;
      while (next <= poolSize && valueSet.has(next)) {
        len++;
        next += step;
      }
      if (len > maxAp) maxAp = len;
    }
  }
  if (maxAp >= 4) penalty += (maxAp - 3) * 15;

  // 5. Excessive reuse of the latest draw numbers (popular "chasing last draw" bias).
  if (recentHits >= 5) penalty += (recentHits - 4) * 10;

  return penalty;
}

function batchPopularityScore(rows, recentSet) {
  let sum = 0;
  let max = 0;
  for (const row of rows) {
    const score = popularityPenalty(row, recentSet);
    sum += score;
    if (score > max) max = score;
  }
  return sum + max * 0.5;
}

export function evaluateTicketQuality(rows, recentDraw = []) {
  const normalized = normalizeRows(rows, '核算号码');
  if (!normalized.length) {
    return { avgPenalty: 0, maxPenalty: 0, maxLowCount: 0, maxRun: 0, level: 'low', summary: '' };
  }
  const recentSet = normalizeRecentDraw(recentDraw);
  let totalPenalty = 0;
  let maxPenalty = 0;
  let maxLowCount = 0;
  let maxRun = 1;
  for (const row of normalized) {
    const sorted = [...row].sort((a, b) => a - b);
    const score = popularityPenalty(sorted, recentSet);
    totalPenalty += score;
    if (score > maxPenalty) maxPenalty = score;
    let low = 0;
    let run = 1;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i] <= 31) low++;
      if (i > 0) {
        if (sorted[i] === sorted[i - 1] + 1) run++;
        else run = 1;
        if (run > maxRun) maxRun = run;
      }
    }
    if (low > maxLowCount) maxLowCount = low;
  }
  const avgPenalty = Math.round((totalPenalty / normalized.length) * 10) / 10;
  const level = avgPenalty <= 10 && maxPenalty <= 24 ? 'low' : avgPenalty <= 25 ? 'medium' : 'high';
  const summary = level === 'low'
    ? '防撞号优选：撞号风险低（1–31 生日号分散，已避开长连号与规律图形）'
    : level === 'medium'
      ? '防撞号提示：撞号风险中等（含少量连号或低区号偏多，可点「重新优化」重排）'
      : '防撞号提示：撞号风险偏高（存在明显规律号或生日号扎堆，建议重排降低头奖分摊风险）';
  return { avgPenalty, maxPenalty, maxLowCount, maxRun, level, summary };
}

export function generateJackpotRows(count, savedRows = [], options = {}) {
  if (!Number.isInteger(count) || count < 1 || count > maxBatch) throw new RangeError('机选注数应为 1 至 50');
  const smallPrizeWeight = options?.smallPrizeWeight ?? defaultSmallPrizeWeight;
  if (typeof smallPrizeWeight !== 'number' || !Number.isFinite(smallPrizeWeight) ||
      smallPrizeWeight < 0 || smallPrizeWeight > 1) {
    throw new RangeError('中小奖权重应为 0 至 1');
  }
  const antiPopularity = options?.antiPopularity !== false;
  const antiPopTrials = options?.antiPopTrials ?? defaultAntiPopTrials;
  if (!Number.isInteger(antiPopTrials) || antiPopTrials < 1 || antiPopTrials > 128) {
    throw new RangeError('反撞号候选轮数应为 1 至 128');
  }
  const recentSet = normalizeRecentDraw(options?.recentDraw);
  const previous = distinctRows(savedRows, '历史号码');
  let best = extendOptimal(count, previous, smallPrizeWeight);
  if (best) {
    if (antiPopularity && antiPopTrials > 1) {
      let bestPenalty = batchPopularityScore(best, recentSet);
      for (let i = 1; i < antiPopTrials && bestPenalty > 0; i++) {
        const candidate = extendOptimal(count, previous, smallPrizeWeight);
        if (!candidate) break;
        const penalty = batchPopularityScore(candidate, recentSet);
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          best = candidate;
        }
      }
    }
  } else {
    const total = previous.length + count;
    const exact = total <= maxExact && smallPrizeWeight === 0;
    const pairCosts = effectivePairCosts(smallPrizeWeight);
    // Bound tie-break trials on large ledgers. Pair loss bounds the overcount
    // from adding these tickets; it need not equal it if three can win together.
    const trials = exact ? 12 : Math.max(1, Math.min(6, Math.floor(600 / total)));
    const candidates = [];
    for (let i = 0; i < trials; i++) {
      const rows = lowOverlapCandidate(count, previous, smallPrizeWeight).rows;
      const score = exact
        ? Number(winningDrawCount([...previous, ...rows]))
        : -lowOverlapPairLoss([...previous, ...rows], pairCosts);
      const penalty = antiPopularity ? batchPopularityScore(rows, recentSet) : 0;
      candidates.push({ rows, score, penalty });
    }
    candidates.sort((a, b) => (b.score - a.score) || (a.penalty - b.penalty));
    best = candidates[0].rows;
    for (const candidate of candidates.slice(0, exact ? 3 : 2)) {
      const rows = improveCandidate(candidate.rows, previous, total <= maxExact, smallPrizeWeight);
      const score = exact
        ? Number(winningDrawCount([...previous, ...rows]))
        : -lowOverlapPairLoss([...previous, ...rows], pairCosts);
      const penalty = antiPopularity ? batchPopularityScore(rows, recentSet) : 0;
      if (score > candidates[0].score || (score === candidates[0].score && penalty < candidates[0].penalty)) {
        candidates[0] = { rows, score, penalty };
        best = rows;
      }
    }
  }
  return best.map(row => row.sort((a, b) => a - b));
}

function lowOverlapPairLoss(tickets, pairCosts = pairWins) {
  let loss = 0;
  for (let i = 0; i < tickets.length; i++) {
    for (let j = 0; j < i; j++) {
      const overlap = tickets[i].filter(value => tickets[j].includes(value)).length;
      loss += pairCosts[overlap];
    }
  }
  return loss;
}

export function jackpotChanceText(rows, previous = []) {
  if (!rows.length) return '';
  const saved = normalizeRows(previous, '历史号码');
  const picked = normalizeRows(rows, '本次号码');
  const distinctPicked = distinctRows(picked, '本次号码');
  const combined = distinctRows([...saved, ...picked], '本期号码');
  const includeHistory = saved.length > 0 && combined.length <= maxExact;
  let wins;
  if (includeHistory || distinctPicked.length <= maxExact) {
    wins = winningDrawCount(includeHistory ? combined : distinctPicked);
  } else {
    const raw = BigInt(distinctPicked.length) * containing[ticketSize] - BigInt(lowOverlapPairLoss(distinctPicked));
    wins = raw > 0n ? raw : 1n;
  }
  const reciprocal = Math.round(Number(containing[0]) / Number(wins)).toLocaleString('zh-CN');
  const savedMasks = new Set(saved.map(maskOf)).size;
  const scope = includeHistory
    ? '本期已载入记录与本次合计 ' + combined.length + ' 组不同号码'
    : savedMasks
      ? '本次 ' + picked.length + ' 注（本期另有 ' + savedMasks + ' 组未纳入）'
      : '本次 ' + picked.length + ' 注';
  return scope + '，至少一注十中十约为 1 / ' + reciprocal + '。';
}
