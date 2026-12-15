/**
 * Settings page — Cloudflare Cloud Sync, General AI Settings, and collapsible
 * Advanced Configuration (World Cup stage overrides & expert Role Prompts).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  KeyRound,
  Link2Off,
  ListChecks,
  RefreshCw,
  Save,
  Search,
  WalletCards,
  Wifi,
  Sparkles,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import {
  cloudConnect,
  cloudDisconnect,
  cloudGetStatus,
  cloudSyncAll,
  getAiSettings,
  listLlmModels,
  saveAiSettings,
  testLlmConnection,
  type AiSettings,
  type AiSettingsInput,
  type LlmConnectionTest,
  type LlmProfileSettings,
} from "@/lib/ipc";
import { formatError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { PromptsPage } from "@/pages/PromptsPage";

const PROVIDER_PRESETS: {
  value: string;
  label: string;
  baseUrl: string;
  model: string;
}[] = [
  {
    value: "openai",
    label: "OpenAI Compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    value: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-20250514",
  },
  {
    value: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-3.5-sonnet",
  },
  {
    value: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "local-model",
  },
  { value: "custom", label: "Custom", baseUrl: "", model: "" },
];

const FIELD_CLASS = "min-h-[42px] rounded-xl border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-brand/25";

type LlmFormState = {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
};

type WorldCupProfileKey =
  | "worldcupResearch"
  | "worldcupPrediction"
  | "worldcupBudget";

type ProfileModelState = Record<WorldCupProfileKey, string[]>;
type ProfileMenuState = Record<WorldCupProfileKey, boolean>;
type ProfileConnectionState = Partial<Record<WorldCupProfileKey, LlmConnectionTest>>;

const DEFAULT_FORM: LlmFormState = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKey: "",
};

const WORLD_CUP_PROFILE_META: Array<{
  key: WorldCupProfileKey;
  ipcProfile: "worldcup_research" | "worldcup_prediction" | "worldcup_budget";
  title: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    key: "worldcupResearch",
    ipcProfile: "worldcup_research",
    title: "赛前情报模型",
    description: "用于生成搜索计划和审查情报来源。",
    icon: Search,
  },
  {
    key: "worldcupPrediction",
    ipcProfile: "worldcup_prediction",
    title: "比赛模拟模型",
    description: "用于结合已审查情报输出胜平负分析。",
    icon: BrainCircuit,
  },
  {
    key: "worldcupBudget",
    ipcProfile: "worldcup_budget",
    title: "预算模拟模型",
    description: "用于把赔率状态和风险偏好整理成中文预算说明。",
    icon: WalletCards,
  },
];

export function SettingsPage(): JSX.Element {
  const [searchParams] = useSearchParams();
  const initialPromptsOpen = searchParams.get("section") === "prompts";

  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ["ai-settings"],
    queryFn: () => getAiSettings(),
    retry: 0,
  });

  const [form, setForm] = useState<LlmFormState>(DEFAULT_FORM);
  const [worldCupForms, setWorldCupForms] = useState<
    Record<WorldCupProfileKey, LlmFormState>
  >({
    worldcupResearch: DEFAULT_FORM,
    worldcupPrediction: DEFAULT_FORM,
    worldcupBudget: DEFAULT_FORM,
  });
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [profileModels, setProfileModels] = useState<ProfileModelState>({
    worldcupResearch: [],
    worldcupPrediction: [],
    worldcupBudget: [],
  });
  const [profileMenuOpen, setProfileMenuOpen] = useState<ProfileMenuState>({
    worldcupResearch: false,
    worldcupPrediction: false,
    worldcupBudget: false,
  });
  const [connectionResult, setConnectionResult] =
    useState<LlmConnectionTest | null>(null);
  const [profileConnectionResult, setProfileConnectionResult] =
    useState<ProfileConnectionState>({});
  const [worldCupOpen, setWorldCupOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(initialPromptsOpen);

  useEffect(() => {
    if (settingsQuery.data) {
      setForm((prev) => ({
        ...prev,
        provider: settingsQuery.data.provider ?? prev.provider,
        baseUrl: settingsQuery.data.base_url ?? prev.baseUrl,
        model: settingsQuery.data.model ?? prev.model,
        apiKey: "",
      }));
      setWorldCupForms({
        worldcupResearch: profileToForm(
          settingsQuery.data.worldcup_research,
          formFromSettings(settingsQuery.data),
        ),
        worldcupPrediction: profileToForm(
          settingsQuery.data.worldcup_prediction,
          formFromSettings(settingsQuery.data),
        ),
        worldcupBudget: profileToForm(
          settingsQuery.data.worldcup_budget,
          formFromSettings(settingsQuery.data),
        ),
      });
    }
  }, [settingsQuery.data]);

  const buildInput = (): AiSettingsInput => {
    const input: AiSettingsInput = {
      provider: form.provider.trim(),
      base_url: form.baseUrl.trim(),
      model: form.model.trim(),
      worldcup_research: profileInput(worldCupForms.worldcupResearch),
      worldcup_prediction: profileInput(worldCupForms.worldcupPrediction),
      worldcup_budget: profileInput(worldCupForms.worldcupBudget),
    };
    const key = form.apiKey.trim();
    if (key) input.api_key = key;
    return input;
  };

  const applySettings = (settings: AiSettings) => {
    queryClient.setQueryData<AiSettings>(["ai-settings"], settings);
    setSavedAt(new Date().toLocaleTimeString("zh-CN"));
    const globalForm = formFromSettings(settings);
    setForm((prev) => ({
      ...prev,
      provider: globalForm.provider,
      baseUrl: globalForm.baseUrl,
      model: globalForm.model,
      apiKey: "",
    }));
    setWorldCupForms({
      worldcupResearch: profileToForm(settings.worldcup_research, globalForm),
      worldcupPrediction: profileToForm(settings.worldcup_prediction, globalForm),
      worldcupBudget: profileToForm(settings.worldcup_budget, globalForm),
    });
  };

  const saveMutation = useMutation({
    mutationFn: (input: AiSettingsInput) => saveAiSettings(input),
    onSuccess: (settings) => {
      applySettings(settings);
      setConnectionResult(null);
    },
  });

  const modelsMutation = useMutation({
    mutationFn: async () => {
      const settings = await saveAiSettings(buildInput());
      const modelList = await listLlmModels();
      return { settings, modelList };
    },
    onSuccess: ({ settings, modelList }) => {
      applySettings(settings);
      setAvailableModels(modelList.models);
      setModelMenuOpen(modelList.models.length > 0);
      setConnectionResult(null);
      if (!form.model.trim() && modelList.models.length > 0) {
        setForm((prev) => ({ ...prev, model: modelList.models[0] }));
      }
    },
  });

  const connectionMutation = useMutation({
    mutationFn: async () => {
      const settings = await saveAiSettings(buildInput());
      const result = await testLlmConnection();
      return { settings, result };
    },
    onSuccess: ({ settings, result }) => {
      applySettings(settings);
      setConnectionResult(result);
    },
  });

  const profileModelsMutation = useMutation({
    mutationFn: async (profile: (typeof WORLD_CUP_PROFILE_META)[number]) => {
      const settings = await saveAiSettings(buildInput());
      const modelList = await listLlmModels(profile.ipcProfile);
      return { settings, modelList, profileKey: profile.key };
    },
    onSuccess: ({ settings, modelList, profileKey }) => {
      applySettings(settings);
      setProfileModels((prev) => ({ ...prev, [profileKey]: modelList.models }));
      setProfileMenuOpen((prev) => ({
        ...prev,
        [profileKey]: modelList.models.length > 0,
      }));
      setProfileConnectionResult((prev) => ({
        ...prev,
        [profileKey]: undefined,
      }));
      if (!worldCupForms[profileKey].model.trim() && modelList.models.length > 0) {
        setWorldCupForms((prev) => ({
          ...prev,
          [profileKey]: { ...prev[profileKey], model: modelList.models[0] },
        }));
      }
    },
  });

  const profileConnectionMutation = useMutation({
    mutationFn: async (profile: (typeof WORLD_CUP_PROFILE_META)[number]) => {
      const settings = await saveAiSettings(buildInput());
      const result = await testLlmConnection(profile.ipcProfile);
      return { settings, result, profileKey: profile.key };
    },
    onSuccess: ({ settings, result, profileKey }) => {
      applySettings(settings);
      setProfileConnectionResult((prev) => ({ ...prev, [profileKey]: result }));
    },
  });

  const current: AiSettings | undefined = settingsQuery.data;
  const busy =
    saveMutation.isPending ||
    modelsMutation.isPending ||
    connectionMutation.isPending ||
    profileModelsMutation.isPending ||
    profileConnectionMutation.isPending;
  const actionError =
    saveMutation.error ??
    modelsMutation.error ??
    connectionMutation.error ??
    profileModelsMutation.error ??
    profileConnectionMutation.error;
  const statusText = getStatusText({
    current,
    savedAt,
    savePending: saveMutation.isPending,
    modelsPending: modelsMutation.isPending,
    connectionPending: connectionMutation.isPending,
  });

  return (
    <div className="space-y-4">
      {/* 1. Cloudflare 云端同步卡 */}
      <CloudBridgeCard />

      {/* 2. 通用大模型设置卡 */}
      <form
        className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-card"
        onSubmit={(event) => {
          event.preventDefault();
          saveMutation.mutate(buildInput());
        }}
      >
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="leading-tight">
            <h2 className="text-[15px] font-bold tracking-tight">通用 AI 模型设置</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              用于双色球、大乐透与世界杯分析，密钥仅保存于本机
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span className="text-muted-foreground">模型服务</span>
            <select
              value={form.provider}
              onChange={(event) => handleProviderChange(event.target.value, setForm)}
              className={FIELD_CLASS}
            >
              {PROVIDER_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span className="text-muted-foreground">接口地址</span>
            <input
              value={form.baseUrl}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, baseUrl: event.target.value }))
              }
              className={FIELD_CLASS}
            />
          </label>
          <div className="flex flex-col gap-1 text-xs font-medium">
            <span className="text-muted-foreground">模型名称</span>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  value={form.model}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, model: event.target.value }))
                  }
                  onFocus={() => setModelMenuOpen(availableModels.length > 0)}
                  onBlur={() => setModelMenuOpen(false)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setModelMenuOpen(false);
                  }}
                  placeholder="gpt-4o-mini"
                  className={cn(FIELD_CLASS, "w-full pr-9")}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-1 inline-flex w-8 items-center justify-center text-muted-foreground hover:text-foreground"
                  disabled={availableModels.length === 0}
                  onClick={() => setModelMenuOpen((open) => !open)}
                  aria-label="展开模型列表"
                >
                  <ChevronDown className="h-4 w-4" aria-hidden />
                </button>
                {modelMenuOpen && availableModels.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-md border border-border bg-card shadow-lg">
                    {availableModels.map((model) => (
                      <button
                        key={model}
                        type="button"
                        className={cn(
                          "block w-full truncate px-3 py-2 text-left text-xs hover:bg-accent hover:text-accent-foreground",
                          model === form.model && "bg-accent text-accent-foreground",
                        )}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setForm((prev) => ({ ...prev, model }));
                          setModelMenuOpen(false);
                        }}
                        title={model}
                      >
                        {model}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => modelsMutation.mutate()}
                disabled={busy || form.baseUrl.trim().length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-60"
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden />
                获取模型
              </button>
            </div>
            {availableModels.length > 0 && (
              <span className="text-[11px] text-muted-foreground">
                已获取 {availableModels.length} 个模型
              </span>
            )}
          </div>
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span className="flex items-center gap-1 text-muted-foreground">
              <KeyRound className="h-3 w-3" aria-hidden /> 接口密钥
            </span>
            <input
              type="password"
              value={form.apiKey}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, apiKey: event.target.value }))
              }
              placeholder={
                current?.has_api_key
                  ? "已设置（留空不变）"
                  : "尚未设置，填入以启用智能解释"
              }
              className={FIELD_CLASS}
            />
          </label>
        </div>

        {connectionResult && (
          <p
            className={cn(
              "flex items-center gap-1 text-xs",
              connectionResult.ok ? "text-emerald-700" : "text-destructive",
            )}
          >
            {connectionResult.ok && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}
            {connectionResult.message}
          </p>
        )}

        {actionError && (
          <p className="text-xs text-destructive">
            操作失败：{errorMessage(actionError)}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="text-[11px] text-muted-foreground">{statusText}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => connectionMutation.mutate()}
              disabled={
                busy ||
                form.baseUrl.trim().length === 0 ||
                form.model.trim().length === 0
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
            >
              {connectionMutation.isPending ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Wifi className="h-3.5 w-3.5" aria-hidden />
              )}
              测试连接
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-4 text-xs font-bold text-white shadow-brand disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden />
              保存设置
            </button>
          </div>
        </div>
      </form>

      {/* 3. 高级实验配置折叠手风琴 */}
      <section className="space-y-2.5">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <button
            type="button"
            onClick={() => setWorldCupOpen((v) => !v)}
            aria-expanded={worldCupOpen}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <div>
              <div className="text-sm font-semibold">世界杯分场景独立模型</div>
              <div className="text-[11px] text-muted-foreground">
                默认跟随上方通用模型，按需展开单独配置
              </div>
            </div>
            {worldCupOpen ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
            )}
          </button>

          {worldCupOpen && (
            <div className="space-y-3 border-t border-border p-4">
              <div className="grid gap-3 xl:grid-cols-3">
                {WORLD_CUP_PROFILE_META.map((profile) => (
                  <WorldCupProfileCard
                    key={profile.key}
                    meta={profile}
                    value={worldCupForms[profile.key]}
                    saved={settingsQuery.data?.[profileToSettingsField(profile.key)]}
                    models={profileModels[profile.key]}
                    menuOpen={profileMenuOpen[profile.key]}
                    connectionResult={profileConnectionResult[profile.key]}
                    busy={busy}
                    onChange={(next) =>
                      setWorldCupForms((prev) => ({
                        ...prev,
                        [profile.key]: next,
                      }))
                    }
                    onProviderChange={(provider) =>
                      setWorldCupForms((prev) => ({
                        ...prev,
                        [profile.key]: providerChangedState(
                          provider,
                          prev[profile.key],
                        ),
                      }))
                    }
                    onMenuOpenChange={(open) =>
                      setProfileMenuOpen((prev) => ({
                        ...prev,
                        [profile.key]: open,
                      }))
                    }
                    onFetchModels={() => profileModelsMutation.mutate(profile)}
                    onTestConnection={() => profileConnectionMutation.mutate(profile)}
                  />
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => saveMutation.mutate(buildInput())}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong text-xs font-bold text-white shadow-brand"
              >
                <Save className="h-3.5 w-3.5" aria-hidden />
                保存分场景模型配置
              </button>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <button
            type="button"
            onClick={() => setPromptsOpen((v) => !v)}
            aria-expanded={promptsOpen}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <div>
              <div className="text-sm font-semibold">AI 选号角色提示词</div>
              <div className="text-[11px] text-muted-foreground">
                自定义选号总控 / 彩票专家 / 数学专家 / 建模师提示词
              </div>
            </div>
            {promptsOpen ? (
              <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
            )}
          </button>

          {promptsOpen && (
            <div className="border-t border-border p-4">
              <PromptsPage embedded />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function handleProviderChange(
  value: string,
  setForm: Dispatch<
    SetStateAction<{
      provider: string;
      baseUrl: string;
      model: string;
      apiKey: string;
    }>
  >,
) {
  setForm((prev) => providerChangedState(value, prev));
}

function WorldCupProfileCard(props: {
  meta: (typeof WORLD_CUP_PROFILE_META)[number];
  value: LlmFormState;
  saved: LlmProfileSettings | undefined;
  models: string[];
  menuOpen: boolean;
  connectionResult: LlmConnectionTest | undefined;
  busy: boolean;
  onChange: (value: LlmFormState) => void;
  onProviderChange: (provider: string) => void;
  onMenuOpenChange: (open: boolean) => void;
  onFetchModels: () => void;
  onTestConnection: () => void;
}): JSX.Element {
  const Icon = props.meta.icon;
  return (
    <section className="rounded-lg border border-border bg-background p-3">
      <div className="mb-3 flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0">
          <h4 className="text-sm font-medium leading-5">{props.meta.title}</h4>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {props.meta.description}
          </p>
        </div>
      </div>
      <div className="space-y-2.5">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">服务商</span>
          <select
            value={props.value.provider}
            onChange={(event) => props.onProviderChange(event.target.value)}
            className={FIELD_CLASS}
          >
            {PROVIDER_PRESETS.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">接口地址</span>
          <input
            value={props.value.baseUrl}
            onChange={(event) =>
              props.onChange({ ...props.value, baseUrl: event.target.value })
            }
            className={cn(FIELD_CLASS, "w-full")}
          />
        </label>
        <div className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">模型</span>
          <ModelPicker
            value={props.value.model}
            models={props.models}
            open={props.menuOpen}
            disabled={props.busy}
            placeholder="填写或获取模型"
            onChange={(model) => props.onChange({ ...props.value, model })}
            onOpenChange={props.onMenuOpenChange}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">接口密钥</span>
          <input
            type="password"
            value={props.value.apiKey}
            onChange={(event) =>
              props.onChange({ ...props.value, apiKey: event.target.value })
            }
            placeholder={profileKeyPlaceholder(props.saved)}
            className={cn(FIELD_CLASS, "w-full")}
          />
        </label>
        {props.connectionResult ? (
          <p
            className={cn(
              "text-xs",
              props.connectionResult.ok ? "text-emerald-700" : "text-destructive",
            )}
          >
            {props.connectionResult.message}
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={props.onFetchModels}
            disabled={props.busy || props.value.baseUrl.trim().length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
          >
            <ListChecks className="h-3.5 w-3.5" aria-hidden />
            获取模型
          </button>
          <button
            type="button"
            onClick={props.onTestConnection}
            disabled={
              props.busy ||
              props.value.baseUrl.trim().length === 0 ||
              props.value.model.trim().length === 0
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
          >
            <Wifi className="h-3.5 w-3.5" aria-hidden />
            测试
          </button>
        </div>
      </div>
    </section>
  );
}

function ModelPicker(props: {
  value: string;
  models: string[];
  open: boolean;
  disabled?: boolean;
  placeholder: string;
  onChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
}): JSX.Element {
  return (
    <div className="relative min-w-0 flex-1">
      <input
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onFocus={() => props.onOpenChange(props.models.length > 0)}
        onBlur={() => props.onOpenChange(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onOpenChange(false);
        }}
        placeholder={props.placeholder}
        className={cn(FIELD_CLASS, "w-full pr-9")}
      />
      <button
        type="button"
        className="absolute inset-y-0 right-1 inline-flex w-8 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40"
        disabled={props.disabled || props.models.length === 0}
        onClick={() => props.onOpenChange(!props.open)}
        aria-label="展开模型列表"
      >
        <ChevronDown className="h-4 w-4" aria-hidden />
      </button>
      {props.open && props.models.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-md border border-border bg-card shadow-lg">
          {props.models.map((model) => (
            <button
              key={model}
              type="button"
              className={cn(
                "block w-full truncate px-3 py-2 text-left text-xs hover:bg-accent hover:text-accent-foreground",
                model === props.value && "bg-accent text-accent-foreground",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                props.onChange(model);
                props.onOpenChange(false);
              }}
              title={model}
            >
              {model}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function providerChangedState(value: string, prev: LlmFormState): LlmFormState {
  const nextPreset = PROVIDER_PRESETS.find((p) => p.value === value);
  const previousPreset = PROVIDER_PRESETS.find((p) => p.value === prev.provider);
  const baseWasCustomized =
    prev.baseUrl.trim().length > 0 &&
    (!previousPreset || prev.baseUrl !== previousPreset.baseUrl);
  const modelWasCustomized =
    prev.model.trim().length > 0 &&
    (!previousPreset || prev.model !== previousPreset.model);
  return {
    ...prev,
    provider: value,
    baseUrl: baseWasCustomized ? prev.baseUrl : nextPreset?.baseUrl ?? prev.baseUrl,
    model: modelWasCustomized ? prev.model : nextPreset?.model ?? prev.model,
  };
}

function formFromSettings(settings: AiSettings): LlmFormState {
  return {
    provider: settings.provider ?? DEFAULT_FORM.provider,
    baseUrl: settings.base_url ?? DEFAULT_FORM.baseUrl,
    model: settings.model ?? DEFAULT_FORM.model,
    apiKey: "",
  };
}

function profileToForm(
  profile: LlmProfileSettings,
  fallback: LlmFormState,
): LlmFormState {
  return {
    provider: profile.provider ?? fallback.provider,
    baseUrl: profile.base_url ?? fallback.baseUrl,
    model: profile.model ?? fallback.model,
    apiKey: "",
  };
}

function profileInput(form: LlmFormState) {
  const input = {
    provider: form.provider.trim(),
    base_url: form.baseUrl.trim(),
    model: form.model.trim(),
    api_key: undefined as string | undefined,
  };
  const key = form.apiKey.trim();
  if (key) input.api_key = key;
  return input;
}

function profileToSettingsField(
  key: WorldCupProfileKey,
): "worldcup_research" | "worldcup_prediction" | "worldcup_budget" {
  if (key === "worldcupResearch") return "worldcup_research";
  if (key === "worldcupPrediction") return "worldcup_prediction";
  return "worldcup_budget";
}

function profileKeyPlaceholder(profile: LlmProfileSettings | undefined): string {
  if (!profile?.has_api_key) return "未设置则沿用通用密钥";
  if (profile.api_key_source === "profile") return "已单独设置（留空不变）";
  if (profile.api_key_source === "global") return "正在沿用通用密钥";
  return "未设置则沿用通用密钥";
}

function getStatusText(input: {
  current: AiSettings | undefined;
  savedAt: string | null;
  savePending: boolean;
  modelsPending: boolean;
  connectionPending: boolean;
}): string {
  if (input.savePending) return "保存中...";
  if (input.modelsPending) return "保存并获取模型中...";
  if (input.connectionPending) return "保存并测试连接中...";
  if (input.savedAt) return `已于 ${input.savedAt} 保存`;
  if (input.current?.has_api_key) return "接口密钥已配置";
  return "接口密钥未配置，推荐将使用离线摘要。";
}

function errorMessage(error: unknown): string {
  return formatError(error);
}

function CloudBridgeCard(): JSX.Element {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["cloud", "status"],
    queryFn: cloudGetStatus,
    retry: 0,
  });

  const [baseUrl, setBaseUrl] = useState("https://happy-eight-pocket-pages.pages.dev");
  const [credential, setCredential] = useState("");
  const [editingConn, setEditingConn] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (statusQuery.data?.base_url) {
      setBaseUrl(statusQuery.data.base_url);
    }
  }, [statusQuery.data?.base_url]);

  const connectMutation = useMutation({
    mutationFn: () => cloudConnect({ base_url: baseUrl, credential }),
    onSuccess: (st) => {
      setCredential("");
      setEditingConn(false);
      setNotice("已成功绑定云端 D1 账本并完成首次双向同步！");
      queryClient.setQueryData(["cloud", "status"], st);
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      queryClient.invalidateQueries({ queryKey: ["jc"] });
      queryClient.invalidateQueries({ queryKey: ["cloud"] });
    },
    onError: (err) => setNotice(errorMessage(err)),
  });

  const syncMutation = useMutation({
    mutationFn: cloudSyncAll,
    onSuccess: (res) => {
      setNotice(res.message);
      queryClient.invalidateQueries({ queryKey: ["cloud", "status"] });
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      queryClient.invalidateQueries({ queryKey: ["jc"] });
    },
    onError: (err) => setNotice(errorMessage(err)),
  });

  const disconnectMutation = useMutation({
    mutationFn: cloudDisconnect,
    onSuccess: (st) => {
      setNotice("已断开云端连接，本地 SQLite 数据完好保留。");
      queryClient.setQueryData(["cloud", "status"], st);
      queryClient.invalidateQueries({ queryKey: ["kl8"] });
      queryClient.invalidateQueries({ queryKey: ["jc"] });
    },
  });

  const connected = Boolean(statusQuery.data?.connected);
  const showInputs = !connected || editingConn;

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Cloud className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold leading-tight tracking-tight">
              云端同步
              <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">
                Cloudflare D1 · AI 队列
              </span>
            </h2>
            <p className="mt-1 break-words text-[11px] leading-snug text-muted-foreground">
              {connected
                ? statusQuery.data?.last_sync_at
                  ? `已连接 · 最近同步 ${statusQuery.data.last_sync_at}`
                  : "已连接云端 D1 数据库与 AI 队列"
                : "未绑定时全部功能可在本地 SQLite 独立运行"}
            </p>
          </div>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold",
            connected
              ? "bg-emerald-50 text-emerald-700"
              : "bg-secondary text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              connected ? "bg-emerald-500" : "bg-muted-foreground/50",
            )}
            aria-hidden
          />
          {connected ? "已连接" : "纯本地"}
        </span>
      </div>

      {showInputs && (
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span className="text-muted-foreground">云端服务地址</span>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://happy-eight-pocket-pages.pages.dev"
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span className="text-muted-foreground">
              一次性启用链接 / 64位设备凭证
            </span>
            <input
              type="password"
              value={credential}
              onChange={(e) => setCredential(e.target.value)}
              placeholder={
                connected
                  ? "已绑定设备凭证（留空不变）"
                  : "粘贴 https://.../activate#... 或 64 位令牌"
              }
              className={FIELD_CLASS}
            />
          </label>
        </div>
      )}

      {notice && <p className="rounded-xl bg-brand-soft px-3 py-2 text-xs font-medium leading-snug text-brand">{notice}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {connected && (
          <button
            type="button"
            onClick={() => setEditingConn((v) => !v)}
            className="text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {editingConn ? "收起配置" : "修改连接配置"}
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {connected && (
            <>
              <button
                type="button"
                onClick={() => disconnectMutation.mutate()}
                disabled={disconnectMutation.isPending}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-destructive/30 bg-background px-3 text-xs font-semibold text-destructive"
              >
                <Link2Off className="h-3.5 w-3.5" aria-hidden />
                断开
              </button>
              <button
                type="button"
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-br from-brand to-brand-strong px-3.5 text-xs font-bold text-white shadow-brand disabled:opacity-60"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", syncMutation.isPending && "animate-spin")}
                  aria-hidden
                />
                {syncMutation.isPending ? "同步中…" : "立即双向同步"}
              </button>
            </>
          )}
          {showInputs && (
            <button
              type="button"
              onClick={() => connectMutation.mutate()}
              disabled={connectMutation.isPending || !credential.trim()}
              className={cn(
                "inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold disabled:opacity-50",
                connected
                  ? "border border-border bg-secondary text-foreground"
                  : "bg-gradient-to-br from-brand to-brand-strong text-white shadow-brand",
              )}
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden />
              {connectMutation.isPending ? "验证中…" : "绑定并同步云端"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
