/**
 * Typed wrappers around `@tauri-apps/api/core#invoke`.
 *
 * Keeping the command names centralized (and typed) means the UI calls
 * read like function calls instead of stringly-typed IPC. If a command
 * changes on the Rust side, adjust the type here and the TS compiler
 * tells us every caller that needs updating.
 */

import { invoke } from "@tauri-apps/api/core";

import type { LotteryType } from "@/domain/lotteryRules";

function hasTauriHost(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const PREVIEW_KL8_KEY = "lottery-lab.preview.kl8-v1";
const PREVIEW_JC_KEY = "lottery-lab.preview.jc-v1";
const PREVIEW_RECS_KEY = "lottery-lab.preview.recs-v1";

function readPreviewJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writePreviewJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in preview mode.
  }
}

export interface SourceAttempt {
  source_name: string;
  source_url: string | null;
  status: string;
  fetched_count: number;
  valid_count: number;
  invalid_count: number;
  error: string | null;
}

export interface LotterySyncSummary {
  lottery_type: LotteryType;
  status: string;
  degraded: boolean;
  source_name: string | null;
  source_url: string | null;
  inserted_count: number;
  total_fetched: number;
  attempts: SourceAttempt[];
  error_summary: string | null;
}

export interface SyncSummary {
  ssq: LotterySyncSummary;
  dlt: LotterySyncSummary;
}

export interface DrawDto {
  id: number;
  lottery_type: LotteryType | "kl8";
  issue: string;
  draw_date: string;
  numbers: {
    red?: number[];
    blue?: number[];
    front?: number[];
    back?: number[];
    balls?: number[];
  };
  source_name: string | null;
  source_url: string | null;
  fetched_at: string;
}

export interface SyncRunDto {
  id: number;
  lottery_type: LotteryType;
  status: string;
  source_name: string | null;
  source_url: string | null;
  inserted_count: number;
  degraded: boolean;
  attempts: SourceAttempt[];
  error_summary: string | null;
  created_at: string;
}

export interface Analysis {
  source_mode: "llm" | "offline";
  model: string | null;
  markdown: string;
  sections: Record<string, unknown>;
  prompt_roles: string[];
  error: string | null;
}

export interface RecommendationOutput {
  id: number;
  lottery_type: LotteryType;
  target_issue: string;
  user_request: string;
  parsed_request: Record<string, unknown>;
  recommended_numbers: Record<string, unknown>;
  stake_amount: number;
  heuristic_score: number;
  rules_version: string;
  ticket_text: string;
  analysis: Analysis;
  candidate_snapshot: Record<string, unknown>;
  created_at: string;
}

export interface RecommendationDto extends Omit<RecommendationOutput, "analysis"> {
  analysis: Analysis;
}

export interface ReviewDto {
  id: number;
  recommendation_id: number;
  actual_draw: Record<string, number[]>;
  primary_hits: number;
  secondary_hits: number;
  notes: string | null;
  created_at: string;
}

export interface RecommendationInputPayload {
  lottery_type: LotteryType;
  target_issue: string;
  rules_version: string;
  user_request: string;
  parsed_request: Record<string, unknown>;
  ticket_text: string;
  stake_amount: number;
  heuristic_score: number;
  recommended_numbers: Record<string, unknown>;
  candidate_snapshot: Record<string, unknown>;
  history_summary: Record<string, unknown>;
  strategy: string;
  history_window_size: number;
  validated_history_count: number;
  latest_issue: string;
  candidate_pool?: LlmCandidatePayload[];
}

export interface LlmCandidatePayload {
  id: string;
  ticket: Record<string, unknown>;
  amount: number;
  formatted: string;
  score: number;
  breakdown: Record<string, unknown>;
  strategy: string;
}

export interface PromptRecord {
  role_name: string;
  content: string;
  prompt_revision: number;
  prompt_hash: string;
  updated_at: string;
}

export interface AiSettings {
  provider: string | null;
  base_url: string | null;
  model: string | null;
  has_api_key: boolean;
  worldcup_research: LlmProfileSettings;
  worldcup_prediction: LlmProfileSettings;
  worldcup_budget: LlmProfileSettings;
}

export interface LlmProfileSettings {
  provider: string | null;
  base_url: string | null;
  model: string | null;
  has_api_key: boolean;
  api_key_source: "profile" | "global" | "none" | string;
}

export interface AiSettingsInput {
  provider?: string;
  base_url?: string;
  model?: string;
  api_key?: string;
  worldcup_research?: LlmProfileInput;
  worldcup_prediction?: LlmProfileInput;
  worldcup_budget?: LlmProfileInput;
}

export interface LlmProfileInput {
  provider?: string;
  base_url?: string;
  model?: string;
  api_key?: string;
}

export interface LlmModelList {
  provider: string;
  base_url: string;
  models: string[];
}

export interface LlmConnectionTest {
  ok: boolean;
  provider: string;
  base_url: string;
  model: string;
  message: string;
}

export interface WorldCupMatchDto {
  id: number;
  fifa_match_id: string;
  match_no: number;
  stage: string;
  group_name: string | null;
  home_team: string;
  away_team: string;
  kickoff_utc: string;
  kickoff_beijing: string;
  venue: string;
  city: string;
  country: string;
  status: string;
  result: string | null;
  source_url: string;
  updated_at: string;
  intelligence_count: number;
  latest_prediction_id: number | null;
  latest_plan_id: number | null;
}

export interface WorldCupScheduleSync {
  inserted_or_updated: number;
  total_matches: number;
  source_name: string;
  source_url: string;
  status: string;
  message: string;
  fetched_at: string;
}

export interface SourceHealthDto {
  id: number;
  source_name: string;
  source_level: string;
  status: string;
  message: string | null;
  source_url: string | null;
  fetched_at: string;
  field_coverage: number;
  failure_rate: number;
  recommended_refresh_seconds: number;
}

export interface EvidenceItemDto {
  id: number;
  research_run_id: number;
  match_id: number;
  category: string;
  source_level: string;
  source_name: string;
  url: string;
  title: string;
  published_at: string | null;
  fetched_at: string;
  extracted_json: Record<string, unknown>;
  raw_hash: string;
  credibility: number;
  rule_check_json: Record<string, unknown>;
  accepted_by_rule: boolean;
  audit_status: string;
}

export interface ResearchRunDto {
  id: number;
  match_id: number;
  trigger_type: string;
  research_model_profile: Record<string, unknown>;
  search_plan_json: Record<string, unknown>;
  status: string;
  started_at: string;
  completed_at: string | null;
  evidence_bundle_hash: string;
  estimated_cost: number;
  actual_cost: number;
  evidence_count: number;
  accepted_count: number;
}

export interface PredictionRunDto {
  id: number;
  match_id: number;
  research_run_id: number | null;
  model_profile: Record<string, unknown>;
  prompt_revision: number;
  evidence_bundle_hash: string;
  local_probability: Record<string, number>;
  llm_probability: Record<string, number>;
  market_probability: Record<string, number>;
  final_probability: Record<string, number>;
  scoreline_distribution: Array<Record<string, unknown>>;
  confidence: number;
  disagreement_score: number;
  analysis_markdown: string;
  created_at: string;
}

export interface BudgetPlanDto {
  id: number;
  match_id: number;
  prediction_run_id: number | null;
  odds_snapshot_id: number | null;
  planning_mode: "official" | "reference_only" | "analysis_only" | string;
  budget: number;
  risk_mode: string;
  plan_json: Record<string, unknown>;
  expected_value: number;
  max_loss: number;
  status: string;
  created_at: string;
}

export interface WorldCupMatchDetailDto {
  match_info: WorldCupMatchDto;
  evidence: EvidenceItemDto[];
  predictions: PredictionRunDto[];
  budget_plans: BudgetPlanDto[];
  source_health: SourceHealthDto[];
}

export interface OddsSyncSummary {
  source_name: string;
  source_level: string;
  status: string;
  message: string;
  events_found: number;
  odds_found: number;
  fetched_at: string;
}

export interface QueueJobDto {
  id: number;
  job_type: string;
  status: string;
  payload_json: Record<string, unknown>;
  estimated_cost: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface BacktestRunDto {
  id: number;
  lottery_type: LotteryType | "kl8";
  request_text: string;
  start_issue: string;
  end_issue: string;
  strategies: string[];
  summary: Record<string, unknown>;
  config_snapshot: Record<string, unknown>;
  report_markdown: string | null;
  created_at: string;
  sample_count: number;
}

export interface BacktestSampleDto {
  id: number;
  backtest_run_id: number;
  strategy_name: string;
  issue: string;
  generated_numbers: Record<string, unknown>;
  actual_numbers: Record<string, number[]>;
  score_snapshot: Record<string, unknown>;
  hit_summary: Record<string, number>;
}

export interface BacktestRunPayload {
  lottery_type: LotteryType | "kl8";
  request_text: string;
  start_issue: string;
  end_issue: string;
  strategies: string[];
  summary: Record<string, unknown>;
  config_snapshot: Record<string, unknown>;
  report_markdown: string | null;
  samples: Array<{
    strategy_name: string;
    issue: string;
    generated_numbers: Record<string, unknown>;
    actual_numbers: Record<string, number[]>;
    score_snapshot: Record<string, unknown>;
    hit_summary: Record<string, number>;
  }>;
}

export interface BacktestExportPayload {
  filename: string;
  mime: string;
  bytes: number[];
}

export function syncDraws(limit?: number): Promise<SyncSummary> {
  return invoke<SyncSummary>("sync_draws", { limit });
}

export function listDraws(
  lotteryType: LotteryType | "kl8",
  limit?: number,
): Promise<DrawDto[]> {
  return invoke<DrawDto[]>("list_draws", { lotteryType, limit });
}

export function listSyncRuns(limit?: number): Promise<SyncRunDto[]> {
  return invoke<SyncRunDto[]>("list_sync_runs", { limit });
}

export function createRecommendation(
  input: RecommendationInputPayload,
): Promise<RecommendationOutput> {
  if (!hasTauriHost()) {
    const store = readPreviewJson<RecommendationDto[]>(PREVIEW_RECS_KEY, []);
    const nextId = store.reduce((max, item) => Math.max(max, item.id), 0) + 1;
    const item: RecommendationOutput = {
      id: nextId,
      lottery_type: input.lottery_type,
      target_issue: input.target_issue,
      user_request: input.user_request,
      parsed_request: input.parsed_request,
      recommended_numbers: input.recommended_numbers,
      stake_amount: input.stake_amount,
      heuristic_score: input.heuristic_score,
      rules_version: input.rules_version,
      ticket_text: input.ticket_text,
      analysis: {
        source_mode: "offline",
        model: null,
        markdown:
          "当前为浏览器预览模式，方案已存入本机预览账本。\n\n安装 Android APK 后会自动连接本地 SQLite 与配置的大模型解读。",
        sections: {},
        prompt_roles: [],
        error: null,
      },
      candidate_snapshot: input.candidate_snapshot,
      created_at: new Date().toISOString(),
    };
    writePreviewJson(PREVIEW_RECS_KEY, [item, ...store]);
    return Promise.resolve(item);
  }
  return invoke<RecommendationOutput>("create_recommendation", { input });
}

export function listRecommendations(
  limit?: number,
): Promise<RecommendationDto[]> {
  if (!hasTauriHost()) {
    const store = readPreviewJson<RecommendationDto[]>(PREVIEW_RECS_KEY, []);
    return Promise.resolve(typeof limit === "number" ? store.slice(0, limit) : store);
  }
  return invoke<RecommendationDto[]>("list_recommendations", { limit });
}

export function deleteRecommendations(ids: number[]): Promise<number> {
  if (!hasTauriHost()) {
    const store = readPreviewJson<RecommendationDto[]>(PREVIEW_RECS_KEY, []);
    const idSet = new Set(ids);
    const next = store.filter((item) => !idSet.has(item.id));
    writePreviewJson(PREVIEW_RECS_KEY, next);
    return Promise.resolve(store.length - next.length);
  }
  return invoke<number>("delete_recommendations", { ids });
}

export function reviewPending(): Promise<number> {
  if (!hasTauriHost()) return Promise.resolve(0);
  return invoke<number>("review_pending");
}

export function listReviews(limit?: number): Promise<ReviewDto[]> {
  if (!hasTauriHost()) return Promise.resolve([]);
  void limit;
  return invoke<ReviewDto[]>("list_reviews", { limit });
}

export function saveBacktest(input: BacktestRunPayload): Promise<number> {
  return invoke<number>("save_backtest", { input });
}

export function listBacktests(limit?: number): Promise<BacktestRunDto[]> {
  return invoke<BacktestRunDto[]>("list_backtests", { limit });
}

export function getBacktestSamples(runId: number): Promise<BacktestSampleDto[]> {
  return invoke<BacktestSampleDto[]>("get_backtest_samples", { runId });
}

export function exportBacktest(
  runId: number,
  format: "json" | "csv",
): Promise<BacktestExportPayload> {
  return invoke<BacktestExportPayload>("export_backtest", { runId, format });
}

export function getPrompts(): Promise<PromptRecord[]> {
  return invoke<PromptRecord[]>("get_prompts");
}

export function savePrompts(
  updates: Array<{ role_name: string; content: string }>,
): Promise<PromptRecord[]> {
  return invoke<PromptRecord[]>("save_prompts", { updates });
}

export function resetPrompts(): Promise<PromptRecord[]> {
  return invoke<PromptRecord[]>("reset_prompts");
}

export function getAiSettings(): Promise<AiSettings> {
  return invoke<AiSettings>("get_ai_settings");
}

export function saveAiSettings(input: AiSettingsInput): Promise<AiSettings> {
  return invoke<AiSettings>("save_ai_settings", { input });
}

export function listLlmModels(profile?: string): Promise<LlmModelList> {
  return invoke<LlmModelList>("list_llm_models", { profile });
}

export function testLlmConnection(profile?: string): Promise<LlmConnectionTest> {
  return invoke<LlmConnectionTest>("test_llm_connection", { profile });
}

export function syncWorldCupSchedule(): Promise<WorldCupScheduleSync> {
  return invoke<WorldCupScheduleSync>("sync_worldcup_schedule");
}

export function listWorldCupMatches(): Promise<WorldCupMatchDto[]> {
  return invoke<WorldCupMatchDto[]>("list_worldcup_matches");
}

export function getWorldCupMatchDetail(
  matchId: number,
): Promise<WorldCupMatchDetailDto> {
  return invoke<WorldCupMatchDetailDto>("get_worldcup_match_detail", {
    matchId,
  });
}

export function fetchPreMatchIntelligence(input: {
  match_id: number;
  query?: string;
  trigger_type?: string;
}): Promise<ResearchRunDto> {
  return invoke<ResearchRunDto>("fetch_pre_match_intelligence", { input });
}

export function listMatchEvidence(matchId: number): Promise<EvidenceItemDto[]> {
  return invoke<EvidenceItemDto[]>("list_match_evidence", { matchId });
}

export function runMatchPrediction(input: {
  match_id: number;
  research_run_id?: number | null;
}): Promise<PredictionRunDto> {
  return invoke<PredictionRunDto>("run_match_prediction", { input });
}

export function syncSportteryWorldCupOdds(): Promise<OddsSyncSummary> {
  return invoke<OddsSyncSummary>("sync_sporttery_worldcup_odds");
}

export function syncReferenceOddsSources(): Promise<OddsSyncSummary> {
  return invoke<OddsSyncSummary>("sync_reference_odds_sources");
}

export function createWorldCupBudgetPlan(input: {
  match_id: number;
  prediction_run_id?: number | null;
  budget?: number;
  risk_mode?: string;
}): Promise<BudgetPlanDto> {
  return invoke<BudgetPlanDto>("create_worldcup_budget_plan", { input });
}

export function listWorldCupSourceHealth(
  limit?: number,
): Promise<SourceHealthDto[]> {
  return invoke<SourceHealthDto[]>("list_worldcup_source_health", { limit });
}

export function listWorldCupQueueJobs(limit?: number): Promise<QueueJobDto[]> {
  return invoke<QueueJobDto[]>("list_worldcup_queue_jobs", { limit });
}

export function cancelWorldCupQueueJob(jobId: number): Promise<boolean> {
  return invoke<boolean>("cancel_worldcup_queue_job", { jobId });
}

// --- Happy 8, Jingcai Football & Cloud Sync Hub ---------------------------

export interface Kl8SalesDto {
  issue: string;
  sale_end_time: string;
  source: string;
  estimated_deadline: boolean;
  fetched_at: number;
}

export interface Kl8DrawDto {
  issue: string;
  date: string;
  numbers: number[];
  top: number | null;
  awards: Record<string, number>;
  awards_confirmed: boolean;
  manual: boolean;
  source: string | null;
}

export interface Kl8BetDto {
  id: string;
  issue: string | null;
  draft: boolean;
  rows: number[][];
  time: number;
  synced?: boolean;
}

export interface Kl8LedgerDto {
  bets: Kl8BetDto[];
  draws: Record<string, Kl8DrawDto>;
  cloud_connected: boolean;
  last_sync_at: string | null;
}

export interface JcResultDto {
  matchId: string;
  matchDate?: string | null;
  home: number;
  away: number;
  halfHome?: number | null;
  halfAway?: number | null;
  status: string;
  manual: boolean;
  source?: string | null;
}

export interface JcPlanLeg {
  matchId: string | number;
  num: string;
  home: string;
  away: string;
  league?: string;
  matchDate?: string;
  matchTime?: string;
  kickoff: number;
  market: "had" | "hhad" | "crs" | "ttg" | "hafu";
  code: string;
  label: string;
  sp: number;
  line: number;
  single?: boolean;
  allUp?: boolean;
  reason?: string;
  risk?: string;
}

export interface JcPlanDto {
  id: string;
  time: number;
  legs: JcPlanLeg[];
  multiple: number;
  estimate?: number;
  source?: string;
  aiJobId?: string | null;
  aiTier?: string | null;
  model?: string | null;
  provider?: string | null;
  ticket?: {
    legs: JcPlanLeg[];
    multiple: number;
    confirmedAt?: number;
  } | null;
  settlement?: Record<string, unknown>;
}

export interface JcLedgerDto {
  plans: JcPlanDto[];
  results: Record<string, JcResultDto>;
  cloud_connected: boolean;
}

export interface CloudStatusDto {
  base_url: string;
  connected: boolean;
  has_device_token: boolean;
  last_sync_at: string | null;
  message: string;
}

export interface CloudSyncResultDto {
  happy8_bets_total: number;
  happy8_draws_total: number;
  football_plans_total: number;
  synced_at: string;
  message: string;
}

export function kl8CurrentSales(): Promise<Kl8SalesDto> {
  return invoke<Kl8SalesDto>("kl8_current_sales");
}

export function kl8SyncDraws(limit?: number): Promise<number> {
  return invoke<number>("kl8_sync_draws", { limit });
}

export function kl8GetLedger(): Promise<Kl8LedgerDto> {
  if (!hasTauriHost()) {
    return Promise.resolve(
      readPreviewJson<Kl8LedgerDto>(PREVIEW_KL8_KEY, {
        bets: [],
        draws: {},
        cloud_connected: false,
        last_sync_at: null,
      }),
    );
  }
  return invoke<Kl8LedgerDto>("kl8_get_ledger");
}

export function kl8SaveBet(bet: Kl8BetDto): Promise<Kl8BetDto> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<Kl8LedgerDto>(PREVIEW_KL8_KEY, {
      bets: [],
      draws: {},
      cloud_connected: false,
      last_sync_at: null,
    });
    const saved: Kl8BetDto = { ...bet, synced: false };
    const nextBets = [saved, ...ledger.bets.filter((item) => item.id !== saved.id)];
    writePreviewJson(PREVIEW_KL8_KEY, { ...ledger, bets: nextBets });
    return Promise.resolve(saved);
  }
  return invoke<Kl8BetDto>("kl8_save_bet", { bet });
}

export function kl8DeleteBets(ids: string[]): Promise<number> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<Kl8LedgerDto>(PREVIEW_KL8_KEY, {
      bets: [],
      draws: {},
      cloud_connected: false,
      last_sync_at: null,
    });
    const idSet = new Set(ids);
    const nextBets = ledger.bets.filter((item) => !idSet.has(item.id));
    writePreviewJson(PREVIEW_KL8_KEY, { ...ledger, bets: nextBets });
    return Promise.resolve(ledger.bets.length - nextBets.length);
  }
  return invoke<number>("kl8_delete_bets", { ids });
}

export function kl8SaveManualDraw(input: {
  issue: string;
  numbers: number[];
  top?: number | null;
}): Promise<Kl8DrawDto> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<Kl8LedgerDto>(PREVIEW_KL8_KEY, {
      bets: [],
      draws: {},
      cloud_connected: false,
      last_sync_at: null,
    });
    const draw: Kl8DrawDto = {
      issue: input.issue,
      date: new Date().toISOString().slice(0, 10),
      numbers: [...input.numbers].sort((a, b) => a - b),
      top: input.top ?? 5_000_000,
      awards: {},
      awards_confirmed: true,
      manual: true,
      source: "手动录入",
    };
    writePreviewJson(PREVIEW_KL8_KEY, {
      ...ledger,
      draws: { ...ledger.draws, [draw.issue]: draw },
    });
    return Promise.resolve(draw);
  }
  return invoke<Kl8DrawDto>("kl8_save_manual_draw", { input });
}

export function jcFetchFeed(): Promise<Record<string, unknown>> {
  return invoke<Record<string, unknown>>("jc_fetch_feed");
}

export function jcGetLedger(): Promise<JcLedgerDto> {
  if (!hasTauriHost()) {
    return Promise.resolve(
      readPreviewJson<JcLedgerDto>(PREVIEW_JC_KEY, {
        plans: [],
        results: {},
        cloud_connected: false,
      }),
    );
  }
  return invoke<JcLedgerDto>("jc_get_ledger");
}

export function jcSavePlan(plan: JcPlanDto): Promise<JcPlanDto> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<JcLedgerDto>(PREVIEW_JC_KEY, {
      plans: [],
      results: {},
      cloud_connected: false,
    });
    const nextPlans = [plan, ...ledger.plans.filter((item) => item.id !== plan.id)];
    writePreviewJson(PREVIEW_JC_KEY, { ...ledger, plans: nextPlans });
    return Promise.resolve(plan);
  }
  return invoke<JcPlanDto>("jc_save_plan", { plan });
}

export function jcConfirmTicket(input: {
  id: string;
  prices: number[];
  multiple: number;
}): Promise<JcPlanDto> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<JcLedgerDto>(PREVIEW_JC_KEY, {
      plans: [],
      results: {},
      cloud_connected: false,
    });
    const existing = ledger.plans.find((p) => p.id === input.id);
    if (!existing) throw new Error("未找到方案");
    const updated: JcPlanDto = {
      ...existing,
      ticket: {
        legs: existing.legs.map((leg, i) => ({
          ...leg,
          sp: input.prices[i] ?? leg.sp,
        })),
        multiple: input.multiple,
        confirmedAt: Date.now(),
      },
    };
    writePreviewJson(PREVIEW_JC_KEY, {
      ...ledger,
      plans: ledger.plans.map((p) => (p.id === updated.id ? updated : p)),
    });
    return Promise.resolve(updated);
  }
  return invoke<JcPlanDto>("jc_confirm_ticket", { input });
}

export function jcDeletePlan(id: string): Promise<boolean> {
  if (!hasTauriHost()) {
    const ledger = readPreviewJson<JcLedgerDto>(PREVIEW_JC_KEY, {
      plans: [],
      results: {},
      cloud_connected: false,
    });
    const nextPlans = ledger.plans.filter((p) => p.id !== id);
    writePreviewJson(PREVIEW_JC_KEY, { ...ledger, plans: nextPlans });
    return Promise.resolve(nextPlans.length < ledger.plans.length);
  }
  return invoke<boolean>("jc_delete_plan", { id });
}

export function jcSyncResults(dates: string[]): Promise<number> {
  if (!hasTauriHost()) return Promise.resolve(0);
  void dates;
  return invoke<number>("jc_sync_results", { dates });
}

export function jcSaveManualResult(input: {
  match_id: string;
  full_score: string;
  half_score?: string | null;
}): Promise<JcResultDto> {
  if (!hasTauriHost()) {
    const [homeStr, awayStr] = input.full_score.split(/[:：-]/);
    const home = Number(homeStr);
    const away = Number(awayStr);
    const ledger = readPreviewJson<JcLedgerDto>(PREVIEW_JC_KEY, {
      plans: [],
      results: {},
      cloud_connected: false,
    });
    const res: JcResultDto = {
      matchId: input.match_id,
      matchDate: null,
      home: Number.isFinite(home) ? home : 0,
      away: Number.isFinite(away) ? away : 0,
      status: "final",
      manual: true,
      source: "手动录入",
    };
    writePreviewJson(PREVIEW_JC_KEY, {
      ...ledger,
      results: { ...ledger.results, [res.matchId]: res },
    });
    return Promise.resolve(res);
  }
  return invoke<JcResultDto>("jc_save_manual_result", { input });
}

export function cloudGetStatus(): Promise<CloudStatusDto> {
  return invoke<CloudStatusDto>("cloud_get_status");
}

export function cloudConnect(input: {
  base_url: string;
  credential: string;
}): Promise<CloudStatusDto> {
  return invoke<CloudStatusDto>("cloud_connect", { input });
}

export function cloudDisconnect(): Promise<CloudStatusDto> {
  return invoke<CloudStatusDto>("cloud_disconnect");
}

export function cloudSyncAll(): Promise<CloudSyncResultDto> {
  return invoke<CloudSyncResultDto>("cloud_sync_all");
}

export function cloudProxy<T = unknown>(input: {
  path: string;
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
}): Promise<T> {
  return invoke<T>("cloud_proxy", { input });
}
