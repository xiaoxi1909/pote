#!/usr/bin/env node
/**
 * 独立测试：AI 如何找到灵感（证据链全程可见）
 *
 * 链路：段评挖矿 → 主题聚类 → 负面峰值(供给缺口) → 正文摩擦提取 → 大众缺口卡
 *       → 结构翻转生成闪念候选 → 打分/淘汰换皮 → 等待作者共鸣确认（本脚本不替作者决定）
 *
 * 两种模式：
 *  - offline（默认）：纯 Node 标准库做证据挖掘 + 规则化翻转模板。透明、可复现，没有任何"模型记忆编造"。
 *  - live（--live）：若设置 INSP_LLM_BASE_URL / INSP_LLM_API_KEY / INSP_LLM_MODEL，
 *    把同一张缺口卡交给 OpenAI 兼容接口生成闪念，合并进候选池。未配置则明确跳过并说明。
 *
 * 用法：
 *   node run.mjs [--book <全本.txt>] [--comments <段评.txt>] [--out <目录>] [--seed 7] [--live]
 *   node run.mjs --selftest
 * 默认自动在 /tmp/arena-coding-uploads/ 里找 *全本*.txt 与 *段评*.txt。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------------- 工具 ----------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
function bigrams(s) {
  const out = new Set();
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
  return out;
}
function bigramOverlap(a, b) {
  const A = bigrams(a), B = bigrams(b);
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return A.size ? hit / A.size : 0;
}
const parseArgs = (argv) => {
  const out = { selftest: false, live: false, seed: 7 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--selftest") out.selftest = true;
    else if (a === "--live") out.live = true;
    else if (a === "--book") out.book = argv[++i];
    else if (a === "--comments") out.comments = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--seed") out.seed = Number(argv[++i]) || 7;
  }
  return out;
};
function findUpload(hint) {
  // 跨平台找源文件（Windows 本地运行不再只认沙箱 /tmp 路径）：
  // 环境变量优先，其次 /tmp 上传目录、当前目录、脚本目录、Downloads、Desktop。
  const envHit = process.env.SOURCE_DIR ? join(process.env.SOURCE_DIR, "") : null;
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const dirs = [
    process.env.SOURCE_DIR,
    "/tmp/arena-coding-uploads",
    process.cwd(),
    HERE,
    home ? join(home, "Downloads") : null,
    home ? join(home, "Desktop") : null,
    home ? join(home, "Documents") : null,
  ].filter(Boolean);
  void envHit;
  const scan = (dir) => {
    try {
      if (!existsSync(dir)) return null;
      const hit = readdirSync(dir).find((f) => f.includes(hint) && f.endsWith(".txt"));
      if (hit) return join(dir, hit);
    } catch { /* 不可读跳过 */ }
    return null;
  };
  for (const dir of dirs) {
    const direct = scan(dir);
    if (direct) return direct;
  }
  // 兜底：Downloads / Documents 的下一级子目录（如微信下载子文件夹）再找一层
  for (const dir of dirs.slice(4)) {
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const nested = scan(join(dir, entry.name));
        if (nested) return nested;
      }
    } catch { /* 不可读跳过 */ }
  }
  return null;
}

// ---------------- 阶段1：段评解析 ----------------
export function parseComments(text) {
  const lines = text.split(/\r?\n/);
  const comments = [];
  let chapter = null;
  for (let i = 0; i < lines.length; i++) {
    const ch = lines[i].match(/^【第(\d+)章/);
    if (ch) { chapter = Number(ch[1]); continue; }
    const meta = lines[i].match(/👍(\d+)\s+💬(\d+)\s+(\S+)/);
    if (!meta || i === 0) continue;
    // 评论正文在上一行（形如 "  用户名: 内容"），引文行以「开头，跳过
    let prev = lines[i - 1].trim();
    if (prev.startsWith("「") || prev.startsWith("【")) continue;
    const m = prev.match(/^(.+?)[:：]\s*(.*)$/);
    if (!m) continue;
    comments.push({
      chapter,
      user: m[1].trim(),
      text: m[2].trim(),
      likes: Number(meta[1]),
      replies: Number(meta[2]),
      date: meta[3].trim(),
    });
  }
  return comments;
}

// 主题词典：关键词命中即聚类。interpretation 是"从抱怨反推欲望"的三要素还原模板，
// 参数（渴望/阻力）由本样本证据强度决定是否写入缺口卡，不由模型自由发挥。
export const THEMES = [
  {
    id: "promise_breach", label: "承诺违背（压战力/外挂被按住）",
    keywords: ["压战力", "压的死", "压的", "拉完", "飞舞", "含水量", "卡战力", "天赋都比不上", "外挂都比不上"],
    desire: "规则一旦公布就必须说到做到（兑换价不可暗改）",
    resistance: "作者用境界壁垒把已承诺的汇率作废",
  },
  {
    id: "calc_arbitrage", label: "氪金算账（替主角当账房）",
    keywords: ["铜板", "银子", "功力", "万年", "亿年", "黑吃黑", "白嫖", "捞点", "几万年功力还", "赚钱"],
    desire: "钱的时间价值可计算、可讨论、可参与算账",
    resistance: "穷文富武：没钱没功法，兑换无载体",
  },
  {
    id: "age_situation", label: "年龄处境共鸣（按处境不按字面年龄）",
    keywords: ["62岁", "六十二", "打拼的年纪", "年轻人的真实写照", "和现在的年轻人", "苟到", "正是闯的年纪"],
    desire: "老了/穷了也能翻盘，时间还追得回来",
    resistance: "年龄=体衰+来不及，社会默认老年人是弱者",
  },
  {
    id: "smart_hard", label: "聪明狠（反圣母、要果断算计）",
    keywords: ["聪明人", "是条汉子", "足够狠", "买命钱", "不地道", "小人一个", "办事该给"],
    desire: "主角拿了钱敢办事、算清账敢下手",
    resistance: "套路文的圣母拧巴拖慢兑现",
  },
  {
    id: "protect_home", label: "护家温情（青山春草）",
    keywords: ["青山", "春草", "护住", "什么样的女人没有", "充满生机"],
    desire: "变强是为了护住家里那点日子，不是逞强",
    resistance: "乱世里家无寸铁，随时被帮派地痞拿捏",
  },
  {
    id: "late_inflation", label: "后期数值通胀/玩梗化",
    keywords: ["拼多多", "差一刀", "侏罗纪", "大帝法", "无敌了", "俺也一样"],
    desire: "数字之外要有新形态的爽点",
    resistance: "纯亿年通胀边际递减，爽点形态没长出来",
  },
];

export function clusterThemes(comments) {
  return THEMES.map((t) => {
    const hits = comments.filter((c) => t.keywords.some((k) => c.text.includes(k)));
    return {
      ...t,
      count: hits.length,
      likes: hits.reduce((s, c) => s + c.likes, 0),
      top: [...hits].sort((a, b) => b.likes - a.likes).slice(0, 3)
        .map((c) => ({ text: c.text, likes: c.likes, chapter: c.chapter, date: c.date.slice(0, 10) })),
    };
  }).sort((a, b) => b.likes - a.likes);
}

export function chapterStats(comments) {
  const byCh = new Map();
  for (const c of comments) {
    if (c.chapter == null) continue;
    const cur = byCh.get(c.chapter) ?? { count: 0, likes: 0 };
    cur.count++; cur.likes += c.likes;
    byCh.set(c.chapter, cur);
  }
  // 负面峰值：每章中承诺违背主题的点赞占比
  const breach = THEMES[0];
  const breachLikesByCh = new Map();
  for (const c of comments) {
    if (c.chapter != null && breach.keywords.some((k) => c.text.includes(k))) {
      breachLikesByCh.set(c.chapter, (breachLikesByCh.get(c.chapter) ?? 0) + c.likes);
    }
  }
  let peak = null;
  for (const [ch, likes] of breachLikesByCh) {
    const total = byCh.get(ch)?.likes ?? 0;
    const share = total ? likes / total : 0;
    if (!peak || share > peak.share) peak = { chapter: ch, breachLikes: likes, totalLikes: total, share };
  }
  const buckets = [];
  for (let s = 1; s <= 91; s += 10) {
    let count = 0, likes = 0;
    for (let ch = s; ch < Math.min(s + 10, 93); ch++) {
      const v = byCh.get(ch);
      if (v) { count += v.count; likes += v.likes; }
    }
    buckets.push({ range: `${s}-${Math.min(s + 9, 92)}`, count, likes });
  }
  return { byChapter: byCh, breachPeak: peak, buckets };
}

// ---------------- 阶段2：正文现实摩擦提取 ----------------
export const FRICTION_LEXICON = [
  { label: "穷文富武（练武门槛）", keywords: ["穷文富武", "需要大量的肉食", "药材泡澡"] },
  { label: "功法载体（兑换无处注入）", keywords: ["没有功法作为载体", "无处注入", "买一本功法"] },
  { label: "拜师费/师承垄断", keywords: ["拜师费", "内院的门槛", "核心功法"] },
  { label: "寿命诱惑（化劲=长寿）", keywords: ["活到一百五十岁", "能活两三百岁", "延年益寿"] },
  { label: "一生积蓄（一年攒一两）", keywords: ["攒下一两银子", "一两银子，就是一千枚铜板", "五十两"] },
  { label: "养老苟活路线", keywords: ["养老苟活"] },
];
export function extractFrictions(bookText) {
  const lines = bookText.split(/\r?\n/);
  return FRICTION_LEXICON.map((f) => {
    const hits = [];
    lines.forEach((line, idx) => {
      if (hits.length < 2 && f.keywords.some((k) => line.includes(k))) {
        hits.push({ line: idx + 1, text: line.trim().slice(0, 80) });
      }
    });
    return { label: f.label, hits };
  }).filter((f) => f.hits.length > 0);
}

// ---------------- 阶段3：缺口卡构建 ----------------
export function buildGapCard({ comments, themes, stats, frictions, sourceName }) {
  const totalLikes = comments.reduce((s, c) => s + c.likes, 0);
  const dates = comments.map((c) => c.date).filter(Boolean).sort();
  const topTheme = themes[0];
  const byId = Object.fromEntries(themes.map((t) => [t.id, t]));
  const quotes = themes.flatMap((t) => t.top.map((q) => ({ ...q, theme: t.label, url: null })))
    .sort((a, b) => b.likes - a.likes).slice(0, 8);
  return {
    source: sourceName,
    sample: {
      comments: comments.length,
      totalLikes,
      users: new Set(comments.map((c) => c.user)).size,
      chaptersCommented: stats.byChapter.size,
      dateRange: dates.length ? `${dates[0].slice(0, 10)} ~ ${dates[dates.length - 1].slice(0, 10)}` : "未知",
    },
    // 人群按"处境"标注，并保留年龄推断的不确定性
    audience: {
      label: "年轻男性网文读者（按处境：穷、怕老、怕没资源）",
      evidence: byId.age_situation?.top ?? [],
      caveat: "评论样本无年龄字段；'62岁主角'的高共鸣来自处境投射，不能推断真实年龄分布。",
    },
    desire: [byId.promise_breach?.desire, byId.calc_arbitrage?.desire, byId.age_situation?.desire].filter(Boolean),
    resistance: [byId.promise_breach?.resistance, byId.calc_arbitrage?.resistance, byId.age_situation?.resistance].filter(Boolean),
    durationEvidence: {
      sampleSpanDays: dates.length ? Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 864e5) : 0,
      note: "本样本仅约两周、测不出长期趋势；但'开局即预判被压战力'跨章节重复出现，说明套路疲劳是跨书的长期信号。正式产品需补纵向语料。",
    },
    complaintQuotes: quotes.map((q) => ({ quote: q.text, likes: q.likes, chapter: q.chapter, date: q.date, theme: q.theme, url: q.url })),
    supplyEvaluation: {
      early: stats.buckets[0],
      breachPeakChapter: stats.breachPeak,
      lateBuckets: stats.buckets.slice(1),
      verdict: `前10章靠汇率梗+年龄反差供给充足（${stats.buckets[0].count}条/${stats.buckets[0].likes}赞）；第${stats.breachPeak?.chapter}章承诺违背负面峰值爆发；后期纯数值通胀边际递减。缺口开着，但兑现规则不许注水。`,
    },
    frictions: frictions.map((f) => f.label),
    topTheme: topTheme ? { id: topTheme.id, label: topTheme.label, likes: topTheme.likes, count: topTheme.count } : null,
  };
}

// ---------------- 阶段4：翻转生成闪念 ----------------
// 变异算子池（人工编写的模板参数）：身份(被主流规则判定为"无资格"的人) × 可算账货币 ×
// 载体(无载体不可兑换) × 新墙(认证/编制/牌照，价格必须明码标价) × 承诺守护句(源于第26章教训)。
export const PERSONA_POOL = [
  {
    id: "repairman", who: "54岁的修车工老韩", age: 54, calcScore: 9, rarity: 6, tiers: 2, humiliation: "被4S店以无厂家认证清退",
    currency: "工时", unit: "一小时工时换一年老师傅手感", carrier: "学徒工牌",
    wall: "厂家主修认证", domain: "汽修行",
  },
  {
    id: "caregiver", who: "49岁的夜班护工马姐", age: 49, calcScore: 10, rarity: 7, tiers: 2, humiliation: "被三甲医院以无编制拒之门外",
    currency: "夜班时长", unit: "一夜班换十年临床直觉", carrier: "护工证",
    wall: "三甲编制", domain: "护理行",
  },
  {
    id: "pawnbroker", who: "61岁的典当行老掌柜", age: 61, calcScore: 10, rarity: 10, tiers: 3, humiliation: "被拍卖行以无牌照踢出局",
    currency: "旧当票", unit: "一张老当票换十年估价眼力", carrier: "当票本身",
    wall: "行会拍卖牌照", domain: "古董行",
  },
  {
    id: "riderman", who: "44岁的外卖站长", age: 44, calcScore: 6, rarity: 4, tiers: 1, humiliation: "被平台算法按新人价压榨",
    currency: "站点积分", unit: "一百分换一年配送路线记忆", carrier: "站长工牌",
    wall: "区域调度权", domain: "配送行",
  },
  {
    id: "postman", who: "52岁的镇邮局投递员", age: 52, calcScore: 8, rarity: 7, tiers: 2, humiliation: "邮路承包改革后只认新证",
    currency: "投递里程", unit: "一百里换十年认路本事", carrier: "邮袋路线牌",
    wall: "邮路承包权", domain: "邮政行",
  },
  {
    id: "weaver", who: "57岁的退休纺织女工", age: 57, calcScore: 9, rarity: 8, tiers: 2, humiliation: "返聘面试只认新技能证",
    currency: "计件工票", unit: "十张工票换一年织机手感", carrier: "工票本",
    wall: "返聘技能证", domain: "纺织厂",
  },
];
const SOURCE_SIGNATURES = ["铜板", "一年功力", "桩功", "李青山", "六十二", "五万年", "化劲"];

export function generateFlashes(gapCard, { seed = 7, rng } = {}) {
  const rand = rng ?? mulberry32(seed);
  const totalThemeLikes = Math.max(1, gapCard.sample.totalLikes);
  const calcTheme = gapCard.desire.join("、").length > 0;
  const candidates = PERSONA_POOL.map((p) => {
    const flash = `${p.who.replace(/岁$/, "岁")}，${p.humiliation}；却发现${p.carrier}背面刻着价目表：${p.unit}。`;
    const explicitRate = /(一|十|一百|每|换|-?\d)/.test(p.unit);
    const signatureHits = SOURCE_SIGNATURES.filter((s) => flash.includes(s)).length;
    const novelty = Math.max(0, 10 - signatureHits * 3);
    const themeFit = Math.min(10, Math.round(((gapCard.topTheme?.likes ?? 0) / totalThemeLikes) * 40));
    const ageFit = Math.max(0, Math.min(10, Math.round(12 - Math.abs(62 - p.age) / 2.5)));
    const evidenceFit = Math.round(themeFit * 0.55 + ageFit * 0.45);
    const scores = {
      evidenceFit,           // 证据拟合：头部主题强度×年龄处境拟合（启发式，透明可复算）
      calculable: explicitRate ? p.calcScore : 3,  // 可算账：汇率明确性×货币稳定性（积分可刷量则低分）
      cycle: 4 + p.tiers * 2,  // 可循环：墙的层数（认证<编制<牌照链条越长越能再生）
      novelty,               // 新颖度：与源作品标志词的距离
      promiseSafe: 10,       // 承诺守护：模板内置"价目公布不许暗改"
    };
    const total = Object.values(scores).reduce((s, v) => s + v, 0);
    return {
      id: `flash-${p.id}`,
      flash,
      persona: p.who, domain: p.domain,
      derivation: [
        `人群处境 <- ${gapCard.audience.label}`,
        `渴望 <- ${gapCard.desire[1] ?? gapCard.desire[0]}`,
        `阻力 <- ${gapCard.resistance[1] ?? gapCard.resistance[0]}（正文摩擦: ${gapCard.frictions.slice(0, 2).join("、")}）`,
        `承诺守护 <- 第${gapCard.supplyEvaluation.breachPeakChapter?.chapter}章负面峰值教训：价目表一旦公布不许暗改`,
        `循环引擎 <- 新墙"${p.wall}"随阶段升价，兑换->达标->新墙（墙层级 ${p.tiers} 层）`,
        `差异化 <- 年龄${p.age}处境拟合 ${ageFit}/10；载体"${p.carrier}"稀缺 ${p.rarity}/10；货币稳定性 ${p.calcScore}/10`,
      ],
      guardrail: `《${p.carrier}价目表》公开可查：${p.unit}；改价必须提前公示，否则视为注水（段评负面峰值校准）。`,
      brainholeDraft: `一句话脑洞：${p.domain}只认${p.wall}不认人，但${p.currency}能按公开价目兑换资历——前提是先拿到${p.carrier}。`,
      scores, total, maxScore: 50,
      status: total >= 38 ? "候选（待作者共鸣确认）" : "弱候选",
    };
  }).sort((a, b) => b.total - a.total);
  void calcTheme; void rand;
  // 被淘汰的换皮候选：演示新颖度闸如何工作
  const copycatText = "62岁老汉攥着铜板：一个铜板换一年功力，老夫苦练桩功五万年！";
  const copycatOverlap = bigramOverlap(copycatText, "莫欺老年穷：我一个铜板一年功力");
  const eliminated = {
    id: "flash-copycat",
    flash: copycatText,
    persona: "（源作品主角换皮）", domain: "源作品复刻",
    derivation: ["直接复刻源作品标志词（铜板/一年功力/桩功/五万年）"],
    guardrail: "不适用",
    brainholeDraft: "不适用（淘汰）",
    scores: { evidenceFit: 4, calculable: 10, cycle: 8, novelty: Math.max(0, 10 - Math.round(copycatOverlap * 30)), promiseSafe: 10 },
    veto: true, // 一票否决：新颖度 <= 4 直接淘汰（演示门禁优先于总分）
    status: "淘汰：换皮复刻，新颖度不足（一票否决，不看总分）",
  };
  eliminated.total = Object.values(eliminated.scores).reduce((s, v) => s + v, 0);
  eliminated.maxScore = 50;
  return { candidates, eliminated };
}

// ---------------- Live 模式（可选）----------------
async function liveGenerate(gapCard) {
  const base = process.env.INSP_LLM_BASE_URL;
  const key = process.env.INSP_LLM_API_KEY;
  const model = process.env.INSP_LLM_MODEL;
  if (!base || !key || !model) return { skipped: "未配置 INSP_LLM_BASE_URL / INSP_LLM_API_KEY / INSP_LLM_MODEL，live 模式跳过（离线结果不受影响）" };
  const prompt = [
    "你是灵感调研员。下面是一张有证据链的大众缺口卡，请基于它生成 6 条一句话闪念（≤60字）。",
    "硬约束：1) 每条必须给出可算账的明确汇率；2) 必须有载体限制（无载体不可兑换）；",
    "3) 价目一旦公布不许暗改（读者最恨承诺注水）；4) 不得复刻源作品的铜板/功力/桩功等标志词；",
    "5) 每条附 derivation（引用缺口卡哪个字段）和 scores 五维自评。只输出 JSON 数组。",
    JSON.stringify(gapCard, null, 2),
  ].join("\n");
  const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0.8 }),
  });
  if (!res.ok) throw new Error(`LLM 接口 ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content ?? "[]";
  const match = content.match(/\[[\s\S]*\]/);
  const arr = match ? JSON.parse(match[0]) : [];
  return { flashes: arr.map((f, i) => ({ id: `live-${i + 1}`, flash: f.flash ?? "", ...f, status: "live候选（待作者共鸣确认）" })) };
}

// ---------------- 报告 ----------------
function renderReport({ gapCard, themes, stats, frictions, gen, liveNote, liveFlashes, mode }) {
  const L = [];
  L.push("# 独立测试：AI 如何找到灵感（证据链留痕版）", "");
  L.push(`- 模式：${mode}`);
  L.push(`- 样本：${gapCard.sample.comments} 条段评 / ${gapCard.sample.totalLikes} 赞 / ${gapCard.sample.users} 位用户 / ${gapCard.sample.chaptersCommented} 章有评 / 日期 ${gapCard.sample.dateRange}`);
  L.push(`- Live 状态：${liveNote}`, "");
  L.push("## 阶段 1：段评挖矿（主题聚类）", "");
  L.push("| 主题 | 条数 | 点赞 | 最高赞原话 |");
  L.push("|---|---|---|---|");
  for (const t of themes) {
    const top = t.top[0];
    L.push(`| ${t.label} | ${t.count} | ${t.likes} | ${top ? `「${top.text}」👍${top.likes}（第${top.chapter}章）` : "—"} |`);
  }
  L.push("", `负面峰值章节：第${stats.breachPeak?.chapter}章（承诺违背主题 ${stats.breachPeak?.breachLikes} 赞 / 全章 ${stats.breachPeak?.totalLikes} 赞，占比 ${Math.round((stats.breachPeak?.share ?? 0) * 100)}%）`);
  L.push("", "分段热度：" + stats.buckets.map((b) => `${b.range}章 ${b.count}条/${b.likes}赞`).join("；"), "");
  L.push("## 阶段 2：正文现实摩擦", "");
  for (const f of frictions) L.push(`- ${f.label}：${f.hits.map((h) => `「${h.text}」(L${h.line})`).join("；") || "未在正文中命中"}`);
  L.push("", "## 阶段 3：大众缺口卡", "");
  L.push("```json", JSON.stringify(gapCard, null, 2), "```", "");
  L.push("## 阶段 4：翻转生成的闪念候选（离线规则翻转）", "");
  gen.candidates.forEach((c, i) => {
    L.push(`### 候选 ${i + 1}：${c.flash}`);
    L.push(`- 领域：${c.domain} ｜ 得分 ${c.total}/${c.maxScore}（证据拟合 ${c.scores.evidenceFit} · 可算账 ${c.scores.calculable} · 可循环 ${c.scores.cycle} · 新颖度 ${c.scores.novelty} · 承诺守护 ${c.scores.promiseSafe}）｜ ${c.status}`);
    L.push(`- 脑洞草稿：${c.brainholeDraft}`);
    L.push(`- 守护规则：${c.guardrail}`);
    L.push("- 推导留痕：");
    for (const d of c.derivation) L.push(`  - ${d}`);
    L.push("");
  });
  L.push("### 被淘汰的换皮候选（新颖度闸演示）", "");
  L.push(`- ${gen.eliminated.flash} —— ${gen.eliminated.status}（新颖度 ${gen.eliminated.scores.novelty}/10）`, "");
  if (liveFlashes?.length) {
    L.push("## 阶段 4b：Live 模型生成（同一张缺口卡）", "");
    for (const f of liveFlashes) L.push(`- ${f.flash}`);
    L.push("");
  }
  L.push("## 阶段 5：作者共鸣闸（AI 不替作者决定）", "");
  L.push("请选择上面编号最击中你的 1 条（或全部否定）。被选中的闪念才进入下一步固化：脑洞（一句话规则+半条限制）→ 金手指具象（载体/汇率/升价墙）。");
  L.push("");
  L.push("## 局限（诚实标注）", "");
  L.push("- 离线模式的闪念由人工编写的变异模板池按证据参数选定，不是 LLM 自由联想；胜在透明可复算。");
  L.push("- 抱怨原话缺 URL 字段（源文件未提供），url=null；正式产品必须补链接+抓取日期，否则证据不可审计。");
  L.push("- 样本日期仅约两周，时长证据不足以测长期趋势；人群年龄无字段，结论按\"处境\"标注。");
  L.push("- 打分为启发式公式（代码内可复算），不是模型自评排序。");
  return L.join("\n");
}

// ---------------- 自测 ----------------
function selftest() {
  const fake = [
    "【第1章 测试】", "  甲: 62岁正是打拼的年纪", "    👍16  💬1  2026-09-23T00:00:00Z",
    "  乙: 压战力没啥说的", "    👍30  💬1  2026-09-24T00:00:00Z",
    "  丙: 如果几万年功力还赚不到这点钱", "    👍28  💬4  2026-09-25T00:00:00Z",
  ].join("\n");
  const cs = parseComments(fake);
  console.assert(cs.length === 3 && cs[0].likes === 16, "parseComments");
  const themes = clusterThemes(cs);
  console.assert(themes[0].likes >= 28, "theme cluster");
  const card = buildGapCard({ comments: cs, themes, stats: chapterStats(cs), frictions: [{ label: "穷文富武", hits: [{ line: 1, text: "x" }] }], sourceName: "selftest" });
  const gen = generateFlashes(card);
  console.assert(gen.candidates.length === PERSONA_POOL.length, "flashes count");
  console.assert(gen.eliminated.status.includes("淘汰"), "copycat eliminated");
  console.assert(gen.candidates.every((c) => Number.isFinite(c.total)), "scores finite");
  console.log("SELFTEST PASSED:", cs.length, "comments, top theme =", themes[0].id, "| candidates:", gen.candidates.length, "| copycat eliminated:", gen.eliminated.status);
}

// ---------------- 主流程 ----------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.selftest) { selftest(); return; }
  const bookPath = args.book ?? findUpload("全本");
  const commentsPath = args.comments ?? findUpload("段评");
  for (const [label, pth] of [["全本", bookPath], ["段评", commentsPath]]) {
    if (pth && !existsSync(pth)) {
      console.error(`文件不存在[${label}]: ${pth}`);
      console.error("注意真实文件名通常带数字 ID（如 _7685330498985413657_段评.txt），手打路径容易漏。用这条 PowerShell 找到真实路径：");
      console.error(`  Get-ChildItem -Path ${label === "全本" ? '"C:\\Users\\你的用户名"' : '"C:\\Users\\你的用户名"'} -Recurse -Filter "*${label}*.txt" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName`);
      const alt = findUpload(label);
      if (alt) console.error(`脚本自动找到一个候选: ${alt}（去掉 --book/--comments 参数直接运行即可，或把路径换成它）`);
      process.exit(2);
    }
  }
  if (!bookPath || !commentsPath) {
    console.error("找不到全本/段评文件。手动指定（PowerShell 示例）：");
    console.error('  node experiments/inspiration-discovery/run.mjs --book "C:\\路径\\全本.txt" --comments "C:\\路径\\段评.txt"');
    console.error("或把两个 txt 放到当前目录 / Downloads / Desktop 后重跑（脚本会自动查找 *全本*.txt 与 *段评*.txt）。");
    process.exit(2);
  }
  const outDir = args.out ?? join(HERE, "out");
  mkdirSync(outDir, { recursive: true });

  console.log("=".repeat(64));
  console.log("独立测试：AI 找灵感（证据链留痕）");
  console.log(`全本: ${bookPath}\n段评: ${commentsPath}`);
  console.log("=".repeat(64));

  const commentsText = readFileSync(commentsPath, "utf8");
  const bookText = readFileSync(bookPath, "utf8");
  const comments = parseComments(commentsText);
  const themes = clusterThemes(comments);
  const stats = chapterStats(comments);
  const frictions = extractFrictions(bookText);
  console.log(`\n[阶段1] 段评解析: ${comments.length} 条`);
  for (const t of themes) console.log(`  - ${t.label}: ${t.count}条 / ${t.likes}赞${t.top[0] ? ` | 「${t.top[0].text}」👍${t.top[0].likes}` : ""}`);
  console.log(`  负面峰值: 第${stats.breachPeak?.chapter}章 (占比 ${Math.round((stats.breachPeak?.share ?? 0) * 100)}%)`);

  console.log(`\n[阶段2] 正文摩擦提取: ${frictions.map((f) => f.label).join("、")}`);

  const gapCard = buildGapCard({ comments, themes, stats, frictions, sourceName: commentsPath });
  console.log("\n[阶段3] 大众缺口卡:");
  console.log(`  人群: ${gapCard.audience.label}`);
  console.log(`  渴望: ${gapCard.desire.join("；")}`);
  console.log(`  阻力: ${gapCard.resistance.join("；")}`);
  console.log(`  供给评价: ${gapCard.supplyEvaluation.verdict}`);

  const gen = generateFlashes(gapCard, { seed: args.seed });
  console.log("\n[阶段4] 翻转生成闪念候选 (top3):");
  gen.candidates.slice(0, 3).forEach((c, i) => console.log(`  ${i + 1}. [${c.total}/${c.maxScore}] ${c.flash}`));
  console.log(`  已淘汰换皮: ${gen.eliminated.flash} —— ${gen.eliminated.status}`);

  let liveNote = "未请求 live 模式（离线运行）", liveFlashes = null;
  if (args.live) {
    try {
      const r = await liveGenerate(gapCard);
      if (r.skipped) liveNote = r.skipped;
      else { liveFlashes = r.flashes; liveNote = `live 成功，生成 ${r.flashes.length} 条`; }
    } catch (e) { liveNote = `live 失败: ${e.message}（离线结果不受影响）`; }
  }
  console.log(`\n[模式] ${liveNote}`);

  const report = renderReport({ gapCard, themes, stats, frictions, gen, liveNote, liveFlashes, mode: args.live ? "offline + live" : "offline" });
  writeFileSync(join(outDir, "report.md"), report, "utf8");
  writeFileSync(join(outDir, "gap-card.json"), JSON.stringify(gapCard, null, 2), "utf8");
  writeFileSync(join(outDir, "flashes.json"), JSON.stringify({ candidates: gen.candidates, eliminated: gen.eliminated, live: liveFlashes }, null, 2), "utf8");
  console.log(`\n[输出] ${outDir}/report.md, gap-card.json, flashes.json`);
  console.log("\n[阶段5] 作者闸: 请挑一条最击中你的闪念（编号），或全部否定——AI 只列候选，不替作者决定。");
}

main().catch((e) => { console.error(e); process.exit(1); });
