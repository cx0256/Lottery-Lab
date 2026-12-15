import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  CircleDot,
  Cloud,
  Copy,
  Download,
  Edit3,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Share2,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { TicketBallsView } from "@/components/RecommendationPanel";
import { Modal } from "@/components/ui/Modal";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";
import { useToast, type ToastTone } from "@/components/ui/useToast";
import {
  JC_MARKET_NAMES,
  settleFootballPlan,
} from "@/domain/footballSettlement";
import {
  computeHappy8MonthlyTrend,
  settleHappy8Plan,
} from "@/domain/happy8Prizes";
import {
  buildFootballSharePayload,
  buildHappy8SharePayload,
  buildRecommendationSharePayload,
  copyShareText,
  getShareEnvironment,
  saveShareImage,
  shareToWeChatOrSystem,
  type ShareCardPayload,
} from "@/lib/shareCard";
import {
  cloudSyncAll,
  deleteRecommendations,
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
  listRecommendations,
  listReviews,
  reviewPending,
  syncDraws,
  type JcPlanDto,
  type Kl8BetDto,
  type RecommendationDto,
  type ReviewDto,
} from "@/lib/ipc";
import { formatError } from "@/lib/errors";
import { toneLabel } from "@/lib/labels";
import { useKl8AutoSync } from "@/lib/kl8AutoSync";
import { cn } from "@/lib/utils";
import { BacktestsPage } from "@/pages/BacktestsPage";

type SourceFilter = "all" | "happy8" | "football" | "ssq" | "dlt";
type StatusFilter = "all" | "won" | "lost" | "pending";

type UnifiedLedgerRow =
  | {
      kind: "happy8";
      id: string;
      time: number;
      state: "pending" | "won" | "lost";
      label: string;
      bet: Kl8BetDto;
      kl8Settlement: ReturnType<typeof settleHappy8Plan>;
    }
  | {
      kind: "football";
      id: string;
      time: number;
      state: "pending" | "won" | "lost";
      label: string;
      plan: JcPlanDto;
      jcSettlement: ReturnType<typeof settleFootballPlan>;
    }
  | {
      kind: "ssq" | "dlt";
      id: string;
      recId: number;
      time: number;
      state: "pending" | "won" | "lost";
      label: string;
      rec: RecommendationDto;
      review: ReviewDto | null;
    };

function isRecommendationWon(
  lotteryType: string,
  review: ReviewDto,
): boolean {
  if (lotteryType === "ssq") {
    return review.secondary_hits >= 1 || review.primary_hits >= 4;
  }
  return (
    review.secondary_hits >= 2 ||
    (review.primary_hits >= 2 && review.secondary_hits >= 1) ||
    review.primary_hits >= 3
  );
}

function dateGroupLabel(ts: number): string {
  if (!ts) return "日期未知";
  const d = new Date(ts);
  const now = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  return d.getFullYear() === now.getFullYear()
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function dateGroupSub(ts: number): string {
  if (!ts) return "";
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][
    new Date(ts).getDay()
  ];
  return weekday ?? "";
}

function formatClock(ts: number): string {
  if (!ts) return "--:--";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function LedgerHubPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const isStatsView = searchParams.get("view") === "stats";
  const openKey = searchParams.get("open");
  const autoShare = searchParams.get("share") === "1";

  const switchView = (stats: boolean) => {
    setSearchParams(stats ? { view: "stats" } : {}, { replace: true });
  };

  const clearOpenParams = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete("open");
    next.delete("share");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  if (isStatsView) {
    return <StatsAndBacktestsView onBack={() => switchView(false)} />;
  }

  return (
    <UnifiedLedgerView
      onOpenStats={() => switchView(true)}
      openKey={openKey}
      autoShare={autoShare}
      onConsumeOpen={clearOpenParams}
    />
  );
}

function StatsAndBacktestsView({ onBack }: { onBack: () => void }): JSX.Element {
  const kl8Query = useQuery({
    queryKey: ["kl8", "ledger"],
    queryFn: kl8GetLedger,
    retry: 0,
  });

  const kl8Bets = useMemo(() => kl8Query.data?.bets ?? [], [kl8Query.data?.bets]);
  const kl8Draws = useMemo(() => kl8Query.data?.draws ?? {}, [kl8Query.data?.draws]);
  useKl8AutoSync(kl8Bets, kl8Draws);
  const trendBuckets = useMemo(
    () => computeHappy8MonthlyTrend(kl8Bets, kl8Draws, 6),
    [kl8Bets, kl8Draws],
  );
  const maxTrendVal = Math.max(
    10,
    ...trendBuckets.flatMap((b) => [b.spent, b.returned]),
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold hover:bg-secondary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          返回账本流水
        </button>
        <span className="text-xs font-semibold text-muted-foreground">
          统计趋势与历史回测
        </span>
      </div>

      <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
        <div className="mb-2 flex items-center justify-between text-xs">
          <strong className="text-sm font-bold">近 6 个月快乐8收支趋势</strong>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-sm bg-brand" /> 投入
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-sm bg-emerald-600" /> 奖金
            </span>
          </div>
        </div>
        {kl8Query.isLoading ? (
          <LoadingState label="正在读取近 6 个月收支…" className="border-0 bg-transparent py-6" />
        ) : kl8Query.isError ? (
          <ErrorState
            className="py-4"
            message={`收支统计读取失败：${formatError(kl8Query.error)}`}
            onRetry={() => kl8Query.refetch()}
          />
        ) : trendBuckets.some((b) => b.spent > 0) ? (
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
              const sh =
                b.spent > 0 ? Math.max(4, Math.round((b.spent / maxTrendVal) * 70)) : 0;
              const rh =
                b.returned > 0
                  ? Math.max(4, Math.round((b.returned / maxTrendVal) * 70))
                  : 0;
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
                      fill="hsl(var(--brand))"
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
        ) : (
          <p className="py-4 text-center text-xs text-muted-foreground">
            近 6 个月暂无快乐8投入数据，保存方案后将自动统计。
          </p>
        )}
      </section>

      <BacktestsPage embedded />
    </div>
  );
}

function UnifiedLedgerView({
  onOpenStats,
  openKey,
  autoShare,
  onConsumeOpen,
}: {
  onOpenStats: () => void;
  openKey: string | null;
  autoShare: boolean;
  onConsumeOpen: () => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedKl8Bet, setSelectedKl8Bet] = useState<Kl8BetDto | null>(null);
  const [selectedJcPlan, setSelectedJcPlan] = useState<JcPlanDto | null>(null);
  const [selectedRecItem, setSelectedRecItem] = useState<{
    rec: RecommendationDto;
    review: ReviewDto | null;
  } | null>(null);
  const [sharePayload, setSharePayload] = useState<ShareCardPayload | null>(null);
  const [shareNotice, setShareNotice] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [manualKl8Open, setManualKl8Open] = useState(false);
  const [manualKl8Form, setManualKl8Form] = useState({
    issue: "",
    numbersText: "",
    topPrize: "",
  });
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [batchEditing, setBatchEditing] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [swipedKey, setSwipedKey] = useState<string | null>(null);
  const [pendingDeleteKeys, setPendingDeleteKeys] = useState<string[] | null>(null);
  const swipeStartRef = useRef<{ key: string; x: number; y: number } | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();
  const say = useCallback(
    (msg: string, tone: ToastTone = "info") => showToast(msg, tone),
    [showToast],
  );

  const kl8Query = useQuery({
    queryKey: ["kl8", "ledger"],
    queryFn: kl8GetLedger,
    retry: 0,
  });

  const jcQuery = useQuery({
    queryKey: ["jc", "ledger"],
    queryFn: jcGetLedger,
    retry: 0,
  });

  const recsQuery = useQuery({
    queryKey: ["recommendations"],
    queryFn: () => listRecommendations(100),
    retry: 0,
  });

  const reviewsQuery = useQuery({
    queryKey: ["reviews"],
    queryFn: () => listReviews(200),
    retry: 0,
  });

  const kl8Bets = useMemo(() => kl8Query.data?.bets ?? [], [kl8Query.data?.bets]);
  const kl8Draws = useMemo(() => kl8Query.data?.draws ?? {}, [kl8Query.data?.draws]);
  const kl8AutoSyncing = useKl8AutoSync(kl8Bets, kl8Draws);
  const jcPlans = useMemo(() => jcQuery.data?.plans ?? [], [jcQuery.data?.plans]);
  const jcResults = useMemo(() => jcQuery.data?.results ?? {}, [jcQuery.data?.results]);
  const recs = useMemo(() => recsQuery.data ?? [], [recsQuery.data]);
  const reviewMap = useMemo(() => {
    const map = new Map<number, ReviewDto>();
    for (const r of reviewsQuery.data ?? []) {
      map.set(r.recommendation_id, r);
    }
    return map;
  }, [reviewsQuery.data]);

  const cloudConnected = Boolean(
    kl8Query.data?.cloud_connected || jcQuery.data?.cloud_connected,
  );
  const ledgerLoading =
    kl8Query.isLoading ||
    jcQuery.isLoading ||
    recsQuery.isLoading ||
    reviewsQuery.isLoading;
  const ledgerError =
    kl8Query.error ?? jcQuery.error ?? recsQuery.error ?? reviewsQuery.error;
  const refetchLedger = useCallback(() => {
    void kl8Query.refetch();
    void jcQuery.refetch();
    void recsQuery.refetch();
    void reviewsQuery.refetch();
  }, [kl8Query, jcQuery, recsQuery, reviewsQuery]);
  const hasAnyRecords = kl8Bets.length + jcPlans.length + recs.length > 0;

  const syncOfficialMutation = useMutation({
    mutationFn: async () => {
      const dates = [
        ...new Set(
          jcPlans.flatMap((p) =>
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
      const results = await Promise.allSettled([
        kl8SyncDraws(120).then(() =>
          queryClient.invalidateQueries({ queryKey: ["kl8"] }),
        ),
        jcSyncResults(dates).then(() =>
          queryClient.invalidateQueries({ queryKey: ["jc"] }),
        ),
        syncDraws(120)
          .then(() => reviewPending())
          .then(() =>
            Promise.all([
              queryClient.invalidateQueries({ queryKey: ["recommendations"] }),
              queryClient.invalidateQueries({ queryKey: ["reviews"] }),
            ]),
          ),
      ]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["kl8"] }),
        queryClient.invalidateQueries({ queryKey: ["jc"] }),
        queryClient.invalidateQueries({ queryKey: ["recommendations"] }),
        queryClient.invalidateQueries({ queryKey: ["reviews"] }),
      ]);
      const labels = ["快乐8开奖", "竞彩赛果", "双色球/大乐透开奖与复盘"];
      return results.flatMap((result, index) =>
        result.status === "rejected"
          ? [`${labels[index]}：${formatError(result.reason)}`]
          : [],
      );
    },
    onSuccess: (failures) => {
      if (failures.length > 0) {
        say(`部分同步失败：${failures.join("；")}`, "error");
      } else {
        say("已同步开奖结果并完成自动核对", "success");
      }
    },
    onError: (err) => say(formatError(err), "error"),
  });

  const cloudSyncMutation = useMutation({
    mutationFn: cloudSyncAll,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      say(res.message, "success");
    },
    onError: (err) => say(formatError(err), "error"),
  });

  const unifiedRows = useMemo<UnifiedLedgerRow[]>(() => {
    const kl8Items: UnifiedLedgerRow[] = kl8Bets.map((bet) => {
      const settlement = settleHappy8Plan(
        bet.rows,
        bet.issue ? kl8Draws[bet.issue] : null,
        bet.issue,
      );
      return {
        kind: "happy8",
        id: bet.id,
        time: bet.time,
        state: settlement.state,
        label: settlement.label,
        bet,
        kl8Settlement: settlement,
      };
    });

    const jcItems: UnifiedLedgerRow[] = jcPlans.map((plan) => {
      const settlement = settleFootballPlan(plan, jcResults);
      const normState: "pending" | "won" | "lost" =
        settlement.state === "review" ? "pending" : settlement.state;
      return {
        kind: "football",
        id: plan.id,
        time: plan.time,
        state: normState,
        label: settlement.label,
        plan,
        jcSettlement: settlement,
      };
    });

    const recItems: UnifiedLedgerRow[] = recs.map((rec) => {
      const review = reviewMap.get(rec.id) ?? null;
      const time = Date.parse(rec.created_at) || 0;
      if (!review) {
        return {
          kind: rec.lottery_type,
          id: String(rec.id),
          recId: rec.id,
          time,
          state: "pending",
          label: "待复盘",
          rec,
          review: null,
        };
      }
      const won = isRecommendationWon(rec.lottery_type, review);
      const pName = rec.lottery_type === "ssq" ? "红" : "前";
      const sName = rec.lottery_type === "ssq" ? "蓝" : "后";
      return {
        kind: rec.lottery_type,
        id: String(rec.id),
        recId: rec.id,
        time,
        state: won ? "won" : "lost",
        label: `${pName}${review.primary_hits} ${sName}${review.secondary_hits}`,
        rec,
        review,
      };
    });

    return [...kl8Items, ...jcItems, ...recItems]
      .sort((a, b) => b.time - a.time)
      .filter((item) => {
        if (sourceFilter !== "all" && item.kind !== sourceFilter) return false;
        if (statusFilter !== "all" && item.state !== statusFilter) return false;
        return true;
      });
  }, [kl8Bets, jcPlans, recs, kl8Draws, jcResults, reviewMap, sourceFilter, statusFilter]);

  const stats = useMemo(() => {
    let totalSpent = 0;
    let kl8Returned = 0;
    let jcReturned = 0;
    let pendingCount = 0;

    for (const bet of kl8Bets) {
      totalSpent += bet.rows.length * 2;
      const s = settleHappy8Plan(
        bet.rows,
        bet.issue ? kl8Draws[bet.issue] : null,
        bet.issue,
      );
      kl8Returned += s.total;
      if (s.state === "pending") pendingCount++;
    }

    for (const plan of jcPlans) {
      const s = settleFootballPlan(plan, jcResults);
      totalSpent += s.cost;
      jcReturned += s.returnAmount ?? 0;
      if (s.state === "pending" || s.state === "review") pendingCount++;
    }

    for (const rec of recs) {
      totalSpent += rec.stake_amount;
      if (!reviewMap.has(rec.id)) pendingCount++;
    }

    return {
      totalSpent,
      kl8Returned,
      totalReturned: Math.round((kl8Returned + jcReturned) * 100) / 100,
      pendingCount,
      kl8Count: kl8Bets.length,
      jcTotal: jcPlans.length,
      recsCount: recs.length,
      ssqCount: recs.filter((r) => r.lottery_type === "ssq").length,
      dltCount: recs.filter((r) => r.lottery_type === "dlt").length,
    };
  }, [kl8Bets, kl8Draws, jcPlans, jcResults, recs, reviewMap]);

  const groupedRows = useMemo(() => {
    const groups: Array<{
      key: string;
      time: number;
      rows: UnifiedLedgerRow[];
      spent: number;
      prize: number;
    }> = [];
    const index = new Map<string, (typeof groups)[number]>();
    for (const row of unifiedRows) {
      const d = row.time ? new Date(row.time) : null;
      const key = d
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
        : "unknown";
      let group = index.get(key);
      if (!group) {
        group = { key, time: row.time, rows: [], spent: 0, prize: 0 };
        index.set(key, group);
        groups.push(group);
      }
      group.rows.push(row);
      if (row.kind === "happy8") {
        group.spent += row.bet.rows.length * 2;
        group.prize += row.kl8Settlement.total;
      } else if (row.kind === "football") {
        group.spent += row.jcSettlement.cost;
        group.prize += row.jcSettlement.returnAmount ?? 0;
      } else {
        group.spent += row.rec.stake_amount;
      }
    }
    return groups;
  }, [unifiedRows]);

  const manualKl8Mutation = useMutation({
    mutationFn: async () => {
      const issue = manualKl8Form.issue.trim();
      if (!/^20\d{5}$/.test(issue)) {
        throw new Error("请输入正确的 7 位期号（例如 2026120）");
      }
      const nums = manualKl8Form.numbersText
        .split(/[\s,，、]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 80);
      if (new Set(nums).size !== 20) {
        throw new Error("请填写 20 个 1–80 之间且不重复的开奖号码");
      }
      const top = manualKl8Form.topPrize.trim()
        ? Number(manualKl8Form.topPrize.trim())
        : null;
      return kl8SaveManualDraw({
        issue,
        numbers: nums,
        top,
      });
    },
    onSuccess: (d) => {
      setManualKl8Open(false);
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      say(`已录入第 ${d.issue} 期开奖号码并重算奖金`, "success");
    },
    onError: (err) => say(formatError(err), "error"),
  });

  const rowKeyOf = useCallback(
    (row: UnifiedLedgerRow) =>
      row.kind === "ssq" || row.kind === "dlt"
        ? `rec:${row.recId}`
        : `${row.kind}:${row.id}`,
    [],
  );

  const openRowShare = useCallback(async (row: UnifiedLedgerRow) => {
    try {
      setShareNotice("");
      let payload: ShareCardPayload;
      if (row.kind === "happy8") {
        payload = await buildHappy8SharePayload(row.bet, row.kl8Settlement);
      } else if (row.kind === "football") {
        payload = await buildFootballSharePayload(row.plan, row.jcSettlement);
      } else {
        payload = await buildRecommendationSharePayload(row.rec, row.review);
      }
      setSharePayload(payload);
    } catch (err) {
      say(formatError(err), "error");
    }
  }, [say]);

  useEffect(() => {
    if (!openKey) return;
    const matched = unifiedRows.find((r) => rowKeyOf(r) === openKey);
    if (!matched) return;
    onConsumeOpen();
    if (autoShare) {
      void openRowShare(matched);
    } else if (matched.kind === "happy8") {
      setSelectedKl8Bet(matched.bet);
    } else if (matched.kind === "football") {
      setSelectedJcPlan(matched.plan);
    } else {
      setSelectedRecItem({ rec: matched.rec, review: matched.review });
    }
  }, [openKey, autoShare, unifiedRows, rowKeyOf, openRowShare, onConsumeOpen]);

  return (
    <div className="space-y-3.5">
      {/* 账本总览横幅 */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand to-brand-strong p-4 text-white shadow-brand">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-16 -left-10 h-36 w-36 rounded-full bg-white/5"
        />
        <div className="relative z-10 flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold tracking-wide text-white/75">
              累计投入（元）
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-[30px] font-extrabold leading-none tabular-nums">
                {stats.totalSpent}
              </span>
              <span className="text-xs font-medium text-white/75">元</span>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white/90">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                kl8AutoSyncing ? "animate-pulse bg-amber-300" : "bg-emerald-300",
              )}
              aria-hidden
            />
            {kl8AutoSyncing
              ? "开奖更新中…"
              : kl8Query.data?.last_sync_at
                ? `已同步 ${kl8Query.data.last_sync_at.slice(5, 16)}`
                : cloudConnected
                  ? "云端已连接"
                  : "本地模式"}
          </span>
        </div>

        <div className="relative z-10 mt-3.5 grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-white/15 px-3 py-2.5">
            <div className="text-[11px] text-white/75">累计奖金</div>
            <div className="mt-1 font-mono text-lg font-bold leading-none tabular-nums text-amber-200">
              {stats.totalReturned}
              <span className="ml-0.5 text-[11px] font-medium text-amber-100/80">元</span>
            </div>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2.5">
            <div className="text-[11px] text-white/75">待开奖</div>
            <div className="mt-1 font-mono text-lg font-bold leading-none tabular-nums">
              {stats.pendingCount}
              <span className="ml-0.5 text-[11px] font-medium text-white/75">笔</span>
            </div>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2.5">
            <div className="text-[11px] text-white/75">记录总数</div>
            <div className="mt-1 font-mono text-lg font-bold leading-none tabular-nums">
              {stats.kl8Count + stats.jcTotal + stats.recsCount}
              <span className="ml-0.5 text-[11px] font-medium text-white/75">笔</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-white/15 pt-2.5 text-[11px] text-white/80">
          <span>
            快乐8 {stats.kl8Count} · 竞彩 {stats.jcTotal} · 双色/大乐 {stats.recsCount}
          </span>
          <span>
            {stats.pendingCount > 0 ? `还有 ${stats.pendingCount} 笔待开奖` : "全部记录已核对"}
          </span>
        </div>
      </section>

      {/* 四宫格快捷操作 */}
      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => syncOfficialMutation.mutate()}
          disabled={syncOfficialMutation.isPending}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-1 py-3 shadow-card transition active:scale-[0.97] disabled:opacity-60"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-soft text-brand">
            <RefreshCw
              className={cn("h-4 w-4", syncOfficialMutation.isPending && "animate-spin")}
              aria-hidden
            />
          </span>
          <span className="text-[11px] font-semibold text-foreground">
            {syncOfficialMutation.isPending ? "核对中…" : "核对开奖"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate("/")}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-1 py-3 shadow-card transition active:scale-[0.97]"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-50 text-emerald-600">
            <Plus className="h-4 w-4" aria-hidden />
          </span>
          <span className="text-[11px] font-semibold text-foreground">记一笔</span>
        </button>

        <button
          type="button"
          onClick={onOpenStats}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-1 py-3 shadow-card transition active:scale-[0.97]"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-sky-50 text-sky-600">
            <BarChart3 className="h-4 w-4" aria-hidden />
          </span>
          <span className="text-[11px] font-semibold text-foreground">统计回测</span>
        </button>

        <button
          type="button"
          onClick={() => setMoreMenuOpen(true)}
          aria-label="更多账本管理"
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card px-1 py-3 shadow-card transition active:scale-[0.97]"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-muted text-muted-foreground">
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </span>
          <span className="text-[11px] font-semibold text-foreground">更多管理</span>
        </button>
      </div>

      {/* 筛选区 */}
      <div className="space-y-2.5 rounded-2xl border border-border bg-card p-3 shadow-card">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {(
            [
              ["all", "全部", stats.kl8Count + stats.jcTotal + stats.recsCount],
              ["happy8", "快乐8", stats.kl8Count],
              ["football", "竞彩", stats.jcTotal],
              ["ssq", "双色球", stats.ssqCount],
              ["dlt", "大乐透", stats.dltCount],
            ] as const
          ).map(([k, label, count]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setSourceFilter(k);
                setSelectedKeys([]);
                setSwipedKey(null);
              }}
              className={cn(
                "inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium transition",
                sourceFilter === k
                  ? "border-brand bg-brand text-white shadow-sm"
                  : "border-border bg-background text-muted-foreground",
              )}
            >
              {label}
              <span
                className={cn(
                  "font-mono text-[10px] font-bold",
                  sourceFilter === k ? "text-white/80" : "text-muted-foreground/80",
                )}
              >
                {count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="grid flex-1 grid-cols-4 gap-1 rounded-xl bg-muted p-1">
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
                  "min-h-[32px] rounded-lg px-1 text-[11.5px] font-medium transition",
                  statusFilter === k
                    ? "bg-card font-semibold text-foreground shadow-sm"
                    : "text-muted-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {batchEditing && (
            <button
              type="button"
              onClick={() => {
                setBatchEditing(false);
                setSelectedKeys([]);
              }}
              className="min-h-[32px] shrink-0 rounded-lg bg-brand px-3 text-xs font-semibold text-white"
            >
              完成
            </button>
          )}
        </div>
      </div>

      {/* 四彩种统一时间轴列表（按日期分组） */}
      {ledgerError && hasAnyRecords && (
        <ErrorState
          className="py-3"
          message={`部分账本数据刷新失败：${formatError(ledgerError)}`}
          onRetry={refetchLedger}
        />
      )}
      {ledgerLoading && unifiedRows.length === 0 ? (
        <LoadingState label="正在读取本地账本…" />
      ) : ledgerError && !hasAnyRecords ? (
        <ErrorState
          message={`账本读取失败：${formatError(ledgerError)}`}
          onRetry={refetchLedger}
        />
      ) : unifiedRows.length === 0 ? (
        <EmptyState
          title={hasAnyRecords ? "当前筛选下暂无记录" : "账本还是空的"}
          description={
            hasAnyRecords
              ? "换一个彩种或状态筛选试试。"
              : "去「选号」生成并保存一注，或去「足彩」保存竞彩方案，开奖后会自动核对中奖。"
          }
          action={
            !hasAnyRecords ? (
              <button
                type="button"
                onClick={() => navigate("/")}
                className="mt-1 min-h-[36px] rounded-lg bg-brand px-4 text-xs font-semibold text-brand-foreground transition hover:brightness-105"
              >
                去选号
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className={cn("space-y-4", batchEditing && "pb-20")}>
          {groupedRows.map((group) => (
            <section key={group.key} className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  {dateGroupLabel(group.time)}
                  <span className="font-normal text-muted-foreground">
                    {dateGroupSub(group.time)}
                  </span>
                </span>
                <span className="font-mono text-muted-foreground">
                  支出 {group.spent} 元
                  {group.prize > 0 ? ` · 中奖 ${group.prize} 元` : ""}
                </span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                {group.rows.map((row, idx) => {
                  const rowKey = rowKeyOf(row);
                  const isSwiped = !batchEditing && swipedKey === rowKey;
                  const isChecked = selectedKeys.includes(rowKey);
                  const timeStr = formatClock(row.time);
                  const isWon = row.state === "won";
                  const isPending = row.state === "pending";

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
                    if (
                      batchEditing ||
                      !swipeStartRef.current ||
                      swipeStartRef.current.key !== rowKey
                    ) {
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
                      className={cn(
                        "relative overflow-hidden",
                        idx > 0 && "border-t border-border/60",
                      )}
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
                          "relative z-10 flex items-center gap-1.5 bg-card py-3 pl-3 pr-2 transition-transform duration-200",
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
                            } else if (row.kind === "football") {
                              setSelectedJcPlan(row.plan);
                            } else {
                              setSelectedRecItem({ rec: row.rec, review: row.review });
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          {batchEditing && (
                            <span
                              aria-hidden
                              className={cn(
                                "grid h-5 w-5 shrink-0 place-items-center rounded-md border text-xs font-bold",
                                isChecked
                                  ? "border-brand bg-brand text-white"
                                  : "border-border bg-background text-transparent",
                              )}
                            >
                              ✓
                            </span>
                          )}

                          {row.kind === "happy8" ? (
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-brand-soft px-1.5 py-0.5 text-[10px] font-bold text-brand">
                                  <Sparkles className="h-2.5 w-2.5" aria-hidden />
                                  快乐8
                                </span>
                                <span className="truncate font-mono text-[15px] font-bold leading-tight">
                                  {row.bet.issue ? `${row.bet.issue}期` : "草稿·期号待确认"}
                                </span>
                              </div>
                              <div className="truncate font-mono text-[11.5px] text-muted-foreground">
                                {timeStr} · {row.bet.rows.length} 注 · 投入{" "}
                                {row.bet.rows.length * 2} 元
                              </div>
                            </div>
                          ) : row.kind === "football" ? (
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
                                  <Trophy className="h-2.5 w-2.5" aria-hidden />
                                  竞彩
                                </span>
                                <span className="truncate font-mono text-[15px] font-bold leading-tight">
                                  {row.plan.legs.length === 1
                                    ? "单关"
                                    : `${row.plan.legs.length}串1`}{" "}
                                  · {row.plan.ticket?.multiple ?? row.plan.multiple ?? 1}倍
                                </span>
                                {row.plan.ticket && (
                                  <span className="shrink-0 rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-medium text-emerald-800">
                                    已确认
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[11.5px] text-muted-foreground">
                                {timeStr} · {row.plan.legs.map((l) => l.home).join(" / ")}
                              </div>
                            </div>
                          ) : (
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    "inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold",
                                    row.kind === "ssq"
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-sky-100 text-sky-700",
                                  )}
                                >
                                  <CircleDot className="h-2.5 w-2.5" aria-hidden />
                                  {row.kind === "ssq" ? "双色球" : "大乐透"}
                                </span>
                                <span className="truncate font-mono text-[15px] font-bold leading-tight">
                                  {row.rec.target_issue}期
                                </span>
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                                  {row.rec.stake_amount} 元
                                </span>
                              </div>
                              <div className="truncate font-mono text-[11.5px] text-muted-foreground">
                                {timeStr} · {row.rec.ticket_text}
                              </div>
                            </div>
                          )}

                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-bold",
                              isWon
                                ? "bg-win-soft text-win"
                                : isPending
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-muted text-muted-foreground",
                            )}
                          >
                            {row.label}
                          </span>
                        </button>

                        {!batchEditing && (
                          <div className="flex shrink-0 items-center">
                            <button
                              type="button"
                              aria-label="分享此条记录到微信"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSwipedKey(null);
                                void openRowShare(row);
                              }}
                              className="grid h-8 w-8 min-h-[32px] place-items-center rounded-lg text-brand transition active:bg-brand-soft"
                            >
                              <Share2 className="h-[15px] w-[15px]" aria-hidden />
                            </button>
                            <button
                              type="button"
                              aria-label="删除此条记录"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSwipedKey(null);
                                setPendingDeleteKeys([rowKey]);
                              }}
                              className="grid h-8 w-8 min-h-[32px] place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-destructive/10 hover:text-destructive active:bg-destructive/10"
                            >
                              <Trash2 className="h-[15px] w-[15px]" aria-hidden />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* 批量编辑底部吸底栏 */}
      {batchEditing && (
        <div className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 mx-auto flex max-w-2xl items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 p-3 shadow-xl backdrop-blur md:bottom-4">
          <span className="text-xs font-medium">
            已选 <strong className="font-mono text-brand">{selectedKeys.length}</strong> /{" "}
            {unifiedRows.length} 条
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const allKeys = unifiedRows.map(rowKeyOf);
                const allChecked =
                  allKeys.length > 0 && allKeys.every((k) => selectedKeys.includes(k));
                setSelectedKeys(allChecked ? [] : allKeys);
              }}
              className="min-h-[36px] rounded-lg border border-border px-3 text-xs font-medium"
            >
              {unifiedRows.length > 0 &&
              unifiedRows.every((r) => selectedKeys.includes(rowKeyOf(r)))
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

      {/* 隐藏文件导入框 */}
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
            say(`备份文件解析失败：${formatError(err)}`, "error");
          }
        }}
      />

      {/* 「更多管理」底部抽屉 */}
      {moreMenuOpen && (
        <Modal
          onClose={() => setMoreMenuOpen(false)}
          ariaLabel="账本数据管理"
          size="md"
          className="space-y-2 overflow-y-auto p-4"
        >
            <div className="mb-2 flex items-center justify-between border-b border-border pb-2.5">
              <strong className="text-sm font-bold">账本数据管理</strong>
              <button
                type="button"
                onClick={() => setMoreMenuOpen(false)}
                aria-label="关闭账本管理弹窗"
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {cloudConnected ? (
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  cloudSyncMutation.mutate();
                }}
                disabled={cloudSyncMutation.isPending}
                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 text-left text-xs font-semibold"
              >
                <Cloud className="h-4 w-4 text-primary" aria-hidden />
                云端 D1 双向同步
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  navigate("/settings");
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 text-left text-xs font-semibold"
              >
                <Cloud className="h-4 w-4 text-primary" aria-hidden />
                绑定云端 D1 多端互通
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen(false);
                setManualKl8Open(true);
              }}
              className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 text-left text-xs font-semibold"
            >
              <Edit3 className="h-4 w-4 text-primary" aria-hidden />
              手动录入快乐8开奖号码
            </button>

            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen(false);
                setBatchEditing((prev) => !prev);
                setSelectedKeys([]);
                setSwipedKey(null);
              }}
              className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-3.5 text-left text-xs font-semibold"
            >
              <CheckSquare className="h-4 w-4 text-primary" aria-hidden />
              {batchEditing ? "退出批量删除" : "批量选择删除记录"}
            </button>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  const payload = {
                    format: "pocket-unified-backup-v1",
                    exportedAt: new Date().toISOString(),
                    happy8Bets: kl8Bets,
                    happy8Draws: kl8Draws,
                    footballPlans: jcPlans,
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
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-border bg-background text-xs font-medium"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                导出 JSON 备份
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  backupFileRef.current?.click();
                }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-border bg-background text-xs font-medium"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden />
                恢复 JSON 备份
              </button>
            </div>
        </Modal>
      )}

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
            queryClient.invalidateQueries({ queryKey: ["recommendations"] });
            queryClient.invalidateQueries({ queryKey: ["reviews"] });
            say(msg, "success");
          }}
          onError={(err) => say(err, "error")}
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
          onSharePayload={(payload) => {
            setSelectedKl8Bet(null);
            setShareNotice("");
            setSharePayload(payload);
          }}
          onDeleted={() => {
            setSelectedKl8Bet(null);
            queryClient.invalidateQueries({ queryKey: ["kl8"] });
            say("已删除快乐8记录", "success");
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
          onSharePayload={(payload) => {
            setSelectedJcPlan(null);
            setShareNotice("");
            setSharePayload(payload);
          }}
          onUpdated={(updated) => {
            setSelectedJcPlan(updated);
            queryClient.invalidateQueries({ queryKey: ["jc"] });
          }}
          onDeleted={() => {
            setSelectedJcPlan(null);
            queryClient.invalidateQueries({ queryKey: ["jc"] });
            say("已删除竞彩足球方案", "success");
          }}
          onToast={say}
        />
      )}

      {/* 双色球/大乐透详情抽屉 */}
      {selectedRecItem && (
        <RecommendationDetailModal
          rec={selectedRecItem.rec}
          review={selectedRecItem.review}
          onClose={() => setSelectedRecItem(null)}
          onSharePayload={(payload) => {
            setSelectedRecItem(null);
            setShareNotice("");
            setSharePayload(payload);
          }}
          onDeleted={() => {
            setSelectedRecItem(null);
            queryClient.invalidateQueries({ queryKey: ["recommendations"] });
            queryClient.invalidateQueries({ queryKey: ["reviews"] });
            say("已删除选号记录", "success");
          }}
          onToast={say}
        />
      )}

      {/* 统一微信/系统分享弹窗（内部图片区域可滚动，底部按钮始终钉死可见） */}
      {sharePayload && (() => {
        const shareEnv = getShareEnvironment();
        return (
          <Modal
            onClose={() => {
              setSharePayload(null);
              setShareNotice("");
              setShareBusy(false);
            }}
            ariaLabel="分享选号单到微信"
            variant="center"
            size="md"
            zIndex={60}
            className="p-4"
          >
              <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold">分享选号单到微信</h3>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {sharePayload.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSharePayload(null);
                    setShareNotice("");
                    setShareBusy(false);
                  }}
                  aria-label="关闭分享预览"
                  className="shrink-0 rounded-lg border border-border p-1.5"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-muted/35 p-2">
                <img
                  src={sharePayload.dataUrl}
                  alt={sharePayload.title}
                  className="w-full rounded-lg"
                />
              </div>

              <div className="mt-3 shrink-0 space-y-2 border-t border-border pt-3">
                {shareNotice ? (
                  <p className="rounded-lg bg-emerald-50 px-3 py-2 text-center text-xs font-medium text-emerald-900">
                    {shareNotice}
                  </p>
                ) : (
                  <p className="text-center text-[11px] leading-snug text-muted-foreground">
                    {shareEnv === "desktop-web"
                      ? "电脑网页版点下方按钮可将图片复制到剪贴板，在微信窗口按 Ctrl+V 发送（手机安装 APK 后可一键直唤微信）"
                      : "手机可直接点下方「分享到微信」，或长按上方图片保存发送"}
                  </p>
                )}

                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={async () => {
                    setShareBusy(true);
                    try {
                      const msg = await shareToWeChatOrSystem(sharePayload);
                      setShareNotice(msg);
                    } catch (err) {
                      setShareNotice(formatError(err, "分享失败，请使用保存图片或复制文字"));
                    } finally {
                      setShareBusy(false);
                    }
                  }}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
                >
                  <Share2 className="h-4 w-4" aria-hidden />
                  {shareBusy
                    ? "处理中…"
                    : shareEnv === "desktop-web"
                      ? "复制选号图发微信（Ctrl+V）"
                      : "分享到微信 / 系统分享"}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const msg = saveShareImage(sharePayload);
                      setShareNotice(msg);
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-border text-xs font-medium"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    保存图片
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await copyShareText(sharePayload.text);
                        setShareNotice("已复制完整号码文字，可切到微信粘贴发送");
                      } catch (err) {
                        setShareNotice(formatError(err));
                      }
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-border text-xs font-medium"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                    复制文字
                  </button>
                </div>
              </div>
          </Modal>
        );
      })()}

      {/* 手动录入快乐8开奖弹窗 */}
      {manualKl8Open && (
        <Modal
          onClose={() => setManualKl8Open(false)}
          ariaLabel="录入快乐8官方开奖号码"
          size="md"
          className="overflow-y-auto p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              manualKl8Mutation.mutate();
            }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">录入快乐8官方开奖号码</h3>
              <button
                type="button"
                onClick={() => setManualKl8Open(false)}
                aria-label="关闭手动录奖"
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
        </Modal>
      )}
    </div>
  );
}

function RecommendationDetailModal({
  rec,
  review,
  onClose,
  onSharePayload,
  onDeleted,
  onToast,
}: {
  rec: RecommendationDto;
  review: ReviewDto | null;
  onClose: () => void;
  onSharePayload: (payload: ShareCardPayload) => void;
  onDeleted: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}): JSX.Element {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: () => deleteRecommendations([rec.id]),
    onSuccess: onDeleted,
    onError: (err) => onToast(formatError(err), "error"),
  });

  const lotteryLabel = rec.lottery_type === "ssq" ? "双色球" : "大乐透";
  const pName = rec.lottery_type === "ssq" ? "红" : "前";
  const sName = rec.lottery_type === "ssq" ? "蓝" : "后";

  return (
    <Modal
      onClose={onClose}
      ariaLabel="双色球/大乐透记录详情"
      size="lg"
      className="overflow-y-auto p-4"
    >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card pb-3">
          <div>
            <h3 className="text-base font-bold">
              {lotteryLabel} · 第 {rec.target_issue} 期
            </h3>
            <p className="text-xs text-muted-foreground">
              投入 {rec.stake_amount} 元 · 评分 {rec.heuristic_score.toFixed(2)} ·{" "}
              {toneLabel(rec.parsed_request.tone as string)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            className="rounded-lg border border-border p-1.5"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="space-y-3 py-3">
          <TicketBallsView
            ticket={rec.recommended_numbers}
            fallbackText={rec.ticket_text}
          />

          <div className="rounded-lg border border-border bg-background p-3 text-xs">
            <div className="font-semibold">开奖复盘状态</div>
            {review ? (
              <p className="mt-1 text-muted-foreground">
                命中 {pName} {review.primary_hits} · {sName} {review.secondary_hits}
                {review.notes ? ` · ${review.notes}` : ""}
              </p>
            ) : (
              <p className="mt-1 text-muted-foreground">
                尚未复盘，开奖后在账本顶部点「核对开奖与赛果」自动结算。
              </p>
            )}
          </div>

          <div className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed whitespace-pre-wrap">
            {rec.analysis.markdown}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                try {
                  const payload = await buildRecommendationSharePayload(rec, review);
                  onSharePayload(payload);
                } catch (err) {
                  onToast(formatError(err), "error");
                }
              }}
              className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white"
            >
              <Share2 className="h-3.5 w-3.5" aria-hidden />
              分享到微信
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await copyShareText(rec.ticket_text);
                  onToast("已复制号码");
                } catch {
                  onToast("复制失败");
                }
              }}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-border text-xs font-medium"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              复制号码
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-destructive/40 text-xs font-medium text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除此条
            </button>
            {confirmDelete && (
              <div className="col-span-2 space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
                <p className="font-medium text-destructive">删除后无法恢复，确定删除？</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg border border-border bg-card font-medium"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate()}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg bg-destructive font-semibold text-destructive-foreground disabled:opacity-50"
                  >
                    {deleteMutation.isPending ? "删除中…" : "确认删除"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
    </Modal>
  );
}

function Kl8DetailModal({
  bet,
  draw,
  onClose,
  onManualDraw,
  onSharePayload,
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
  onSharePayload: (payload: ShareCardPayload) => void;
  onDeleted: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}): JSX.Element {
  const settlement = settleHappy8Plan(bet.rows, draw ?? null, bet.issue);
  const drawnSet = new Set(draw?.numbers ?? []);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: () => kl8DeleteBets([bet.id]),
    onSuccess: onDeleted,
    onError: (err) => onToast(formatError(err), "error"),
  });

  return (
    <Modal
      onClose={onClose}
      ariaLabel="快乐8记录详情"
      size="lg"
      className="overflow-y-auto p-4"
    >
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
            aria-label="关闭快乐8详情"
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
                  const payload = await buildHappy8SharePayload(bet, settlement);
                  onSharePayload(payload);
                } catch (err) {
                  onToast(formatError(err), "error");
                }
              }}
              className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white"
            >
              <Share2 className="h-3.5 w-3.5" aria-hidden />
              分享到微信
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const payload = await buildHappy8SharePayload(bet, settlement);
                  await copyShareText(payload.text);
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
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-destructive/40 py-2 text-xs font-medium text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除此条
            </button>
            {confirmDelete && (
              <div className="col-span-2 space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
                <p className="font-medium text-destructive">删除后无法恢复，确定删除？</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg border border-border bg-card font-medium"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate()}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg bg-destructive font-semibold text-destructive-foreground disabled:opacity-50"
                  >
                    {deleteMutation.isPending ? "删除中…" : "确认删除"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
    </Modal>
  );
}

function JcPlanDetailModal({
  plan,
  resultsMap,
  onClose,
  onSharePayload,
  onUpdated,
  onDeleted,
  onToast,
}: {
  plan: JcPlanDto;
  resultsMap: Record<
    string,
    {
      matchId: string;
      home: number;
      away: number;
      halfHome?: number | null;
      halfAway?: number | null;
      status: string;
      manual: boolean;
    }
  >;
  onClose: () => void;
  onSharePayload: (payload: ShareCardPayload) => void;
  onUpdated: (plan: JcPlanDto) => void;
  onDeleted: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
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
    mutationFn: () => {
      const prices = spInputs.map((v) => Number(v));
      if (prices.some((v) => !Number.isFinite(v) || v < 1)) {
        throw new Error("请填写每个关次实际出票 SP（不小于 1）");
      }
      const multiple = Math.max(1, Math.round(Number(multInput) || 1));
      if (!Number.isFinite(Number(multInput)) || multiple < 1) {
        throw new Error("请填写正确的实际倍数");
      }
      return jcConfirmTicket({ id: plan.id, prices, multiple });
    },
    onSuccess: (updated) => {
      onUpdated(updated);
      onToast("票面实际 SP 与倍数已保存");
    },
    onError: (err) => onToast(formatError(err), "error"),
  });

  const scoreMutation = useMutation({
    mutationFn: async () => {
      if (!scoreModalMatchId) return;
      const full = fullScore.trim();
      if (!/^\d{1,2}\s*[:：-]\s*\d{1,2}$/.test(full)) {
        throw new Error("请按「2:1」格式填写全场比分");
      }
      const half = halfScore.trim();
      if (half && !/^\d{1,2}\s*[:：-]\s*\d{1,2}$/.test(half)) {
        throw new Error("半场比分格式不正确，请按「1:0」格式填写或留空");
      }
      await jcSaveManualResult({
        match_id: scoreModalMatchId,
        full_score: full,
        half_score: half || null,
      });
    },
    onSuccess: () => {
      setScoreModalMatchId(null);
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      onToast("比赛赛果已录入并重算方案");
    },
    onError: (err) => onToast(formatError(err), "error"),
  });

  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteMutation = useMutation({
    mutationFn: () => jcDeletePlan(plan.id),
    onSuccess: onDeleted,
    onError: (err) => onToast(formatError(err), "error"),
  });

  return (
    <Modal
      onClose={onClose}
      ariaLabel="竞彩足球方案详情"
      size="lg"
      className="overflow-y-auto p-4"
    >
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
            aria-label="关闭竞彩详情"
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
                  const payload = await buildFootballSharePayload(plan, settlement);
                  onSharePayload(payload);
                } catch (err) {
                  onToast(formatError(err), "error");
                }
              }}
              className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white"
            >
              <Share2 className="h-3.5 w-3.5" aria-hidden />
              分享到微信
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const payload = await buildFootballSharePayload(plan, settlement);
                  await copyShareText(payload.text);
                  onToast("已复制出票参考文字");
                } catch {
                  onToast("复制失败");
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border py-2 text-xs font-medium"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              复制出票文字
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-destructive/40 py-2 text-xs font-medium text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              删除方案
            </button>
            {confirmDelete && (
              <div className="col-span-2 space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
                <p className="font-medium text-destructive">删除后无法恢复，确定删除？</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg border border-border bg-card font-medium"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate()}
                    disabled={deleteMutation.isPending}
                    className="min-h-[36px] flex-1 rounded-lg bg-destructive font-semibold text-destructive-foreground disabled:opacity-50"
                  >
                    {deleteMutation.isPending ? "删除中…" : "确认删除"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
    </Modal>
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
  const recIds = targetKeys
    .filter((k) => k.startsWith("rec:"))
    .map((k) => Number(k.slice("rec:".length)))
    .filter((id) => Number.isInteger(id) && id > 0);

  const detailParts: string[] = [];
  if (happyIds.length > 0) detailParts.push(`快乐8 ${happyIds.length} 条`);
  if (footballIds.length > 0) detailParts.push(`竞彩足球 ${footballIds.length} 条`);
  if (recIds.length > 0) detailParts.push(`双色/大乐 ${recIds.length} 条`);

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (happyIds.length > 0) {
        await kl8DeleteBets(happyIds);
      }
      for (const id of footballIds) {
        await jcDeletePlan(id);
      }
      if (recIds.length > 0) {
        await deleteRecommendations(recIds);
      }
    },
    onSuccess: () => {
      onDone(`已删除 ${detailParts.join("、")}`);
    },
    onError: (err) => {
      onError(formatError(err));
    },
  });

  return (
    <Modal
      onClose={onCancel}
      ariaLabel="确认删除记录"
      variant="center"
      size="sm"
      className="space-y-3 p-5"
      dismissOnBackdrop={!confirmMutation.isPending}
    >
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
    </Modal>
  );
}
