import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LibraryStore,
  SCHEMA_VERSION,
  StateConflictError,
  TABLE_NAMES,
  VOICE_PRESETS,
  analyzeChapterCraft,
  analyzeProseRhythm,
  chapterLoopHint,
  applyChapterFixes,
  assignSparkAxes,
  auditChapterFacts,
  auditSparkCard,
  blindReadChapter,
  AI_MAX_ATTEMPTS,
  callChat,
  callStructured,
  computeBackoffMs,
  isTransientNetworkError,
  parseRetryAfterMs,
  cleanTitle,
  clearAiTraces,
  clearProviderCapabilityNotes,
  distillFragment,
  draftChapterTwoPass,
  extractChapterBookkeeping,
  extractJsonBlock,
  salvageTruncatedJson,
  summarizeStructuredError,
  extractNumericLedger,
  findNounLeaks,
  formatNovelParagraphs,
  generateSparks,
  generateWildSparks,
  wildSparkSlotPlan,
  wildSparkSimilarity,
  wildSparkRitualTriggerRisk,
  getChatEndpoint,
  getSchemaVersion,
  growSparkSeed,
  humanizeChapter,
  listAiTraces,
  listTables,
  rewriteSelection,
  rollWildCollisions,
  suggestChapterDirections,
  loadModelsConfig,
  maskKey,
  openDatabase,
  pulseSparks,
  readRuntimeConfig,
  repairSparkCard,
  rollSeeds,
  saveModelsConfig,
  toPublicModelsConfig,
  type ModelProvider,
} from "../src/index.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "novelos-m1-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("@novelos/core schema v2 (10 tables)", () => {
  it("creates exactly 10 canonical tables with WAL and immutability trigger", () => {
    const dir = createTempDir();
    const db = openDatabase(join(dir, "index.sqlite"));
    try {
      const tables = listTables(db);
      expect(tables).toEqual([...TABLE_NAMES].sort());
      expect(tables.length).toBe(10);
      expect(getSchemaVersion(db)).toBe(SCHEMA_VERSION);

      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO books (id, title, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).run("b1", "山门未闭", "shanmen", now, now);
      db.prepare(
        "INSERT INTO story_events (id, book_id, seq, story_time, kind, action, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run("e1", "b1", 1, "三月初四夜", "character_shift", "被迫欠下第一笔脏债", now);

      // Mutating immutable columns (including story_time) must fail
      expect(() =>
        db
          .prepare("UPDATE story_events SET story_time = ? WHERE id = ?")
          .run("五月初一", "e1"),
      ).toThrow(/immutable/i);

      // Flagging quote_status remains allowed
      db.prepare("UPDATE story_events SET quote_status = ? WHERE id = ?").run(
        "needs_review",
        "e1",
      );
      const row = db
        .prepare("SELECT quote_status FROM story_events WHERE id = ?")
        .get("e1") as { quote_status: string };
      expect(row.quote_status).toBe("needs_review");
    } finally {
      db.close();
    }
  });
});

describe("@novelos/core LibraryStore atomic persistence", () => {
  it("mirrors chapters to Markdown atomically, deletes old path on rename, and invalidates changed quotes", () => {
    const store = new LibraryStore(createTempDir());
    try {
      const book = store.createBook({ title: "夜行账房", genre: "玄幻" });
      const ch = store.createChapter(book.slug, {
        title: "借个火",
        content: "陈砚从袖口摸出一枚无年号铜钱。",
      });
      const oldFullPath = join(store.bookDir(book.slug), ch.md_path);
      expect(existsSync(oldFullPath)).toBe(true);
      expect(readFileSync(oldFullPath, "utf8")).toContain("无年号铜钱");

      // Anchor a foreshadow clue quote
      const db = store.openBookDb(book.slug);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO promises (
           id, book_id, kind, visibility, title, heat, state,
           origin_chapter_no, last_chapter_no, clue_chapter_id, clue_rev, clue_quote, updated_at
         ) VALUES (?, ?, 'foreshadow', 'author_only', '铜钱来历', 4, 'seeded', 1, 1, ?, 1, '无年号铜钱', ?)`,
      ).run("p1", book.id, ch.id, now);

      // Save with new title & edited content removing the clue quote
      const { chapter: updated, needsReviewCount } = store.saveChapter(
        book.slug,
        ch.id,
        {
          title: "雨夜收账",
          content: "陈砚把账本塞进破木箱。",
          expectedRev: ch.rev,
        },
      );
      expect(updated.rev).toBe(2);
      expect(needsReviewCount).toBe(1);
      expect(existsSync(oldFullPath)).toBe(false);
      expect(existsSync(join(store.bookDir(book.slug), updated.md_path))).toBe(true);

      // Stale rev must throw conflict error
      expect(() =>
        store.saveChapter(book.slug, ch.id, {
          content: "旧版本覆盖尝试",
          expectedRev: 1,
        }),
      ).toThrow(/版本冲突/);

      // Full markdown export works
      const exported = store.exportBookMarkdown(book.slug);
      expect(existsSync(exported.path)).toBe(true);
      expect(exported.content).toContain("雨夜收账");
    } finally {
      store.closeAll();
    }
  });

  it("manages taste.md appends without duplicates", () => {
    const store = new LibraryStore(createTempDir());
    store.appendTaste("dislike", "不要系统叮一声");
    store.appendTaste("dislike", "不要系统叮一声");
    store.appendTaste("like", "主角算账阴狠克制");
    const md = store.readTaste();
    expect(md.match(/不要系统叮一声/g)?.length).toBe(1);
    expect(md).toContain("主角算账阴狠克制");
  });
});

describe("@novelos/core multi-model config & spark seeds", () => {
  it("preserves existing API key when updating model metadata and masks keys in public view", () => {
    const store = new LibraryStore(createTempDir());
    const initial = loadModelsConfig(store);
    expect(initial.providers[0]?.model).toBe("deepseek-v4.1-flash");

    saveModelsConfig(store, {
      providers: [
        {
          id: "ds",
          name: "DeepSeek V4.1 Flash",
          preset: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-v4.1-flash",
          apiKey: "sk-1234567890abcdef",
          enabled: true,
        },
      ],
      roles: { spark: "ds", draft: "ds", ledger: "ds", critic: "ds" },
      raceProviderIds: ["ds"],
    });

    // Update model name WITHOUT resending apiKey -> key preserved!
    const updated = saveModelsConfig(store, {
      providers: [
        {
          id: "ds",
          name: "DeepSeek V4.1 Flash 主力",
          preset: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-v4.1-flash",
          apiKey: "",
          enabled: true,
        },
      ],
      roles: { spark: "ds", draft: "ds", ledger: "ds", critic: "ds" },
      raceProviderIds: ["ds"],
    });

    expect(updated.providers[0]?.apiKey).toBe("sk-1234567890abcdef");
    const pub = toPublicModelsConfig(updated);
    expect(pub.providers[0]?.hasKey).toBe(true);
    expect(pub.providers[0]?.keyPreview).toBe("sk-1…cdef");
    expect("apiKey" in (pub.providers[0] as object)).toBe(false);
    expect(maskKey("short")).toBe("****");
    expect(getChatEndpoint("https://api.deepseek.com/v1/")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(extractJsonBlock('```json\n{"sparks":[]}\n```')).toBe('{"sparks":[]}');
  });

  it("salvages truncated structured JSON by keeping complete array elements", () => {
    const truncated =
      '{"ledgers":[{"index":0,"genre":"玄幻脑洞","worldOrder":"份额分配的世界订单描述文字"},{"index":1,"genre":"玄幻脑洞","worldOrder":"另一个完整世界订单描述文字"},{"index":2,"genre":"玄';
    const salvaged = salvageTruncatedJson(truncated) as { ledgers: Array<{ index: number }> };
    expect(salvaged.ledgers).toHaveLength(2);
    expect(salvaged.ledgers.map((x) => x.index)).toEqual([0, 1]);
    expect(salvageTruncatedJson('{"a":{"b":[1,2,3')).toEqual({ a: { b: [1, 2, 3] } });
    expect(salvageTruncatedJson("根本不是JSON")).toBeNull();
    expect(
      summarizeStructuredError({
        issues: [
          { path: ["ledgers", 0, "seat"], code: "too_big" },
          { path: ["ledgers", 1, "assetLedger"], code: "too_big" },
          { path: ["ledgers", 2, "seat"], code: "too_big" },
          { path: ["ledgers", 3, "seat"], code: "too_big" },
        ],
      }),
    ).toBe("ledgers.0.seat: too_big; ledgers.1.assetLedger: too_big; ledgers.2.seat: too_big 等共4处");
  });

  it("rolls orthogonal hard seeds while respecting locked seeds", () => {
    const s1 = rollSeeds();
    const s2 = rollSeeds({ role: s1.role }, s1);
    expect(s2.role).toBe(s1.role);
    expect(s2.rule).not.toBe(s1.rule);
    expect(s2.emotion).not.toBe(s1.emotion);

    const cfg = readRuntimeConfig({});
    expect(cfg.port).toBe(4387);
    expect(cleanTitle("《《寿元贷：我在仙门做暴雷的账》》")).toBe(
      "寿元贷：我在仙门做暴雷的账",
    );
    expect(cleanTitle("「夜半修锁人」")).toBe("夜半修锁人");
  });

  it("assigns strictly orthogonal spark axes and rotates away from recent batches", () => {
    const first = assignSparkAxes(4, []);
    expect(first.length).toBe(4);
    expect(new Set(first.map((a) => a.arena)).size).toBe(4);
    expect(new Set(first.map((a) => a.cost)).size).toBe(4);
    expect(new Set(first.map((a) => a.driver)).size).toBe(4);
    expect(new Set(first.map((a) => a.escalation)).size).toBe(4);

    // Second batch of 4 must use the remaining 4 unused arenas & costs
    const second = assignSparkAxes(
      4,
      first.map((axes) => ({ axes })),
    );
    const firstArenas = new Set(first.map((a) => a.arena));
    const firstCosts = new Set(first.map((a) => a.cost));
    expect(second.every((a) => !firstArenas.has(a.arena))).toBe(true);
    expect(second.every((a) => !firstCosts.has(a.cost))).toBe(true);
  });

  it("runs 2-stage generateSparks, independent auditSparkCard, and repairSparkCard end-to-end", async () => {
    const dir = createTempDir();
    const store = new LibraryStore(dir);
    let calls = 0;

    const mockServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(Buffer.from(ch));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages: Array<{ role: string; content: string }>;
      };
      calls += 1;
      const sys = body.messages[0]?.content ?? "";
      const usr = body.messages[1]?.content ?? "";
      let payload: unknown;

      if (sys.includes("故事策展人")) {
        payload = {
          kernels: [0, 1].map((i) => ({
            index: i,
            title: i === 0 ? "《夜班渡口》" : "旧船厂账册",
            coreFriction: `冲突内核 ${i + 1}`,
            realTexture: `行业规矩 ${i + 1}`,
            arcJump: `长线滚大 ${i + 1}`,
          })),
        };
      } else if (sys.includes("审稿编辑")) {
        expect(usr).toContain("夜班渡口");
        payload = {
          score: 5,
          verdict: "fix",
          summary: "前文写公交车后文写铁轨，载具穿帮",
          issues: [
            {
              kind: "logic_contradiction",
              severity: "high",
              evidence: "前文车库调度屏，后文铁轨车厢",
              fixHint: "统一为停运的旧支线夜班火车",
            },
          ],
        };
      } else if (usr.includes("精准手术修补")) {
        expect(usr).toContain("统一为停运的旧支线夜班火车");
        payload = {
          sparks: [
            {
              title: "夜班渡口",
              hook: "统一后的铁轨夜班车卖点",
              opening200: "修补后的铁轨车厢开场第一幕。",
              ch3Payoff: "修补后的第3章利益反转爽点。",
              costAndLimit: "查清一趟车就背上一笔旧债。",
              longArcEngine: "从一条支线牵出整张废弃铁路网。",
              ch50DeathTrap: "避免变成点名册。",
              tags: ["悬疑", "铁轨"],
            },
          ],
        };
      } else {
        payload = {
          sparks: [0, 1].map((i) => ({
            title: i === 0 ? "《夜班渡口》" : "旧船厂账册",
            hook: `一句话卖点 ${i + 1}`,
            opening200: `具体开场第一幕 ${i + 1}`,
            ch3Payoff: `第3章爽点 ${i + 1}`,
            costAndLimit: `硬代价 ${i + 1}`,
            longArcEngine: `长线发动机 ${i + 1}`,
            ch50DeathTrap: `长线风险 ${i + 1}`,
            tags: ["都市", "悬疑"],
          })),
        };
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "mock-model",
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(payload) } }],
        }),
      );
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const provider: ModelProvider = {
        id: "mock-1",
        name: "MockModel",
        preset: "custom",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: "mock-model",
        apiKey: "sk-test-mock",
        temperature: 0.9,
        enabled: true,
      };

      const race = await generateSparks(store, [provider], {
        realSlice: "老小区业委会换届审计发现三份假公章",
        useOrthogonalAxes: true,
        countPerModel: 2,
      });
      expect(calls).toBe(2); // Stage 1 diverge + Stage 2 expand
      expect(race.cards.length).toBe(2);
      expect(race.cards[0]?.title).toBe("夜班渡口");
      expect(race.cards[0]?.axes?.arena).toBeTruthy();
      expect(race.cards[0]?.axes?.arena).not.toBe(race.cards[1]?.axes?.arena);
      expect(race.cards[0]?.longArcEngine).toContain("长线发动机");

      const audit = await auditSparkCard(store, provider, race.cards[0]!, race.cards);
      expect(audit.verdict).toBe("fix");
      expect(audit.score).toBe(5);
      expect(audit.issues[0]?.kind).toBe("logic_contradiction");

      const repaired = await repairSparkCard(store, provider, {
        ...race.cards[0]!,
        audit,
      });
      expect(repaired.hook).toBe("统一后的铁轨夜班车卖点");
      expect(repaired.audit).toBeUndefined();
      expect(calls).toBe(4);
    } finally {
      store.closeAll();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("physically isolates original nouns during two-hop refraction and grows living seeds with threeGates", async () => {
    expect(findNounLeaks("业委会偷偷藏了印章", ["业委会", "公章"])).toEqual(["业委会"]);
    expect(findNounLeaks("熟人圈子集体装傻掩盖共同亏空", ["业委会", "老小区", "假公章"])).toEqual([]);

    const dir = createTempDir();
    const store = new LibraryStore(dir);
    let capturedPulsePrompt = "";

    const mockServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(Buffer.from(ch));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages: Array<{ role: string; content: string }>;
      };
      const sys = body.messages[0]?.content ?? "";
      const usr = body.messages[1]?.content ?? "";
      let payload: unknown;

      if (sys.includes("去字面蒸馏")) {
        payload = {
          strippedNouns: ["老小区", "业委会", "假公章"],
          tensions: [
            {
              id: "t1",
              label: "体面共谋",
              essence: "一群表面客气的熟人明知彼此都在做假，却合力把唯一想查清账目的人排挤出局",
              humanStake: "掀桌子大家一起完蛋，忍着则慢慢被吞光",
            },
            {
              id: "t2",
              label: "沉默筹码",
              essence: "最不起眼的底层看守手里攥着所有人不敢翻开的旧底账",
              humanStake: "说出去先死，不说就要替所有人背黑锅",
            },
          ],
        };
      } else if (sys.includes("故事孵化器")) {
        capturedPulsePrompt = usr;
        payload = {
          seeds: [
            {
              title: "边关军饷册",
              oneLiner: "新来的小吏发现全营将领都在吃空饷，还默许他一起签字",
              aliveFactor: "每个人都在演戏，看谁先沉不住气掀桌子",
              arenaHint: "古代军镇",
              threeDoors: ["初期保命站队", "中期借查饷换人", "后期牵出京城兵部"],
              tags: ["古风", "权谋"],
            },
            {
              title: "星舰补给站",
              oneLiner: "货舱记录比实际少了三成氧气，舰长微笑着让他划掉",
              aliveFactor: "生死攸关的封闭共谋感",
              arenaHint: "科幻悬疑",
              threeDoors: ["初期摸清真缺口", "中期联合底层船员", "后期逼出航线阴谋"],
              tags: ["科幻", "悬疑"],
            },
            {
              title: "宗门外务堂",
              oneLiner: "杂役管事发现长老们联手虚报灵矿产量",
              aliveFactor: "弱小人物反向拿捏上位者把柄",
              arenaHint: "仙侠秩序",
              threeDoors: ["初期换取资源筑基", "中期挑拨长老内斗", "后期重定外务规矩"],
              tags: ["仙侠", "权谋"],
            },
          ],
        };
      } else {
        payload = {
          sparks: [
            {
              title: "边关军饷册",
              hook: "边关全营都在吃空饷，逼新来的文书一起画押。",
              opening200: "大雪封关，账房油灯下多出一叠不存在的阵亡名单。",
              ch3Payoff: "用两本错位账册让副将自吐三百两银子买平安。",
              costAndLimit: "签一次字就把自己绑进了同谋船里。",
              longArcEngine: "从一座驿堡的空饷一路查到中军与京城世家。",
              threeGates: {
                early: "在百夫长与校尉夹缝里保住性命、拿到第一份护身把柄",
                mid: "升任军需副使，借整顿边仓洗牌地方军头",
                late: "揭开朝堂与外敌借空饷互喂的大局并重立军制",
              },
              ch50DeathTrap: "防止写成枯燥的查账流水。",
              tags: ["古风", "权谋"],
            },
          ],
        };
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "mock-refract",
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(payload) } }],
        }),
      );
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const provider: ModelProvider = {
        id: "mock-r",
        name: "MockRefract",
        preset: "custom",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: "mock-refract",
        apiKey: "sk-test-refract",
        temperature: 0.9,
        enabled: true,
      };

      const distilled = await distillFragment(
        provider,
        "老小区业委会换届审计查出三枚假公章",
      );
      expect(distilled.strippedNouns).toEqual(["老小区", "业委会", "假公章"]);
      expect(Object.keys(distilled.leakedTokens).length).toBe(0);

      const seeds = await pulseSparks(store, provider, {
        entryMode: "refract",
        distilledTension: distilled.tensions[0]!,
        count: 3,
      });
      // PHYSICAL ISOLATION + SKELETON DEFORMATION PROOF:
      // Call 2 never saw the literal nouns AND got distinct causal/stance lenses!
      expect(capturedPulsePrompt).not.toContain("老小区");
      expect(capturedPulsePrompt).not.toContain("业委会");
      expect(capturedPulsePrompt).not.toContain("假公章");
      expect(capturedPulsePrompt).toContain("反向金手指");
      expect(capturedPulsePrompt).toContain("迪化/误会滚大");
      expect(capturedPulsePrompt).toContain("弄假成真/概念具现");
      expect(capturedPulsePrompt).not.toContain("沉默");
      expect(capturedPulsePrompt).not.toContain("假账");
      expect(seeds.length).toBe(3);

      const grown = await growSparkSeed(store, provider, seeds[0]!);
      expect(grown.threeGates?.early).toContain("保住性命");
      expect(grown.threeGates?.late).toContain("重立军制");
      expect(grown.entryMode).toBe("refract");
    } finally {
      store.closeAll();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("records transparent AI execution traces with reasoning_content and zero API key leakage", async () => {
    clearAiTraces();
    const secretKey = "sk-secret-do-not-log-999999";

    const mockServer = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "deepseek-v4.1-flash",
          usage: { prompt_tokens: 42, completion_tokens: 88, total_tokens: 130 },
          choices: [
            {
              finish_reason: "stop",
              message: {
                reasoning_content: "先确认用户意图，再输出测试确认。",
                content: "连接成功",
              },
            },
          ],
        }),
      );
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      await callChat(
        {
          id: "trace-test",
          name: "DeepSeek Test",
          preset: "deepseek",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "deepseek-v4.1-flash",
          apiKey: secretKey,
          enabled: true,
        },
        [
          { role: "system", content: "你是一个连通性测试助手" },
          { role: "user", content: "ping" },
        ],
      );

      const traces = listAiTraces();
      expect(traces.length).toBe(1);
      const t = traces[0]!;
      expect(t.status).toBe("ok");
      expect(t.label).toBe("连通性测试");
      expect(t.reasoning).toContain("先确认用户意图");
      expect(t.output).toBe("连接成功");
      expect(t.finishReason).toBe("stop");
      expect(t.usage?.completionTokens).toBe(88);
      expect(JSON.stringify(t)).not.toContain(secretKey);

      clearAiTraces();
      expect(listAiTraces().length).toBe(0);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("harvests schema-valid JSON from reasoning_content when content is empty, and escalates retries when reasoning stalls repeatedly", async () => {
    const { z } = await import("zod");
    const schema = z.object({ items: z.array(z.object({ index: z.number(), label: z.string().min(1) })).min(1) });
    const providerFor = (port: number): ModelProvider => ({
      id: "empty-test", name: "Empty Test", preset: "deepseek",
      baseUrl: `http://127.0.0.1:${port}/v1`, model: "deepseek-v4.1-flash",
      apiKey: "test-key", enabled: true,
    });
    const listen = async (handler: (callNo: number, body: string) => unknown) => {
      let callNo = 0;
      const bodies: string[] = [];
      const server = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        callNo += 1;
        bodies.push(Buffer.concat(chunks).toString("utf-8"));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(handler(callNo, bodies[bodies.length - 1]!)));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      return { server, port, bodies, calls: () => callNo };
    };
    const reasoningOnly = (reasoning: string) => ({
      model: "deepseek-v4.1-flash",
      usage: { prompt_tokens: 10, completion_tokens: 5193, total_tokens: 5203 },
      choices: [{ finish_reason: "stop", message: { reasoning_content: reasoning, content: "" } }],
    });
    const okJson = (label: string) => ({
      model: "deepseek-v4.1-flash",
      usage: { prompt_tokens: 10, completion_tokens: 120, total_tokens: 130 },
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items: [{ index: 0, label }] }) } }],
    });

    // Case A: every reply is reasoning-only, but reasoning embeds valid JSON -> harvest, no successful content call needed.
    {
      const h = await listen(() => reasoningOnly('草稿如下：{"items":[{"index":0,"label":"从推理收获"}]} 然后就停了'));
      try {
        const res = await callStructured(providerFor(h.port), "sys", "user", schema, { maxTokens: 4096, timeoutMs: 30_000 });
        expect(res.data.items[0]!.label).toBe("从推理收获");
        expect(h.calls()).toBe(1); // harvested on first failure, zero wasted retries
      } finally { await new Promise<void>((r) => h.server.close(() => r())); }
    }

    // Case B: reasoning-only twice (jsonMode + plain retry 1), third plain attempt returns real JSON.
    // Retries must escalate max_tokens and drop temperature.
    {
      const h = await listen((n) => (n <= 2 ? reasoningOnly("长篇推理但是没有正文……") : okJson("重试成功")));
      try {
        const res = await callStructured(providerFor(h.port), "sys", "user", schema, { maxTokens: 4096, temperature: 1.0, timeoutMs: 30_000 });
        expect(res.data.items[0]!.label).toBe("重试成功");
        expect(h.calls()).toBe(3);
        const maxTokensSeen = h.bodies.map((b) => (JSON.parse(b) as { max_tokens?: number }).max_tokens ?? 0);
        expect(maxTokensSeen[1]).toBeGreaterThanOrEqual(16_384);
        expect(maxTokensSeen[2]).toBeGreaterThan(maxTokensSeen[1]!);
        const tempsSeen = h.bodies.map((b) => (JSON.parse(b) as { temperature?: number }).temperature ?? -1);
        expect(tempsSeen[1]).toBeLessThanOrEqual(0.7);
        expect(tempsSeen[2]).toBeLessThanOrEqual(0.4);
        expect(h.bodies[1]).toContain("直接输出 JSON正文本身");
      } finally { await new Promise<void>((r) => h.server.close(() => r())); }
    }
  });

  it("root-cause: thinking-param rejection and jsonMode stalls are learned per provider and never repeated", async () => {
    clearProviderCapabilityNotes();
    const { z } = await import("zod");
    const schema = z.object({ items: z.array(z.object({ index: z.number(), label: z.string().min(1) })).min(1) });
    const okJson = (label: string) => ({
      model: "m", usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items: [{ index: 0, label }] }) } }],
    });
    const reasoningOnly = {
      model: "m", usage: { prompt_tokens: 1, completion_tokens: 5193, total_tokens: 5194 },
      choices: [{ finish_reason: "stop", message: { reasoning_content: "想了很多但没有正文", content: "" } }],
    };
    const startMock = async (handler: (body: string) => { status: number; payload: unknown }) => {
      const bodies: string[] = [];
      const server = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        const body = Buffer.concat(chunks).toString("utf-8");
        bodies.push(body);
        const { status, payload } = handler(body);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      return { server, port, bodies };
    };
    const prov = (id: string, port: number, preset: ModelProvider["preset"]): ModelProvider => ({
      id, name: id, preset, baseUrl: `http://127.0.0.1:${port}/v1`, model: "m", apiKey: "k", enabled: true,
    });

    // Case C: gateway 400s on reasoning_effort -> resend without it in the SAME
    // callChat, and never send it again for this provider (jsonMode itself was fine).
    {
      const h = await startMock((body) =>
        body.includes("reasoning_effort")
          ? { status: 400, payload: { error: { message: "unknown parameter: reasoning_effort" } } }
          : { status: 200, payload: okJson("无思考直达") },
      );
      try {
        const pvd = prov("rc-thinking", h.port, "custom");
        const r1 = await callStructured(pvd, "sys", "user", schema, { maxTokens: 4096, timeoutMs: 30_000 });
        expect(r1.data.items[0]!.label).toBe("无思考直达");
        expect(h.bodies).toHaveLength(2);
        expect(h.bodies[0]).toContain("reasoning_effort");
        expect(h.bodies[1]).not.toContain("reasoning_effort");
        expect(h.bodies[1]).toContain("response_format");
        const r2 = await callStructured(pvd, "sys", "user2", schema, { maxTokens: 4096, timeoutMs: 30_000 });
        expect(r2.data.items[0]!.label).toBe("无思考直达");
        expect(h.bodies).toHaveLength(3);
        expect(h.bodies[2]).not.toContain("reasoning_effort"); // learned, never repeated
        expect(h.bodies[2]).toContain("response_format"); // jsonMode itself not blamed
      } finally { await new Promise<void>((r) => h.server.close(() => r())); }
    }

    // Case D: provider stalls reasoning-only whenever response_format is sent ->
    // breaker trips once; every later structured call goes straight to plain mode.
    {
      const h = await startMock((body) =>
        body.includes("response_format")
          ? { status: 200, payload: reasoningOnly }
          : { status: 200, payload: okJson("纯文本直达") },
      );
      try {
        const pvd = prov("rc-jsonmode", h.port, "deepseek");
        const r1 = await callStructured(pvd, "sys", "user", schema, { maxTokens: 4096, timeoutMs: 30_000 });
        expect(r1.data.items[0]!.label).toBe("纯文本直达");
        expect(h.bodies).toHaveLength(2);
        expect(h.bodies[0]).toContain("response_format");
        expect(h.bodies[0]).toContain('"thinking"'); // suppression attempted on first contact
        expect(h.bodies[1]).not.toContain("response_format");
        const r2 = await callStructured(pvd, "sys", "user2", schema, { maxTokens: 4096, timeoutMs: 30_000 });
        expect(r2.data.items[0]!.label).toBe("纯文本直达");
        expect(h.bodies).toHaveLength(3); // exactly one straight-plain call, no jsonMode probe
        expect(h.bodies[2]).not.toContain("response_format");
      } finally { await new Promise<void>((r) => h.server.close(() => r())); }
    }
    clearProviderCapabilityNotes();
  });

  it("tiered thinking: suppressThinking:false is respected until the provider stalls with thinking on, then suppression sticks", async () => {
    clearProviderCapabilityNotes();
    const { z } = await import("zod");
    const schema = z.object({ items: z.array(z.object({ index: z.number(), label: z.string().min(1) })).min(1) });
    let stallWithoutThinking = false;
    const bodies: string[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const body = Buffer.concat(chunks).toString("utf-8");
      bodies.push(body);
      const hasThinkingOff = body.includes('"thinking"');
      if (stallWithoutThinking && !hasThinkingOff) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          model: "m", usage: { prompt_tokens: 1, completion_tokens: 5193, total_tokens: 5194 },
          choices: [{ finish_reason: "stop", message: { reasoning_content: "只思考不输出", content: "" } }],
        }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        model: "m", usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ items: [{ index: 0, label: "ok" }] }) } }],
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const pvd: ModelProvider = {
      id: "rc-tier", name: "rc-tier", preset: "deepseek",
      baseUrl: `http://127.0.0.1:${port}/v1`, model: "m", apiKey: "k", enabled: true,
    };
    try {
      // Phase 1: thinking kept (critic-style opt-out) — no suppression params sent, succeeds first try.
      const r1 = await callStructured(pvd, "sys", "u1", schema, { maxTokens: 4096, timeoutMs: 30_000, suppressThinking: false });
      expect(r1.data.items[0]!.label).toBe("ok");
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).not.toContain('"thinking"');

      // Phase 2: provider now stalls whenever thinking is on.
      stallWithoutThinking = true;
      const r2 = await callStructured(pvd, "sys", "u2", schema, { maxTokens: 4096, timeoutMs: 30_000, suppressThinking: false });
      expect(r2.data.items[0]!.label).toBe("ok");
      // json attempt (no thinking) stalled -> plain escalation arrived WITH thinking disabled.
      expect(bodies[bodies.length - 1]).toContain('"thinking"');

      // Phase 3: suppression is now sticky even though caller asked suppressThinking:false.
      const before = bodies.length;
      const r3 = await callStructured(pvd, "sys", "u3", schema, { maxTokens: 4096, timeoutMs: 30_000, suppressThinking: false });
      expect(r3.data.items[0]!.label).toBe("ok");
      expect(bodies.length).toBe(before + 1); // straight plain, first try
      expect(bodies[bodies.length - 1]).toContain('"thinking"'); // sticky suppression
      expect(bodies[bodies.length - 1]).not.toContain("response_format"); // jsonModeBad also sticky
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      clearProviderCapabilityNotes();
    }
  });

  it("runs full M2 chapter director loop (directions -> 2-pass draft -> rewrite -> bookkeep -> resolve event)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "novelos-m2-"));
    const store = new LibraryStore(tmpDir);
    const book = store.createBook({ title: "沉默经纪人", genre: "都市现实" });
    const ch1 = store.createChapter(book.slug, { chapterNo: 1, title: "第一章", content: "" });
    store.upsertContract(book.slug, {
      hook: "把离婚夫妻的沉默按分钟卖钱",
      readerPromise: "看底层中间人靠时间差反杀",
      immediatePayoff: "第一次按分钟收费成功",
      protagonistDesire: "站稳脚跟",
      protagonistFlaw: "只有二手车证",
      antagonist: "宏信主任",
      coreRules: ["不碰孩子抚养权"],
      arcChange: "从递话中间人升级为清算排期主持人",
      taboos: [],
    });

    const mockServer = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as { messages: Array<{ role: string; content: string }> };
        const sys = parsed.messages[0]?.content ?? "";
        let content = "";

        if (sys.includes("3 条真正不同的推进方向")) {
          content = JSON.stringify({
            directions: [
              {
                title: "后巷掐表",
                angle: "先立按分钟收费规矩",
                goal: "拿到第一笔沉默费",
                conflict: "男方不肯先开口",
                turn: "老陈反手亮出价目表",
                hook: "女方律师来电响了三声",
                beats: ["九点四十停车", "女方进门男方抽烟", "推过报价单成交"],
                promiseHint: "埋下时间差台账",
              },
              {
                title: "借章反咬",
                angle: "主任第一次卡脖子",
                goal: "稳住交付顺序",
                conflict: "主任要求亲戚插队",
                turn: "老陈反将一军",
                hook: "发现客户是前妻旧识",
                beats: ["交材料", "主任卡章", "反制排期"],
                promiseHint: "前妻暗线露出",
              },
              {
                title: "漏接三声",
                angle: "用信息差反制同行",
                goal: "护住单子",
                conflict: "同行压价截胡",
                turn: "故意放半条消息",
                hook: "账本多出一笔神秘款",
                beats: ["同行现身", "设局放风", "收回主动权"],
                promiseHint: "行业台账伏笔",
              },
            ],
          });
        } else if (sys.includes("完整一章正文")) {
          content = "周四上午九点四十，老陈把灰色面包车停进民政局后巷第二个车位。副驾上摊着记满时间戳的便签和两部旧手机。他不急着打电话，先把表翻扣在座垫上。".repeat(20);
        } else if (sys.includes("路人网文读者")) {
          content = JSON.stringify({
            keepReadingScore: 4,
            dropOffQuote: "九点三十八分，老陈把灰色面包车倒进民政局后巷",
            dropOffReason: "开篇像监控录像慢铺垫，没有冲突和利益危机",
            missingElements: ["开场炸弹", "戏剧讽刺"],
            hookRewrites: [
              { angle: "戏剧讽刺开场", opening: "风衣男刚把两万块拍在副驾上，老陈另一部手机屏幕就亮了——他太太刚刚转进来三千定金。" },
              { angle: "危机倒计时开场", opening: "离十点半只剩十二分钟，再不交那份查勘顺序表，两边都要当场撕破脸。" },
            ],
          });
        } else if (sys.includes("外科手术式精准替换")) {
          content = JSON.stringify({
            patches: [
              {
                original: "口袋里还剩两张打印店的收据。",
                replacement: "口袋里还剩两张打印店的收据，算算时间只差三十二分钟。",
              },
            ],
          });
        } else if (sys.includes("发稿前最后一道冷眼核查")) {
          content = JSON.stringify({
            score: 7,
            summary: "时间相减算错 8 分钟，其余稳当",
            issues: [
              {
                kind: "time_math",
                severity: "high",
                quote: "十点二十到十点五十二那四十分钟",
                problem: "实际只有 32 分钟",
                fixHint: "起算点改为十点十二",
              },
            ],
          });
        } else if (sys.includes("严谨的场记速记员")) {
          content = "- 9:38 老陈停进第二个车位\n- 9:50 女方进大厅\n- 10:12 男方敲窗问价";
        } else if (sys.includes("真人口吻连载正文")) {
          content = "说白了这活儿干的就是熬人，谁先绷不住谁就掏腰包，老陈那天把车停进后巷第二个车位的时候连早饭都没顾上吃，口袋里还剩两张打印店的收据。".repeat(8);
        } else if (sys.includes("真正有活人呼吸感的小说正文")) {
          content = "周四九点四十，灰色面包车碾过民政局后巷的积水，正正停进第二个车位。老陈掐灭半截烟，把便签折成四格，谁先看表谁就输。".repeat(20);
        } else if (sys.includes("局部重写编辑")) {
          content = JSON.stringify({
            replacement: "老陈没接话，把报价单推到男人指尖前，腕表秒针咔哒跳了两格。",
            note: "删去解释，改成动作与秒针节奏",
          });
        } else if (sys.includes("连载场记官")) {
          content = JSON.stringify({
            summary3Lines: "老陈九点四十蹲守民政局后巷。男方不敢先松口，主动拉开车门。老陈立下按分钟计价的第一单。",
            keyEntities: ["老陈", "宏信面包车"],
            candidates: [
              {
                type: "event",
                title: "第一单按分钟计时",
                detail: "老陈在民政局后巷开出每十分钟八十元的沉默报价单",
                storyTime: "周四 09:40",
                actors: ["老陈", "驼色风衣男"],
                irreversible: true,
                quoteAnchor: "灰色面包车碾过民政局后巷的积水",
              },
            ],
          });
        } else {
          content = "ok";
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            model: "mock-director",
            choices: [{ finish_reason: "stop", message: { content } }],
          }),
        );
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const addr = mockServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const provider = {
      id: "m2-mock",
      name: "Mock Director",
      preset: "custom" as const,
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: "mock-director",
      apiKey: "sk-m2-test",
      enabled: true,
    };

    try {
      const dirs = await suggestChapterDirections(store, provider, book.slug, 1, "从时间差切入");
      expect(dirs.directions.length).toBe(3);
      // Empirical craft fields default gracefully when the model omits them
      expect(typeof dirs.directions[0]!.loopNode).toBe("string");
      expect(typeof dirs.directions[0]!.engagementEngine).toBe("string");
      expect(chapterLoopHint(1)).toContain("点火");
      expect(chapterLoopHint(30)).toContain("30 章拐点");

      const drafted = await draftChapterTwoPass(store, provider, book.slug, ch1.id, {
        planOverride: dirs.directions[0]!,
      });
      expect(drafted.polished).toContain("碾过民政局后巷的积水");
      expect(drafted.chapter.rev).toBe(2);
      expect(drafted.craft).toBeDefined();
      expect(typeof drafted.craft.medianParagraphChars).toBe("number");

      const rw = await rewriteSelection(store, provider, book.slug, {
        chapterNo: 1,
        beforeContext: "老陈停好车。",
        selectedText: "老陈觉得他很紧张，于是提出了报价。",
        afterContext: "男人沉默了。",
        note: "别念说明书，改成动作",
      });
      expect(rw.replacement).toContain("报价单");

      const bk = await extractChapterBookkeeping(store, provider, book.slug, ch1.id);
      expect(bk.summary.summary_3lines).toContain("按分钟计价");
      expect(bk.candidates.length).toBe(1);

      const resolved = store.resolveCandidate(book.slug, bk.candidates[0]!.id, "accepted");
      expect(resolved.event?.seq).toBe(1);

      const detail = store.getBookDetail(book.slug)!;
      expect(detail.summaries.length).toBe(1);
      expect(detail.events.length).toBe(1);
      expect(detail.candidates[0]?.status).toBe("accepted");

      const hm = await humanizeChapter(store, provider, book.slug, ch1.id, {
        voice: "street_dry",
        mode: "rebeat",
        styleSample: "这年头办事儿都讲究个先后，嘴上越客气心里盘算越细。",
      });
      expect(hm.humanized).toContain("连早饭都没顾上吃");
      expect(hm.chapter.rev).toBe(3);

      const rhythm = analyzeProseRhythm("今天礼拜三，biasanya这个钟点该来电话了。他说行。这事儿其实没你想得那么复杂，就是谁先沉不住气谁先掏钱罢了。");
      expect(rhythm.foreignTokens).toContain("biasanya");
      // Empirical craft gauge: cliché-stuffed long-paragraph prose must trip warnings,
      // while short-paragraph / short-sentence prose passes clean.
      const craftBad = analyzeChapterCraft(
        Array(24)
          .fill("他倒吸一口凉气，瞳孔一缩，眉头紧皱，嘴角勾起一抹冷笑，心中一凛，冷汗直冒，空气仿佛凝固，杀意凛然。")
          .join("\n\n"),
      );
      expect(craftBad.clicheCount).toBeGreaterThan(50);
      expect(craftBad.clichePer10k).toBeGreaterThan(6);
      expect(craftBad.medianParagraphChars).toBeGreaterThan(45);
      expect(craftBad.warnings.length).toBeGreaterThanOrEqual(3);
      const craftGood = analyzeChapterCraft(
        Array(24).fill("他停了。\n\n灯灭了。\n\n门开了。\n\n人走了。").join("\n\n"),
      );
      expect(craftGood.clicheCount).toBe(0);
      expect(craftGood.shortSentenceShare).toBeGreaterThan(0.9);
      expect(craftGood.warnings).toEqual([]);
      expect(VOICE_PRESETS.street_dry.label).toBe("市井冷幽默");

      const fa = await auditChapterFacts(store, provider, book.slug, ch1.id);
      expect(fa.score).toBe(7);
      expect(fa.issues[0]?.kind).toBe("time_math");

      const fixed = await applyChapterFixes(store, provider, book.slug, ch1.id, fa.issues);
      expect(fixed.appliedCount).toBe(1);
      expect(fixed.chapter.content).toContain("只差三十二分钟");
      expect(fixed.chapter.rev).toBe(4);

      const formatted = formatNovelParagraphs("老陈点点头。“多少钱？”“一千八。”他推过报价单。“定金呢？”他顿了顿，“两百。”");
      expect(formatted).toContain("老陈点点头。\n\n“多少钱？”\n\n“一千八。”\n\n他推过报价单。\n\n“定金呢？”他顿了顿，“两百。”");

      const ledger = extractNumericLedger("十点二十起加收八十，十点五十二之前转余下六百，又说你先转九百二排第一。");
      expect(ledger).toContain("真实相差 = 32 分钟");
      expect(ledger).toContain("九百二");

      const br = await blindReadChapter(store, provider, book.slug, ch1.id);
      expect(br.keepReadingScore).toBe(4);
      expect(br.hookRewrites.length).toBe(2);
      expect(br.craft).toBeDefined();
      expect(br.craft!.sentenceCount).toBeGreaterThan(0);
    } finally {
      store.closeAll();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("generates unique orthogonal wild spark collisions and splits fresh vs killed via cold critic", async () => {
    // v12.1 slot plan: 汇率型 exactly once in a 15-slot box; seats cycle all four kinds.
    const plans = Array.from({ length: 15 }, (_, i) => wildSparkSlotPlan(i));
    expect(plans.filter((pl) => pl.ruleType === "汇率型")).toHaveLength(1);
    expect(new Set(plans.slice(0, 4).map((pl) => pl.seatKind)).size).toBe(4);
    // v13 species rotation: the user's ledger-sum example is ONE species and
    // may appear at most twice in a 15-slot box; neighbours never share one.
    expect(plans.filter((pl) => pl.species === "归属改写型")).toHaveLength(2);
    expect(new Set(plans.map((pl) => pl.species)).size).toBe(8);
    for (let i = 1; i < plans.length; i++) {
      expect(plans[i]!.species).not.toBe(plans[i - 1]!.species);
    }
    expect(new Set(plans.map((pl) => pl.ruleType)).size).toBe(4);
    const xh15 = rollWildCollisions(["玄幻脑洞"], 15);
    expect(new Set(xh15.map((c) => c.anchor)).size).toBe(15);

    const first = rollWildCollisions(["都市脑洞", "玄幻脑洞", "仙侠修真"], 12);
    expect(first).toHaveLength(12);
    const xuanhuanMotifs = new Set(first.filter((c) => c.genre === "玄幻脑洞").map((c) => c.anchor));
    const xianxiaMotifs = new Set(first.filter((c) => c.genre === "仙侠修真").map((c) => c.anchor));
    expect(xuanhuanMotifs.size).toBe(4);
    expect(xianxiaMotifs.size).toBe(4);
    for (const m of xuanhuanMotifs) expect(xianxiaMotifs.has(m)).toBe(false);
    expect(new Set(first.map((c) => `${c.genre}::${c.anchor}`)).size).toBe(12);

    const anchors1 = first.map((c) => c.anchor);
    const second = rollWildCollisions(["都市脑洞", "玄幻脑洞", "仙侠修真"], 12, anchors1);
    const overlap = second.filter((c) => anchors1.includes(c.anchor));
    expect(overlap.length).toBe(0);

    let callCount = 0;
    const seenPrompts: string[] = [];
    let seedCalls = 0;
    let ledgerCalls = 0;
    let deriveCalls = 0;
    // v12: 8 cards = 2 batches x (1 seed + 1 ledger + 1 derive) + critic chunks of 5 = 8 calls.
    const v9Engines = [
      "每次接新委托都亲手判定情报真伪再决定接单",
      "每次遇袭都亲手判定对方招式破绽并记入档案",
      "每夜亲手核对档案缺口并补上新的线索来源",
      "每次交易都亲手验货定价并留下见证记录",
      "每次巡夜都亲手记录异变并上报换取积分",
      "每进一城都亲手盘点情报网并更新人脉名单",
      "每次谈判都亲手算清对手底牌再开出价码",
      "每逢集会都亲手维持人设并观察各方反应",
    ];
    const v9Costs = [
      "判定错一次就被行会记失信且席位降一级",
      "误记一条档案会被对手利用反咬一口",
      "补线索要占用整夜且暴露住址给对手",
      "留记录就等于把交易把柄交到行会手里",
      "上报异变会引来组织收编谈判失去自由",
      "盘点人脉会惊动线人导致情报渠道断裂",
      "算错底牌会赔上全部保证金与声望",
      "人设破功一次就会失去当众发言的资格",
    ];
    const mockServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      callCount += 1;
      const bodyText = Buffer.concat(chunks).toString("utf-8");
      seenPrompts.push(bodyText);
      const isCritic = bodyText.includes("独立筛稿责编");
      const isLedger = bodyText.includes("账本六项");
      const isSeed = bodyText.includes("能直接当书名的脑洞");
      let content: string;
      if (isSeed) {
        const batchNo = seedCalls;
        seedCalls += 1;
        content = JSON.stringify({
          seeds: Array.from({ length: 4 }, (_, localIdx) => {
            const g = batchNo * 4 + localIdx;
            return {
              index: localIdx,
              hookLabel: g === 0 ? "老梗倒计时" : `新画面${g}`,
              genre: "玄幻脑洞",
              flavor: g % 2 === 0 ? "爽点直给" : "悬疑探谜",
              ruleType: ["结算型", "汇率型", "条件半反转型", "闭环错位型"][g % 4]!,
              brainholeRule: `第${g}号主角的可调动档案份额，是行会所有委托人真线索按比例汇总记到他名下的总和`,
              halfRule: `第${g}号一旦有委托人离账，他当场掉对应那份档案份额`,
              repeatLoop: `第${g}号每接一单就决定纳不纳委托人入账，纳谁的账就多谁的份额`,
              node: `宗门修仙·功法丹药配给——长老会垄断——外门买不到｜撬点：第${g}号配给核验的发放环节`,
              originPath: `路${(g % 6) + 1}溯源`,
            };
          }),
        });
      } else if (isLedger) {
        const batchNo = ledgerCalls;
        ledgerCalls += 1;
        content = JSON.stringify({
          ledgers: Array.from({ length: 4 }, (_, localIdx) => {
            const g = batchNo * 4 + localIdx;
            return {
              index: localIdx,
              genre: "玄幻脑洞",
              worldOrder: `第${g}号世界靠份额分配灵核，散修只能猎杀同类上位流通`,
              boon: `保底得到第${g}号承包席位与入门资格人人可用`,
              bane: `每次使用都被记录在案且上限永远锁在低位受限`,
              witness: `坊市直播弹幕与围观人群`,
              assetLedger: `第${g}号情报档案库只增不减，每判定一条真情报就新增一页档案，档案可查阅可兑换线索也可当作谈判筹码永久保存供后续调动并能逐页解锁更高级别的坊市内幕与跨城情报网络资源`,
              opponentInterest: `坊市行会想收编这份档案再向各方抽成渔利`,
              seat: `新登记的外来承包商名义上归坊市行会管理实际上靠自己接单谋生受到行会份额制度层层约束盘剥随时可能被除名失去席位与靠山只能重新开始并背负登记债务`,
            };
          }),
        });
      } else if (!isCritic) {
        const batchNo = deriveCalls;
        deriveCalls += 1;
        content = JSON.stringify({
          sparks: Array.from({ length: 4 }, (_, localIdx) => {
            const g = batchNo * 4 + localIdx;
            return {
              index: localIdx,
              hookLabel: g === 0 ? "老梗倒计时" : `新画面${g}`,
              genre: "玄幻脑洞",
              flavor: g % 2 === 0 ? "爽点直给" : "悬疑探谜",
              engine: v9Engines[g]!,
              cost: v9Costs[g]!,
              escalationAxis: `第${g}号从个人接单升级到行会收编再到跨坊市博弈`,
              spark:
                g === 0
                  ? "头顶突然飘出寿命倒计时，还欠费五十年根本活不了。"
                  : `一段完全新鲜的第${g}号反常画面，留白钩住想象力。`,
              firstAction: `第${g}天主角当场亲手判定第一笔委托真伪。`,
            };
          }),
        });
      } else {
        // v9 critic is chunked (5/call) with GLOBAL indices in the prompt:
        // echo one review per bracketed global index found in this chunk.
        const globals = [...bodyText.matchAll(/\[(\d+)\]（/g)].map((m) => Number(m[1]));
        const idxs = globals.length > 0 ? [...new Set(globals)] : [0, 1, 2, 3, 4, 5, 6, 7];
        content = JSON.stringify({
          reviews: idxs.map((idx) => ({
            index: idx,
            // v12 five dims. idx0: all-weak kill (incl. 秒不懂). idx1: flashes
            // 秒懂/市场 9 but agency+stability collapse — the mechanical gate
            // must still kill it and cap 可用性 at 5 (market never rescues).
            understandScore: idx === 0 ? 3 : 9,
            agencyScore: idx === 0 ? 3 : idx === 1 ? 3 : 8,
            limitScore: idx === 0 ? 2 : 8,
            stabilityScore: idx === 0 ? 2 : idx === 1 ? 4 : 9,
            marketScore: idx === 1 ? 9 : 6,
            killed: idx === 0,
            evidence: v9Engines[idx]!.slice(0, 10),
            verdict: idx === 0 ? "陈年倒计时老梗，毙掉" : idx === 1 ? "画面很炸" : "四问全过，留着",
          })),
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: `mock-wild-${callCount}`,
          choices: [{ message: { role: "assistant", content } }],
        }),
      );
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockServer.address() as { port: number };
    try {
      const res = await generateWildSparks(
        {
          id: "mock",
          name: "Mock",
          preset: "custom",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-model",
          apiKey: "test-key",
          enabled: true,
        },
        { genres: ["都市脑洞", "玄幻脑洞"], count: 8 },
      );
      // fingerprint sanity (pure, zero AI)
      expect(wildSparkSimilarity(
        { hookLabel: "甲", engine: "每次被打就复刻对方一招并反杀" },
        { hookLabel: "甲", engine: "每次被打就复刻对方一招并反杀" },
      )).toBeGreaterThan(0.9);
      expect(wildSparkSimilarity(
        { hookLabel: "缝臂", engine: "每救一人就亲手把绝活缝进右臂" },
        { hookLabel: "潜梦", engine: "每夜潜入梦境偷走守梦人绝艺" },
      )).toBeLessThan(0.35);
      expect(res.fresh.length).toBe(6);
      expect(res.killed.length).toBe(2);
      expect(res.killed.map((k) => k.hookLabel)).toContain("老梗倒计时");
      expect(res.killed.map((k) => k.hookLabel)).toContain("新画面1");
      const gated = res.killed.find((k) => k.hookLabel === "新画面1");
      expect(gated?.freshnessScore).toBeLessThanOrEqual(5);
      expect(gated?.verdict).toContain("Q1主角不主动/不独占");
      expect(gated?.engine).toContain("判定");
      expect(res.fresh[0]?.escalationAxis).toContain("行会收编"); // mock escalation carried through
      // v12: 2 seed + 2 ledger + 2 derive + 2 critic chunks (8 cards / 5) = 8 calls; seed triple + ledger dims ride on every kept card
      expect(callCount).toBe(8);
      expect(res.fresh.every((f) => f.boon.length > 0 && f.witness.length > 0 && f.assetLedger.length > 0)).toBe(true);
      expect(res.fresh.every((f) => f.assetLedger.length <= 150 && f.seat.length <= 150)).toBe(true);
      expect(res.fresh.every((f) => f.brainholeRule.length >= 8 && f.halfRule.length >= 4 && f.repeatLoop.length >= 4)).toBe(true);
      expect(res.fresh.every((f) => (f.node ?? "").includes("撬点"))).toBe(true);
      expect(res.fresh.every((f) => typeof f.noveltyScore === "number" && typeof f.longevityScore === "number")).toBe(true);
      // v12 five dims are real numbers on kept cards; 可用性 is their structural mean (idx>=2: (9+8+8+9)/4 = 9 -> 8.5 rounds 8 or 9)
      expect(res.fresh.every((f) => typeof f.understandScore === "number" && typeof f.agencyScore === "number" && typeof f.limitScore === "number" && typeof f.stabilityScore === "number" && typeof f.marketScore === "number")).toBe(true);
      // v13 ledger-first prompts: seed/derive/critic all speak ledger, not manual rituals
      const joinedPrompts = seenPrompts.join("\n");
      expect(joinedPrompts).toContain("先写账本，再定节点，最后谈动作");
      expect(joinedPrompts).toContain("删除测试");
      expect(joinedPrompts).toContain("数字必须能进公式");
      expect(joinedPrompts).toContain("机制审");
      expect(joinedPrompts).toContain("机制物种");
      expect(joinedPrompts).toContain("反同构令");
      expect(joinedPrompts).not.toContain("规则句优先写成账本句");
      expect(joinedPrompts).toContain("仪式触发掉落");
      expect(joinedPrompts).not.toContain("主角每隔 1-3 章就能亲手反复做的一个具体动作");
      // deterministic backstop: ritual trigger with no calculable relation flags;
      // a ledger-sum rule never flags even with hands-on actions around it
      expect(wildSparkRitualTriggerRisk({
        brainholeRule: "主角指腹贴碑按满三炷香必得气机一缕",
        repeatLoop: "每旬逐人按香补课",
        engine: "亲手贴碑按香换修为",
      })).toBe(true);
      expect(wildSparkRitualTriggerRisk({
        brainholeRule: "他的修为是全家族人修为的总和，记在他一人名下",
        repeatLoop: "族人突破时进账，他照常修炼管族",
        engine: "照常修炼，账本随族人突破自动上涨",
      })).toBe(false);
      expect(gated?.agencyScore).toBe(3);
      expect(gated?.marketScore).toBe(9); // 市场9分也救不了主动度塌房
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("decides a candidate exactly once: repeat accept/reject is a state conflict and never double-writes the ledger", () => {
    const store = new LibraryStore(createTempDir());
    try {
      const book = store.createBook({ title: "账本守恒测试", genre: "都市脑洞" });
      const ch = store.createChapter(book.slug, { title: "第一章", content: "他拾得一张时间券。" });
      const cand = store.addCandidate(book.slug, {
        chapterId: ch.id,
        type: "event",
        payload: { kind: "gain", action: "拾得时间券", outcome: "获得一天寿命" },
        quoteAnchor: "拾得一张时间券",
      });

      const first = store.resolveCandidate(book.slug, cand.id, "accepted");
      expect(first.event?.seq).toBe(1);
      expect(store.getBookDetail(book.slug)!.events.length).toBe(1);

      // Re-accepting must not append a second fact.
      expect(() => store.resolveCandidate(book.slug, cand.id, "accepted")).toThrow(StateConflictError);
      // Flipping an accepted candidate to rejected must be refused, leaving the ledger intact.
      expect(() => store.resolveCandidate(book.slug, cand.id, "rejected", "改主意")).toThrow(StateConflictError);

      const detail = store.getBookDetail(book.slug)!;
      expect(detail.events.length).toBe(1);
      expect(detail.candidates.find((c) => c.id === cand.id)?.status).toBe("accepted");
    } finally {
      store.closeAll();
    }
  });

  it("rejects a stale chapter revision with StateConflictError (maps to 409, not 500)", () => {
    const store = new LibraryStore(createTempDir());
    try {
      const book = store.createBook({ title: "乐观锁测试", genre: "都市脑洞" });
      const ch = store.createChapter(book.slug, { title: "第一章", content: "初稿" });
      store.saveChapter(book.slug, ch.id, { content: "新稿", expectedRev: ch.rev, source: "manual" });
      expect(() =>
        store.saveChapter(book.slug, ch.id, { content: "陈旧覆盖", expectedRev: ch.rev, source: "manual" }),
      ).toThrow(StateConflictError);
      expect(store.getBookDetail(book.slug)!.chapters[0]!.rev).toBe(2);
    } finally {
      store.closeAll();
    }
  });

  it("persists outline hierarchy (contract + volume/arc plans) and entity cards for the director UI", () => {
    const store = new LibraryStore(createTempDir());
    try {
      const book = store.createBook({ title: "大纲测试书", genre: "玄幻脑洞", styleNotes: "" });
      store.upsertContract(book.slug, {
        hook: "保持优雅就无敌",
        readerPromise: "无敌不憋屈，每 3 章一次兑现",
        immediatePayoff: "第 2 章首口见效",
        protagonistDesire: "活到剧情结束回家复活",
        protagonistFlaw: "脏手即失效的身穿弱点",
        antagonist: "世界意识",
        coreRules: ["符合优雅即无敌", "脏手即失效"],
        arcChange: "张家起盘 → 盗墓大地图 → 青铜门终局",
        taboos: ["禁止硬憋不还手"],
      });
      const vol = store.upsertPlan(book.slug, {
        scope: "volume", refKey: "vol-1", volumeNo: 1, chapterNo: null,
        title: "第一卷 · 张家", goal: "立住辈分与优雅规则", conflict: "张家试探",
        turn: "第 30 章清盘", hook: "世界意识盯上主角", beats: ["入族", "首墓"], status: "active",
      });
      const arc = store.upsertPlan(book.slug, {
        scope: "arc", refKey: "arc-1", volumeNo: 1, chapterNo: null,
        title: "首墓弧", goal: "优雅首秀", conflict: "粽子围攻", turn: "误解迪化",
        hook: "圣婴传闻扩散", beats: ["下墓"], status: "active",
      });
      // Editing same refKey overwrites in place (no duplicate rows)
      store.upsertPlan(book.slug, {
        scope: "volume", refKey: "vol-1", volumeNo: 1, chapterNo: null,
        title: "第一卷 · 张家（修订）", goal: "立住辈分与优雅规则", conflict: "张家试探",
        turn: "第 30 章清盘", hook: "世界意识盯上主角", beats: ["入族", "首墓"], status: "active",
      });
      const ent = store.upsertEntity(book.slug, {
        kind: "character", name: "张榭", aliases: ["小榭"], scope: "global",
        canonLevel: "hard", publicBrief: "张家族老",
        secretNote: "前代圣婴伏笔", actingHint: "被迫优雅，嘴上谦逊",
        status: "active", firstChapterNo: 1,
      });
      expect(ent.name).toBe("张榭");

      const detail = store.getBookDetail(book.slug)!;
      expect(detail.contract?.hook).toBe("保持优雅就无敌");
      expect(detail.contract?.arc_change).toContain("青铜门");
      const plans = detail.plans;
      expect(plans.filter((x) => x.scope === "volume")).toHaveLength(1);
      expect(plans.find((x) => x.scope === "volume")?.title).toBe("第一卷 · 张家（修订）");
      expect(plans.filter((x) => x.scope === "arc")).toHaveLength(1);
      expect(arc.id).toBeTruthy();
      expect(vol.id).toBeTruthy();
      expect(detail.entities).toHaveLength(1);
      expect(detail.entities[0]?.secret_note).toContain("圣婴");
      expect(JSON.parse(detail.entities[0]!.aliases_json)).toEqual(["小榭"]);
    } finally {
      store.closeAll();
    }
  });

  it("classifies transient network errors and computes bounded backoff + Retry-After", () => {
    const reset = new Error("fetch failed") as Error & { cause?: unknown };
    reset.cause = { code: "ECONNRESET", message: "Client network socket disconnected before secure TLS connection was established" };
    expect(isTransientNetworkError(reset)).toBe(true);
    const und = new Error("fetch failed") as Error & { cause?: unknown };
    und.cause = { code: "UND_ERR_SOCKET", message: "other side closed" };
    expect(isTransientNetworkError(und)).toBe(true);
    expect(isTransientNetworkError(new Error("HTTP 401 Unauthorized"))).toBe(false);
    expect(AI_MAX_ATTEMPTS).toBeGreaterThanOrEqual(4);
    expect(computeBackoffMs(1)).toBeGreaterThanOrEqual(1200);
    expect(computeBackoffMs(2)).toBeGreaterThan(computeBackoffMs(1) - 400);
    expect(computeBackoffMs(1, 5000)).toBeGreaterThanOrEqual(5000);
    expect(computeBackoffMs(9)).toBeLessThanOrEqual(15_400);
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs(null)).toBe(0);
    expect(parseRetryAfterMs("garbage")).toBe(0);
  });

  it("retries socket-reset requests with fresh attempts until the gateway recovers", async () => {
    let hits = 0;
    const mockServer = createServer(async (req, res) => {
      hits += 1;
      if (hits <= 2) {
        // Simulate edge-gateway reset mid-handshake: kill the socket outright.
        req.socket.destroy();
        return;
      }
      for await (const _ch of req) { /* drain */ }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        model: "mock-retry",
        choices: [{ finish_reason: "stop", message: { content: "重试后成功" } }],
      }));
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    try {
      const addr = mockServer.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const provider = {
        id: "retry-mock", name: "RetryMock", preset: "custom" as const,
        baseUrl: `http://127.0.0.1:${port}/v1`, model: "mock-retry",
        apiKey: "sk-retry-test", enabled: true,
      };
      const out = await callChat(provider, [{ role: "user", content: "hi" }], {
        timeoutMs: 60_000, label: "retry-recovery-test",
      });
      expect(out.text).toBe("重试后成功");
      expect(hits).toBe(3);
      const traces = listAiTraces();
      const tr = traces.find((t) => t.label === "retry-recovery-test");
      expect(tr?.attempts).toBe(3);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  }, 30_000);

  it("gives up after max attempts on persistent resets with an actionable hint", async () => {
    let hits = 0;
    const mockServer = createServer((req) => {
      hits += 1;
      req.socket.destroy();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    try {
      const addr = mockServer.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const provider = {
        id: "retry-mock2", name: "RetryMock2", preset: "custom" as const,
        baseUrl: `http://127.0.0.1:${port}/v1`, model: "mock-retry",
        apiKey: "sk-retry-test", enabled: true,
      };
      await expect(
        callChat(provider, [{ role: "user", content: "hi" }], {
          timeoutMs: 120_000, label: "retry-exhaust-test",
        }),
      ).rejects.toThrow(/已自动重试 4 次仍失败/);
      expect(hits).toBe(AI_MAX_ATTEMPTS);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  }, 60_000);
});
