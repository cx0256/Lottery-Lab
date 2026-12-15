import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Clock3,
  Edit3,
  HelpCircle,
  History,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { RecommendationPanel } from "@/components/RecommendationPanel";
import { LotteryBall } from "@/components/ui/Ball";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/useToast";
import {
  evaluateTicketQuality,
  generateJackpotRows,
  jackpotChanceText,
  MAX_HAPPY8_BATCH,
} from "@/domain/happy8Jackpot";
import {
  kl8CurrentSales,
  kl8GetLedger,
  kl8SaveBet,
  kl8SyncDraws,
} from "@/lib/ipc";
import { formatError } from "@/lib/errors";
import { useKl8AutoSync } from "@/lib/kl8AutoSync";
import { formatCountdown, parseFlexibleDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type DigitalGame = "kl8" | "ssq" | "dlt";

const BUDGET_STORAGE_KEY = "lottery-lab.kl8-monthly-budget.v1";
const DRAFT_STORAGE_KEY = "lottery-lab.kl8-draft.v1";
const HAPPY8_POOL = Array.from({ length: 80 }, (_, idx) => idx + 1);
const COUNT_OPTIONS = Array.from({ length: 10 }, (_, idx) => idx + 1);

function loadMonthlyBudget(): number {
  try {
    const val = Number(window.localStorage.getItem(BUDGET_STORAGE_KEY));
    return Number.isFinite(val) && val >= 20 && val <= 10000
      ? Math.round(val)
      : 100;
  } catch {
    return 100;
  }
}

function restoreDraftRows(): number[][] {
  try {
    const raw = JSON.parse(
      window.localStorage.getItem(DRAFT_STORAGE_KEY) ?? "null",
    );
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > MAX_HAPPY8_BATCH
    ) {
      return [];
    }
    const valid = raw.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 10 &&
        new Set(row).size === 10 &&
        row.every((n) => Number.isInteger(n) && n >= 1 && n <= 80),
    );
    return valid
      ? (raw as number[][]).map((row) => [...row].sort((a, b) => a - b))
      : [];
  } catch {
    return [];
  }
}

function persistDraftRows(rows: number[][]): void {
  try {
    if (rows.length > 0) {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rows));
    } else {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function parseGameParam(raw: string | null): DigitalGame {
  if (raw === "ssq" || raw === "dlt") return raw;
  return "kl8";
}

export function Happy8Page(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeGame = parseGameParam(searchParams.get("game"));

  const switchGame = (next: DigitalGame) => {
    setSearchParams(next === "kl8" ? {} : { game: next }, { replace: true });
  };

  return (
    <div className="space-y-3.5">
      {/* 顶部分段切换器：统一快乐8、双色球、大乐透入口 */}
      <div
        className="grid grid-cols-3 gap-1 rounded-2xl border border-border bg-card p-1 shadow-card"
        role="tablist"
        aria-label="彩种切换"
      >
        {(
          [
            ["kl8", "快乐8", "选十"],
            ["ssq", "双色球", "6+1"],
            ["dlt", "大乐透", "5+2"],
          ] as const
        ).map(([key, label, sub]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeGame === key}
            onClick={() => switchGame(key)}
            className={cn(
              "flex min-h-[46px] flex-col items-center justify-center rounded-xl px-2 py-1 leading-tight transition",
              activeGame === key
                ? "bg-gradient-to-br from-brand to-brand-strong text-white shadow-brand"
                : "text-muted-foreground hover:bg-secondary",
            )}
          >
            <span className="text-[13px] font-bold">{label}</span>
            <span
              className={cn(
                "mt-0.5 text-[10px] font-medium",
                activeGame === key ? "text-white/80" : "text-muted-foreground/80",
              )}
            >
              {sub}
            </span>
          </button>
        ))}
      </div>

      {activeGame === "kl8" ? (
        <Happy8Workbench />
      ) : (
        <RecommendationPanel lotteryType={activeGame} />
      )}
    </div>
  );
}

function Happy8Workbench(): JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [draftRows, setDraftRows] = useState<number[][]>(() => restoreDraftRows());
  const [strategyWeight, setStrategyWeight] = useState<0 | 1>(0);
  const [selectedCount, setSelectedCount] = useState<number>(() =>
    Math.min(10, Math.max(1, draftRows.length || 1)),
  );
  const [recentOpen, setRecentOpen] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<string>("--:--:--");
  const [monthlyBudget, setMonthlyBudget] = useState<number>(() => loadMonthlyBudget());
  const [budgetModalOpen, setBudgetModalOpen] = useState<boolean>(false);
  const [budgetInput, setBudgetInput] = useState<string>(() => String(loadMonthlyBudget()));
  const [rulesModalOpen, setRulesModalOpen] = useState<boolean>(false);
  const [editingRowIndex, setEditingRowIndex] = useState<number | null>(null);
  const [editingNumbers, setEditingNumbers] = useState<number[]>([]);
  const { showToast } = useToast();

  useEffect(() => {
    persistDraftRows(draftRows);
  }, [draftRows]);

  const salesQuery = useQuery({
    queryKey: ["kl8", "sales"],
    queryFn: kl8CurrentSales,
    staleTime: 45_000,
    retry: 0,
  });

  const ledgerQuery = useQuery({
    queryKey: ["kl8", "ledger"],
    queryFn: kl8GetLedger,
    staleTime: 15_000,
    retry: 0,
  });

  const kl8AutoSyncing = useKl8AutoSync(
    ledgerQuery.data?.bets ?? [],
    ledgerQuery.data?.draws ?? {},
    { ensureHistory: true },
  );

  useEffect(() => {
    const targetMs = parseFlexibleDateTime(salesQuery.data?.sale_end_time);
    const tick = () => setCountdown(formatCountdown(targetMs));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [salesQuery.data?.sale_end_time]);

  const refreshMutation = useMutation({
    mutationFn: async () => {
      const [syncResult, salesResult] = await Promise.allSettled([
        kl8SyncDraws(120),
        salesQuery.refetch(),
      ]);
      await queryClient.invalidateQueries({ queryKey: ["kl8"] });
      const failures: string[] = [];
      if (syncResult.status === "rejected") {
        failures.push(`开奖同步失败：${formatError(syncResult.reason)}`);
      }
      if (salesResult.status === "rejected") {
        failures.push(`销售期号刷新失败：${formatError(salesResult.reason)}`);
      }
      return failures;
    },
    onSuccess: (failures) => {
      if (failures.length > 0) {
        showToast(failures.join("；"), "error");
      } else {
        showToast("已刷新销售期号和最近开奖", "success");
      }
    },
    onError: (err) => showToast(formatError(err), "error"),
  });

  const currentIssue = salesQuery.data?.issue ?? null;

  const recentDraws = useMemo(() => {
    const map = ledgerQuery.data?.draws ?? {};
    return Object.values(map)
      .sort((a, b) => Number(b.issue) - Number(a.issue))
      .slice(0, 5);
  }, [ledgerQuery.data?.draws]);

  const latestDrawNumbers = useMemo(
    () => recentDraws[0]?.numbers ?? [],
    [recentDraws],
  );

  const sameIssueSavedRows = useMemo(() => {
    if (!currentIssue) return [];
    return (ledgerQuery.data?.bets ?? [])
      .filter((b) => b.issue === currentIssue)
      .flatMap((b) => b.rows);
  }, [ledgerQuery.data?.bets, currentIssue]);

  const currentMonthSpent = useMemo(() => {
    const ymFmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
    });
    const curYm = ymFmt.format(new Date());
    return (ledgerQuery.data?.bets ?? []).reduce((sum, b) => {
      if (!b.time) return sum;
      return ymFmt.format(new Date(b.time)) === curYm
        ? sum + b.rows.length * 2
        : sum;
    }, 0);
  }, [ledgerQuery.data?.bets]);

  const appendBatch = (count: number) => {
    if (!Number.isInteger(count) || count < 1 || count > 10) {
      showToast("请选择 1 至 10 注");
      return;
    }
    const room = MAX_HAPPY8_BATCH - draftRows.length;
    if (count > room) {
      showToast(`单次待保存方案最多累计 ${MAX_HAPPY8_BATCH} 注，请先保存后再继续机选`);
      return;
    }
    try {
      const additions = generateJackpotRows(
        count,
        [...sameIssueSavedRows, ...draftRows],
        {
          smallPrizeWeight: strategyWeight,
          antiPopularity: true,
          recentDraw: latestDrawNumbers,
        },
      );
      const nextRows = [...draftRows, ...additions];
      setDraftRows(nextRows);

      if (!currentIssue) {
        showToast("号码已生成，联网后自动匹配销售期号；可稍后重新优化");
      } else if (currentMonthSpent + 2 * nextRows.length > monthlyBudget) {
        showToast(`本月累计将超出预算（${monthlyBudget} 元），请理性控制投入`);
      } else if (2 * nextRows.length > 20) {
        showToast(`本次方案已达 ${2 * nextRows.length} 元，请注意理性控制投入`);
      }
    } catch (err) {
      showToast(`生成失败：${formatError(err)}`, "error");
    }
  };

  const reoptimizeDraft = (weight = strategyWeight) => {
    if (draftRows.length < 2) return;
    try {
      const rows = generateJackpotRows(draftRows.length, sameIssueSavedRows, {
        smallPrizeWeight: weight,
        antiPopularity: true,
        recentDraw: latestDrawNumbers,
      });
      setDraftRows(rows);
      showToast("已按当前已载入记录与防撞号策略重新优化", "success");
    } catch (err) {
      showToast(`重新优化失败：${formatError(err)}`, "error");
    }
  };

  const chanceSummary = useMemo(
    () => (draftRows.length ? jackpotChanceText(draftRows, sameIssueSavedRows) : ""),
    [draftRows, sameIssueSavedRows],
  );

  const qualitySummary = useMemo(
    () => (draftRows.length ? evaluateTicketQuality(draftRows, latestDrawNumbers) : null),
    [draftRows, latestDrawNumbers],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!draftRows.length) throw new Error("请先生成至少 1 注号码");
      return kl8SaveBet({
        id: makeUuid(),
        issue: currentIssue,
        draft: !currentIssue,
        rows: draftRows,
        time: Date.now(),
      });
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      setDraftRows([]);
      persistDraftRows([]);
      navigate(`/records?open=happy8:${encodeURIComponent(saved.id)}&share=1`);
    },
    onError: (err) => showToast(`保存失败：${formatError(err)}`, "error"),
  });

  const openManualEdit = (index: number) => {
    const target = draftRows[index];
    if (!target) return;
    setEditingRowIndex(index);
    setEditingNumbers([...target].sort((a, b) => a - b));
  };

  const toggleEditBall = (num: number) => {
    setEditingNumbers((prev) => {
      if (prev.includes(num)) {
        return prev.filter((item) => item !== num);
      }
      if (prev.length >= 10) {
        showToast("每注选十固定为 10 个号码，请先取消一个");
        return prev;
      }
      return [...prev, num].sort((a, b) => a - b);
    });
  };

  const draftCost = draftRows.length * 2;
  const projectedSpent = currentMonthSpent + draftCost;
  const overBudget = projectedSpent > monthlyBudget;
  const budgetWarn = overBudget || draftCost > 20;

  const latestDraw = recentDraws[0] ?? null;
  const olderDraws = recentDraws.slice(1);
  const budgetPct = Math.min(100, Math.round((projectedSpent / monthlyBudget) * 100));

  return (
    <div className="space-y-3.5 pb-32 md:pb-24">
      {/* 开奖大厅：最新开奖号码 + 当前销售期倒计时 */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-soft text-brand">
              <Ticket className="h-4 w-4" aria-hidden />
            </span>
            <div className="leading-tight">
              <h2 className="text-[15px] font-bold tracking-tight">快乐8 · 开奖大厅</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                选十玩法 · 每日 21:30 开奖
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending || kl8AutoSyncing}
            aria-label="刷新销售期号和最近开奖"
            className="grid h-9 w-9 place-items-center rounded-xl border border-border bg-background text-foreground transition active:bg-secondary disabled:opacity-50"
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                (refreshMutation.isPending || kl8AutoSyncing) && "animate-spin",
              )}
              aria-hidden
            />
          </button>
        </div>

        <div className="space-y-3.5 px-4 py-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                {latestDraw ? (
                  <>
                    第 <span className="font-mono text-brand">{latestDraw.issue}</span> 期开奖
                  </>
                ) : (
                  "最新开奖号码"
                )}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {latestDraw
                  ? latestDraw.date
                  : ledgerQuery.isLoading
                    ? "读取中…"
                    : "暂无本地开奖缓存"}
              </span>
            </div>
            {latestDraw ? (
              <div className="mt-2.5 grid grid-cols-10 gap-1.5">
                {latestDraw.numbers.map((num) => (
                  <LotteryBall
                    key={num}
                    value={num}
                    tone="red"
                    size="sm"
                    className="aspect-square h-auto w-full text-[11px]"
                  />
                ))}
              </div>
            ) : (
              <div className="mt-2.5 grid grid-cols-10 gap-1.5" aria-hidden>
                {Array.from({ length: 20 }, (_, idx) => (
                  <span
                    key={idx}
                    className="aspect-square w-full rounded-full border border-dashed border-border bg-muted/60"
                  />
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl bg-brand-soft px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">当前销售期</div>
              <div className="mt-0.5 font-mono text-[15px] font-bold text-foreground">
                {currentIssue
                  ? `${currentIssue} 期`
                  : salesQuery.isLoading
                    ? "正在获取…"
                    : "期号暂未取得"}
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {salesQuery.data?.sale_end_time
                  ? `截止 ${salesQuery.data.sale_end_time.slice(11, 16)} · 官方期号`
                  : "点右上角刷新可重试，仍可先生成号码"}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock3 className="h-3 w-3" aria-hidden />
                距截止
              </div>
              {countdown === "00:00:00" && currentIssue ? (
                <div className="mt-1 text-xs font-bold text-amber-600">
                  已停售 · 等待新期号
                </div>
              ) : (
                <div className="mt-1 font-mono text-[20px] font-extrabold leading-none tabular-nums text-brand">
                  {countdown}
                </div>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setRecentOpen((v) => !v)}
          aria-expanded={recentOpen}
          className="flex w-full items-center justify-between border-t border-border/70 px-4 py-2.5 text-xs font-semibold text-brand active:bg-secondary/60"
        >
          <span className="inline-flex items-center gap-1.5">
            <History className="h-3.5 w-3.5" aria-hidden />
            往期开奖
          </span>
          <span className="inline-flex items-center gap-0.5 text-muted-foreground">
            {recentOpen ? "收起" : "查看"}
            {recentOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            )}
          </span>
        </button>

        {recentOpen && (
          <div className="space-y-3 border-t border-border/70 bg-muted/30 px-4 py-3">
            {olderDraws.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {latestDraw
                  ? "暂无更多往期开奖缓存，点右上角刷新可拉取。"
                  : "开奖数据暂未取得，点右上角刷新可重试。"}
              </p>
            ) : (
              olderDraws.slice(0, 4).map((d) => (
                <div key={d.issue} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-foreground">
                      {d.issue} 期
                    </span>
                    <span className="font-mono text-muted-foreground">{d.date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.numbers.map((num) => (
                      <LotteryBall key={num} value={num} tone="red" size="xs" />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* 机选号码控制台 */}
      <section
        id="machineControls"
        className="space-y-3.5 rounded-2xl border border-border bg-card p-4 shadow-card"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-soft text-brand">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <div className="leading-tight">
              <h2 className="text-[15px] font-bold tracking-tight">机选号码</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                优选低撞号组合，自动避开规律图形
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setDraftRows([]);
              persistDraftRows([]);
            }}
            disabled={draftRows.length === 0 || saveMutation.isPending}
            className="min-h-[32px] shrink-0 rounded-lg px-2.5 text-xs font-semibold text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            清空
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const nextWeight: 0 | 1 = strategyWeight === 0 ? 1 : 0;
              setStrategyWeight(nextWeight);
              if (draftRows.length >= 2) {
                reoptimizeDraft(nextWeight);
              }
            }}
            className={cn(
              "inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 text-[11.5px] font-semibold transition",
              strategyWeight === 1
                ? "border-brand bg-brand-soft text-brand"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <Sparkles className="h-3 w-3" aria-hidden />
            {strategyWeight === 0 ? "防撞号优先" : "兼顾小奖"}
          </button>

          {draftRows.length >= 2 && (
            <button
              type="button"
              onClick={() => reoptimizeDraft()}
              disabled={saveMutation.isPending}
              className="min-h-[32px] rounded-full border border-border bg-background px-3 text-[11.5px] font-semibold text-foreground transition hover:bg-secondary disabled:opacity-50"
            >
              重新优化
            </button>
          )}

          <span className="ml-auto hidden text-[11px] leading-snug text-muted-foreground sm:block">
            同一期至少一注十中十 · 分散生日号
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2.5" role="group" aria-label="快捷注数">
          {[1, 5, 10].map((n) => {
            const pressed = selectedCount === n;
            return (
              <button
                key={n}
                type="button"
                aria-pressed={pressed}
                onClick={() => setSelectedCount(n)}
                className={cn(
                  "flex min-h-[70px] flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 py-2 transition active:scale-[0.97]",
                  pressed
                    ? "border-brand bg-brand-soft shadow-brand"
                    : "border-border bg-background hover:border-brand/50",
                )}
              >
                <b
                  className={cn(
                    "font-mono text-[26px] font-extrabold leading-none",
                    pressed ? "text-brand" : "text-foreground",
                  )}
                >
                  {n}
                </b>
                <span
                  className={cn(
                    "text-[11px] font-semibold",
                    pressed ? "text-brand" : "text-muted-foreground",
                  )}
                >
                  注 · {n * 2} 元
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="kl8-count"
            className="shrink-0 text-xs font-medium text-muted-foreground"
          >
            自选注数
          </label>
          <select
            id="kl8-count"
            aria-label="机选注数"
            value={selectedCount}
            onChange={(e) => setSelectedCount(Number(e.target.value))}
            className="min-h-[44px] w-[86px] shrink-0 rounded-xl border border-border bg-background px-2.5 font-mono text-sm font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-brand/30"
          >
            {COUNT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} 注
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => appendBatch(selectedCount)}
            disabled={saveMutation.isPending || draftRows.length >= MAX_HAPPY8_BATCH}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-3 text-sm font-bold text-white shadow-brand transition active:scale-[0.98] disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" aria-hidden />
            生成方案
          </button>
        </div>

        <div
          className={cn(
            "rounded-xl border p-3",
            budgetWarn
              ? "border-amber-400/50 bg-amber-50"
              : "border-border bg-muted/40",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <Wallet
                className={cn("h-3.5 w-3.5 shrink-0", budgetWarn ? "text-amber-700" : "text-brand")}
                aria-hidden
              />
              <span className="text-foreground">
                本月已投{" "}
                <b className="font-mono font-bold">{currentMonthSpent}</b> /{" "}
                <b className="font-mono font-bold">{monthlyBudget}</b> 元
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setBudgetInput(String(monthlyBudget));
                setBudgetModalOpen(true);
              }}
              className="min-h-[30px] shrink-0 rounded-lg bg-brand-soft px-2.5 text-[11.5px] font-semibold text-brand transition hover:brightness-95"
            >
              设预算
            </button>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/5">
            <div
              className={cn(
                "h-full rounded-full transition-all",
                budgetWarn ? "bg-amber-500" : "bg-brand",
              )}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <p
            className={cn(
              "mt-1.5 text-[11px] leading-snug",
              budgetWarn ? "text-amber-800" : "text-muted-foreground",
            )}
          >
            {overBudget
              ? "已超出本月预算，建议控制频率、等待派奖或下月再投"
              : draftCost > 20
                ? "当前单次方案超 20 元，常规期固定奖返奖率偏低，建议量力而行"
                : draftCost > 0
                  ? `含待保存共 ${projectedSpent} 元 · 常规期建议 1–2 注控损`
                  : "常规期建议 1–2 注控损，派奖或高奖池期可满配 10 注"}
          </p>
        </div>
      </section>

      {/* 待保存方案区 */}
      <section
        id="machinePlan"
        className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-card"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-[15px] font-bold tracking-tight">待保存方案</h2>
            {draftRows.length > 0 && (
              <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 font-mono text-[11px] font-bold text-brand">
                {draftRows.length} 注 · {draftCost} 元
              </span>
            )}
          </div>
          {draftRows.length > 0 && (
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
              {currentIssue ? `第 ${currentIssue} 期` : "期号待确认"}
            </span>
          )}
        </div>

        {draftRows.length > 0 && chanceSummary && (
          <p className="rounded-xl border-l-[3px] border-brand bg-brand-soft px-3 py-2 text-xs leading-relaxed text-foreground">
            {chanceSummary}
          </p>
        )}

        {draftRows.length > 0 && qualitySummary?.summary && (
          <div
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold leading-snug",
              qualitySummary.level === "low"
                ? "bg-emerald-50 text-emerald-800"
                : qualitySummary.level === "medium"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-red-50 text-red-700",
            )}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
            <span>{qualitySummary.summary}</span>
          </div>
        )}

        {draftRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-muted/20 py-8 text-center text-xs text-muted-foreground">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-muted text-muted-foreground/70">
              <Ticket className="h-6 w-6" aria-hidden />
            </span>
            <span className="leading-relaxed">
              还没有号码
              <br />
              选好注数后，点「生成方案」即可机选并累加
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            {draftRows.map((row, idx) => (
              <div
                key={`${idx}-${row.join("-")}`}
                className="space-y-2.5 rounded-2xl border border-border bg-muted/25 p-3"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-xs font-bold text-brand">
                    第 {idx + 1} 注
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openManualEdit(idx)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                    >
                      <Edit3 className="h-3 w-3" aria-hidden />
                      微调
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`删除第 ${idx + 1} 注`}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden />
                      删除
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-10 gap-1.5">
                  {row.map((num) => (
                    <LotteryBall
                      key={num}
                      value={num}
                      tone="red"
                      size="sm"
                      className="aspect-square h-auto w-full text-[11px]"
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex justify-center pt-0.5">
        <button
          type="button"
          id="rulesOpen"
          onClick={() => setRulesModalOpen(true)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-brand hover:bg-brand-soft"
        >
          <HelpCircle className="h-3.5 w-3.5" aria-hidden />
          选号规则与使用说明
        </button>
      </div>

      {/* 固定吸底操作栏：始终在底部导航栏上方，无需下滑即可点击保存 */}
      <footer
        id="selectionFooter"
        className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 mx-auto flex min-h-[58px] max-w-2xl items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card/95 px-4 py-2 shadow-[0_12px_32px_-10px_rgba(10,12,20,0.35)] backdrop-blur md:bottom-4 md:left-[calc(14rem+1.5rem)] md:right-6"
      >
        <div className="flex items-baseline gap-3.5 text-xs text-muted-foreground">
          <div>
            <strong className="font-mono text-lg font-extrabold text-foreground">
              {draftRows.length}
            </strong>{" "}
            注
          </div>
          <div>
            <strong className="font-mono text-lg font-extrabold text-brand">
              {draftCost} 元
            </strong>
          </div>
        </div>

        {draftRows.length === 0 ? (
          <button
            type="button"
            onClick={() => appendBatch(selectedCount)}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand to-brand-strong px-5 text-sm font-bold text-white shadow-brand transition active:scale-[0.98]"
          >
            生成 {selectedCount} 注
          </button>
        ) : (
          <button
            type="button"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-5 text-sm font-bold text-white shadow-brand transition active:scale-[0.98] disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden />
            {saveMutation.isPending ? "保存中…" : "保存记录"}
          </button>
        )}
      </footer>

      {/* 单注 80 球手动微调抽屉 */}
      {editingRowIndex !== null && (
        <Modal
          onClose={() => setEditingRowIndex(null)}
          ariaLabel={`微调第 ${editingRowIndex + 1} 注号码`}
          size="lg"
          className="p-4"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border pb-3">
            <div>
              <h3 className="text-base font-bold">
                微调第 {editingRowIndex + 1} 注号码
              </h3>
              <p className="text-xs text-muted-foreground">
                已选 <strong className="font-mono text-brand">{editingNumbers.length}</strong> / 10 个（01–80）
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingRowIndex(null)}
              aria-label="关闭微调弹窗"
              className="rounded-lg border border-border p-1.5"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <div className="my-3 grid min-h-0 flex-1 grid-cols-8 gap-1.5 overflow-y-auto pr-1">
            {HAPPY8_POOL.map((num) => {
              const selected = editingNumbers.includes(num);
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => toggleEditBall(num)}
                  aria-pressed={selected}
                  className={cn(
                    "grid min-h-[38px] place-items-center rounded-lg border font-mono text-xs font-bold transition",
                    selected
                      ? "border-brand bg-brand text-white"
                      : "border-border bg-background text-foreground",
                  )}
                >
                  {String(num).padStart(2, "0")}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 gap-2 border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setEditingRowIndex(null)}
              className="min-h-[40px] flex-1 rounded-lg border border-border text-xs font-medium"
            >
              取消
            </button>
            <button
              type="button"
              disabled={editingNumbers.length !== 10}
              onClick={() => {
                const idx = editingRowIndex;
                const sorted = [...editingNumbers].sort((a, b) => a - b);
                setDraftRows((prev) => prev.map((r, i) => (i === idx ? sorted : r)));
                setEditingRowIndex(null);
                showToast(`已更新第 ${idx + 1} 注号码`, "success");
              }}
              className="min-h-[40px] flex-1 rounded-lg bg-brand text-xs font-semibold text-white disabled:opacity-50"
            >
              完成微调 ({editingNumbers.length}/10)
            </button>
          </div>
        </Modal>
      )}

      {/* 设预算弹窗 */}
      {budgetModalOpen && (
        <Modal
          onClose={() => setBudgetModalOpen(false)}
          ariaLabel="月度娱乐预算"
          variant="center"
          size="xs"
          className="p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Math.round(Number(budgetInput));
              if (!Number.isFinite(parsed) || parsed < 20 || parsed > 10000) {
                showToast("请输入 20 至 10000 元的预算", "error");
                return;
              }
              try {
                window.localStorage.setItem(BUDGET_STORAGE_KEY, String(parsed));
              } catch {
                // 受限 WebView 下写入失败时仍保留当前会话内的预算设置
              }
              setMonthlyBudget(parsed);
              setBudgetModalOpen(false);
              showToast(`已更新月度预算为 ${parsed} 元`, "success");
            }}
            className="space-y-3"
          >
            <h3 className="text-base font-bold">月度娱乐预算</h3>
            <p className="text-xs text-muted-foreground">
              设置每月快乐8预算上限。超出预算或单次超过 20 元时仅温和提醒，不限制正常机选与保存。
            </p>
            <label className="block text-xs text-muted-foreground">
              每月预算上限（元）
              <input
                type="number"
                min={20}
                max={10000}
                step={10}
                required
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setBudgetModalOpen(false)}
                className="min-h-[38px] flex-1 rounded-lg border border-border text-xs font-medium"
              >
                取消
              </button>
              <button
                type="submit"
                className="min-h-[38px] flex-1 rounded-lg bg-brand text-xs font-semibold text-white"
              >
                保存预算
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* 选号规则与使用说明弹窗 */}
      {rulesModalOpen && (
        <Modal
          onClose={() => setRulesModalOpen(false)}
          ariaLabel="选号规则与使用说明"
          size="lg"
          className="p-4"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border pb-3">
            <h3 className="text-base font-bold">选号规则与使用说明</h3>
            <button
              type="button"
              onClick={() => setRulesModalOpen(false)}
              aria-label="关闭选号规则"
              className="rounded-lg border border-border p-1.5"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <div className="my-3 min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1 text-xs leading-relaxed text-muted-foreground">
            <p>
              每期从 80 个号码中开出 20 个。任意一注固定的 10 个号全中的概率都约为 1 / 8,911,711。
            </p>
            <p>
              同一期从零机选 1–8 注时，各注号码完全错开。9–10 注时用齐 80 个号，每个号最多用两次，每两注最多共用一个号。两种安排都让至少一注十中十的概率达到该注数的上限。
            </p>
            <p>
              在严格保持头奖覆盖上限不变的等价解中，算法会自动优选低撞号风险组合：均摊 1–31 生日号、避开长连号、同尾集中与等差规律图形，并温和避开上期过度重号，以降低中头奖时与他人平分奖池的风险。
            </p>
            <p>
              追加时会参考已载入的同一期记录，兼容时延续最优构造；期号待确认时单独计算本次方案，获取期号后可点「重新优化」重算。
            </p>
            <p>
              10 注共 20 元，最优组合的头奖概率仍约为 1 / 891,171。请以彩票终端实际出票和官方开奖公告为准。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRulesModalOpen(false)}
            className="min-h-[40px] w-full shrink-0 rounded-xl bg-brand text-xs font-semibold text-white"
          >
            知道了
          </button>
        </Modal>
      )}
    </div>
  );
}
