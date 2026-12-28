import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box v3 ("野火种盲盒 · 10大情绪底盘 × 3种脑洞引擎")
//
// Synthesized from real serialized benchmark novels:
//   - 《大荒修仙，一天获得一年修为》 (直给爽感 · 6万在读)
//   - 《武道通神：功法必生神级词条》 (繁殖型外挂 + 情感债 · 连载5.7万在读)
//   - 《签到唯一超脱境，你随意，我无敌》 (满级轻蔑反杀 + 永恒信息差 · 7万在读/125万字)
//
// Key design:
// 1. 10 distinct Emotion Engines (far beyond grimdark苦大仇深逆袭!).
// 2. 3 co-equal Brainhole Modes (繁殖型外挂 / 直给爽感派 / 奇观公理反转) so
//    the critic stops killing high-demand mass-appeal爽文 hooks as "too simple".
// 3. Strict taxonomy: 玄幻脑洞 (umbrella) ⊃ 仙侠修真 (subset).
// 4. Every spark carries a playable Day-1 `firstAction` handle.
// ---------------------------------------------------------------------------

export interface EmotionEngineOption {
  key: string;
  label: string;
  desire: string;
}

export const EMOTION_ENGINES: readonly EmotionEngineOption[] = [
  { key: "underdog_rise", label: "苦难逆袭", desire: "吃过的苦、受过的轻视，每一分都百倍算数，让家人/自己彻底翻身" },
  { key: "invincible_flex", label: "满级碾压", desire: "别卷了别熬了，受够窝囊气后摊牌无敌，看瞧不起我的人傻眼" },
  { key: "arbitrage_loot", label: "捡漏暴富", desire: "全场都看走眼扔掉的废品/冷门，我一眼看出天大价值狂赚信息差" },
  { key: "accidental_god", label: "躺平迪化", desire: "我只想混日子图省事，身边人却越脑补越把我当成绝世高人供着" },
  { key: "cautious_safe", label: "苟道稳健", desire: "外界血雨腥风，我躲在安全区里稳稳叠满十成底牌，熬死所有强敌" },
  { key: "puppet_master", label: "幕后操盘", desire: "世界是我的沙盘，暗中放出规则/马甲/传闻，看天下大势力替我打工" },
  { key: "secret_truth", label: "解谜黑幕", desire: "不对劲！习以为常的规则背后藏着一个让人头皮发麻的真相" },
  { key: "fierce_protect", label: "护短救赎", desire: "平时嘴毒抠门怕麻烦，但谁敢碰我护着的人就当场掀桌" },
  { key: "absurd_comedy", label: "搞怪整活", desire: "一本正经用离谱歪理把正经大场面玩崩，爽里带笑让人停不下来" },
  { key: "rival_chess", label: "宿敌智斗", desire: "旗鼓相当的聪明人互踩底线、互相算计又被迫绑在同一条船上" },
] as const;

export interface BrainholeModeOption {
  key: string;
  label: string;
  rule: string;
}

export const BRAINHOLE_MODES: readonly BrainholeModeOption[] = [
  {
    key: "generative",
    label: "繁殖型外挂",
    rule: "规则极简但能不停生出新花样（每换一门新功法/新物品/新敌人/新职业，就随机或定向诞生一条全新机制/词条/权限），天然耐写 100 万字",
  },
  {
    key: "instant_payoff",
    label: "直给爽感派",
    rule: "零理解门槛，书名/一句话就能让普通读者 1 秒懂并暗爽（如稳稳积累、反差暴涨、满级藏拙制造永恒信息差），同时埋好至少 1 个防通胀的多用途或代价钩子",
  },
  {
    key: "axiom_wonder",
    label: "奇观公理反转",
    rule: "轻轻拧歪一条人人深信不疑的世界底层常识，画面震撼、记忆点拉满，且必须给出主角第 1 天就能上手占便宜/破局的具体玩法",
  },
] as const;

export interface GenreSparkEngine {
  genre: string;
  corePleasure: string;
  worldFeel: string;
  notThis: string;
  motifs: readonly string[];
}

export const GENRE_SPARK_ENGINES: Record<string, GenreSparkEngine> = {
  都市脑洞: {
    genre: "都市脑洞",
    corePleasure: "现代生活零门槛代入 + 一条反常识新规则/金手指/信息差带来的即刻爽感、幽默或细思极恐",
    worldFeel: "高楼地铁、手机支付、现代职业、城市夜生活、普通人真实欲望（钱、面子、时间、安全、关系）",
    notThis: "不要写成修仙宗门、异界大陆，也不要强行硬凑不合逻辑的命题作文",
    motifs: [
      "睡眠、梦境与清醒时间",
      "钱财、账目、投资与运气的真实等价物",
      "现代职业、技能评级与隐藏词条",
      "社交关系、谎言与好感度的具现",
      "城市折叠空间与夜间异常规矩",
      "科技、算法、数据与现实错位",
      "记忆读写、遗忘代价与旧物回响",
      "灾难预警、避祸选择与命运博弈",
      "普通人情里的隐藏超凡生态",
      "捡漏、二手市场与鉴定错位",
      "情绪、遗憾与执念变成可交换资源",
      "隐藏大佬与群体常识里的细微裂痕",
    ],
  },
  玄幻脑洞: {
    genre: "玄幻脑洞",
    corePleasure: "包罗万象的东方/异界奇观 + 力量/词条/规则/神魔/宗门/王朝/禁区等任一维度的脑洞与爽赢升级",
    worldFeel: "玄幻是大类（包含仙侠修真只是其一支）——既可以写宗门、飞升、丹符剑修、武馆练体、家族崛起，也可以写王朝军团、古老神魔、血脉异兽、禁区遗迹、序列职业、深渊海国；同批光谱铺开，别全扎堆同一个意象",
    notThis: "不要把现代职场段子（PPT/罚款/朋友圈/麻将）硬糊上去；不要整批大半都在重复同一个意象（如全员飞升）",
    motifs: [
      "武道/修炼/功法的词条与规则变异",
      "时间、寿元、熟练度与逆向积累机制",
      "血脉、图腾、种族与异兽的奇异进化",
      "神明、信仰、香火与祭祀规则的反转",
      "禁区、灾厄生态与诡异遗迹的生存法则",
      "王朝军团、边关战争与王权代价",
      "宗门、师承、收徒或飞升机制的新鲜玩法（同批最多占1-2席）",
      "古器、骸骨、废品捡漏与异宝意志",
      "英灵、历史残影与旧日大能的暗面",
      "黑市、佣兵、异族商路与禁忌贸易",
      "天灾纪元、日月季节的异界法则",
      "隐世/满级主角与世人认知错位",
    ],
  },
  仙侠修真: {
    genre: "仙侠修真",
    corePleasure: "玄幻之下的专属子分支：求长生、问大道、因果债偿、宗门/散修与仙凡之隔的清冷余韵与烟火诡谲（有仙气、有宿命、有人情冷暖）",
    worldFeel: "山海志怪、古老坊市、散修棚户、宗门古观、剑修红尘、符箓阵道、香火阴神、仙凡界线（不包含西幻骑士/序列职业/异界机械等非修真玄幻元素）",
    notThis: "不要满嘴现代互联网烂梗（PPT/KPI/打卡/微信），不要跑去写非修真的西幻/序列/巨舰，也不要整批扎堆只写飞升台或测灵石",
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
      "没落宗门、护山老祖与薪火传承",
      "借假修真、窃取天机与伪装成仙",
      "天地灵气枯竭或变质后的修仙百态",
    ],
  },
  悬疑灵异: {
    genre: "悬疑灵异",
    corePleasure: "日常里的毛骨悚然、规则诡异感、层层抽丝剥茧的智斗与求生压迫",
    worldFeel: "夜班场所、老旧村落、凶宅遗物、民俗禁忌、城市怪谈、档案卷宗",
    notThis: "不要写成无厘头搞笑，也不要只丢一句听不懂的空洞谜语",
    motifs: [
      "失踪与多出来的那个人",
      "老宅、祠堂与被篡改的族谱",
      "夜班规则与活人看不见的班表",
      "遗物、旧照片与重复出现的死因",
      "记忆漏洞与自我怀疑",
      "民俗禁忌背后的真实庇护逻辑",
      "凶案现场不合常理的时间或证物",
      "封闭空间里的猜忌与替身",
    ],
  },
  科幻末世: {
    genre: "科幻末世",
    corePleasure: "高概念压迫感、资源与文明重启、硬核脑洞与人类底线抉择",
    worldFeel: "避难所、废土车队、轨道空间站、生态穹顶、AI城邦、星舰残骸",
    notThis: "不要套成披着科幻皮的古装宗门",
    motifs: [
      "人类记忆与意识备份的伦理错位",
      "AI与人类的反向驯化关系",
      "末世稀缺资源的新货币形态",
      "时间异常、信号延迟与跨时代联络",
      "变异生态与人类退化或异化",
      "避难所阶层与谎言维系的文明",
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
      "动物与邻里视角下的奇葩人类观察",
    ],
  },
};

export interface WildCollision {
  index: number;
  genre: string;
  /** Motif dimension (kept as `anchor` for deduplication compatibility) */
  anchor: string;
  /** Brainhole mode label (e.g. 繁殖型外挂 / 直给爽感派 / 奇观公理反转) */
  twist: string;
  /** One of the 10 Emotion Engines label (e.g. 满级碾压 / 捡漏暴富 / 苦难逆袭) */
  tone: string;
  emotionDesire: string;
  brainholeRule: string;
}

export interface WildSpark {
  id: string;
  genre: string;
  spark: string;
  hookLabel: string;
  /** One crisp playable protagonist handle / Day-1 action */
  firstAction: string;
  /** Emotion engine tag (from the 10 Emotion Engines) */
  tone: string;
  /** Brainhole engine type (繁殖型外挂 / 直给爽感派 / 奇观公理反转) */
  brainholeType: string;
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
 * - Strictly honors genre taxonomy (玄幻脑洞 ⊃ 仙侠修真).
 * - Rotates across all selected Emotion Engines (10 total) & all 3 Brainhole Modes.
 * - Assigns a distinct motif per slot inside each genre so sparks never cluster.
 */
export function rollWildCollisions(
  genres: string[],
  count = 15,
  avoidAnchors: string[] = [],
  emotionKeys?: string[],
  brainholeModeKeys?: string[],
): WildCollision[] {
  const activeGenres =
    genres.length > 0 ? genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const selectedEmotions =
    emotionKeys && emotionKeys.length > 0
      ? EMOTION_ENGINES.filter(
          (e) => emotionKeys.includes(e.key) || emotionKeys.includes(e.label),
        )
      : [...EMOTION_ENGINES];
  const activeEmotions =
    selectedEmotions.length > 0 ? selectedEmotions : [...EMOTION_ENGINES];

  const selectedModes =
    brainholeModeKeys && brainholeModeKeys.length > 0
      ? BRAINHOLE_MODES.filter(
          (m) => brainholeModeKeys.includes(m.key) || brainholeModeKeys.includes(m.label),
        )
      : [...BRAINHOLE_MODES];
  const activeModes =
    selectedModes.length > 0 ? selectedModes : [...BRAINHOLE_MODES];

  const avoidSet = new Set(avoidAnchors.map((a) => a.trim()).filter(Boolean));
  const usedByGenre = new Map<string, Set<string>>();
  const shuffledEmotions = shuffle(activeEmotions);
  const shuffledModes = shuffle(activeModes);
  const out: WildCollision[] = [];

  for (let i = 0; i < count; i++) {
    const g = activeGenres[i % activeGenres.length]!;
    const engine = resolveEngine(g);
    const used = usedByGenre.get(engine.genre) ?? new Set<string>();
    usedByGenre.set(engine.genre, used);

    const fresh = shuffle(
      engine.motifs.filter((m) => !used.has(m) && !avoidSet.has(m)),
    );
    const fallback = shuffle(engine.motifs.filter((m) => !used.has(m)));
    const motif = fresh[0] ?? fallback[0] ?? shuffle(engine.motifs)[0]!;
    used.add(motif);

    const emotion = shuffledEmotions[i % shuffledEmotions.length]!;
    const mode = shuffledModes[i % shuffledModes.length]!;

    out.push({
      index: i,
      genre: engine.genre,
      anchor: motif,
      twist: mode.label,
      tone: emotion.label,
      emotionDesire: emotion.desire,
      brainholeRule: mode.rule,
    });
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

const DIVERGE_SYSTEM = `你是既懂爆款市场爽点、又懂高口碑奇观创新的金牌网文脑洞主笔。
【灵感公式 = 明确的情绪底盘（读者图什么） × 脑洞机制（怎么爽/怎么奇） × 零门槛熟悉底盘】
你只写 **1 句 22–52 字、读完立刻有画面又让人想追看的火种 + 1 句 10–24 字「主角第 1 天就能干嘛」的行动抓手**！

五大铁律：
1. **忠实执行每条分配到的「情绪底盘」**：
   - 如果是「满级碾压」，就写出轻松装逼/降维打脸的快感；
   - 如果是「捡漏暴富」，就写出全场看走眼、我狂赚信息差的暗爽；
   - 如果是「躺平迪化」，就写出主角只想混日子却被全城误读成绝世大佬的喜感；
   - 如果是「护短救赎」「苟道稳健」「幕后操盘」「搞怪整活」「宿敌智斗」等，必须真写出那一口专属情绪！
   **不要把所有情绪都写成苦大仇深或暗黑黑幕！**
2. **忠实执行每条分配到的「脑洞类型」**：
   - 「繁殖型外挂」：规则极简，但每换一个新对象（功法/古物/敌人/行业）就能生出一条全新词条/玩法/权限，天然能写 100 万字；
   - 「直给爽感派」：1 秒就能懂的超直给外挂/反差，爽感立竿见影，同时带一个有趣的多用途或隐藏伏笔；
   - 「奇观公理反转」：拧歪一条底层常识，画面震撼但不悬浮。
3. **理清包含关系**：
   - 「玄幻脑洞」是大类（包含仙侠修真作为其中一支）——可写宗门/飞升/武馆/家族，但同批光谱要铺开（神魔、血脉、王朝、禁区、黑市、词条等）；
   - 「仙侠修真」是玄幻下的子分支——专注长生、大道、因果、宗门/散修、山海精怪、丹符阵剑（不含西幻骑士/序列/现代职场烂梗）。
4. **用词贴合时代质感**：玄幻/仙侠用“灯油簿/燃灯录”而不是汽车味的“油耗账册”；少用单一“世人以为X其实Y”复读句式。
5. **必须有第 1 天可玩的行动抓手（firstAction）**，绝不交空洞背景展签！

返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"3-7字短标签","spark":"22-52字真能开书的脑洞火种","firstAction":"10-24字主角第1天干的具体动作"}]}。`;

const CLICHE_CRITIC_SYSTEM = `你是看过三千本起点/番茄爆款新书、既懂商业爽感又极其反感垃圾水文的首席筛稿责编。
【重要纠正】**不要因为一个火种属于“直给爽感派 / 繁殖型金手指 / 满级无敌流”就瞎判它老套！** 真正卖座的网文里，“零门槛爽感+有趣新规则/繁殖性/信息差”就是王道。

你真正要无情毙掉的是踩中这五条必杀线的废片（score ≤ 5，killed=true）：
1. **毫无微创新的陈年复印机**：跟烂大街老书一模一样、连半点新规则/新切口/新反差都没有；
2. **段子/强力胶拼贴**：把两个不搭的词硬粘一起只能笑 2 秒、撑不住长篇（如修真打麻将/填PPT/点赞谈条件）；
3. **命题硬凑 / 逻辑断裂**：前提不成立，一眼闻出 AI 在硬凑词语；
4. **越界失味 & 同批撞题**：玄幻允许宗门/飞升（不许误杀！），但仙侠修真混入非修真西幻/现代职场梗 → 毙；同批超过 2 条扎堆同一个核心意象（如连续多条飞升/雷劫/同一个外挂）→ 只留最强 1 条！
5. **纯背景展签（不能动笔）**：\`firstAction\` 空泛无力、没有主角第一天能占便宜/破局的具体动作 → 扣分或毙掉！

评分标准：
- 1–5 分：killed=true（毙掉，通常筛掉 30%–50% 真废片，别误杀直给好爽文！）
- 6–7 分：能打、有明确读者群
- 8–10 分：情绪狠、机制好懂且耐写（或奇观震撼+可玩性强），一看就能冲榜单！
verdict 用一句直白毒舌人话（≤24 字）。确保输入的每个 index 都有对应评价。
返回严格 JSON：{"reviews":[{"index":0,"freshnessScore":7,"killed":false,"verdict":"..."}]}。`;

export async function generateWildSparks(
  provider: ModelProvider,
  options: {
    genres: string[];
    count?: number;
    avoidAnchors?: string[];
    emotionKeys?: string[];
    brainholeModes?: string[];
    moodHint?: string;
  },
): Promise<WildSparkResult> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }

  const count = Math.min(18, Math.max(6, options.count ?? 15));
  const collisions = rollWildCollisions(
    options.genres,
    count,
    options.avoidAnchors ?? [],
    options.emotionKeys,
    options.brainholeModes,
  );

  const uniqueGenres = [...new Set(collisions.map((c) => c.genre))];
  const engineGuide = uniqueGenres
    .map((g) => {
      const e = resolveEngine(g);
      return `【${e.genre}】核心快感：${e.corePleasure}｜舞台：${e.worldFeel}｜切忌：${e.notThis}`;
    })
    .join("\n");

  const slotLines = collisions
    .map(
      (c) =>
        `[${c.index}] 赛道=${c.genre} ｜ 情绪底盘=${c.tone}（${c.emotionDesire}） ｜ 脑洞类型=${c.twist} ｜ 母题=${c.anchor}`,
    )
    .join("\n");

  const modeLegend = [...new Set(collisions.map((c) => c.twist))]
    .map((label) => {
      const found = BRAINHOLE_MODES.find((m) => m.label === label);
      return found ? `- ${found.label}：${found.rule}` : "";
    })
    .filter(Boolean)
    .join("\n");

  const divergePrompt = [
    `【赛道边界】\n${engineGuide}`,
    `\n【三类脑洞引擎说明】\n${modeLegend}`,
    `\n请严格按下方 ${collisions.length} 个槽位，各写 1 条 **22–52 字、能真正长成卖座连载小说** 的火种 + \`firstAction\`（第 1 天动作）：\n${slotLines}`,
    options.moodHint?.trim() ? `\n【作者口味提示】${options.moodHint.trim()}` : "",
    `\n返回严格 JSON：{"sparks":[...${collisions.length}条]}。`,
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
      label: `野火种盲盒 ① 10大情绪×3种脑洞发散（${uniqueGenres.join("/")} · ${collisions.length}槽）`,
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
    `以下是刚生成的 ${aligned.length} 条火种（混合了「繁殖型外挂」「直给爽感派」「奇观公理反转」与不同情绪底盘），请按五条必杀线冷血筛稿：`,
    aligned
      .map(
        (a) =>
          `[${a.index}]（${a.genre} · ${a.tone} · ${a.twist}）${a.hookLabel}：${a.spark} ｜ 第1天动作：${a.firstAction}`,
      )
      .join("\n"),
    `\n请按 index 逐条返回严格 JSON：{"reviews":[...]}。切记：直给爽感/繁殖外挂只要有新鲜微创新与清晰情绪就该高分保留，别误杀爆款苗子！`,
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
      label: `野火种盲盒 ② 商业+创新双标筛稿（${aligned.length}条）`,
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
      tone: a.tone,
      brainholeType: a.twist,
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
