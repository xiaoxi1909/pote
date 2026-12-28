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
每条方向必须包含 3–5 个大白话动作细纲（谁在什么地方做了什么、结果如何），读完就能直接开写正文。`;

const SKELETON_SYSTEM = `你是注重现场感、因果严密与人物算计的网文主笔。
请严格依据导演拍板的细纲和已有前情，写出**完整一章正文（约 2,400–3,200 字）**：
- 直接从具体时间、地点、动作和对话落笔，让读者像站在现场看一场戏；
- 人物说话符合各自的利益立场与潜台词，用动作、停顿、报价和细节体现心理，而不是长篇独白解释设定；
- 时间线、金额、身份权限和道具位置严格前后一致；
- 章末落在具体变化或新悬念上，让人想立刻点下一章。
直接输出正文纯文本（可用自然段分隔，不要输出标题、说明或 Markdown 修饰）。`;

const POLISH_SYSTEM = `你是审美挑剔的文学与网文精修编辑。
你会收到一章已经搭好骨架的初稿，请做**第二遍镜头级润色**：
- 保住原稿里所有人物、时间、金额、事实、情节转折和章末钩子，一个关键数字都不要改动；
- 把说明式旁白改成看得见的动作、物件、声响和微表情；
- 把生硬对白改得更像真人在利益博弈里说话（短句、留半句、抢话头、避实就虚）；
- 删掉冗余过渡和空洞抒情，让节奏干净利落、读起来有呼吸感；
- 保持篇幅充实（约 2,200–3,400 字）。
直接输出润色后的完整正文纯文本，不要输出解释或备注。`;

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
    `\n请写出第 ${chapter.chapter_no} 章完整正文初稿（约 2,400–3,200 字）。`,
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
      temperature: 0.78,
      maxTokens: 12288,
      timeoutMs: 150_000,
      label: `M2① 动作与冲突骨架（第 ${chapter.chapter_no} 章）`,
    },
  );
  const skeleton = pass1.text.trim();

  let polished = skeleton;
  if (!options.skipPolish && skeleton.length > 200) {
    const pass2User = [
      `书名：《${detail.book.title}》 第 ${chapter.chapter_no} 章《${options.planOverride?.title || chapter.title}》`,
      ctx.tasteText ? `\n【作者品味偏好】\n${ctx.tasteText}` : "",
      `\n【第一遍初稿（保留全部事实、数字、时间线与转折）】\n${skeleton}`,
      `\n请做第二遍镜头级润色，直接输出最终正文。`,
    ]
      .filter(Boolean)
      .join("\n");

    const pass2 = await callChat(
      provider,
      [
        { role: "system", content: POLISH_SYSTEM },
        { role: "user", content: pass2User },
      ],
      {
        temperature: 0.72,
        maxTokens: 12288,
        timeoutMs: 150_000,
        label: `M2② 去味与镜头润色（第 ${chapter.chapter_no} 章）`,
      },
    );
    if (pass2.text.trim().length > 200) {
      polished = pass2.text.trim();
    }
  }

  const nextTitle = options.planOverride?.title?.trim() || chapter.title;
  const savedResult = store.saveChapter(slug, chapter.id, {
    title: nextTitle,
    content: polished,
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
    polished,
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
