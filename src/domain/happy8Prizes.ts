/**
 * Happy 8 Pick-10 Prize Settlement, HD Canvas Share Card, Trend & Backtesting.
 */

import {
  generateJackpotRows,
  generateRandomHappy8Rows,
} from "@/domain/happy8Jackpot";
import type { Kl8BetDto, Kl8DrawDto } from "@/lib/ipc";

const FIXED_PRIZES: Record<number, number> = {
  0: 2,
  5: 3,
  6: 5,
  7: 80,
  8: 720,
  9: 8000,
};
const PRIZE_HITS = new Set([0, 5, 6, 7, 8, 9, 10]);

function positiveAmount(value: unknown, limit = Infinity): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const amount = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(amount) && amount > 0 && amount <= limit ? amount : null;
}

export interface Happy8RowSettlement {
  hits: number;
  won: boolean;
  money: number | null;
  estimated: boolean;
}

export interface Happy8PlanSettlement {
  results: Happy8RowSettlement[];
  wonCount: number;
  total: number;
  confirmed: number;
  unknown: boolean;
  estimated: boolean;
  state: "pending" | "won" | "lost";
  label: string;
}

export function settleHappy8Plan(
  rows: readonly (readonly number[])[],
  draw?: Pick<Kl8DrawDto, "numbers" | "top" | "awards"> | null,
  issue?: string | null,
): Happy8PlanSettlement {
  const drawn = new Set(draw?.numbers ?? []);
  const results: Happy8RowSettlement[] = draw
    ? rows.map((row) => {
        const hits = row.filter((n) => drawn.has(n)).length;
        const won = PRIZE_HITS.has(hits);
        const reported =
          hits === 10
            ? positiveAmount(draw.top, 5_000_000)
            : positiveAmount(draw.awards?.[String(hits)]);
        const fixed =
          hits === 8 && issue && /^20\d{5}$/.test(issue) && Number(issue) < 2025350
            ? 800
            : FIXED_PRIZES[hits];
        const money = won ? (reported ?? fixed ?? null) : 0;
        return {
          hits,
          won,
          money,
          estimated: won && reported === null && fixed !== undefined,
        };
      })
    : [];

  const wonCount = results.filter((r) => r.won).length;
  const total = results.reduce((sum, r) => sum + (r.money ?? 0), 0);
  const confirmed = results.reduce(
    (sum, r) => sum + (r.estimated ? 0 : (r.money ?? 0)),
    0,
  );
  const unknown = results.some((r) => r.money === null);
  const estimated = results.some((r) => r.estimated);
  const state: "pending" | "won" | "lost" = !draw
    ? "pending"
    : wonCount > 0
      ? "won"
      : "lost";
  const label = !draw
    ? "待开奖"
    : wonCount > 0
      ? unknown
        ? "中十待定"
        : `中 ${total} 元`
      : "未中奖";

  return {
    results,
    wonCount,
    total,
    confirmed,
    unknown,
    estimated,
    state,
    label,
  };
}

export function formatHappy8ShareText(
  bet: Kl8BetDto,
  settlement: Happy8PlanSettlement,
): string {
  const rows = bet.rows.map((r) => [...r].sort((a, b) => a - b));
  const issue = bet.issue ? `第 ${bet.issue} 期` : "期号待确认";
  return [
    "快乐8 · 选十",
    issue,
    `${rows.length} 注 · 1 倍 · 共 ${2 * rows.length} 元`,
    ...rows.map(
      (row, idx) =>
        `${String(idx + 1).padStart(2, "0")}. ${row.map((n) => String(n).padStart(2, "0")).join(" ")}`,
    ),
    `状态：${settlement.label}`,
    "仅供核对号码，请前往正规福彩网点购买并核对实际出票。",
  ].join("\n");
}

function canvasRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderHappy8SharePng(
  bet: Kl8BetDto,
  settlement: Happy8PlanSettlement,
): Promise<{ blob: Blob; dataUrl: string; fileName: string }> {
  const rows = bet.rows.map((r) => [...r].sort((a, b) => a - b));
  if (!rows.length) throw new Error("没有可分享的选号");

  const width = 1080;
  const cardX = 36;
  const cardY = 36;
  const cardW = 1008;
  const headerH = 224;
  const summaryH = 128;
  const rowsHeadH = 84;
  const rowH = 92;
  const footerH = 148;
  const cardH = headerH + summaryH + rowsHeadH + rows.length * rowH + footerH;
  const height = cardY * 2 + cardH;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持画布生成");

  const write = (
    val: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight = "400",
    align: CanvasTextAlign = "left",
  ) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px "PingFang SC","Microsoft YaHei",sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(val, x, y);
  };

  ctx.fillStyle = "#eceefa";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  canvasRoundRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.clip();

  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + headerH);
  grad.addColorStop(0, "#314c78");
  grad.addColorStop(1, "#5457d6");
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, headerH);

  const issue = bet.issue || "期号待确认";
  write("快乐8 · 选十核对单", cardX + 48, cardY + 88, 38, "#ffffff", "700");
  write(`第 ${issue} 期 · 1 倍`, cardX + 48, cardY + 136, 24, "rgba(255,255,255,0.82)");
  write(`${rows.length} 注`, cardX + cardW - 48, cardY + 96, 38, "#ffffff", "700", "right");
  write(`共 ${rows.length * 2} 元 · ${settlement.label}`, cardX + cardW - 48, cardY + 140, 22, "rgba(255,255,255,0.86)", "600", "right");

  const summaryY = cardY + headerH;
  ctx.fillStyle = "#f9fafc";
  ctx.fillRect(cardX, summaryY, cardW, summaryH);
  const metrics = [
    ["玩法", "选十单式"],
    ["注数", `${rows.length} 注`],
    ["投入", `${rows.length * 2} 元`],
    ["状态", settlement.label],
  ];
  metrics.forEach(([k, v], i) => {
    const x = [84, 330, 570, 790][i];
    write(k, x, summaryY + 46, 19, "#646b7d");
    write(v, x, summaryY + 92, 28, "#16181f", "700");
  });

  const rowsTop = summaryY + summaryH + rowsHeadH;
  write("选号明细", 84, rowsTop - 28, 28, "#16181f", "700");
  rows.forEach((row, idx) => {
    const ry = rowsTop + idx * rowH;
    if (idx % 2 === 1) {
      ctx.fillStyle = "#fafbff";
      ctx.fillRect(cardX, ry, cardW, rowH);
    }
    ctx.fillStyle = "#eeeffc";
    canvasRoundRect(ctx, 84, ry + 24, 62, 44, 12);
    ctx.fill();
    write(String(idx + 1).padStart(2, "0"), 115, ry + 53, 21, "#5457d6", "700", "center");
    row.forEach((num, bIdx) => {
      const cx = 264 + bIdx * 74;
      const cy = ry + 46;
      ctx.fillStyle = "#e05234";
      ctx.beginPath();
      ctx.arc(cx, cy, 26, 0, Math.PI * 2);
      ctx.fill();
      write(String(num).padStart(2, "0"), cx, cy + 8, 22, "#ffffff", "700", "center");
    });
  });

  const footY = rowsTop + rows.length * rowH;
  write("仅供核对号码，最终以实体彩票票面为准 · 理性购彩，量力而行", 84, footY + 72, 20, "#646b7d");
  write("Lottery Lab · 快乐8选号簿", cardX + cardW - 84, footY + 72, 20, "#314c78", "700", "right");
  ctx.restore();

  const dataUrl = canvas.toDataURL("image/png");
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("生成图片失败"))), "image/png"),
  );
  return {
    blob,
    dataUrl,
    fileName: `快乐8-${issue}-${rows.length}注.png`,
  };
}

export interface MonthlyTrendBucket {
  ym: string;
  label: string;
  spent: number;
  returned: number;
}

export function computeHappy8MonthlyTrend(
  bets: readonly Kl8BetDto[],
  draws: Record<string, Kl8DrawDto>,
  months = 6,
): MonthlyTrendBucket[] {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  });
  const [curY, curM] = fmt.format(new Date()).split("-").map(Number);
  const keys: string[] = [];
  let y = curY;
  let m = curM;
  for (let i = 0; i < months; i++) {
    keys.unshift(`${y}-${String(m).padStart(2, "0")}`);
    m--;
    if (m < 1) {
      m = 12;
      y--;
    }
  }
  const map = new Map<string, MonthlyTrendBucket>(
    keys.map((ym) => [ym, { ym, label: `${ym.slice(5)}月`, spent: 0, returned: 0 }]),
  );
  for (const bet of bets) {
    if (!bet.time) continue;
    const ym = fmt.format(new Date(bet.time));
    const bucket = map.get(ym);
    if (!bucket) continue;
    bucket.spent += bet.rows.length * 2;
    const settled = settleHappy8Plan(
      bet.rows,
      bet.issue ? draws[bet.issue] : null,
      bet.issue,
    );
    bucket.returned += settled.total;
  }
  return keys.map((k) => map.get(k)!);
}

// --- Happy 8 Rolling Historical Backtester ----------------------------------

export type Happy8StrategyKey = "coverage_antipop" | "coverage_small" | "pure_random";

export interface Happy8BacktestRanking {
  strategy: Happy8StrategyKey;
  label: string;
  sample_count: number;
  total_spend: number;
  total_return: number;
  return_rate_pct: number;
  any_win_issues: number;
  any_win_rate_pct: number;
  max_hits: number;
  avg_best_hits: number;
}

export function runHappy8Backtest(options: {
  draws: Array<{ issue: string; numbers: number[] }>;
  startIssue: string;
  endIssue: string;
  ticketsPerIssue: number;
}): {
  rankings: Happy8BacktestRanking[];
  sampleCount: number;
  reportMarkdown: string;
} {
  const ticketsCount = Math.max(1, Math.min(20, Math.round(options.ticketsPerIssue || 10)));
  const sorted = [...options.draws]
    .filter((d) => Array.isArray(d.numbers) && d.numbers.length === 20)
    .sort((a, b) => Number(a.issue) - Number(b.issue));

  const inRange = sorted.filter(
    (d) =>
      Number(d.issue) >= Number(options.startIssue) &&
      Number(d.issue) <= Number(options.endIssue),
  );
  if (!inRange.length) {
    throw new Error("所选期号区间内没有可用的快乐8历史开奖数据，请先同步开奖。");
  }

  const strategies: Array<{ key: Happy8StrategyKey; label: string }> = [
    { key: "coverage_antipop", label: "选十组合覆盖 + 防撞号" },
    { key: "coverage_small", label: "均衡单重覆盖（兼顾中小奖）" },
    { key: "pure_random", label: "纯随机机选基线" },
  ];

  const rankings: Happy8BacktestRanking[] = strategies.map(({ key, label }) => {
    let totalSpend = 0;
    let totalReturn = 0;
    let anyWinIssues = 0;
    let maxHits = 0;
    let sumBestHits = 0;

    inRange.forEach((draw, idx) => {
      const prevDrawNums = idx > 0 ? inRange[idx - 1].numbers : [];
      const rows =
        key === "coverage_antipop"
          ? generateJackpotRows(ticketsCount, [], {
              smallPrizeWeight: 0,
              antiPopularity: true,
              antiPopTrials: 12,
              recentDraw: prevDrawNums,
            })
          : key === "coverage_small"
            ? generateJackpotRows(ticketsCount, [], {
                smallPrizeWeight: 1,
                antiPopularity: true,
                antiPopTrials: 8,
                recentDraw: prevDrawNums,
              })
            : generateRandomHappy8Rows(ticketsCount);

      const settled = settleHappy8Plan(
        rows,
        { numbers: draw.numbers, top: 5_000_000, awards: {} },
        draw.issue,
      );
      totalSpend += ticketsCount * 2;
      totalReturn += settled.total;
      if (settled.wonCount > 0) anyWinIssues++;
      const bestIssueHit = settled.results.reduce((m, r) => Math.max(m, r.hits), 0);
      if (bestIssueHit > maxHits) maxHits = bestIssueHit;
      sumBestHits += bestIssueHit;
    });

    const n = inRange.length;
    return {
      strategy: key,
      label,
      sample_count: n,
      total_spend: totalSpend,
      total_return: totalReturn,
      return_rate_pct: totalSpend > 0 ? Math.round((totalReturn / totalSpend) * 1000) / 10 : 0,
      any_win_issues: anyWinIssues,
      any_win_rate_pct: Math.round((anyWinIssues / n) * 1000) / 10,
      max_hits: maxHits,
      avg_best_hits: Math.round((sumBestHits / n) * 100) / 100,
    };
  });

  rankings.sort((a, b) => b.return_rate_pct - a.return_rate_pct || b.any_win_rate_pct - a.any_win_rate_pct);

  const reportMarkdown = [
    `# 快乐8选十回测报告（${options.startIssue} → ${options.endIssue}）`,
    `- 样本期数：${inRange.length} 期 · 每期注数：${ticketsCount} 注（${ticketsCount * 2} 元/期）`,
    ...rankings.map(
      (r) =>
        `- **${r.label}**：累计投入 ${r.total_spend} 元，回测返奖 ${r.total_return} 元（返奖率 ${r.return_rate_pct}%），中奖期占比 ${r.any_win_rate_pct}%，单注最高命中 ${r.max_hits} 个`,
    ),
  ].join("\n");

  return { rankings, sampleCount: inRange.length, reportMarkdown };
}
