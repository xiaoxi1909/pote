import { ModelOutputError } from "./errors.js";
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
  /** 本次请求是否带了关闭思考的参数（thinking disabled / reasoning_effort=low） */
  thinkingSuppressed?: boolean;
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
  /** 实际尝试次数（网络层重试：1 = 首发成功，>1 = 经历过断连/5xx 重试） */
  attempts?: number;
}

const MAX_TRACES = 50;
const aiTraces: AiTraceEntry[] = [];

function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…（已截断，总长 ${text.length} 字）`;
}

function inferStepLabel(system: string, user: string): string {
  if (system.includes("灵感翻转器")) return "缺口卡翻转闪念";
  if (system.includes("素材结构抽取器")) return "素材深读抽结构";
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

// ---------------------------------------------------------------------------
// Per-provider learned capabilities (root-cause fix for reasoning-only empty
// replies). Retrying harder against the same trigger does not fix anything:
//  (a) response_format=json_object makes some thinking models/gateways burn
//      the whole budget on reasoning_content and stop without content.
//      Once a provider stalls this way, jsonMode is permanently skipped
//      for that provider+model (plain mode + local salvage is already
//      robust; jsonMode bought little).
//  (b) Thinking itself is the budget thief. Structured calls therefore ask
//      the gateway to suppress it (DeepSeek: thinking disabled; generic
//      OpenAI-compatible: reasoning_effort=low). If the gateway rejects the
//      parameter (HTTP 400), we learn that too and never send it again.
// Registry is in-memory per long-lived server process.
// ---------------------------------------------------------------------------
interface ProviderCaps {
  jsonModeBad?: boolean;
  thinkingRejected?: boolean;
  /** This provider once stalled reasoning-only WITH thinking on: suppress thinking for it from now on, whatever the stage default says. */
  thinkingStalled?: boolean;
}
const providerCapsRegistry = new Map<string, ProviderCaps>();
function capsKey(provider: ModelProvider): string {
  return `${provider.id}|${provider.baseUrl}|${provider.model}`;
}
function providerCapsFor(provider: ModelProvider): ProviderCaps {
  const key = capsKey(provider);
  let caps = providerCapsRegistry.get(key);
  if (!caps) {
    caps = {};
    providerCapsRegistry.set(key, caps);
  }
  return caps;
}
export function clearProviderCapabilityNotes(): void {
  providerCapsRegistry.clear();
}
function thinkingSuppressionParams(provider: ModelProvider): Record<string, unknown> {
  if (providerCapsFor(provider).thinkingRejected) return {};
  if (provider.preset === "deepseek") return { thinking: { type: "disabled" } };
  if (provider.preset === "ollama") return {};
  return { reasoning_effort: "low" };
}

// ---------------------------------------------------------------------------
// Transient network resilience — ECONNRESET / UND_ERR_SOCKET / TLS handshake
// resets from edge gateways (e.g. opencode.ai via Cloudflare) are common and
// recoverable: the request never reached the model, so retrying with a FRESH
// socket + exponential backoff is safe and effective. Body-phase resets
// (headers received, body cut) are also retried — a generation call has no
// server-side side effects to duplicate beyond the (cheap) re-generation.
// ---------------------------------------------------------------------------

/** Max network attempts per call (1 initial + up to 3 retries). */
export const AI_MAX_ATTEMPTS = 4;

const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EPIPE",
  "ENETUNRESET",
  "ENETDOWN",
  "EHOSTDOWN",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_DESTROYED",
]);

/** Extract a network error code by walking the cause chain (undici nests it). */
export function getNetworkErrorCode(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && cur && typeof cur === "object"; depth++) {
    const rec = cur as { code?: unknown; cause?: unknown };
    if (typeof rec.code === "string" && rec.code) return rec.code;
    cur = rec.cause;
  }
  return undefined;
}

/** True for failures where refiring the request can plausibly succeed. */
export function isTransientNetworkError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = getNetworkErrorCode(err);
  if (code && TRANSIENT_NETWORK_CODES.has(code)) return true;
  const name = (err as { name?: string }).name ?? "";
  if (name === "AbortError") return false; // our own deadline — handled separately
  const message = [
    (err as { message?: string }).message ?? "",
    ((err as { cause?: { message?: string } }).cause?.message ?? ""),
  ].join(" ");
  return /fetch failed|network|socket|terminated|TLS|handshake|ECONNRESET|ETIMEDOUT|EPIPE/i.test(message);
}

/** Parse a Retry-After header (delta-seconds or HTTP-date) into ms. */
export function parseRetryAfterMs(value: string | null | undefined, now = Date.now()): number {
  if (!value) return 0;
  const secs = Number(value.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : 0;
}

/** Exponential backoff (1.2s × 2^n, capped) + jitter, honoring Retry-After. */
export function computeBackoffMs(attempt: number, retryAfterMs = 0): number {
  const exp = Math.min(15_000, 1200 * 2 ** Math.max(0, attempt - 1));
  const jittered = exp + Math.floor(Math.random() * 400);
  return Math.max(jittered, Math.min(30_000, retryAfterMs));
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
    /** Ask the gateway to turn thinking/reasoning off for this call. */
    suppressThinking?: boolean;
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

  const started = Date.now();
  const totalTimeoutMs = options.timeoutMs ?? 60_000;
  const deadline = started + totalTimeoutMs;
  let attemptsMade = 0;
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
    thinkingSuppressed: Boolean(
      options.suppressThinking &&
        Object.keys(thinkingSuppressionParams(provider)).length > 0,
    ),
    systemPrompt: capText(systemText, 6000),
    userPrompt: capText(userText, 8000),
  };
  pushTrace(trace);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "novelos-workbench/0.2.0",
    // Force a fresh TCP/TLS connection per attempt: reusing a pooled
    // keep-alive socket that the edge gateway already half-closed is the
    // classic cause of "ECONNRESET before secure TLS connection was
    // established". Node's undici fetch honors Connection: close.
    Connection: "close",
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

  const buildPayload = (withThinkingParams: boolean): string => {
    const body: Record<string, unknown> = {
      model: provider.model,
      messages,
      temperature: options.temperature ?? provider.temperature ?? 0.9,
    };
    if (options.maxTokens) body.max_tokens = options.maxTokens;
    if (options.jsonMode) body.response_format = { type: "json_object" };
    if (withThinkingParams) Object.assign(body, thinkingSuppressionParams(provider));
    return JSON.stringify(body);
  };
  let sentThinkingParams = Boolean(
    options.suppressThinking &&
      Object.keys(thinkingSuppressionParams(provider)).length > 0,
  );
  let payload = buildPayload(sentThinkingParams);
  let retriedWithoutThinking = false;

  try {
    let res: Response | undefined;
    let rawText = "";
    let lastNetErr: unknown;
    for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS; attempt++) {
      attemptsMade = attempt;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `调用 ${provider.name} 超时（>${Math.round(totalTimeoutMs / 1000)}s，已尝试 ${attemptsMade} 次）。`,
        );
      }
      const controller = new AbortController();
      const attemptTimer = setTimeout(() => controller.abort(), remaining);
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: payload,
          signal: controller.signal,
        });
        // Gateway rejected the thinking-suppression parameter (HTTP 400):
        // learn it permanently for this provider and resend without it,
        // instead of failing the call or re-sending it every time.
        if (res.status === 400 && sentThinkingParams && !retriedWithoutThinking) {
          providerCapsFor(provider).thinkingRejected = true;
          retriedWithoutThinking = true;
          sentThinkingParams = false;
          trace.thinkingSuppressed = false;
          payload = buildPayload(false);
          try {
            await res.body?.cancel();
          } catch {
            // body already gone — fresh socket anyway (Connection: close)
          }
          continue;
        }
        // 429 / 5xx from the gateway: back off (honoring Retry-After) and retry.
        if ((res.status === 429 || res.status >= 500) && attempt < AI_MAX_ATTEMPTS) {
          const waitMs = computeBackoffMs(
            attempt,
            parseRetryAfterMs(res.headers.get("retry-after")),
          );
          try {
            await res.body?.cancel();
          } catch {
            // body already gone — fresh socket anyway (Connection: close)
          }
          const sleepMs = Math.min(waitMs, Math.max(0, deadline - Date.now()));
          if (sleepMs > 0) await new Promise((r) => setTimeout(r, sleepMs));
          continue;
        }
        rawText = await res.text();
        break;
      } catch (netErr) {
        lastNetErr = netErr;
        if ((netErr as Error).name === "AbortError") throw netErr; // deadline hit
        if (!isTransientNetworkError(netErr) || attempt >= AI_MAX_ATTEMPTS) throw netErr;
        const waitMs = Math.min(
          computeBackoffMs(attempt),
          Math.max(0, deadline - Date.now()),
        );
        if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
        // loop: next attempt uses a brand-new socket (Connection: close)
      } finally {
        clearTimeout(attemptTimer);
      }
    }
    if (!res) throw (lastNetErr as Error) ?? new Error("fetch failed");
    trace.attempts = attemptsMade;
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
      const emptyErr = new Error(
        `模型「${provider.name}」返回了空内容（finish_reason=${finishReason}, completion_tokens=${outTokens}, reasoning_chars=${reasoningLen}；${hint}）。`,
      ) as Error & { reasoning?: string; finishReason?: string };
      if (reasoning) emptyErr.reasoning = reasoning;
      emptyErr.finishReason = finishReason;
      throw emptyErr;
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
    const netCode = getNetworkErrorCode(err);
    const causeMsg = (err as { cause?: { message?: string } })?.cause?.message;
    const causeDetail =
      netCode || causeMsg
        ? `（底层原因：${[netCode, causeMsg].filter(Boolean).join(" / ")}）`
        : "";
    const retryHint =
      isTransientNetworkError(err) && attemptsMade > 1
        ? `（已自动重试 ${attemptsMade} 次仍失败：多为网络握手被重置或网关短时不可用，请求未送达模型、不会重复计费；请稍后重试，或检查代理/VPN/网络，或改用其他 Base URL/模型）`
        : "";
    const msg = `${(err as Error)?.message ?? String(err)}${causeDetail}${retryHint}`;
    if (attemptsMade > 0) trace.attempts = attemptsMade;
    trace.error = msg;
    throw causeDetail ? new Error(msg) : err;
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

/**
 * Salvage truncated JSON (model output cut off mid-array / mid-object).
 * Preferred: keep only COMPLETE array elements (drop the half-written tail
 * element). Fallback: bracket-close repair. Returns null when nothing usable.
 * Callers must still schema-validate the result.
 */
export function salvageTruncatedJson(raw: string): unknown | null {
  const salvaged = salvageArrayElements(raw);
  if (salvaged !== null) return salvaged;
  const start = raw.indexOf("{");
  if (start === -1) return null;
  let text = raw.slice(start);
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) { escaped = false; continue; }
    if (ch === "\\" && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") {
      const open = stack[stack.length - 1];
      if ((ch === "}" && open === "{") || (ch === "]" && open === "[")) stack.pop();
    }
  }
  if (inString) text += '"';
  text = text.trimEnd();
  if (text.endsWith(",")) text = text.slice(0, -1);
  while (stack.length > 0) {
    const open = stack.pop();
    text += open === "{" ? "}" : "]";
  }
  try { return JSON.parse(text) as unknown; } catch { /* try comma fix below */ }
  try { return JSON.parse(text.replace(/,\s*([}\]])/g, "$1")) as unknown; } catch { return null; }
}

function salvageArrayElements(raw: string): unknown | null {
  const arrStart = raw.indexOf("[");
  if (arrStart === -1) return null;
  const keyMatch = raw.slice(0, arrStart).match(/"([^"]+)"\s*:\s*$/);
  const elements: unknown[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let elemStart = -1;
  for (let i = arrStart; i < raw.length; i++) {
    const ch = raw[i]!;
    if (escaped) { escaped = false; continue; }
    if (ch === "\\" && inString) { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === "{" || ch === "[") {
      if (depth === 1 && elemStart === -1) elemStart = i;
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 1 && elemStart !== -1) {
        const slice = raw.slice(elemStart, i + 1);
        try { elements.push(JSON.parse(slice) as unknown); } catch { /* drop malformed element */ }
        elemStart = -1;
      }
      if (depth <= 0) break;
    }
  }
  if (elements.length === 0) return null;
  return keyMatch?.[1] ? { [keyMatch[1]]: elements } : elements;
}

/** Compact one-line summary of a structured-output failure (Zod issues or raw message). */
export function summarizeStructuredError(err: unknown): string {
  const issues = (err as { issues?: unknown })?.issues;
  if (Array.isArray(issues) && issues.length > 0) {
    const parts = issues.slice(0, 3).map((raw) => {
      const issue = raw as { path?: unknown[]; code?: string; message?: string };
      const path = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.code ?? issue.message ?? "invalid"}`;
    });
    return parts.join("; ") + (issues.length > 3 ? ` 等共${issues.length}处` : "");
  }
  return ((err as Error)?.message ?? String(err)).slice(0, 160);
}

export async function callStructured<T>(
  provider: ModelProvider,
  system: string,
  user: string,
  schema: ZodType<T>,
  options: {
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    label?: string;
    /** Default true for structured calls: thinking is the budget thief behind reasoning-only empty replies. */
    suppressThinking?: boolean;
  } = {},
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
  // Reasoning-only replies (finish_reason=stop, all tokens burned on
  // reasoning_content) used to survive a single plain retry and reach the
  // user verbatim. Escalate instead: harvest any schema-valid JSON already
  // inside the reasoning text, then retry plain up to 3 times with a rising
  // token budget and falling temperature, each time telling the model to
  // emit the JSON body directly.
  const harvestReasoning = (err: unknown): T | null => {
    const reasoning = (err as { reasoning?: string })?.reasoning;
    if (!reasoning) return null;
    try {
      return schema.parse(JSON.parse(extractJsonBlock(reasoning)) as unknown);
    } catch {
      try {
        const salvaged = salvageTruncatedJson(reasoning);
        return salvaged !== null ? schema.parse(salvaged) : null;
      } catch {
        return null;
      }
    }
  };

  const caps = providerCapsFor(provider);
  // Tiered by default: format-heavy stages suppress thinking; judgment-heavy
  // callers (critic) may opt out (suppressThinking:false) to keep reasoning
  // quality — until this provider proves it stalls with thinking on, after
  // which suppression becomes sticky for every stage.
  // Evaluated at call time: caps.thinkingStalled may flip mid-call (after a
  // stall), and later attempts in the same call must already suppress.
  const suppressThinkingNow = () => caps.thinkingStalled || (options.suppressThinking ?? true);

  // Plain-mode escalation ladder (used once jsonMode is known-bad for this
  // provider, or after it stalls): rising budget, falling temperature,
  // explicit "emit the body directly" instruction, reasoning harvest on
  // every failure.
  const plainEscalate = async (): Promise<{ chat: ChatResult } | { harvested: T }> => {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const bumpedMax = Math.min(
        32_768,
        Math.max(options.maxTokens ?? 0, 16_384 * attempt),
      );
      const retryTemp = Math.min(options.temperature ?? 0.9, [0.7, 0.4, 0.2][attempt - 1]!);
      try {
        const chat = await callChat(
          provider,
          [
            ...messages,
            {
              role: "user",
              content:
                "注意：上一次响应只输出了思考过程、没有输出最终内容。请跳过长篇推理，直接输出 JSON正文本身。",
            },
          ],
          {
            ...options,
            temperature: retryTemp,
            maxTokens: bumpedMax,
            jsonMode: false,
            suppressThinking: suppressThinkingNow(),
          },
        );
        return { chat };
      } catch (retryErr) {
        lastErr = retryErr;
        if ((retryErr as Error).message.includes("返回了空内容")) caps.thinkingStalled = true;
        const harvestedRetry = harvestReasoning(retryErr);
        if (harvestedRetry !== null) return { harvested: harvestedRetry };
        if (!(retryErr as Error).message.includes("返回了空内容")) break;
      }
    }
    throw new ModelOutputError(
      `模型「${provider.name}」${options.label ? `（${options.label}）` : ""}连续多次只输出推理内容、未输出最终 JSON（${summarizeStructuredError(lastErr)}）。已关闭思考并抬高预算重试仍未恢复——请稍后重试，或给该角色换用非推理模型/更稳的模型。`,
    );
  };

  let first: ChatResult;
  if (!caps.jsonModeBad) {
    try {
      first = await callChat(provider, messages, {
        ...options,
        jsonMode: true,
        suppressThinking: suppressThinkingNow(),
      });
    } catch (err) {
      const msg = (err as Error).message;
      const jsonModeCulprit =
        msg.includes("返回了空内容") ||
        (msg.includes("HTTP 400") && msg.toLowerCase().includes("response_format"));
      if (!jsonModeCulprit) throw err;
      // Root cause elimination: this provider stalls under jsonMode — never
      // send response_format to it again (remembered for the process).
      caps.jsonModeBad = true;
      if (msg.includes("返回了空内容")) caps.thinkingStalled = true;
      const harvested = harvestReasoning(err);
      if (harvested !== null) {
        return { data: harvested, latencyMs: 0, model: provider.model, providerName: provider.name };
      }
      const esc = await plainEscalate();
      if ("harvested" in esc) {
        return { data: esc.harvested, latencyMs: 0, model: provider.model, providerName: provider.name };
      }
      first = esc.chat;
    }
  } else {
    const esc = await plainEscalate();
    if ("harvested" in esc) {
      return { data: esc.harvested, latencyMs: 0, model: provider.model, providerName: provider.name };
    }
    first = esc.chat;
  }

  const parseAttempt = (raw: string) => {
    const jsonText = extractJsonBlock(raw);
    const parsed = JSON.parse(jsonText) as unknown;
    return schema.parse(parsed);
  };

  const salvageAttempt = (rawText: string): T => {
    const salvaged = salvageTruncatedJson(rawText);
    if (salvaged === null) throw new Error("JSON 截断且无法本地修复");
    return schema.parse(salvaged);
  };

  try {
    return {
      data: parseAttempt(first.text),
      latencyMs: first.latencyMs,
      model: first.model,
      providerName: first.providerName,
    };
  } catch (firstErr) {
    // Zero-cost local salvage first: keep complete array elements, drop the
    // half-written tail (common when a long structured reply is truncated).
    try {
      return {
        data: salvageAttempt(first.text),
        latencyMs: first.latencyMs,
        model: first.model,
        providerName: first.providerName,
      };
    } catch { /* fall through to model repair pass */ }
    // One clean repair pass
    const retry = await callChat(
      provider,
      [
        ...messages,
        { role: "assistant", content: first.text },
        {
          role: "user",
          content: `上一条输出未通过 JSON 结构校验，错误：${summarizeStructuredError(firstErr)}。\n请严格修复并只输出合法 JSON，注意每个字符串都要正常闭合、数组元素用逗号分隔、整体以 } 结尾，超长字段请主动缩短。`,
        },
      ],
      {
        ...options,
        temperature: 0.2,
        maxTokens: Math.min(32_768, Math.max(options.maxTokens ?? 0, 16_384)),
        jsonMode: false,
        suppressThinking: suppressThinkingNow(),
      },
    );
    try {
      return {
        data: parseAttempt(retry.text),
        latencyMs: first.latencyMs + retry.latencyMs,
        model: retry.model,
        providerName: retry.providerName,
      };
    } catch (retryErr) {
      try {
        return {
          data: salvageAttempt(retry.text),
          latencyMs: first.latencyMs + retry.latencyMs,
          model: retry.model,
          providerName: retry.providerName,
        };
      } catch {
        throw new ModelOutputError(
          `模型「${provider.name}」${options.label ? `（${options.label}）` : ""}连续两次未通过结构校验（${summarizeStructuredError(retryErr)}）。通常是输出被截断、字段超长或引号未转义——请稍后重试；若反复出现，请减少单次条数或换用更稳的模型。`,
        );
      }
    }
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
