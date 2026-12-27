import type {
  PublicModelProvider,
  SeedTriple,
  SparkCard,
} from "./types";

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

async function browserChat(
  provider: PublicModelProvider,
  apiKey: string,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  options: { temperature?: number; maxTokens?: number; jsonMode?: boolean } = {},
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

  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `浏览器直连 ${endpoint} 失败（通常是目标服务商未开启 CORS 跨域或网络不可达）：${(err as Error).message}。你也可以切到本地运行（git pull 后 npm start）。`,
    );
  }

  const rawText = await res.text();
  if (!res.ok) {
    let detail = rawText.slice(0, 260);
    try {
      const parsed = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
      detail = parsed.error?.message || parsed.message || detail;
    } catch {
      // keep raw
    }
    throw new Error(`HTTP ${res.status}（${provider.model}）：${detail}`);
  }

  const data = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    model?: string;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  const text =
    typeof rawContent === "string"
      ? rawContent
      : Array.isArray(rawContent)
        ? rawContent.map((x) => x.text ?? "").join("")
        : "";
  if (!text.trim()) throw new Error(`模型「${provider.name}」返回了空内容`);
  return {
    text: text.trim(),
    latencyMs: Date.now() - started,
    model: data.model ?? provider.model,
  };
}

async function browserStructured<T>(
  provider: PublicModelProvider,
  apiKey: string,
  system: string,
  user: string,
  validate: (obj: unknown) => T,
  options: { temperature?: number; maxTokens?: number } = {},
): Promise<{ data: T; latencyMs: number; model: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    {
      role: "system",
      content: `${system}\n\n【输出铁律】只能输出合法 JSON，不要输出任何额外解释、寒暄或 Markdown 说明。`,
    },
    { role: "user", content: user },
  ];

  let first: { text: string; latencyMs: number; model: string };
  try {
    first = await browserChat(provider, apiKey, messages, { ...options, jsonMode: true });
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("HTTP 400") && msg.toLowerCase().includes("response_format")) {
      first = await browserChat(provider, apiKey, messages, { ...options, jsonMode: false });
    } else {
      throw err;
    }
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
      { ...options, temperature: 0.2, jsonMode: false },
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
    { temperature: 0, maxTokens: 512 },
  );
  return { latencyMs: res.latencyMs, model: res.model, reply: res.text.slice(0, 80) };
}

const ANTI_CLICHE_RULES = `你是一位极其毒舌、厌恶网文均值套路的金牌总编。
【硬性禁区】严禁产出以下烂大街模板：
- 叮！系统绑定/签到送无敌神功/属性面板一键加点
- 退婚流/三年之期已到/废柴少爷打脸势利眼未婚妻
- 随身戒指里的神秘老爷爷白给传承
- 末日重生疯狂搬空超市囤货
- 诡异复苏但“我能看见万物血条/提示框”的流水线写法
- 营销号腔调（如“震惊！”“这一刻所有人都愣住了”“命运的齿轮开始转动”）

【好火花的标准】
- 必须死死咬合用户给定的 3 枚硬种子，不能偷偷丢掉其中任何一枚
- 「opening200」必须是一段具体、有画面、带动作与冲突的开场第一幕（不是故事简介！）
- 「ch3Payoff」必须写清主角怎么靠机制/算计/信息差赚到第一口甜头，不能靠对手降智
- 「costAndLimit」必须真会卡住主角、制造后续两难
- 「ch50DeathTrap」必须诚实指出这个脑洞写到 50 章最容易死在哪里`;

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
      title: req("title").slice(0, 40),
      hook: req("hook").slice(0, 220),
      opening200: req("opening200").slice(0, 520),
      ch3Payoff: req("ch3Payoff").slice(0, 320),
      costAndLimit: req("costAndLimit").slice(0, 280),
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
  input: { seeds: SeedTriple; moodHint?: string; feedback?: string; taste: string },
): Promise<{ cards: SparkCard[]; blindMode: boolean; errors: Array<{ error: string }> }> {
  if (providers.length === 0) {
    throw new Error("请先在「多模型与品味」里填写至少一家模型的 API Key");
  }
  const raceId = makeId();
  const count = providers.length > 1 ? 2 : 4;
  const blindMode = providers.length > 1;

  const userPrompt = [
    `请严格基于以下 3 枚硬种子碰撞出 ${count} 个彼此风格/世界观明显不同的原创长篇网文故事火花：`,
    `- 处境/身份种子：${input.seeds.role}`,
    `- 限制/机制种子：${input.seeds.rule}`,
    `- 情绪/破局种子：${input.seeds.emotion}`,
    input.moodHint?.trim() ? `\n【读者额外口味提示】${input.moodHint.trim()}` : "",
    input.feedback?.trim() ? `\n【上轮吐槽/重摇要求】${input.feedback.trim()}` : "",
    `\n【读者长期品味记忆（taste.md）】\n${input.taste.slice(0, 2500)}`,
    `\n请返回 JSON 对象：{"sparks": [ ...${count} 条 ]}`,
    `每条包含字段：title, hook, opening200, ch3Payoff, costAndLimit, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const settled = await Promise.allSettled(
    providers.map(({ provider, apiKey }) =>
      browserStructured(provider, apiKey, ANTI_CLICHE_RULES, userPrompt, validateSparks, {
        temperature: provider.temperature ?? 0.95,
        maxTokens: 8192,
      }).then((res) => ({ provider, res })),
    ),
  );

  const cards: SparkCard[] = [];
  const errors: Array<{ error: string }> = [];
  for (const out of settled) {
    if (out.status === "fulfilled") {
      const { provider, res } = out.value;
      for (const item of res.data) {
        cards.push({
          ...item,
          id: makeId(),
          blindLabel: "",
          providerId: provider.id,
          providerName: provider.name,
          modelName: res.model,
          seeds: input.seeds,
          createdAt: new Date().toISOString(),
          raceId,
          status: "active",
        });
      }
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

export async function browserMixSparks(
  provider: PublicModelProvider,
  apiKey: string,
  cardA: SparkCard,
  cardB: SparkCard,
  note: string,
  taste: string,
): Promise<{ cards: SparkCard[] }> {
  const userPrompt = [
    `请把以下两张火花卡的最有趣反差与机制熔炼成 2 个全新、逻辑自洽的长篇网文故事火花：`,
    `\n【火花 A】${cardA.title}\n- 核心反差：${cardA.hook}\n- 代价限制：${cardA.costAndLimit}\n- 第3章爽点：${cardA.ch3Payoff}`,
    `\n【火花 B】${cardB.title}\n- 核心反差：${cardB.hook}\n- 代价限制：${cardB.costAndLimit}\n- 第3章爽点：${cardB.ch3Payoff}`,
    note.trim() ? `\n【导演混搭指令】${note.trim()}` : "",
    `\n【读者品味记忆】\n${taste.slice(0, 2000)}`,
    `\n返回 JSON：{"sparks": [2条]}，字段同：title, hook, opening200, ch3Payoff, costAndLimit, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await browserStructured(
    provider,
    apiKey,
    ANTI_CLICHE_RULES,
    userPrompt,
    validateSparks,
    { temperature: 0.9, maxTokens: 8192 },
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
    { temperature: 0.75, maxTokens: 10240 },
  );
  return res.data;
}
