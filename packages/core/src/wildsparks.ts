import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box v9/v11 ("野火种盲盒 · 脑洞先行、账本续航").
// v11 order correction: a direct one-line brainhole seed is frozen FIRST
// (concrete price/condition + payoff, no world-building explanation), then
// the six-field ledger grows around that seed, then cards are derived.
// Diagnosis (12-book teardown): benchmark premises are RELATIONSHIP designs
// (protagonist seat x world rule x witness), costs denominated in identity /
// secrets / opportunity — never body parts. v8 cards inverted this: a
// grotesque body-craft object first, world bolted on. v9 freezes a six-field
// world ledger BEFORE any card exists (world order runs without protagonist,
// double-sided rule, witness, monotonically-growing asset ledger, opponent
// self-interest, protagonist seat), then derives cards from the ledger, then
// an independent critic audits ledger coherence + the 100-chapter Q1-Q4 gate.
// Taxonomy constants stay exported for UI genre guides / soft preferences only.//
// Synthesized from real serialized benchmark novels:
//   - 《大荒修仙，一天获得一年修为》 (直给爽感 · 6万在读)
//   - 《武道通神：功法必生神级词条》 (繁殖型外挂 + 情感债 · 连载5.7万在读)
//   - 《签到唯一超脱境，你随意，我无敌》 (满级轻蔑反杀 + 永恒信息差 · 7万在读/125万字)
//
// Key design:
// 0. v7 引擎优先: 每条火种必须先给出 engine/cost/escalationAxis 三件套，
//    责编四问任一不过即毙（见 CRITIC_SYSTEM_V8），杜绝"画面炸但主角是观众"的废卡。
// 1. 11 distinct Emotion Engines (incl. 恩断义绝/后悔打脸 from Book #10!).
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
  { key: "regret_cutoff", label: "恩断义绝", desire: "你嫌我不够好、白眼狼背刺？我连本带利撤回一切转头扶对的人起飞，让你看着自己越过越惨" },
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
    corePleasure: "现代生活零门槛代入 + 极端身份/行为错位（“你管这叫X？”/反常骚操作）+ 见证者当场破防（直播弹幕/执法记录仪/围观群众），笑点与爽点双倍炸开",
    worldFeel: "学校教室、夜市摊、派出所、医院、职场、相亲局、高楼地铁、手机直播——100% 国民熟悉场景",
    notThis: "不要写成修仙宗门、异界大陆，也不要强行硬凑没人关心的枯燥流程/职场算账",
    motifs: [
      "极端身份/年龄错位闯进严肃成年人场合",
      "反常规骚操作（如主动报警/自曝/反向投降）",
      "直播间/弹幕/执法记录仪下的全民见证破防",
      "上交国家/借助庞大机器把小店放大成大国底牌",
      "普通日常职业里藏着的离谱神级技能",
      "钱财、账目、运气与交易规则的歪门套利",
      "城市折叠空间与夜间异常规矩",
      "科技、AI、数据与现实逻辑错位",
      "捡漏、二手市场与鉴定错位",
      "记忆读写、遗憾执念变成可交换实物",
      "社交关系、谎言与好感度的具现",
      "隐藏满级大佬被当成小透明/奇葩",
      "身体小毛病变超能力的日常错位",
      "把职业工具用出离谱神效",
      "老物件/旧手机里的执念作祟",
      "吵架嘴炮具现化为真实伤害",
    ],
  },
  都市高武: {
    genre: "都市高武",
    corePleasure: "霓虹都市底下的高燃超凡厮杀/武道异能体系 + 极简却能无限进化的狠外挂（带前置条件或“好/坏消息”双面限制）+ 强敌互拼智斗与高光战斗爽",
    worldFeel: "高三教室与高考武考、里世界/暗巷厮杀、灵术师/武者学院、异兽裂缝、财阀/官方镇魔局、人气直播或战力榜见证（既有都市烟火气，又有拳拳到肉的高燃张力）",
    notThis: "不要退化成纯粹无战力的日常情景喜剧，也不要写成古装修真宗门/飞升台",
    motifs: [
      "能力/概念级外挂（有严苛前置条件，但一旦触发无解）",
      "黑暗森林式的超凡者狩猎与捡漏",
      "主角被错判为反派/废材/炮灰后的反向破局",
      "都市校园武考/觉醒测试里的跨维碾压",
      "弹幕/观战榜/官方人气机制带来的生死博弈",
      "多体系混战（灵术/武道/机械/规则系）互踩漏洞",
      "异兽/灾厄禁区与城市防线的生死拉锯",
      "战斗中临场适应、抄作业、解析对手招式",
      "副作用/寿命/理智代价驱动的疯批打法",
      "弱者借规则与信息差反杀高阶强敌",
      "隐藏在普通城市职业里的顶级武者/猎人",
      "每杀一敌/每学一术就衍生出全新词条或形态",
      "身体当场异变进化边打边长",
      "借敌人招式反杀并留痕升级",
      "城市地标当武器与阵眼",
      "燃烧寿命换爆发并留后遗症",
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
      "药道、毒理、炼丹与副作用反利用",
      "契约、御兽、召唤与共生反噬",
      "序列、职业、转职与邪门进阶路径",
      "大陆折叠、古战场遗骸与秘境规则",
      "气运、命格、天机算卦与代价交易",
      "阵法、机关、傀儡与铸造异变",
      "身体部位/血肉当资源交易与异变",
      "时间残片与回溯残响的套利",
      "空间折叠与随身领地扩张",
      "梦境深潜与梦中规则寄生",
      "声音/姓名/影子的抵押借贷",
      "天气与季节当武器操控",
      "尸骸/遗蜕拼装出的新形态",
      "谎言与誓言具现化后的反噬",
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
      "道心裂痕与心魔分身的博弈",
      "借天劫淬炼肉身与法宝",
      "凡人香火供养反哺修行",
      "残破洞天随身小世界经营",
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
  /** 可用性总分（1-10，沿用字段名）：100 章四问全过才允许 ≥6 */
  freshnessScore: number;
  /** v7 引擎三件套：主角每章亲手执行的主动动作循环 */
  engine: string;
  /** v7 代价：触发条件 + 可视化损失（随升级变重） */
  cost: string;
  /** v7 升级轴：至少两级的新地图/新层级 */
  escalationAxis: string;
  /** v9 世界账本六项（先于卡面冻结） */
  worldOrder: string;
  boon: string;
  bane: string;
  witness: string;
  assetLedger: string;
  opponentInterest: string;
  seat: string;
  /** v8 独立维度分：新鲜度（画面新意） */
  noveltyScore: number;
  /** v8 独立维度分：长线耐写（机制滚雪球能力） */
  longevityScore: number;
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
    (genre.includes("高武")
      ? GENRE_SPARK_ENGINES["都市高武"]!
      : genre.includes("玄幻")
        ? GENRE_SPARK_ENGINES["玄幻脑洞"]!
        : genre.includes("仙侠") || genre.includes("修真")
          ? GENRE_SPARK_ENGINES["仙侠修真"]!
          : GENRE_SPARK_ENGINES["都市脑洞"]!)
  );
}

/**
 * @deprecated v8: slot pre-assignment removed from generation (kept for
 * compatibility with existing imports/tests). See generateWildSparks.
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

// Free-text fields truncate instead of rejecting: a verbose model must not
// get a whole batch killed for writing an 80-char seat on a 70-char limit.
const capped = (min: number, cap: number) =>
  z
    .string()
    .min(min)
    .transform((v) => (v.length > cap ? v.slice(0, cap) : v));

const SeedBatchSchema = z.object({
  seeds: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: capped(1, 24),
        genre: capped(1, 20),
        flavor: capped(1, 16),
        seedLine: capped(8, 90),
      }),
    )
    .min(1),
});

// v11 第〇段：直给脑洞种子。先有一句能直接当书名的脑洞，账本才围绕它生长；
// 反过来先写账本，钩子只会是流程说明。种子标准：一句话直给——谁 + 什么具体
// 条件/价格/数字 + 得到什么，不解释设定，零门槛可懂，允许化用旧梗标题。
const SEED_SYSTEM_V11 = `你是资深连载作者，先交「直给脑洞种子」：每颗种子就是一句能直接当书名的脑洞，不需要任何设定解释，读者一眼就懂、一眼就想点。
【种子标准】
- 一句话直给：主谓宾齐全——谁（穷老头、八岁小孩、摆摊的、满级大佬）+ 什么具体条件（一个铜板、三天、一次签字、一碗饭）+ 得到什么（一年功力、一夜无敌、一个夜市摊位）。必须含具体数字或价格，不许抽象词打头。
- 梗要直给：允许化用现成梗的标题结构（如「莫欺少年穷」式），内容必须全新、不得照抄已发表作品的设定。下面是五种完全不同的脑洞结构示例（学结构种类，别抄内容，更不许把整盒写成同一种）：
  ① 身份错位：「八岁娃替父举旗，敌军见旗就跪」——谁变成了谁，靠身份错位。
  ② 行为条件：「只要不破功就无敌，墓里全是逼他破功的东西」——力量挂在姿势/纪律上。
  ③ 全员误读：「穷炭贩的炭纹被大妖读成妖皇血脉，跪着喊祖宗」——脑洞来自一群人的误认。
  ④ 选择架构：「每天三件事只准选一件，放弃的折成另一种家底」——脑洞来自取舍规则。
  ⑤ 价格兑换：「一文钱买一年功力」——脑洞来自价格本身。这一类整盒最多一颗，其余种子必须用其他结构。
- 人先于机构：种子里先出现具体的人和他的处境，机构、制度、登记流程一律不许出现在种子里。
- 类型轮换硬令：每批 4 颗种子必须来自 4 种不同结构（上面五类里选四）；跨批也必须避开 USER【本轮已用过的世界与角度】里出现过的种子结构——「小东西换大东西」（不管小东西是铜板、烂桃还是一颗石子）只算一种结构，整盒最多一颗。
- 主角处境第一眼可感：穷、老、小、贪、懒、社畜、满级装穷……处境本身就是钩子的一半。
【禁令】
- 禁止解释设定、禁止世界观名词堆砌、禁止「登记/收编/抄录/入册」类流程词。
- 禁止身体改造类钩子（器官、血肉、缝刻吞压）。
- 禁止抽象口号（什么长生、什么气运）没有具体价格或条件撑着。
【作者的尺子】USER 里若有作者亲手选中/毙掉的卡，学选中卡种子的直给成色，避开被毙卡的毛病。
返回严格 JSON：{"seeds":[{"index":0,"hookLabel":"3-7字短标签","genre":"所属赛道（USER清单之一）","flavor":"气质标签（≤10字）","seedLine":"一句话直给脑洞，20-45字"}]}。`;

const LedgerBatchSchema = z.object({
  ledgers: z
    .array(
      z.object({
        index: z.number().int().min(0),
        genre: capped(1, 20),
        worldOrder: capped(10, 170),
        boon: capped(6, 140),
        bane: capped(6, 140),
        witness: capped(4, 110),
        assetLedger: capped(4, 150),
        opponentInterest: capped(6, 160),
        seat: capped(4, 150),
      }),
    )
    .min(1),
});

const RawSparkBatchSchema = z.object({
  sparks: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: capped(1, 24),
        genre: capped(1, 20),
        flavor: capped(1, 16),
        engine: capped(6, 95),
        cost: capped(6, 95),
        escalationAxis: capped(6, 115),
        spark: capped(16, 150),
        firstAction: capped(1, 95),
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
        noveltyScore: z.number().int().min(1).max(10).default(6),
        longevityScore: z.number().int().min(1).max(10).default(6),
        killed: z.boolean(),
        qActive: z.boolean().default(false),
        qRegen: z.boolean().default(false),
        qCost: z.boolean().default(false),
        qScale: z.boolean().default(false),
        evidence: z.string().default("").transform((v) => (v.length > 60 ? v.slice(0, 60) : v)),
        verdict: capped(1, 95),
      }),
    )
    .min(1),
});

type CriticReview = z.input<typeof CriticBatchSchema>["reviews"][number];

// v9 第一段：世界账本。灵感的单位是关系设计（席位×双面规则×见证者），
// 不是血肉道具。账本六项全部脱离主角自洽，冻结后才允许派生卡面。
const LEDGER_SYSTEM_V9 = `你是资深连载作者，先设计「世界账本」再谈主角。每条账本必须脱离主角自转：主角不存在，这个世界照样运转、照样追逐利益。
【账本六项】
- 「worldOrder」世界订单：一句话写清脱离主角的运转逻辑——谁在追逐什么资源或权力、靠什么规则分配、倒霉的是谁。要具体到势力与利益，不许空泛的「弱肉强食」。世界订单必须能解释种子为什么可能（比如那句价格为什么存续、为什么没被买空）。
- 围绕冻结种子生长：每条账本对应 USER 里同编号的脑洞种子，保底面就是种子规则能办成的事，代价面就是同一规则的限制；不许偷换种子、不许把种子改成流程说明。
- 「boon / bane」双面规则：同一条外挂规则的两面，必须咬合在同一次使用上。好消息面是主角被规则保底得到的东西（位置、资格、力量）；坏消息面是同一规则的限制（上限锁死、破功条件、暴露风险、机会成本）。不许写成互不相干的优缺点清单。
- 「witness」见证者：谁在场观看、放大、误读主角的每次操作（直播弹幕、制度机器、群众投票、宿敌组织、当地习俗……）。必须具体到一个社会实体，不许写「追兵」。
- 「assetLedger」资产总账：只增不减的资产名（词条库、情报网、声望、信徒、档案、人脉、星数……），必须能被主角调动并兑换出新选择。禁止用伤害、裂痕、倒计时这类递减向死账充当总账。
- 「opponentInterest」对手利益：主要对手势力自己的利益逻辑——他们想收什么、怕什么、为什么暂时容忍或利用主角。没有利益逻辑的对手只是假人。
- 「seat」主角席位：主角被这个秩序定位成什么（新人、承包商、通缉者、吉祥物、活档案、守夜人……），并写清他自己想要什么、怕什么（欲望与软肋），以及与秩序的摩擦点。不许只写登记身份。
【结构模式】选用或组合，内容必须全新，不得复刻已发表作品的现成设定（轮回保送、系统抹杀等）：
模式一 上下限双锁：保底得到顶级位置，但同一规则锁死上限。
模式二 行为条件：力量只在做出特定姿势或选择时生效，破功即失，环境持续逼他破功。
模式三 取舍架构：每次使用规则必须多选一，放弃的选项折成另一种资产。
模式四 条件触发：力量绑定天气、场合或身份时段，错时就得藏着演。
模式五 制度接盘：每次使用都引来组织收编与放大，个人麻烦升级成势力博弈。
【多样性硬令】（上一版的教训：整盒塌缩成「无籍者被登记收编」单一模子，与身体钱包同等不合格）
- 见证者类型必须轮换：直播弹幕、群众围观投票、制度机器自动记录、宿敌组织误读、市场竞价见证、神怪长辈旁观、同行规则裁判……每批账本的见证者类型各不相同；「当众登记抄录入册」只是制度机器一类，整批最多一条。
- 资产形态必须轮换：能力库（词条/技能）、情报网、声望人气、地盘产业、道具库存、关系人脉、称号成就……每批不得重复同一种；名册簿籍只是其中一类。
- 对手利益必须轮换：「收编抽成」只是其一，也可以是竞争取代、揭穿要挟、借主角打对手、与主角交易博弈、替主角背锅洗白……每批不得重复。
- 主角席位高低错位必须混杂：高位开局（满级强者、大佬、神明视角）、中位经营者（承包商、店主、带队者）、低位逆袭者（无籍、苦力、囚徒）、错位者（小孩、社畜、反派身份）四类中每盒至少出现三类。禁止整盒全是低位憋屈开局。
【禁令】
- 禁止以身体改造、器官付出、血肉计价作为规则核心（身体当钱包是废模板）。
- 禁止只有主角一人的世界；禁止对手只是「追兵已破门」式工具人。
- 禁止把升级写成地名清单。
- 严守 USER 给的赛道边界与时代质感，不得串赛道。
【作者的尺子】USER 里若有作者亲手选中的卡，学它们账本的成色（结构可学、内容不可抄）；若有作者亲手毙掉的卡，避开它们的毛病（尤其身体钱包模板）。
每项写短句不要展开解释：worldOrder ≤80字，其余每项 ≤50字。
返回严格 JSON：{"ledgers":[{"index":0,"genre":"所属赛道（USER清单之一）","worldOrder":"……","boon":"……","bane":"……","witness":"……","assetLedger":"……","opponentInterest":"……","seat":"……"}]}。`;

// v9 第二段：从冻结账本派生卡面。主角动作以脑力/社交/经营动词为主。
const DERIVE_SYSTEM_V9 = `你是资深连载主笔。现在按给定的「世界账本」派生火种卡：账本是已冻结的设计，卡必须从账本里长出来，不许另起炉灶发明新机制。
【派生规则】
- 「engine」主角每章亲手执行的操作循环。优先脑力/社交/经营类动词：选择取舍、维持人设、适应学习、调动资产、分发资源、提前布局、应付见证者与对手。把双面规则实际操作起来：好消息面怎么用、坏消息面怎么咬，都要在引擎里看得见。禁止默认套路「把某物缝进/刻进/压进身体」；身体动作只有账本世界订单明确允许且不可替代时才可采用。
- 「cost」代价取自账本的坏消息面，按章内咬人的方式写清：什么时候触发、失去什么（身份、秘密、机会、人设纪律、时间、暴露风险）、随资产扩大如何变重。空话不合格。
- 「escalationAxis」升级 = 世界反应强度递增（个人麻烦→组织介入→制度收编→势力博弈），叠加资产总账扩大后解锁的新选择；必须与对手利益咬合，禁止地名清单。
- 「spark」一句话卖点，保留种子的一句话直给（具体条件+回报仍能一眼读懂），同时看得出主角席位与对手利益；不许扩写成设定说明，也不许退化成纯猎奇画面。
- 「firstAction」第 1 章死局或错位瞬间，主角亲手的第一步，并且当场要有可感的见证者反应（震惊破防、全员误读脑补、竞价抢夺、制度当场变脸皆可，不要只写例行登记抄录）；要有肉疼压迫或强反差笑点，禁止纯偷占便宜开局。
- 「hookLabel」3-7 字短标签；「flavor」气质标签自选（≤10字）；「genre」沿用账本的赛道。
【硬规则】
1. 主角是操作规则的人，不是观众；允许借力，但每次借力他本人必须亲手付判断、动作或风险。
2. 句式别复读：不要每条都「越X越Y」、不要每条都「我在……却……」。
3. 严守账本，不得在派生时偷换世界观；账本没写的东西不要乱加新势力。
长度预算：engine 与 cost 各 ≤60字，escalationAxis ≤70字，spark 24-62字，firstAction 12-40字。
返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"……","genre":"……","flavor":"……","engine":"……","cost":"……","escalationAxis":"……","spark":"……","firstAction":"……"}]}，index 与账本一一对应。`;

// v9 第三段：独立责编先审账本自洽，再过 100 章拷问。无杀卡配额。
const CRITIC_SYSTEM_V9 = `你是独立筛稿责编，和作者不是同一个人，不替作者圆场；本批没有必须毙掉的配额，杀多少由卡本身决定。每条卡附带其世界账本，先审账本，再审卡面。
【第零审：脑洞直给】
先看卖点是否还是一句直给脑洞：具体条件/价格 + 回报，一眼就懂，不需要先读世界订单才能懂。卖点被账本术语和流程词（登记、收编、抄录、入册）撑满、读完不知道主角占了什么便宜的：noveltyScore ≤ 5。种子被偷换（卡面和冻结种子不是同一个脑洞）的按硬伤处理。
【第一审：账本自洽】
逐条追问：世界订单是否脱离主角自转（主角消失，世界还运转吗）？双面规则是否同一规则的两面、咬合在同一次使用上吗？见证者是否具体到社会实体？资产总账是否只增不减、且能调动出新选择？对手是否有自己的利益逻辑与容忍理由？
任意两项答不上来：killed=true 且 longevityScore ≤ 5。
【第二审：100 章拷问】
- 「qActive」：引擎是否主角每章亲手判断、执行、冒险？只看着、收香、让别人代劳 → false。
- 「qRegen」：机制是否每次使用就自动吐出下一个麻烦或新目标（世界反应、对手跟进、资产解锁新选项）？一次性机关 → false。
- 「qCost」：代价是否取自坏消息面、按章咬人（触发 + 可见损失 + 随资产扩大变重）？只有空话 → false。身份、秘密、机会成本、暴露风险、人设纪律都可作可见损失，不必见血。
- 「qScale」：升级轴是否是世界反应强度递增的因果链且至少两级？只有地名清单 → false。
四问任一 false：killed=true 且 freshnessScore ≤ 5（代码机械执行）。
【硬伤必毙】身体当钱包模板（以器官、血肉计价且账本无世界锚点）；对手只是追兵工具人；只有主角一人的世界；递减向死账冒充总账；引擎与卖点近乎复制粘贴（Q1 判 false）；陈年复印机梗；强力胶拼贴；赛道串味或时代词出戏；假动机口嗨；道德爽点错位；账本与卡面自相矛盾（如总账写只增不减又写会清零销账）。
【打分】「freshnessScore」=可用性总分：四问全过且账本自洽、扛追问 8–10；四问全过但账本一处虚 6–7；任一问 false、账本两项答不上来或硬伤必毙 1–5。新意看规则关系，长线看资产繁殖与对手跟进。
每条必须给「evidence」：从该卡引擎、代价、卖点或账本坏消息面里摘一句 ≤20 字的原文片段作证据。
返回严格 JSON：{"reviews":[{"index":0,"freshnessScore":7,"noveltyScore":8,"longevityScore":6,"killed":false,"qActive":true,"qRegen":true,"qCost":true,"qScale":true,"evidence":"原文片段","verdict":"一句话毒舌短评"}]}。`;

function fingerprintBigrams(text: string): Set<string> {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const grams = new Set<string>();
  for (let i = 0; i + 1 < normalized.length; i++) {
    grams.add(normalized.slice(i, i + 2));
  }
  return grams;
}

/** Jaccard similarity over character bigrams of (hookLabel + engine). */
export function wildSparkSimilarity(
  a: { hookLabel: string; engine: string },
  b: { hookLabel: string; engine: string },
): number {
  const ga = fingerprintBigrams(`${a.hookLabel} ${a.engine}`);
  const gb = fingerprintBigrams(`${b.hookLabel} ${b.engine}`);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

interface LedgerItem {
  genre: string;
  worldOrder: string;
  boon: string;
  bane: string;
  witness: string;
  assetLedger: string;
  opponentInterest: string;
  seat: string;
}

interface FreeSpark extends LedgerItem {
  seedLine: string;
  hookLabel: string;
  flavor: string;
  engine: string;
  cost: string;
  escalationAxis: string;
  spark: string;
  firstAction: string;
}

export async function generateWildSparks(
  provider: ModelProvider,
  options: {
    genres: string[];
    count?: number;
    avoidAnchors?: string[];
    /** @deprecated v9 ignores pre-assigned emotion/mode slots; kept for API compat (UI folds them into moodHint). */
    emotionKeys?: string[];
    /** @deprecated v9 ignores pre-assigned emotion/mode slots; kept for API compat. */
    brainholeModes?: string[];
    moodHint?: string;
    /** Author-approved cards (few-shot positives), most recent last. */
    likedExamples?: string[];
    /** Author-rejected cards (few-shot negatives). */
    dislikedExamples?: string[];
    /** Independent critic provider (falls back to `provider`). */
    criticProvider?: ModelProvider;
  },
): Promise<WildSparkResult> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }
  const criticProvider =
    options.criticProvider && isProviderConfigured(options.criticProvider)
      ? options.criticProvider
      : provider;

  const count = Math.min(18, Math.max(6, options.count ?? 15));
  const activeGenres =
    options.genres.length > 0 ? options.genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const genreGuide = [...new Set(activeGenres.map((g) => resolveEngine(g).genre))]
    .map((g) => {
      const e = resolveEngine(g);
      return `【${e.genre}】核心快感：${e.corePleasure}｜舞台：${e.worldFeel}｜切忌：${e.notThis}`;
    })
    .join("\n");

  const likedBlock =
    options.likedExamples && options.likedExamples.length > 0
      ? `\n【作者亲手选中的卡（学其账本成色，不抄内容）】\n${options.likedExamples.slice(-3).map((x) => `- ${x.slice(0, 160)}`).join("\n")}`
      : "";
  const dislikedBlock =
    options.dislikedExamples && options.dislikedExamples.length > 0
      ? `\n【作者亲手毙掉的卡（避开这些毛病）】\n${options.dislikedExamples.slice(-3).map((x) => `- ${x.slice(0, 160)}`).join("\n")}`
      : "";
  const moodBlock = options.moodHint?.trim() ? `\n【作者口味提示】${options.moodHint.trim()}` : "";

  // v9 三段式：账本冻结 -> 派生卡面（小批循环，批间喂已用世界防撞型）-> 独立责编。
  const batchSize = 4;
  const batches = Math.ceil(count / batchSize);
  const collected: FreeSpark[] = [];
  const avoidAngles: string[] = [...(options.avoidAnchors ?? [])];

  for (let b = 0; b < batches; b++) {
    const n = Math.min(batchSize, count - b * batchSize);
    if (n <= 0) break;
    const avoidBlock =
      avoidAngles.length > 0
        ? `\n【本轮已用过的世界与角度（不要撞型、不要换词复读）】\n${avoidAngles.slice(-18).map((x) => `- ${x.slice(0, 70)}`).join("\n")}`
        : "";

    // ⓪ 直给脑洞种子（先冻结一句能当书名的脑洞，账本围绕它生长）
    const seedUser = [
      `【赛道边界】\n${genreGuide}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      avoidBlock,
      `\n请先交本批 ${n} 条直给脑洞种子（赛道在下列清单内自选）：${activeGenres.join("、")}。每颗种子一句话：谁 + 具体条件/价格/数字 + 得到什么，不解释设定。`,
      `\n返回严格 JSON：{"seeds":[...${n}条]}，index 按本批 0 起编。`,
    ]
      .filter(Boolean)
      .join("\n");

    const seedRes = await callStructured(provider, SEED_SYSTEM_V11, seedUser, SeedBatchSchema, {
      temperature: 1.0,
      maxTokens: 4096,
      timeoutMs: 120_000,
      label: `野火种盲盒v11 ① 直给脑洞种子（第 ${b + 1}/${batches} 批 · ${n} 条）`,
    });
    const seedsByIdx = new Map(seedRes.data.seeds.map((sd) => [sd.index, sd]));
    const seedText =
      seedRes.data.seeds.length > 0
        ? `\n【冻结脑洞种子】（逐条围绕它长账本，编号对应，不许偷换）\n${seedRes.data.seeds.map((sd) => `[${sd.index}]（${sd.genre}）${sd.hookLabel}：${sd.seedLine}`).join("\n")}`
        : "";

    // ① 世界账本（围绕冻结种子）
    const ledgerUser = [
      `【赛道边界】\n${genreGuide}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      avoidBlock,
      seedText,
      `\n请围绕冻结种子逐条设计世界账本（编号一一对应）：${activeGenres.join("、")}。每条先立世界订单与双面规则（保底面=种子能办成的事），再定见证者、资产总账、对手利益与主角席位。`,
      `\n返回严格 JSON：{"ledgers":[...${n}条]}，index 按本批 0 起编。`,
    ]
      .filter(Boolean)
      .join("\n");

    const ledgerRes = await callStructured(provider, LEDGER_SYSTEM_V9, ledgerUser, LedgerBatchSchema, {
      temperature: 0.9,
      maxTokens: 8192,
      timeoutMs: 120_000,
      label: `野火种盲盒v11 ② 世界账本（第 ${b + 1}/${batches} 批 · ${n} 条）`,
    });

    const ledgers = ledgerRes.data.ledgers;
    if (ledgers.length === 0) continue;
    const ledgerByIdx = new Map(ledgers.map((l, i) => [l.index, { ...l, _pos: i }]));

    // ② 账本派生卡面
    const ledgerText = ledgers
      .map((l, i) => {
        const idx = typeof l.index === "number" ? l.index : i;
        return `[${idx}]（${l.genre}）种子：${seedsByIdx.get(idx)?.seedLine ?? "（无）"} ｜ 世界订单：${l.worldOrder} ｜ 保底面：${l.boon} ｜ 代价面：${l.bane} ｜ 见证者：${l.witness} ｜ 资产总账：${l.assetLedger} ｜ 对手利益：${l.opponentInterest} ｜ 主角席位：${l.seat}`;
      })
      .join("\n");
    const deriveUser = [
      `【本批冻结账本】（逐条派生，index 一一对应）\n${ledgerText}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      `\n请按账本派生 ${ledgers.length} 条火种卡：引擎取自双面规则的操作循环，代价取自代价面，升级轴写世界反应强度递增，首章动作带见证者反应。`,
      `\n返回严格 JSON：{"sparks":[...]}，index 与账本一致。`,
    ]
      .filter(Boolean)
      .join("\n");

    const deriveRes = await callStructured(provider, DERIVE_SYSTEM_V9, deriveUser, RawSparkBatchSchema, {
      temperature: 0.85,
      maxTokens: 8192,
      timeoutMs: 120_000,
      label: `野火种盲盒v11 ③ 账本派生卡面（第 ${b + 1}/${batches} 批）`,
    });

    for (const sp of deriveRes.data.sparks) {
      const led = ledgerByIdx.get(sp.index) ?? ledgerByIdx.get(sp.index - 0) ?? ledgers[0];
      if (!led) continue;
      const item: FreeSpark = {
        seedLine: seedsByIdx.get(sp.index)?.seedLine ?? seedsByIdx.get(led.index)?.seedLine ?? "",
        genre: led.genre || sp.genre.trim() || activeGenres[0]!,
        worldOrder: led.worldOrder,
        boon: led.boon,
        bane: led.bane,
        witness: led.witness,
        assetLedger: led.assetLedger,
        opponentInterest: led.opponentInterest,
        seat: led.seat,
        hookLabel: sp.hookLabel.trim(),
        flavor: sp.flavor.trim(),
        engine: sp.engine.trim(),
        cost: sp.cost.trim(),
        escalationAxis: sp.escalationAxis.trim(),
        spark: sp.spark.trim(),
        firstAction: sp.firstAction.trim(),
      };
      collected.push(item);
      avoidAngles.push(
        `${item.hookLabel}｜种子：${item.seedLine.slice(0, 36)}｜世界：${item.worldOrder.slice(0, 22)}｜见证者：${item.witness.slice(0, 18)}｜资产：${item.assetLedger.slice(0, 18)}：${item.engine.slice(0, 24)}`,
      );
    }
  }

  if (collected.length === 0) {
    throw new Error("本轮账本派生未返回有效火种，请重试");
  }

  // Fingerprint dedupe across batches (deterministic, zero AI).
  const deduped: FreeSpark[] = [];
  const dupKilled: WildSpark[] = [];
  for (const item of collected) {
    const dup = deduped.some((d) => wildSparkSimilarity(d, item) >= 0.55);
    if (dup) {
      dupKilled.push({
        id: randomUUID(),
        genre: item.genre,
        hookLabel: item.hookLabel,
        spark: item.spark,
        firstAction: item.firstAction,
        tone: item.flavor,
        brainholeType: "",
        anchor: item.hookLabel,
        twist: "",
        worldOrder: item.worldOrder,
        boon: item.boon,
        bane: item.bane,
        witness: item.witness,
        assetLedger: item.assetLedger,
        opponentInterest: item.opponentInterest,
        seat: item.seat,
        freshnessScore: 4,
        noveltyScore: 4,
        longevityScore: 3,
        engine: item.engine,
        cost: item.cost,
        escalationAxis: item.escalationAxis,
        verdict: "与前卡撞型（指纹去重）",
        killed: true,
      });
    } else {
      deduped.push(item);
    }
  }

  // Critic in chunks of 5 with global indices: one giant review call gets
  // truncated by the model and silently drops tail reviews. A missing review
  // must kill, never default-pass.
  const reviewByIdx = new Map<number, CriticReview>();
  const criticChunkSize = 5;
  const criticChunks: FreeSpark[][] = [];
  for (let c = 0; c < deduped.length; c += criticChunkSize) {
    criticChunks.push(deduped.slice(c, c + criticChunkSize));
  }
  for (let ci = 0; ci < criticChunks.length; ci++) {
    const chunk = criticChunks[ci]!;
    const offset = ci * criticChunkSize;
    const criticPrompt = [
      `以下是刚生成的 ${chunk.length} 条火种（每条附其冻结账本，方括号内是全局编号，返回时沿用同一编号）。请先审账本自洽，再做 100 章四问，最后按维度打分；没有配额：`,
      chunk
        .map(
          (a, i) =>
            `[${offset + i}]（${a.genre} · ${a.flavor}）${a.hookLabel}：${a.spark} ｜ 种子：${a.seedLine} ｜ 世界：${a.worldOrder} ｜ 双面：${a.boon}／${a.bane} ｜ 见证者：${a.witness} ｜ 资产：${a.assetLedger} ｜ 对手：${a.opponentInterest} ｜ 席位：${a.seat} ｜ 引擎：${a.engine} ｜ 代价：${a.cost} ｜ 升级轴：${a.escalationAxis} ｜ 第1章：${a.firstAction}`,
        )
        .join("\n"),
      `\n请按方括号内的全局编号逐条返回严格 JSON：{"reviews":[...]}，每条都必须给出，漏一条即视为漏审。`,
    ].join("\n");

    const criticRes = await callStructured(
      criticProvider,
      CRITIC_SYSTEM_V9,
      criticPrompt,
      CriticBatchSchema,
      {
        temperature: 0.15,
        maxTokens: 8192,
        timeoutMs: 120_000,
        label: `野火种盲盒v11 ④ 独立责编筛稿（先审脑洞直给与账本 · 第 ${ci + 1}/${criticChunks.length} 组 · ${chunk.length}条 · 无配额）`,
      },
    );
    for (const r of criticRes.data.reviews) reviewByIdx.set(r.index, r);
  }

  const evaluated: WildSpark[] = deduped.map((a, i) => {
    const rev = reviewByIdx.get(i);
    // Mechanical 100-chapter gate: any failed question kills (score capped 5).
    const failedQs: string[] = [];
    if (rev) {
      if (!rev.qActive) failedQs.push("Q1主角不主动");
      if (!rev.qRegen) failedQs.push("Q2冲突不再生");
      if (!rev.qCost) failedQs.push("Q3代价不咬人");
      if (!rev.qScale) failedQs.push("Q4无升级地图");
    }
    const gateFailed = failedQs.length > 0;
    // Missing review (model dropped it) = killed. Never rubber-stamp at 6.
    const score = rev ? (gateFailed ? Math.min(rev.freshnessScore, 5) : rev.freshnessScore) : 4;
    const killed = rev ? rev.killed || rev.freshnessScore <= 5 || gateFailed : true;
    let verdict = rev?.verdict ?? "责编漏审（默认毙）";
    if (gateFailed) verdict = `${verdict}（100章拷问未过：${failedQs.join("、")}）`;
    if (rev?.evidence) verdict = `${verdict}｜据：「${rev.evidence.slice(0, 24)}」`;
    return {
      id: randomUUID(),
      genre: a.genre,
      hookLabel: a.hookLabel,
      spark: a.spark,
      firstAction: a.firstAction,
      tone: a.flavor,
      brainholeType: "",
      anchor: a.hookLabel,
      twist: "",
      worldOrder: a.worldOrder,
      boon: a.boon,
      bane: a.bane,
      witness: a.witness,
      assetLedger: a.assetLedger,
      opponentInterest: a.opponentInterest,
      seat: a.seat,
      freshnessScore: score,
      noveltyScore: rev?.noveltyScore ?? score,
      longevityScore: rev?.longevityScore ?? score,
      engine: a.engine,
      cost: a.cost,
      escalationAxis: a.escalationAxis,
      verdict: verdict.slice(0, 140),
      killed,
    };
  });

  const all = [...evaluated, ...dupKilled];
  return {
    fresh: all.filter((s) => !s.killed).sort((a, b) => b.freshnessScore - a.freshnessScore),
    killed: all.filter((s) => s.killed).sort((a, b) => b.freshnessScore - a.freshnessScore),
    providerName: criticProvider.name,
    model: criticProvider.model,
    generatedAt: new Date().toISOString(),
  };
}
