/**
 * Structured + optional natural-language recommendation panel for SSQ and DLT.
 *
 * Flow:
 * 1. User selects structured chips (bets/amount, strategy tone, DLT additional)
 *    or expands optional custom natural-language prompt & saved presets.
 * 2. In Tauri, automatically syncs history draws if local DB has fewer than
 *    `historyWindowSize`, then scores candidates and invokes Rust LLM selection.
 * 3. In plain browser dev preview (no Tauri host), falls back to deterministic
 *    sample history so users can preview colored ball layouts seamlessly.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { getRuleVersion, type LotteryType } from "@/domain/lotteryRules";
import { parseUserRequest, type ParsedRequest } from "@/domain/parsing";
import {
  generateLlmCandidateBundle,
  type CandidateBundle,
} from "@/domain/recommendation";
import {
  buildFrequencyProfile,
  type AreaKey,
  type DrawRecord,
  type FrequencyEntry,
} from "@/domain/scoring";
import type { Ticket } from "@/domain/ticketMath";
import {
  createRecommendation,
  listDraws,
  syncDraws,
  type DrawDto,
  type LlmCandidatePayload,
  type RecommendationOutput,
} from "@/lib/ipc";
import { LotteryBall } from "@/components/ui/Ball";
import { formatError } from "@/lib/errors";
import { toneLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";

const PRESET_STORAGE_KEY = "lottery-lab.recommendation-presets.v1";

interface RequestPreset {
  id: string;
  label: string;
  text: string;
}

interface BudgetOption {
  id: string;
  label: string;
  subLabel: string;
  amount: number;
}

const SSQ_BUDGET_OPTIONS: readonly BudgetOption[] = [
  { id: "1", label: "1 注", subLabel: "2 元", amount: 2 },
  { id: "5", label: "5 注", subLabel: "10 元", amount: 10 },
  { id: "7m", label: "7 红复式", subLabel: "14 元", amount: 14 },
  { id: "10", label: "10 注", subLabel: "20 元", amount: 20 },
];

const DLT_BASE_OPTIONS: readonly BudgetOption[] = [
  { id: "1", label: "1 注", subLabel: "2 元", amount: 2 },
  { id: "5", label: "5 注", subLabel: "10 元", amount: 10 },
  { id: "6m", label: "6+2 复式", subLabel: "12 元", amount: 12 },
  { id: "10", label: "10 注", subLabel: "20 元", amount: 20 },
];

const DLT_EXTRA_OPTIONS: readonly BudgetOption[] = [
  { id: "1", label: "1 注追加", subLabel: "3 元", amount: 3 },
  { id: "5", label: "5 注追加", subLabel: "15 元", amount: 15 },
  { id: "6m", label: "6+2 追加", subLabel: "18 元", amount: 18 },
  { id: "10", label: "10 注追加", subLabel: "30 元", amount: 30 },
];

const STRATEGY_OPTIONS = [
  { key: "steady", label: "稳健", phrase: "稳一点", desc: "偏稳健均衡" },
  { key: "balanced", label: "均衡", phrase: "平衡", desc: "冷热与遗漏均衡" },
  { key: "anti", label: "反热门", phrase: "反热门", desc: "错开大众常见号" },
  { key: "aggressive", label: "激进", phrase: "激进", desc: "偏冷门分散组合" },
] as const;

interface DraftProposal {
  parsed: ParsedRequest;
  history: readonly DrawRecord[];
  bundle: CandidateBundle;
}

export function RecommendationPanel({
  lotteryType = "ssq",
}: {
  lotteryType?: LotteryType;
}): JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedBudgetId, setSelectedBudgetId] = useState<string>("5");
  const [strategyKey, setStrategyKey] =
    useState<(typeof STRATEGY_OPTIONS)[number]["key"]>("steady");
  const [dltAdditional, setDltAdditional] = useState<boolean>(false);
  const [customOpen, setCustomOpen] = useState<boolean>(false);
  const [customRequest, setCustomRequest] = useState<string>("");
  const [recentOpen, setRecentOpen] = useState<boolean>(false);
  const [draftProposal, setDraftProposal] = useState<DraftProposal | null>(null);
  const [presets, setPresets] = useState<RequestPreset[]>([]);
  const [presetLabel, setPresetLabel] = useState("");

  useEffect(() => {
    setPresets(loadPresets());
  }, []);

  useEffect(() => {
    setDraftProposal(null);
  }, [lotteryType]);

  const drawsQuery = useQuery({
    queryKey: ["draws", lotteryType, "picker-preview"],
    queryFn: () => listDraws(lotteryType, 5),
    staleTime: 30_000,
    retry: 0,
  });

  const syncMutation = useMutation({
    mutationFn: () => syncDraws(300),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["draws"] });
      queryClient.invalidateQueries({ queryKey: ["sync-runs"] });
    },
  });

  const budgetOptions = useMemo(() => {
    if (lotteryType === "ssq") return SSQ_BUDGET_OPTIONS;
    return dltAdditional ? DLT_EXTRA_OPTIONS : DLT_BASE_OPTIONS;
  }, [lotteryType, dltAdditional]);

  const activeBudget =
    budgetOptions.find((opt) => opt.id === selectedBudgetId) ?? budgetOptions[1];
  const activeStrategy =
    STRATEGY_OPTIONS.find((s) => s.key === strategyKey) ?? STRATEGY_OPTIONS[0];

  const synthesizedRequest = useMemo(() => {
    const name = lotteryType === "ssq" ? "双色球" : "大乐透";
    const extraPart = lotteryType === "dlt" && dltAdditional ? " 追加" : "";
    return `${name} ${activeBudget.amount} 元${extraPart} ${activeStrategy.phrase}`;
  }, [lotteryType, activeBudget.amount, dltAdditional, activeStrategy.phrase]);

  const effectiveRequest =
    customOpen && customRequest.trim().length > 0
      ? customRequest.trim()
      : synthesizedRequest;

  const generateMutation = useMutation({
    mutationFn: async (opts: { text: string; explore?: boolean }) =>
      buildDraftProposal(opts.text, Boolean(opts.explore)),
    onSuccess: (proposal) => {
      setDraftProposal(proposal);
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (proposal: DraftProposal) =>
      submitToRust(proposal.parsed, proposal.history, proposal.bundle),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["recommendations"] });
      navigate(`/records?open=rec:${saved.id}&share=1`);
    },
  });

  const recentDraws = drawsQuery.data ?? [];
  const latestDraw = recentDraws[0] ?? null;

  return (
    <div className="space-y-4 pb-28 md:pb-24">
      {/* 开奖大厅：最新开奖号码 + 往期开奖 */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-soft text-brand">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <div className="leading-tight">
              <h2 className="text-[15px] font-bold tracking-tight">
                {lotteryType === "ssq" ? "双色球 · 开奖大厅" : "大乐透 · 开奖大厅"}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {lotteryType === "ssq"
                  ? "每周二、四、日 21:15 开奖"
                  : "每周一、三、六 21:25 开奖"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRecentOpen((v) => !v)}
              aria-expanded={recentOpen}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-border bg-background px-2.5 text-xs font-semibold text-foreground"
            >
              往期
              {recentOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              aria-label="同步历史开奖"
              className="grid h-9 w-9 place-items-center rounded-xl border border-border bg-background text-foreground disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-4 w-4", syncMutation.isPending && "animate-spin")}
                aria-hidden
              />
            </button>
          </div>
        </div>

        <div className="px-4 py-3.5">
          {latestDraw ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  第 <span className="font-mono text-brand">{latestDraw.issue}</span> 期开奖
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {latestDraw.draw_date}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {(lotteryType === "ssq"
                  ? latestDraw.numbers.red ?? []
                  : latestDraw.numbers.front ?? []
                ).map((n) => (
                  <LotteryBall key={`p-${n}`} value={n} tone="red" size="md" />
                ))}
                <span className="px-0.5 font-mono text-xs text-muted-foreground">+</span>
                {(lotteryType === "ssq"
                  ? latestDraw.numbers.blue ?? []
                  : latestDraw.numbers.back ?? []
                ).map((n) => (
                  <LotteryBall key={`s-${n}`} value={n} tone="blue" size="md" />
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {drawsQuery.isError
                ? "网页预览模式暂不连本地数据库；真机 APK 会自动同步近 300 期官方开奖。"
                : "暂无本地开奖缓存，点右上角刷新或直接生成时会自动补齐。"}
            </p>
          )}
        </div>

        {recentOpen && (
          <div className="space-y-2.5 border-t border-border/70 bg-muted/30 px-4 py-3">
            {recentDraws.slice(1).length === 0 ? (
              <p className="text-xs text-muted-foreground">暂无更多往期开奖记录。</p>
            ) : (
              recentDraws.slice(1).map((draw) => (
                <div key={draw.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-foreground">
                      第 {draw.issue} 期
                    </span>
                    <span className="font-mono text-muted-foreground">{draw.draw_date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(lotteryType === "ssq"
                      ? draw.numbers.red ?? []
                      : draw.numbers.front ?? []
                    ).map((n) => (
                      <LotteryBall key={`p-${n}`} value={n} tone="red" size="xs" />
                    ))}
                    {(lotteryType === "ssq"
                      ? draw.numbers.blue ?? []
                      : draw.numbers.back ?? []
                    ).map((n) => (
                      <LotteryBall key={`s-${n}`} value={n} tone="blue" size="xs" />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* 结构化参数点选卡 */}
      <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">选号参数设置</h2>
            <p className="text-xs text-muted-foreground">
              点选注数与风格即可生成，缺历史数据时自动补齐
            </p>
          </div>
          {lotteryType === "dlt" && (
            <button
              type="button"
              onClick={() => setDltAdditional((v) => !v)}
              aria-pressed={dltAdditional}
              className={cn(
                "min-h-[34px] shrink-0 rounded-full border px-3 text-xs font-semibold transition",
                dltAdditional
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border bg-background text-muted-foreground",
              )}
            >
              {dltAdditional ? "已选追加 (+1元)" : "追加投注"}
            </button>
          )}
        </div>

        {/* 注数 / 金额胶囊 */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">方案规模</div>
          <div className="grid grid-cols-4 gap-2">
            {budgetOptions.map((opt) => {
              const active = opt.id === activeBudget.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedBudgetId(opt.id)}
                  className={cn(
                    "flex min-h-[56px] flex-col items-center justify-center rounded-xl border-2 px-1 py-1.5 text-center transition active:scale-[0.98]",
                    active
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-border bg-background text-foreground",
                  )}
                >
                  <strong className="text-xs font-bold">{opt.label}</strong>
                  <span className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {opt.subLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 策略偏好胶囊 */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">选号风格</div>
          <div className="grid grid-cols-4 gap-2">
            {STRATEGY_OPTIONS.map((item) => {
              const active = item.key === strategyKey;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStrategyKey(item.key)}
                  className={cn(
                    "min-h-[38px] rounded-lg border px-2 py-1.5 text-xs font-semibold transition",
                    active
                      ? "border-brand bg-brand text-white shadow-sm"
                      : "border-border bg-background text-muted-foreground",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 可选折叠：自定义自然语言口令与常用预设 */}
        <div className="rounded-lg border border-border bg-background/60">
          <button
            type="button"
            onClick={() => setCustomOpen((v) => !v)}
            aria-expanded={customOpen}
            className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-medium text-muted-foreground"
          >
            <span>自定义口令 / 常用预设（可选）</span>
            {customOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            )}
          </button>

          {customOpen && (
            <div className="space-y-2.5 border-t border-border p-3">
              <textarea
                value={customRequest}
                onChange={(event) => setCustomRequest(event.target.value)}
                placeholder={`留空则按上方设置生成：${synthesizedRequest}`}
                rows={2}
                className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />

              <div className="flex items-center gap-2">
                <input
                  value={presetLabel}
                  onChange={(e) => setPresetLabel(e.target.value)}
                  placeholder="预设备注名（可选）"
                  className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const text = effectiveRequest;
                    const label = presetLabel.trim() || makePresetLabel(text);
                    const next = [
                      ...presets,
                      { id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, label, text },
                    ];
                    savePresets(next);
                    setPresets(next);
                    setPresetLabel("");
                  }}
                  className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  存为预设
                </button>
              </div>

              {presets.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((preset) => (
                    <span
                      key={preset.id}
                      className="inline-flex max-w-full items-center rounded-full border border-border bg-card text-[11px]"
                    >
                      <button
                        type="button"
                        className="max-w-[200px] truncate px-2.5 py-1 text-foreground"
                        title={preset.text}
                        onClick={() => setCustomRequest(preset.text)}
                      >
                        {preset.label}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除预设 ${preset.label}`}
                        className="border-l border-border px-2 py-1 text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          const next = presets.filter((item) => item.id !== preset.id);
                          savePresets(next);
                          setPresets(next);
                        }}
                      >
                        <Trash2 className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 唯一主 CTA 按钮 */}
        <button
          type="button"
          onClick={() => generateMutation.mutate({ text: effectiveRequest, explore: false })}
          disabled={generateMutation.isPending || saveMutation.isPending}
          className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-4 py-2.5 text-sm font-bold text-white shadow-brand transition active:scale-[0.99] disabled:opacity-60"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          {generateMutation.isPending ? "正在分析历史并生成…" : "生成候选号码"}
        </button>

        {generateMutation.isError && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            生成失败：{formatError(generateMutation.error)}
          </p>
        )}
      </section>

      {/* 生成候选结果卡片 */}
      {draftProposal && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">
                {draftProposal.parsed.lotteryType === "ssq" ? "双色球" : "大乐透"} · 第{" "}
                {draftProposal.bundle.targetIssue} 期候选
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {draftProposal.bundle.topCandidate.amount} 元 · 评分{" "}
                {draftProposal.bundle.topCandidate.scoreSnapshot.score.toFixed(2)} · 策略{" "}
                {toneLabel(draftProposal.parsed.tone)}
              </p>
            </div>
            <button
              type="button"
              disabled={generateMutation.isPending || saveMutation.isPending}
              onClick={() => generateMutation.mutate({ text: effectiveRequest, explore: true })}
              className="min-h-[32px] rounded-lg border border-border px-3 text-xs font-medium hover:bg-secondary disabled:opacity-50"
            >
              换一组
            </button>
          </div>

          <TicketBallsView
            ticket={ticketToPayload(draftProposal.bundle.topCandidate.ticket)}
            fallbackText={draftProposal.bundle.topCandidate.formatted}
          />

          {saveMutation.isError && (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              保存失败：{formatError(saveMutation.error)}
            </p>
          )}
        </section>
      )}

      {/* 固定吸底操作栏：无需下滑即可生成或保存记录并跳转分享 */}
      <footer
        id="ssqDltFooter"
        className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-30 mx-auto flex min-h-[58px] max-w-2xl items-center justify-between gap-3 rounded-2xl border border-border bg-card/95 px-4 py-2 shadow-[0_12px_32px_-10px_rgba(10,12,20,0.32)] backdrop-blur md:bottom-4 md:left-[calc(14rem+1.5rem)] md:right-6"
      >
        {!draftProposal ? (
          <>
            <div className="min-w-0 text-xs text-muted-foreground">
              <strong className="font-semibold text-foreground">{activeBudget.label}</strong>
              <span className="ml-1.5 font-mono text-brand">{activeBudget.subLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => generateMutation.mutate({ text: effectiveRequest, explore: false })}
              disabled={generateMutation.isPending || saveMutation.isPending}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-5 text-sm font-semibold text-white shadow-brand disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              {generateMutation.isPending ? "生成中…" : "生成候选"}
            </button>
          </>
        ) : (
          <>
            <div className="min-w-0 text-xs text-muted-foreground">
              <div>候选已就绪</div>
              <strong className="font-mono text-base font-bold text-brand">
                {draftProposal.bundle.topCandidate.amount} 元
              </strong>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={generateMutation.isPending || saveMutation.isPending}
                onClick={() => generateMutation.mutate({ text: effectiveRequest, explore: true })}
                className="min-h-[44px] rounded-xl border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
              >
                换一组
              </button>
              <button
                type="button"
                disabled={saveMutation.isPending}
                onClick={() => saveMutation.mutate(draftProposal)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-5 text-sm font-semibold text-white shadow-brand disabled:opacity-50"
              >
                <Save className="h-4 w-4" aria-hidden />
                {saveMutation.isPending ? "保存中…" : "保存记录"}
              </button>
            </div>
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * Renders SSQ / DLT ticket numbers (single, multiple, danTuo) as colored balls.
 */
export function TicketBallsView({
  ticket,
  fallbackText,
}: {
  ticket: Record<string, unknown>;
  fallbackText?: string;
}): JSX.Element {
  const reds = toNumArray(
    ticket.reds ?? ticket.redBank ?? ticket.front ?? ticket.frontBank,
  );
  const redDan = toNumArray(ticket.redDan ?? ticket.frontDan);
  const redTuo = toNumArray(ticket.redTuo ?? ticket.frontTuo);
  const blues = toNumArray(
    ticket.blues ?? ticket.blueBank ?? ticket.back ?? ticket.backBank,
  );
  const backDan = toNumArray(ticket.backDan);
  const backTuo = toNumArray(ticket.backTuo);
  const isDanTuo = ticket.mode === "danTuo";

  const hasBalls =
    reds.length > 0 ||
    redDan.length > 0 ||
    blues.length > 0 ||
    backDan.length > 0;

  if (!hasBalls) {
    return (
      <div className="rounded-lg border border-border bg-background p-3 font-mono text-sm">
        {fallbackText || "方案已生成"}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3.5">
      {isDanTuo ? (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">前/红胆</span>
            {redDan.map((n) => (
              <Ball key={`rd-${n}`} n={n} color="red" />
            ))}
            <span className="ml-1 text-muted-foreground">拖</span>
            {redTuo.map((n) => (
              <Ball key={`rt-${n}`} n={n} color="redSoft" />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">后/蓝</span>
            {backDan.map((n) => (
              <Ball key={`bd-${n}`} n={n} color="blue" />
            ))}
            {(backTuo.length > 0 ? backTuo : blues).map((n) => (
              <Ball key={`bt-${n}`} n={n} color="blue" />
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {reds.map((n) => (
            <Ball key={`r-${n}`} n={n} color="red" />
          ))}
          {reds.length > 0 && blues.length > 0 && (
            <span className="px-0.5 font-mono text-xs text-muted-foreground">+</span>
          )}
          {blues.map((n) => (
            <Ball key={`b-${n}`} n={n} color="blue" />
          ))}
        </div>
      )}
      {Boolean(ticket.additional) && (
        <div className="text-[11px] font-medium text-primary">含追加投注</div>
      )}
    </div>
  );
}

function Ball({
  n,
  color,
}: {
  n: number;
  color: "red" | "redSoft" | "blue";
}): JSX.Element {
  return (
    <span
      className={cn(
        "grid h-7 w-7 place-items-center rounded-full font-mono text-xs font-bold shadow-sm",
        color === "red" && "bg-rose-600 text-white",
        color === "redSoft" && "border border-rose-300 bg-rose-50 text-rose-800",
        color === "blue" && "bg-blue-600 text-white",
      )}
    >
      {String(n).padStart(2, "0")}
    </span>
  );
}

function toNumArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function loadPresets(): RequestPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RequestPreset[];
    return Array.isArray(parsed)
      ? parsed.filter((item) => item.id && item.label && item.text)
      : [];
  } catch {
    return [];
  }
}

function savePresets(presets: RequestPreset[]) {
  try {
    window.localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // 忽略受限 WebView 下的存储写入失败
  }
}

function makePresetLabel(text: string): string {
  return text.length > 14 ? `${text.slice(0, 14)}...` : text;
}

function buildPreviewDraws(lotteryType: LotteryType, count: number): DrawRecord[] {
  const out: DrawRecord[] = [];
  const primaryMax = lotteryType === "ssq" ? 33 : 35;
  const primaryCount = lotteryType === "ssq" ? 6 : 5;
  const secondaryMax = lotteryType === "ssq" ? 16 : 12;
  const secondaryCount = lotteryType === "ssq" ? 1 : 2;

  for (let i = 0; i < count; i += 1) {
    const primary: number[] = [];
    let cursor = ((i * 7) % primaryMax) + 1;
    while (primary.length < primaryCount) {
      if (!primary.includes(cursor)) primary.push(cursor);
      cursor = ((cursor + 4 + (i % 3)) % primaryMax) + 1;
    }
    primary.sort((a, b) => a - b);

    const secondary: number[] = [];
    let sCursor = ((i * 3) % secondaryMax) + 1;
    while (secondary.length < secondaryCount) {
      if (!secondary.includes(sCursor)) secondary.push(sCursor);
      sCursor = ((sCursor + 2) % secondaryMax) + 1;
    }
    secondary.sort((a, b) => a - b);

    const issue = String(2026150 - i);
    if (lotteryType === "ssq") {
      out.push({
        lotteryType: "ssq",
        issue,
        drawDate: "2026-12-01",
        red: primary,
        blue: secondary,
      });
    } else {
      out.push({
        lotteryType: "dlt",
        issue,
        drawDate: "2026-12-01",
        front: primary,
        back: secondary,
      });
    }
  }
  return out;
}

async function buildDraftProposal(
  rawText: string,
  explore: boolean,
): Promise<DraftProposal> {
  const text = rawText.trim();
  if (!text) throw new Error("请先选择或输入选号需求。");

  const parsed = parseUserRequest(text);
  const effectiveParsed: ParsedRequest = explore
    ? { ...parsed, explorationMode: true }
    : parsed;
  const requestedWindow = effectiveParsed.historyWindowSize;
  const hasTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  if (hasTauri) {
    let draws = await listDraws(effectiveParsed.lotteryType, requestedWindow);
    let history = draws.map(drawDtoToRecord).filter((d): d is DrawRecord => d !== null);
    if (history.length < requestedWindow) {
      await syncDraws(Math.max(300, requestedWindow));
      draws = await listDraws(effectiveParsed.lotteryType, requestedWindow);
      history = draws.map(drawDtoToRecord).filter((d): d is DrawRecord => d !== null);
    }
    if (history.length < requestedWindow) {
      throw new Error(
        `官方历史开奖不足 ${requestedWindow} 期（当前 ${history.length} 期），请稍后重试同步。`,
      );
    }
    const analysisHistory = history.slice(0, requestedWindow);
    const bundle = generateLlmCandidateBundle(effectiveParsed, analysisHistory);
    return { parsed: effectiveParsed, history: analysisHistory, bundle };
  }

  const previewHistory = buildPreviewDraws(
    effectiveParsed.lotteryType,
    Math.max(220, requestedWindow),
  ).slice(0, requestedWindow);
  const bundle = generateLlmCandidateBundle(effectiveParsed, previewHistory);
  return { parsed: effectiveParsed, history: previewHistory, bundle };
}

function drawDtoToRecord(draw: DrawDto): DrawRecord | null {
  if (draw.lottery_type === "kl8") return null;
  const base: DrawRecord = {
    lotteryType: draw.lottery_type,
    issue: draw.issue,
    drawDate: draw.draw_date,
  };
  if (draw.lottery_type === "ssq") {
    const red = draw.numbers.red;
    const blue = draw.numbers.blue;
    if (!red || !blue) return null;
    return { ...base, red, blue };
  }
  const front = draw.numbers.front;
  const back = draw.numbers.back;
  if (!front || !back) return null;
  return { ...base, front, back };
}

async function submitToRust(
  parsed: ParsedRequest,
  history: readonly DrawRecord[],
  bundle: CandidateBundle,
): Promise<RecommendationOutput> {
  const rule = getRuleVersion(parsed.lotteryType);
  const candidatePool = bundle.candidates.map(toCandidatePayload);
  const localTop = candidatePool[0];
  const recommendedNumbers = localTop.ticket;
  const candidateSnapshot = {
    strategy: bundle.strategy,
    local_top_id: localTop.id,
    top_score: bundle.topCandidate.scoreSnapshot.score,
    candidate_count: candidatePool.length,
    candidate_pool: candidatePool,
    top_candidates: candidatePool.slice(0, 8),
    rule_version: rule.ruleVersion,
  };

  const latestIssue = history[0]?.issue ?? "";
  const historySummary = buildHistorySummary(parsed.lotteryType, history, bundle);

  return createRecommendation({
    lottery_type: parsed.lotteryType,
    target_issue: bundle.targetIssue,
    rules_version: rule.ruleVersion,
    user_request: parsed.rawRequest,
    parsed_request: parsedToPayload(parsed),
    ticket_text: localTop.formatted,
    stake_amount: localTop.amount,
    heuristic_score: localTop.score,
    recommended_numbers: recommendedNumbers,
    candidate_snapshot: candidateSnapshot,
    history_summary: historySummary,
    strategy: bundle.strategy,
    history_window_size: bundle.historyWindowSize,
    validated_history_count: bundle.validatedHistoryCount,
    latest_issue: latestIssue,
    candidate_pool: candidatePool,
  });
}

function toCandidatePayload(
  candidate: CandidateBundle["candidates"][number],
  index: number,
): LlmCandidatePayload {
  return {
    id: formatCandidateId(index),
    ticket: ticketToPayload(candidate.ticket),
    amount: candidate.amount,
    formatted: candidate.formatted,
    score: candidate.scoreSnapshot.score,
    breakdown: candidate.scoreSnapshot.breakdown,
    strategy: candidate.scoreSnapshot.strategy,
  };
}

function formatCandidateId(index: number): string {
  return `C${String(index + 1).padStart(3, "0")}`;
}

function parsedToPayload(parsed: ParsedRequest): Record<string, unknown> {
  return {
    lottery_type: parsed.lotteryType,
    budget: parsed.budget,
    tone: parsed.tone,
    play_mode: parsed.playMode,
    additional: parsed.additional,
    exploration_mode: parsed.explorationMode,
    history_window_size: parsed.historyWindowSize,
    history_window_source: parsed.historyWindowSource,
    raw_request: parsed.rawRequest,
    issues: parsed.issues,
  };
}

function ticketToPayload(ticket: Ticket): Record<string, unknown> {
  return ticket as unknown as Record<string, unknown>;
}

function buildHistorySummary(
  lotteryType: string,
  history: readonly DrawRecord[],
  bundle: CandidateBundle,
): Record<string, unknown> {
  const primaryArea: AreaKey = lotteryType === "ssq" ? "red" : "front";
  const secondaryArea: AreaKey = lotteryType === "ssq" ? "blue" : "back";
  return {
    window_size: history.length,
    latest_issue: history[0]?.issue ?? "",
    latest_draws: history.slice(0, 5).map((draw) => ({
      issue: draw.issue,
      draw_date: draw.drawDate,
      numbers: drawRecordNumbers(draw),
    })),
    frequency_profile: {
      primary_area: primaryArea,
      secondary_area: secondaryArea,
      primary: summarizeProfile(buildFrequencyProfile(history, primaryArea)),
      secondary: summarizeProfile(buildFrequencyProfile(history, secondaryArea)),
    },
    candidate_evidence: {
      local_top_ticket: bundle.topCandidate.formatted,
      local_top_score: bundle.topCandidate.scoreSnapshot.score,
      local_score_breakdown: bundle.topCandidate.scoreSnapshot.breakdown,
      compared_candidates: bundle.candidates.slice(0, 8).map((candidate) => ({
        ticket: candidate.formatted,
        amount: candidate.amount,
        score: candidate.scoreSnapshot.score,
        breakdown: candidate.scoreSnapshot.breakdown,
      })),
    },
  };
}

function summarizeProfile(profile: Record<number, FrequencyEntry>) {
  const rows = Object.entries(profile).map(([number, entry]) => ({
    number: Number(number),
    count: entry.count,
    frequency_pct: round2(entry.frequency * 100),
    missing_periods: entry.age,
  }));
  const byHot = [...rows].sort((a, b) => b.count - a.count || a.number - b.number);
  const byCold = [...rows].sort((a, b) => a.count - b.count || b.missing_periods - a.missing_periods);
  const byOverdue = [...rows].sort((a, b) => b.missing_periods - a.missing_periods || a.count - b.count);
  return {
    hot: byHot.slice(0, 8),
    cold: byCold.slice(0, 8),
    overdue: byOverdue.slice(0, 8),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function drawRecordNumbers(draw: DrawRecord): Record<string, number[]> {
  if (draw.lotteryType === "ssq") {
    return { red: draw.red ?? [], blue: draw.blue ?? [] };
  }
  return { front: draw.front ?? [], back: draw.back ?? [] };
}
