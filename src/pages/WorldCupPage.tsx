import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BrainCircuit,
  CalendarDays,
  Database,
  RefreshCw,
  Search,
  ShieldCheck,
  WalletCards,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { Modal } from "@/components/ui/Modal";
import { formatError } from "@/lib/errors";
import {
  createWorldCupBudgetPlan,
  fetchPreMatchIntelligence,
  getWorldCupMatchDetail,
  listWorldCupMatches,
  listWorldCupQueueJobs,
  listWorldCupSourceHealth,
  runMatchPrediction,
  syncReferenceOddsSources,
  syncSportteryWorldCupOdds,
  syncWorldCupSchedule,
  type BudgetPlanDto,
  type EvidenceItemDto,
  type PredictionRunDto,
  type SourceHealthDto,
  type WorldCupMatchDto,
} from "@/lib/ipc";
import { cn } from "@/lib/utils";

const EMPTY_MATCHES: WorldCupMatchDto[] = [];

export function WorldCupPage({
  onBack,
}: {
  onBack?: () => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [selectedMatchId, setSelectedMatchId] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [intelQuery, setIntelQuery] = useState("");
  const [budget, setBudget] = useState(100);
  const [riskMode, setRiskMode] = useState("balanced");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);

  const matchesQuery = useQuery({
    queryKey: ["worldcup", "matches"],
    queryFn: listWorldCupMatches,
    retry: 0,
  });
  const sourceHealthQuery = useQuery({
    queryKey: ["worldcup", "source-health"],
    queryFn: () => listWorldCupSourceHealth(12),
    retry: 0,
  });
  const queueQuery = useQuery({
    queryKey: ["worldcup", "queue"],
    queryFn: () => listWorldCupQueueJobs(10),
    retry: 0,
  });

  const matches = matchesQuery.data ?? EMPTY_MATCHES;
  const selectedMatch =
    matches.find((match) => match.id === selectedMatchId) ?? matches[0] ?? null;
  const effectiveMatchId = selectedMatch?.id ?? null;

  const detailQuery = useQuery({
    queryKey: ["worldcup", "match-detail", effectiveMatchId],
    queryFn: () => getWorldCupMatchDetail(effectiveMatchId as number),
    enabled: effectiveMatchId !== null,
    retry: 0,
  });

  const filteredMatches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return matches;
    return matches.filter((match) =>
      [
        match.stage,
        match.group_name ?? "",
        match.home_team,
        match.away_team,
        match.city,
        String(match.match_no),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [filter, matches]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["worldcup"] });
  };

  const syncScheduleMutation = useMutation({
    mutationFn: syncWorldCupSchedule,
    onSuccess: (result) => {
      setStatusMessage(result.message);
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const syncOddsMutation = useMutation({
    mutationFn: syncSportteryWorldCupOdds,
    onSuccess: (result) => {
      setStatusMessage(result.message);
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const syncReferenceMutation = useMutation({
    mutationFn: syncReferenceOddsSources,
    onSuccess: (result) => {
      setStatusMessage(result.message);
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const intelligenceMutation = useMutation({
    mutationFn: () =>
      fetchPreMatchIntelligence({
        match_id: effectiveMatchId as number,
        query: intelQuery.trim() || undefined,
      }),
    onSuccess: (result) => {
      setStatusMessage(
        `赛前情报已完成：通过 ${result.accepted_count} 条，合计 ${result.evidence_count} 条。`,
      );
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const predictionMutation = useMutation({
    mutationFn: () =>
      runMatchPrediction({
        match_id: effectiveMatchId as number,
        research_run_id: null,
      }),
    onSuccess: () => {
      setStatusMessage("比赛模拟已生成。");
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const budgetMutation = useMutation({
    mutationFn: () =>
      createWorldCupBudgetPlan({
        match_id: effectiveMatchId as number,
        prediction_run_id:
          detailQuery.data?.predictions[0]?.id ??
          selectedMatch?.latest_prediction_id ??
          null,
        budget,
        risk_mode: riskMode,
      }),
    onSuccess: (result) => {
      setStatusMessage(
        result.planning_mode === "analysis_only"
          ? "当前没有可校验赔率，已生成仅分析模式。"
          : "预算模拟已生成。",
      );
      refreshAll();
    },
    onError: (error) => setStatusMessage(formatError(error)),
  });

  const busy =
    syncScheduleMutation.isPending ||
    syncOddsMutation.isPending ||
    syncReferenceMutation.isPending ||
    intelligenceMutation.isPending ||
    predictionMutation.isPending ||
    budgetMutation.isPending;

  const evidence = detailQuery.data?.evidence ?? [];
  const latestPrediction = detailQuery.data?.predictions[0];
  const latestBudget = detailQuery.data?.budget_plans[0];
  const sourceHealth = detailQuery.data?.source_health ?? sourceHealthQuery.data ?? [];

  return (
    <div className="space-y-3">
      {/* 精简顶部栏：返回 + 同步赛程 + 数据源健康弹窗 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium hover:bg-secondary"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              返回竞彩
            </button>
          )}
          <span className="text-sm font-semibold">世界杯三步专题</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => syncScheduleMutation.mutate()}
            disabled={busy}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", syncScheduleMutation.isPending && "animate-spin")}
              aria-hidden
            />
            同步赛程
          </button>
          <button
            type="button"
            onClick={() => setSourcesModalOpen(true)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium"
          >
            <Database className="h-3.5 w-3.5" aria-hidden />
            数据源
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground">
          {statusMessage}
        </div>
      )}

      {matches.length === 0 ? (
        <EmptyState
          busy={syncScheduleMutation.isPending}
          onSync={() => syncScheduleMutation.mutate()}
        />
      ) : (
        <div className="space-y-3">
          {/* 第 1 步：选择世界杯场次 */}
          <section className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">1. 选择世界杯场次</h3>
              <span className="text-[11px] text-muted-foreground">
                {filteredMatches.length} / {matches.length} 场
              </span>
            </div>
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="搜索球队、阶段、城市或场次号"
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring"
            />
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {filteredMatches.map((match) => (
                <button
                  type="button"
                  key={match.id}
                  onClick={() => setSelectedMatchId(match.id)}
                  className={cn(
                    "w-full rounded-lg border p-2.5 text-left text-xs transition",
                    effectiveMatchId === match.id
                      ? "border-primary bg-primary/8"
                      : "border-border bg-background hover:bg-secondary",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="truncate text-sm">{matchTitle(match)}</strong>
                    <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {match.stage}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span>第 {match.match_no} 场</span>
                    <span>{formatTime(match.kickoff_beijing)}</span>
                    <span>情报 {match.intelligence_count}</span>
                    {match.latest_prediction_id && (
                      <span className="text-primary font-medium">已模拟</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {selectedMatch && (
            <>
              {/* 第 2 步：赛前情报与比赛模拟 */}
              <section className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">
                      2. 情报与模拟 · {matchTitle(selectedMatch)}
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      已审查情报 {evidence.length} 条 · {selectedMatch.city} {selectedMatch.venue}
                    </p>
                  </div>
                  <a
                    href={selectedMatch.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-secondary"
                  >
                    官方赛程
                  </a>
                </div>

                <textarea
                  value={intelQuery}
                  onChange={(event) => setIntelQuery(event.target.value)}
                  placeholder="可选关注点（伤停、预计首发、体彩赔率变化等）"
                  rows={2}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring"
                />

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => intelligenceMutation.mutate()}
                    disabled={busy}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold hover:bg-secondary disabled:opacity-50"
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden />
                    获取赛前情报
                  </button>
                  <button
                    type="button"
                    onClick={() => predictionMutation.mutate()}
                    disabled={busy || evidence.length === 0}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    <BrainCircuit className="h-3.5 w-3.5" aria-hidden />
                    生成比赛模拟
                  </button>
                </div>

                {evidence.length > 0 && (
                  <details className="rounded-lg border border-border bg-background p-2.5">
                    <summary className="cursor-pointer text-xs font-medium text-primary">
                      查看已审查情报（{evidence.length} 条）
                    </summary>
                    <div className="mt-2 max-h-52 space-y-2 overflow-y-auto pr-1">
                      {evidence.slice(0, 10).map((item: EvidenceItemDto) => (
                        <div key={item.id} className="rounded border border-border p-2 text-xs">
                          <div className="font-medium">{item.title}</div>
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {item.source_name} · 可信度 {(item.credibility * 100).toFixed(0)}%
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {latestPrediction ? (
                  <PredictionView prediction={latestPrediction} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {evidence.length === 0
                      ? "先点击「获取赛前情报」，审查入库后再生成比赛模拟。"
                      : "情报已就绪，点击「生成比赛模拟」输出概率与分析。"}
                  </p>
                )}
              </section>

              {/* 第 3 步：赔率预算方案 */}
              <section className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-sm">
                <h3 className="text-sm font-semibold">3. 赔率预算方案</h3>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs">
                    <span className="text-muted-foreground">预算（元）</span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={budget}
                      onChange={(event) => setBudget(Number(event.target.value))}
                      className="mt-1 w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm outline-none"
                    />
                  </label>
                  <label className="text-xs">
                    <span className="text-muted-foreground">风险偏好</span>
                    <select
                      value={riskMode}
                      onChange={(event) => setRiskMode(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-sm outline-none"
                    >
                      <option value="conservative">保守</option>
                      <option value="balanced">平衡</option>
                      <option value="aggressive">激进</option>
                    </select>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => budgetMutation.mutate()}
                  disabled={busy || !latestPrediction}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary text-xs font-semibold disabled:opacity-50"
                >
                  <WalletCards className="h-3.5 w-3.5" aria-hidden />
                  生成预算模拟
                </button>

                {latestBudget ? (
                  <BudgetView plan={latestBudget} />
                ) : (
                  <p className="text-xs text-muted-foreground">暂无预算模拟记录。</p>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* 数据源与队列弹窗 */}
      {sourcesModalOpen && (
        <Modal
          onClose={() => setSourcesModalOpen(false)}
          ariaLabel="世界杯数据源与任务队列"
          size="lg"
          className="max-h-[85dvh] overflow-y-auto p-4"
        >
            <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
              <div>
                <h3 className="text-base font-bold">世界杯数据源与任务队列</h3>
                <p className="text-xs text-muted-foreground">
                  队列任务 {queueQuery.data?.length ?? 0} 个
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSourcesModalOpen(false)}
                aria-label="关闭数据源弹窗"
                className="rounded-lg border border-border p-1.5"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => syncOddsMutation.mutate()}
                disabled={busy}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-xs font-medium disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                同步体彩源
              </button>
              <button
                type="button"
                onClick={() => syncReferenceMutation.mutate()}
                disabled={busy}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-xs font-medium disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5" aria-hidden />
                检查备用源
              </button>
            </div>

            <SourceHealthList items={sourceHealth} />
        </Modal>
      )}
    </div>
  );
}

function PredictionView(props: { prediction: PredictionRunDto }): JSX.Element {
  const probability = props.prediction.final_probability;
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2">
        <InfoPanel title="主胜" value={`${toPercent(probability.home_win)}%`} />
        <InfoPanel title="平局" value={`${toPercent(probability.draw)}%`} />
        <InfoPanel title="客胜" value={`${toPercent(probability.away_win)}%`} />
      </div>
      <div className="rounded-lg border border-border bg-background p-3">
        <ReadableMarkdown text={props.prediction.analysis_markdown} />
      </div>
    </div>
  );
}

function BudgetView(props: { plan: BudgetPlanDto }): JSX.Element {
  const narrative = budgetNarrative(props.plan);
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2">
        <InfoPanel title="模式" value={planningModeLabel(props.plan.planning_mode)} />
        <InfoPanel title="预算" value={formatMoney(props.plan.budget)} />
        <InfoPanel title="最大亏损" value={formatMoney(props.plan.max_loss)} />
      </div>
      <div className="rounded-lg border border-border bg-background p-3">
        <ReadableMarkdown text={narrative} />
      </div>
    </div>
  );
}

function InfoPanel(props: { title: string; value: string }): JSX.Element {
  return (
    <div className="rounded-lg border border-border bg-background p-2.5 text-center">
      <div className="text-[11px] text-muted-foreground">{props.title}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold">{props.value}</div>
    </div>
  );
}

function ReadableMarkdown(props: { text: string }): JSX.Element {
  const lines = sanitizeMarkdown(props.text).split("\n");
  return (
    <div className="space-y-2 text-xs leading-6 text-foreground">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith("### ") || trimmed.startsWith("## ")) {
          const clean = trimmed.replace(/^#{2,3}\s+/, "");
          return (
            <h4 key={index} className="pt-1 text-sm font-semibold">
              {renderInline(clean)}
            </h4>
          );
        }
        if (trimmed.startsWith("- ")) {
          return (
            <p key={index} className="pl-2 text-muted-foreground">
              <span className="mr-1.5 text-primary">-</span>
              {renderInline(trimmed.slice(2))}
            </p>
          );
        }
        return <p key={index}>{renderInline(trimmed)}</p>;
      })}
    </div>
  );
}

function SourceHealthList(props: { items: SourceHealthDto[] }): JSX.Element {
  if (props.items.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-muted-foreground">
        还没有数据源检查记录。
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {props.items.map((item) => (
        <div key={item.id} className="rounded-lg border border-border bg-background p-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium">{item.source_name}</div>
            <div className="flex gap-1">
              <StatusPill label={sourceLevelLabel(item.source_level)} />
              <StatusPill label={sourceStatusLabel(item.status)} />
            </div>
          </div>
          <div className="mt-1 text-muted-foreground">{item.message}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            覆盖率 {(item.field_coverage * 100).toFixed(0)}% · 失败率{" "}
            {(item.failure_rate * 100).toFixed(0)}% · {formatTime(item.fetched_at)}
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyState(props: { busy: boolean; onSync: () => void }): JSX.Element {
  return (
    <div className="rounded-xl border border-border bg-card p-6 text-center shadow-sm">
      <CalendarDays className="mx-auto h-8 w-8 text-primary" aria-hidden />
      <h3 className="mt-2 text-base font-semibold">还没有世界杯赛程</h3>
      <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
        先同步 2026 世界杯赛程，再按 3 步生成单场情报、比赛模拟和预算方案。
      </p>
      <button
        type="button"
        onClick={props.onSync}
        disabled={props.busy}
        className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-60"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden />
        同步世界杯赛程
      </button>
    </div>
  );
}

function StatusPill(props: { label: string }): JSX.Element {
  return (
    <span className="inline-flex items-center rounded bg-secondary px-2 py-0.5 text-[10px] text-secondary-foreground">
      {props.label}
    </span>
  );
}

function matchTitle(match: WorldCupMatchDto): string {
  return `${match.home_team} VS ${match.away_team}`;
}

function sourceLevelLabel(value: string): string {
  if (value === "official") return "官方源";
  if (value === "verified_mirror") return "备用参考";
  if (value === "market_reference") return "市场参考";
  return value || "未知来源";
}

function sourceStatusLabel(value: string): string {
  const labels: Record<string, string> = {
    ok: "正常",
    available: "可访问",
    degraded: "降级",
    failed: "失败",
    no_worldcup_events: "暂无场次",
    not_configured: "未配置",
  };
  return labels[value] ?? value;
}

function planningModeLabel(value: string): string {
  if (value === "official") return "官方预算模拟";
  if (value === "reference_only") return "备用参考草案";
  if (value === "analysis_only") return "仅分析";
  return value;
}

function formatTime(value: string): string {
  return value.replace("T", " ").replace("+08:00", "").replace("Z", "").replace(/:00$/, "");
}

function toPercent(value: number | undefined): string {
  return ((value ?? 0) * 100).toFixed(1);
}

function formatMoney(value: number): string {
  return value > 0 ? value.toFixed(2).replace(/\.00$/, "") : "0";
}

function budgetNarrative(plan: BudgetPlanDto): string {
  const narrative = stringField(plan.plan_json, "narrative_markdown");
  if (narrative) return narrative;
  if (plan.planning_mode === "official") {
    return `### 状态判断\n当前预算模拟基于官方体彩赔率快照生成。\n\n### 预算边界\n预算 ${formatMoney(plan.budget)}，最大亏损 ${formatMoney(plan.max_loss)}，期望收益估算 ${formatMoney(plan.expected_value)}。\n\n### 风险提示\n足球赛果受阵容、伤停、临场状态和赔率变化影响，本模拟不构成购彩建议。`;
  }
  if (plan.planning_mode === "reference_only") {
    return `### 状态判断\n当前仅有备用参考源，不能当作官方赔率。\n\n### 预算边界\n预算 ${formatMoney(plan.budget)} 只用于本地模拟，执行前必须回到官方渠道核验。\n\n### 风险提示\n备用参考存在延迟或映射错误风险，本模拟不构成购彩建议。`;
  }
  return "### 状态判断\n当前没有可校验的体彩赔率快照。\n\n### 预算边界\n本场仅保留赛事分析，不输出金额分配。\n\n### 风险提示\n足球赛果受阵容、伤停、临场状态和赔率变化影响，本模拟不构成购彩建议。";
}

function stringField(value: Record<string, unknown>, key: string): string | null {
  const item = value[key];
  return typeof item === "string" && item.trim().length > 0 ? item : null;
}

function sanitizeMarkdown(text: string): string {
  const cleaned: string[] = [];
  let inJsonFence = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```") && trimmed.toLowerCase().includes("json")) {
      inJsonFence = true;
      continue;
    }
    if (inJsonFence) {
      if (trimmed.startsWith("```")) inJsonFence = false;
      continue;
    }
    if (trimmed.startsWith("概率数据：") || looksLikeProbabilityJson(trimmed)) {
      continue;
    }
    cleaned.push(line);
  }
  return cleaned.join("\n").trim();
}

function looksLikeProbabilityJson(value: string): boolean {
  return (
    value.startsWith("{") &&
    value.endsWith("}") &&
    value.includes("home_win") &&
    value.includes("draw") &&
    value.includes("away_win")
  );
}

function renderInline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}
