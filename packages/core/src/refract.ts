import { InputError } from "./errors.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";
import {
  SparkBatchSchema,
  assignSparkAxes,
  cleanTitle,
  type SparkAxes,
  type SparkCard,
} from "./spark.js";
import type { LibraryStore } from "./storage.js";

// ---------------------------------------------------------------------------
// 4 True Entry Doors for Long-Form Web Novels
// (Respects that great novels rarely start with a weird tabletop brainhole!)
// ---------------------------------------------------------------------------

export const ENTRY_MODES = ["emotion", "character", "refract", "concept"] as const;
export type EntryMode = (typeof ENTRY_MODES)[number];

export interface EntryModeMeta {
  key: EntryMode;
  label: string;
  tagline: string;
  placeholder: string;
  starterChips: string[];
}

export const ENTRY_MODE_META: Record<EntryMode, EntryModeMeta> = {
  emotion: {
    key: "emotion",
    label: "情绪底盘",
    tagline: "经典耐写主线 + 一个新鲜切口（最适合百万字长篇）",
    placeholder: "写下你现在最想读的那口感觉，比如：表面稳如老狗、暗地里把大人物算计到骨头里；或：一直被压着的小人物终于翻身护短……",
    starterChips: [
      "底层小人物靠信息差一步步撬动大势力",
      "稳健发育、不惹事但谁碰底线就掀桌",
      "表面废柴/不起眼，私下里攥着全城命脉",
      "两个聪明人互相试探又被迫背靠背",
    ],
  },
  character: {
    key: "character",
    label: "人物与关系",
    tagline: "先立一个带劲的人，或一对撕扯不断的关系",
    placeholder: "写一个让你觉得有意思的人物性格、毛病或关系状态，比如：抠门到极点却愿意为陌生孩子砸锅卖铁的老油条；或：一对各怀鬼胎的师徒……",
    starterChips: [
      "嘴上最怂最怕死，关键时刻偏偏不肯退一步",
      "心狠手辣但极度护短的野心家",
      "曾经是死对头，如今被迫绑在同一条船上",
      "装高人装到停不下来、其实天天怕露馅",
    ],
  },
  refract: {
    key: "refract",
    label: "碎片二跳联想",
    tagline: "去字面抽味道 → 物理隔离原词 → 跳进完全陌生的世界",
    placeholder: "丢进来任何一句真实碎片：离谱新闻、冷门行规、吵架场面、职场见闻、甚至一句让你不舒服的话……",
    starterChips: [
      "老小区业委会换届审计，结果查出全员装傻共用三枚假公章",
      "二手车商调表行规：买主其实都知道有假，大家都在演一场体面的戏",
      "家族群里平时最穷的亲戚，突然替全族垫付了最尴尬的一笔债",
      "店长天天画大饼，但真正撑住整家店的保洁阿姨准备月底走人",
    ],
  },
  concept: {
    key: "concept",
    label: "概念验货",
    tagline: "确实想玩大设定时，先过「三段门 / 50 章寿命测试」",
    placeholder: "写一个你想试的大设定或反常识假设（不用很完整），比如：人死后没结清的恩怨会变成实物被拍卖；或：灵气只能靠做亏心事攒出来……",
    starterChips: [
      "人人都在争长生，只有主角在偷偷做“让人安稳死去”的买卖",
      "越是真话越没人信，但只要写进契约里就会被世界强制兑现",
      "整座城每到月底都会悄悄删掉一个不起眼的旧职业",
      "主角能看见别人最不敢赌的那一步，但每次看穿都要押上自己一件东西",
    ],
  },
};

// ---------------------------------------------------------------------------
// Step 1 (Refract Mode Only): Physical Token Stripping ("去字面蒸馏")
// ---------------------------------------------------------------------------

export const DistilledTensionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(30),
  essence: z.string().min(1).max(160),
  humanStake: z.string().min(1).max(120),
});

export const DistillResultSchema = z.object({
  strippedNouns: z.array(z.string().min(1)).min(1).max(16),
  tensions: z.array(DistilledTensionSchema).min(2).max(4),
});

export type DistilledTension = z.infer<typeof DistilledTensionSchema>;
export interface DistillResult {
  strippedNouns: string[];
  tensions: DistilledTension[];
  leakedTokens: Record<string, string[]>;
}

/**
 * Pure check: detects if any stripped literal noun leaked back into a tension.
 */
export function findNounLeaks(
  text: string,
  strippedNouns: readonly string[],
): string[] {
  const hits: string[] = [];
  for (const noun of strippedNouns) {
    const clean = noun.trim();
    if (clean.length >= 2 && text.includes(clean)) {
      hits.push(clean);
    }
  }
  return hits;
}

const DISTILL_SYSTEM = `你是一位擅长拆解“戏剧张力味道”的结构编辑。
你的唯一任务是把用户丢进来的一段现实碎片，做**彻底的去字面蒸馏**：
1. 先把碎片里所有具体的名词、物品、职业、场所、称谓全部挑出来放进 strippedNouns（剥离清单）。
2. 再提炼 3 条**完全不含 strippedNouns 中任何一个词**的「行为张力味道」。
3. 每条张力必须写清楚**具体的行为动作与利益拉扯**（谁在什么关系里隐瞒/冒领/共谋/让利/装傻/拿捏谁），写得让人一看就觉得“这股劲儿好带感”，绝不要写成“关于人性与背叛”这种空话！`;

export async function distillFragment(
  provider: ModelProvider,
  rawFragment: string,
  taste?: string,
): Promise<DistillResult> {
  const text = rawFragment.trim();
  if (!text) {
    throw new InputError("请先粘贴一句真实碎片（新闻、行规、场面或感受）");
  }
  const userPrompt = [
    `请对下面这段碎片执行「去字面蒸馏」：`,
    `"""\n${text}\n"""`,
    taste?.trim() ? `\n【读者口味参考】${taste.slice(0, 800)}` : "",
    `\n返回严格 JSON：`,
    `{"strippedNouns":["具体名词1","场所/职业2","物品3"], "tensions":[{"id":"t1","label":"4-8字短标签","essence":"不含任何strippedNouns原词的一句话具体行为张力","humanStake":"这里面让人喘不过气或拍案叫绝的利益/面子/生死赌注"}]}`,
    `要求：输出恰好 3 条方向各异的 tensions（分别抓取：① 利益共谋或漏洞 ② 权力/信息不对等 ③ 情感或面子反差）。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    DISTILL_SYSTEM,
    userPrompt,
    DistillResultSchema,
    { temperature: 0.7, maxTokens: 12288, timeoutMs: 120_000 },
  );

  const leakedTokens: Record<string, string[]> = {};
  for (const t of res.data.tensions) {
    const leaks = findNounLeaks(
      `${t.label} ${t.essence} ${t.humanStake}`,
      res.data.strippedNouns,
    );
    if (leaks.length > 0) leakedTokens[t.id] = leaks;
  }

  return {
    strippedNouns: res.data.strippedNouns,
    tensions: res.data.tensions.map((t, idx) => ({
      ...t,
      id: t.id || `t${idx + 1}`,
    })),
    leakedTokens,
  };
}

// ---------------------------------------------------------------------------
// Step 2 (All 4 Doors): Fast Living Seed Pulse ("先看 6 粒活籽")
// ---------------------------------------------------------------------------

export const LivingSeedItemSchema = z.object({
  title: z.string().min(1).max(36),
  oneLiner: z.string().min(1).max(160),
  aliveFactor: z.string().min(1).max(120),
  arenaHint: z.string().min(1).max(40),
  threeDoors: z.array(z.string().min(1)).min(2).max(3),
  tags: z.array(z.string().min(1)).max(3).default([]),
});

export const LivingSeedBatchSchema = z.object({
  seeds: z.array(LivingSeedItemSchema).min(3).max(8),
});

export interface LivingSeed extends z.infer<typeof LivingSeedItemSchema> {
  id: string;
  entryMode: EntryMode;
  sourceNote: string;
  axes?: SparkAxes;
  providerId: string;
  providerName: string;
  modelName: string;
  createdAt: string;
}

const PULSE_SYSTEM = `你是擅长捕捉“让人心头一动”的故事孵化器。
你不用急着写出百科全书、也不要写桌游规则说明书；你现在只负责给出 **6 粒简短、鲜活、彼此风格拉开差距的「故事活籽」**。

每粒活籽只说 4 句人话：
- title：自然抓人的暂定书名（不带《》）
- oneLiner：一句大白话讲清“什么人卡在什么带劲的处境里，或者这书最抓人的反差在哪”
- aliveFactor：说清这粒籽到底“活”在哪——是一股爽感、一种人物化学反应、一个让人心里发紧的关系，还是一个能滚大的切口？
- threeDoors：顺着这粒籽能打开的 3 个完全不同阶段/方向的故事发展（证明它不是一锤子买卖，能写长！）

长篇网文不需要强行怪脑洞——经典的稳健欲望底盘加一个鲜活切口，往往比奇葩规则更耐写。`;

export const REFRACT_LENSES = [
  "反向金手指：别人都躲着的毛病、废词条或倒霉限制，落到主角手里刚好能卡出逆天爽点",
  "迪化/误会滚大：主角本来只想图省事或糊弄过关，周围人却脑补成惊天大局，一路把他抬上神坛",
  "弄假成真/概念具现：一句随口吹出的牛、胡编的名头或荒唐规矩，竟然真在世界里长出了实体和后果",
  "降维土办法：整个圈子的强者都按高深套路卷到头破血流，主角拿一个离谱又实用的笨招当场掀翻全场",
  "奇葩共生/冤家搭档：两个三观彻底对着干的家伙被迫绑在同一件事上，越互坑越发大财",
  "黑马掀桌/明牌爽赢：不搞闷头忍气吞声，抓住核心反差当场立规矩、收租金、把最大块蛋糕直接切走",
] as const;

export interface SparkGenreOption {
  key: string;
  label: string;
  promptHint: string;
}

export const SPARK_GENRES: readonly SparkGenreOption[] = [
  {
    key: "都市脑洞",
    label: "都市脑洞",
    promptHint: "现代都市 + 极端身份/行为错位（如“你管这叫X？”“报警抓自己”）+ 反常识规则/系统/信息差 + 见证者放大器（直播/弹幕/执法记录仪/围观破防），零门槛有趣好玩",
  },
  {
    key: "都市高武",
    label: "都市高武",
    promptHint: "现代霓虹都市下的高燃超凡/武道/异能/灵术体系 + 极简可无限繁殖的狠外挂（如适应、词条、吞噬、规则解析）+ 好/坏消息双面限制 + 强敌对决与战力爽感",
  },
  {
    key: "玄幻脑洞",
    label: "玄幻脑洞",
    promptHint: "东方玄幻/异界修行（包含仙侠修真作为其一支）+ 狂野脑洞/繁殖型词条/双面规则/宏大奇观，既有零门槛直给爽感也有世界真相反转",
  },
  {
    key: "仙侠修真",
    label: "仙侠修真",
    promptHint: "宗门长生/劫数因果/歪门大道，兼顾仙气趣味与人心算计",
  },
  {
    key: "悬疑灵异",
    label: "悬疑灵异",
    promptHint: "规则怪谈/民俗志怪/诡异日常，靠反常细节与破局智斗抓人",
  },
  {
    key: "科幻末世",
    label: "科幻末世",
    promptHint: "废土生存/星际文明/赛博规则，高概念压迫感与硬核破局",
  },
  {
    key: "历史架空",
    label: "历史架空",
    promptHint: "王朝权谋/边塞市井/古代奇技，人物活色生香、借势翻盘",
  },
  {
    key: "轻喜剧日常",
    label: "轻喜剧日常",
    promptHint: "反差萌人设、沙雕嘴炮、日常小事里闹出大笑话与温暖",
  },
] as const;

export function formatGenreConstraint(genre?: string): string {
  const raw = genre?.trim() ?? "";
  if (!raw) return "";
  const selected = raw
    .split(/[、,，/]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (selected.length === 0) return "";
  const details = selected.map((name) => {
    const found = SPARK_GENRES.find((g) => g.key === name || g.label === name);
    return found ? `· ${found.label}：${found.promptHint}` : `· ${name}`;
  });
  return [
    `【硬性题材锁定（必须严格遵守，不要跑偏到其它题材！）】`,
    `用户指定只生成以下题材：${selected.join(" / ")}`,
    ...details,
  ].join("\n");
}

export interface PulseInput {
  entryMode: EntryMode;
  inputText?: string;
  /** Used in `refract` mode: ONLY the distilled tension passes through (original nouns physically excluded!) */
  distilledTension?: DistilledTension;
  /** Hard genre lock (e.g. "都市脑洞" or "都市脑洞、玄幻脑洞") */
  genre?: string;
  moodHint?: string;
  useOrthogonalAxes?: boolean;
  /** When true, do NOT inject taste.md so old test books cannot contaminate fresh brainstorming */
  skipTaste?: boolean;
  count?: number;
}

export async function pulseSparks(
  store: LibraryStore,
  provider: ModelProvider,
  input: PulseInput,
): Promise<LivingSeed[]> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }

  const count = input.count ?? 6;
  const taste = input.skipTaste ? "" : store.readTaste().slice(0, 1800);
  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  const axesList = input.useOrthogonalAxes
    ? assignSparkAxes(count, history)
    : [];

  let entryInstruction = "";
  let sourceNote = "";

  if (input.entryMode === "refract" && input.distilledTension) {
    // CRITICAL ARCHITECTURAL GUARANTEE:
    // 1. The raw original fragment is NOT interpolated here — Call 2 literally cannot copy its nouns!
    // 2. Each seed gets a DISTINCT causal/stance lens (`REFRACT_LENSES`) so it transforms BOTH world AND skeleton!
    const t = input.distilledTension;
    const lensLines = Array.from({ length: count }, (_, i) => {
      const lens = REFRACT_LENSES[i % REFRACT_LENSES.length]!;
      return `  [${i + 1}] ${lens}`;
    }).join("\n");
    sourceNote = `二跳蒸馏：${t.label}`;
    entryInstruction = [
      `【二跳折射模式 — 不只换世界皮肤，连「主角站位与因果骨架」都必须彻底变形！】`,
      `- 待折射的张力味道：${t.essence}`,
      `- 背后的利益/面子/生死赌注：${t.humanStake}`,
      input.genre?.trim()
        ? `\n请严格按下方 ${count} 种截然不同的「爽感变形镜头」，全部投射在【${input.genre.trim()}】范围内（绝对不要跑到未选中的题材如仙侠/写实职场里！6 粒活籽必须各有各的玩法、场景和金手指/爽点引擎）：`
        : `\n请严格按下方 ${count} 种截然不同的「变形镜头」，各自投射到不同的世界、时代或行业里（第 1–${count} 粒的开头句式、冲突因果和主角破局动作须完全各异，一眼就能看出是 ${count} 种不同的故事骨架）：`,
      lensLines,
    ].join("\n");
  } else if (input.entryMode === "emotion") {
    const raw = input.inputText?.trim() || "稳扎稳打又爽快翻盘、让读者一口气追到底的长篇网文";
    sourceNote = `情绪底盘：${raw.slice(0, 32)}`;
    entryInstruction = [
      `【情绪底盘模式】用户想读的核心情绪体验是：${raw}`,
      `请给出 ${count} 粒“经典耐写长篇底盘 + 1 个新鲜具体切口”的活籽。重点放在**可持续的主角欲望、清晰升级路径与稳稳兑现的情绪回报**上，不必强行发明离奇规则。`,
    ].join("\n");
  } else if (input.entryMode === "character") {
    const raw = input.inputText?.trim() || "一个让人一见就记住、自带反差毛病和强烈执念的主角";
    sourceNote = `人物与关系：${raw.slice(0, 32)}`;
    entryInstruction = [
      `【人物与关系模式】用户给出的人物/关系起点是：${raw}`,
      `请围绕这种性格或关系火花，生出 ${count} 粒**不同世界、不同对手戏、一旦碰面就会擦出火星**的故事活籽。先让“人”活起来，世界观退居后台服务于人物碰撞。`,
    ].join("\n");
  } else {
    const raw = input.inputText?.trim() || "一个能打开 50 道不同冲突门的长线微创新设定";
    sourceNote = `概念验货：${raw.slice(0, 32)}`;
    entryInstruction = [
      `【概念验货模式】用户想探索的核心概念起点是：${raw}`,
      `请衍生出 ${count} 粒**真正改写了人们利益算计、能撑住 50–100 章**的故事活籽。拒绝一次性抖包袱的奇观谜题——在 threeDoors 里明确写出它初期、中期、后期分别怎么玩出新冲突。`,
    ].join("\n");
  }

  const axesHint =
    axesList.length > 0
      ? `\n【可选防撞车坐标（请各取一条参考）】\n` +
        axesList
          .map((ax, i) => `[${i + 1}] ${ax.arena} ｜ ${ax.driver} ｜ 代价=${ax.cost}`)
          .join("\n")
      : "";

  const genreLock = formatGenreConstraint(input.genre);
  const userPrompt = [
    genreLock,
    entryInstruction,
    axesHint,
    input.moodHint?.trim() ? `\n【额外口味偏好】${input.moodHint.trim()}` : "",
    taste ? `\n【读者品味记忆（taste.md）】\n${taste}` : "",
    `\n请返回严格 JSON：{"seeds":[...${count}条]}`,
    `每条包含：title(书名不带《》), oneLiner(一句大白话), aliveFactor(它活在哪), arenaHint(题材/世界短词), threeDoors(2-3条不同阶段的故事走向), tags(2-3个短标签)。`,
    genreLock ? `再次确认：全部 ${count} 粒活籽都必须严格属于指定题材（${input.genre}），不要混入无关写实职场/家庭琐事！` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    PULSE_SYSTEM,
    userPrompt,
    LivingSeedBatchSchema,
    { temperature: Math.min(1.05, (provider.temperature ?? 0.95) + 0.03), maxTokens: 12288, timeoutMs: 120_000 },
  );

  return res.data.seeds.map((item, idx) => {
    const ax = axesList[idx];
    return {
      ...item,
      title: cleanTitle(item.title),
      tags: item.tags ?? [],
      id: randomUUID(),
      entryMode: input.entryMode,
      sourceNote,
      ...(ax ? { axes: ax } : {}),
      providerId: provider.id,
      providerName: provider.name,
      modelName: res.model,
      createdAt: new Date().toISOString(),
    };
  });
}

// ---------------------------------------------------------------------------
// Step 3: Grow ONE Chosen Living Seed Into a Full Pitch Card (+ 3-Gate Test)
// ---------------------------------------------------------------------------

export const ThreeGatesSchema = z.object({
  early: z.string().min(1).max(200),
  mid: z.string().min(1).max(200),
  late: z.string().min(1).max(200),
});

export const GrownSparkSchema = z.object({
  sparks: z
    .array(
      z.object({
        title: z.string().min(1).max(40),
        hook: z.string().min(1).max(200),
        opening200: z.string().min(1).max(520),
        ch3Payoff: z.string().min(1).max(340),
        costAndLimit: z.string().min(1).max(260),
        longArcEngine: z.string().min(1).max(320),
        threeGates: ThreeGatesSchema,
        ch50DeathTrap: z.string().min(1).max(260),
        tags: z.array(z.string().min(1)).max(4).default([]),
      }),
    )
    .min(1)
    .max(2),
});

const GROW_SYSTEM = `你是追求阅读快感、因果严密、懂得百万字连载规律的网文策划主编。
用户刚才从一堆活籽里挑中了真正“打动自己”的这一粒。请你帮他长成一份**能直接拍板开书、且经得起 50–100 章考验**的完整提案：
- hook：不超过 45 字大白话，一眼看清核心欲望/反差与追读理由；
- opening200：150–220 字具体第一幕现场，载具/地点/时间线前后严丝合缝；
- ch3Payoff：用主角的核心本事、性格或处境完成一次真实的利益/情绪/地位反转；
- costAndLimit：真实卡住主角的压力源（**可以是劲敌、死期、秘密、债务、两难立场或规则代价**——完全不必强编超自然惩罚！）；
- longArcEngine：写清 50–100 章怎么一级级滚大；
- threeGates（三段门 / 50 章寿命测试）：明确写出 **early（前 20 章怎么活下来拿第一口甜头）/ mid（20–60 章换什么更猛的牌桌和对手）/ late（60 章后怎么掀开更大的秩序或真相）**；
- ch50DeathTrap：诚实提醒最容易写薄或跑偏的风险。
标题不加书名号，全程自然中文。`;

export async function growSparkSeed(
  store: LibraryStore,
  provider: ModelProvider,
  seed: LivingSeed,
  extraNote?: string,
): Promise<SparkCard> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }

  const taste = store.readTaste().slice(0, 2000);
  const userPrompt = [
    `请将下面这粒用户亲手选中的「活籽」扩写为 1 张完整的长篇开书提案卡：`,
    `- 起点门类：${ENTRY_MODE_META[seed.entryMode].label}（${seed.sourceNote}）`,
    `- 暂定书名：${cleanTitle(seed.title)}`,
    `- 一句话核心：${seed.oneLiner}`,
    `- 这粒籽活在哪：${seed.aliveFactor}`,
    `- 题材/世界：${seed.arenaHint}`,
    `- 预想的三条发展门：${seed.threeDoors.join(" / ")}`,
    seed.axes
      ? `- 参考坐标：舞台=${seed.axes.arena}｜驱动=${seed.axes.driver}｜代价=${seed.axes.cost}｜长线=${seed.axes.escalation}`
      : "",
    extraNote?.trim() ? `\n【导演微调指令】${extraNote.trim()}` : "",
    taste ? `\n【读者品味记忆（taste.md）】\n${taste}` : "",
    `\n返回严格 JSON：{"sparks":[1条]}，字段：title, hook, opening200, ch3Payoff, costAndLimit, longArcEngine, threeGates:{"early":"...","mid":"...","late":"..."}, ch50DeathTrap, tags。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    GROW_SYSTEM,
    userPrompt,
    GrownSparkSchema,
    { temperature: 0.8, maxTokens: 12288, timeoutMs: 120_000 },
  );

  const raw = res.data.sparks[0];
  if (!raw) throw new Error("扩写提案结果为空");

  const card: SparkCard = {
    title: cleanTitle(raw.title),
    hook: raw.hook,
    opening200: raw.opening200,
    ch3Payoff: raw.ch3Payoff,
    costAndLimit: raw.costAndLimit,
    longArcEngine: raw.longArcEngine,
    threeGates: raw.threeGates,
    ch50DeathTrap: raw.ch50DeathTrap,
    tags: raw.tags ?? seed.tags,
    id: randomUUID(),
    blindLabel: ENTRY_MODE_META[seed.entryMode].label,
    providerId: provider.id,
    providerName: provider.name,
    modelName: res.model,
    seeds: { role: seed.sourceNote, rule: seed.oneLiner, emotion: seed.aliveFactor },
    entryMode: seed.entryMode,
    sourceNote: seed.sourceNote,
    ...(seed.axes ? { axes: seed.axes } : {}),
    createdAt: new Date().toISOString(),
    raceId: seed.id,
    status: "active",
  };

  // Validate cleanly via GrownSparkSchema above
  const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
  store.writeJsonFile(store.sparksPath, [card, ...history].slice(0, 60));

  return card;
}
