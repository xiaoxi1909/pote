import { randomUUID } from "node:crypto";
import type { ZodType } from "zod";
import type { LibraryStore } from "./storage.js";

const DEFAULT_SESSION_ID = `novelos-${randomUUID()}`;

export type ModelRole = "spark" | "draft" | "ledger" | "critic";

export interface ModelProvider {
  id: string;
  name: string;
  preset: "deepseek" | "qwen" | "openai" | "ollama" | "custom";
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature?: number;
  enabled: boolean;
}

export interface PublicModelProvider extends Omit<ModelProvider, "apiKey"> {
  hasKey: boolean;
  keyPreview: string;
}

export interface ModelsConfig {
  providers: ModelProvider[];
  roles: Record<ModelRole, string | null>;
  raceProviderIds: string[];
}

export interface PublicModelsConfig {
  providers: PublicModelProvider[];
  roles: Record<ModelRole, string | null>;
  raceProviderIds: string[];
}

export const PROVIDER_PRESETS: Record<
  ModelProvider["preset"],
  { label: string; baseUrl: string; defaultModel: string; note: string }
> = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-v4.1-flash",
    note: "按你当前 API 平台实际开放的模型 ID 可随时修改（例如 deepseek-v4.1-flash / deepseek-chat / deepseek-reasoner）",
  },
  qwen: {
    label: "通义千问 (DashScope)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    note: "阿里云百炼 OpenAI 兼容接口",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    note: "也可填任意兼容 OpenAI 的中转站",
  },
  ollama: {
    label: "Ollama (本地)",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5:14b",
    note: "本地运行无需真实 API Key（可留空）",
  },
  custom: {
    label: "自定义 OpenAI 兼容",
    baseUrl: "https://",
    defaultModel: "",
    note: "支持 SiliconFlow / OpenRouter / Gemini 兼容端 / Claude 代理 / 任意 v1/chat/completions",
  },
};

function defaultModelsConfig(): ModelsConfig {
  const dsId = "deepseek-default";
  return {
    providers: [
      {
        id: dsId,
        name: "DeepSeek V4.1 Flash",
        preset: "deepseek",
        baseUrl: PROVIDER_PRESETS.deepseek.baseUrl,
        model: PROVIDER_PRESETS.deepseek.defaultModel,
        apiKey: "",
        temperature: 0.9,
        enabled: true,
      },
    ],
    roles: {
      spark: dsId,
      draft: dsId,
      ledger: dsId,
      critic: dsId,
    },
    raceProviderIds: [dsId],
  };
}

export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export function toPublicModelsConfig(cfg: ModelsConfig): PublicModelsConfig {
  return {
    providers: cfg.providers.map(({ apiKey, ...rest }) => ({
      ...rest,
      hasKey: Boolean(apiKey.trim()) || rest.preset === "ollama",
      keyPreview: maskKey(apiKey),
    })),
    roles: { ...cfg.roles },
    raceProviderIds: [...cfg.raceProviderIds],
  };
}

export function loadModelsConfig(store: LibraryStore): ModelsConfig {
  const fallback = defaultModelsConfig();
  const raw = store.readJsonFile<Partial<ModelsConfig> | null>(
    store.modelsPath,
    null,
  );
  if (!raw || !Array.isArray(raw.providers) || raw.providers.length === 0) {
    return fallback;
  }
  return {
    providers: raw.providers,
    roles: {
      spark: raw.roles?.spark ?? raw.providers[0]?.id ?? null,
      draft: raw.roles?.draft ?? raw.providers[0]?.id ?? null,
      ledger: raw.roles?.ledger ?? raw.providers[0]?.id ?? null,
      critic: raw.roles?.critic ?? raw.providers[0]?.id ?? null,
    },
    raceProviderIds: Array.isArray(raw.raceProviderIds)
      ? raw.raceProviderIds
      : [],
  };
}

export function saveModelsConfig(
  store: LibraryStore,
  incoming: {
    providers: Array<
      Omit<ModelProvider, "apiKey"> & { apiKey?: string; id?: string }
    >;
    roles: Record<ModelRole, string | null>;
    raceProviderIds: string[];
  },
): ModelsConfig {
  const prev = loadModelsConfig(store);
  const prevMap = new Map(prev.providers.map((p) => [p.id, p]));

  const providers: ModelProvider[] = incoming.providers.map((p) => {
    const id = p.id?.trim() || randomUUID();
    const existing = prevMap.get(id);
    // Preserve previous key if frontend sent empty/undefined (never force re-entry!)
    const apiKey =
      typeof p.apiKey === "string" && p.apiKey.trim().length > 0
        ? p.apiKey.trim()
        : (existing?.apiKey ?? "");
    return {
      id,
      name: p.name.trim() || p.model || "未命名模型",
      preset: p.preset,
      baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
      model: p.model.trim(),
      apiKey,
      temperature:
        typeof p.temperature === "number" &&
        Number.isFinite(p.temperature) &&
        p.temperature >= 0 &&
        p.temperature <= 2
          ? p.temperature
          : 0.9,
      enabled: Boolean(p.enabled),
    };
  });

  const validIds = new Set(providers.map((p) => p.id));
  const pickRole = (id: string | null): string | null =>
    id && validIds.has(id) ? id : (providers[0]?.id ?? null);

  const next: ModelsConfig = {
    providers,
    roles: {
      spark: pickRole(incoming.roles.spark),
      draft: pickRole(incoming.roles.draft),
      ledger: pickRole(incoming.roles.ledger),
      critic: pickRole(incoming.roles.critic),
    },
    raceProviderIds: incoming.raceProviderIds.filter((id) => validIds.has(id)),
  };

  store.writeJsonFile(store.modelsPath, next, true);
  return next;
}

export function getProviderForRole(
  cfg: ModelsConfig,
  role: ModelRole,
): ModelProvider | null {
  const preferredId = cfg.roles[role];
  const byRole = preferredId
    ? cfg.providers.find((p) => p.id === preferredId && p.enabled)
    : undefined;
  return byRole ?? cfg.providers.find((p) => p.enabled) ?? null;
}

export function isProviderConfigured(p: ModelProvider | null): boolean {
  if (!p || !p.enabled || !p.baseUrl || !p.model) return false;
  if (p.preset === "ollama") return true;
  return Boolean(p.apiKey.trim());
}

export function getChatEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

export interface ChatResult {
  text: string;
  latencyMs: number;
  model: string;
  providerName: string;
  reasoning?: string;
}

export interface AiTraceEntry {
  id: string;
  startedAt: string;
  startedMs: number;
  finishedAt?: string;
  durationMs?: number;
  status: "running" | "ok" | "error";
  label: string;
  providerName: string;
  model: string;
  endpointHost: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  systemPrompt: string;
  userPrompt: string;
  reasoning?: string;
  output?: string;
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  error?: string;
}

const MAX_TRACES = 50;
const aiTraces: AiTraceEntry[] = [];

function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…（已截断，总长 ${text.length} 字）`;
}

function inferStepLabel(system: string, user: string): string {
  if (system.includes("连通性测试")) return "连通性测试";
  if (system.includes("去字面蒸馏")) return "① 去字面蒸馏";
  if (system.includes("故事孵化器")) return "② 孵化故事活籽";
  if (system.includes("经得起 50–100 章考验")) return "③ 扩写完整提案";
  if (system.includes("故事策展人")) return "发散内核（Stage 1）";
  if (system.includes("审稿编辑")) return "独立冷眼体检";
  if (user.includes("精准手术修补")) return "按挑刺修补卡片";
  if (user.includes("熔炼成") || user.includes("融合成")) return "混搭火花卡";
  if (system.includes("策划总编") && user.includes("最小开书包")) return "组装开书包";
  if (system.includes("网文策划主编")) return "扩写提案（Stage 2）";
  return "AI 调用";
}

function pushTrace(entry: AiTraceEntry): void {
  aiTraces.unshift(entry);
  if (aiTraces.length > MAX_TRACES) {
    aiTraces.length = MAX_TRACES;
  }
}

export function listAiTraces(limit = 40): AiTraceEntry[] {
  return aiTraces.slice(0, Math.max(1, Math.min(MAX_TRACES, limit)));
}

export function clearAiTraces(): void {
  aiTraces.length = 0;
}

export async function callChat(
  provider: ModelProvider,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  options: {
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    jsonMode?: boolean;
    sessionId?: string;
    label?: string;
  } = {},
): Promise<ChatResult> {
  if (!isProviderConfigured(provider)) {
    throw new Error(
      `模型「${provider.name}」尚未配置完成（请检查 Base URL、模型 ID 与 API Key）。`,
    );
  }

  const endpoint = getChatEndpoint(provider.baseUrl);
  let endpointHost = endpoint;
  try {
    endpointHost = new URL(endpoint).host;
  } catch {
    // keep raw string
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 60_000,
  );
  const started = Date.now();
  const systemText = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const userText = messages
    .filter((m) => m.role !== "system")
    .map((m) => (m.role === "assistant" ? `[assistant]\n${m.content}` : m.content))
    .join("\n\n");

  const trace: AiTraceEntry = {
    id: randomUUID(),
    startedAt: new Date(started).toISOString(),
    startedMs: started,
    status: "running",
    label: options.label || inferStepLabel(systemText, userText),
    providerName: provider.name,
    model: provider.model,
    endpointHost,
    temperature: options.temperature ?? provider.temperature ?? 0.9,
    ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
    jsonMode: Boolean(options.jsonMode),
    systemPrompt: capText(systemText, 6000),
    userPrompt: capText(userText, 8000),
  };
  pushTrace(trace);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "novelos-workbench/0.2.0",
  };
  if (provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  try {
    const hostname = new URL(endpoint).hostname.toLowerCase();
    if (hostname === "opencode.ai" || hostname.endsWith(".opencode.ai")) {
      headers["x-opencode-session"] = options.sessionId?.trim() || DEFAULT_SESSION_ID;
    }
  } catch {
    // ignore malformed URL; fetch below will surface a clear error
  }

  const body: Record<string, unknown> = {
    model: provider.model,
    messages,
    temperature: options.temperature ?? provider.temperature ?? 0.9,
  };
  if (options.maxTokens) body.max_tokens = options.maxTokens;
  if (options.jsonMode) body.response_format = { type: "json_object" };

  const makeRequest = async () =>
    fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

  try {
    let res: Response;
    try {
      res = await makeRequest();
    } catch (firstNetErr) {
      if ((firstNetErr as Error).name === "AbortError") throw firstNetErr;
      // One short automatic retry for transient upstream resets (ECONNRESET / UND_ERR_SOCKET / fetch failed)
      await new Promise((r) => setTimeout(r, 1200));
      res = await makeRequest();
    }

    if (res.status === 502 || res.status === 503 || res.status === 504) {
      await new Promise((r) => setTimeout(r, 1200));
      res = await makeRequest();
    }

    const rawText = await res.text();
    if (!res.ok) {
      let detail = rawText.slice(0, 300);
      try {
        const parsed = JSON.parse(rawText) as {
          error?: { message?: string };
          message?: string;
        };
        detail = parsed.error?.message || parsed.message || detail;
      } catch {
        // Keep raw snippet
      }
      throw new Error(
        `调用 ${provider.name}（${provider.model}）失败 [HTTP ${res.status}]：${detail}`,
      );
    }

    const data = JSON.parse(rawText) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: {
          content?: string | Array<{ text?: string }> | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
      model?: string;
    };
    const choice = data.choices?.[0];
    const rawReasoning =
      choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? "";
    const reasoning = typeof rawReasoning === "string" ? rawReasoning.trim() : "";
    const rawContent = choice?.message?.content;
    const text =
      typeof rawContent === "string"
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => part.text ?? "").join("")
          : "";

    if (reasoning) trace.reasoning = capText(reasoning, 12_000);
    if (choice?.finish_reason) trace.finishReason = choice.finish_reason;
    if (data.model) trace.model = data.model;
    if (data.usage) {
      trace.usage = {
        ...(typeof data.usage.prompt_tokens === "number"
          ? { promptTokens: data.usage.prompt_tokens }
          : {}),
        ...(typeof data.usage.completion_tokens === "number"
          ? { completionTokens: data.usage.completion_tokens }
          : {}),
        ...(typeof data.usage.total_tokens === "number"
          ? { totalTokens: data.usage.total_tokens }
          : {}),
      };
    }

    if (!text.trim()) {
      const reasoningLen = reasoning.length;
      const finishReason = choice?.finish_reason ?? "unknown";
      const outTokens = data.usage?.completion_tokens ?? "?";
      const hint =
        finishReason === "length" && reasoningLen > 0
          ? "思考过程占满了 max_tokens，导致正文未输出"
          : finishReason === "content_filter"
            ? "被模型安全策略拦截"
            : reasoningLen > 0
              ? "模型只输出了推理内容未输出最终 JSON"
              : `响应结构摘要：${rawText.slice(0, 220)}`;
      throw new Error(
        `模型「${provider.name}」返回了空内容（finish_reason=${finishReason}, completion_tokens=${outTokens}, reasoning_chars=${reasoningLen}；${hint}）。`,
      );
    }

    const durationMs = Date.now() - started;
    trace.status = "ok";
    trace.finishedAt = new Date().toISOString();
    trace.durationMs = durationMs;
    trace.output = capText(text.trim(), 10_000);

    return {
      text: text.trim(),
      latencyMs: durationMs,
      model: data.model ?? provider.model,
      providerName: provider.name,
      ...(reasoning ? { reasoning } : {}),
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    trace.status = "error";
    trace.finishedAt = new Date().toISOString();
    trace.durationMs = durationMs;
    if ((err as Error).name === "AbortError") {
      const timeoutErr = new Error(
        `调用 ${provider.name} 超时（>${Math.round((options.timeoutMs ?? 60_000) / 1000)}s）。`,
      );
      trace.error = timeoutErr.message;
      throw timeoutErr;
    }
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const causeDetail = cause?.code || cause?.message
      ? `（底层原因：${[cause.code, cause.message].filter(Boolean).join(" / ")}）`
      : "";
    const msg = `${(err as Error)?.message ?? String(err)}${causeDetail}`;
    trace.error = msg;
    throw causeDetail ? new Error(msg) : err;
  } finally {
    clearTimeout(timeout);
  }
}

export function extractJsonBlock(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstObj = raw.indexOf("{");
  const lastObj = raw.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) {
    return raw.slice(firstObj, lastObj + 1);
  }
  const firstArr = raw.indexOf("[");
  const lastArr = raw.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) {
    return raw.slice(firstArr, lastArr + 1);
  }
  return raw.trim();
}

export async function callStructured<T>(
  provider: ModelProvider,
  system: string,
  user: string,
  schema: ZodType<T>,
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number; label?: string } = {},
): Promise<{ data: T; latencyMs: number; model: string; providerName: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    {
      role: "system",
      content: `${system}\n\n【输出铁律】只能输出合法 JSON，不要输出任何额外解释、寒暄或 Markdown 说明。`,
    },
    { role: "user", content: user },
  ];

  // Try once with jsonMode; fall back cleanly if endpoint rejects response_format
  // or returns empty content (common on reasoning models when json_object stalls).
  let first: ChatResult;
  try {
    first = await callChat(provider, messages, { ...options, jsonMode: true });
  } catch (err) {
    const msg = (err as Error).message;
    const shouldRetryPlain =
      (msg.includes("HTTP 400") && msg.toLowerCase().includes("response_format")) ||
      msg.includes("返回了空内容");
    if (shouldRetryPlain) {
      const bumpedMax =
        options.maxTokens && options.maxTokens < 16_384 ? 16_384 : options.maxTokens;
      first = await callChat(provider, messages, {
        ...options,
        ...(bumpedMax ? { maxTokens: bumpedMax } : {}),
        jsonMode: false,
      });
    } else {
      throw err;
    }
  }

  const parseAttempt = (raw: string) => {
    const jsonText = extractJsonBlock(raw);
    const parsed = JSON.parse(jsonText) as unknown;
    return schema.parse(parsed);
  };

  try {
    return {
      data: parseAttempt(first.text),
      latencyMs: first.latencyMs,
      model: first.model,
      providerName: first.providerName,
    };
  } catch (firstErr) {
    // One clean repair pass
    const retry = await callChat(
      provider,
      [
        ...messages,
        { role: "assistant", content: first.text },
        {
          role: "user",
          content: `上一条输出未通过 JSON 结构校验，错误：${(firstErr as Error).message.slice(0, 400)}。\n请严格修复并只输出合法 JSON。`,
        },
      ],
      { ...options, temperature: 0.2, jsonMode: false },
    );
    return {
      data: parseAttempt(retry.text),
      latencyMs: first.latencyMs + retry.latencyMs,
      model: retry.model,
      providerName: retry.providerName,
    };
  }
}

export async function testProvider(
  provider: ModelProvider,
): Promise<{ ok: true; latencyMs: number; model: string; reply: string }> {
  const result = await callChat(
    provider,
    [
      {
        role: "system",
        content: "你是一个连通性测试助手，只回答「连接成功」。",
      },
      { role: "user", content: "ping" },
    ],
    { temperature: 0, maxTokens: 1024, timeoutMs: 30_000 },
  );
  return {
    ok: true,
    latencyMs: result.latencyMs,
    model: result.model,
    reply: result.text.slice(0, 80),
  };
}
