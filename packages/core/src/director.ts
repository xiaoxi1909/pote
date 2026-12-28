import { z } from "zod";
import { callChat, callStructured, type ModelProvider } from "./ai.js";
import type {
  BookDetail,
  CandidateRow,
  ChapterRow,
  LibraryStore,
  MemorySummaryRow,
  StoryPlanRow,
} from "./storage.js";

// ---------------------------------------------------------------------------
// M2 本章导演台 — Context Packer, 3-Way Directions, 2-Pass Draft,
// Selection Rewrite & Silent Bookkeeping (zero new DB tables!)
// ---------------------------------------------------------------------------

export interface ChapterDirection {
  title: string;
  angle: string;
  goal: string;
  conflict: string;
  turn: string;
  hook: string;
  beats: string[];
  promiseHint: string;
}

export interface DirectorContextBundle {
  bookTitle: string;
  chapterNo: number;
  contractText: string;
  recentSummariesText: string;
  promisesText: string;
  entitiesText: string;
  eventsText: string;
  prevTailText: string;
  planText: string;
  tasteText: string;
}

export interface TwoPassDraftResult {
  chapter: ChapterRow;
  skeleton: string;
  polished: string;
  wordCount: number;
  providerName: string;
  model: string;
}

export interface RewriteSelectionResult {
  original: string;
  replacement: string;
  note: string;
  providerName: string;
  model: string;
}

export interface BookkeepResult {
  summary: MemorySummaryRow;
  candidates: CandidateRow[];
  providerName: string;
  model: string;
}

const DirectionsSchema = z.object({
  directions: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(80),
        angle: z.string().trim().min(1).max(160),
        goal: z.string().trim().min(1),
        conflict: z.string().trim().min(1),
        turn: z.string().trim().min(1),
        hook: z.string().trim().min(1),
        beats: z.array(z.string().trim().min(1)).min(3).max(5),
        promiseHint: z.string().default(""),
      }),
    )
    .min(3)
    .max(3),
});

const RewriteSchema = z.object({
  replacement: z.string().trim().min(1),
  note: z.string().default(""),
});

const BookkeepSchema = z.object({
  summary3Lines: z.string().trim().min(1).max(600),
  keyEntities: z.array(z.string().trim().min(1)).max(8).default([]),
  candidates: z
    .array(
      z.object({
        type: z.enum(["event", "promise", "character", "rule"]),
        title: z.string().trim().min(1).max(100),
        detail: z.string().trim().min(1).max(500),
        storyTime: z.string().default(""),
        actors: z.array(z.string()).default([]),
        irreversible: z.boolean().default(true),
        quoteAnchor: z.string().default(""),
        heat: z.number().int().min(1).max(5).optional(),
        targetHint: z.string().default(""),
      }),
    )
    .max(3)
    .default([]),
});

const DIRECTIONS_SYSTEM = `你是擅长连载网文节奏与戏剧推进的故事导演。
你的任务是给作者的下一章提供 **3 条真正不同的推进方向**：
- 方向一（稳推主线）：顺着上一章钩子把当前买卖/矛盾往前拱实；
- 方向二（抬高代价/反咬）：让对手、规则或主角自己的旧账突然卡脖子，逼主角当场表态；
- 方向三（斜切破局）：用反直觉的角度、配角暗线或意外信息差撬开新局面。
创作底层准则（让章节真正让人想追读）：
1. **讲述顺序 ≠ 时间流水账**：第 1 场直接切入正在发生的危机、反常交易或两难瞬间，不要从“先停车、先摆道具、先算月租”的慢铺垫开场；
2. **5 步爽点情绪链**：压抑/逼到墙角 → 信息差杠杆反差 → 当场见血或见钱反转 → 对手变脸 → 更大危机钩子；
3. **信息差视角**：明确标注本方向主要用哪种戏剧效果（**戏剧讽刺**=读者先知道底牌看角色踩坑 / **悬念**=双方都不知道 / **惊奇反转**=读者误信 A 真相是 B）；
4. 每条方向控制好密度（1 章只打透 1 个核心交易/冲突，最多 2–3 个关键数字），包含 3–5 个大白话动作细纲。`;

const SKELETON_SYSTEM = `你是精通黄金三章留存、情绪账户与信息差博弈的网文主笔。
请严格依据导演拍板的细纲和已有前情，写出**完整一章正文（约 2,200–3,000 字）**：
- **前 300 字死锁注意力**：第一句直接甩正在发生的危机、反常报价、利益撕破脸或致命信息差（把读者扔进冲突正中间），背景信息只在动作和对话间隙顺手漏出半句；
- **情绪账户（先借债再还息）**：让主角或客户先实打实面临损失/被卡脖子/丢脸的压迫感，再靠信息差和规矩杠杆当场反转，写出对手变脸或付钱时的真肉疼；
- **活用信息差**：适当让读者比场上某一方先知道半张底牌（戏剧讽刺），让人替他捏汗或等着看他踩坑；
- 时间线、唯一人物指代、金额算术和现实程序权限严格前后一致；
- 章末落在具体局面变化或新炸弹上，让人忍不住立刻点下一章。
直接输出正文纯文本（可用自然段分隔，不要输出标题、说明或 Markdown 修饰）。`;

const POLISH_SYSTEM = `你是写惯了市井现实与网文连载的老练作者，正在把一份太工整、太像分镜脚本的初稿改成**真正有活人呼吸感的小说正文**：
- 保住原稿里所有人物、时间、金额、事实、情节转折和章末钩子，关键数字前后一致；
- **换掉机械摄像机视角，贴着主角脑子写**：多带一点主角自己的小算盘、行业里顺手冒出来的经验、干瘪的自嘲或偏心判断；普通动作顺手带过，不用把每句话都配成特写镜头；
- **拉大长短句落差**：敢写一口气五六十个字带逗号连下去的碎嘴叙述，也敢紧接着甩一句两三个字的短口语；打破工整对仗和齐整的短段节拍；
- **把对话写回真实活人**：人说话会绕弯、打断、重复半句、嫌贵嘟囔、算错零头、话没说完先低头看微信；把刻意提炼成海报标语式的“金句”拆回随口的家常交代或利益盘算；
- **保留合理的毛糙与留白**：过场该跳就跳，比喻能不用就省掉，让段落长短自然参差、读起来像一个活人连载作者半夜坐在电脑前顺手码出来的。
直接输出改写后的完整正文纯文本，不要输出解释或备注。`;

export const VOICE_PRESETS = {
  street_dry: {
    label: "市井冷幽默",
    desc: "带主角小算盘、干瘪自嘲和地方生活气，像老江湖在茶馆顺嘴讲事",
    prompt:
      "叙述者带点混迹社会多年的冷幽默和小市民精明，顺手会把人情世故折算成油钱、烟钱、房租和工时；语气松弛略糙，少端着，像熟人抽着烟给你讲昨天碰见的奇葩单子。",
  },
  plain_spoken: {
    label: "口语大白话",
    desc: "最像真人码字的松弛口语，句子有长有短、零文艺腔",
    prompt:
      "用最直白自然的日常口语讲故事，多用普通动词和连贯长句把事串起来，夹着偶尔的短停顿；像平时发朋友圈长文或跟朋友吐槽那样顺口，完全卸掉作文感和朗诵感。",
  },
  crisp_fast: {
    label: "干脆快节奏",
    desc: "省掉铺垫和多余动作描写，直接推进利益冲突和翻脸",
    prompt:
      "大幅压掉零碎修饰和过渡动作，只留推动局面变化的信息、报价和直接交锋；段落长短跳脱，情绪藏在算账和决定里，该切场直接切。",
  },
} as const;

export type VoicePresetKey = keyof typeof VOICE_PRESETS;

export interface HumanizeResult {
  chapter: ChapterRow;
  original: string;
  humanized: string;
  wordCount: number;
  voice: VoicePresetKey;
  providerName: string;
  model: string;
}

export interface ChapterFactIssue {
  kind: "entity_split" | "time_math" | "money_math" | "realism_break" | "dialogue_repeat";
  severity: "high" | "medium" | "low";
  quote: string;
  problem: string;
  fixHint: string;
}

export interface ChapterFactAudit {
  score: number;
  summary: string;
  checkedLedger?: string;
  issues: ChapterFactIssue[];
  auditorName: string;
  auditorModel: string;
  checkedAt: string;
}

const ChapterAuditSchema = z.object({
  score: z.number().int().min(1).max(10),
  summary: z.string().min(1).max(500),
  checkedLedger: z.string().optional(),
  issues: z
    .array(
      z.object({
        kind: z.enum(["entity_split", "time_math", "money_math", "realism_break", "dialogue_repeat"]),
        severity: z.enum(["high", "medium", "low"]).optional(),
        quote: z.string().min(1),
        problem: z.string().min(1),
        fixHint: z.string().min(1),
      }),
    )
    .max(8)
    .default([]),
});

const FACT_AUDIT_SYSTEM = `你是专门做“发稿前最后一道冷眼核查”的资深审校编辑。你不点评文采、不改作者腔调，只拿放大镜逐字核查 **5 类硬伤**：
1. entity_split（人物裂变/指代混淆）：同一个人是否被写成了两个人，或前后身份/人设矛盾（例如刚离婚半年却说站了四年）？
2. time_math（时间线/时长算术）：结合下方程序提取的时间戳与真实分钟差，逐对核查“XX 到 YY = Z 分钟”有没有算错、时间戳是否倒流？
3. money_math（金额/单价算术）：结合下方程序提取的金额清单，逐句核查所有金额前后是否打架（例如前面说余下六百、后面又冒出转九百二；或定金+尾款≠总价）？
4. realism_break（现实常识/程序/权限穿帮）：现实里不可能成立的手段、明显错别字（如“在地站”误写）或违规细节？
5. dialogue_repeat（重复追问/无效凑字）：同一句台词或同一件事是否无意义地反复问了两三遍？

**必须先在 \`checkedLedger\` 里简明列出核对过的每组数字/时间算式与前后矛盾对照（如：查勘800-定金200=余600 vs 后文"转920" → 矛盾！），再填 \`issues\`！**
每条 issue 必须逐字引用原文作为 quote，并给出可直接照改的 fixHint。
返回严格 JSON：{"score":1-10,"summary":"一句总评","checkedLedger":"核账过程","issues":[{"kind":"...","severity":"high|medium|low","quote":"原文","problem":"问题","fixHint":"改法"}]}。`;

export const OPENING_ARCHETYPES = [
  {
    key: "collision",
    label: "① 吃瓜撞车",
    trigger: "完了，两头要爆了！",
    rule: "两个自以为演得天衣无缝的人，先后找上主角或踩进同一个局，读者手里同时握着两边底牌等着看烟花。",
  },
  {
    key: "counter_rule",
    label: "② 反常识规矩",
    trigger: "竟然还能这么干？",
    rule: "先甩一条离谱但细想巨有道理的人情/行业潜规则，下一句立刻撞上一个正正踩进规矩的奇葩客人。",
  },
  {
    key: "uncanny_detail",
    label: "③ 不对劲细节",
    trigger: "等等，这里有鬼！",
    rule: "九成都是日常平常事，突然漏出一个逻辑说不通、或者刺进主角私人旧账的诡异/扎心小细节。",
  },
  {
    key: "instant_expose",
    label: "④ 极速装逼翻车",
    trigger: "哈哈哈活该！",
    rule: "前两句把深情、体面、清白演到满分，第三句一个极普通的小证据当场把皮扒下来。",
  },
  {
    key: "savage_turn",
    label: "⑤ 憋屈狠反杀",
    trigger: "爽！换我也想这么干！",
    rule: "对面嚣张压价或威胁到脸上，主角不吵不闹，顺手掏出对方最怕见光的那张底牌反手绝杀。",
  },
  {
    key: "wicked_win",
    label: "⑥ 邪门第一单",
    trigger: "我也想要这本事！",
    rule: "直接展示主角用一种市井聪明或邪门手艺，三言两语从精明人手里轻松赚到一笔离谱的钱/信息。",
  },
] as const;

export interface OpeningHookCard {
  archetype: string;
  label: string;
  readerTrigger: string;
  opening: string;
  nextBeat: string;
}

const OpeningHooksSchema = z.object({
  hooks: z
    .array(
      z.object({
        archetype: z.string().min(1),
        label: z.string().min(1),
        readerTrigger: z.string().min(1),
        opening: z.string().min(1),
        nextBeat: z.string().min(1),
      }),
    )
    .min(6)
    .max(6),
});

const OPENING_HOOKS_SYSTEM = `你是专门救活“无聊开篇”的网文金牌责编。
切记：**冲突大/倒计时/堵路/办手续 ≠ 有趣！**
“有趣（让人有兴趣）”来自 **零门槛的人性戏剧感**：让人第一眼就想笑、想吃瓜、想骂一句活该、或者心里咯噔一下倒吸一口凉气。

硬准则：
1. **彻底甩掉枯燥业务流程术语**（不要围绕什么排位费、特快通道、查勘号、几百块定金加减计算器展开！）；
2. 用普通人一秒听懂的 **人情、面子、谎言、私心、报应、尴尬、私人旧账** 开场；
3. 按要求严格生成 **6 种完全不同原型** 的 120–180 字强兴趣开头，腔调松弛鲜活，像老作者茶馆讲故事，绝不端着写朗诵腔或简历式介绍；
4. \`nextBeat\` 用一句话交代“紧接着下一秒会发生什么，逼着人非点下一页不可”。
返回严格 JSON：{"hooks":[{"archetype":"...","label":"...","readerTrigger":"读者瞬间冒出的念头","opening":"120-180字完整开头","nextBeat":"下一秒推进"}]}。`;

export async function suggestOpeningHooks(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  extraHint = "",
): Promise<{ hooks: OpeningHookCard[]; providerName: string; model: string }> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const c = detail.contract;
  const archetypeLines = OPENING_ARCHETYPES.map(
    (a) => `- ${a.key}（${a.label}｜读者念头：${a.trigger}）：${a.rule}`,
  ).join("\n");

  const userPrompt = [
    `书名：《${detail.book.title}》${detail.book.genre ? `（${detail.book.genre}）` : ""}`,
    c ? `核心点子：${c.hook}` : "",
    c?.protagonist_flaw ? `主角处境/痛点：${c.protagonist_flaw}` : "",
    c?.antagonist ? `主要对头：${c.antagonist}` : "",
    detail.entities.length > 0
      ? `已有主要人物：${detail.entities.slice(0, 6).map((e) => `${e.name}(${e.public_brief.slice(0, 30)})`).join("；")}`
      : "",
    extraHint.trim() ? `\n【作者特别想找的味道/吐槽】\n${extraHint.trim()}` : "",
    `\n请严格按以下 6 种原型各写 1 版截然不同、**真让人有兴趣往下看**的开篇试吃（不要照抄原梗里的繁琐算账与手续流程）：\n${archetypeLines}`,
    `\n返回严格 JSON（共 6 条）。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    OPENING_HOOKS_SYSTEM,
    userPrompt,
    OpeningHooksSchema,
    {
      temperature: 0.82,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 6大开篇原型试吃（《${detail.book.title}》）`,
    },
  );

  return {
    hooks: res.data.hooks,
    providerName: res.providerName,
    model: res.model,
  };
}

export interface BlindReadReport {
  keepReadingScore: number;
  dropOffQuote: string;
  dropOffReason: string;
  missingElements: string[];
  hookRewrites: Array<{ angle: string; opening: string }>;
  readerName: string;
  readerModel: string;
  checkedAt: string;
}

const BlindReadSchema = z.object({
  keepReadingScore: z.number().int().min(1).max(10),
  dropOffQuote: z.string().min(1),
  dropOffReason: z.string().min(1),
  missingElements: z.array(z.string().min(1)).max(5).default([]),
  hookRewrites: z
    .array(
      z.object({
        angle: z.string().min(1),
        opening: z.string().min(1),
      }),
    )
    .min(2)
    .max(2),
});

const BLIND_READ_SYSTEM = `你是一名挑剔、没耐心、正在手机上刷免费试读的路人网文读者。
**你完全不知道这本书的大纲、设定集和作者苦心——你只看眼前这章正文。**
请完全站在真实读者“前 300 字不抓我就立刻划走”的视角给出大实话诊断：
1. keepReadingScore（1–10）：读完开头 300 字和全章，你愿意点“下一章”吗？
2. dropOffQuote：逐字摘出你**最先想划走/觉得无聊**的那句原文；
3. dropOffReason：用大白话直说为什么没吸引力（如：先慢吞吞摆道具像监控录像 / 两个人在街头算账没危机感 / 缺情绪债务压迫 / 读者没有信息差期待 / 没有人面临真损失）；
4. missingElements：对照网文黄金留存要素，点出本章最缺的 2–4 项（如：开场炸弹、对手施压、戏剧讽刺、肉疼代价、主角反杀爽点、悬念钩子）；
5. hookRewrites：在不改变核心人物和题材的前提下，直接写 **2 版截然不同的“前 250 字强钩子开头”**（直接甩进危机/两难/反常交易/戏剧讽刺正中间，让人一看就停不下来！），腔调保持松弛自然的活人市井味。
返回严格 JSON。`;

// ---------------------------------------------------------------------------
// Deterministic Numeric & Timestamp Ledger Extractor (zero AI!)
// ---------------------------------------------------------------------------

function parseChineseInt(raw: string): number | null {
  const map: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === "十") return 10;
  let total = 0;
  let curr = 0;
  for (const ch of raw) {
    if (ch in map) {
      curr = map[ch]!;
    } else if (ch === "十") {
      total += (curr || 1) * 10;
      curr = 0;
    } else if (ch === "百") {
      total += (curr || 1) * 100;
      curr = 0;
    } else if (ch === "千") {
      total += (curr || 1) * 1000;
      curr = 0;
    } else if (ch === "万") {
      total = (total + (curr || 1)) * 10000;
      curr = 0;
    }
  }
  const val = total + curr;
  return val > 0 ? val : null;
}

export function extractNumericLedger(text: string): string {
  const times: Array<{ label: string; mins: number }> = [];
  const timeSeen = new Set<string>();

  // Match 9:50 / 10:20
  for (const m of text.matchAll(/\b(\d{1,2})[:：](\d{2})\b/g)) {
    const h = Number(m[1]);
    const mm = Number(m[2]);
    if (h >= 0 && h <= 23 && mm >= 0 && mm <= 59) {
      const label = `${h}:${String(mm).padStart(2, "0")}`;
      if (!timeSeen.has(label)) {
        timeSeen.add(label);
        times.push({ label, mins: h * 60 + mm });
      }
    }
  }

  // Match 中文时间：九点五十 / 十点零五 / 十点五十二 / 十点半 (longest branch FIRST!)
  for (const m of text.matchAll(/([零一二两三四五六七八九十]{1,3})点(半|整|[一二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九]|[一二三四五六七八九])/g)) {
    const h = parseChineseInt(m[1]!);
    let mm = 0;
    if (m[2] === "半") mm = 30;
    else if (m[2] === "整") mm = 0;
    else mm = parseChineseInt(m[2]!.replace(/^零/, "")) ?? -1;
    if (h !== null && h >= 0 && h <= 23 && mm >= 0 && mm <= 59) {
      const label = `${h}:${String(mm).padStart(2, "0")}（${m[0]}）`;
      const key = `${h}:${String(mm).padStart(2, "0")}`;
      if (!timeSeen.has(key)) {
        timeSeen.add(key);
        times.push({ label, mins: h * 60 + mm });
      }
    }
  }

  times.sort((a, b) => a.mins - b.mins);
  const deltaLines: string[] = [];
  for (let i = 0; i < times.length; i++) {
    for (let j = i + 1; j < Math.min(times.length, i + 4); j++) {
      const d = times[j]!.mins - times[i]!.mins;
      if (d > 0 && d <= 180) {
        deltaLines.push(`  · ${times[i]!.label} → ${times[j]!.label} 真实相差 = ${d} 分钟`);
      }
    }
  }

  const moneySnippets = new Set<string>();
  for (const m of text.matchAll(/(?:[^，。！？；\n]{0,6}(?:\d{2,6}|[一二两三四五六七八九十百千万]{1,5})(?:块|元|万|千|百)?(?:定金|余下|排|费|加|共|转)?[^，。！？；\n]{0,4})/g)) {
    const s = m[0].trim();
    if (/(?:百|千|万|元|块|\d{2,})/.test(s) && !/(?:分钟|点|秒|年|月|天|号|楼|区|章|张|部|根|个|步|回|次|句|级|米|平)/.test(s)) {
      if (s.length >= 2 && s.length <= 20) moneySnippets.add(s);
    }
  }

  const parts: string[] = [];
  if (times.length > 0) {
    parts.push(`【程序自动提取的时间点与真实差值（绝对精确，请直接照此核对）】\n- 出现时间：${times.map((t) => t.label).join("、")}\n${deltaLines.slice(0, 14).join("\n")}`);
  }
  if (moneySnippets.size > 0) {
    parts.push(`【程序自动提取的疑似金额句（请逐条交叉核对前后是否打架）】\n- ${Array.from(moneySnippets).slice(0, 24).join("\n- ")}`);
  }
  return parts.join("\n\n");
}

const HUMANIZE_SYSTEM = `你是专门把工整 AI 稿重写成“真人口吻连载正文”的定稿老作者。
核心任务：在不丢失任何关键事实、人物关系、时间线、金额和冲突转折的前提下，彻底打散原本均匀对称的AI句式节奏，用活人的语气、参差的长短句、贴身的主角思绪和自然略糙的对话重新讲一遍这章故事。
如果提供了【作者个人文风样板】，优先模仿样板的：段落长短分布、句号/逗号节奏、叙述口吻、用词习惯和幽默感（只学写法与节奏，不要搬样板里的情节或人名）。
直接输出重写后的完整正文纯文本，不要输出标题、解释或备注。`;

const REWRITE_SYSTEM = `你是只动手术刀、绝不乱改未选中文字的局部重写编辑。
你会收到：上文语境、**待重写片段**、下文语境、以及作者的吐槽/改法要求。
请严格遵守：
1. 只重写「待重写片段」，保证它的首尾能严丝合缝接回上文和下文；
2. 保留人物名、关键事实、时间线与金额一致；
3. 按作者要求把问题改透，用具体动作和自然对白说话。
返回严格 JSON：{"replacement": "重写后的该段正文", "note": "一句话说明改了什么"}。`;

const BOOKKEEP_SYSTEM = `你是安静、克制、只记干货的连载场记官。
读完本章正文后，提取两样东西：
1. summary3Lines：用正好 3 句大白话概括本章（①发生了什么冲突 ②局势/利益怎么变的 ③章末卡在什么悬念上）；
2. candidates：最多 **3 条**真正值得作者拍板入账的新事实（宁缺毋滥，没有就少给）：
   - event：不可逆的关键行动/得失/翻脸/新线索（写入事件账本）
   - promise：新埋下或推进的伏笔/承诺/死线
   - character：首次正式登场、值得建档的重要人物
   - rule：本章确立的新规则、行规或限制
每条 quoteAnchor 尽量摘录本章正文里的原句碎片。返回严格 JSON。`;

function safeParseArray(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function buildChapterContext(
  detail: BookDetail,
  chapterNo: number,
  taste: string,
): DirectorContextBundle {
  const c = detail.contract;
  const contractText = c
    ? [
        `核心卖点：${c.hook}`,
        `读者承诺：${c.reader_promise}`,
        `即时回报：${c.immediate_payoff}`,
        `主角欲望：${c.protagonist_desire}｜弱点/代价：${c.protagonist_flaw}`,
        `主要对手/阻力：${c.antagonist}`,
        `核心规则：${safeParseArray(c.core_rules_json).join("；")}`,
        c.arc_change ? `长线演变：${c.arc_change}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "（尚未填写核心契约）";

  const recentSummaries = (detail.summaries ?? [])
    .filter((s) => s.chapter_to < chapterNo)
    .slice(-3);
  const recentSummariesText =
    recentSummaries.length > 0
      ? recentSummaries
          .map((s) => `- 第 ${s.chapter_from}–${s.chapter_to} 章：${s.summary_3lines}`)
          .join("\n")
      : "（尚无前章摘要）";

  const activePromises = detail.promises
    .filter((p) => p.state !== "paid" && p.state !== "dropped")
    .slice(0, 10);
  const promisesText =
    activePromises.length > 0
      ? activePromises
          .map(
            (p) =>
              `- [${p.kind === "foreshadow" ? "暗线" : "承诺"}·热度${p.heat}] ${p.title}${p.detail ? `：${p.detail}` : ""}${p.target_hint ? `（回收提示：${p.target_hint}）` : ""}`,
          )
          .join("\n")
      : "（暂无活跃伏笔）";

  const entitiesText =
    detail.entities.length > 0
      ? detail.entities
          .slice(0, 14)
          .map(
            (e) =>
              `- [${e.kind}] ${e.name}：${e.public_brief}${e.secret_note ? `（作者暗注：${e.secret_note}）` : ""}`,
          )
          .join("\n")
      : "（暂无人物/设定卡）";

  const recentEvents = detail.events.slice(-8);
  const eventsText =
    recentEvents.length > 0
      ? recentEvents
          .map(
            (e) =>
              `- #${e.seq}${e.story_time ? ` [${e.story_time}]` : ""} ${e.action}${e.outcome ? ` → ${e.outcome}` : ""}`,
          )
          .join("\n")
      : "（尚无已确认不可逆事件）";

  const prevChapter = detail.chapters
    .filter((ch) => ch.chapter_no < chapterNo && ch.content.trim().length > 0)
    .sort((a, b) => b.chapter_no - a.chapter_no)[0];
  const prevTailText = prevChapter
    ? `【第 ${prevChapter.chapter_no} 章《${prevChapter.title}》结尾】\n${prevChapter.content.trim().slice(-1200)}`
    : "（这是开篇第一章，直接从具体现场切入。）";

  const plan: StoryPlanRow | undefined = detail.plans.find(
    (p) => p.scope === "chapter" && p.chapter_no === chapterNo,
  );
  const planText = plan
    ? [
        `标题：${plan.title}`,
        `目标：${plan.goal}`,
        `冲突：${plan.conflict}`,
        `转折：${plan.turn}`,
        `钩子：${plan.hook}`,
        `细纲：\n${safeParseArray(plan.beats_json).map((b, i) => `  ${i + 1}. ${b}`).join("\n")}`,
      ].join("\n")
    : "（本章尚无细纲）";

  return {
    bookTitle: detail.book.title,
    chapterNo,
    contractText,
    recentSummariesText,
    promisesText,
    entitiesText,
    eventsText,
    prevTailText,
    planText,
    tasteText: taste.slice(0, 1800),
  };
}

function formatBundleForPrompt(ctx: DirectorContextBundle): string {
  return [
    `《${ctx.bookTitle}》 · 第 ${ctx.chapterNo} 章`,
    `\n【核心契约】\n${ctx.contractText}`,
    `\n【前章记忆摘要】\n${ctx.recentSummariesText}`,
    `\n【已确认不可逆事实】\n${ctx.eventsText}`,
    `\n【活跃伏笔与死线】\n${ctx.promisesText}`,
    `\n【重要人物与规则】\n${ctx.entitiesText}`,
    `\n【紧接上文】\n${ctx.prevTailText}`,
    ctx.tasteText ? `\n【作者品味偏好】\n${ctx.tasteText}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function suggestChapterDirections(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterNo: number,
  authorHint = "",
): Promise<{ directions: ChapterDirection[]; providerName: string; model: string }> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const ctx = buildChapterContext(detail, chapterNo, store.readTaste());
  const userPrompt = [
    formatBundleForPrompt(ctx),
    authorHint.trim() ? `\n【作者本章意图/备注】\n${authorHint.trim()}` : "",
    `\n请为第 ${chapterNo} 章给出 3 条截然不同的章纲方向，返回严格 JSON：{"directions":[{"title":"章标题","angle":"本方向卖点角度(≤40字)","goal":"本章目标","conflict":"核心冲突","turn":"关键转折","hook":"章末钩子","beats":["场1","场2","场3"],"promiseHint":"推进了哪条伏笔/死线"}]}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    DIRECTIONS_SYSTEM,
    userPrompt,
    DirectionsSchema,
    {
      temperature: 0.85,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 章纲方向 3 选 1（第 ${chapterNo} 章）`,
    },
  );
  return {
    directions: res.data.directions.map((d) => ({
      ...d,
      promiseHint: d.promiseHint ?? "",
    })),
    providerName: res.providerName,
    model: res.model,
  };
}

export async function draftChapterTwoPass(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
  options: {
    planOverride?: {
      title?: string;
      goal?: string;
      conflict?: string;
      turn?: string;
      hook?: string;
      beats?: string[];
    };
    authorNote?: string;
    skipPolish?: boolean;
    voice?: VoicePresetKey;
    styleSample?: string;
  } = {},
): Promise<TwoPassDraftResult> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);

  const ctx = buildChapterContext(detail, chapter.chapter_no, store.readTaste());
  const effectivePlan = options.planOverride
    ? [
        options.planOverride.title ? `标题：${options.planOverride.title}` : "",
        options.planOverride.goal ? `目标：${options.planOverride.goal}` : "",
        options.planOverride.conflict ? `冲突：${options.planOverride.conflict}` : "",
        options.planOverride.turn ? `转折：${options.planOverride.turn}` : "",
        options.planOverride.hook ? `钩子：${options.planOverride.hook}` : "",
        options.planOverride.beats?.length
          ? `细纲：\n${options.planOverride.beats.map((b, i) => `  ${i + 1}. ${b}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : ctx.planText;

  const pass1User = [
    formatBundleForPrompt(ctx),
    `\n【本章拍板细纲】\n${effectivePlan}`,
    options.authorNote?.trim() ? `\n【作者补充指示】\n${options.authorNote.trim()}` : "",
    `\n请写出第 ${chapter.chapter_no} 章完整正文初稿（约 2,400–3,200 字）。全程严格核对人物指代唯一、时间相减与金额加减正确。`,
  ]
    .filter(Boolean)
    .join("\n");

  const pass1 = await callChat(
    provider,
    [
      { role: "system", content: SKELETON_SYSTEM },
      { role: "user", content: pass1User },
    ],
    {
      temperature: 0.76,
      maxTokens: 12288,
      timeoutMs: 150_000,
      label: `M2① 动作与冲突骨架（第 ${chapter.chapter_no} 章）`,
    },
  );
  const skeleton = pass1.text.trim();

  let polished = skeleton;
  if (!options.skipPolish && skeleton.length > 200) {
    // A: Upgrade Pass 2 to true de-anchored "beats -> fresh human-voiced prose"
    // so a single click yields ~30%-AI natural rhythm instead of 80% template prose!
    const voiceKey: VoicePresetKey =
      options.voice && options.voice in VOICE_PRESETS ? options.voice : "street_dry";
    const preset = VOICE_PRESETS[voiceKey];
    const styleSample = options.styleSample?.trim() ?? "";

    const beatsRes = await callChat(
      provider,
      [
        { role: "system", content: DEANCHOR_BEATS_SYSTEM },
        {
          role: "user",
          content: `请将下面初稿抽离为 10–16 条极简客观事实条目（标注清楚唯一人物名称、精确时间戳与金额，剥离比喻和原句腔调）：\n\n${skeleton}`,
        },
      ],
      {
        temperature: 0.2,
        maxTokens: 6144,
        timeoutMs: 120_000,
        label: `M2② 去锚定抽事实硬账（第 ${chapter.chapter_no} 章）`,
      },
    );

    const factSource = beatsRes.text.trim().length > 80 ? beatsRes.text.trim() : skeleton;
    const isDeanchored = beatsRes.text.trim().length > 80;

    const pass2User = [
      `书名：《${detail.book.title}》 第 ${chapter.chapter_no} 章《${options.planOverride?.title || chapter.title}》`,
      `\n【目标腔调：${preset.label}】\n${preset.prompt}`,
      styleSample
        ? `\n【作者个人文风样板（只学句式长度、标点节奏与口吻，不要抄内容）】\n${styleSample.slice(0, 1800)}`
        : "",
      `\n【${isDeanchored ? "本章干货事实清单（没有原句包袱，请完全用新句子和活人口气重新写出完整一章）" : "初稿事实内容"}】\n${factSource}`,
      `\n全程使用纯正自然的中文（不要夹杂外语单词）。确保同一人物前后不裂变、所有时间差和金额算术严丝合缝。直接输出正文。`,
    ]
      .filter(Boolean)
      .join("\n");

    const pass2 = await callChat(
      provider,
      [
        { role: "system", content: isDeanchored ? HUMANIZE_SYSTEM : POLISH_SYSTEM },
        { role: "user", content: pass2User },
      ],
      {
        temperature: 0.8,
        maxTokens: 12288,
        timeoutMs: 150_000,
        label: `M2③ 脱稿重讲成稿（${preset.label} · 第 ${chapter.chapter_no} 章）`,
      },
    );
    if (pass2.text.trim().length > 200) {
      polished = pass2.text.trim();
    }
  }

  const nextTitle = options.planOverride?.title?.trim() || chapter.title;
  const formatted = formatNovelParagraphs(polished);
  const savedResult = store.saveChapter(slug, chapter.id, {
    title: nextTitle,
    content: formatted,
    expectedRev: chapter.rev,
    source: "ai_apply",
  });
  const saved = savedResult.chapter;

  if (options.planOverride?.beats?.length) {
    store.upsertPlan(slug, {
      scope: "chapter",
      refKey: `ch-${chapter.chapter_no}`,
      volumeNo: chapter.volume_no,
      chapterNo: chapter.chapter_no,
      title: nextTitle,
      goal: options.planOverride.goal ?? "",
      conflict: options.planOverride.conflict ?? "",
      turn: options.planOverride.turn ?? "",
      hook: options.planOverride.hook ?? "",
      beats: options.planOverride.beats,
      status: "active",
    });
  }

  return {
    chapter: saved,
    skeleton,
    polished: formatted,
    wordCount: saved.word_count,
    providerName: pass1.providerName,
    model: pass1.model,
  };
}

export async function rewriteSelection(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  input: {
    chapterNo: number;
    beforeContext: string;
    selectedText: string;
    afterContext: string;
    note: string;
  },
): Promise<RewriteSelectionResult> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const userPrompt = [
    `书名：《${detail.book.title}》 第 ${input.chapterNo} 章`,
    input.beforeContext ? `\n【上文（不要改）】\n${input.beforeContext.slice(-400)}` : "",
    `\n【待重写片段（只改这里）】\n${input.selectedText}`,
    input.afterContext ? `\n【下文（不要改）】\n${input.afterContext.slice(0, 400)}` : "",
    `\n【作者吐槽/修改要求】\n${input.note.trim()}`,
    `\n返回严格 JSON：{"replacement":"重写后的片段","note":"一句说明"}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    REWRITE_SYSTEM,
    userPrompt,
    RewriteSchema,
    {
      temperature: 0.72,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 划线吐槽局部重写（第 ${input.chapterNo} 章）`,
    },
  );

  // Also capture explicit style feedback into taste.md if user wrote a real complaint
  if (input.note.trim().length >= 6) {
    store.appendTaste("note", `《${detail.book.title}》第${input.chapterNo}章重写指令：${input.note.trim()}`);
  }

  return {
    original: input.selectedText,
    replacement: res.data.replacement,
    note: res.data.note ?? "",
    providerName: res.providerName,
    model: res.model,
  };
}

export async function extractChapterBookkeeping(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
): Promise<BookkeepResult> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);
  if (!chapter.content.trim()) throw new Error("本章正文还是空的，先写完再记账。");

  const userPrompt = [
    `书名：《${detail.book.title}》 第 ${chapter.chapter_no} 章《${chapter.title}》`,
    `\n【正文】\n${chapter.content.trim().slice(0, 12000)}`,
    `\n请提取 3 句章末摘要与最多 3 条待作者拍板的新事实，返回严格 JSON：{"summary3Lines":"...","keyEntities":["..."],"candidates":[{"type":"event|promise|character|rule","title":"简短标题","detail":"具体内容","storyTime":"","actors":[],"irreversible":true,"quoteAnchor":"正文原句碎片","heat":4,"targetHint":""}]}`,
  ].join("\n");

  const res = await callStructured(
    provider,
    BOOKKEEP_SYSTEM,
    userPrompt,
    BookkeepSchema,
    {
      temperature: 0.25,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 章末后台记账（第 ${chapter.chapter_no} 章）`,
    },
  );

  const summary = store.upsertMemorySummary(slug, {
    scope: "chapter",
    refId: chapter.id,
    chapterFrom: chapter.chapter_no,
    chapterTo: chapter.chapter_no,
    summary3Lines: res.data.summary3Lines,
    keyEntities: res.data.keyEntities ?? [],
  });

  const candidates: CandidateRow[] = [];
  for (const item of (res.data.candidates ?? []).slice(0, 3)) {
    const c = store.addCandidate(slug, {
      chapterId: chapter.id,
      chapterRev: chapter.rev,
      type: item.type,
      source: "ai_extract",
      quoteAnchor: item.quoteAnchor ?? "",
      payload: {
        title: item.title,
        name: item.type === "character" ? item.title : undefined,
        action: item.type === "event" || item.type === "rule" ? `${item.title}：${item.detail}` : item.title,
        detail: item.detail,
        storyTime: item.storyTime ?? "",
        actors: item.actors ?? [],
        irreversible: item.irreversible ?? true,
        heat: item.heat ?? 3,
        chapterNo: chapter.chapter_no,
        targetHint: item.targetHint ?? "",
      },
    });
    candidates.push(c);
  }

  return {
    summary,
    candidates,
    providerName: res.providerName,
    model: res.model,
  };
}

const DEANCHOR_BEATS_SYSTEM = `你是严谨的场记速记员。请把下面这章正文抽离成 **10–16 条极简客观事实条目**（每条只记：谁、几点、在哪、做了什么、报了什么数、说了什么关键信息、结果是什么）。
要求：彻底剥离原稿的比喻、形容词、微表情和句子腔调，只保留干巴巴的事实与时间线，确保后续重写能摆脱原句锚定。
纯文本输出，每行一条。`;

export interface ProseRhythmReport {
  sentenceCount: number;
  avgLen: number;
  stdDev: number;
  minLen: number;
  maxLen: number;
  foreignTokens: string[];
  cadenceHint: string;
}

export interface AppliedFixItem {
  original: string;
  replacement: string;
  applied: boolean;
}

export interface ApplyFixesResult {
  chapter: ChapterRow;
  appliedCount: number;
  patches: AppliedFixItem[];
  providerName: string;
  model: string;
}

const ApplyFixesSchema = z.object({
  patches: z
    .array(
      z.object({
        original: z.string().min(1),
        replacement: z.string(),
      }),
    )
    .min(1)
    .max(10),
});

const APPLY_FIXES_SYSTEM = `你是只做外科手术式精准替换的校对编辑。
你会收到原文和需要修正的问题清单（含问题说明和改法建议）。
铁律：
1. **不要重写整章，不要改动任何无关句子**，只返回需要改的那 1–2 句精确原话（original）与改后的句子（replacement）；
2. \`original\` 必须是原文里**逐字精确存在**的子串（建议带够上下文以保证唯一匹配）；
3. \`replacement\` 的语气、人称和口语感必须和前后句严丝合缝，不要冒出解释腔或书面腔。
返回严格 JSON：{"patches":[{"original":"原文精确子串","replacement":"修改后子串"}]}。`;

/**
 * Clean web-novel paragraph & dialogue formatting (pure deterministic, zero AI).
 * - Preserves deliberate blank lines and paragraph breaks.
 * - Splits glued multi-turn dialogue cleanly onto separate paragraphs so
 *   characters' lines breathe like a real Chinese web novel.
 * - Never breaks inside an open quotation mark.
 */
export function formatNovelParagraphs(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) return "";

  const outLines: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    // Smart Chinese web-novel breaks (never splits a speaker's quote from their own action tag like `他说，“...”`):
    // 1) Closing quote directly followed by another opening quote: ”“ -> ”\n“
    // 2) Sentence terminator followed by an opening quote starting a new turn: 。“ -> 。\n“
    //    (skip when preceded by a dialogue tag comma `，` — those stay joined)
    // 3) Closing quote + sentence end followed by narration that does NOT lead into the same speaker's next quote
    const split = line
      .replace(/”\s*“/g, "”\n“")
      .replace(/([。！？!?]”)\s*(?![^。\n]{0,18}[，,：:]\s*“)(?=[^\s”’）)])/g, "$1\n")
      .replace(/([。！？!?])\s*(?=“)/g, "$1\n");

    for (const part of split.split("\n")) {
      const t = part.trim();
      if (t) outLines.push(t);
    }
  }

  return outLines.join("\n\n");
}

export function analyzeProseRhythm(text: string): ProseRhythmReport {
  const cleaned = text.trim();
  const sentences = cleaned
    .split(/[。！？!?]+/)
    .map((s) => s.replace(/[\s“”"‘’']/g, ""))
    .filter((s) => s.length >= 2);

  const lens = sentences.map((s) => s.length);
  const count = lens.length;
  const avgLen = count ? lens.reduce((a, b) => a + b, 0) / count : 0;
  const variance = count
    ? lens.reduce((acc, n) => acc + (n - avgLen) ** 2, 0) / count
    : 0;
  const stdDev = Math.sqrt(variance);
  const minLen = count ? Math.min(...lens) : 0;
  const maxLen = count ? Math.max(...lens) : 0;

  // Catch accidental multilingual slips like "biasanya" inside Chinese prose
  const ignoredTokens = new Set(["APP", "PPT", "PDF", "VIP", "CEO", "ATM", "BMW", "SUV", "KTV", "POS", "SIM", "USB", "GPS", "WiFi", "OK", "ID", "IP", "A4", "A3", "B1", "B2"]);
  const foreignTokens = Array.from(
    new Set(
      (cleaned.match(/[a-zA-Z]{3,}/g) ?? []).filter((w) => !ignoredTokens.has(w) && !ignoredTokens.has(w.toUpperCase())),
    ),
  ).slice(0, 8);

  let cadenceHint = "句长参差度正常";
  if (count >= 8 && stdDev < 9) {
    cadenceHint = "偏齐整短句（建议混入长句与口语碎片，打散均匀节拍）";
  } else if (count >= 8 && stdDev >= 14) {
    cadenceHint = "长短句落差充足（接近真人连载呼吸感）";
  }

  return {
    sentenceCount: count,
    avgLen: Number(avgLen.toFixed(1)),
    stdDev: Number(stdDev.toFixed(1)),
    minLen,
    maxLen,
    foreignTokens,
    cadenceHint,
  };
}

export async function humanizeChapter(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
  options: {
    voice?: VoicePresetKey;
    mode?: "rebeat" | "rewrite";
    styleSample?: string;
    authorNote?: string;
  } = {},
): Promise<HumanizeResult> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);
  const original = chapter.content.trim();
  if (original.length < 100) {
    throw new Error("本章正文太短，至少先写或生成 100 字再做换人味润色。");
  }

  const voiceKey: VoicePresetKey = options.voice && options.voice in VOICE_PRESETS
    ? options.voice
    : "street_dry";
  const mode = options.mode ?? "rebeat";
  const preset = VOICE_PRESETS[voiceKey];
  const styleSample = options.styleSample?.trim() ?? "";

  let factSource = original;
  let sourceLabel = "待重写的初稿（保住全部事实、时间线、金额与情节转折）";

  // De-anchoring path: strip prose into dry factual beats FIRST so the writer model
  // CANNOT copy original sentences/clause order verbatim!
  if (mode === "rebeat") {
    const beatsRes = await callChat(
      provider,
      [
        { role: "system", content: DEANCHOR_BEATS_SYSTEM },
        {
          role: "user",
          content: `请将下面这章正文抽离为干巴巴的客观事实条目（不要保留比喻、修饰和原句腔调）：\n\n${original}`,
        },
      ],
      {
        temperature: 0.2,
        maxTokens: 6144,
        timeoutMs: 120_000,
        label: `M2① 去锚定抽事实条目（第 ${chapter.chapter_no} 章）`,
      },
    );
    if (beatsRes.text.trim().length > 80) {
      factSource = beatsRes.text.trim();
      sourceLabel = "本章干货事实清单（没有原句包袱，请完全用你自己的新句子和活人口气重新写出一章完整正文，约 2,200–3,000 字）";
    }
  }

  const userPrompt = [
    `书名：《${detail.book.title}》 第 ${chapter.chapter_no} 章《${chapter.title}》`,
    `\n【目标腔调：${preset.label}】\n${preset.prompt}`,
    styleSample
      ? `\n【作者个人文风样板（只学句式长度、标点节奏与口吻，不要抄内容）】\n${styleSample.slice(0, 1800)}`
      : "",
    options.authorNote?.trim() ? `\n【作者额外要求】\n${options.authorNote.trim()}` : "",
    `\n【${sourceLabel}】\n${factSource}`,
    `\n全程使用纯正自然的中文（绝对不要夹杂外语单词）。请写出长短句自然错落、对话像真人说话、带点主角实在算盘的连载正文。直接输出正文。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callChat(
    provider,
    [
      { role: "system", content: HUMANIZE_SYSTEM },
      { role: "user", content: userPrompt },
    ],
    {
      temperature: 0.8,
      maxTokens: 12288,
      timeoutMs: 150_000,
      label: mode === "rebeat"
        ? `M2② 脱稿重讲（${preset.label} · 第 ${chapter.chapter_no} 章）`
        : `M2 换人味重写（${preset.label} · 第 ${chapter.chapter_no} 章）`,
    },
  );

  const humanized = formatNovelParagraphs(res.text.trim());
  if (humanized.length < 120) {
    throw new Error("换人味重写返回内容过短，未覆盖原稿。");
  }

  const saved = store.saveChapter(slug, chapter.id, {
    title: chapter.title,
    content: humanized,
    expectedRev: chapter.rev,
    source: "ai_apply",
  });

  return {
    chapter: saved.chapter,
    original,
    humanized,
    wordCount: saved.chapter.word_count,
    voice: voiceKey,
    providerName: res.providerName,
    model: res.model,
  };
}

export async function auditChapterFacts(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
): Promise<ChapterFactAudit> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);
  const text = chapter.content.trim();
  if (text.length < 60) {
    throw new Error("本章正文太短，先写完再做事实与算术体检。");
  }

  const c = detail.contract;
  const setup = c
    ? `【核心设定参考】卖点：${c.hook}｜主角弱点/代价：${c.protagonist_flaw}`
    : "";

  const ledger = extractNumericLedger(text);
  const userPrompt = [
    `书名：《${detail.book.title}》 第 ${chapter.chapter_no} 章《${chapter.title}》`,
    setup,
    ledger ? `\n${ledger}` : "",
    `\n【正文（请结合上方程序硬账逐字核查人物指代、时间相减、金额前后一致性、错别字与重复台词）】\n${text.slice(0, 14000)}`,
    `\n返回严格 JSON（务必先填写 checkedLedger 列出你核对过的每笔账和时间差，再填 issues）。`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await callStructured(
    provider,
    FACT_AUDIT_SYSTEM,
    userPrompt,
    ChapterAuditSchema,
    {
      temperature: 0.15,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 发稿前事实与算术体检（第 ${chapter.chapter_no} 章）`,
    },
  );

  return {
    score: res.data.score,
    summary: res.data.summary,
    ...(res.data.checkedLedger ? { checkedLedger: res.data.checkedLedger } : {}),
    issues: (res.data.issues ?? []).map((it) => ({
      ...it,
      severity: it.severity ?? "medium",
    })),
    auditorName: res.providerName,
    auditorModel: res.model,
    checkedAt: new Date().toISOString(),
  };
}

export async function applyChapterFixes(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
  issues: ChapterFactIssue[],
): Promise<ApplyFixesResult> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);
  if (issues.length === 0) throw new Error("没有需要应用的修改项");

  const issueLines = issues
    .map(
      (it, i) =>
        `${i + 1}. [${it.kind}] 问题：${it.problem}\n   原文参考：「${it.quote}」\n   修改建议：${it.fixHint}`,
    )
    .join("\n");

  const userPrompt = [
    `【当前章节正文】\n${chapter.content}`,
    `\n【待精准修复的问题清单（只改这几处，绝不动其余文字）】\n${issueLines}`,
    `\n请返回严格 JSON：{"patches":[{"original":"原文中逐字精确存在的片段","replacement":"修改后片段"}]}`,
  ].join("\n");

  const res = await callStructured(
    provider,
    APPLY_FIXES_SYSTEM,
    userPrompt,
    ApplyFixesSchema,
    {
      temperature: 0.2,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 精准应用体检修复（${issues.length} 条 · 第 ${chapter.chapter_no} 章）`,
    },
  );

  let updatedText = chapter.content;
  let appliedCount = 0;
  const appliedPatches: AppliedFixItem[] = [];

  for (const p of res.data.patches) {
    const orig = p.original.trim();
    if (orig && updatedText.includes(orig)) {
      updatedText = updatedText.replace(orig, p.replacement);
      appliedCount += 1;
      appliedPatches.push({ original: orig, replacement: p.replacement, applied: true });
    } else {
      appliedPatches.push({ original: orig, replacement: p.replacement, applied: false });
    }
  }

  if (appliedCount === 0) {
    throw new Error("未能在原文中精确匹配到待替换句子（可能原文刚被手改），请重新体检后再应用。");
  }

  const saved = store.saveChapter(slug, chapter.id, {
    title: chapter.title,
    content: updatedText,
    expectedRev: chapter.rev,
    source: "ai_apply",
  });

  return {
    chapter: saved.chapter,
    appliedCount,
    patches: appliedPatches,
    providerName: res.providerName,
    model: res.model,
  };
}

/**
 * Blind-Read Simulator (from docs/网文深层机制与AI融合架构.md):
 * Strictly blinds out contract, outline, and worldbuilding notes —
 * reads ONLY the raw chapter prose as an impatient reader scrolling free chapters!
 */
export async function blindReadChapter(
  store: LibraryStore,
  provider: ModelProvider,
  slug: string,
  chapterId: string,
): Promise<BlindReadReport> {
  const detail = store.getBookDetail(slug);
  if (!detail) throw new Error(`Book not found: ${slug}`);
  const chapter = detail.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new Error(`Chapter not found: ${chapterId}`);
  const text = chapter.content.trim();
  if (text.length < 80) {
    throw new Error("本章正文太短，至少先写 80 字再做盲读体检。");
  }

  const res = await callStructured(
    provider,
    BLIND_READ_SYSTEM,
    `请以没耐心的手机路人读者视角盲读这章正文（不看任何大纲设定）：\n\n${text.slice(0, 12000)}\n\n返回严格 JSON：{"keepReadingScore":1-10,"dropOffQuote":"最先想划走的原句","dropOffReason":"大白话原因","missingElements":["..."],"hookRewrites":[{"angle":"视角名","opening":"前250字强钩子新开头"},{"angle":"...","opening":"..."}]}`,
    BlindReadSchema,
    {
      temperature: 0.72,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `M2 路人盲读与强钩子急救（第 ${chapter.chapter_no} 章）`,
    },
  );

  return {
    keepReadingScore: res.data.keepReadingScore,
    dropOffQuote: res.data.dropOffQuote,
    dropOffReason: res.data.dropOffReason,
    missingElements: res.data.missingElements ?? [],
    hookRewrites: res.data.hookRewrites,
    readerName: res.providerName,
    readerModel: res.model,
    checkedAt: new Date().toISOString(),
  };
}
