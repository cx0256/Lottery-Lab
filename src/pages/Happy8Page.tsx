import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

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
import { cn } from "@/lib/utils";

const BUDGET_STORAGE_KEY = "lottery-lab.kl8-monthly-budget.v1";

function loadMonthlyBudget(): number {
  try {
    const val = Number(window.localStorage.getItem(BUDGET_STORAGE_KEY));
    return Number.isFinite(val) && val >= 20 ? Math.round(val) : 300;
  } catch {
    return 300;
  }
}

function formatCountdown(saleEndTime?: string): string {
  if (!saleEndTime) return "--:--:--";
  const target = Date.parse(saleEndTime.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(target)) return "--:--:--";
  const diff = Math.max(0, Math.floor((target - Date.now()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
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

export function Happy8Page(): JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [draftRows, setDraftRows] = useState<number[][]>([]);
  const [customCount, setCustomCount] = useState<number>(10);
  const [recentOpen, setRecentOpen] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<string>("--:--:--");
  const [monthlyBudget, setMonthlyBudget] = useState<number>(() => loadMonthlyBudget());
  const [editingBudget, setEditingBudget] = useState<boolean>(false);
  const [budgetInput, setBudgetInput] = useState<string>(() => String(loadMonthlyBudget()));
  const [toast, setToast] = useState<string>("");

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? "" : prev)), 4000);
  };

  const salesQuery = useQuery({
    queryKey: ["kl8", "sales"],
    queryFn: kl8CurrentSales,
    staleTime: 45_000,
    retry: 1,
  });

  const ledgerQuery = useQuery({
    queryKey: ["kl8", "ledger"],
    queryFn: kl8GetLedger,
    staleTime: 15_000,
  });

  // Initial background sync if no draws yet
  useEffect(() => {
    const drawCount = Object.keys(ledgerQuery.data?.draws ?? {}).length;
    if (ledgerQuery.isSuccess && drawCount === 0) {
      kl8SyncDraws(120)
        .then(() => queryClient.invalidateQueries({ queryKey: ["kl8"] }))
        .catch(() => {});
    }
  }, [ledgerQuery.isSuccess, ledgerQuery.data?.draws, queryClient]);

  useEffect(() => {
    const tick = () => setCountdown(formatCountdown(salesQuery.data?.sale_end_time));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [salesQuery.data?.sale_end_time]);

  const refreshMutation = useMutation({
    mutationFn: async () => {
      await Promise.allSettled([kl8SyncDraws(120), salesQuery.refetch()]);
      await queryClient.invalidateQueries({ queryKey: ["kl8"] });
    },
    onSuccess: () => showToast("已刷新当期期号与官方开奖"),
    onError: (err) => showToast(String(err)),
  });

  const currentIssue = salesQuery.data?.issue ?? null;

  const recentDraws = useMemo(() => {
    const map = ledgerQuery.data?.draws ?? {};
    return Object.values(map)
      .sort((a, b) => Number(b.issue) - Number(a.issue))
      .slice(0, 5);
  }, [ledgerQuery.data?.draws]);

  const latestDrawNumbers = recentDraws[0]?.numbers ?? [];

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
      return ymFmt.format(new Date(b.time)) === curYm ? sum + b.rows.length * 2 : sum;
    }, 0);
  }, [ledgerQuery.data?.bets]);

  const pickFresh = (count: number) => {
    try {
      const rows = generateJackpotRows(count, sameIssueSavedRows, {
        smallPrizeWeight: 0,
        antiPopularity: true,
        recentDraw: latestDrawNumbers,
      });
      setCustomCount(count);
      setDraftRows(rows);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const appendBatch = (count: number) => {
    const room = MAX_HAPPY8_BATCH - draftRows.length;
    if (room <= 0) {
      showToast(`单次方案最多累加 ${MAX_HAPPY8_BATCH} 注`);
      return;
    }
    const toAdd = Math.min(count, room);
    try {
      const additions = generateJackpotRows(
        toAdd,
        [...sameIssueSavedRows, ...draftRows],
        {
          smallPrizeWeight: 0,
          antiPopularity: true,
          recentDraw: latestDrawNumbers,
        },
      );
      setDraftRows((prev) => [...prev, ...additions]);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const reoptimizeAll = () => {
    if (!draftRows.length) {
      pickFresh(customCount);
      return;
    }
    pickFresh(draftRows.length);
  };

  useEffect(() => {
    if (draftRows.length === 0) {
      try {
        setDraftRows(
          generateJackpotRows(5, [], {
            smallPrizeWeight: 0,
            antiPopularity: true,
          }),
        );
        setCustomCount(5);
      } catch {
        // ignore initial seed error
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      showToast(
        saved.synced
          ? `已保存 ${saved.rows.length} 注并同步至云端账本`
          : `已保存 ${saved.rows.length} 注到本地账本`,
      );
      setDraftRows([]);
    },
    onError: (err) => showToast(String(err)),
  });

  const projectedSpent = currentMonthSpent + draftRows.length * 2;
  const overBudget = projectedSpent > monthlyBudget;

  return (
    <div className="space-y-4">
      {/* 顶部当期期号与倒计时横幅 */}
      <section className="rounded-xl bg-gradient-to-br from-[#2b436c] to-[#4c52c8] p-4 text-white shadow-md">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold tracking-wider text-white/80 uppercase">
            福彩快乐8 · 选十工作台
          </span>
          <button
            type="button"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/25 disabled:opacity-50"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", refreshMutation.isPending && "animate-spin")}
              aria-hidden
            />
            刷新期号
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-mono text-xl font-bold">
            {currentIssue ? `第 ${currentIssue} 期` : "期号读取中（可先存草稿）"}
          </div>
          <div className="inline-flex items-baseline gap-1.5 rounded-full bg-black/25 px-3 py-1 text-xs">
            <span className="text-white/80">距截止</span>
            <strong className="font-mono text-sm font-bold text-amber-200">
              {countdown}
            </strong>
          </div>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/75">
          <span>
            数据源：{salesQuery.data?.source ?? "本地就绪"}
            {ledgerQuery.data?.cloud_connected ? " · 云端D1已连接" : " · 本地离线可用"}
          </span>
          <button
            type="button"
            onClick={() => setRecentOpen((v) => !v)}
            aria-expanded={recentOpen}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium text-white"
          >
            {recentDraws[0] ? `上期 ${recentDraws[0].issue}` : "近期开奖"}
            {recentOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            )}
          </button>
        </div>

        {recentOpen && (
          <div className="mt-3 space-y-2.5 border-t border-white/20 pt-3">
            {recentDraws.length === 0 ? (
              <p className="text-xs text-white/80">暂无本地开奖缓存，点右上角「刷新期号」拉取。</p>
            ) : (
              recentDraws.slice(0, 3).map((d) => (
                <div key={d.issue} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-white/85">
                    <span className="font-mono font-semibold">第 {d.issue} 期</span>
                    <span>{d.date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {d.numbers.map((num) => (
                      <span
                        key={num}
                        className="grid h-6 w-6 place-items-center rounded-full bg-white/15 font-mono text-[11px] font-bold text-white"
                      >
                        {String(num).padStart(2, "0")}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* 组合覆盖机选控制卡 */}
      <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">选十组合覆盖机选</h2>
            <p className="text-xs text-muted-foreground">
              最大化多注覆盖上限 optimum(n)，同时规避生日号/连号撞车分奖
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {[1, 5, 10].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => pickFresh(n)}
              className={cn(
                "flex min-h-[60px] flex-col items-center justify-center rounded-xl border px-2 py-2 transition active:scale-[0.98]",
                draftRows.length === n
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-background text-foreground",
              )}
            >
              <strong className="font-mono text-xl font-bold">{n}</strong>
              <span className="text-[11px] text-muted-foreground">机选 {n} 注</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="自定义注数"
            value={customCount}
            onChange={(e) => setCustomCount(Number(e.target.value))}
            className="w-24 rounded-lg border border-border bg-background px-2.5 py-2 text-sm font-medium"
          >
            {[1, 2, 3, 5, 8, 10, 15, 20, 30, 50].map((n) => (
              <option key={n} value={n}>
                {n} 注
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => appendBatch(customCount)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground active:scale-[0.99]"
          >
            <Sparkles className="h-4 w-4" aria-hidden />
            累加机选（最多50注）
          </button>
        </div>

        {chanceSummary && (
          <div className="rounded-lg border-l-4 border-primary bg-primary/8 px-3 py-2 text-xs leading-relaxed text-foreground">
            {chanceSummary}
          </div>
        )}

        {qualitySummary && qualitySummary.summary && (
          <div
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium",
              qualitySummary.level === "low"
                ? "bg-emerald-100/80 text-emerald-900"
                : qualitySummary.level === "medium"
                  ? "bg-amber-100 text-amber-900"
                  : "bg-red-100 text-red-900",
            )}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
            <span>{qualitySummary.summary}</span>
          </div>
        )}

        {/* 月度娱乐预算守卫 */}
        <div
          className={cn(
            "rounded-lg border px-3 py-2 text-xs",
            overBudget
              ? "border-amber-400 bg-amber-50 text-amber-950"
              : "border-border bg-background text-muted-foreground",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden />
              本月已存 <strong className="font-mono text-foreground">{currentMonthSpent}</strong> /{" "}
              <strong className="font-mono text-foreground">{monthlyBudget}</strong> 元
              {overBudget ? "（含本次将超预算，请量力而行）" : ""}
            </span>
            <button
              type="button"
              onClick={() => {
                setBudgetInput(String(monthlyBudget));
                setEditingBudget((v) => !v);
              }}
              className="min-h-[30px] rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-secondary-foreground"
            >
              {editingBudget ? "收起" : "设预算"}
            </button>
          </div>
          {editingBudget && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                min={20}
                max={50000}
                step={10}
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                className="w-28 rounded-md border border-border bg-card px-2 py-1 text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  const v = Math.max(20, Math.round(Number(budgetInput) || 300));
                  window.localStorage.setItem(BUDGET_STORAGE_KEY, String(v));
                  setMonthlyBudget(v);
                  setEditingBudget(false);
                  showToast(`月度娱乐预算已设为 ${v} 元`);
                }}
                className="min-h-[34px] rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
              >
                保存预算
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 当前候选号码列表 */}
      <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">
              当前方案（{draftRows.length} 注 · {draftRows.length * 2} 元）
            </h2>
            {sameIssueSavedRows.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                本期账本已存 {sameIssueSavedRows.length} 注，机选时已自动联合错开覆盖
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={reoptimizeAll}
              className="min-h-[34px] rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-secondary"
            >
              重新优化
            </button>
            <button
              type="button"
              onClick={() => setDraftRows([])}
              disabled={draftRows.length === 0}
              className="min-h-[34px] rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground disabled:opacity-50"
            >
              清空
            </button>
          </div>
        </div>

        {draftRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            点击上方「机选 1/5/10 注」或「累加机选」生成选十方案
          </div>
        ) : (
          <div className="space-y-2">
            {draftRows.map((row, idx) => (
              <div
                key={`${idx}-${row.join("-")}`}
                className="rounded-lg border border-border bg-background p-2.5"
              >
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-primary">
                    第 {String(idx + 1).padStart(2, "0")} 注
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden />
                    移除
                  </button>
                </div>
                <div className="grid grid-cols-10 gap-1">
                  {row.map((num) => (
                    <span
                      key={num}
                      className="grid aspect-square w-full place-items-center rounded-full border border-border bg-card font-mono text-[11px] font-bold text-foreground sm:text-xs"
                    >
                      {String(num).padStart(2, "0")}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="text-xs text-muted-foreground">
            合计 <strong className="font-mono text-sm text-foreground">{draftRows.length}</strong> 注 ·{" "}
            <strong className="font-mono text-sm text-primary">{draftRows.length * 2} 元</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/records")}
              className="rounded-lg border border-border px-3 py-2 text-xs font-medium"
            >
              查看账本 ({ledgerQuery.data?.bets.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => saveMutation.mutate()}
              disabled={draftRows.length === 0 || saveMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden />
              {saveMutation.isPending ? "保存中…" : "保存方案"}
            </button>
          </div>
        </div>
      </section>

      {toast && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-foreground px-4 py-2 text-xs font-medium text-background shadow-lg md:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
