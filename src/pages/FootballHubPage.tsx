import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  ChevronUp,
  Cloud,
  Globe,
  ListChecks,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import {
  JC_MARKET_CODES,
  JC_MARKET_NAMES,
  jcEstimateBonus,
  type JcMarketKey,
  jcOptionLabel,
  jcValidateSelection,
} from "@/domain/footballSettlement";
import {
  cloudGetStatus,
  cloudProxy,
  jcFetchFeed,
  jcSavePlan,
  type JcPlanLeg,
} from "@/lib/ipc";
import { Modal } from "@/components/ui/Modal";
import { ErrorState } from "@/components/ui/StateViews";
import { useToast, type ToastTone } from "@/components/ui/useToast";
import { formatError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { WorldCupPage } from "@/pages/WorldCupPage";

type HubTab = "matches" | "ai" | "worldcup";

interface RawPoolRow {
  poolCode?: string;
  poolStatus?: string;
  bettingSingle?: number | string;
  bettingAllup?: number | string;
  poolCloseDate?: string;
  poolCloseTime?: string;
}

interface RawMatch {
  matchId: number | string;
  matchNumStr: string;
  businessDate: string;
  matchDate: string;
  matchTime: string;
  matchStatus: string;
  isHide?: boolean;
  leagueAbbName?: string;
  homeTeamAbbName: string;
  awayTeamAbbName: string;
  poolList?: RawPoolRow[];
  had?: Record<string, string | number>;
  hhad?: Record<string, string | number>;
  crs?: Record<string, string | number>;
  ttg?: Record<string, string | number>;
  hafu?: Record<string, string | number>;
}

interface CloudAiStatus {
  available?: boolean;
  storageReady?: boolean;
  message?: string;
  providers?: Array<{
    id: string;
    name: string;
    enabled: boolean;
    hasApiKey: boolean;
    searchMode: string;
    models: Array<{ id: string; name: string }>;
  }>;
  settings?: {
    defaultProviderId?: string;
    defaultModelId?: string;
    search?: { hasApiKey?: boolean };
  };
}

interface CloudAiJobSummary {
  id: string;
  status: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  message: string;
  matchCount?: number;
  providerName?: string;
  modelId?: string;
  events?: Array<{ text: string }>;
  fixtures?: RawMatch[];
  report?: {
    provider?: string;
    model?: string;
    cutoff?: number;
    spFetchedAt?: number;
    overallVerification?: string;
    summary?: string;
    gaps?: string[];
    recheck?: string[];
    matches?: Array<{
      fixture: RawMatch;
      candidates: unknown[];
      verification?: string;
      bestMarket?: string;
      bestOption?: string;
      form?: string;
      mainScore?: string;
      upsetScenario?: string;
      confidence?: string;
      risk?: string;
      gaps?: string[];
    }>;
    plans?: Array<{
      key: string;
      name: string;
      target: number;
      odds: number;
      uncappedReturn: number;
      estimatedReturn: number;
      reason?: string;
      duplicateOf?: string;
      decisionBased?: boolean;
      upgradeNote?: string;
      legs?: JcPlanLeg[];
    }>;
  };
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

function kickoffMs(m: RawMatch): number {
  return Date.parse(`${m.matchDate}T${m.matchTime}+08:00`);
}

function getOdds(m: RawMatch, market: JcMarketKey, code: string): number | null {
  const val = Number(m[market]?.[code]);
  return Number.isFinite(val) && val >= 1 ? val : null;
}

function getPools(m: RawMatch, market: JcMarketKey): RawPoolRow[] {
  return (m.poolList ?? []).filter(
    (r) => (r.poolCode ?? "").toLowerCase() === market && r.poolStatus === "Selling",
  );
}

function isMarketAvailable(m: RawMatch, market: JcMarketKey): boolean {
  return (
    m.matchStatus === "Selling" &&
    kickoffMs(m) > Date.now() &&
    getPools(m, market).some(
      (r) => Number(r.bettingAllup) === 1 || Number(r.bettingSingle) === 1,
    )
  );
}

function impliedProbabilities(m: RawMatch) {
  const codes = ["h", "d", "a"] as const;
  const odds = codes.map((c) => getOdds(m, "had", c));
  if (odds.some((v) => !v)) return null;
  const invSum = odds.reduce<number>((acc, v) => acc + 1 / (v as number), 0);
  return codes
    .map((c, idx) => ({
      code: c,
      sp: odds[idx] as number,
      pct: ((1 / (odds[idx] as number)) / invSum) * 100,
    }))
    .sort((a, b) => b.pct - a.pct);
}

function parseTabParam(raw: string | null): HubTab {
  if (raw === "ai" || raw === "worldcup") return raw;
  return "matches";
}

export function FootballHubPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTabParam(searchParams.get("tab"));
  const { showToast } = useToast();

  const switchTab = (next: HubTab) => {
    setSearchParams(next === "matches" ? {} : { tab: next }, { replace: true });
  };

  const say = (msg: string, tone: ToastTone = "info") => showToast(msg, tone);

  const feedQuery = useQuery({
    queryKey: ["jc", "feed"],
    queryFn: jcFetchFeed,
    staleTime: 60_000,
    retry: 0,
  });

  const allMatches = useMemo<RawMatch[]>(() => {
    const raw = feedQuery.data as {
      value?: { matchInfoList?: Array<{ subMatchList?: RawMatch[] }> };
    } | null;
    return (raw?.value?.matchInfoList ?? [])
      .flatMap((g) => g.subMatchList ?? [])
      .filter((m) => !m.isHide);
  }, [feedQuery.data]);

  return (
    <div className="space-y-4">
      {/* 顶部三段标签：在售选单 / AI 三档串关 / 世界杯 */}
      <div
        className="grid grid-cols-3 gap-1 rounded-2xl border border-border bg-card p-1 shadow-card"
        role="tablist"
        aria-label="足彩功能切换"
      >
        {(
          [
            ["matches", "在售选单", ListChecks],
            ["ai", "AI 三档串关", Sparkles],
            ["worldcup", "世界杯", Globe],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => switchTab(key)}
            className={cn(
              "inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-1.5 text-xs font-bold transition",
              tab === key
                ? "bg-gradient-to-br from-brand to-brand-strong text-white shadow-brand"
                : "text-muted-foreground hover:bg-secondary",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {tab === "matches" && (
        <DailyMatchSelector
          allMatches={allMatches}
          feedMeta={feedQuery.data ?? null}
          loading={feedQuery.isFetching}
          errorMessage={
            feedQuery.isError
              ? formatError(feedQuery.error, "竞彩赛单加载失败，请检查网络后重试")
              : null
          }
          onRefresh={() => feedQuery.refetch()}
          onToast={say}
        />
      )}

      {tab === "ai" && (
        <CloudAiPredictionView
          allMatches={allMatches}
          onRefreshFeed={() => feedQuery.refetch()}
          onToast={say}
        />
      )}

      {tab === "worldcup" && (
        <WorldCupPage onBack={() => switchTab("matches")} />
      )}

    </div>
  );
}

function DailyMatchSelector({
  allMatches,
  feedMeta,
  loading,
  errorMessage,
  onRefresh,
  onToast,
}: {
  allMatches: RawMatch[];
  feedMeta: Record<string, unknown> | null;
  loading: boolean;
  errorMessage: string | null;
  onRefresh: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const dates = useMemo(
    () => [...new Set(allMatches.map((m) => m.businessDate))].sort(),
    [allMatches],
  );
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [selection, setSelection] = useState<Record<string, JcPlanLeg>>({});
  const [multiple, setMultiple] = useState<number>(1);
  const [modalMatchId, setModalMatchId] = useState<string | null>(null);
  const [slipOpen, setSlipOpen] = useState<boolean>(false);
  const todayStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
  }).format(new Date());

  useEffect(() => {
    if (dates.length && (!selectedDate || !dates.includes(selectedDate))) {
      setSelectedDate(dates.includes(todayStr) ? todayStr : dates[0]);
    }
  }, [dates, selectedDate, todayStr]);

  const dateMatches = useMemo(
    () => (selectedDate ? allMatches.filter((m) => m.businessDate === selectedDate) : allMatches),
    [allMatches, selectedDate],
  );

  const leagues = useMemo(
    () => [...new Set(dateMatches.map((m) => m.leagueAbbName || "其他"))],
    [dateMatches],
  );

  const visibleMatches = useMemo(
    () =>
      leagueFilter === "all"
        ? dateMatches
        : dateMatches.filter((m) => (m.leagueAbbName || "其他") === leagueFilter),
    [dateMatches, leagueFilter],
  );

  const togglePick = (match: RawMatch, market: JcMarketKey, code: string) => {
    const sp = getOdds(match, market, code);
    if (!sp || !isMarketAvailable(match, market)) return;
    const mid = String(match.matchId);
    setSelection((prev) => {
      const next = { ...prev };
      if (next[mid]?.market === market && next[mid]?.code === code) {
        delete next[mid];
      } else {
        const pools = getPools(match, market);
        next[mid] = {
          matchId: mid,
          num: match.matchNumStr,
          home: match.homeTeamAbbName,
          away: match.awayTeamAbbName,
          league: match.leagueAbbName || "竞彩足球",
          matchDate: match.matchDate,
          matchTime: match.matchTime,
          kickoff: kickoffMs(match),
          market,
          code,
          label: jcOptionLabel(market, code),
          sp,
          line: Number(match.hhad?.goalLine ?? 0),
          single: pools.some((p) => Number(p.bettingSingle) === 1),
          allUp: pools.some((p) => Number(p.bettingAllup) === 1),
        };
      }
      return next;
    });
  };

  const legs = useMemo(() => Object.values(selection), [selection]);
  const validationError = useMemo(
    () => jcValidateSelection(legs, multiple),
    [legs, multiple],
  );
  const bonus = useMemo(
    () => (!validationError ? jcEstimateBonus(legs, multiple) : 0),
    [legs, multiple, validationError],
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (validationError) throw new Error(validationError);
      return jcSavePlan({
        id: makeUuid(),
        time: Date.now(),
        legs,
        multiple,
        estimate: bonus,
        source: "manual",
        ticket: null,
      });
    },
    onSuccess: (saved) => {
      setSelection({});
      setSlipOpen(false);
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      onToast("竞彩足球方案已保存至账本", "success");
      navigate(`/records?open=football:${encodeURIComponent(saved.id)}&share=1`);
    },
    onError: (err) => onToast(formatError(err), "error"),
  });

  const modalMatch = modalMatchId
    ? allMatches.find((m) => String(m.matchId) === modalMatchId) ?? null
    : null;

  return (
    <div className={cn("space-y-3", legs.length > 0 && "pb-16")}>
      <div className="flex items-center gap-2">
        <select
          aria-label="销售日期"
          value={selectedDate}
          onChange={(e) => {
            setSelectedDate(e.target.value);
            setLeagueFilter("all");
          }}
          disabled={!dates.length}
          className="min-h-[42px] flex-1 rounded-xl border border-border bg-card px-3 text-sm font-semibold shadow-card"
        >
          {dates.length ? (
            dates.map((d) => (
              <option key={d} value={d}>
                {d} 赛单{d === todayStr ? "（今天）" : ""}
              </option>
            ))
          ) : (
            <option value="">暂无在售日期</option>
          )}
        </select>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-xs font-semibold shadow-card active:bg-secondary disabled:opacity-60"
        >
          <RefreshCw className={cn("h-3.5 w-3.5 text-brand", loading && "animate-spin")} aria-hidden />
          刷新
        </button>
      </div>

      {leagues.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {["all", ...leagues].map((lg) => (
            <button
              key={lg}
              type="button"
              onClick={() => setLeagueFilter(lg)}
              className={cn(
                "min-h-[32px] shrink-0 rounded-full border px-3 text-xs font-semibold transition",
                leagueFilter === lg
                  ? "border-brand bg-brand text-white shadow-sm"
                  : "border-border bg-card text-muted-foreground",
              )}
            >
              {lg === "all" ? `全部联赛 (${dateMatches.length})` : lg}
            </button>
          ))}
        </div>
      )}

      <p className="flex flex-wrap items-center gap-x-1.5 px-0.5 text-[11px] text-muted-foreground">
        {feedMeta?.officialOffline ? (
          "官方当前处于非交易停售时段（周一至周五 11:00–22:00，周末 11:00–23:00）"
        ) : (
          <>
            <span className="font-medium text-foreground/80">
              {String(feedMeta?.source ?? "中国竞彩网")}
            </span>
            <span>· 全部 {allMatches.length} 场在售</span>
            <span>
              · 当前日期 {dateMatches.length} 场
              {leagueFilter !== "all" ? `（筛选 ${visibleMatches.length} 场）` : ""}
            </span>
          </>
        )}
      </p>

      {errorMessage && (
        <ErrorState
          className="py-4"
          message={errorMessage}
          onRetry={onRefresh}
          retryLabel="重新加载赛单"
        />
      )}

      {visibleMatches.length === 0 && !errorMessage ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-6 text-center text-xs text-muted-foreground">
          {loading
            ? "正在直连中国竞彩网拉取实时赛单…"
            : "当前时段暂无可投注赛事，开售后点击刷新即可加载。"}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleMatches.map((m) => {
            const mid = String(m.matchId);
            const chosen = selection[mid];
            const probs = impliedProbabilities(m);
            const best = probs?.[0];
            const hasSingle = (m.poolList ?? []).some(
              (r) => r.poolStatus === "Selling" && Number(r.bettingSingle) === 1,
            );
            const hasExtraChosen = Boolean(chosen && chosen.market !== "had");

            return (
              <article
                key={mid}
                className={cn(
                  "space-y-2.5 rounded-2xl border bg-card p-3 shadow-card transition",
                  chosen ? "border-brand/50 ring-1 ring-brand/15" : "border-border",
                )}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded-md bg-brand-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-brand">
                      {m.matchNumStr}
                    </span>
                    <span className="truncate font-semibold text-foreground/80">
                      {m.leagueAbbName || "竞彩足球"}
                    </span>
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                    {hasSingle && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                        单关
                      </span>
                    )}
                    <span className="font-mono">
                      {m.matchDate.slice(5)} {m.matchTime.slice(0, 5)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[15px] font-bold">
                    <span className="truncate">{m.homeTeamAbbName}</span>
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
                      VS
                    </span>
                    <span className="truncate">{m.awayTeamAbbName}</span>
                  </div>
                  {best && (
                    <span className="shrink-0 text-[10px] font-medium text-muted-foreground">
                      首选 {jcOptionLabel("had", best.code)} {best.pct.toFixed(0)}%
                    </span>
                  )}
                </div>

                {/* 单排胜平负 3 键 + 右侧更多玩法按钮 */}
                <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_74px] gap-1.5">
                  {(["h", "d", "a"] as const).map((code) => {
                    const sp = getOdds(m, "had", code);
                    const avail = Boolean(sp && isMarketAvailable(m, "had"));
                    const isChosen = chosen?.market === "had" && chosen?.code === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        disabled={!avail}
                        onClick={() => togglePick(m, "had", code)}
                        className={cn(
                          "flex min-h-[46px] flex-col items-center justify-center rounded-xl border px-1 py-1 transition active:scale-[0.97] disabled:opacity-40",
                          isChosen
                            ? "border-brand bg-gradient-to-b from-brand to-brand-strong text-white shadow-brand"
                            : "border-border bg-background text-foreground",
                        )}
                      >
                        <span className="text-xs font-semibold">{jcOptionLabel("had", code)}</span>
                        <small
                          className={cn(
                            "font-mono text-[11px] font-bold",
                            isChosen ? "text-white/90" : "text-brand",
                          )}
                        >
                          {sp ? sp.toFixed(2) : "—"}
                        </small>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => setModalMatchId(mid)}
                    className={cn(
                      "flex min-h-[46px] flex-col items-center justify-center rounded-xl border px-1 py-1 text-[11px] font-semibold transition active:scale-[0.97]",
                      hasExtraChosen
                        ? "border-brand bg-gradient-to-b from-brand to-brand-strong text-white shadow-brand"
                        : "border-brand/30 bg-brand-soft text-brand",
                    )}
                  >
                    {hasExtraChosen && chosen ? (
                      <>
                        <span className="max-w-full truncate">{chosen.label}</span>
                        <small className="font-mono text-[10px] text-white/90">
                          {chosen.sp.toFixed(2)}
                        </small>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-0.5">
                        +4玩法
                        <ChevronRight className="h-3 w-3" aria-hidden />
                      </span>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 底部 48px 折叠购彩篮胶囊 */}
      {legs.length > 0 && !slipOpen && (
        <div className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 mx-auto flex h-12 max-w-2xl items-center justify-between gap-2 rounded-2xl border border-border bg-foreground px-3 text-background shadow-xl md:bottom-4">
          <button
            type="button"
            onClick={() => setSlipOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
          >
            <span className="grid h-6 min-w-6 place-items-center rounded-full bg-gradient-to-br from-brand to-brand-strong px-1.5 font-mono text-xs font-bold text-white">
              {legs.length}
            </span>
            <span className="truncate font-medium">
              {legs.length === 1 ? "单关" : `${legs.length}串1`} ·{" "}
              {!validationError ? `预计 ${bonus.toFixed(2)}元` : validationError}
            </span>
            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-background/60" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setSlipOpen(true)}
            className="shrink-0 rounded-full bg-gradient-to-br from-brand to-brand-strong px-3.5 py-1.5 text-xs font-bold text-white shadow-brand"
          >
            确认方案
          </button>
        </div>
      )}

      {/* 展开的购彩篮底部抽屉 */}
      {legs.length > 0 && slipOpen && (
        <Modal
          onClose={() => setSlipOpen(false)}
          ariaLabel="已选竞彩方案"
          size="lg"
          className="max-h-[82dvh] overflow-y-auto p-4"
        >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-base font-bold">
                  已选方案 · {legs.length === 1 ? "单关" : `${legs.length}串1`}
                </h3>
                <p className="text-xs text-muted-foreground">
                  投入 {2 * multiple} 元 · 预计最高{" "}
                  <strong className="font-mono text-win">
                    {!validationError ? `${bonus.toFixed(2)} 元` : "—"}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSlipOpen(false)}
                aria-label="收起购彩篮"
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <div className="my-3 space-y-2 overflow-y-auto pr-1">
              {legs.map((leg) => (
                <div
                  key={leg.matchId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {leg.num} · {leg.home} VS {leg.away}
                    </div>
                    <div className="mt-0.5 text-primary font-medium">
                      {JC_MARKET_NAMES[leg.market]} · {leg.label} (SP {leg.sp.toFixed(2)})
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${leg.home}`}
                    onClick={() =>
                      setSelection((prev) => {
                        const next = { ...prev };
                        delete next[leg.matchId];
                        return next;
                      })
                    }
                    className="rounded p-1.5 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-3 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setSelection({});
                    setSlipOpen(false);
                  }}
                  className="min-h-[34px] rounded-lg border border-border px-3 text-muted-foreground"
                >
                  清空全部
                </button>
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">倍数</span>
                  <button
                    type="button"
                    onClick={() => setMultiple((v) => Math.max(1, v - 1))}
                    className="grid h-8 w-8 place-items-center rounded-lg border border-border font-mono font-bold"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    value={multiple}
                    onChange={(e) =>
                      setMultiple(Math.max(1, Math.round(Number(e.target.value) || 1)))
                    }
                    className="h-8 w-14 rounded-lg border border-border bg-background px-1 text-center font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setMultiple((v) => Math.min(9999, v + 1))}
                    className="grid h-8 w-8 place-items-center rounded-lg border border-border font-mono font-bold"
                  >
                    +
                  </button>
                </div>
              </div>

              {validationError && (
                <p className="text-center text-xs text-destructive">{validationError}</p>
              )}

              <button
                type="button"
                disabled={Boolean(validationError) || saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong text-sm font-bold text-white shadow-brand disabled:opacity-50"
              >
                <Save className="h-4 w-4" aria-hidden />
                {saveMutation.isPending ? "保存中…" : "保存至账本"}
              </button>
            </div>
        </Modal>
      )}

      {/* 全玩法抽屉 */}
      {modalMatch && (
        <Modal
          onClose={() => setModalMatchId(null)}
          ariaLabel="全部玩法选择"
          size="lg"
          className="max-h-[85dvh] overflow-y-auto p-4"
        >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card pb-3">
              <h3 className="text-base font-bold">
                {modalMatch.homeTeamAbbName} VS {modalMatch.awayTeamAbbName}
              </h3>
              <button
                type="button"
                onClick={() => setModalMatchId(null)}
                aria-label="关闭全玩法弹窗"
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="space-y-4 py-3">
              {(Object.keys(JC_MARKET_NAMES) as JcMarketKey[]).map((market) => (
                <div key={market} className="space-y-2">
                  <h4 className="text-xs font-semibold text-muted-foreground">
                    {JC_MARKET_NAMES[market]}
                    {market === "hhad" ? `（主队 ${modalMatch.hhad?.goalLine ?? 0}）` : ""}
                  </h4>
                  <div
                    className={cn(
                      "grid gap-1.5",
                      market === "crs" ? "grid-cols-4" : "grid-cols-3",
                    )}
                  >
                    {JC_MARKET_CODES[market].map((code) => {
                      const sp = getOdds(modalMatch, market, code);
                      const avail = Boolean(sp && isMarketAvailable(modalMatch, market));
                      const chosen = selection[String(modalMatch.matchId)];
                      const isChosen =
                        chosen?.market === market && chosen?.code === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          disabled={!avail}
                          onClick={() => togglePick(modalMatch, market, code)}
                          className={cn(
                            "flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-1 py-1 text-xs font-medium disabled:opacity-40",
                            isChosen
                              ? "border-brand bg-gradient-to-b from-brand to-brand-strong text-white shadow-brand"
                              : "border-border bg-background",
                          )}
                        >
                          <span>{jcOptionLabel(market, code)}</span>
                          <small className="font-mono text-[10px] opacity-80">
                            {sp ? sp.toFixed(2) : "—"}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
        </Modal>
      )}
    </div>
  );
}

function CloudAiPredictionView({
  allMatches,
  onRefreshFeed,
  onToast,
}: {
  allMatches: RawMatch[];
  onRefreshFeed: () => void;
  onToast: (msg: string, tone?: ToastTone) => void;
}): JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const cloudStatusQuery = useQuery({
    queryKey: ["cloud", "status"],
    queryFn: cloudGetStatus,
    retry: 0,
  });

  const connected = Boolean(cloudStatusQuery.data?.connected);

  const aiStatusQuery = useQuery({
    queryKey: ["cloud", "ai-status"],
    queryFn: () => cloudProxy<CloudAiStatus>({ path: "/ai-status" }),
    enabled: connected,
  });

  const jobsQuery = useQuery({
    queryKey: ["cloud", "ai-jobs"],
    queryFn: () => cloudProxy<CloudAiJobSummary[]>({ path: "/ai-jobs" }),
    enabled: connected,
  });

  const [selectedModelVal, setSelectedModelVal] = useState<string>("");
  const [selectedMatchIds, setSelectedMatchIds] = useState<string[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const modelOptions = useMemo(() => {
    const out: Array<{ label: string; value: string }> = [];
    for (const p of aiStatusQuery.data?.providers ?? []) {
      if (!p.enabled || !p.hasApiKey) continue;
      for (const m of p.models ?? []) {
        out.push({
          label: `${p.name} / ${m.name}`,
          value: JSON.stringify([p.id, m.id]),
        });
      }
    }
    return out;
  }, [aiStatusQuery.data?.providers]);

  useEffect(() => {
    if (!selectedModelVal && modelOptions.length) {
      const s = aiStatusQuery.data?.settings;
      const pref = JSON.stringify([s?.defaultProviderId, s?.defaultModelId]);
      const match = modelOptions.find((o) => o.value === pref);
      setSelectedModelVal(match ? match.value : modelOptions[0].value);
    }
  }, [modelOptions, selectedModelVal, aiStatusQuery.data?.settings]);

  const sellingMatches = useMemo(
    () =>
      allMatches.filter(
        (m) => m.matchStatus === "Selling" && kickoffMs(m) > Date.now(),
      ),
    [allMatches],
  );

  useEffect(() => {
    if (selectedMatchIds.length === 0 && sellingMatches.length >= 2) {
      setSelectedMatchIds(
        sellingMatches.slice(0, 6).map((m) => String(m.matchId)),
      );
    }
  }, [sellingMatches, selectedMatchIds.length]);

  const activeJobQuery = useQuery({
    queryKey: ["cloud", "ai-job", activeJobId],
    queryFn: () =>
      cloudProxy<CloudAiJobSummary>({ path: `/ai-jobs/${activeJobId}` }),
    enabled: Boolean(connected && activeJobId),
    refetchInterval: (query) => {
      const st = query.state.data?.status;
      return st === "queued" || st === "running" ? 3500 : false;
    },
  });

  const activeJobStatus = activeJobQuery.data?.status;
  useEffect(() => {
    if (
      activeJobStatus &&
      activeJobStatus !== "queued" &&
      activeJobStatus !== "running"
    ) {
      void queryClient.invalidateQueries({ queryKey: ["cloud", "ai-jobs"] });
    }
  }, [activeJobStatus, queryClient]);

  const createJobMutation = useMutation({
    mutationFn: async () => {
      if (selectedMatchIds.length < 2 || selectedMatchIds.length > 8) {
        throw new Error("请选择 2 至 8 场在售比赛");
      }
      const [providerId, modelId] = JSON.parse(selectedModelVal || "[]") as [
        string,
        string,
      ];
      if (!providerId || !modelId) {
        throw new Error("请先选择可用的预测模型");
      }
      const created = await cloudProxy<CloudAiJobSummary>({
        path: "/ai-jobs",
        method: "POST",
        body: { providerId, modelId, matchIds: selectedMatchIds },
      });
      if (created.status === "queued") {
        void cloudProxy({ path: `/ai-jobs/${created.id}/run`, method: "POST", body: {} });
      }
      return created;
    },
    onSuccess: (job) => {
      setActiveJobId(job.id);
      queryClient.invalidateQueries({ queryKey: ["cloud", "ai-jobs"] });
      onToast("已提交云端后台队列研究，锁屏或切页也不会中断", "success");
    },
    onError: (err) => onToast(formatError(err), "error"),
  });

  const saveTierMutation = useMutation({
    mutationFn: async ({ jobId, tier }: { jobId: string; tier: string }) => {
      const prepared = await cloudProxy<{ legs: JcPlanLeg[]; estimatedReturn: number }>({
        path: `/ai-jobs/${jobId}/prepare`,
        method: "POST",
        body: { tier },
      });
      const savedCloud = await cloudProxy<{ plan: { id: string; time: number } }>({
        path: "/football-plans",
        method: "POST",
        body: {
          jobId,
          tier,
          multiple: 1,
          expectedPrices: prepared.legs,
        },
      });
      return await jcSavePlan({
        id: savedCloud.plan?.id || makeUuid(),
        time: savedCloud.plan?.time || Date.now(),
        legs: prepared.legs,
        multiple: 1,
        estimate: prepared.estimatedReturn,
        source: "ai",
        aiJobId: jobId,
        aiTier: tier,
      });
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      onToast("已按最新官方 SP 核验并保存至本地与云端账本", "success");
      navigate(`/records?open=football:${encodeURIComponent(saved.id)}&share=1`);
    },
    onError: (err) => onToast(formatError(err), "error"),
  });

  if (!connected) {
    return (
      <section className="space-y-3 rounded-xl border border-border bg-card p-5 text-center shadow-sm">
        <Cloud className="mx-auto h-8 w-8 text-primary" aria-hidden />
        <h3 className="text-base font-semibold">连接云端引擎以启用 AI 三档串关</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          AI 三档预测（百倍 / 2000倍 / 更高赔率）依托你的 Cloudflare Worker + Queue 后台队列运行，提交后关闭手机照样完成多源检索与官方 SP 逐关核验。
        </p>
        <button
          type="button"
          onClick={() => navigate("/settings")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
        >
          前往「设置」绑定云端连接
        </button>
      </section>
    );
  }

  const job = activeJobQuery.data;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">AI 竞彩两阶段预测</h3>
            <p className="text-xs text-muted-foreground">
              多源检索阵容战术 → 官方 SP 还原三档串关
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onRefreshFeed();
              aiStatusQuery.refetch();
              jobsQuery.refetch();
            }}
            className="rounded-lg border border-border px-2.5 py-1.5 text-xs"
          >
            刷新
          </button>
        </div>

        <select
          aria-label="选择预测模型"
          value={selectedModelVal}
          onChange={(e) => setSelectedModelVal(e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
        >
          {modelOptions.length ? (
            modelOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))
          ) : (
            <option value="">正在读取云端已配置的 API 模型…</option>
          )}
        </select>

        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">
            选择比赛（已选 {selectedMatchIds.length} / 8 场）
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSelectedMatchIds(
                  sellingMatches.slice(0, 8).map((m) => String(m.matchId)),
                )
              }
              className="min-h-[30px] rounded border border-border px-2 text-xs"
            >
              选前8场
            </button>
            <button
              type="button"
              onClick={() => setSelectedMatchIds([])}
              className="min-h-[30px] rounded border border-border px-2 text-xs"
            >
              清空
            </button>
          </div>
        </div>

        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
          {sellingMatches.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              当前暂无在售比赛
            </p>
          ) : (
            sellingMatches.map((m) => {
              const mid = String(m.matchId);
              const checked = selectedMatchIds.includes(mid);
              return (
                <label
                  key={mid}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-lg border p-2.5 text-xs",
                    checked ? "border-primary bg-primary/8" : "border-border bg-background",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      if (e.target.checked) {
                        if (selectedMatchIds.length >= 8) {
                          onToast("每次最多选择 8 场比赛", "error");
                          return;
                        }
                        setSelectedMatchIds((prev) => [...prev, mid]);
                      } else {
                        setSelectedMatchIds((prev) => prev.filter((id) => id !== mid));
                      }
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">
                      {m.homeTeamAbbName} VS {m.awayTeamAbbName}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {m.matchNumStr} · {m.leagueAbbName} · {m.matchDate} {m.matchTime.slice(0, 5)}
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <button
          type="button"
          onClick={() => createJobMutation.mutate()}
          disabled={createJobMutation.isPending || selectedMatchIds.length < 2}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          {createJobMutation.isPending ? "正在提交研究任务…" : "生成 AI 三档预测方案"}
        </button>
      </section>

      {job && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              {job.status === "completed"
                ? "预测方案已生成"
                : job.status === "running" || job.status === "queued"
                  ? "云端正在深度研究…"
                  : "预测状态"}
            </h3>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
              {job.providerName} / {job.modelId}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{job.message}</p>

          {job.report?.summary && (
            <div className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed">
              {job.report.summary}
            </div>
          )}

          {(job.report?.plans ?? []).map((plan) => (
            <div
              key={plan.key}
              className="space-y-2 rounded-lg border border-border bg-background p-3"
            >
              <div className="flex items-center justify-between">
                <strong className="text-sm">{plan.name}</strong>
                <span
                  className={cn(
                    "rounded px-2 py-0.5 text-[11px] font-semibold",
                    plan.odds >= plan.target
                      ? "bg-emerald-100 text-emerald-900"
                      : "bg-secondary text-muted-foreground",
                  )}
                >
                  {plan.legs?.length
                    ? `组合 ${Number(plan.odds.toFixed(2))} 倍`
                    : "暂无组合"}
                </span>
              </div>
              {plan.duplicateOf ? (
                <p className="text-xs text-muted-foreground">
                  与前一档最优组合一致，合并展示无需重复保存。
                </p>
              ) : plan.legs?.length ? (
                <>
                  <div className="space-y-1.5">
                    {plan.legs.map((leg) => (
                      <div
                        key={`${leg.matchId}-${leg.market}-${leg.code}`}
                        className="rounded border border-border bg-card p-2 text-xs"
                      >
                        <div className="font-semibold">
                          {leg.num} · {leg.home} VS {leg.away}
                        </div>
                        <div className="mt-0.5 font-medium text-primary">
                          {JC_MARKET_NAMES[leg.market]} · {leg.label} · SP{" "}
                          {leg.sp.toFixed(2)}
                        </div>
                        {leg.reason && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {leg.reason}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between pt-1 text-xs">
                    <span>
                      1注 · {plan.legs.length}串1 · 理论税前{" "}
                      <strong className="font-mono text-win">
                        {plan.estimatedReturn.toFixed(2)}元
                      </strong>
                    </span>
                    <button
                      type="button"
                      disabled={saveTierMutation.isPending}
                      onClick={() =>
                        saveTierMutation.mutate({ jobId: job.id, tier: plan.key })
                      }
                      className="min-h-[34px] rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"
                    >
                      存入账本
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{plan.reason}</p>
              )}
            </div>
          ))}

          {(job.report?.matches ?? []).length > 0 && (
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-xs font-semibold text-primary">
                查看逐场基本面、比分与冷门依据（{job.report?.matches?.length} 场）
              </summary>
              <div className="mt-3 space-y-2.5">
                {(job.report?.matches ?? []).map((row) => (
                  <div
                    key={String(row.fixture.matchId)}
                    className="space-y-1 border-t border-border pt-2.5 text-xs"
                  >
                    <div className="font-semibold">
                      {row.fixture.matchNumStr} · {row.fixture.homeTeamAbbName} VS{" "}
                      {row.fixture.awayTeamAbbName}
                    </div>
                    <div className="inline-block rounded bg-primary/10 px-2 py-0.5 font-semibold text-primary">
                      主推：{row.bestOption || "暂不推荐"} · 主推比分：{row.mainScore || "—"}
                    </div>
                    <p className="text-muted-foreground">依据：{row.form}</p>
                    <p className="text-muted-foreground">
                      命中率估计：{row.confidence} · 风险：{row.risk}
                    </p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      <section className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
        <h3 className="text-sm font-semibold">最近云端 AI 预测记录</h3>
        {jobsQuery.isError ? (
          <ErrorState
            className="py-4"
            message={`预测记录加载失败：${formatError(jobsQuery.error)}`}
            onRetry={() => jobsQuery.refetch()}
          />
        ) : (jobsQuery.data ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无云端预测记录</p>
        ) : (
          <div className="space-y-2">
            {(jobsQuery.data ?? []).slice(0, 12).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium">
                    {new Date(item.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {item.matchCount ?? 0} 场 · {item.modelId}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {item.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveJobId(item.id)}
                  className="min-h-[34px] shrink-0 rounded-md border border-border px-3 text-xs font-medium"
                >
                  查看
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
