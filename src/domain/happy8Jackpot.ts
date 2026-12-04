/**
 * Happy 8 (快乐8 · 选十) Combinatorial Coverage & Anti-Popularity Engine.
 *
 * Each official draw is an equally likely 20-element subset of 1..80.
 * Optimizes multi-ticket coverage toward the combinatorial ceiling `optimum(n)`
 * while penalizing human-popular patterns (1..31 birthdays, long runs, arithmetic
 * progressions, decade/tail clustering) to protect expected parimutuel jackpot share.
 */

const POOL_SIZE = 80;
const DRAW_SIZE = 20;
const TICKET_SIZE = 10;
const MAX_EXACT = 10;
export const MAX_HAPPY8_BATCH = 50;
const DEFAULT_SMALL_PRIZE_WEIGHT = 0;
const DEFAULT_ANTI_POP_TRIALS = 32;

const NUMBERS = Array.from({ length: POOL_SIZE }, (_, index) => index + 1);

function choose(n: number, k: number): bigint {
  let result = 1n;
  for (let i = 1; i <= k; i++) {
    result = (result * BigInt(n - k + i)) / BigInt(i);
  }
  return result;
}

const CONTAINING = Array.from({ length: DRAW_SIZE + 1 }, (_, size) =>
  choose(POOL_SIZE - size, DRAW_SIZE - size),
);
const PAIR_WINS = Array.from({ length: TICKET_SIZE + 1 }, (_, r) =>
  Number(CONTAINING[2 * TICKET_SIZE - r]),
);
const COMPLETIONS_AFTER_PICK = Array.from({ length: TICKET_SIZE }, (_, step) =>
  Number(choose(POOL_SIZE - step - 1, TICKET_SIZE - step - 1)),
);

function normalizeRows(rows: readonly (readonly number[])[], label: string): number[][] {
  if (!Array.isArray(rows)) throw new RangeError(`${label}格式无效`);
  return rows.map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== TICKET_SIZE ||
      new Set(row).size !== TICKET_SIZE ||
      row.some((v) => !Number.isInteger(v) || v < 1 || v > POOL_SIZE)
    ) {
      throw new RangeError(`${label}格式无效`);
    }
    return [...row];
  });
}

function maskOf(row: readonly number[]): bigint {
  return row.reduce((mask, value) => mask | (1n << BigInt(value - 1)), 0n);
}

function distinctRows(rows: readonly (readonly number[])[], label: string): number[][] {
  return [...new Map(normalizeRows(rows, label).map((row) => [maskOf(row), row])).values()];
}

export function winningDrawCount(rows: readonly (readonly number[])[]): bigint {
  const masks = [...new Set(normalizeRows(rows, "核算号码").map(maskOf))];
  if (masks.length > MAX_EXACT) throw new RangeError("精确核算最多支持 10 组不同号码");

  function countFrom(start: number, union: bigint): bigint {
    let count = 0n;
    for (let i = start; i < masks.length; i++) {
      const combined = union | masks[i];
      let size = 0;
      for (let bits = combined; bits; bits &= bits - 1n) size++;
      if (size <= DRAW_SIZE) count += CONTAINING[size] - countFrom(i + 1, combined);
    }
    return count;
  }
  return countFrom(0, 0n);
}

function shuffle<T>(values: readonly T[]): T[] {
  const copy = values.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function extendOptimal(
  count: number,
  previous: number[][],
  smallPrizeWeight = DEFAULT_SMALL_PRIZE_WEIGHT,
): number[][] | null {
  const usage = Array<number>(POOL_SIZE + 1).fill(0);
  for (const row of previous) for (const value of row) usage[value]++;
  const unused = shuffle(NUMBERS.filter((value) => usage[value] === 0));
  if (smallPrizeWeight === 0 && unused.length >= count * TICKET_SIZE) {
    return Array.from({ length: count }, (_, i) =>
      unused.slice(i * TICKET_SIZE, (i + 1) * TICKET_SIZE),
    );
  }

  const total = previous.length + count;
  if (total > MAX_EXACT || usage.some((uses) => uses > 2)) return null;
  for (let i = 0; i < previous.length; i++) {
    for (let j = 0; j < i; j++) {
      if (previous[i].filter((value) => previous[j].includes(value)).length > 1) return null;
    }
  }

  const existingShared = usage.filter((uses) => uses === 2).length;
  const minShared = Math.max(0, total * TICKET_SIZE - POOL_SIZE) - existingShared;
  if (minShared < 0) return null;
  const pairs: Array<[number, number]> = [];
  for (let right = previous.length; right < total; right++) {
    for (let left = 0; left < right; left++) pairs.push([left, right]);
  }
  if (minShared > pairs.length) return null;
  const shared = minShared + Math.round((pairs.length - minShared) * smallPrizeWeight);

  const privateNumbers = previous.map((row) =>
    shuffle(row.filter((value) => usage[value] === 1)),
  );
  const additions = Array.from({ length: count }, () => [] as number[]);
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
    while (row.length < TICKET_SIZE) {
      const value = unused.pop();
      if (value === undefined) return null;
      row.push(value);
    }
    if (row.length > TICKET_SIZE) return null;
  }
  return additions;
}

function allCompletionsUsed(members: number[], overlap: Uint8Array, step: number): boolean {
  const required = COMPLETIONS_AFTER_PICK[step];
  if (members.length < required) return false;
  let matching = 0;
  for (const index of members) {
    if (overlap[index] === step && ++matching === required) return true;
  }
  return false;
}

function effectivePairCosts(smallPrizeWeight: number): number[] {
  const costs = PAIR_WINS.slice();
  if (smallPrizeWeight > 0) {
    costs[1] = PAIR_WINS[0] - smallPrizeWeight;
  }
  return costs;
}

function lowOverlapCandidate(
  count: number,
  previous: number[][],
  smallPrizeWeight = DEFAULT_SMALL_PRIZE_WEIGHT,
): { rows: number[][]; pairLoss: number } {
  const pairCosts = effectivePairCosts(smallPrizeWeight);
  const extraCosts = pairCosts.slice(1).map((value, r) => value - pairCosts[r]);
  const tickets: number[][] = [];
  const members = Array.from({ length: POOL_SIZE + 1 }, () => [] as number[]);
  function indexRow(row: number[]) {
    for (const value of row) members[value].push(tickets.length);
    tickets.push(row);
  }
  previous.forEach(indexRow);
  let pairLoss = 0;
  for (let next = 0; next < count; next++) {
    const row: number[] = [];
    const order = shuffle(NUMBERS);
    const overlap = new Uint8Array(tickets.length);
    const costs = members.map((indices) => indices.length * extraCosts[0]);
    pairLoss += tickets.length * pairCosts[0];
    for (let step = 0; step < TICKET_SIZE; step++) {
      let bestCost = Infinity;
      let pick: number | undefined;
      for (const value of order) {
        if (costs[value] >= bestCost || allCompletionsUsed(members[value], overlap, step)) {
          continue;
        }
        bestCost = costs[value];
        pick = value;
      }
      if (pick === undefined) throw new Error("已用完所有可选组合");
      row.push(pick);
      pairLoss += bestCost;
      costs[pick] = Infinity;
      for (const index of members[pick]) {
        const before = overlap[index]++;
        if (step + 1 === TICKET_SIZE) continue;
        const increase = extraCosts[before + 1] - extraCosts[before];
        for (const value of tickets[index]) costs[value] += increase;
      }
    }
    indexRow(row);
  }
  return { rows: tickets.slice(previous.length), pairLoss };
}

function swapPairDelta(
  tickets: number[][],
  ticketSets: Array<Set<number>>,
  rowIndex: number,
  oldValue: number,
  newValue: number,
  pairCosts = PAIR_WINS,
): number {
  const row = tickets[rowIndex];
  let delta = 0;
  for (let i = 0; i < tickets.length; i++) {
    if (i === rowIndex) continue;
    const other = ticketSets[i];
    const overlap = row.filter((value) => other.has(value)).length;
    const nextOverlap =
      overlap - (other.has(oldValue) ? 1 : 0) + (other.has(newValue) ? 1 : 0);
    delta += pairCosts[nextOverlap] - pairCosts[overlap];
  }
  return delta;
}

export function exactSwapDelta(
  tickets: number[][],
  rowIndex: number,
  oldValue: number,
  newValue: number,
): bigint {
  const otherMasks: bigint[] = [];
  for (let i = 0; i < tickets.length; i++) {
    if (i !== rowIndex) otherMasks.push(maskOf(tickets[i]));
  }
  const rowMask = maskOf(tickets[rowIndex]);
  const oldBit = 1n << BigInt(oldValue - 1);
  const newBit = 1n << BigInt(newValue - 1);
  const unions = new Array<bigint>(1 << otherMasks.length);
  unions[0] = 0n;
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
    const keepsOld = (unions[subset] & oldBit) !== 0n;
    const hasNew = (unions[subset] & newBit) !== 0n;
    const sizeChange = (keepsOld ? 0 : -1) + (hasNew ? 0 : 1);
    if (!sizeChange) continue;
    const nextSize = size + sizeChange;
    const current = size <= DRAW_SIZE ? CONTAINING[size] : 0n;
    const next = nextSize <= DRAW_SIZE ? CONTAINING[nextSize] : 0n;
    const sign = ticketCounts[subset] % 2 === 0 ? 1n : -1n;
    delta += sign * (next - current);
  }
  return delta;
}

function improveCandidate(
  rows: number[][],
  previous: number[][],
  exact: boolean,
  smallPrizeWeight = DEFAULT_SMALL_PRIZE_WEIGHT,
): number[][] {
  const pairCosts = effectivePairCosts(smallPrizeWeight);
  const current = rows.map((row) => [...row]);
  for (let pass = 0; pass < (exact ? 4 : 2); pass++) {
    const tickets = [...previous, ...current];
    const ticketSets = tickets.map((row) => new Set(row));
    const offset = previous.length;
    const options: Array<{
      rowIndex: number;
      oldValue: number;
      newValue: number;
      next: number[];
      pairDelta: number;
    }> = [];
    for (let rowIndex = 0; rowIndex < current.length; rowIndex++) {
      const row = tickets[offset + rowIndex];
      const used = new Set(
        tickets.filter((_, i) => i !== offset + rowIndex).map((ticket) => ticket.join(",")),
      );
      for (const oldValue of row) {
        for (let newValue = 1; newValue <= POOL_SIZE; newValue++) {
          if (row.includes(newValue)) continue;
          const pairDelta = swapPairDelta(
            tickets,
            ticketSets,
            offset + rowIndex,
            oldValue,
            newValue,
            pairCosts,
          );
          if (exact && smallPrizeWeight === 0 ? pairDelta > 0 : pairDelta >= 0) continue;
          const next = row
            .map((value) => (value === oldValue ? newValue : value))
            .sort((a, b) => a - b);
          if (used.has(next.join(","))) continue;
          options.push({ rowIndex, oldValue, newValue, next, pairDelta });
        }
      }
    }
    if (!options.length) break;
    options.sort((a, b) => a.pairDelta - b.pairDelta);
    const trials = options.slice(0, exact && smallPrizeWeight === 0 ? 32 : 12);
    let best: (typeof options)[number] | null = null;
    let bestScore = 0;
    for (const option of trials) {
      const score =
        exact && smallPrizeWeight === 0
          ? Number(
              exactSwapDelta(
                tickets,
                offset + option.rowIndex,
                option.oldValue,
                option.newValue,
              ),
            )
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

function normalizeRecentDraw(recentDraw?: readonly number[] | null): Set<number> | null {
  if (!Array.isArray(recentDraw) || !recentDraw.length) return null;
  const set = new Set<number>();
  for (const value of recentDraw) {
    if (Number.isInteger(value) && value >= 1 && value <= POOL_SIZE) set.add(value);
  }
  return set.size ? set : null;
}

export function popularityPenalty(
  row: readonly number[],
  recentDraw: readonly number[] | Set<number> | null = null,
): number {
  const sorted = [...row].sort((a, b) => a - b);
  const recentSet =
    recentDraw instanceof Set ? recentDraw : normalizeRecentDraw(recentDraw);
  let penalty = 0;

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

  for (let i = 0; i < 10; i++) {
    if (tailCounts[i] >= 4) penalty += (tailCounts[i] - 3) * 16;
  }
  for (let i = 0; i < 8; i++) {
    if (decadeCounts[i] >= 5) penalty += (decadeCounts[i] - 4) * 14;
  }

  const valueSet = new Set(sorted);
  let maxAp = 2;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const step = sorted[j] - sorted[i];
      if (step < 2) continue;
      let len = 2;
      let next = sorted[j] + step;
      while (next <= POOL_SIZE && valueSet.has(next)) {
        len++;
        next += step;
      }
      if (len > maxAp) maxAp = len;
    }
  }
  if (maxAp >= 4) penalty += (maxAp - 3) * 15;
  if (recentHits >= 5) penalty += (recentHits - 4) * 10;

  return penalty;
}

function batchPopularityScore(rows: number[][], recentSet: Set<number> | null): number {
  let sum = 0;
  let max = 0;
  for (const row of rows) {
    const score = popularityPenalty(row, recentSet);
    sum += score;
    if (score > max) max = score;
  }
  return sum + max * 0.5;
}

export interface TicketQualitySummary {
  avgPenalty: number;
  maxPenalty: number;
  maxLowCount: number;
  maxRun: number;
  level: "low" | "medium" | "high";
  summary: string;
}

export function evaluateTicketQuality(
  rows: readonly (readonly number[])[],
  recentDraw: readonly number[] = [],
): TicketQualitySummary {
  const normalized = normalizeRows(rows, "核算号码");
  if (!normalized.length) {
    return {
      avgPenalty: 0,
      maxPenalty: 0,
      maxLowCount: 0,
      maxRun: 0,
      level: "low",
      summary: "",
    };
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
  const level =
    avgPenalty <= 10 && maxPenalty <= 24
      ? "low"
      : avgPenalty <= 25
        ? "medium"
        : "high";
  const summary =
    level === "low"
      ? "防撞号优选：撞号风险低（1–31 生日号分散，已避开长连号与规律图形）"
      : level === "medium"
        ? "防撞号提示：撞号风险中等（含少量连号或低区号偏多，可点「重新优化」重排）"
        : "防撞号提示：撞号风险偏高（存在规律号或生日号扎堆，建议重排降低分摊风险）";
  return { avgPenalty, maxPenalty, maxLowCount, maxRun, level, summary };
}

function lowOverlapPairLoss(tickets: number[][], pairCosts = PAIR_WINS): number {
  let loss = 0;
  for (let i = 0; i < tickets.length; i++) {
    for (let j = 0; j < i; j++) {
      const overlap = tickets[i].filter((value) => tickets[j].includes(value)).length;
      loss += pairCosts[overlap];
    }
  }
  return loss;
}

export interface GenerateJackpotOptions {
  smallPrizeWeight?: number;
  antiPopularity?: boolean;
  antiPopTrials?: number;
  recentDraw?: readonly number[];
}

export function generateJackpotRows(
  count: number,
  savedRows: readonly (readonly number[])[] = [],
  options: GenerateJackpotOptions = {},
): number[][] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_HAPPY8_BATCH) {
    throw new RangeError("机选注数应为 1 至 50");
  }
  const smallPrizeWeight = options.smallPrizeWeight ?? DEFAULT_SMALL_PRIZE_WEIGHT;
  if (
    typeof smallPrizeWeight !== "number" ||
    !Number.isFinite(smallPrizeWeight) ||
    smallPrizeWeight < 0 ||
    smallPrizeWeight > 1
  ) {
    throw new RangeError("中小奖权重应为 0 至 1");
  }
  const antiPopularity = options.antiPopularity !== false;
  const antiPopTrials = options.antiPopTrials ?? DEFAULT_ANTI_POP_TRIALS;
  const recentSet = normalizeRecentDraw(options.recentDraw);
  const previous = distinctRows(savedRows, "历史号码");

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
    const exact = total <= MAX_EXACT && smallPrizeWeight === 0;
    const pairCosts = effectivePairCosts(smallPrizeWeight);
    const trials = exact ? 12 : Math.max(1, Math.min(6, Math.floor(600 / total)));
    const candidates: Array<{ rows: number[][]; score: number; penalty: number }> = [];
    for (let i = 0; i < trials; i++) {
      const rows = lowOverlapCandidate(count, previous, smallPrizeWeight).rows;
      const score = exact
        ? Number(winningDrawCount([...previous, ...rows]))
        : -lowOverlapPairLoss([...previous, ...rows], pairCosts);
      const penalty = antiPopularity ? batchPopularityScore(rows, recentSet) : 0;
      candidates.push({ rows, score, penalty });
    }
    candidates.sort((a, b) => b.score - a.score || a.penalty - b.penalty);
    best = candidates[0].rows;
    for (const candidate of candidates.slice(0, exact ? 3 : 2)) {
      const rows = improveCandidate(
        candidate.rows,
        previous,
        total <= MAX_EXACT,
        smallPrizeWeight,
      );
      const score = exact
        ? Number(winningDrawCount([...previous, ...rows]))
        : -lowOverlapPairLoss([...previous, ...rows], pairCosts);
      const penalty = antiPopularity ? batchPopularityScore(rows, recentSet) : 0;
      if (
        score > candidates[0].score ||
        (score === candidates[0].score && penalty < candidates[0].penalty)
      ) {
        candidates[0] = { rows, score, penalty };
        best = rows;
      }
    }
  }
  return best.map((row) => row.sort((a, b) => a - b));
}

export function generateRandomHappy8Rows(count: number): number[][] {
  return Array.from({ length: count }, () =>
    shuffle(NUMBERS)
      .slice(0, TICKET_SIZE)
      .sort((a, b) => a - b),
  );
}

export function jackpotChanceText(
  rows: readonly (readonly number[])[],
  previous: readonly (readonly number[])[] = [],
): string {
  if (!rows.length) return "";
  const saved = normalizeRows(previous, "历史号码");
  const picked = normalizeRows(rows, "本次号码");
  const distinctPicked = distinctRows(picked, "本次号码");
  const combined = distinctRows([...saved, ...picked], "本期号码");
  const includeHistory = saved.length > 0 && combined.length <= MAX_EXACT;
  let wins: bigint;
  if (includeHistory || distinctPicked.length <= MAX_EXACT) {
    wins = winningDrawCount(includeHistory ? combined : distinctPicked);
  } else {
    const raw =
      BigInt(distinctPicked.length) * CONTAINING[TICKET_SIZE] -
      BigInt(lowOverlapPairLoss(distinctPicked));
    wins = raw > 0n ? raw : 1n;
  }
  const reciprocal = Math.round(Number(CONTAINING[0]) / Number(wins)).toLocaleString(
    "zh-CN",
  );
  const savedMasks = new Set(saved.map(maskOf)).size;
  const scope = includeHistory
    ? `本期已存记录与本次合计 ${combined.length} 组不同号码`
    : savedMasks
      ? `本次 ${picked.length} 注（本期另有 ${savedMasks} 组未纳入）`
      : `本次 ${picked.length} 注`;
  return `${scope}，至少一注十中十约为 1 / ${reciprocal}。`;
}
