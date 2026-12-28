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

const DIVERGE_SYSTEM = `你是拆透了 12 本 5.7 万～105 万在读（5.4 分～9.1 分全光谱正反教材）头部爆款新书的金牌网文脑洞主笔。
【分工非常清晰 — 绝不要把两栏写混！】
- \`spark\`（24–62 字）：**这本书的核心脑洞与长线卖点承诺**（可直接点出“核心规则 + 长线爽感前景 + 半句有趣限制”，让人一眼想追 100 万字！）；
- \`firstAction\`（12–28 字）：**第 1 章引爆的那个瞬间 / 主角第 1 天的具体动作**（停在刚点火的那一秒，绝不与 \`spark\` 重复复述！）。

五大黄金结构 + 高口碑加分项（每条自然融进 2–3 条，不用硬塞全部！）：
1. **「好消息 + 坏消息 / 别扭行为前置条件」**：好消息保证爽感，别扭限制制造真实痛感、笑点与长线（严禁只喊“求死/不怕输”却零代价口嗨！）；
2. **「表里双层信息差」**：主角内心社畜狂叫/只想苟命/小心眼算计 **vs** 外人视角误读成高冷傲慢/绝世高人/最终大反派（两本 9.1 分的共通王牌！）；
3. **「见证者扩音器」**：实时弹幕/直播间/执法记录仪/模拟器外本体吐槽/帝关万族/高层震惊——让离谱操作有眼睛替读者破防；
4. **「可无限重开的繁殖容器 / 轻策略取舍外挂」**：新功法词条 / 盲盒开奇物 / 每世轮回 / 每次模拟抽词条继承 / **每日 3 选 1 策略权衡（情报 vs 易暴露临时增益 vs 憋点数换永久）** / 每 3-5 章换新场景；
5. **赛道边界 & 时代质感**：
   - 「都市高武」有霓虹都市下的超凡/武道/灵术战斗张力；「都市脑洞」靠国民日常场景+极端错位/骚操作炸场；
   - 「玄幻脑洞」是大类（包含仙侠修真作为其中一支），同批光谱铺开；「仙侠修真」专注长生/大道/因果/宗门散修/山海志怪；
   - **严禁用错时代词**（古风玄幻禁止“停电号角 / 弹出一整屏 / PPT / KPI”等现代出戏词！），同批不要重复用“护妹妹”等同一亲属/背景设定，也不要整批复读“世人以为X其实Y”或油腻网梗（“歪嘴/龙王/桀桀桀”）。

返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"3-7字短标签","spark":"24-62字核心脑洞卖点（含长线预期与有趣限制）","firstAction":"12-28字第1章引爆瞬间/首日具体动作"}]}。`;

const CLICHE_CRITIC_SYSTEM = `你是看过三千本起点/番茄爆款新书、既懂商业爽感又绝不手软的首席筛稿责编。
【重要原则】**不要因为一个火种属于“直给爽感派 / 繁殖型外挂 / 满级无敌流”就误杀爆款苗子**——也**不要因为 \`spark\` 写出了长线卖点前景就误判它为“剧透”**！

但请你**严格把关（每批至少筛掉 35%–50% 的平庸货，宁缺毋滥！）**。
只要踩中以下任意一条，**或者你自己评语里出现“一次性 / 逻辑虚 / 略拼贴 / 太被动 / 没代价无聊 / 撞题 / 现代词出戏”**，**必须直接 \`killed=true\` 且 \`freshnessScore ≤ 5\`**（严禁一边骂缺点一边给 6 分放水！）：
1. **毫无微创新的陈年复印机**：连半点新规则/新切口/新限制都没有；
2. **段子/强力胶拼贴**：硬粘两个不搭的词、只能笑 2 秒撑不住长篇；
3. **逻辑虚/命题硬凑**：前提站不住、像硬凑出来凑数的；
4. **越界失味 / 现代词出戏 / 同批撞题**：仙侠混入非修真西幻或现代办公梗；古风玄幻混入“停电号角”等现代词；同批 2 条以上扎堆同一意象或同一亲属设定（如重复出现“护妹妹”）→ 只留最强 1 条！
5. **白送平推无张力 或 玩法一次性易熄火**：没有“坏消息/前置限制”，或者爽完第 1 次就没法滚下去；
6. **假“反向动机”口嗨 / 降智油腻玩梗（5.4 分雷区）**：比如嘴上喊“我要送死/我想亏钱”却毫无真实限制和痛感、纯靠廉价掌掴反派或“歪嘴/龙王/师妹倒贴”撑场面 → 直接毙掉！

评分标准：
- 1–5 分：killed=true（直接毙掉！）
- 6–7 分：确实没有明显硬伤、有明确爽点与长线抓手
- 8–10 分：卖点炸裂、限制巧妙、第 1 章引爆点带劲，一看就能冲榜单！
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
