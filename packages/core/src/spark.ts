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

export const SparkItemSchema = z.object({
  title: z.string().min(1).max(40),
  hook: z.string().min(1).max(200),
  opening200: z.string().min(1).max(500),
  ch3Payoff: z.string().min(1).max(300),
  costAndLimit: z.string().min(1).max(260),
  ch50DeathTrap: z.string().min(1).max(260),
  tags: z.array(z.string().min(1)).max(4).default([]),
});

export const SparkBatchSchema = z.object({
  sparks: z.array(SparkItemSchema).min(1).max(6),
});

export interface SparkCard extends z.infer<typeof SparkItemSchema> {
  id: string;
  blindLabel: string;
  providerId: string;
  providerName: string;
  modelName: string;
  seeds: SeedTriple;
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

const STORY_FIRST_SYSTEM = `你是一位眼光极其挑剔、只认“让人停不下来想翻下一页”的网文总编。
你最讨厌两种废稿：一种是老掉牙的流水线爽文，另一种是听起来很高级、其实像桌游说明书和财务报告的“伪反套路”。

【硬性禁区】
1. 禁烂俗套路：叮！系统绑定/签到无敌/属性加点、退婚流/三年之期、戒指老爷爷、末日搬空超市、万物血条提示框、营销号腔（“震惊！”“这一刻所有人都愣住了”“命运齿轮”）。
2. 禁廉价打脸开场：严禁“啪！砸本子/甩契约 → 满堂哄笑 → 主角笑眯眯递茶赔笑 → 反派嫌弃 → 主角心里暗爽”这种微短剧模板！
3. 禁说明书与黑话：严禁金融/审计/法律/桌游黑话（资包、授信、合约、底价、损益、封泥编号、裂隙方位、冷却期、触发条件、不叠加、锁死通道）。全部用鲜活大白话讲人话！
4. 禁中夹英：正文与字段里不要无故混入任何英文单词（如 “I 低头”）。
5. 禁自带书名号：title 字段只写书名本身，不要加《》。

【好故事火花的唯一标准】
- hook（一句话卖点）：不超过 45 个字，小学生一眼就懂——到底爽在哪、离谱在哪、或者吓人在哪。不要写一堆前置条件！
- opening200（开场第一幕）：150–220 字的具体画面，直接抛一个让人心里一紧的异常、危机或两难选择，让人忍不住问“接下来怎么办？”。禁止写成故事梗概！
- ch3Payoff（第 3 章爽点）：写清主角怎么靠狠劲、脑子或真实代价捞到第一口甜头，对手不能是傻子。
- costAndLimit（核心代价）：只写 **1 条最扎心、一眼能懂的代价**，绝不叠 5 条补丁规则！
- ch50DeathTrap（50 章防崩提醒）：像真同行一样大白话点出写长了最容易无聊或崩掉的地方。`;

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
    "请为网文创作现造 1 组新鲜、接地气、**一眼就有画面和欲望**的灵感种子（每条 12–30 字大白话，严禁金融/审计/桌游黑话，严禁宗门做假账/修炉/太平间这类老梗）：",
    kept.length > 0 ? `\n【已锁定，请尽量与之反差搭配并原样保留】\n${kept.join("\n")}` : "",
    input.moodHint?.trim() ? `\n【用户偏好】${input.moodHint.trim()}` : "",
    input.taste?.trim() ? `\n【品味记忆】${input.taste.slice(0, 1200)}` : "",
    `\n返回 JSON：{"role":"具体处境或身份","rule":"一句话反常条件/金手指代价（要直白）","emotion":"这书最让人上头的情绪体验"}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    "你是脑洞奇大、反感套路和黑话的网文策划。只讲人话，追求具体画面感和真实欲望。",
    userPrompt,
    AiSeedsSchema,
    { temperature: 1.0, maxTokens: 4096, timeoutMs: 90_000 },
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
    mode?: "free" | "seeded";
    moodHint?: string;
    feedback?: string;
    countPerModel?: number;
  },
): Promise<SparkRaceResult> {
  const activeProviders = providers.filter((p) => isProviderConfigured(p));
  if (activeProviders.length === 0) {
    throw new Error(
      "还没有已配置 API Key 的模型。请先在「多模型与品味」里填写至少一家模型（例如 DeepSeek V4.1 Flash）。",
    );
  }

  const taste = store.readTaste().slice(0, 2500);
  const raceId = randomUUID();
  const count = input.countPerModel ?? (activeProviders.length > 1 ? 2 : 4);
  const blindMode = activeProviders.length > 1;
  const s = input.seeds ?? { role: "", rule: "", emotion: "" };
  const hasAnySeed = Boolean(s.role.trim() || s.rule.trim() || s.emotion.trim());
  const useSeeds = (input.mode ?? (hasAnySeed ? "seeded" : "free")) === "seeded" && hasAnySeed;

  const diversityDirective =
    count >= 4
      ? `【强制真差异化】这 ${count} 个火花必须**彻底是 ${count} 本完全不同的书**，严禁换皮复读！至少覆盖不同题材与开局氛围（例如：① 现代都市/现实异变 ② 悬疑惊悚/诡异事件 ③ 奇幻/仙侠/古风江湖 ④ 轻喜脑洞/末世废土或科幻）。职业、场景、第一幕动作、主角性格必须完全不重合！`
      : `【强制真差异化】这 ${count} 个火花必须是**世界观、职业、开局危机完全不同**的故事，严禁把同一个点子改个名字写两遍！`;

  const seedSection = useSeeds
    ? [
        `【参考种子（请从中抓取灵感，但每张卡必须走出不同题材与完全不同的开局危机，严禁所有卡变成同一个职业/同一种开场！）】`,
        s.role.trim() ? `- 处境/身份：${s.role.trim()}` : "",
        s.rule.trim() ? `- 异变/限制：${s.rule.trim()}` : "",
        s.emotion.trim() ? `- 情绪/破局：${s.emotion.trim()}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : `【自由盲摇模式】完全不受固定种子束缚！请自由挑选你认为**当下最抓人、最让人上头**的题材与切入点，直接给出最能打动真实网文读者的点子。`;

  const userPrompt = [
    `请一次性构思 ${count} 个让人看完开场第一幕就想追更的原创长篇网文火花。`,
    diversityDirective,
    seedSection,
    input.moodHint?.trim() ? `\n【读者额外口味提示】${input.moodHint.trim()}` : "",
    input.feedback?.trim() ? `\n【上轮吐槽/重摇要求】${input.feedback.trim()}` : "",
    `\n【读者长期品味记忆（taste.md）】\n${taste}`,
    `\n请返回 JSON 对象：{"sparks": [ ...${count} 条 ]}`,
    `每条包含字段：title(书名，不带《》), hook(≤45字大白话一句话卖点), opening200(150-220字具体危机/悬念第一幕，禁递茶哄笑套路), ch3Payoff(第3章爽点，讲人话), costAndLimit(只写1条最扎心的硬代价), ch50DeathTrap(50章最容易无聊或崩盘的点), tags(2-3个短标签数组)。`,
  ]
    .filter(Boolean)
    .join("\n");

  const settled = await Promise.allSettled(
    activeProviders.map(async (provider) => {
      const res = await callStructured(
        provider,
        STORY_FIRST_SYSTEM,
        userPrompt,
        SparkBatchSchema,
        { temperature: provider.temperature ?? 0.98, maxTokens: 8192, timeoutMs: 120_000 },
      );
      return { provider, res };
    }),
  );

  const cards: SparkCard[] = [];
  const errors: Array<{ providerName: string; error: string }> = [];

  for (const outcome of settled) {
    if (outcome.status === "fulfilled") {
      const { provider, res } = outcome.value;
      for (const item of res.data.sparks) {
        cards.push({
          ...item,
          title: cleanTitle(item.title),
          tags: item.tags ?? [],
          id: randomUUID(),
          blindLabel: "",
          providerId: provider.id,
          providerName: res.providerName,
          modelName: res.model,
          seeds: useSeeds ? s : { role: "", rule: "", emotion: "" },
          createdAt: new Date().toISOString(),
          raceId,
          status: "active",
        });
      }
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

  // Shuffle order in blind race mode so the user judges purely on story quality!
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

  // Persist into local sparks history (pre-book workspace)
  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  store.writeJsonFile(store.sparksPath, [...cards, ...history].slice(0, 60));

  return {
    raceId,
    seeds: useSeeds ? s : { role: "", rule: "", emotion: "" },
    cards,
    errors,
    blindMode,
  };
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
    `请把以下两张故事火花卡的**最抓人元素**融合成 2 个全新、逻辑自洽、讲人话的长篇网文故事火花（严禁生硬拼贴、严禁金融/桌游黑话、严禁自带《》）：`,
    `\n【火花 A】${cleanTitle(cardA.title)}\n- 一句话卖点：${cardA.hook}\n- 核心代价：${cardA.costAndLimit}\n- 第3章爽点：${cardA.ch3Payoff}`,
    `\n【火花 B】${cleanTitle(cardB.title)}\n- 一句话卖点：${cardB.hook}\n- 核心代价：${cardB.costAndLimit}\n- 第3章爽点：${cardB.ch3Payoff}`,
    note?.trim() ? `\n【导演混搭指令】${note.trim()}` : "",
    `\n【读者品味记忆】\n${taste}`,
    `\n返回 JSON：{"sparks": [2条]}，字段同：title(不带《》), hook(≤45字大白话), opening200(具体危机第一幕), ch3Payoff, costAndLimit(1条硬代价), ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    STORY_FIRST_SYSTEM,
    userPrompt,
    SparkBatchSchema,
    { temperature: 0.92, maxTokens: 8192, timeoutMs: 120_000 },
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
    { temperature: 0.75, maxTokens: 10240, timeoutMs: 120_000 },
  );

  return saveLaunchPackToStore(store, res.data, spark);
}
