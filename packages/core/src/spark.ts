import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  callStructured,
  isProviderConfigured,
  type ModelProvider,
} from "./ai.js";
import type { BookDetail, LibraryStore } from "./storage.js";

// ---------------------------------------------------------------------------
// Orthogonal Hard-Seed Pools (prevents generic "退婚/系统/末日囤货" slop)
// ---------------------------------------------------------------------------

export const SEED_ROLES = [
  "县衙收尸人，顺便替衙门核对无名死者的遗物",
  "倒闭游乐园的夜班检票员，园里每晚多出一张旧票",
  "专门替修仙宗门做假账的底层账房先生",
  "二手遗物拍卖行的估价学徒，总能收到奇怪的寄拍单",
  "仙门弃置矿坑里的修炉工，负责修补快炸的废丹炉",
  "大城市城中村里的24小时修锁铺老板",
  "边关驿站的传信卒，专门跑别人不敢接的夜路",
  "古玩街专门帮人把假货修成“真货”的裱画匠",
  "医院太平间旁便利店的凌晨收银员",
  "小门派里唯一不会打架、却掌握全派欠条的执事",
  "专门帮豪门清理丑闻痕迹的“善后师”",
  "灵舟底舱的补漏水手，听得懂船木发出的异响",
  "荒原商队的记账童子，队里最近少了一个活人却没人发现",
  "老破小公寓的物业管家，404室每月底准时多交一份水电费",
] as const;

export const SEED_RULES = [
  "每说一句真话，就会在对方眼里变成一个微不足道的谎言",
  "能看见每个人未来24小时内最想藏起来的一次交易",
  "每动用一次特殊能力，必须先替某个陌生人还掉一笔离谱小债",
  "每天只能问别人三个问题，但被问者会本能说出真话的一部分",
  "能听到死者临终前最后十秒的抱怨，却永远听不到凶手是谁",
  "只要立下字据并按下红手印，对方就必须按字面意思履约一次",
  "可以把一件东西的“坏处”转移给另一件等价物品，但冷却期会加倍",
  "所有针对他的恶意，只要他装作没察觉，就会折算成微弱筹码",
  "能把废品修补到“勉强能用”，但每修一次就会欠下原主人一件事",
  "在黑暗里能看清别人藏在袖口或心底的一件“违禁物”",
  "每次死里逃生都会忘记一段无关紧要的日常记忆，直到忘了某张脸",
  "只要被人当众轻视一次，就能借用对方当下最拿手的一成手艺十分钟",
] as const;

export const SEED_EMOTIONS = [
  "用最怂、最精明的算账方式掀翻牌桌",
  "冒充高人骑虎难下，越想跑路越被捧成幕后黑手",
  "表面笑嘻嘻给人递茶，背地里把仇家底裤算计精光",
  "人人以为他是弃子，他却靠一笔不起眼的烂账反客为主",
  "明知对方想害自己，却假装配合一起把局越做越大",
  "明明只想安稳混口饭吃，却被一连串小事逼成定规矩的人",
  "绝不圣母，但守着一条古怪又让人心头一热的小底线",
  "所有人都急着抢宝，只有他盯着抢宝人背后漏出来的破绽",
] as const;

export interface SeedTriple {
  role: string;
  rule: string;
  emotion: string;
}

export function cleanTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[《〈「『"'“”\s]+/, "")
    .replace(/[》〉」』"'“”\s]+$/, "")
    .replace(/^《+|》+$/g, "")
    .trim();
}

export function pickRandom<T>(arr: readonly T[], exclude?: string): T {
  const pool = exclude && arr.length > 1 ? arr.filter((x) => x !== exclude) : [...arr];
  const idx = Math.floor(Math.random() * pool.length);
  return (pool[idx] ?? arr[0]) as T;
}

export function rollSeeds(locked?: Partial<SeedTriple>, previous?: SeedTriple): SeedTriple {
  return {
    role: locked?.role || pickRandom(SEED_ROLES, previous?.role),
    rule: locked?.rule || pickRandom(SEED_RULES, previous?.rule),
    emotion: locked?.emotion || pickRandom(SEED_EMOTIONS, previous?.emotion),
  };
}

export const AiSeedsSchema = z.object({
  role: z.string().min(1).max(80),
  rule: z.string().min(1).max(80),
  emotion: z.string().min(1).max(80),
});

// ---------------------------------------------------------------------------
// Spark Cards & Launch Pack Schemas
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Orthogonal Dramatic Coordinate Axes (replaces pink-elephant "ban lists")
// ---------------------------------------------------------------------------

export const ARENA_AXES = [
  "现代都市与真实行规",
  "悬疑异常与封闭空间",
  "古风市井与江湖庙堂",
  "仙侠修真与宗门秩序",
  "近未来科幻与技术伦理",
  "民俗异闻与乡镇熟人社会",
  "年代商战与草根翻身",
  "灾变废土与稀缺生态",
] as const;

export const COST_AXES = [
  "钱债与把柄",
  "名声与立场",
  "时间与死期窗口",
  "身体负荷与外伤",
  "关系决裂与站队",
  "证据失真与真相",
  "地盘丢失与规矩",
  "机会成本与人情",
] as const;

export const DRIVER_AXES = [
  "护短保人",
  "抢利翻身",
  "洗冤反杀",
  "以假乱真",
  "追查到底",
  "夺权立规",
] as const;

export const ESCALATION_AXES = [
  "身份越级与势力洗牌",
  "规则漏洞越挖越大",
  "利益网由小到大反噬",
  "幕后棋手逐层现身",
  "代价滚雪球逼出终极二选一",
  "从保命自救升级为重写秩序",
] as const;

export interface SparkAxes {
  arena: string;
  cost: string;
  driver: string;
  escalation: string;
}

function pickLeastUsed(pool: readonly string[], usedCounts: Map<string, number>, excludeSet: Set<string>): string {
  const candidates = pool.filter((item) => !excludeSet.has(item));
  const usable = candidates.length > 0 ? candidates : [...pool];
  // Shuffle first for variety among tied counts
  for (let i = usable.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = usable[i]!;
    usable[i] = usable[j]!;
    usable[j] = tmp;
  }
  usable.sort((a, b) => (usedCounts.get(a) ?? 0) - (usedCounts.get(b) ?? 0));
  return usable[0]!;
}

/**
 * Assigns strictly orthogonal (arena, cost, driver, escalation) coordinates
 * to each card in a batch while rotating away from recently used axes.
 */
export function assignSparkAxes(count: number, recentCards: Array<{ axes?: SparkAxes }> = []): SparkAxes[] {
  const windowCards = recentCards.slice(0, 12);
  const arenaCounts = new Map<string, number>();
  const costCounts = new Map<string, number>();
  const driverCounts = new Map<string, number>();
  const escCounts = new Map<string, number>();

  for (const c of windowCards) {
    if (!c.axes) continue;
    arenaCounts.set(c.axes.arena, (arenaCounts.get(c.axes.arena) ?? 0) + 1);
    costCounts.set(c.axes.cost, (costCounts.get(c.axes.cost) ?? 0) + 1);
    driverCounts.set(c.axes.driver, (driverCounts.get(c.axes.driver) ?? 0) + 1);
    escCounts.set(c.axes.escalation, (escCounts.get(c.axes.escalation) ?? 0) + 1);
  }

  const usedArenas = new Set<string>();
  const usedCosts = new Set<string>();
  const usedDrivers = new Set<string>();
  const usedEscs = new Set<string>();

  const out: SparkAxes[] = [];
  for (let i = 0; i < count; i++) {
    const arena = pickLeastUsed(ARENA_AXES, arenaCounts, usedArenas);
    const cost = pickLeastUsed(COST_AXES, costCounts, usedCosts);
    const driver = pickLeastUsed(DRIVER_AXES, driverCounts, usedDrivers);
    const escalation = pickLeastUsed(ESCALATION_AXES, escCounts, usedEscs);
    usedArenas.add(arena);
    usedCosts.add(cost);
    usedDrivers.add(driver);
    usedEscs.add(escalation);
    out.push({ arena, cost, driver, escalation });
  }
  return out;
}

export const SparkAuditIssueSchema = z.object({
  kind: z.enum([
    "logic_contradiction",
    "rule_self_break",
    "payoff_mismatch",
    "cliche_echo",
    "arc_dead_end",
  ]),
  severity: z.enum(["high", "medium", "low"]).default("medium"),
  evidence: z.string().min(1).max(240),
  fixHint: z.string().min(1).max(240),
});

export const SparkAuditSchema = z.object({
  score: z.number().int().min(1).max(10),
  verdict: z.enum(["pass", "warn", "fix"]),
  summary: z.string().min(1).max(240),
  issues: z.array(SparkAuditIssueSchema).max(6).default([]),
});

export type SparkAudit = z.infer<typeof SparkAuditSchema> & {
  auditorName: string;
  auditorModel: string;
  checkedAt: string;
};

export const SparkKernelSchema = z.object({
  index: z.number().int().min(0),
  title: z.string().min(1).max(40),
  coreFriction: z.string().min(1).max(240),
  realTexture: z.string().min(1).max(200),
  arcJump: z.string().min(1).max(200),
});

export const SparkKernelBatchSchema = z.object({
  kernels: z.array(SparkKernelSchema).min(1).max(8),
});

export const SparkItemSchema = z.object({
  title: z.string().min(1).max(40),
  hook: z.string().min(1).max(200),
  opening200: z.string().min(1).max(520),
  ch3Payoff: z.string().min(1).max(340),
  costAndLimit: z.string().min(1).max(260),
  longArcEngine: z.string().min(1).max(320).optional(),
  ch50DeathTrap: z.string().min(1).max(260),
  tags: z.array(z.string().min(1)).max(4).default([]),
});

export const SparkBatchSchema = z.object({
  sparks: z.array(SparkItemSchema).min(1).max(6),
});

export interface SparkThreeGates {
  early: string;
  mid: string;
  late: string;
}

export interface SparkCard extends z.infer<typeof SparkItemSchema> {
  id: string;
  blindLabel: string;
  providerId: string;
  providerName: string;
  modelName: string;
  seeds: SeedTriple;
  entryMode?: "emotion" | "character" | "refract" | "concept";
  sourceNote?: string;
  threeGates?: SparkThreeGates;
  axes?: SparkAxes;
  audit?: SparkAudit;
  createdAt: string;
  raceId: string;
  status: "active" | "liked" | "rejected";
  rejectNote?: string;
}

export interface SparkRaceResult {
  raceId: string;
  seeds: SeedTriple;
  cards: SparkCard[];
  errors: Array<{ providerName: string; error: string }>;
  blindMode: boolean;
}

export const LaunchPackSchema = z.object({
  title: z.string().min(1).max(40),
  genre: z.string().min(1).max(40),
  styleNotes: z.string().default(""),
  contract: z.object({
    hook: z.string().min(1),
    readerPromise: z.string().min(1),
    immediatePayoff: z.string().min(1),
    protagonistDesire: z.string().min(1),
    protagonistFlaw: z.string().min(1),
    antagonist: z.string().min(1),
    coreRules: z.array(z.string().min(1)).min(1).max(5),
    arcChange: z.string().default(""),
    taboos: z.array(z.string().min(1)).default([]),
  }),
  entities: z
    .array(
      z.object({
        kind: z.enum(["character", "location", "item", "rule", "faction"]),
        name: z.string().min(1).max(40),
        scope: z.string().default("global"),
        canonLevel: z.enum(["hard", "soft", "fog"]).default("soft"),
        publicBrief: z.string().min(1),
        secretNote: z.string().default(""),
        actingHint: z.string().default(""),
      }),
    )
    .min(2)
    .max(8),
  promises: z
    .array(
      z.object({
        kind: z.enum(["promise", "foreshadow"]),
        title: z.string().min(1),
        detail: z.string().default(""),
        heat: z.number().int().min(1).max(5).default(4),
        targetHint: z.string().default(""),
      }),
    )
    .min(1)
    .max(5),
  chapters: z
    .array(
      z.object({
        chapterNo: z.number().int().min(1),
        title: z.string().min(1).max(60),
        goal: z.string().min(1),
        conflict: z.string().min(1),
        turn: z.string().min(1),
        hook: z.string().min(1),
        beats: z.array(z.string().min(1)).min(2).max(5),
      }),
    )
    .min(3)
    .max(3),
  chapter1DraftOpening: z.string().min(1),
});

const DIVERGE_SYSTEM = `你是擅长寻找“真实世界摩擦感”的故事策展人。
你的任务是按指定结构坐标提出干脆、锋利、彼此彻底不同的两句话故事内核。
好内核来自具体的职业行规、人性利益冲突、反常事件与可滚雪球的大局——用平实自然的中文口语表达，标题直接写书名本身。`;

const EXPAND_SYSTEM = `你是追求阅读快感、因果严密、人物有血有肉的网文策划主编。
你的工作是把故事内核扩写成一张读者看完立刻想追更、且内部逻辑完全自洽的火花卡：
- hook：不超过 45 字的大白话一句话卖点，一眼看懂核心冲突与爽点/悬念；
- opening200：150–220 字的具体第一幕画面，动作、空间、载具与时间线前后严丝合缝，直接把人扔进一个让人好奇的现场；
- ch3Payoff：用主角的核心本事或特殊处境完成一次真实的利益/局面反转，让读者痛快拿到第一口回报；
- costAndLimit：严格贴合分配给该卡片的「代价维度」，只写 1 条直接卡住主角选择的具体代价，时间线与当下处境一致；
- longArcEngine：写清这本小说写到 50–100 章时，冲突、利益网与赌注如何从眼前的小麻烦一级级滚成大局；
- ch50DeathTrap：诚实指出长线推进时最容易变薄或跑偏的风险点。
全程使用自然流畅的中文，标题不加书名号。`;

const AUDIT_SYSTEM = `你是一位冷酷、较真、但不吹毛求疵的资深网文审稿编辑。你不讨好作者，只以事实和因果为准绳，核查这张故事火花卡的 5 类**真实硬伤**：
1. logic_contradiction（前后穿帮）：载具/空间/地点/身份/时间线/金额是否前后打架（例如前文十点半到后文九点五十、协议离婚与法院调解庭混用）？
2. rule_self_break（设定自打脸）：一句话卖点或核心规则有没有在开场或第 3 章里被自己违背？
3. payoff_mismatch（因果写反/爽点脱节）：收钱与赔钱方向有没有写反？第 3 章回报是不是和核心设定脱节？
4. cliche_echo（同质撞梗）：核心机制或代价是否和近两批已生成的火花卡高度雷同？
5. arc_dead_end（单元剧死胡同）：长线发动机是否真的能越滚越大，还是重复同一个小动作几章就见底？

收敛原则（非常重要）：
- 只列出**真正影响阅读或逻辑成立**的硬伤，最多 4 条，宁缺毋滥；
- 不要把常规类型元素、个人口味偏好或“还能写得更神”当成硬伤凑数；
- 如果核心逻辑自洽、卖点与第 3 章兑现一致、长线站得住，允许 \`issues\` 为空（或仅 1 条 low 级提醒）并给出 8–10 分。

评分标准（1–10）：
- 8–10（pass）：逻辑自洽、有真爽感、长线立得住，可直接开书；
- 6–7（warn）：底子好，有 1–2 处小瑕疵（作者顺手改几句即可开书）；
- 1–5（fix）：存在明显穿帮、自打脸或爽点脱节，建议修补。
每条 issue 必须引用卡片里的具体原句/细节作为 evidence，并给出可以直接照改的 fixHint。`;

function shuffleLabels(count: number): string[] {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: count }, (_, i) => `方案 ${letters[i] ?? i + 1}`);
}

export async function generateAiSeeds(
  provider: ModelProvider,
  input: {
    locked?: Partial<SeedTriple>;
    moodHint?: string;
    taste?: string;
  },
): Promise<SeedTriple> {
  const kept: string[] = [];
  if (input.locked?.role?.trim()) kept.push(`- 保留处境：${input.locked.role.trim()}`);
  if (input.locked?.rule?.trim()) kept.push(`- 保留异变/规则：${input.locked.rule.trim()}`);
  if (input.locked?.emotion?.trim()) kept.push(`- 保留情绪/爽感：${input.locked.emotion.trim()}`);

  const userPrompt = [
    "请构思 1 组扎根真实行业/人性摩擦、一眼就有画面感和利益张力的创作起点（每条 12–30 字自然大白话）：",
    kept.length > 0 ? `\n【已锁定，请原样保留并配出强反差】\n${kept.join("\n")}` : "",
    input.moodHint?.trim() ? `\n【用户偏好】${input.moodHint.trim()}` : "",
    input.taste?.trim() ? `\n【品味记忆】${input.taste.slice(0, 1200)}` : "",
    `\n返回 JSON：{"role":"具体身份与日常摩擦处境","rule":"一句话改写利益关系的异常或机会","emotion":"驱动主角行动的核心欲望与情绪体验"}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    DIVERGE_SYSTEM,
    userPrompt,
    AiSeedsSchema,
    { temperature: 1.0, maxTokens: 12288, timeoutMs: 120_000 },
  );
  return {
    role: input.locked?.role?.trim() || res.data.role.trim(),
    rule: input.locked?.rule?.trim() || res.data.rule.trim(),
    emotion: input.locked?.emotion?.trim() || res.data.emotion.trim(),
  };
}

export async function generateSparks(
  store: LibraryStore,
  providers: ModelProvider[],
  input: {
    seeds?: SeedTriple;
    realSlice?: string;
    mode?: "free" | "seeded";
    genre?: string;
    moodHint?: string;
    feedback?: string;
    useOrthogonalAxes?: boolean;
    countPerModel?: number;
  },
): Promise<SparkRaceResult> {
  const activeProviders = providers.filter((p) => isProviderConfigured(p));
  if (activeProviders.length === 0) {
    throw new Error(
      "还没有已配置 API Key 的模型。请先在「多模型与品味」里填写至少一家模型（例如 DeepSeek V4.1 Flash）。",
    );
  }

  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  const recentSummary = history
    .slice(0, 8)
    .map((c) => `- ${cleanTitle(c.title)}（代价：${c.costAndLimit.slice(0, 28)}）`)
    .join("\n");

  const taste = store.readTaste().slice(0, 2500);
  const raceId = randomUUID();
  const count = input.countPerModel ?? (activeProviders.length > 1 ? 2 : 4);
  const blindMode = activeProviders.length > 1;
  const s = input.seeds ?? { role: "", rule: "", emotion: "" };
  const hasAnySeed = Boolean(s.role.trim() || s.rule.trim() || s.emotion.trim());
  const useSeeds = (input.mode ?? (hasAnySeed ? "seeded" : "free")) === "seeded" && hasAnySeed;
  const realSlice = input.realSlice?.trim() ?? "";

  const seedSection = [
    realSlice ? `【用户投喂的真实世界碎片（请把它转译成戏剧冲突与真实行规感）】\n${realSlice}` : "",
    useSeeds
      ? [
          `【可选参考种子（作为灵感起点，每条仍须落在各自指定的戏剧坐标上）】`,
          s.role.trim() ? `- 处境/身份：${s.role.trim()}` : "",
          s.rule.trim() ? `- 异变/机会：${s.rule.trim()}` : "",
          s.emotion.trim() ? `- 情绪/欲望：${s.emotion.trim()}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "",
    input.genre?.trim()
      ? `【硬性题材锁定】所有候选故事都必须严格属于：${input.genre.trim()}（不要跑偏到其它题材，尤其不要退化成枯燥写实办事/职场琐事！）`
      : "",
    input.moodHint?.trim() ? `【读者偏好提示】${input.moodHint.trim()}` : "",
    input.feedback?.trim() ? `【上轮修改意见】${input.feedback.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const settled = await Promise.allSettled(
    activeProviders.map(async (provider) => {
      // Orthogonal structural axes are now OPT-IN (default false) so creativity breathes freely!
      const axesList = input.useOrthogonalAxes ? assignSparkAxes(count, history) : [];
      const axisLines =
        axesList.length > 0
          ? axesList
              .map(
                (ax, i) =>
                  `[${i}] 世界舞台：${ax.arena} ｜ 主角驱动：${ax.driver} ｜ 核心代价轴：${ax.cost} ｜ 长线升级轴：${ax.escalation}`,
              )
              .join("\n")
          : "";

      // STAGE 1: Lightweight divergence into concrete 2-line story kernels
      const stage1Prompt = [
        axesList.length > 0
          ? `请按下方 ${count} 组彼此正交的戏剧坐标，各自构思 1 个**两句话就能讲清摩擦感与利益算计**的原创长篇故事内核：`
          : `请自由联想出 ${count} 个**风格/时代/核心驱动彼此拉开差距、两句话就能让人想追看**的原创长篇故事内核：`,
        axisLines,
        seedSection ? `\n${seedSection}` : "",
        recentSummary
          ? `\n【近两批已写过的方向（本次请换全新的母题与代价体验）】\n${recentSummary}`
          : "",
        `\n返回 JSON：{"kernels": [ ...${count} 条 ]}`,
        `每条包含：index(0到${count - 1}), title(书名不带《》), coreFriction(两句话讲清主角被卡在什么利益/危机里、怎么破局), realTexture(一条真实接地气的行业细节/日常规矩/人情逻辑), arcJump(如何从眼前的小事一路滚成牵动多方的大局)。`,
      ]
        .filter(Boolean)
        .join("\n");

      const stage1 = await callStructured(
        provider,
        DIVERGE_SYSTEM,
        stage1Prompt,
        SparkKernelBatchSchema,
        { temperature: Math.min(1.05, (provider.temperature ?? 0.98) + 0.05), maxTokens: 12288, timeoutMs: 120_000 },
      );

      // STAGE 2: Expand each kernel with strict internal consistency & long-arc engine
      const kernelLines = stage1.data.kernels
        .slice(0, count)
        .map((k, i) => {
          const ax = axesList[k.index] ?? axesList[i];
          return [
            `### 内核 ${i + 1}：${cleanTitle(k.title)}`,
            ax ? `- 坐标：${ax.arena} / ${ax.driver} / 代价=${ax.cost} / 长线=${ax.escalation}` : "",
            `- 核心摩擦：${k.coreFriction}`,
            `- 现实质感：${k.realTexture}`,
            `- 升级跨度：${k.arcJump}`,
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n");

      const stage2Prompt = [
        `请将以下 ${Math.min(count, stage1.data.kernels.length)} 个故事内核逐一扩写为逻辑严密、读起来上头的完整火花卡。`,
        `注意逐条自查：载体/场景/时间线前后统一；收赔与因果方向准确；第 3 章爽点紧扣核心机制并真正兑现利益或地位反转；代价严格贴合各自指定的「代价轴」；写清 longArcEngine。`,
        `\n${kernelLines}`,
        `\n【读者品味记忆（taste.md）】\n${taste}`,
        `\n返回 JSON：{"sparks": [ ...与内核数量一致 ]}`,
        `每条包含字段：title(不带《》), hook(≤45字大白话), opening200(150-220字具体现场画面), ch3Payoff(第3章实质爽点), costAndLimit(1条贴合代价轴的具体硬代价), longArcEngine(50-100章如何越滚越大), ch50DeathTrap(诚实指出长线风险), tags(2-3个短标签数组)。`,
      ].join("\n");

      const stage2 = await callStructured(
        provider,
        EXPAND_SYSTEM,
        stage2Prompt,
        SparkBatchSchema,
        { temperature: provider.temperature ?? 0.85, maxTokens: 12288, timeoutMs: 120_000 },
      );

      return { provider, stage2, axesList };
    }),
  );

  const cards: SparkCard[] = [];
  const errors: Array<{ providerName: string; error: string }> = [];

  for (const outcome of settled) {
    if (outcome.status === "fulfilled") {
      const { provider, stage2, axesList } = outcome.value;
      stage2.data.sparks.forEach((item, idx) => {
        const ax = axesList[idx];
        cards.push({
          ...item,
          title: cleanTitle(item.title),
          tags: item.tags ?? [],
          id: randomUUID(),
          blindLabel: "",
          providerId: provider.id,
          providerName: stage2.providerName,
          modelName: stage2.model,
          seeds: useSeeds ? s : { role: "", rule: "", emotion: "" },
          ...(ax ? { axes: ax } : {}),
          createdAt: new Date().toISOString(),
          raceId,
          status: "active",
        });
      });
    } else {
      errors.push({
        providerName: "模型调用",
        error: (outcome.reason as Error)?.message ?? String(outcome.reason),
      });
    }
  }

  if (cards.length === 0) {
    throw new Error(errors.map((e) => e.error).join("；") || "所有模型都未能生成火花卡");
  }

  if (blindMode) {
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = cards[i]!;
      cards[i] = cards[j]!;
      cards[j] = tmp;
    }
  }
  const labels = shuffleLabels(cards.length);
  cards.forEach((card, idx) => {
    card.blindLabel = labels[idx] ?? `方案 ${idx + 1}`;
  });

  store.writeJsonFile(store.sparksPath, [...cards, ...history].slice(0, 60));

  return {
    raceId,
    seeds: useSeeds ? s : { role: "", rule: "", emotion: "" },
    cards,
    errors,
    blindMode,
  };
}

export async function auditSparkCard(
  store: LibraryStore,
  provider: ModelProvider,
  card: SparkCard,
  peerCards: SparkCard[] = [],
): Promise<SparkAudit> {
  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  const others = (peerCards.length > 0 ? peerCards : history)
    .filter((c) => c.id !== card.id)
    .slice(0, 8);
  const peerDigest = others
    .map((c) => `- 《${cleanTitle(c.title)}》｜卖点：${c.hook}｜代价：${c.costAndLimit}`)
    .join("\n");

  const userPrompt = [
    `请逐字审计以下网文火花卡：`,
    `【书名】${cleanTitle(card.title)}`,
    card.axes
      ? `【分配坐标】舞台=${card.axes.arena}｜驱动=${card.axes.driver}｜代价=${card.axes.cost}｜长线=${card.axes.escalation}`
      : "",
    `【一句话卖点】${card.hook}`,
    `【开场第一幕】${card.opening200}`,
    `【第 3 章爽点】${card.ch3Payoff}`,
    `【核心代价】${card.costAndLimit}`,
    card.longArcEngine ? `【长线升级发动机】${card.longArcEngine}` : `【长线升级发动机】（未填写）`,
    card.threeGates
      ? `【三段门检验】初期：${card.threeGates.early}｜中期：${card.threeGates.mid}｜后期：${card.threeGates.late}`
      : "",
    `【自报 50 章风险】${card.ch50DeathTrap}`,
    peerDigest ? `\n【同批或近期其他卡片（用于核查 cliche_echo 撞梗）】\n${peerDigest}` : "",
    `\n返回严格 JSON：{"score": 1-10整数, "verdict": "pass|warn|fix", "summary": "一句直白总评", "issues": [{"kind": "logic_contradiction|rule_self_break|payoff_mismatch|cliche_echo|arc_dead_end", "severity": "high|medium|low", "evidence": "引用卡片原话/冲突细节", "fixHint": "具体改法"}]}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    AUDIT_SYSTEM,
    userPrompt,
    SparkAuditSchema,
    { temperature: 0.2, maxTokens: 12288, timeoutMs: 120_000 },
  );

  const audit: SparkAudit = {
    ...res.data,
    issues: (res.data.issues ?? []).map((it) => ({
      ...it,
      severity: it.severity ?? "medium",
    })),
    auditorName: res.providerName,
    auditorModel: res.model,
    checkedAt: new Date().toISOString(),
  };

  // Persist audit result back onto the card in sparks.json
  const updated = history.map((c) => (c.id === card.id ? { ...c, audit } : c));
  store.writeJsonFile(store.sparksPath, updated);

  return audit;
}

const RepairSparkSchema = z.object({
  sparks: z
    .array(
      SparkItemSchema.extend({
        threeGates: z
          .object({
            early: z.string().min(1),
            mid: z.string().min(1),
            late: z.string().min(1),
          })
          .optional(),
      }),
    )
    .min(1),
});

export async function repairSparkCard(
  store: LibraryStore,
  provider: ModelProvider,
  card: SparkCard,
  userNote?: string,
): Promise<SparkCard> {
  const issueLines = (card.audit?.issues ?? [])
    .map(
      (it, i) =>
        `${i + 1}. [${it.kind}/${it.severity}] 问题：${it.evidence}\n   建议改法：${it.fixHint}`,
    )
    .join("\n");

  const userPrompt = [
    `请对下面这张网文火花卡做**精准手术修补**：保住它最抓人的灵气和气氛，只修复审稿指出的硬伤和导演意见。`,
    `务必全卡核对一次：时间戳严格递增、程序/身份/权限一致、算账数字严丝合缝，且不要留下与修改矛盾的旧表述（尤其要同步更新 threeGates 三段门）。`,
    `\n【原卡片】`,
    `- 书名：${cleanTitle(card.title)}`,
    card.axes
      ? `- 坐标：舞台=${card.axes.arena}｜驱动=${card.axes.driver}｜代价=${card.axes.cost}｜长线=${card.axes.escalation}`
      : "",
    `- 一句话卖点：${card.hook}`,
    `- 开场第一幕：${card.opening200}`,
    `- 第 3 章爽点：${card.ch3Payoff}`,
    `- 核心代价：${card.costAndLimit}`,
    `- 长线升级发动机：${card.longArcEngine ?? "（待补全）"}`,
    card.threeGates
      ? `- 三段门检验：\n  - 初期：${card.threeGates.early}\n  - 中期：${card.threeGates.mid}\n  - 后期：${card.threeGates.late}`
      : "",
    `- 50 章风险：${card.ch50DeathTrap}`,
    issueLines ? `\n【审稿挑出的具体问题（必须逐条修干净）】\n${issueLines}` : "",
    userNote?.trim() ? `\n【导演额外要求】${userNote.trim()}` : "",
    `\n返回严格 JSON：{"sparks": [1条修补后的完整卡片]}，字段：title(不带《》), hook, opening200, ch3Payoff, costAndLimit, longArcEngine, threeGates(含 early/mid/late，必须与修改后设定一致), ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    EXPAND_SYSTEM,
    userPrompt,
    RepairSparkSchema,
    { temperature: 0.55, maxTokens: 12288, timeoutMs: 120_000 },
  );

  const raw = res.data.sparks[0];
  if (!raw) throw new Error("修补结果为空");

  const patched: SparkCard = {
    ...card,
    title: cleanTitle(raw.title),
    hook: raw.hook,
    opening200: raw.opening200,
    ch3Payoff: raw.ch3Payoff,
    costAndLimit: raw.costAndLimit,
    longArcEngine: raw.longArcEngine ?? card.longArcEngine ?? "",
    ch50DeathTrap: raw.ch50DeathTrap,
    tags: raw.tags ?? card.tags,
    providerId: provider.id,
    providerName: res.providerName,
    modelName: res.model,
  };
  if (raw.threeGates) {
    patched.threeGates = raw.threeGates;
  } else if (card.threeGates) {
    patched.threeGates = card.threeGates;
  }
  delete patched.audit;

  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  const updated = history.map((c) => (c.id === card.id ? patched : c));
  store.writeJsonFile(store.sparksPath, updated);

  return patched;
}

export async function mixSparks(
  store: LibraryStore,
  provider: ModelProvider,
  cardA: SparkCard,
  cardB: SparkCard,
  note?: string,
): Promise<SparkRaceResult> {
  const taste = store.readTaste().slice(0, 2000);
  const raceId = randomUUID();
  const userPrompt = [
    `请把以下两张故事火花卡最抓人的冲突与机制融合成 2 个全新、逻辑严密、有真实长线升级发动机的网文火花卡：`,
    `\n【火花 A】${cleanTitle(cardA.title)}\n- 一句话卖点：${cardA.hook}\n- 核心代价：${cardA.costAndLimit}\n- 第3章爽点：${cardA.ch3Payoff}`,
    `\n【火花 B】${cleanTitle(cardB.title)}\n- 一句话卖点：${cardB.hook}\n- 核心代价：${cardB.costAndLimit}\n- 第3章爽点：${cardB.ch3Payoff}`,
    note?.trim() ? `\n【导演混搭指令】${note.trim()}` : "",
    `\n【读者品味记忆】\n${taste}`,
    `\n返回 JSON：{"sparks": [2条]}，字段同：title(不带《》), hook(≤45字大白话), opening200, ch3Payoff, costAndLimit, longArcEngine, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    EXPAND_SYSTEM,
    userPrompt,
    SparkBatchSchema,
    { temperature: 0.88, maxTokens: 12288, timeoutMs: 120_000 },
  );

  const mergedSeeds: SeedTriple = {
    role: cardA.seeds.role,
    rule: cardB.seeds.rule,
    emotion: cardA.seeds.emotion,
  };
  const labels = shuffleLabels(res.data.sparks.length);
  const cards: SparkCard[] = res.data.sparks.map((item, idx) => ({
    ...item,
    title: cleanTitle(item.title),
    tags: item.tags ?? [],
    id: randomUUID(),
    blindLabel: `混搭 ${labels[idx] ?? idx + 1}`,
    providerId: provider.id,
    providerName: res.providerName,
    modelName: res.model,
    seeds: mergedSeeds,
    createdAt: new Date().toISOString(),
    raceId,
    status: "active",
  }));

  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  store.writeJsonFile(store.sparksPath, [...cards, ...history].slice(0, 60));

  return { raceId, seeds: mergedSeeds, cards, errors: [], blindMode: false };
}

export function saveLaunchPackToStore(
  store: LibraryStore,
  rawPack: unknown,
  spark?: SparkCard,
): BookDetail {
  const pack = LaunchPackSchema.parse(rawPack);
  const cleanBookTitle = cleanTitle(pack.title);
  const book = store.createBook({
    title: cleanBookTitle,
    genre: pack.genre,
    styleNotes: pack.styleNotes ?? "",
  });

  store.upsertContract(book.slug, {
    ...pack.contract,
    arcChange: pack.contract.arcChange ?? "",
    taboos: pack.contract.taboos ?? [],
  });

  for (const ent of pack.entities) {
    store.upsertEntity(book.slug, {
      kind: ent.kind,
      name: ent.name,
      scope: ent.scope ?? "global",
      canonLevel: ent.canonLevel ?? "soft",
      publicBrief: ent.publicBrief,
      secretNote: ent.secretNote ?? "",
      actingHint: ent.actingHint ?? "",
      firstChapterNo: 1,
    });
  }

  for (const pr of pack.promises) {
    store.addPromise(book.slug, {
      kind: pr.kind,
      visibility: pr.kind === "foreshadow" ? "author_only" : "reader",
      title: pr.title,
      detail: pr.detail ?? "",
      heat: pr.heat ?? 4,
      originChapterNo: 1,
      lastChapterNo: 1,
      targetHint: pr.targetHint ?? "",
    });
  }

  for (const chPlan of pack.chapters) {
    store.upsertPlan(book.slug, {
      scope: "chapter",
      refKey: `ch-${chPlan.chapterNo}`,
      volumeNo: 1,
      chapterNo: chPlan.chapterNo,
      title: chPlan.title,
      goal: chPlan.goal,
      conflict: chPlan.conflict,
      turn: chPlan.turn,
      hook: chPlan.hook,
      beats: chPlan.beats,
      status: "active",
    });
  }

  const ch1 = pack.chapters[0];
  store.createChapter(book.slug, {
    volumeNo: 1,
    volumeTitle: "第一卷",
    chapterNo: 1,
    title: ch1?.title ?? "开局",
    content: pack.chapter1DraftOpening,
    status: "draft",
  });

  if (spark) {
    const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
    const updated = history.map((c) =>
      c.id === spark.id ? { ...c, status: "liked" as const } : c,
    );
    store.writeJsonFile(store.sparksPath, updated);
    store.appendTaste("like", `立项选题：《${pack.title}》—— ${spark.hook}`);
  }

  const detail = store.getBookDetail(book.slug);
  if (!detail) throw new Error("Failed to load newly created book");
  return detail;
}

export async function createBookFromSpark(
  store: LibraryStore,
  provider: ModelProvider,
  spark: SparkCard,
  directorNote?: string,
): Promise<BookDetail> {
  const taste = store.readTaste().slice(0, 2000);
  const userPrompt = [
    `导演选中了以下故事火花，请一次性起草一份「能直接开写第一章」的最小开书包（绝不堆砌百科设定）：`,
    `- 暂定书名：${spark.title}`,
    `- 核心反差：${spark.hook}`,
    `- 开场第一幕参考：${spark.opening200}`,
    `- 第3章首次小爽点：${spark.ch3Payoff}`,
    `- 代价与限制：${spark.costAndLimit}`,
    spark.longArcEngine ? `- 长线升级发动机：${spark.longArcEngine}` : "",
    spark.threeGates
      ? `- 三段门规划：初期（${spark.threeGates.early}）→ 中期（${spark.threeGates.mid}）→ 后期（${spark.threeGates.late}）`
      : "",
    `- 50章防崩提醒：${spark.ch50DeathTrap}`,
    directorNote?.trim() ? `\n【导演修改意见】${directorNote.trim()}` : "",
    `\n【导演品味记忆】\n${taste}`,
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
          kind: "character|location|item|rule|faction",
          name: "名字",
          scope: "global 或局部地名",
          canonLevel: "hard|soft|fog",
          publicBrief: "外人可见简述",
          secretNote: "隐藏真相（可空）",
          actingHint: "表演提示不漏秘密（可空）",
        },
      ],
      promises: [
        {
          kind: "promise|foreshadow",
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
      chapter1DraftOpening: "基于开场第一幕扩写约 350-500 字可直接接着写的第一章开头（去AI味、重感官动作）",
    }),
    `要求：entities 4-6 个（主角、首位对手、1个起始地点、1-2条局部/硬规则，至少留 1 个 fog 留白悬念）；promises 2-3 条（至少1条明线 promise、1条暗线 foreshadow）；chapters 恰好前 3 章。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    "你是顶级长篇网文策划总编。所有人物必须有真实利益动机，绝不脸谱化；设定保持极简、局部优先、留有后期反转的战争迷雾；文字去AI腔，干脆利落。",
    userPrompt,
    LaunchPackSchema,
    { temperature: 0.75, maxTokens: 16384, timeoutMs: 150_000 },
  );

  return saveLaunchPackToStore(store, res.data, spark);
}
