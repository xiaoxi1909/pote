import type {
  AiTraceEntry,
  DistillResult,
  DistilledTension,
  EntryMode,
  LivingSeed,
  PublicModelProvider,
  SeedTriple,
  SparkAudit,
  SparkAxes,
  SparkCard,
} from "./types";

const browserTraces: AiTraceEntry[] = [];
export function listBrowserTraces(): AiTraceEntry[] {
  return [...browserTraces];
}
export function clearBrowserTraces(): void {
  browserTraces.length = 0;
}
function inferBrowserLabel(system: string, user: string): string {
  if (system.includes("连通性测试")) return "连通性测试";
  if (system.includes("去字面蒸馏")) return "① 去字面蒸馏";
  if (system.includes("故事孵化器")) return "② 孵化故事活籽";
  if (system.includes("threeGates")) return "③ 扩写完整提案";
  if (system.includes("审稿编辑")) return "独立冷眼体检";
  if (user.includes("精准修补")) return "按挑刺修补卡片";
  if (user.includes("融合成")) return "混搭火花卡";
  if (user.includes("最小开书包")) return "组装开书包";
  return "AI 调用（直连）";
}

const KEYS_STORAGE = "novelos_browser_keys_v1";
const MODE_STORAGE = "novelos_direct_mode_v1";

export function loadBrowserDirectMode(): boolean {
  try {
    const val = localStorage.getItem(MODE_STORAGE);
    if (val !== null) return val === "1";
    // Auto-default: local machine uses backend proxy (no CORS); cloud preview uses browser-direct.
    const host = window.location.hostname.toLowerCase();
    const isLocal = host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
    return !isLocal;
  } catch {
    return false;
  }
}

export function saveBrowserDirectMode(enabled: boolean): void {
  try {
    localStorage.setItem(MODE_STORAGE, enabled ? "1" : "0");
  } catch {
    // ignore quota/private mode errors
  }
}

export function loadBrowserKeys(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveBrowserKey(providerId: string, apiKey: string): void {
  const keys = loadBrowserKeys();
  if (apiKey.trim()) keys[providerId] = apiKey.trim();
  else delete keys[providerId];
  try {
    localStorage.setItem(KEYS_STORAGE, JSON.stringify(keys));
  } catch {
    // ignore
  }
}

export function getEffectiveBrowserKey(
  provider: PublicModelProvider,
  browserKeys: Record<string, string>,
): string {
  return (provider.apiKeyDraft?.trim() || browserKeys[provider.id]?.trim() || "");
}

function getEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  return clean.endsWith("/chat/completions") ? clean : `${clean}/chat/completions`;
}

function extractJsonBlock(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a !== -1 && b > a) return raw.slice(a, b + 1);
  return raw.trim();
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Learned per-provider capabilities (mirror of core ai.ts): thinking models
// that stall reasoning-only under response_format=json_object get jsonMode
// permanently skipped; gateways that 400 on thinking params never see them again.
interface BrowserCaps {
  jsonModeBad?: boolean;
  thinkingRejected?: boolean;
  thinkingStalled?: boolean;
}
const browserCapsRegistry = new Map<string, BrowserCaps>();
function browserCapsFor(provider: PublicModelProvider): BrowserCaps {
  const key = `${provider.id}|${provider.baseUrl}|${provider.model}`;
  let caps = browserCapsRegistry.get(key);
  if (!caps) {
    caps = {};
    browserCapsRegistry.set(key, caps);
  }
  return caps;
}
function browserThinkingParams(provider: PublicModelProvider): Record<string, unknown> {
  if (browserCapsFor(provider).thinkingRejected) return {};
  if (provider.preset === "deepseek") return { thinking: { type: "disabled" } };
  if (provider.preset === "ollama") return {};
  return { reasoning_effort: "low" };
}

async function browserChat(
  provider: PublicModelProvider,
  apiKey: string,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  options: {
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
    suppressThinking?: boolean;
  } = {},
): Promise<{ text: string; latencyMs: number; model: string }> {
  if (!provider.baseUrl.trim() || !provider.model.trim()) {
    throw new Error(`模型「${provider.name}」缺少 Base URL 或模型 ID`);
  }
  if (provider.preset !== "ollama" && !apiKey.trim()) {
    throw new Error(`请先填写「${provider.name}」的 API Key（仅存在你当前浏览器中）`);
  }

  const endpoint = getEndpoint(provider.baseUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const body: Record<string, unknown> = {
    model: provider.model.trim(),
    messages,
    temperature: options.temperature ?? provider.temperature ?? 0.9,
  };
  if (options.maxTokens) body.max_tokens = options.maxTokens;
  if (options.jsonMode) body.response_format = { type: "json_object" };
  const thinkingParams = options.suppressThinking ? browserThinkingParams(provider) : {};
  const hasThinkingParams = Object.keys(thinkingParams).length > 0;
  if (hasThinkingParams) Object.assign(body, thinkingParams);

  const started = Date.now();
  let endpointHost = endpoint;
  try {
    endpointHost = new URL(endpoint).host;
  } catch {
    // keep raw
  }
  const sysText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const usrText = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n\n");
  const trace: AiTraceEntry = {
    id: makeId(),
    startedAt: new Date(started).toISOString(),
    startedMs: started,
    status: "running",
    label: inferBrowserLabel(sysText, usrText),
    providerName: provider.name,
    model: provider.model.trim(),
    endpointHost,
    temperature: options.temperature ?? provider.temperature ?? 0.9,
    ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
    jsonMode: Boolean(options.jsonMode),
    thinkingSuppressed: hasThinkingParams,
    systemPrompt: sysText.slice(0, 6000),
    userPrompt: usrText.slice(0, 8000),
  };
  browserTraces.unshift(trace);
  if (browserTraces.length > 50) browserTraces.length = 50;

  // Browser-direct retry: transient resets/5xx get up to 3 fresh attempts
  // with exponential backoff (browsers manage their own connection pool, so
  // a retry simply fires a brand-new request). Per-attempt 180s abort keeps
  // a hung socket from blocking the UI forever.
  const BROWSER_MAX_ATTEMPTS = 3;
  const buildPayload = (withThinking: boolean): string => {
    const b: Record<string, unknown> = { ...body };
    if (!withThinking) {
      delete b.thinking;
      delete b.reasoning_effort;
    }
    return JSON.stringify(b);
  };
  let sentThinkingParams = hasThinkingParams;
  let retriedWithoutThinking = false;
  let payload = buildPayload(sentThinkingParams);
  let res: Response | undefined;
  let rawText = "";
  let attemptsMade = 0;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= BROWSER_MAX_ATTEMPTS; attempt++) {
    attemptsMade = attempt;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180_000);
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: payload,
        signal: ctrl.signal,
      });
      if (res.status === 400 && sentThinkingParams && !retriedWithoutThinking) {
        browserCapsFor(provider).thinkingRejected = true;
        retriedWithoutThinking = true;
        sentThinkingParams = false;
        trace.thinkingSuppressed = false;
        payload = buildPayload(false);
        try { await res.body?.cancel(); } catch { /* ignore */ }
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < BROWSER_MAX_ATTEMPTS) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, 1200 * 2 ** (attempt - 1)));
        continue;
      }
      rawText = await res.text();
      break;
    } catch (err) {
      lastErr = err;
      if (attempt >= BROWSER_MAX_ATTEMPTS) break;
      await new Promise((r) => setTimeout(r, 1200 * 2 ** (attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  if (attemptsMade > 1) trace.attempts = attemptsMade;
  if (!res) {
    const baseMsg = (lastErr as Error)?.message ?? "fetch failed";
    const wrapped = new Error(
      `浏览器直连 ${endpoint} 失败（已尝试 ${attemptsMade} 次：${baseMsg}；通常是目标服务商未开启 CORS 跨域、网络握手被重置或网关短时不可用）。请稍后重试、检查网络，或切到本地运行（git pull 后 npm start）。`,
    );
    trace.status = "error";
    trace.finishedAt = new Date().toISOString();
    trace.durationMs = Date.now() - started;
    trace.error = wrapped.message;
    throw wrapped;
  }
  if (!res.ok) {
    let detail = rawText.slice(0, 260);
    try {
      const parsed = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
      detail = parsed.error?.message || parsed.message || detail;
    } catch {
      // keep raw
    }
    const err = new Error(`HTTP ${res.status}（${provider.model}）：${detail}`);
    trace.status = "error";
    trace.finishedAt = new Date().toISOString();
    trace.durationMs = Date.now() - started;
    trace.error = err.message;
    throw err;
  }

  const data = JSON.parse(rawText) as {
    choices?: Array<{
      finish_reason?: string | null;
      message?: {
        content?: string | Array<{ text?: string }>;
        reasoning_content?: string | null;
        reasoning?: string | null;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    model?: string;
  };
  const choice = data.choices?.[0];
  const rawReasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? "";
  const reasoning = typeof rawReasoning === "string" ? rawReasoning.trim() : "";
  if (reasoning) trace.reasoning = reasoning.slice(0, 12_000);
  if (choice?.finish_reason) trace.finishReason = choice.finish_reason;
  if (data.model) trace.model = data.model;
  if (data.usage) {
    trace.usage = {
      ...(typeof data.usage.prompt_tokens === "number" ? { promptTokens: data.usage.prompt_tokens } : {}),
      ...(typeof data.usage.completion_tokens === "number" ? { completionTokens: data.usage.completion_tokens } : {}),
      ...(typeof data.usage.total_tokens === "number" ? { totalTokens: data.usage.total_tokens } : {}),
    };
  }
  const rawContent = choice?.message?.content;
  const text =
    typeof rawContent === "string"
      ? rawContent
      : Array.isArray(rawContent)
        ? rawContent.map((x) => x.text ?? "").join("")
        : "";
  if (!text.trim()) {
    const err = new Error(`模型「${provider.name}」返回了空内容`) as Error & { reasoning?: string };
    if (reasoning) err.reasoning = reasoning;
    trace.status = "error";
    trace.finishedAt = new Date().toISOString();
    trace.durationMs = Date.now() - started;
    trace.error = err.message;
    throw err;
  }
  const latencyMs = Date.now() - started;
  trace.status = "ok";
  trace.finishedAt = new Date().toISOString();
  trace.durationMs = latencyMs;
  trace.output = text.trim().slice(0, 10_000);
  return {
    text: text.trim(),
    latencyMs,
    model: data.model ?? provider.model,
  };
}

async function browserStructured<T>(
  provider: PublicModelProvider,
  apiKey: string,
  system: string,
  user: string,
  validate: (obj: unknown) => T,
  options: { temperature?: number; maxTokens?: number; suppressThinking?: boolean } = {},
): Promise<{ data: T; latencyMs: number; model: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    {
      role: "system",
      content: `${system}\n\n【输出铁律】只能输出合法 JSON，不要输出任何额外解释、寒暄或 Markdown 说明。`,
    },
    { role: "user", content: user },
  ];

  const caps = browserCapsFor(provider);
  const suppressThinkingNow = () => caps.thinkingStalled || (options.suppressThinking ?? true);
  const harvest = (err: unknown): T | null => {
    const reasoning = (err as { reasoning?: string })?.reasoning;
    if (!reasoning) return null;
    try {
      return validate(JSON.parse(extractJsonBlock(reasoning)) as unknown);
    } catch {
      return null;
    }
  };
  const plainEscalate = async (): Promise<
    { chat: { text: string; latencyMs: number; model: string } } | { harvested: T }
  > => {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const bumpedMax = Math.min(
        32_768,
        Math.max(options.maxTokens ?? 0, 16_384 * attempt),
      );
      const retryTemp = Math.min(options.temperature ?? 0.9, [0.7, 0.4, 0.2][attempt - 1]!);
      try {
        const chat = await browserChat(
          provider,
          apiKey,
          [
            ...messages,
            {
              role: "user",
              content:
                "注意：上一次响应只输出了思考过程、没有输出最终内容。请跳过长篇推理，直接输出 JSON正文本身。",
            },
          ],
          { ...options, temperature: retryTemp, maxTokens: bumpedMax, jsonMode: false, suppressThinking: suppressThinkingNow() },
        );
        return { chat };
      } catch (retryErr) {
        lastErr = retryErr;
        if ((retryErr as Error).message.includes("返回了空内容")) caps.thinkingStalled = true;
        const h = harvest(retryErr);
        if (h !== null) return { harvested: h };
        if (!(retryErr as Error).message.includes("返回了空内容")) break;
      }
    }
    throw new Error(
      `模型「${provider.name}」连续多次只输出推理内容、未输出最终 JSON（${(lastErr as Error)?.message ?? "未知错误"}）。已关闭思考并抬高预算重试仍未恢复——请稍后重试，或换用非推理模型。`,
    );
  };

  let first: { text: string; latencyMs: number; model: string };
  if (!caps.jsonModeBad) {
    try {
      first = await browserChat(provider, apiKey, messages, {
        ...options,
        jsonMode: true,
        suppressThinking: suppressThinkingNow(),
      });
    } catch (err) {
      const msg = (err as Error).message;
      const culprit =
        msg.includes("返回了空内容") ||
        (msg.includes("HTTP 400") && msg.toLowerCase().includes("response_format"));
      if (!culprit) throw err;
      caps.jsonModeBad = true;
      if (msg.includes("返回了空内容")) caps.thinkingStalled = true;
      const h = harvest(err);
      if (h !== null) return { data: h, latencyMs: 0, model: provider.model };
      const esc = await plainEscalate();
      if ("harvested" in esc) return { data: esc.harvested, latencyMs: 0, model: provider.model };
      first = esc.chat;
    }
  } else {
    const esc = await plainEscalate();
    if ("harvested" in esc) return { data: esc.harvested, latencyMs: 0, model: provider.model };
    first = esc.chat;
  }

  try {
    return {
      data: validate(JSON.parse(extractJsonBlock(first.text))),
      latencyMs: first.latencyMs,
      model: first.model,
    };
  } catch (firstErr) {
    const retry = await browserChat(
      provider,
      apiKey,
      [
        ...messages,
        { role: "assistant", content: first.text },
        {
          role: "user",
          content: `上一条 JSON 校验失败：${(firstErr as Error).message.slice(0, 300)}。请严格修复并只输出合法 JSON。`,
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
    return {
      data: validate(JSON.parse(extractJsonBlock(retry.text))),
      latencyMs: first.latencyMs + retry.latencyMs,
      model: retry.model,
    };
  }
}

export async function browserTestProvider(
  provider: PublicModelProvider,
  apiKey: string,
): Promise<{ latencyMs: number; model: string; reply: string }> {
  const res = await browserChat(
    provider,
    apiKey,
    [
      { role: "system", content: "你是一个连通性测试助手，只回答「连接成功」。" },
      { role: "user", content: "ping" },
    ],
    { temperature: 0, maxTokens: 1024 },
  );
  return { latencyMs: res.latencyMs, model: res.model, reply: res.text.slice(0, 80) };
}

function cleanTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[《〈「『"'“”\s]+/, "")
    .replace(/[》〉」』"'“”\s]+$/, "")
    .replace(/^《+|》+$/g, "")
    .trim();
}

const ARENA_AXES = [
  "现代都市与真实行规",
  "悬疑异常与封闭空间",
  "古风市井与江湖庙堂",
  "仙侠修真与宗门秩序",
  "近未来科幻与技术伦理",
  "民俗异闻与乡镇熟人社会",
  "年代商战与草根翻身",
  "灾变废土与稀缺生态",
];
const COST_AXES = [
  "钱债与把柄",
  "名声与立场",
  "时间与死期窗口",
  "身体负荷与外伤",
  "关系决裂与站队",
  "证据失真与真相",
  "地盘丢失与规矩",
  "机会成本与人情",
];
const DRIVER_AXES = ["护短保人", "抢利翻身", "洗冤反杀", "以假乱真", "追查到底", "夺权立规"];
const ESCALATION_AXES = [
  "身份越级与势力洗牌",
  "规则漏洞越挖越大",
  "利益网由小到大反噬",
  "幕后棋手逐层现身",
  "代价滚雪球逼出终极二选一",
  "从保命自救升级为重写秩序",
];

function pickLeastUsed(pool: string[], counts: Map<string, number>, excl: Set<string>): string {
  const usable = pool.filter((x) => !excl.has(x));
  const list = usable.length > 0 ? [...usable] : [...pool];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = list[i]!;
    list[i] = list[j]!;
    list[j] = t;
  }
  list.sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0));
  return list[0]!;
}

function assignBrowserAxes(count: number, recent: SparkCard[]): SparkAxes[] {
  const ac = new Map<string, number>();
  const cc = new Map<string, number>();
  const dc = new Map<string, number>();
  const ec = new Map<string, number>();
  for (const r of recent.slice(0, 12)) {
    if (!r.axes) continue;
    ac.set(r.axes.arena, (ac.get(r.axes.arena) ?? 0) + 1);
    cc.set(r.axes.cost, (cc.get(r.axes.cost) ?? 0) + 1);
    dc.set(r.axes.driver, (dc.get(r.axes.driver) ?? 0) + 1);
    ec.set(r.axes.escalation, (ec.get(r.axes.escalation) ?? 0) + 1);
  }
  const ua = new Set<string>(), uc = new Set<string>(), ud = new Set<string>(), ue = new Set<string>();
  const out: SparkAxes[] = [];
  for (let i = 0; i < count; i++) {
    const arena = pickLeastUsed(ARENA_AXES, ac, ua);
    const cost = pickLeastUsed(COST_AXES, cc, uc);
    const driver = pickLeastUsed(DRIVER_AXES, dc, ud);
    const escalation = pickLeastUsed(ESCALATION_AXES, ec, ue);
    ua.add(arena); uc.add(cost); ud.add(driver); ue.add(escalation);
    out.push({ arena, cost, driver, escalation });
  }
  return out;
}

const DIVERGE_SYSTEM = `你是擅长寻找“真实世界摩擦感”的故事策展人。按指定坐标提出干脆、锋利、彼此彻底不同的两句话故事内核，标题不加《》。`;
const EXPAND_SYSTEM = `你是追求阅读快感、因果严密的网文策划主编。扩写时确保载具/场景/时间线前后一致，第3章爽点紧扣核心机制并兑现真实利益或地位反转，代价严格贴合指定维度，写清 50-100 章的 longArcEngine。`;
const AUDIT_SYSTEM = `你是冷酷较真但不吹毛求疵的资深网文审稿编辑，只挑真正影响逻辑与阅读的 5 类硬伤：logic_contradiction / rule_self_break / payoff_mismatch / cliche_echo / arc_dead_end。最多 4 条，宁缺毋滥；如果逻辑自洽且长线立得住，允许 issues 为空并给 8–10 分。每条必须引用原话作为 evidence 并给出 fixHint。`;

export async function browserGenerateAiSeeds(
  provider: PublicModelProvider,
  apiKey: string,
  input: { locked?: Partial<SeedTriple>; moodHint?: string; taste: string },
): Promise<SeedTriple> {
  const kept: string[] = [];
  if (input.locked?.role?.trim()) kept.push(`- 保留处境：${input.locked.role.trim()}`);
  if (input.locked?.rule?.trim()) kept.push(`- 保留异变/规则：${input.locked.rule.trim()}`);
  if (input.locked?.emotion?.trim()) kept.push(`- 保留情绪/爽感：${input.locked.emotion.trim()}`);
  const userPrompt = [
    "请构思 1 组扎根真实行业/人性摩擦、一眼就有画面感和利益张力的创作起点（每条 12-30 字自然大白话）：",
    kept.length > 0 ? `\n【已锁定，请原样保留并反差搭配】\n${kept.join("\n")}` : "",
    input.moodHint?.trim() ? `\n【用户偏好】${input.moodHint.trim()}` : "",
    `\n【品味记忆】\n${input.taste.slice(0, 1200)}`,
    `\n返回 JSON：{"role":"...","rule":"...","emotion":"..."}`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await browserStructured(
    provider,
    apiKey,
    DIVERGE_SYSTEM,
    userPrompt,
    (raw) => {
      const o = raw as Record<string, unknown>;
      if (typeof o?.role !== "string" || typeof o?.rule !== "string" || typeof o?.emotion !== "string") {
        throw new Error("种子 JSON 缺少 role/rule/emotion");
      }
      return {
        role: input.locked?.role?.trim() || o.role.trim(),
        rule: input.locked?.rule?.trim() || o.rule.trim(),
        emotion: input.locked?.emotion?.trim() || o.emotion.trim(),
      };
    },
    { temperature: 1.0, maxTokens: 12288 },
  );
  return res.data;
}

function validateSparks(raw: unknown): Array<Omit<SparkCard, "id" | "blindLabel" | "providerId" | "providerName" | "modelName" | "seeds" | "createdAt" | "raceId" | "status">> {
  const obj = raw as { sparks?: unknown };
  if (!obj || !Array.isArray(obj.sparks) || obj.sparks.length === 0) {
    throw new Error("返回 JSON 缺少非空 sparks 数组");
  }
  return obj.sparks.slice(0, 6).map((item) => {
    const s = item as Record<string, unknown>;
    const req = (k: string) => {
      if (typeof s[k] !== "string" || !String(s[k]).trim()) {
        throw new Error(`火花卡缺少字段 ${k}`);
      }
      return String(s[k]).trim();
    };
    return {
      title: cleanTitle(req("title")).slice(0, 40),
      hook: req("hook").slice(0, 220),
      opening200: req("opening200").slice(0, 520),
      ch3Payoff: req("ch3Payoff").slice(0, 340),
      costAndLimit: req("costAndLimit").slice(0, 280),
      ...(typeof s.longArcEngine === "string" && s.longArcEngine.trim()
        ? { longArcEngine: s.longArcEngine.trim().slice(0, 320) }
        : {}),
      ch50DeathTrap: req("ch50DeathTrap").slice(0, 280),
      tags: Array.isArray(s.tags)
        ? s.tags.map((x) => String(x)).filter(Boolean).slice(0, 4)
        : [],
    };
  });
}

function makeLabels(n: number): string[] {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: n }, (_, i) => `方案 ${letters[i] ?? i + 1}`);
}

export async function browserGenerateSparks(
  providers: Array<{ provider: PublicModelProvider; apiKey: string }>,
  input: {
    seeds: SeedTriple;
    realSlice?: string;
    recentCards?: SparkCard[];
    mode?: "free" | "seeded";
    genre?: string;
    moodHint?: string;
    feedback?: string;
    taste: string;
  },
): Promise<{ cards: SparkCard[]; blindMode: boolean; errors: Array<{ error: string }> }> {
  if (providers.length === 0) {
    throw new Error("请先在「多模型与品味」里填写至少一家模型的 API Key");
  }
  const raceId = makeId();
  const count = providers.length > 1 ? 2 : 4;
  const blindMode = providers.length > 1;
  const history = input.recentCards ?? [];
  const hasAnySeed = Boolean(input.seeds.role.trim() || input.seeds.rule.trim() || input.seeds.emotion.trim());
  const useSeeds = (input.mode ?? (hasAnySeed ? "seeded" : "free")) === "seeded" && hasAnySeed;
  const realSlice = input.realSlice?.trim() ?? "";
  const recentSummary = history
    .slice(0, 8)
    .map((c) => `- ${cleanTitle(c.title)}（代价：${c.costAndLimit.slice(0, 28)}）`)
    .join("\n");

  const seedSection = [
    realSlice ? `【用户投喂的真实世界碎片】\n${realSlice}` : "",
    useSeeds
      ? [
          `【可选参考种子】`,
          input.seeds.role.trim() ? `- 处境/身份：${input.seeds.role.trim()}` : "",
          input.seeds.rule.trim() ? `- 异变/机会：${input.seeds.rule.trim()}` : "",
          input.seeds.emotion.trim() ? `- 情绪/欲望：${input.seeds.emotion.trim()}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "",
    input.genre?.trim()
      ? `【硬性题材锁定】所有候选故事必须严格属于：${input.genre.trim()}（不要跑偏到其它题材，尤其不要退化成枯燥写实职场办事剧！）`
      : "",
    input.moodHint?.trim() ? `【读者偏好提示】${input.moodHint.trim()}` : "",
    input.feedback?.trim() ? `【上轮修改意见】${input.feedback.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const settled = await Promise.allSettled(
    providers.map(async ({ provider, apiKey }) => {
      const axesList = assignBrowserAxes(count, history);
      const axisLines = axesList
        .map(
          (ax, i) =>
            `[${i}] 舞台：${ax.arena} ｜ 驱动：${ax.driver} ｜ 代价轴：${ax.cost} ｜ 长线轴：${ax.escalation}`,
        )
        .join("\n");

      const s1Prompt = [
        `按下方 ${count} 组正交坐标，各自构思 1 个两句话故事内核：`,
        axisLines,
        seedSection ? `\n${seedSection}` : "",
        recentSummary ? `\n【近两批已写过的方向（本次换全新母题与代价）】\n${recentSummary}` : "",
        `\n返回 JSON：{"kernels":[{"index":0,"title":"书名不带《》","coreFriction":"两句话核心摩擦","realTexture":"真实行规细节","arcJump":"如何滚成大局"}]}`,
      ]
        .filter(Boolean)
        .join("\n");

      const s1 = await browserStructured(
        provider,
        apiKey,
        DIVERGE_SYSTEM,
        s1Prompt,
        (raw) => {
          const obj = raw as { kernels?: Array<Record<string, unknown>> };
          if (!obj || !Array.isArray(obj.kernels) || obj.kernels.length === 0) {
            throw new Error("第一阶段缺少 kernels 数组");
          }
          return obj.kernels;
        },
        { temperature: Math.min(1.05, (provider.temperature ?? 0.98) + 0.05), maxTokens: 12288 },
      );

      const kernelLines = s1.data
        .slice(0, count)
        .map((k, i) => {
          const ax = axesList[Number(k.index ?? i)] ?? axesList[i] ?? axesList[0]!;
          return `### 内核 ${i + 1}：${cleanTitle(String(k.title ?? ""))}\n- 坐标：${ax.arena} / ${ax.driver} / 代价=${ax.cost} / 长线=${ax.escalation}\n- 摩擦：${String(k.coreFriction ?? "")}\n- 质感：${String(k.realTexture ?? "")}\n- 升级：${String(k.arcJump ?? "")}`;
        })
        .join("\n\n");

      const s2Prompt = [
        `将以下内核逐一扩写为逻辑严密、有真爽感和 longArcEngine 的火花卡：`,
        kernelLines,
        `\n【品味记忆】\n${input.taste.slice(0, 2500)}`,
        `\n返回 JSON：{"sparks":[...同数量]}，字段：title(不带《》), hook, opening200, ch3Payoff, costAndLimit, longArcEngine, ch50DeathTrap, tags。`,
      ].join("\n");

      const res = await browserStructured(provider, apiKey, EXPAND_SYSTEM, s2Prompt, validateSparks, {
        temperature: provider.temperature ?? 0.85,
        maxTokens: 12288,
      });
      return { provider, res, axesList };
    }),
  );

  const cards: SparkCard[] = [];
  const errors: Array<{ error: string }> = [];
  for (const out of settled) {
    if (out.status === "fulfilled") {
      const { provider, res, axesList } = out.value;
      res.data.forEach((item, idx) => {
        const ax = axesList[idx];
        cards.push({
          ...item,
          id: makeId(),
          blindLabel: "",
          providerId: provider.id,
          providerName: provider.name,
          modelName: res.model,
          seeds: useSeeds ? input.seeds : { role: "", rule: "", emotion: "" },
          ...(ax ? { axes: ax } : {}),
          createdAt: new Date().toISOString(),
          raceId,
          status: "active",
        });
      });
    } else {
      errors.push({ error: (out.reason as Error)?.message ?? String(out.reason) });
    }
  }
  if (cards.length === 0) {
    throw new Error(errors.map((e) => e.error).join("；") || "生成失败");
  }
  if (blindMode) {
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = cards[i]!;
      cards[i] = cards[j]!;
      cards[j] = tmp;
    }
  }
  const labels = makeLabels(cards.length);
  cards.forEach((c, idx) => {
    c.blindLabel = labels[idx] ?? `方案 ${idx + 1}`;
  });
  return { cards, blindMode, errors };
}

export async function browserAuditSpark(
  provider: PublicModelProvider,
  apiKey: string,
  card: SparkCard,
  peers: SparkCard[],
): Promise<SparkAudit> {
  const peerDigest = peers
    .filter((c) => c.id !== card.id)
    .slice(0, 8)
    .map((c) => `- 《${cleanTitle(c.title)}》｜${c.hook}｜代价：${c.costAndLimit}`)
    .join("\n");
  const userPrompt = [
    `请逐字审计以下网文火花卡：`,
    `【书名】${cleanTitle(card.title)}`,
    `【卖点】${card.hook}`,
    `【开场】${card.opening200}`,
    `【第3章爽点】${card.ch3Payoff}`,
    `【核心代价】${card.costAndLimit}`,
    `【长线发动机】${card.longArcEngine ?? "（未填写）"}`,
    `【自报风险】${card.ch50DeathTrap}`,
    peerDigest ? `\n【同批/近期卡片】\n${peerDigest}` : "",
    `\n返回 JSON：{"score":1-10,"verdict":"pass|warn|fix","summary":"总评","issues":[{"kind":"logic_contradiction|rule_self_break|payoff_mismatch|cliche_echo|arc_dead_end","severity":"high|medium|low","evidence":"原句","fixHint":"改法"}]}`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await browserStructured(
    provider,
    apiKey,
    AUDIT_SYSTEM,
    userPrompt,
    (raw) => {
      const o = raw as Record<string, unknown>;
      if (typeof o?.score !== "number" || typeof o?.summary !== "string") {
        throw new Error("审计结果缺少 score/summary");
      }
      return {
        score: Math.max(1, Math.min(10, Math.round(o.score))),
        verdict: (o.verdict === "pass" || o.verdict === "fix" ? o.verdict : "warn") as "pass" | "warn" | "fix",
        summary: o.summary,
        issues: Array.isArray(o.issues) ? (o.issues as SparkAudit["issues"]) : [],
      };
    },
    { temperature: 0.2, maxTokens: 12288 },
  );
  return {
    ...res.data,
    auditorName: provider.name,
    auditorModel: res.model,
    checkedAt: new Date().toISOString(),
  };
}

export async function browserRepairSpark(
  provider: PublicModelProvider,
  apiKey: string,
  card: SparkCard,
  note: string,
): Promise<SparkCard> {
  const issueLines = (card.audit?.issues ?? [])
    .map((it, i) => `${i + 1}. [${it.kind}] ${it.evidence} → ${it.fixHint}`)
    .join("\n");
  const userPrompt = [
    `请对以下火花卡做精准修补，保住灵气只修硬伤；全卡核对时间戳、程序/身份权限与数字一致性，并同步更新 threeGates 三段门：`,
    `书名：${cleanTitle(card.title)}\n卖点：${card.hook}\n开场：${card.opening200}\n第3章爽点：${card.ch3Payoff}\n核心代价：${card.costAndLimit}\n长线发动机：${card.longArcEngine ?? ""}${card.threeGates ? `\n三段门：初期「${card.threeGates.early}」→ 中期「${card.threeGates.mid}」→ 后期「${card.threeGates.late}」` : ""}\n风险：${card.ch50DeathTrap}`,
    issueLines ? `\n【审稿问题】\n${issueLines}` : "",
    note.trim() ? `\n【导演意见】${note.trim()}` : "",
    `\n返回 JSON：{"sparks":[1条完整卡片]}，字段：title(不带《》), hook, opening200, ch3Payoff, costAndLimit, longArcEngine, threeGates(含 early/mid/late), ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await browserStructured(
    provider,
    apiKey,
    EXPAND_SYSTEM,
    userPrompt,
    (raw) => {
      const o = raw as { sparks?: Array<Record<string, unknown>> };
      if (!o || !Array.isArray(o.sparks) || o.sparks.length === 0) {
        throw new Error("修补返回为空");
      }
      const first = o.sparks[0]!;
      const tg = first.threeGates as { early?: string; mid?: string; late?: string } | undefined;
      return {
        title: cleanTitle(String(first.title ?? card.title)),
        hook: String(first.hook ?? card.hook),
        opening200: String(first.opening200 ?? card.opening200),
        ch3Payoff: String(first.ch3Payoff ?? card.ch3Payoff),
        costAndLimit: String(first.costAndLimit ?? card.costAndLimit),
        longArcEngine: String(first.longArcEngine ?? card.longArcEngine ?? ""),
        ch50DeathTrap: String(first.ch50DeathTrap ?? card.ch50DeathTrap),
        tags: Array.isArray(first.tags) ? (first.tags as string[]) : card.tags,
        ...(tg?.early && tg?.mid && tg?.late
          ? { threeGates: { early: tg.early, mid: tg.mid, late: tg.late } }
          : card.threeGates
            ? { threeGates: card.threeGates }
            : {}),
      };
    },
    { temperature: 0.55, maxTokens: 12288 },
  );
  const patched: SparkCard = {
    ...card,
    ...res.data,
    providerId: provider.id,
    providerName: provider.name,
    modelName: res.model,
  };
  delete patched.audit;
  return patched;
}

export async function browserMixSparks(
  provider: PublicModelProvider,
  apiKey: string,
  cardA: SparkCard,
  cardB: SparkCard,
  note: string,
  taste: string,
): Promise<{ cards: SparkCard[] }> {
  const userPrompt = [
    `请把以下两张火花卡最抓人的冲突与机制融合成 2 个全新、逻辑严密、有长线升级发动机的火花卡：`,
    `\n【火花 A】${cleanTitle(cardA.title)}\n- 一句话卖点：${cardA.hook}\n- 核心代价：${cardA.costAndLimit}\n- 第3章爽点：${cardA.ch3Payoff}`,
    `\n【火花 B】${cleanTitle(cardB.title)}\n- 一句话卖点：${cardB.hook}\n- 核心代价：${cardB.costAndLimit}\n- 第3章爽点：${cardB.ch3Payoff}`,
    note.trim() ? `\n【导演混搭指令】${note.trim()}` : "",
    `\n【读者品味记忆】\n${taste.slice(0, 2000)}`,
    `\n返回 JSON：{"sparks": [2条]}，字段同：title(不带《》), hook, opening200, ch3Payoff, costAndLimit, longArcEngine, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await browserStructured(
    provider,
    apiKey,
    EXPAND_SYSTEM,
    userPrompt,
    validateSparks,
    { temperature: 0.88, maxTokens: 12288 },
  );
  const raceId = makeId();
  const labels = makeLabels(res.data.length);
  return {
    cards: res.data.map((item, idx) => ({
      ...item,
      id: makeId(),
      blindLabel: `混搭 ${labels[idx] ?? idx + 1}`,
      providerId: provider.id,
      providerName: provider.name,
      modelName: res.model,
      seeds: {
        role: cardA.seeds.role,
        rule: cardB.seeds.rule,
        emotion: cardA.seeds.emotion,
      },
      createdAt: new Date().toISOString(),
      raceId,
      status: "active",
    })),
  };
}

export async function browserBuildLaunchPack(
  provider: PublicModelProvider,
  apiKey: string,
  spark: SparkCard,
  directorNote: string,
  taste: string,
): Promise<Record<string, unknown>> {
  const userPrompt = [
    `导演选中了以下故事火花，请一次性起草一份「能直接开写第一章」的最小开书包（绝不堆砌百科设定）：`,
    `- 暂定书名：${spark.title}`,
    `- 核心反差：${spark.hook}`,
    `- 开场第一幕参考：${spark.opening200}`,
    `- 第3章首次小爽点：${spark.ch3Payoff}`,
    `- 代价与限制：${spark.costAndLimit}`,
    `- 50章防崩提醒：${spark.ch50DeathTrap}`,
    directorNote.trim() ? `\n【导演修改意见】${directorNote.trim()}` : "",
    `\n【导演品味记忆】\n${taste.slice(0, 2000)}`,
    `\n请返回严格 JSON：`,
    JSON.stringify({
      title: "书名",
      genre: "题材",
      styleNotes: "一句话文风提示",
      contract: {
        hook: "核心脑洞与反差",
        readerPromise: "读者追看承诺",
        immediatePayoff: "前三章即时回报",
        protagonistDesire: "主角眼前最想要的",
        protagonistFlaw: "主角缺点或怕失去的",
        antagonist: "开局首位有智商的对手/压力源",
        coreRules: ["核心规则1", "硬限制/代价2"],
        arcChange: "第一卷结束时什么会不可逆改变",
        taboos: ["本作绝对不踩的雷区1"],
      },
      entities: [
        {
          kind: "character",
          name: "名字",
          scope: "global",
          canonLevel: "soft",
          publicBrief: "外人可见简述",
          secretNote: "隐藏真相（可空）",
          actingHint: "表演提示不漏秘密（可空）",
        },
      ],
      promises: [
        {
          kind: "promise",
          title: "期待或暗线伏笔名",
          detail: "说明",
          heat: 4,
          targetHint: "预计何时推进或揭示",
        },
      ],
      chapters: [
        {
          chapterNo: 1,
          title: "章名",
          goal: "本章目标",
          conflict: "阻碍",
          turn: "转折/局势变化",
          hook: "结尾断章钩子",
          beats: ["场1", "场2", "场3"],
        },
      ],
      chapter1DraftOpening: "约 350-500 字可直接接着写的第一章开头（去AI味、重感官动作）",
    }),
    `要求：entities 4-6 个（至少 1 个 fog 留白悬念）；promises 2-3 条（至少1条 promise、1条 foreshadow）；chapters 恰好前 3 章。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await browserStructured(
    provider,
    apiKey,
    "你是顶级长篇网文策划总编。所有人物必须有真实利益动机；设定极简、局部优先、留有战争迷雾；文字去AI腔。",
    userPrompt,
    (raw) => {
      const p = raw as Record<string, unknown>;
      if (!p || typeof p.title !== "string" || !p.contract || !Array.isArray(p.chapters)) {
        throw new Error("开书包 JSON 缺少 title / contract / chapters");
      }
      return p;
    },
    { temperature: 0.75, maxTokens: 16384 },
  );
  return res.data;
}

function findLeaksBrowser(text: string, stripped: string[]): string[] {
  return stripped.filter((n) => n.trim().length >= 2 && text.includes(n.trim()));
}

export async function browserDistillFragment(
  provider: PublicModelProvider,
  apiKey: string,
  rawFragment: string,
  taste: string,
): Promise<DistillResult> {
  const userPrompt = [
    `请对下面这段碎片执行「去字面蒸馏」：`,
    `"""\n${rawFragment.trim()}\n"""`,
    taste ? `\n【口味参考】${taste.slice(0, 800)}` : "",
    `\n返回严格 JSON：{"strippedNouns":["名词1","职业/场所2"],"tensions":[{"id":"t1","label":"4-8字短标签","essence":"不含任何strippedNouns原词的一句话具体行为张力","humanStake":"利益/面子/生死赌注"}]}（输出恰好3条）。`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await browserStructured(
    provider,
    apiKey,
    "你是擅长拆解戏剧张力味道的结构编辑。先把碎片里具体名词/地点/职业全部放进 strippedNouns，再提炼 3 条完全不含原词的具体行为张力。",
    userPrompt,
    (raw) => {
      const o = raw as { strippedNouns?: unknown; tensions?: unknown };
      if (!Array.isArray(o?.strippedNouns) || !Array.isArray(o?.tensions)) {
        throw new Error("蒸馏 JSON 缺少 strippedNouns 或 tensions");
      }
      return {
        strippedNouns: o.strippedNouns.map(String).filter(Boolean),
        tensions: o.tensions as DistilledTension[],
      };
    },
    { temperature: 0.7, maxTokens: 12288 },
  );
  const leakedTokens: Record<string, string[]> = {};
  for (const t of res.data.tensions) {
    const leaks = findLeaksBrowser(`${t.label} ${t.essence} ${t.humanStake}`, res.data.strippedNouns);
    if (leaks.length > 0) leakedTokens[t.id] = leaks;
  }
  return { ...res.data, leakedTokens };
}

export async function browserPulseSparks(
  provider: PublicModelProvider,
  apiKey: string,
  input: {
    entryMode: EntryMode;
    inputText?: string;
    distilledTension?: DistilledTension;
    genre?: string;
    moodHint?: string;
    skipTaste?: boolean;
    taste: string;
    count?: number;
  },
): Promise<LivingSeed[]> {
  const count = input.count ?? 6;
  let instruction = "";
  let sourceNote = "";
  if (input.entryMode === "refract" && input.distilledTension) {
    const t = input.distilledTension;
    const lenses = [
      "反向金手指：别人都躲着的毛病、废词条或倒霉限制，落到主角手里刚好卡出逆天爽点",
      "迪化/误会滚大：主角只想图省事或糊弄过关，周围人却脑补成惊天大局，一路把他抬上神坛",
      "弄假成真/概念具现：一句随口吹出的牛、胡编的名头或荒唐规矩，竟然真在世界里长出了实体和后果",
      "降维土办法：整个圈子的强者都按高深套路卷到头破血流，主角拿一个离谱又实用的笨招当场掀翻全场",
      "奇葩共生/冤家搭档：两个三观彻底对着干的家伙被迫绑在同一件事上，越互坑越发大财",
      "黑马掀桌/明牌爽赢：不搞闷头忍气吞声，抓住核心反差当场立规矩、收租金、把最大块蛋糕直接切走",
    ];
    const lensLines = Array.from({ length: count }, (_, i) => `  [${i + 1}] ${lenses[i % lenses.length]}`).join("\n");
    sourceNote = `二跳蒸馏：${t.label}`;
    instruction = `【二跳折射模式 — 原文名词已物理剥离】\n- 核心行为张力：${t.essence}\n- 赌注：${t.humanStake}\n${
      input.genre?.trim()
        ? `请按以下 ${count} 种截然不同的爽感变形镜头，全部严格投射在【${input.genre.trim()}】范围内（绝对不要跑偏到未选中的题材如仙侠或写实职场！）：`
        : `请按以下 ${count} 种不同变形镜头投射到不同世界，每粒用不同的句式、冲突因果与破局动作展开：`
    }\n${lensLines}`;
  } else {
    const labelMap: Record<EntryMode, string> = {
      emotion: "情绪底盘",
      character: "人物与关系",
      refract: "碎片二跳联想",
      concept: "概念验货",
    };
    sourceNote = `${labelMap[input.entryMode]}：${(input.inputText ?? "").slice(0, 32)}`;
    instruction = `【${labelMap[input.entryMode]}模式】起点：${input.inputText ?? ""}\n请给出 ${count} 粒风格拉开差距、可写长篇的故事活籽。`;
  }
  const genreLine = input.genre?.trim()
    ? `【硬性题材锁定】全部 ${count} 粒活籽都必须严格属于：${input.genre.trim()}（重点突出脑洞、有趣、反常识/规则错位与强爽感，绝不要跑偏到枯燥写实职场/家庭琐事！）\n`
    : "";
  const tasteLine =
    !input.skipTaste && input.taste.trim()
      ? `\n【品味记忆】\n${input.taste.slice(0, 1500)}`
      : "";
  const res = await browserStructured(
    provider,
    apiKey,
    "你是擅长捕捉让人心头一动的故事孵化器。只给简短鲜活的 6 粒故事活籽，用大白话讲人话，标题不加《》。",
    `${genreLine}${instruction}\n${input.moodHint ? `口味偏好：${input.moodHint}` : ""}${tasteLine}\n返回 JSON：{"seeds":[{"title":"不带《》","oneLiner":"一句话","aliveFactor":"活在哪","arenaHint":"题材短词","threeDoors":["初期","中期","后期"],"tags":["标签"]}]}`,
    (raw) => {
      const o = raw as { seeds?: Array<Record<string, unknown>> };
      if (!Array.isArray(o?.seeds) || o.seeds.length === 0) throw new Error("活籽结果为空");
      return o.seeds;
    },
    { temperature: 0.98, maxTokens: 12288 },
  );
  return res.data.map((s) => ({
    id: makeId(),
    title: cleanTitle(String(s.title ?? "")),
    oneLiner: String(s.oneLiner ?? ""),
    aliveFactor: String(s.aliveFactor ?? ""),
    arenaHint: String(s.arenaHint ?? ""),
    threeDoors: Array.isArray(s.threeDoors) ? s.threeDoors.map(String) : [],
    tags: Array.isArray(s.tags) ? s.tags.map(String).slice(0, 3) : [],
    entryMode: input.entryMode,
    sourceNote,
    providerId: provider.id,
    providerName: provider.name,
    modelName: res.model,
    createdAt: new Date().toISOString(),
  }));
}

export async function browserGrowSeed(
  provider: PublicModelProvider,
  apiKey: string,
  seed: LivingSeed,
  extraNote: string,
  taste: string,
): Promise<SparkCard> {
  const res = await browserStructured(
    provider,
    apiKey,
    "你是追求阅读快感、因果严密的网文策划主编。将选中的活籽扩写为含 threeGates（初期/中期/后期）的完整提案卡。标题不加《》。",
    `活籽：《${seed.title}》\n核心：${seed.oneLiner}\n活气：${seed.aliveFactor}\n三条门：${seed.threeDoors.join(" / ")}\n${extraNote ? `导演意见：${extraNote}` : ""}\n【品味记忆】${taste.slice(0, 1500)}\n返回 JSON：{"sparks":[{"title":"...","hook":"...","opening200":"...","ch3Payoff":"...","costAndLimit":"...","longArcEngine":"...","threeGates":{"early":"...","mid":"...","late":"..."},"ch50DeathTrap":"...","tags":["..."]}]}`,
    (raw) => {
      const o = raw as { sparks?: Array<Record<string, unknown>> };
      if (!Array.isArray(o?.sparks) || !o.sparks[0]) throw new Error("扩写提案为空");
      return o.sparks[0]!;
    },
    { temperature: 0.8, maxTokens: 12288 },
  );
  const r = res.data;
  const gates = r.threeGates as { early?: string; mid?: string; late?: string } | undefined;
  return {
    id: makeId(),
    title: cleanTitle(String(r.title ?? seed.title)),
    hook: String(r.hook ?? seed.oneLiner),
    opening200: String(r.opening200 ?? ""),
    ch3Payoff: String(r.ch3Payoff ?? ""),
    costAndLimit: String(r.costAndLimit ?? ""),
    longArcEngine: String(r.longArcEngine ?? ""),
    ...(gates?.early ? { threeGates: { early: gates.early, mid: gates.mid ?? "", late: gates.late ?? "" } } : {}),
    ch50DeathTrap: String(r.ch50DeathTrap ?? ""),
    tags: Array.isArray(r.tags) ? r.tags.map(String) : seed.tags,
    blindLabel: seed.entryMode,
    providerId: provider.id,
    providerName: provider.name,
    modelName: res.model,
    seeds: { role: seed.sourceNote, rule: seed.oneLiner, emotion: seed.aliveFactor },
    entryMode: seed.entryMode,
    sourceNote: seed.sourceNote,
    createdAt: new Date().toISOString(),
    raceId: seed.id,
    status: "active",
  };
}
