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
- 「opening200」必须是一段**具体、有画面、带动作与冲突的开场第一幕**（不是故事简介！）
- 「ch3Payoff」必须写清主角怎么靠机制/算计/信息差赚到第一口甜头，不能靠对手降智
- 「costAndLimit」必须真会卡住主角、制造后续两难
- 「ch50DeathTrap」必须像毒舌同行一样诚实指出这个脑洞写到 50 章最容易死在哪里`;

function shuffleLabels(count: number): string[] {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: count }, (_, i) => `方案 ${letters[i] ?? i + 1}`);
}

export async function generateSparks(
  store: LibraryStore,
  providers: ModelProvider[],
  input: {
    seeds: SeedTriple;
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

  const userPrompt = [
    `请严格基于以下 3 枚硬种子碰撞出 ${count} 个**彼此风格/世界观明显不同**的原创长篇网文故事火花：`,
    `- 处境/身份种子：${input.seeds.role}`,
    `- 限制/机制种子：${input.seeds.rule}`,
    `- 情绪/破局种子：${input.seeds.emotion}`,
    input.moodHint?.trim() ? `\n【读者额外口味提示】${input.moodHint.trim()}` : "",
    input.feedback?.trim() ? `\n【上轮吐槽/重摇要求】${input.feedback.trim()}` : "",
    `\n【读者长期品味记忆（taste.md）】\n${taste}`,
    `\n请返回 JSON 对象：{"sparks": [ ...${count} 条 ]}`,
    `每条包含字段：title(抓人书名), hook(核心反差一句话), opening200(约150-220字具体开场第一幕), ch3Payoff(第3章首次小爽点), costAndLimit(硬限制与代价), ch50DeathTrap(50章最易崩/写水风险), tags(2-3个短标签数组)。`,
  ]
    .filter(Boolean)
    .join("\n");

  const settled = await Promise.allSettled(
    activeProviders.map(async (provider) => {
      const res = await callStructured(
        provider,
        ANTI_CLICHE_RULES,
        userPrompt,
        SparkBatchSchema,
        { temperature: provider.temperature ?? 0.95, maxTokens: 8192, timeoutMs: 120_000 },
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
          tags: item.tags ?? [],
          id: randomUUID(),
          blindLabel: "",
          providerId: provider.id,
          providerName: res.providerName,
          modelName: res.model,
          seeds: input.seeds,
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

  return { raceId, seeds: input.seeds, cards, errors, blindMode };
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
    `请把以下两张故事火花卡的**最有趣反差与机制**熔炼成 2 个全新、逻辑自洽（而不是生硬拼贴）的长篇网文故事火花：`,
    `\n【火花 A】${cardA.title}\n- 核心反差：${cardA.hook}\n- 代价限制：${cardA.costAndLimit}\n- 第3章爽点：${cardA.ch3Payoff}`,
    `\n【火花 B】${cardB.title}\n- 核心反差：${cardB.hook}\n- 代价限制：${cardB.costAndLimit}\n- 第3章爽点：${cardB.ch3Payoff}`,
    note?.trim() ? `\n【导演混搭指令】${note.trim()}` : "",
    `\n【读者品味记忆】\n${taste}`,
    `\n返回 JSON：{"sparks": [2条]}，字段同：title, hook, opening200, ch3Payoff, costAndLimit, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    ANTI_CLICHE_RULES,
    userPrompt,
    SparkBatchSchema,
    { temperature: 0.9, maxTokens: 8192, timeoutMs: 120_000 },
  );

  const mergedSeeds: SeedTriple = {
    role: cardA.seeds.role,
    rule: cardB.seeds.rule,
    emotion: cardA.seeds.emotion,
  };
  const labels = shuffleLabels(res.data.sparks.length);
  const cards: SparkCard[] = res.data.sparks.map((item, idx) => ({
    ...item,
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
  const book = store.createBook({
    title: pack.title,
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
