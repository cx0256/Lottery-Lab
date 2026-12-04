import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  Edit3,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  formatFootballTicketText,
  JC_MARKET_NAMES,
  settleFootballPlan,
} from "@/domain/footballSettlement";
import {
  computeHappy8MonthlyTrend,
  formatHappy8ShareText,
  renderHappy8SharePng,
  settleHappy8Plan,
} from "@/domain/happy8Prizes";
import {
  cloudSyncAll,
  jcConfirmTicket,
  jcDeletePlan,
  jcGetLedger,
  jcSaveManualResult,
  jcSavePlan,
  jcSyncResults,
  kl8DeleteBets,
  kl8GetLedger,
  kl8SaveBet,
  kl8SaveManualDraw,
  kl8SyncDraws,
  type JcPlanDto,
  type Kl8BetDto,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { BacktestsPage } from "@/pages/BacktestsPage";
import { HistoryPage } from "@/pages/HistoryPage";

type LedgerTab = "pocket" | "ssq_history" | "backtests";
type SourceFilter = "all" | "happy8" | "football";
type StatusFilter = "all" | "won" | "lost" | "pending";

export function LedgerHubPage(): JSX.Element {
  const [tab, setTab] = useState<LedgerTab>("pocket");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-card p-1 shadow-sm">
        {(
          [
            ["pocket", "快乐8与竞彩账本"],
            ["ssq_history", "双色/大乐复盘"],
            ["backtests", "多彩种回测"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-semibold transition sm:text-sm",
              tab === key
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-secondary",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "pocket" && <PocketUnifiedLedger />}
      {tab === "ssq_history" && <HistoryPage />}
      {tab === "backtests" && <BacktestsPage />}
    </div>
  );
}

function PocketUnifiedLedger(): JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedKl8Bet, setSelectedKl8Bet] = useState<Kl8BetDto | null>(null);
  const [selectedJcPlan, setSelectedJcPlan] = useState<JcPlanDto | null>(null);
  const [sharePreview, setSharePreview] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [manualKl8Open, setManualKl8Open] = useState(false);
  const [manualKl8Form, setManualKl8Form] = useState({
    issue: "",
    numbersText: "",
    topPrize: "",
  });
  const [batchEditing, setBatchEditing] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [swipedKey, setSwipedKey] = useState<string | null>(null);
  const [pendingDeleteKeys, setPendingDeleteKeys] = useState<string[] | null>(null);
  const swipeStartRef = useRef<{ key: string; x: number; y: number } | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState("");

  const say = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? "" : prev)), 4500);
  };

  const kl8Query = useQuery({
    queryKey: ["kl8", "ledger"],
    queryFn: kl8GetLedger,
  });

  const jcQuery = useQuery({
    queryKey: ["jc", "ledger"],
    queryFn: jcGetLedger,
  });

  const kl8Draws = kl8Query.data?.draws ?? {};
  const jcResults = jcQuery.data?.results ?? {};
  const cloudConnected = Boolean(
    kl8Query.data?.cloud_connected || jcQuery.data?.cloud_connected,
  );

  const syncOfficialMutation = useMutation({
    mutationFn: async () => {
      const dates = [
        ...new Set(
          (jcQuery.data?.plans ?? []).flatMap((p) =>
            p.legs.map(
              (l) =>
                l.matchDate ||
                new Intl.DateTimeFormat("en-CA", {
                  timeZone: "Asia/Shanghai",
                }).format(new Date(l.kickoff)),
            ),
          ),
        ),
      ];
      await Promise.allSettled([kl8SyncDraws(120), jcSyncResults(dates)]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["kl8"] }),
        queryClient.invalidateQueries({ queryKey: ["jc"] }),
      ]);
    },
    onSuccess: () => say("已同步最新官方开奖与竞彩赛果"),
    onError: (err) => say(String(err)),
  });

  const cloudSyncMutation = useMutation({
    mutationFn: cloudSyncAll,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      say(res.message);
    },
    onError: (err) => say(String(err)),
  });

  const unifiedRows = useMemo(() => {
    const kl8Items = (kl8Query.data?.bets ?? []).map((bet) => {
      const settlement = settleHappy8Plan(
        bet.rows,
        bet.issue ? kl8Draws[bet.issue] : null,
        bet.issue,
      );
      return {
        kind: "happy8" as const,
        id: bet.id,
        time: bet.time,
        state: settlement.state,
        label: settlement.label,
        bet,
        kl8Settlement: settlement,
      };
    });

    const jcItems = (jcQuery.data?.plans ?? []).map((plan) => {
      const settlement = settleFootballPlan(plan, jcResults);
      const normState: "pending" | "won" | "lost" =
        settlement.state === "review" ? "pending" : settlement.state;
      return {
        kind: "football" as const,
        id: plan.id,
        time: plan.time,
        state: normState,
        label: settlement.label,
        plan,
        jcSettlement: settlement,
      };
    });

    return [...kl8Items, ...jcItems]
      .sort((a, b) => b.time - a.time)
      .filter((item) => {
        if (sourceFilter !== "all" && item.kind !== sourceFilter) return false;
        if (statusFilter !== "all" && item.state !== statusFilter) return false;
        return true;
      });
  }, [kl8Query.data?.bets, jcQuery.data?.plans, kl8Draws, jcResults, sourceFilter, statusFilter]);

  const stats = useMemo(() => {
    let kl8Spent = 0;
    let kl8Returned = 0;
    let kl8Pending = 0;
    for (const bet of kl8Query.data?.bets ?? []) {
      kl8Spent += bet.rows.length * 2;
      const s = settleHappy8Plan(
        bet.rows,
        bet.issue ? kl8Draws[bet.issue] : null,
        bet.issue,
      );
      kl8Returned += s.total;
      if (s.state === "pending") kl8Pending++;
    }
    const plans = jcQuery.data?.plans ?? [];
    const jcWon = plans.filter((p) => settleFootballPlan(p, jcResults).state === "won").length;
    return { kl8Spent, kl8Returned, kl8Pending, jcTotal: plans.length, jcWon };
  }, [kl8Query.data?.bets, kl8Draws, jcQuery.data?.plans, jcResults]);

  const trendBuckets = useMemo(
    () => computeHappy8MonthlyTrend(kl8Query.data?.bets ?? [], kl8Draws, 6),
    [kl8Query.data?.bets, kl8Draws],
  );
  const maxTrendVal = Math.max(10, ...trendBuckets.flatMap((b) => [b.spent, b.returned]));

  const manualKl8Mutation = useMutation({
    mutationFn: async () => {
      const nums = manualKl8Form.numbersText
        .split(/[\s,，、]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 80);
      const top = manualKl8Form.topPrize.trim()
        ? Number(manualKl8Form.topPrize.trim())
        : null;
      return kl8SaveManualDraw({
        issue: manualKl8Form.issue.trim(),
        numbers: nums,
        top,
      });
    },
    onSuccess: (d) => {
      setManualKl8Open(false);
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      say(`已录入第 ${d.issue} 期开奖号码并重算奖金`);
    },
    onError: (err) => say(String(err)),
  });

  return (
    <div className="space-y-4">
      {/* 统计总览横幅 */}
      <section className="rounded-xl bg-gradient-to-br from-[#2b436c] to-[#4c52c8] p-4 text-white shadow-md">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-white/15 p-2.5">
            <strong className="block font-mono text-lg font-bold">{stats.kl8Spent}</strong>
            <small className="text-[11px] text-white/80">快乐8投入(元)</small>
          </div>
          <div className="rounded-lg bg-white/15 p-2.5">
            <strong className="block font-mono text-lg font-bold text-amber-200">
              {stats.kl8Returned}
            </strong>
            <small className="text-[11px] text-white/80">快乐8奖金(元)</small>
          </div>
          <div className="rounded-lg bg-white/15 p-2.5">
            <strong className="block font-mono text-lg font-bold">{stats.kl8Pending}</strong>
            <small className="text-[11px] text-white/80">待开奖(笔)</small>
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/20 pt-2 text-xs text-white/85">
          <span>
            竞彩足球方案 {stats.jcTotal} 个 · 已全中 {stats.jcWon} 个
          </span>
          <span>
            {kl8Query.data?.last_sync_at
              ? `上次云同步 ${kl8Query.data.last_sync_at.slice(5, 16)}`
              : cloudConnected
                ? "云端已连接"
                : "本地模式"}
          </span>
        </div>
      </section>

      {/* 快捷操作栏 */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => syncOfficialMutation.mutate()}
          disabled={syncOfficialMutation.isPending}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold"
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", syncOfficialMutation.isPending && "animate-spin")}
            aria-hidden
          />
          核对官方开奖/赛果
        </button>

        {cloudConnected ? (
          <button
            type="button"
            onClick={() => cloudSyncMutation.mutate()}
            disabled={cloudSyncMutation.isPending}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
          >
            <Cloud className="h-3.5 w-3.5" aria-hidden />
            {cloudSyncMutation.isPending ? "同步中…" : "云端D1双向同步"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate("/settings")}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/8 px-3 py-2 text-xs font-semibold text-primary"
          >
            <Cloud className="h-3.5 w-3.5" aria-hidden />
            绑定云端账本互通
          </button>
        )}

        <button
          type="button"
          onClick={() => setManualKl8Open(true)}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium"
        >
          <Edit3 className="h-3.5 w-3.5" aria-hidden />
          录快乐8开奖
        </button>
      </div>

      {/* 近6个月收支趋势柱状图 */}
      {trendBuckets.some((b) => b.spent > 0) && sourceFilter !== "football" && (
        <section className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between text-xs">
            <strong className="font-semibold">近 6 个月快乐8收支趋势</strong>
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-2 w-2 rounded-sm bg-primary" /> 投入
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="inline-block h-2 w-2 rounded-sm bg-emerald-600" /> 奖金
              </span>
            </div>
          </div>
          <svg
            viewBox="0 0 540 120"
            className="w-full"
            role="img"
            aria-label="近6个月快乐8收支趋势柱状图"
          >
            {trendBuckets.map((b, i) => {
              const step = 540 / trendBuckets.length;
              const cx = i * step + step / 2;
              const baseY = 92;
              const sh = b.spent > 0 ? Math.max(4, Math.round((b.spent / maxTrendVal) * 70)) : 0;
              const rh =
                b.returned > 0 ? Math.max(4, Math.round((b.returned / maxTrendVal) * 70)) : 0;
              return (
                <g key={b.ym}>
                  <line
                    x1={cx - 18}
                    y1={baseY}
                    x2={cx + 18}
                    y2={baseY}
                    stroke="currentColor"
                    strokeOpacity={0.15}
                  />
                  {sh > 0 && (
                    <rect
                      x={cx - 13}
                      y={baseY - sh}
                      width={11}
                      height={sh}
                      rx={3}
                      fill="hsl(var(--primary))"
                    />
                  )}
                  {rh > 0 && (
                    <rect
                      x={cx + 2}
                      y={baseY - rh}
                      width={11}
                      height={rh}
                      rx={3}
                      fill="#059669"
                    />
                  )}
                  <text
                    x={cx}
                    y={112}
                    textAnchor="middle"
                    fontSize={11}
                    fill="currentColor"
                    fillOpacity={0.7}
                  >
                    {b.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </section>
      )}

      {/* 筛选标签与批量编辑开关 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5 overflow-x-auto">
            {(
              [
                ["all", "全部彩种"],
                ["happy8", "快乐8"],
                ["football", "竞彩足球"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setSourceFilter(k);
                  setSelectedKeys([]);
                  setSwipedKey(null);
                }}
                className={cn(
                  "min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-medium",
                  sourceFilter === k
                    ? "border-primary bg-primary/12 font-semibold text-primary"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setBatchEditing((prev) => !prev);
              setSelectedKeys([]);
              setSwipedKey(null);
            }}
            disabled={unifiedRows.length === 0 && !batchEditing}
            className={cn(
              "inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition disabled:opacity-45",
              batchEditing
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground",
            )}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden />
            {batchEditing ? "完成编辑" : "批量删除"}
          </button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto">
          {(
            [
              ["all", "全部状态"],
              ["won", "已猜中"],
              ["lost", "未猜中"],
              ["pending", "待开奖"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setStatusFilter(k);
                setSelectedKeys([]);
                setSwipedKey(null);
              }}
              className={cn(
                "min-h-[32px] shrink-0 rounded-full border px-3 text-xs",
                statusFilter === k
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-card text-muted-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!batchEditing && unifiedRows.length > 0 && (
        <p className="flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
          <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <span>左滑单条记录或点右侧垃圾桶可直接删除；点右上角「批量删除」可多选全选删除</span>
        </p>
      )}

      {/* 统一账本记录列表 */}
      {unifiedRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
          当前筛选下暂无保存记录
        </div>
      ) : (
        <div className={cn("space-y-2.5", batchEditing && "pb-20")}>
          {unifiedRows.map((row) => {
            const rowKey = `${row.kind}:${row.id}`;
            const isSwiped = !batchEditing && swipedKey === rowKey;
            const isChecked = selectedKeys.includes(rowKey);
            const dateStr = new Date(row.time).toLocaleDateString("zh-CN", {
              month: "2-digit",
              day: "2-digit",
            });

            const toggleRowCheck = () => {
              setSelectedKeys((prev) =>
                prev.includes(rowKey)
                  ? prev.filter((k) => k !== rowKey)
                  : [...prev, rowKey],
              );
            };

            const onTouchStart = (e: React.TouchEvent) => {
              if (batchEditing) return;
              const t = e.touches[0];
              if (!t) return;
              swipeStartRef.current = { key: rowKey, x: t.clientX, y: t.clientY };
            };

            const onTouchEnd = (e: React.TouchEvent) => {
              if (batchEditing || !swipeStartRef.current || swipeStartRef.current.key !== rowKey) {
                return;
              }
              const t = e.changedTouches[0];
              if (!t) return;
              const dx = t.clientX - swipeStartRef.current.x;
              const dy = Math.abs(t.clientY - swipeStartRef.current.y);
              swipeStartRef.current = null;
              if (dy > 40) return;
              if (dx < -42) {
                setSwipedKey(rowKey);
              } else if (dx > 30 && swipedKey === rowKey) {
                setSwipedKey(null);
              }
            };

            return (
              <div
                key={rowKey}
                className="relative overflow-hidden rounded-xl border border-border bg-card shadow-sm"
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
              >
                {!batchEditing && (
                  <button
                    type="button"
                    onClick={() => {
                      setSwipedKey(null);
                      setPendingDeleteKeys([rowKey]);
                    }}
                    className="absolute inset-y-0 right-0 z-0 flex w-20 flex-col items-center justify-center gap-1 bg-destructive text-xs font-bold text-destructive-foreground"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    删除
                  </button>
                )}

                <div
                  className={cn(
                    "relative z-10 flex items-center gap-2 bg-card p-3 transition-transform duration-200",
                    isSwiped && "-translate-x-20",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (isSwiped) {
                        setSwipedKey(null);
                        return;
                      }
                      if (batchEditing) {
                        toggleRowCheck();
                        return;
                      }
                      if (row.kind === "happy8") {
                        setSelectedKl8Bet(row.bet);
                      } else {
                        setSelectedJcPlan(row.plan);
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {batchEditing && (
                        <span
                          aria-hidden
                          className={cn(
                            "grid h-5 w-5 shrink-0 place-items-center rounded border text-xs font-bold",
                            isChecked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-transparent",
                          )}
                        >
                          ✓
                        </span>
                      )}
                      {row.kind === "happy8" ? (
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-primary/12 px-1.5 py-0.5 text-[11px] font-bold text-primary">
                              快乐8
                            </span>
                            <span className="font-mono text-sm font-bold">
                              {row.bet.issue ? `${row.bet.issue}期` : "草稿·期号待确认"}
                            </span>
                          </div>
                          <div className="font-mono text-xs text-muted-foreground">
                            {dateStr} · {row.bet.rows.length}注 · {row.bet.rows.length * 2}元
                          </div>
                        </div>
                      ) : (
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-bold text-orange-900">
                              竞彩足球
                            </span>
                            <span className="font-mono text-sm font-bold">
                              {row.plan.legs.length === 1
                                ? "单关"
                                : `${row.plan.legs.length}串1`}{" "}
                              · {row.plan.ticket?.multiple ?? row.plan.multiple ?? 1}倍
                            </span>
                            {row.plan.ticket && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-900">
                                已确认票面
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {dateStr} · {row.plan.legs.map((l) => l.home).join(" / ")}
                          </div>
                        </div>
                      )}
                    </div>

                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2.5 py-1 text-xs font-bold",
                        row.state === "won"
                          ? "bg-emerald-100 text-emerald-900"
                          : row.state === "pending"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-muted text-muted-foreground",
                      )}
                    >
                      {row.label}
                    </span>
                  </button>

                  {!batchEditing && (
                    <button
                      type="button"
                      aria-label="删除此条记录"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSwipedKey(null);
                        setPendingDeleteKeys([rowKey]);
                      }}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15 active:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 批量编辑底部吸底操作栏 */}
      {batchEditing && (
        <div className="fixed inset-x-2 bottom-16 z-30 mx-auto flex max-w-2xl items-center justify-between gap-2 rounded-xl border border-border bg-card/95 p-3 shadow-xl backdrop-blur md:bottom-4">
          <span className="text-xs font-medium">
            已选 <strong className="font-mono text-primary">{selectedKeys.length}</strong> /{" "}
            {unifiedRows.length} 条
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const allKeys = unifiedRows.map((r) => `${r.kind}:${r.id}`);
                const allChecked =
                  allKeys.length > 0 && allKeys.every((k) => selectedKeys.includes(k));
                setSelectedKeys(allChecked ? [] : allKeys);
              }}
              className="min-h-[36px] rounded-lg border border-border px-3 text-xs font-medium"
            >
              {unifiedRows.length > 0 &&
              unifiedRows.every((r) => selectedKeys.includes(`${r.kind}:${r.id}`))
                ? "取消全选"
                : "全选当前"}
            </button>
            <button
              type="button"
              disabled={selectedKeys.length === 0}
              onClick={() => setPendingDeleteKeys(selectedKeys)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-destructive px-3.5 text-xs font-semibold text-destructive-foreground disabled:opacity-45"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除所选
            </button>
          </div>
        </div>
      )}

      {/* 记录备份与恢复管理卡片（对标原快乐8记录管理） */}
      <section className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div>
          <h3 className="text-sm font-semibold">账本数据管理与备份</h3>
          <p className="text-xs text-muted-foreground">
            支持导出快乐8与竞彩足球完整 JSON 备份，或从旧备份文件一键恢复。
          </p>
        </div>
        <input
          ref={backupFileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const raw = JSON.parse(await file.text()) as {
                bets?: Kl8BetDto[];
                happy8Bets?: Kl8BetDto[];
                plans?: JcPlanDto[];
                footballPlans?: JcPlanDto[];
              };
              const betsToRestore = raw.happy8Bets ?? raw.bets ?? [];
              const plansToRestore = raw.footballPlans ?? raw.plans ?? [];
              let restoredBets = 0;
              let restoredPlans = 0;
              for (const b of betsToRestore) {
                if (b?.id && Array.isArray(b.rows) && b.rows.length > 0) {
                  await kl8SaveBet(b);
                  restoredBets++;
                }
              }
              for (const p of plansToRestore) {
                if (p?.id && Array.isArray(p.legs) && p.legs.length > 0) {
                  await jcSavePlan(p);
                  restoredPlans++;
                }
              }
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["kl8"] }),
                queryClient.invalidateQueries({ queryKey: ["jc"] }),
              ]);
              say(`恢复完成：快乐8 ${restoredBets} 条、竞彩足球 ${restoredPlans} 条`);
            } catch (err) {
              say(`备份文件解析失败：${(err as Error).message}`);
            }
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              const payload = {
                format: "pocket-unified-backup-v1",
                exportedAt: new Date().toISOString(),
                happy8Bets: kl8Query.data?.bets ?? [],
                happy8Draws: kl8Query.data?.draws ?? {},
                footballPlans: jcQuery.data?.plans ?? [],
              };
              const blob = new Blob([JSON.stringify(payload, null, 2)], {
                type: "application/json;charset=utf-8",
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `选号簿备份-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              say("已生成并下载本地账本备份");
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background py-2 text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            导出 JSON 备份
          </button>
          <button
            type="button"
            onClick={() => backupFileRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background py-2 text-xs font-medium"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden />
            恢复 JSON 备份
          </button>
        </div>
      </section>

      {/* 删除二次确认弹窗 */}
      {pendingDeleteKeys && pendingDeleteKeys.length > 0 && (
        <DeleteConfirmModal
          targetKeys={pendingDeleteKeys}
          onCancel={() => setPendingDeleteKeys(null)}
          onDone={(msg) => {
            setPendingDeleteKeys(null);
            setSelectedKeys([]);
            setBatchEditing(false);
            queryClient.invalidateQueries({ queryKey: ["kl8"] });
            queryClient.invalidateQueries({ queryKey: ["jc"] });
            say(msg);
          }}
          onError={(err) => say(err)}
        />
      )}

      {/* 快乐8票根详情抽屉 */}
      {selectedKl8Bet && (
        <Kl8DetailModal
          bet={selectedKl8Bet}
          draw={selectedKl8Bet.issue ? kl8Draws[selectedKl8Bet.issue] : undefined}
          onClose={() => setSelectedKl8Bet(null)}
          onManualDraw={(issue) => {
            setSelectedKl8Bet(null);
            setManualKl8Form({ issue, numbersText: "", topPrize: "" });
            setManualKl8Open(true);
          }}
          onSharePreview={(preview) => setSharePreview(preview)}
          onDeleted={() => {
            setSelectedKl8Bet(null);
            queryClient.invalidateQueries({ queryKey: ["kl8"] });
            say("已删除快乐8记录");
          }}
          onToast={say}
        />
      )}

      {/* 竞彩足球票根详情抽屉 */}
      {selectedJcPlan && (
        <JcPlanDetailModal
          plan={selectedJcPlan}
          resultsMap={jcResults}
          onClose={() => setSelectedJcPlan(null)}
          onUpdated={(updated) => {
            setSelectedJcPlan(updated);
            queryClient.invalidateQueries({ queryKey: ["jc"] });
          }}
          onDeleted={() => {
            setSelectedJcPlan(null);
            queryClient.invalidateQueries({ queryKey: ["jc"] });
            say("已删除竞彩足球方案");
          }}
          onToast={say}
        />
      )}

      {/* 分享图片预览弹窗 */}
      {sharePreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-card p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <strong className="text-sm">高清核对分享长图</strong>
              <button
                type="button"
                onClick={() => setSharePreview(null)}
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <img
              src={sharePreview.dataUrl}
              alt="快乐8选号分享卡"
              className="w-full rounded-xl border border-border"
            />
            <p className="mt-2 text-center text-xs text-muted-foreground">
              可长按图片保存，或点击下方下载到相册/文件
            </p>
            <div className="mt-3 flex gap-2">
              <a
                href={sharePreview.dataUrl}
                download={sharePreview.fileName}
                className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground"
              >
                保存图片
              </a>
              <button
                type="button"
                onClick={() => setSharePreview(null)}
                className="min-h-[40px] flex-1 rounded-lg border border-border text-xs font-medium"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 手动录入快乐8开奖弹窗 */}
      {manualKl8Open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              manualKl8Mutation.mutate();
            }}
            className="w-full max-w-md space-y-3 rounded-t-2xl bg-card p-4 shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">录入快乐8官方开奖号码</h3>
              <button
                type="button"
                onClick={() => setManualKl8Open(false)}
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <label className="block text-xs font-medium">
              7位期号
              <input
                required
                placeholder="例如 2026120"
                value={manualKl8Form.issue}
                onChange={(e) =>
                  setManualKl8Form((p) => ({ ...p, issue: e.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium">
              20个开奖号码（空格或逗号分隔）
              <textarea
                required
                rows={3}
                placeholder="02 06 11 15 ..."
                value={manualKl8Form.numbersText}
                onChange={(e) =>
                  setManualKl8Form((p) => ({ ...p, numbersText: e.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm"
              />
            </label>
            <label className="block text-xs font-medium">
              当期选十中十单注奖金（可选，默认浮动上限500万）
              <input
                type="number"
                placeholder="例如 5000000"
                value={manualKl8Form.topPrize}
                onChange={(e) =>
                  setManualKl8Form((p) => ({ ...p, topPrize: e.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setManualKl8Open(false)}
                className="flex-1 rounded-lg border border-border py-2 text-xs font-medium"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={manualKl8Mutation.isPending}
                className="flex-1 rounded-lg bg-primary py-2 text-xs font-semibold text-primary-foreground"
              >
                保存并重新算奖
              </button>
            </div>
          </form>
        </div>
      )}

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

function Kl8DetailModal({
  bet,
  draw,
  onClose,
  onManualDraw,
  onSharePreview,
  onDeleted,
  onToast,
}: {
  bet: Kl8BetDto;
  draw?: {
    issue: string;
    date: string;
    numbers: number[];
    top: number | null;
    awards: Record<string, number>;
  };
  onClose: () => void;
  onManualDraw: (issue: string) => void;
  onSharePreview: (preview: { dataUrl: string; fileName: string }) => void;
  onDeleted: () => void;
  onToast: (msg: string) => void;
}): JSX.Element {
  const settlement = settleHappy8Plan(bet.rows, draw ?? null, bet.issue);
  const drawnSet = new Set(draw?.numbers ?? []);

  const deleteMutation = useMutation({
    mutationFn: () => kl8DeleteBets([bet.id]),
    onSuccess: onDeleted,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-4 shadow-2xl sm:rounded-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card pb-3">
          <div>
            <h3 className="text-base font-bold">
              快乐8 · {bet.issue ? `第 ${bet.issue} 期` : "草稿方案"}
            </h3>
            <p className="text-xs text-muted-foreground">
              投入 {bet.rows.length * 2} 元 · {settlement.label}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border p-1.5"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="space-y-4 py-3">
          {draw ? (
            <div className="space-y-1.5 rounded-lg bg-muted/50 p-3">
              <div className="flex items-center justify-between text-xs">
                <strong className="font-semibold">本期开奖号码（20个）</strong>
                <span className="text-muted-foreground">{draw.date}</span>
              </div>
              <div className="grid grid-cols-10 gap-1">
                {draw.numbers.map((n) => (
                  <span
                    key={n}
                    className="grid aspect-square place-items-center rounded-full bg-primary/15 font-mono text-[11px] font-bold text-primary"
                  >
                    {String(n).padStart(2, "0")}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-dashed border-border p-3 text-xs">
              <span className="text-muted-foreground">尚未同步到当期开奖结果</span>
              {bet.issue && (
                <button
                  type="button"
                  onClick={() => onManualDraw(bet.issue!)}
                  className="min-h-[30px] rounded bg-secondary px-2.5 font-semibold"
                >
                  手动录入开奖
                </button>
              )}
            </div>
          )}

          <div className="space-y-2">
            {bet.rows.map((row, idx) => {
              const rowRes = settlement.results[idx];
              return (
                <div
                  key={idx}
                  className="rounded-lg border border-border bg-background p-2.5"
                >
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-mono text-muted-foreground">
                      第 {String(idx + 1).padStart(2, "0")} 注
                    </span>
                    {rowRes && (
                      <strong
                        className={cn(
                          "font-mono",
                          rowRes.won ? "text-orange-700" : "text-muted-foreground",
                        )}
                      >
                        中 {rowRes.hits} 个
                        {rowRes.won ? ` · ${rowRes.money ?? "头奖"}元` : ""}
                      </strong>
                    )}
                  </div>
                  <div className="grid grid-cols-10 gap-1">
                    {[...row]
                      .sort((a, b) => a - b)
                      .map((num) => {
                        const hit = drawnSet.has(num);
                        return (
                          <span
                            key={num}
                            className={cn(
                              "grid aspect-square place-items-center rounded-full font-mono text-[11px] font-bold",
                              hit
                                ? "bg-orange-600 text-white shadow-sm"
                                : "border border-border bg-card text-foreground",
                            )}
                          >
                            {String(num).padStart(2, "0")}
                          </span>
                        );
                      })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    formatHappy8ShareText(bet, settlement),
                  );
                  onToast("已复制选号核对文字");
                } catch {
                  onToast("复制受限，请使用分享图片");
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border py-2 text-xs font-medium"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              复制文字
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const png = await renderHappy8SharePng(bet, settlement);
                  onSharePreview({ dataUrl: png.dataUrl, fileName: png.fileName });
                } catch (err) {
                  onToast((err as Error).message);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-xs font-semibold text-primary-foreground"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden />
              生成分享长图
            </button>
            <button
              type="button"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-destructive/40 py-2 text-xs font-medium text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除此条记录
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function JcPlanDetailModal({
  plan,
  resultsMap,
  onClose,
  onUpdated,
  onDeleted,
  onToast,
}: {
  plan: JcPlanDto;
  resultsMap: Record<string, { matchId: string; home: number; away: number; halfHome?: number | null; halfAway?: number | null; status: string; manual: boolean }>;
  onClose: () => void;
  onUpdated: (plan: JcPlanDto) => void;
  onDeleted: () => void;
  onToast: (msg: string) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const settlement = settleFootballPlan(plan, resultsMap);
  const activeLegs = plan.ticket?.legs?.length ? plan.ticket.legs : plan.legs;
  const currentMult = plan.ticket?.multiple ?? plan.multiple ?? 1;

  const [spInputs, setSpInputs] = useState<string[]>(() =>
    activeLegs.map((l) => l.sp.toFixed(2)),
  );
  const [multInput, setMultInput] = useState<string>(() => String(currentMult));
  const [scoreModalMatchId, setScoreModalMatchId] = useState<string | null>(null);
  const [fullScore, setFullScore] = useState("");
  const [halfScore, setHalfScore] = useState("");

  const confirmMutation = useMutation({
    mutationFn: () =>
      jcConfirmTicket({
        id: plan.id,
        prices: spInputs.map((v) => Number(v)),
        multiple: Math.max(1, Math.round(Number(multInput) || 1)),
      }),
    onSuccess: (updated) => {
      onUpdated(updated);
      onToast("票面实际 SP 与倍数已保存");
    },
    onError: (err) => onToast(String(err)),
  });

  const scoreMutation = useMutation({
    mutationFn: async () => {
      if (!scoreModalMatchId) return;
      await jcSaveManualResult({
        match_id: scoreModalMatchId,
        full_score: fullScore,
        half_score: halfScore || null,
      });
    },
    onSuccess: () => {
      setScoreModalMatchId(null);
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      onToast("比赛赛果已录入并重算方案");
    },
    onError: (err) => onToast(String(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: () => jcDeletePlan(plan.id),
    onSuccess: onDeleted,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-4 shadow-2xl sm:rounded-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card pb-3">
          <div>
            <h3 className="text-base font-bold">
              竞彩足球 · {activeLegs.length === 1 ? "单关" : `${activeLegs.length}串1`}
            </h3>
            <p className="text-xs text-muted-foreground">
              投入 {settlement.cost} 元 · {settlement.label}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border p-1.5"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="space-y-3 py-3">
          {activeLegs.map((leg, idx) => {
            const rev = settlement.reviews[idx];
            return (
              <div
                key={`${leg.matchId}-${idx}`}
                className="space-y-1.5 rounded-lg border border-border bg-background p-3 text-xs"
              >
                <div className="flex items-center justify-between text-muted-foreground">
                  <span className="font-mono font-semibold">{leg.num}</span>
                  <span>{leg.league || "竞彩足球"}</span>
                </div>
                <div className="font-bold text-sm">
                  {leg.home} VS {leg.away}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-primary/12 px-2 py-0.5 font-semibold text-primary">
                    我选：{JC_MARKET_NAMES[leg.market]}
                    {leg.market === "hhad" ? `(${leg.line >= 0 ? "+" : ""}${leg.line})` : ""} ·{" "}
                    {leg.label} (SP {leg.sp.toFixed(2)})
                  </span>
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 font-mono font-semibold",
                      rev.state === "correct"
                        ? "bg-emerald-100 text-emerald-900"
                        : rev.state === "incorrect"
                          ? "bg-red-100 text-red-900"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {rev.actualLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setScoreModalMatchId(String(leg.matchId));
                    setFullScore(
                      rev.result ? `${rev.result.home}:${rev.result.away}` : "",
                    );
                    setHalfScore(
                      rev.result?.halfHome != null
                        ? `${rev.result.halfHome}:${rev.result.halfAway}`
                        : "",
                    );
                  }}
                  className="min-h-[30px] rounded border border-border px-2.5 text-[11px] font-medium"
                >
                  录入 / 修正比分
                </button>
              </div>
            );
          })}

          {scoreModalMatchId && (
            <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <strong className="text-xs">录入比赛比分（如 2:1）</strong>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="全场比分 如 2:1"
                  value={fullScore}
                  onChange={(e) => setFullScore(e.target.value)}
                  className="rounded border border-border bg-card px-2.5 py-1.5 text-xs"
                />
                <input
                  placeholder="半场比分（可选）"
                  value={halfScore}
                  onChange={(e) => setHalfScore(e.target.value)}
                  className="rounded border border-border bg-card px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setScoreModalMatchId(null)}
                  className="min-h-[32px] rounded border border-border px-3 text-xs"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => scoreMutation.mutate()}
                  className="min-h-[32px] rounded bg-primary px-3 text-xs font-semibold text-primary-foreground"
                >
                  保存赛果
                </button>
              </div>
            </div>
          )}

          {/* 确认实际出票票面 SP */}
          {!plan.ticket && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <strong className="text-xs font-semibold">收到实体票后确认实际出票 SP</strong>
              <div className="grid grid-cols-2 gap-2">
                {activeLegs.map((leg, i) => (
                  <label key={i} className="text-[11px] text-muted-foreground">
                    {leg.num} · {leg.label}
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={spInputs[i] ?? ""}
                      onChange={(e) =>
                        setSpInputs((prev) =>
                          prev.map((v, idx) => (idx === i ? e.target.value : v)),
                        )
                      }
                      className="mt-0.5 w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
                    />
                  </label>
                ))}
                <label className="text-[11px] text-muted-foreground">
                  实际倍数
                  <input
                    type="number"
                    min="1"
                    value={multInput}
                    onChange={(e) => setMultInput(e.target.value)}
                    className="mt-0.5 w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => confirmMutation.mutate()}
                disabled={confirmMutation.isPending}
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-border bg-secondary py-2 text-xs font-semibold"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                确认票面 SP 与倍数
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    formatFootballTicketText(plan, settlement),
                  );
                  onToast("已复制出票参考文字");
                } catch {
                  onToast("复制失败");
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-xs font-semibold text-primary-foreground"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              复制出票文字
            </button>
            <button
              type="button"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-destructive/40 py-2 text-xs font-medium text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除方案
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DeleteConfirmModal({
  targetKeys,
  onCancel,
  onDone,
  onError,
}: {
  targetKeys: string[];
  onCancel: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}): JSX.Element {
  const happyIds = targetKeys
    .filter((k) => k.startsWith("happy8:"))
    .map((k) => k.slice("happy8:".length));
  const footballIds = targetKeys
    .filter((k) => k.startsWith("football:"))
    .map((k) => k.slice("football:".length));

  const detailParts: string[] = [];
  if (happyIds.length > 0) detailParts.push(`快乐8 ${happyIds.length} 条`);
  if (footballIds.length > 0) detailParts.push(`竞彩足球 ${footballIds.length} 条`);

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (happyIds.length > 0) {
        await kl8DeleteBets(happyIds);
      }
      for (const id of footballIds) {
        await jcDeletePlan(id);
      }
    },
    onSuccess: () => {
      onDone(`已删除 ${detailParts.join("、")}`);
    },
    onError: (err) => {
      onError(String(err));
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-sm space-y-3 rounded-2xl bg-card p-5 shadow-2xl">
        <h3 className="text-base font-bold">
          {targetKeys.length === 1 ? "删除这条记录？" : "删除所选记录？"}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          将从本机与已绑定的云端账本中移除{" "}
          <strong className="text-foreground">{detailParts.join("、")}</strong>
          ，删除后无法恢复（若需备份可先导出 JSON）。
        </p>
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={confirmMutation.isPending}
            className="flex-1 rounded-lg border border-border py-2 text-xs font-medium"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => confirmMutation.mutate()}
            disabled={confirmMutation.isPending}
            className="flex-1 rounded-lg bg-destructive py-2 text-xs font-semibold text-destructive-foreground"
          >
            {confirmMutation.isPending ? "删除中…" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
}
