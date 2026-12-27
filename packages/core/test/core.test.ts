import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LibraryStore,
  SCHEMA_VERSION,
  TABLE_NAMES,
  cleanTitle,
  extractJsonBlock,
  getChatEndpoint,
  getSchemaVersion,
  listTables,
  loadModelsConfig,
  maskKey,
  openDatabase,
  readRuntimeConfig,
  rollSeeds,
  saveModelsConfig,
  toPublicModelsConfig,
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
});
