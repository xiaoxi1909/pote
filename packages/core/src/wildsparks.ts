import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box v8 ("野火种盲盒 · 自由生成 × 历史当尺子 × 独立判卷").
// v7 put an engine-first gate on top of the old slot-machine; v8 removes the
// slot machine itself (pre-assigned emotion×mode×motif triples forced
// glue-word mashups) in favor of: small free-form batches -> fingerprint
// dedupe -> independent critic (no kill quota) with the 100-chapter Q1-Q4
// mechanical gate retained. Author liked/disliked history is fed back as
// few-shot examples so taste is learned, not hard-coded. Taxonomy constants
// above stay exported for UI chips/genre guides only; rollWildCollisions is
// deprecated (kept for compatibility/tests, generation no longer calls it).
//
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

const RawSparkBatchSchema = z.object({
  sparks: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: z.string().min(1).max(20),
        genre: z.string().min(1).max(20),
        flavor: z.string().min(1).max(14),
        engine: z.string().min(8).max(64),
        cost: z.string().min(8).max(64),
        escalationAxis: z.string().min(8).max(64),
        spark: z.string().min(20).max(140),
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
        noveltyScore: z.number().int().min(1).max(10).default(6),
        longevityScore: z.number().int().min(1).max(10).default(6),
        killed: z.boolean(),
        qActive: z.boolean().default(false),
        qRegen: z.boolean().default(false),
        qCost: z.boolean().default(false),
        qScale: z.boolean().default(false),
        evidence: z.string().default(""),
        verdict: z.string().min(1).max(80),
      }),
    )
    .min(1),
});

// v8 单层发散 prompt：只留引擎标准（带正反例）+ 赛道边界 + 作者历史示例。
// 旧「五大黄金结构」与旧切口定义已整层删除——它们与引擎标准互相打架，
// 且每批强制注入同一套模板只会批量生产同一句法指纹。
const DIVERGE_SYSTEM_V8 = `你是资深连载网文主笔，为作者自由创作本批火种（不是填表：不要为了凑某个标签硬拼设定）。
【每条卡必须站得住的东西】
- \`engine\`：主角每章亲手执行、亲手冒险的动作循环（动词开头）。好例：「每次替人挡下一劫，就把劫痕亲手缝进自己左臂——劫痕越满修为越强，满臂之日会被天道整段回收」（主角亲手做、麻烦自再生、代价看得见）。坏例：「能看见神龛欠账，夜里神明替他打工还债」——主角是观众，活别人干了，这类直接换写法重写，不要交出来。
- \`cost\`：代价必须和机制绑死：什么时候触发、失去什么看得见的东西、随升级怎么变重。好例：「缝劫痕时先失去半日记忆，境界越高被回收的整段记忆越长」。坏例：「背因果债/身上留印」——空话，不合格。
- \`escalationAxis\`：升级必须是因果链条（能力/身份变了才进得去新地方），不是地名清单。写清"因为主角变成了X，所以能进Y、被W盯上"。
- \`spark\`：把上面三样压缩成一句能直接当书名的卖点（必须看得出主角亲手做什么、代价是什么、往哪升级）。
- \`firstAction\`：第 1 章引爆瞬间，主角亲手做的第一个动作，必须有肉疼压迫（被逼/被卡/将失去什么），禁止纯偷占便宜式开局。
【硬规则】
1. 主角是干活的人，不是观众、不是发包方、不是等别人替他打工的老板；委派型外挂必须同时写清主角本人每章亲手付的动作和风险。
2. 幕后操盘可以有，但本人在局内也要亲手付代价和风险，且埋线动机须交代「被迫」或「对手该死」。
3. 句式别复读：不要每条都「越X越Y」、不要每条都「我在……却……」；本批多种句法轮换。
4. 严守 USER 给的赛道边界与时代质感（不串赛道、不用错时代词、不重复同一种亲属/背景设定）。
【作者的尺子】USER 里若有「作者亲手选中的卡」，学它们引擎的成色（写法可学、内容不可抄）；若有「作者亲手毙掉的卡」，避开它们的问题（尤其句式和毛病），不要学其句式。
返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"3-7字短标签","genre":"所属赛道（填 USER 赛道清单之一）","flavor":"气质标签（偏爽点/偏悬疑/偏日常/偏燃等自选，≤10字）","engine":"主角亲手动作循环","cost":"触发+损失+变重","escalationAxis":"因果升级链条","spark":"24-62字卖点","firstAction":"12-28字第1章引爆"}]}。`;

const CRITIC_SYSTEM_V8 = `你是独立筛稿责编，和作者不是同一个人，不替作者圆场；本批没有必须毙掉的配额，杀多少由卡本身决定。
【先做 100 章拷问（逐条判定布尔，再打分）】
- \`qActive\`：\`engine\` 是否主角每章亲手执行、亲手冒险？只负责看着/收香/数钱/让徒弟或神明代劳 → false。
- \`qRegen\`：机制是否每次使用就自动吐出下一个麻烦/新目标？一次性机关、一个梗玩一本书、卖货数钱循环 → false。
- \`qCost\`：\`cost\` 是否同时有触发条件 + 可见损失 + 随升级变重？只有「背债/留印/变重」空话 → false。
- \`qScale\`：\`escalationAxis\` 是否是因果链条且至少两级质变？只有地名清单或「越来越强」→ false。
四问任一 false：\`killed=true\` 且 \`freshnessScore ≤ 5\`（代码会机械执行，你给高了也会被打回）。
【再判三件事】
1. 新意：和市面常见套路比，规则/切口/限制有无真微创新（\`noveltyScore\`）；
2. 长线：机制滚到 50、100 章时还有没有新花样（\`longevityScore\`）；
3. 硬伤必毙：陈年复印机梗、强力胶拼贴（两个不搭的词硬粘）、赛道串味/现代词出戏、假动机口嗨（喊送死喊亏钱却零代价）、道德爽点错位（拿无辜者当实验品/试药还以此为爽）。
【打分】\`freshnessScore\`=可用性总分（能不能扩成 100 万字）：四问全过且扛追问 8–10；四问全过但一问勉强 6–7；任一问 false 或硬伤必毙 1–5。
每条必须给 \`evidence\`：从该卡 \`engine\`/\`cost\`/\`spark\` 里摘一句 ≤20 字的原文片段作证据，verdict 里点明问题（如「Q1主角旁观：『夜里神明替他打工』」）。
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

interface FreeSpark {
  hookLabel: string;
  genre: string;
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
    /** @deprecated v8 ignores pre-assigned emotion/mode slots; kept for API compat (UI folds them into moodHint). */
    emotionKeys?: string[];
    /** @deprecated v8 ignores pre-assigned emotion/mode slots; kept for API compat. */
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
      ? `\n【作者亲手选中的卡（学其引擎成色，不抄内容）】\n${options.likedExamples.slice(-3).map((x) => `- ${x.slice(0, 140)}`).join("\n")}`
      : "";
  const dislikedBlock =
    options.dislikedExamples && options.dislikedExamples.length > 0
      ? `\n【作者亲手毙掉的卡（避开这些毛病，别学其句式）】\n${options.dislikedExamples.slice(-3).map((x) => `- ${x.slice(0, 140)}`).join("\n")}`
      : "";

  // Small free-form batches; each batch sees what previous batches wrote.
  const batchSize = 4;
  const batches = Math.ceil(count / batchSize);
  const collected: FreeSpark[] = [];
  const avoidAngles: string[] = [...(options.avoidAnchors ?? [])];

  for (let b = 0; b < batches; b++) {
    const n = Math.min(batchSize, count - b * batchSize);
    if (n <= 0) break;
    const avoidBlock =
      avoidAngles.length > 0
        ? `\n【本轮已写过的角度（不要撞型、不要换词复读）】\n${avoidAngles.slice(-18).map((x) => `- ${x.slice(0, 60)}`).join("\n")}`
        : "";
    const userPrompt = [
      `【赛道边界】\n${genreGuide}`,
      likedBlock,
      dislikedBlock,
      options.moodHint?.trim() ? `\n【作者口味提示】${options.moodHint.trim()}` : "",
      avoidBlock,
      `\n请自由创作本批 ${n} 条火种（赛道在下列清单内自选、气质标签自选，不要为了凑标签硬拼设定）：${activeGenres.join("、")}。每条先立 engine/cost/escalationAxis，再压缩成 spark 并写 firstAction。`,
      `\n返回严格 JSON：{"sparks":[...${n}条]}，index 按本批 0 起编。`,
    ]
      .filter(Boolean)
      .join("\n");

    const batchRes = await callStructured(provider, DIVERGE_SYSTEM_V8, userPrompt, RawSparkBatchSchema, {
      temperature: 0.95,
      maxTokens: 8192,
      timeoutMs: 120_000,
      label: `野火种盲盒v8 ① 自由发散（第 ${b + 1}/${batches} 批 · ${n} 条）`,
    });

    for (const sp of batchRes.data.sparks) {
      const item: FreeSpark = {
        hookLabel: sp.hookLabel.trim(),
        genre: sp.genre.trim() || activeGenres[0]!,
        flavor: sp.flavor.trim(),
        engine: sp.engine.trim(),
        cost: sp.cost.trim(),
        escalationAxis: sp.escalationAxis.trim(),
        spark: sp.spark.trim(),
        firstAction: sp.firstAction.trim(),
      };
      collected.push(item);
      avoidAngles.push(`${item.hookLabel}：${item.engine.slice(0, 36)}`);
    }
  }

  if (collected.length === 0) {
    throw new Error("本轮发散未返回有效火种，请重试");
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

  const criticPrompt = [
    `以下是刚生成的 ${deduped.length} 条火种。请先做 100 章四问，再按维度打分；没有配额，别为了凑数乱杀或放水：`,
    deduped
      .map(
        (a, i) =>
          `[${i}]（${a.genre} · ${a.flavor}）${a.hookLabel}：${a.spark} ｜ 引擎：${a.engine} ｜ 代价：${a.cost} ｜ 升级轴：${a.escalationAxis} ｜ 第1天动作：${a.firstAction}`,
      )
      .join("\n"),
    `\n请按 index 逐条返回严格 JSON：{"reviews":[...]}。`,
  ].join("\n");

  const criticRes = await callStructured(
    criticProvider,
    CRITIC_SYSTEM_V8,
    criticPrompt,
    CriticBatchSchema,
    {
      temperature: 0.15,
      maxTokens: 8192,
      timeoutMs: 120_000,
      label: `野火种盲盒v8 ② 独立责编筛稿（${deduped.length}条 · 无配额）`,
    },
  );

  const reviewByIdx = new Map(criticRes.data.reviews.map((r) => [r.index, r]));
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
    const score = rev ? (gateFailed ? Math.min(rev.freshnessScore, 5) : rev.freshnessScore) : 6;
    const killed = rev ? rev.killed || rev.freshnessScore <= 5 || gateFailed : false;
    let verdict = rev?.verdict ?? "通过初筛";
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
