import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box v2 ("野火种盲盒 · 分赛道公理引擎")
//
// Fixes the 3 root defects found in live testing:
// 1. Strict genre separation: 都市脑洞 ≠ 玄幻脑洞 ≠ 仙侠修真 (each has its
//    own creative engine, emotional payoff, and completely separate motif pool).
// 2. Single-axiom twist (NOT random "noun + superglue + fantasy noun" mashups)
//    so sparks feel like real novel premises with causal room to grow 100+ ch.
// 3. Per-slot non-repeating motif dimensions + Critic death lines for:
//    - 2-second slapstick gags / forced modern-office-in-cultivation jokes
//    - Same-motif clustering (e.g. 3 "飞升" sparks in one batch)
//    - Genre drift (e.g. 玄幻脑洞 drifting into 宗门/飞升/渡劫)
// ---------------------------------------------------------------------------

export interface GenreSparkEngine {
  genre: string;
  corePleasure: string;
  worldFeel: string;
  notThis: string;
  motifs: readonly string[];
  axiomLenses: readonly string[];
}

export const GENRE_SPARK_ENGINES: Record<string, GenreSparkEngine> = {
  都市脑洞: {
    genre: "都市脑洞",
    corePleasure: "现代生活零门槛代入 + 一条反常识新规则/异变带来的即刻爽感、幽默或细思极恐",
    worldFeel: "高楼地铁、手机支付、现代职业、城市夜生活、普通人真实欲望（钱、面子、时间、安全、关系）",
    notThis: "不要写成修仙宗门、异界大陆，也不要强行硬凑不合逻辑的命题作文",
    motifs: [
      "睡眠、梦境与清醒时间",
      "钱财、账目与运气的真实等价物",
      "现代人的技能、天赋与隐藏评分",
      "社交关系、谎言与好感度的具现",
      "城市折叠空间与夜间异常规矩",
      "科技、算法、数据与现实错位",
      "记忆读写、遗忘代价与旧物回响",
      "灾难预警、避祸选择与命运博弈",
      "普通职业里的隐藏超凡生态",
      "动物、植物或城市角落的隐秘秩序",
      "情绪、遗憾与执念变成可交换资源",
      "群体常识里的细微裂痕",
    ],
    axiomLenses: [
      "如果一条人人以为理所当然的现代常识，唯独缺了一块规则拼图",
      "如果某个抽象的人类代价或收益，突然有了可以直接碰触和交易的实体",
      "如果主角意外拿到了一个“看起来很鸡肋甚至丢人、但顺着人性一用就炸裂”的小权限",
      "如果某类日常行为在深夜或特定人群里，其实一直在跟另一套真实规则对接",
      "如果主角的生存目标与主流社会完全反着来，越违背常识越能赚大钱/活得久",
      "如果一个微小但无法解释的反常现象，一步步揭开整座城市一直在隐瞒的大秘密",
    ],
  },
  玄幻脑洞: {
    genre: "玄幻脑洞",
    corePleasure: "包罗万象的东方/异界奇观 + 力量体系、规则机制、种族血脉、神魔、宗门、王朝、禁区等任一维度的狂野错位与爽赢升级",
    worldFeel: "玄幻是大类（包含仙侠修真只是其一支）——既可以写宗门、飞升、丹符剑修，也可以写王朝军团、古老神魔、血脉异兽、禁区遗迹、序列职业、深渊海国、天穹裂隙；关键是**同批光谱拉满，绝不要满屏扎堆同一个意象（比如全都在写飞升或测灵碑）**",
    notThis: "不要把现代职场段子（PPT/罚款/朋友圈/麻将）硬糊上去；不要整批 10 条里有一半都在写同一个题材（如全员飞升）",
    motifs: [
      "力量体系或升级路径的狂野错位",
      "血脉、图腾、种族与异兽的奇异进化",
      "神明、信仰、香火与祭祀规则的反转",
      "禁区、灾厄生态与诡异遗迹的生存法则",
      "王朝军团、边关战争与王权代价",
      "宗门、师承或飞升机制的反常真相（同批最多占1-2席）",
      "天赋、序列、词条与反向副作用",
      "古器、骸骨、城邦或大陆自身的活物意志",
      "亡者、英灵、历史残影与时间断层",
      "黑市、佣兵、异族商路与禁忌贸易",
      "天灾纪元、太阳/月亮/季节的异界法则",
      "召唤、契约、共生与反噬机制",
      "被篡改过的世界真相与创世遗留漏洞",
    ],
    axiomLenses: [
      "把这个世界最崇高、最不容置疑的一条力量/信仰公理，轻轻拧歪一格",
      "把原本最凶险、人人避之不及的灾厄/污染/废血脉，变成另一种全新的进化阶梯",
      "揭开神明、王座或历史传说背后一个让人头皮发麻却又自洽的残酷/荒诞真相",
      "设计一条跟传统“打怪升级”完全反过来的成长方式——代价极有趣、收益极炸裂",
      "让一个原本死去的宏大存在（巨兽、王朝、神国、古战场）以意想不到的方式继续运转",
      "让两个完全不相容的异界生态/法则撞到一起，主角恰好站在唯一能两头通吃的缝隙里",
    ],
  },
  仙侠修真: {
    genre: "仙侠修真",
    corePleasure: "玄幻之下的专属子分支：求长生、问大道、因果债偿、宗门/散修与仙凡之隔的清冷余韵与烟火诡谲（有仙气、有宿命、有人情冷暖）",
    worldFeel: "山海志怪、古老坊市、散修棚户、宗门古观、剑修红尘、符箓阵道、香火阴神、仙凡界线（不包含西幻骑士/序列职业/异界机械等非修真玄幻元素）",
    notThis: "不要满嘴现代互联网烂梗（PPT/KPI/打卡/微信），不要跑去写非修真的西幻/序列/巨舰，也不要整批扎堆只写“飞升台/测灵石”——修真还有长生、因果、道心、丹符、散修、山海精怪！",
    motifs: [
      "长生的真实代价与人性渐失",
      "因果债务、许愿还愿与替死契约",
      "山海精怪、古木邪祠与人间香火",
      "散修底层烟火气与残缺古术",
      "师徒、道侣、同门之间难解的执念",
      "丹毒、符纹、阵眼里的邪门道韵",
      "仙凡隔阂与凡人视角下的诡异仙门",
      "剑道、心魔、问心劫里的反常真意",
      "寿元买卖、转世残魂与旧日故人",
      "被遗忘的小宗门与没落神祇",
      "借假修真、窃取天机与伪装成仙",
      "天地灵气枯竭或变质后的修仙百态",
    ],
    axiomLenses: [
      "顺着修真者最在乎的“长生/大道/因果”，埋进一个既有仙气又让人心里一凉的反常真相",
      "让凡人习以为常的一件民俗/生计，在修士眼里其实是截然不同的大道秘法",
      "让一件修行代价变成人与人之间撕扯不断的恩怨与温情（不是干巴巴的系统数值）",
      "从一个不起眼的小人物/残缺手艺切入，窥见整个仙界或古史被遮住的暗角",
      "把“问心/渡心魔/立道誓”变成真正有血有肉、需要用选择去扛的诡异规矩",
      "让修行界里一条人人都照做的古老仪轨，突然显露出它当初根本不是给人修仙用的",
    ],
  },
  悬疑灵异: {
    genre: "悬疑灵异",
    corePleasure: "日常里的毛骨悚然、规则诡异感、层层抽丝剥茧的智斗与求生压迫",
    worldFeel: "夜班场所、老旧村落、凶宅遗物、民俗禁忌、城市怪谈、档案卷宗",
    notThis: "不要写成无厘头搞笑，也不要只丢一句听不懂的空洞谜语",
    motifs: [
      "失踪与“多了出来的那个人”",
      "老宅、祠堂与被篡改的族谱",
      "夜班规则与活人看不见的班表",
      "遗物、旧照片与重复出现的死因",
      "记忆漏洞与自我怀疑",
      "民俗禁忌背后的真实庇护逻辑",
      "凶案现场不合常理的时间或证物",
      "封闭空间里的猜忌与替身",
    ],
    axiomLenses: [
      "99% 都是正常到乏味的日常，只有 1 个物理/逻辑细节根本说不通",
      "一条用来“保护活人”的老规矩，其实一直在保护另一样东西",
      "主角越努力按常识自救，越一步步帮真正的幕后存在补全了最后一块拼图",
      "把大家最害怕的诡异源头，和一个无法割舍的亲人/秘密死死绑在一起",
    ],
  },
  科幻末世: {
    genre: "科幻末世",
    corePleasure: "高概念压迫感、资源与文明重启、硬核脑洞与人类底线抉择",
    worldFeel: "避难所、废土车队、轨道空间站、生态穹顶、AI城邦、星舰残骸",
    notThis: "不要套成披着科幻皮的古装宗门",
    motifs: [
      "人类记忆/意识备份的伦理错位",
      "AI与人类的反向驯化关系",
      "末世稀缺资源的新货币形态",
      "时间异常、信号延迟与跨时代联络",
      "变异生态与人类退化/异化",
      "避难所阶层与谎言维系的文明",
    ],
    axiomLenses: [
      "一项本来为了拯救人类的技术，在运转一百年后长出了意想不到的畸形社会",
      "幸存者一直死守的铁律，恰恰是把他们锁死在末世里的元凶",
      "来自遥远未来或深空的极短信号，正在一点点改写当下所有人的选择",
    ],
  },
  历史架空: {
    genre: "历史架空",
    corePleasure: "真实质感、权谋博弈、草根翻盘与鲜活群像烟火气",
    worldFeel: "王朝更迭、边关军镇、科举官场、市井漕运、世家门阀",
    notThis: "不要写得像无脑背历史课本或小学生过家家",
    motifs: [
      "王朝暗账、粮饷与边关危局",
      "科举舞弊、门阀博弈与寒门突围",
      "市井奇技、商帮垄断与盐铁暗战",
      "皇陵密档、替身皇帝与史官春秋笔",
      "荒年救灾、流民起事与乱世秩序",
    ],
    axiomLenses: [
      "一个小人物凭着极扎实的门道或见识，撬动了大人物根本看不懂的死局",
      "历史上某句轻描淡写的记载，背后的真实内情荒诞又惊人",
      "用完全合乎古代人情逻辑的方式，把一个看似必死的烂摊子盘活",
    ],
  },
  轻喜剧日常: {
    genre: "轻喜剧日常",
    corePleasure: "活色生香的人设反差、嘴毒心软的日常碰撞、让人会心一笑的温暖小荒诞",
    worldFeel: "合租小院、老街店铺、校园社团、奇葩邻里、创业小队",
    notThis: "不要硬拗生硬网络段子",
    motifs: [
      "极度反差的人设被迫同居或搭档",
      "小误会滚成全街围观的大场面",
      "嘴上最抠最损、实际最护短的日常",
      "一本正经干一件极不靠谱的小事",
      "动物/邻里视角下的奇葩人类观察",
    ],
    axiomLenses: [
      "两个画风完全相反的活宝，偏偏在某件小事上达成了离谱的默契",
      "主角想极力维持一个体面人设，却天天被最意想不到的细节拆台",
    ],
  },
};

export interface WildCollision {
  index: number;
  genre: string;
  /** Motif dimension (also populates `anchor` for UI compatibility & deduplication) */
  anchor: string;
  /** Axiom lens (also populates `twist`) */
  twist: string;
  /** Emotional temperature so a batch isn't 9/9 grimdark */
  tone: string;
}

export interface WildSpark {
  id: string;
  genre: string;
  spark: string;
  hookLabel: string;
  /** One crisp playable protagonist handle / Day-1 action (prevents museum-exhibit lore!) */
  firstAction: string;
  /** Emotional temperature tag */
  tone: string;
  anchor: string;
  twist: string;
  freshnessScore: number;
  verdict: string;
  killed: boolean;
}

export interface WildSparkResult {
  fresh: WildSpark[];
  killed: WildSpark[];
  providerName: string;
  model: string;
  generatedAt: string;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function resolveEngine(genre: string): GenreSparkEngine {
  return (
    GENRE_SPARK_ENGINES[genre] ??
    (genre.includes("玄幻")
      ? GENRE_SPARK_ENGINES["玄幻脑洞"]!
      : genre.includes("仙侠") || genre.includes("修真")
        ? GENRE_SPARK_ENGINES["仙侠修真"]!
        : GENRE_SPARK_ENGINES["都市脑洞"]!)
  );
}

/**
 * Pure deterministic slot planner:
 * - Strictly separates genre engines (都市脑洞 ≠ 玄幻脑洞 ≠ 仙侠修真!).
 * - Assigns a DIFFERENT motif dimension to each slot of the same genre so
 *   sparks can NEVER cluster on the same trope (like 3 "飞升" cards in a row).
 */
const TONE_PALETTE = [
  "痛快爽赢（主角直接占大便宜、亮手艺、越玩越富）",
  "轻快奇趣（画面明亮奇妙、带点幽默与新鲜感）",
  "热血燃感（逆境破局、硬刚强敌、燃点足）",
  "诡秘悬念（毛骨悚然但逻辑严密、越查越深）",
  "反差幽默（正经大场面里冒出令人会心一笑的歪理）",
  "史诗奇观（宏大苍凉、世界格局震撼）",
] as const;

export function rollWildCollisions(
  genres: string[],
  count = 15,
  avoidAnchors: string[] = [],
): WildCollision[] {
  const activeGenres =
    genres.length > 0 ? genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const avoidSet = new Set(avoidAnchors.map((a) => a.trim()).filter(Boolean));
  const usedByGenre = new Map<string, Set<string>>();
  const lensCursor = new Map<string, number>();
  const shuffledLenses = new Map<string, string[]>();
  const shuffledTones = shuffle(TONE_PALETTE);
  const out: WildCollision[] = [];

  for (let i = 0; i < count; i++) {
    const g = activeGenres[i % activeGenres.length]!;
    const engine = resolveEngine(g);
    const used = usedByGenre.get(engine.genre) ?? new Set<string>();
    usedByGenre.set(engine.genre, used);

    // Prefer motifs not used in this batch AND not seen recently
    const fresh = shuffle(
      engine.motifs.filter((m) => !used.has(m) && !avoidSet.has(m)),
    );
    const fallback = shuffle(engine.motifs.filter((m) => !used.has(m)));
    const motif = fresh[0] ?? fallback[0] ?? shuffle(engine.motifs)[0]!;
    used.add(motif);

    if (!shuffledLenses.has(engine.genre)) {
      shuffledLenses.set(engine.genre, shuffle(engine.axiomLenses));
    }
    const lenses = shuffledLenses.get(engine.genre)!;
    const cursor = lensCursor.get(engine.genre) ?? 0;
    lensCursor.set(engine.genre, cursor + 1);
    const lens = lenses[cursor % lenses.length]!;
    const tone = shuffledTones[i % shuffledTones.length]!;

    out.push({ index: i, genre: engine.genre, anchor: motif, twist: lens, tone });
  }
  return out;
}

const RawSparkBatchSchema = z.object({
  sparks: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: z.string().min(1).max(20),
        spark: z.string().min(1).max(120),
        firstAction: z.string().min(1).max(60),
      }),
    )
    .min(1),
});

const CriticBatchSchema = z.object({
  reviews: z
    .array(
      z.object({
        index: z.number().int().min(0),
        freshnessScore: z.number().int().min(1).max(10),
        killed: z.boolean(),
        verdict: z.string().min(1).max(80),
      }),
    )
    .min(1),
});

const DIVERGE_SYSTEM = `你是极懂各大网文赛道区隔与连载可玩性的顶尖脑洞主笔。
【灵感不是大纲，也不是拼贴段子，更不是冷冰冰的博物馆背景展签！】
你只写 **1 句 22–52 字的鲜活火种 + 1 句 10–24 字「主角第 1 天就能干嘛」的行动抓手**！

最关键的四大铁律：
1. **理清包含关系与赛道边界**
   - 「都市脑洞」：现代都市日常里的反常识规则/能力/异变，零门槛秒懂、有趣或细思极恐；
   - 「玄幻脑洞」：**大类（包含仙侠修真作为其中一支）**——可以写宗门、飞升、渡劫，**但绝不能只写宗门和飞升**，要同批铺开王朝军团、神明祭祀、血脉异兽、禁区遗迹、序列词条、异界真相、黑市贸易等多维奇观；
   - 「仙侠修真」：**玄幻之下的子分支**——聚焦长生、大道、因果债、宗门/散修、山海精怪、丹符阵剑、仙凡之隔（不含西幻/序列/非修真玄幻元素，也别塞现代职场烂梗）。
2. **用词贴合世界质感**：玄幻/仙侠里用“灯油簿 / 燃灯录”而不是汽车味的“油耗账册”；避免现代办公词出戏。
3. **打破单一揭秘句式 & 暗黑扎堆**：严格按每个槽位分配的【情绪温度】去写！不要满屏都是“世人以为 X，其实 Y”和黑雨/尸身/流血，要让爽快、奇趣、幽默、燃感和诡秘各占席位！
4. **必须有可玩的行动抓手（firstAction）**：说清主角第 1 章立刻能干的一件具体小事/占便宜/破局动作（例如“提着锤子连夜砸了三座野庙逼神还寿”），绝不交空洞背景板！

返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"3-7字短标签","spark":"22-52字真能开书的脑洞火种","firstAction":"10-24字主角第1天干的具体动作"}]}。`;

const CLICHE_CRITIC_SYSTEM = `你是看过三千本起点/番茄/知乎网文、冷血毒舌的首席筛稿责编。
你的唯一任务：**把一批 1 句话火种里所有老套、段子化、硬凑、串赛道、背景展签化、或同批撞题的货色无情毙掉！**

五条必杀线（踩中任意一条直接 killed=true，score ≤ 5）：
1. **段子/强力胶拼贴**：把两个不搭的词硬粘一起只能笑 2 秒、撑不住长篇（如修真打麻将/填PPT/点赞谈条件）；
2. **命题硬凑 / 逻辑断裂**：前提压根不成立、一眼闻出 AI 在硬凑词语；
3. **越界/失味**：玄幻包含修真（所以标着「玄幻脑洞」写宗门或飞升**允许**，不许误杀！），但反过来标着「仙侠修真」却写成西幻骑士/序列机械/满嘴现代职场笑话 → 毙！
4. **同批撞题 / 扎堆单一元素**：如果同批里出现 2 条以上扎堆同一个核心意象（例如连续 3 条都在写飞升、都在写雷劫、都在写测灵石），**只留最绝的那 1 条，其余全部 killed=true 并注明“与第X条撞题”！**
5. **纯背景展签（不能动笔）**：如果 \`firstAction\` 空泛无力（如“主角开始调查真相”），说明它只是世界观词条、不是可连载的小说火种 → 扣分或毙掉！

评分标准：
- 1–5 分：killed=true（毙掉，宁缺毋滥，通常毙掉 35%–55%）
- 6–7 分：勉强可看，有点味道
- 8–10 分：真正好玩、画面鲜活、主角第 1 天动作带劲、且明显能顺着规则越滚越大的长篇火种！
verdict 用一句直白毒舌人话（≤24 字）。确保输入的每个 index 都有对应评价。
返回严格 JSON：{"reviews":[{"index":0,"freshnessScore":7,"killed":false,"verdict":"..."}]}。`;

export async function generateWildSparks(
  provider: ModelProvider,
  options: {
    genres: string[];
    count?: number;
    avoidAnchors?: string[];
    moodHint?: string;
  },
): Promise<WildSparkResult> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }

  const count = Math.min(18, Math.max(6, options.count ?? 15));
  const collisions = rollWildCollisions(options.genres, count, options.avoidAnchors ?? []);

  // Include explicit per-genre guidecards so the model deeply respects 都市脑洞 vs 玄幻脑洞 vs 仙侠修真!
  const uniqueGenres = [...new Set(collisions.map((c) => c.genre))];
  const engineGuide = uniqueGenres
    .map((g) => {
      const e = resolveEngine(g);
      return `【${e.genre}】核心快感：${e.corePleasure}｜舞台质感：${e.worldFeel}｜切忌：${e.notThis}`;
    })
    .join("\n");

  const slotLines = collisions
    .map(
      (c) =>
        `[${c.index}] 赛道=${c.genre} ｜ 温度=${c.tone} ｜ 母题=${c.anchor} ｜ 切口=${c.twist}`,
    )
    .join("\n");

  const divergePrompt = [
    `以下是本次勾选的赛道边界（各赛道味道必须截然不同，绝不串味）：\n${engineGuide}`,
    `\n请严格按下方 ${collisions.length} 个互不撞题的槽位，各自写 1 条 **22–52 字、能真正长成一本好小说（而不是 2 秒段子）** 的超短火种，并配上 1 句主角第 1 天就能动手的 \`firstAction\`：\n${slotLines}`,
    options.moodHint?.trim() ? `\n【作者口味提示】${options.moodHint.trim()}` : "",
    `\n返回严格 JSON：{"sparks":[...${collisions.length}条]}。注意：不要满批套用“世人以为X其实Y”的同一句式！`,
  ]
    .filter(Boolean)
    .join("\n");

  const divergeRes = await callStructured(
    provider,
    DIVERGE_SYSTEM,
    divergePrompt,
    RawSparkBatchSchema,
    {
      temperature: 0.84,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `野火种盲盒 ① 分赛道多温度发散（${uniqueGenres.join("/")} · ${collisions.length}槽）`,
    },
  );

  const byIdx = new Map(divergeRes.data.sparks.map((s) => [s.index, s]));
  const aligned = collisions
    .map((c) => {
      const hit = byIdx.get(c.index);
      if (!hit) return null;
      return {
        ...c,
        hookLabel: hit.hookLabel.trim(),
        spark: hit.spark.trim(),
        firstAction: hit.firstAction.trim(),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (aligned.length === 0) {
    throw new Error("本轮发散未返回有效火种，请重试");
  }

  const criticPrompt = [
    `以下是刚生成的 ${aligned.length} 条分赛道超短火种，请按五条必杀线（段子硬拼 / 逻辑断裂 / 越界失味 / 同批撞题 / 纯背景展签无行动抓手）无情筛稿：`,
    aligned
      .map(
        (a) =>
          `[${a.index}]（${a.genre} · ${a.tone.split("（")[0]}）${a.hookLabel}：${a.spark} ｜ 第1天动作：${a.firstAction}`,
      )
      .join("\n"),
    `\n请按 index 逐条返回严格 JSON：{"reviews":[...]}。记住：玄幻脑洞包含修真（宗门/飞升允许，不许误杀）；但仙侠修真不得混入非修真西幻/现代职场梗；任何同批扎堆同一个意象（如连续多条飞升/雷劫）只留最强 1 条！`,
  ].join("\n");

  const criticRes = await callStructured(
    provider,
    CLICHE_CRITIC_SYSTEM,
    criticPrompt,
    CriticBatchSchema,
    {
      temperature: 0.15,
      maxTokens: 8192,
      timeoutMs: 90_000,
      label: `野火种盲盒 ② 毒舌责编筛老梗/查撞题/查可玩性（${aligned.length}条）`,
    },
  );

  const reviewByIdx = new Map(criticRes.data.reviews.map((r) => [r.index, r]));
  const all: WildSpark[] = aligned.map((a) => {
    const rev = reviewByIdx.get(a.index);
    const score = rev?.freshnessScore ?? 6;
    const killed = rev ? rev.killed || rev.freshnessScore <= 5 : false;
    return {
      id: randomUUID(),
      genre: a.genre,
      hookLabel: a.hookLabel,
      spark: a.spark,
      firstAction: a.firstAction,
      tone: a.tone.split("（")[0] ?? a.tone,
      anchor: a.anchor,
      twist: a.twist,
      freshnessScore: score,
      verdict: rev?.verdict ?? "通过初筛",
      killed,
    };
  });

  return {
    fresh: all
      .filter((s) => !s.killed)
      .sort((a, b) => b.freshnessScore - a.freshnessScore),
    killed: all
      .filter((s) => s.killed)
      .sort((a, b) => b.freshnessScore - a.freshnessScore),
    providerName: divergeRes.providerName,
    model: divergeRes.model,
    generatedAt: new Date().toISOString(),
  };
}
