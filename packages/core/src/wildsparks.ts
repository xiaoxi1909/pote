import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box ("野火种盲盒")
//
// Core anti-cliché architecture (ZERO banned-word lists inside generator!):
// 1. Structural Collision Engine: pure JS shuffles orthogonal (Anchor × Twist)
//    pairs from concrete everyday slices & genre mechanics — pushing the LLM
//    mathematically away from its training-data cliché peak.
// 2. Two-Pass Separation:
//    - Call 1 (Diverge, temp=0.88): freely turns 18 distinct collisions into
//      ultra-short, vivid, image-first ≤45-char sparks (NO outlines/3-gates!).
//    - Call 2 (Cold Critic, temp=0.15): veteran web-novel editor cold-scores
//      freshness/cliché/interest and KILLS stale/boring/filler ones with blunt
//      one-line verdicts. The UI shows killed sparks collapsed so nothing is
//      a black box.
// 3. Batch deduplication: caller passes recently seen anchors so every roll
//    explores genuinely fresh territory.
// ---------------------------------------------------------------------------

const URBAN_ANCHORS = [
  "外卖骑手的备注栏",
  "小区物业门禁刷卡机",
  "深夜医院自助挂号机",
  "地铁安检X光屏幕",
  "二手家电回收货车",
  "婚礼司仪的备用手卡",
  "驾校科三副驾刹车",
  "快递驿站滞留包裹",
  "早市缺斤少两电子秤",
  "老破小房产中介带看",
  "理发店办卡退费前台",
  "24小时打印店废纸篓",
  "相亲饭局AA账单",
  "学校失物招领玻璃柜",
  "夜市摆摊收款音响",
  "高层电梯楼层按键",
  "宠物医院寄养笼位",
  "网约车司机导航语音",
  "菜市场水产摊杀鱼案",
  "社区图书馆逾期书架",
  "酒店前台退房查房单",
  "夜市套圈最角落摆件",
  "搬家公司丢下的纸箱",
  "修表摊最底层的抽屉",
  "老年活动中心麻将桌",
  "高考考场外等待家长",
  "影楼废掉的婚纱底片",
  "共享充电宝弹出的机槽",
  "老式居民楼顶水箱盖",
  "医院太平间外的长椅",
] as const;

const XUANHUAN_ANCHORS = [
  "宗门收徒测灵石碑",
  "雷劫云层里的闪电",
  "杂役院挑水的烂木桶",
  "护山大阵缺角的阵眼",
  "废丹房倒药渣的坑",
  "千年古碑风化的缺字",
  "妖兽森林边上的界石",
  "仙门大比抽签的竹筒",
  "外门饭堂打饭的铁勺",
  "秘境出口卡住的门槛",
  "老祖闭关门前的铜锁",
  "功法阁最底层的残页",
  "飞舟船尾漏风的舱板",
  "灵兽园拒食的小土狗",
  "天机阁算错的卦签",
  "镇压魔头的生锈铁链",
  "渡劫前刚立好的墓碑",
  "仙城城门收税的秤",
  "宗门戒律堂的木牌",
  "药田里半夜挪窝的灵草",
  "传讯玉简里的未读语音",
  "飞升台年久失修的台阶",
  "血脉祠堂蒙灰的牌位",
  "坊市摆摊的破油布",
  "剑冢里唯一生锈的铁剑",
  "夺舍失败留下的残魂",
  "天道降下的空白罚单",
  "仙门外门发错的腰牌",
  "炼器炉里烧化失败的铁",
  "鬼市收尾灯熄前的摊位",
] as const;

const URBAN_TWISTS = [
  "会按字面意思强行兑现一次荒唐小事",
  "把周围人藏着的最丢人念头翻译成大白话",
  "误把主角识别成完全离谱的高阶物种或大人物",
  "代价和收益莫名其妙转嫁给了刚才挑衅的那个人",
  "每天深夜会多出一条来自明天的错误记录",
  "只要按最笨的土办法操作就能卡出隐藏bug",
  "意外连通了另一个画风截然不同的世界窗口",
  "把原本的倒霉损耗反过来折算成逆天加成",
  "被全城误读成了某位失踪狠人的暗号",
  "里面吐出来的东西正好缺主角身上某样无关紧要的废品",
  "突然长出了极度护短又嘴毒的奇葩脾气",
  "把抽象情绪或关系硬生生压成了能摸到的实物",
  "强行把一件日常小事拉进了离谱的生死赌局",
  "唯独对主角豁免了某个全城人都必须遵守的常识",
  "每次出故障都会顺手泄露一条不该存在的捷径",
  "让原本装腔作势的人当场社死反噬",
] as const;

const XUANHUAN_TWISTS = [
  "突然出了逻辑bug，按完全离谱的反向规则运行",
  "把原本至高无上的大道法则扭成接地气的荒诞规矩",
  "因果倒置——结果先砸脸上了，原因还没发生",
  "意外暴露出整个修真界其实都在集体糊弄一件事",
  "能把废材垃圾、副作用或走火入魔反炼成稀世奇物",
  "自己长出了反骨意识，专门跟高高在上的强者对着干",
  "强行把两个画风完全不搭的境界/体系绑在一起",
  "错位认主，把一个只想躺平的小透明当成灭世大佬",
  "每次显灵都要顺手收割旁人刚才吹出去的牛",
  "藏着一条只有外行人用蠢办法才能撬开的暗门",
  "把抽象的运道、誓言或吹牛直接凝成活物跑出来了",
  "提示整个所谓飞升/成仙机制其实是个烂尾半成品",
  "能让主角反过来给天道/老祖/雷劫开出荒唐条件",
  "跟一个死对头绑成双向共生，谁想坑对方先坑自己",
  "每次重来一寸都会多出一个越滚越离谱的误会",
  "本来用来坑死人的绝地，意外被主角玩成了自助餐厅",
] as const;

const GENRE_EXTRA_ANCHORS: Record<string, readonly string[]> = {
  悬疑灵异: [
    "殡仪馆夜班对讲机",
    "老宅拆迁留下的鞋柜",
    "深夜末班公交报站器",
    "医院4楼不存在的门",
    "古村祠堂新补的族谱",
    "租房合同夹着的旧照片",
    "凌晨三点敲门的保洁",
    "山村庙会散场后的戏台",
  ],
  科幻末世: [
    "避难所配给售货机",
    "报废机甲的驾驶日志",
    "月球基地漏气的前舱",
    "基因检测报错的弹窗",
    "时间胶囊提前弹开的盖",
    "星际垃圾船的废铁堆",
    "仿生人保姆的坏情绪",
    "末日超市最后一件过期品",
  ],
  历史架空: [
    "县衙后院漏雨的档案",
    "宫门守夜侍卫的灯笼",
    "科举发榜贴歪的榜纸",
    "边关驿站迟到的军报",
    "当铺压箱底的破玉佩",
    "皇陵守墓人的食谱",
  ],
  仙侠修真: XUANHUAN_ANCHORS,
  轻喜剧日常: URBAN_ANCHORS,
};

export interface WildCollision {
  index: number;
  genre: string;
  anchor: string;
  twist: string;
}

export interface WildSpark {
  id: string;
  genre: string;
  /** Ultra-short punchy idea sentence (ideally 20-45 chars, vivid, open-ended) */
  spark: string;
  /** Short 3-6 char punchy handle/image tag */
  hookLabel: string;
  /** Anchor used to produce this spark (for cross-roll deduplication) */
  anchor: string;
  twist: string;
  /** Critic freshness score 1-10 */
  freshnessScore: number;
  /** Critic blunt verdict (why it's fresh OR why it got killed) */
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

/**
 * Pure deterministic collision generator:
 * picks `count` distinct (anchor × twist) pairs strictly inside `genres`,
 * actively avoiding `avoidAnchors` from recent rolls.
 */
export function rollWildCollisions(
  genres: string[],
  count = 16,
  avoidAnchors: string[] = [],
): WildCollision[] {
  const activeGenres =
    genres.length > 0 ? genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const avoidSet = new Set(avoidAnchors.map((a) => a.trim()).filter(Boolean));
  const usedAnchors = new Set<string>();
  const usedPairs = new Set<string>();
  const out: WildCollision[] = [];

  const getPool = (g: string): { anchors: readonly string[]; twists: readonly string[] } => {
    if (g.includes("玄幻") || g.includes("仙侠")) {
      return { anchors: XUANHUAN_ANCHORS, twists: XUANHUAN_TWISTS };
    }
    if (GENRE_EXTRA_ANCHORS[g]) {
      return {
        anchors: GENRE_EXTRA_ANCHORS[g]!,
        twists: g.includes("都市") || g.includes("喜剧") ? URBAN_TWISTS : XUANHUAN_TWISTS,
      };
    }
    return { anchors: URBAN_ANCHORS, twists: URBAN_TWISTS };
  };

  for (let i = 0; i < count; i++) {
    const g = activeGenres[i % activeGenres.length]!;
    const { anchors, twists } = getPool(g);
    const freshAnchors = shuffle(
      anchors.filter((a) => !usedAnchors.has(a) && !avoidSet.has(a)),
    );
    const fallbackAnchors = shuffle(anchors.filter((a) => !usedAnchors.has(a)));
    const anchor = freshAnchors[0] ?? fallbackAnchors[0] ?? shuffle(anchors)[0]!;
    usedAnchors.add(anchor);

    const twistCandidates = shuffle(twists);
    let twist = twistCandidates[0]!;
    for (const tw of twistCandidates) {
      if (!usedPairs.has(`${anchor}::${tw}`)) {
        twist = tw;
        break;
      }
    }
    usedPairs.add(`${anchor}::${twist}`);
    out.push({ index: i, genre: g, anchor, twist });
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

const DIVERGE_SYSTEM = `你是专门负责炸出“让人愣住一秒、嘴角一歪、立刻想脑补后续”的超短网文火种的怪才。
【灵感不是大纲！】你绝不要写书名，绝不要写前期/中期/后期，绝不要解释世界观或盈利模式。
你只写 **1 句有画面、有反差、留足想象空隙的 20–48 字火种**，让人一眼看见一个不对劲的瞬间！

格式示范（只学这种“短、野、留白、有画面”的质感，绝不照抄题材）：
- "深夜刚关店，门口那台停电三年的旧冰箱突然自己吐出一张明天的买菜小票，最后一行印着我的名字。"
- "全宗门都在抢天阶功法，只有我在藏经阁角落捡到本《如何礼貌劝退雷劫》，翻开第一页全是红包二维码。"

硬准则：
1. 必须忠实基于分配给你的每一组【具体锚点 × 反常机制】碰撞出全新画面；
2. 每条独立成立，彼此风格与画风尽量拉开；
3. 严禁写成“什么流/前期中期后期/商业计划书”，只留最带劲的那一瞬间！
返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"3-7字画面感短词","spark":"20-48字超短野火种"}]}。`;

const CLICHE_CRITIC_SYSTEM = `你是看过三千本起点/番茄/知乎网文、极其毒舌冷血的首席筛稿责编。
你的唯一工作是：**从一批 1 句话脑洞火种里，无情毙掉所有过时、老套、平庸、像 AI 流水线、没画面或太像大纲的垃圾！**

评判标准（狠一点，宁缺毋滥，通常要毙掉 35%–55% 的平庸货）：
- freshnessScore (1–10)：
  - 1–5 分（必须 killed=true）：用烂的老梗换皮、毫无新意的套路（例如看一眼就知道后文怎么装逼打脸的、枯燥办事/算账/职场汇报、空洞谜语人、为了奇葩而奇葩根本没法脑补后续的、长篇大论解释设定的）。
  - 6–7 分：还行，有一点意思，但不够炸。
  - 8–10 分：真正让人心里“卧槽/哈哈/不对劲”的新鲜切口，立刻想看下一页！
- verdict：用一句大白话毒舌点破（≤24 字）。例如："陈年老套路，换了个壳而已" / "空心装逼没画面" / "画面绝了，想立刻看下一秒" / "这个反差真新鲜，留着！"。
- 必须确保每一条输入的 index 都在 reviews 里有对应评价。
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

  const count = Math.min(20, Math.max(8, options.count ?? 16));
  const collisions = rollWildCollisions(options.genres, count, options.avoidAnchors ?? []);
  const collisionLines = collisions
    .map(
      (c) =>
        `[${c.index}] 题材=${c.genre} ｜ 具体锚点=${c.anchor} ｜ 反常机制=${c.twist}`,
    )
    .join("\n");

  // PASS 1: Free divergence across mathematically orthogonal (Anchor × Twist) collisions
  const divergePrompt = [
    `请分别基于以下 ${collisions.length} 组互不相干的碰撞，各自炸出 1 条 **20–48 字、让人一秒有画面又留白** 的超短野火种：`,
    collisionLines,
    options.moodHint?.trim() ? `\n【作者顺手提的味道偏好】${options.moodHint.trim()}` : "",
    `\n返回严格 JSON：{"sparks":[...${collisions.length}条]}，不要写书名，不要写三段论大纲！`,
  ]
    .filter(Boolean)
    .join("\n");

  const divergeRes = await callStructured(
    provider,
    DIVERGE_SYSTEM,
    divergePrompt,
    RawSparkBatchSchema,
    {
      temperature: 0.86,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `野火种盲盒 ① 碰撞发散（${collisions.length}组）`,
    },
  );

  // Align generated sparks back to their exact collision slot
  const byIdx = new Map(divergeRes.data.sparks.map((s) => [s.index, s]));
  const aligned = collisions
    .map((c) => {
      const hit = byIdx.get(c.index);
      if (!hit) return null;
      return { ...c, hookLabel: hit.hookLabel.trim(), spark: hit.spark.trim() };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (aligned.length === 0) {
    throw new Error("本轮发散未返回有效火种，请重试");
  }

  // PASS 2: Independent Cold Veteran Editor Critic kills clichés & boring fillers
  const criticPrompt = [
    `以下是刚生成的 ${aligned.length} 条超短网文火种，请你冷血筛稿、无情毙掉过时/老套/平庸/没画面的条目：`,
    aligned
      .map((a) => `[${a.index}]（${a.genre}）${a.hookLabel}：${a.spark}`)
      .join("\n"),
    `\n请按 index 逐条返回严格 JSON：{"reviews":[...]}。记住：至少狠狠筛掉平庸的老梗（宁缺毋滥）！`,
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
      label: `野火种盲盒 ② 毒舌责编毙老梗（${aligned.length}条）`,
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
      anchor: a.anchor,
      twist: a.twist,
      freshnessScore: score,
      verdict: rev?.verdict ?? "通过初筛",
      killed,
    };
  });

  // Sort fresh highest-first; keep killed ordered by score desc for transparency
  const fresh = all
    .filter((s) => !s.killed)
    .sort((a, b) => b.freshnessScore - a.freshnessScore);
  const killed = all
    .filter((s) => s.killed)
    .sort((a, b) => b.freshnessScore - a.freshnessScore);

  return {
    fresh,
    killed,
    providerName: divergeRes.providerName,
    model: divergeRes.model,
    generatedAt: new Date().toISOString(),
  };
}
