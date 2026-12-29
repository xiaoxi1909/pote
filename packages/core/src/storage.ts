import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  readdirSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./schema.js";

/**
 * Raised when a write is rejected because the current state forbids it
 * (stale optimistic-lock revision, or re-resolving an already-decided
 * candidate). The HTTP layer maps this to 409 Conflict, not 500.
 */
export class StateConflictError extends Error {
  readonly code = "STATE_CONFLICT";
  constructor(message: string) {
    super(message);
    this.name = "StateConflictError";
  }
}

// ---------------------------------------------------------------------------
// Atomic filesystem helpers (author-owned Markdown is always safe on disk)
// ---------------------------------------------------------------------------

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function atomicWriteFile(filePath: string, content: string): void {
  ensureDir(dirname(filePath));
  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  const fd = openSync(tmpPath, "w", 0o644);
  try {
    writeSync(fd, content, undefined, "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmpPath, filePath);
}

export function atomicWriteSecretFile(filePath: string, content: string): void {
  ensureDir(dirname(filePath));
  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  const fd = openSync(tmpPath, "w", 0o600);
  try {
    writeSync(fd, content, undefined, "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmpPath, filePath);
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function sanitizeSegment(input: string, fallback = "untitled"): string {
  const cleaned = input
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return cleaned || fallback;
}

export function countChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

// ---------------------------------------------------------------------------
// Taste Memory (`<libDir>/taste.md`)
// ---------------------------------------------------------------------------

export const DEFAULT_TASTE_MD = `# 我的网文口味记忆（taste.md）

> 每次你点「太俗了」「喜欢」或写下吐槽，系统都会自动追加到这里。你可以随时直接编辑。

## 我喜欢的感觉
- 爽点要靠脑洞、信息差或规则杠杆，不靠反派强行降智
- 节奏干脆，开篇直接给处境和反差，少铺陈大段背景说明

## 我受不了的套路与毒点
- 无铺垫系统叮一声送神功、退婚打脸复读机、神秘老爷爷无脑倒贴
- 满篇 AI 腔（“眼中闪过一丝”“空气仿佛凝固”“命运的齿轮”“他深知……”）
- 人物说话像互相背设定说明书

## 吐槽与偏好记录
`;

export class LibraryStore {
  readonly rootDir: string;
  private readonly dbCache = new Map<string, DatabaseSync>();

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    ensureDir(rootDir);
    ensureDir(join(rootDir, "books"));
  }

  get tastePath(): string {
    return join(this.rootDir, "taste.md");
  }

  get modelsPath(): string {
    return join(this.rootDir, "models.json");
  }

  get sparksPath(): string {
    return join(this.rootDir, "sparks.json");
  }

  readTaste(): string {
    if (!existsSync(this.tastePath)) {
      atomicWriteFile(this.tastePath, DEFAULT_TASTE_MD);
      return DEFAULT_TASTE_MD;
    }
    return readFileSync(this.tastePath, "utf8");
  }

  writeTaste(content: string): void {
    atomicWriteFile(this.tastePath, content);
  }

  appendTaste(kind: "like" | "dislike" | "note", entry: string): string {
    const clean = entry.trim().replace(/\r?\n/g, " ");
    if (!clean) return this.readTaste();
    let current = this.readTaste();
    const marker =
      kind === "like"
        ? "## 我喜欢的感觉"
        : kind === "dislike"
          ? "## 我受不了的套路与毒点"
          : "## 吐槽与偏好记录";
    const line = `- ${clean}`;
    if (current.includes(line)) return current;
    const idx = current.indexOf(marker);
    if (idx === -1) {
      current = `${current.trimEnd()}\n\n${marker}\n${line}\n`;
    } else {
      const insertAt = idx + marker.length;
      current = `${current.slice(0, insertAt)}\n${line}${current.slice(insertAt)}`;
    }
    this.writeTaste(current);
    return current;
  }

  readJsonFile<T>(filePath: string, fallback: T): T {
    if (!existsSync(filePath)) return fallback;
    try {
      return JSON.parse(readFileSync(filePath, "utf8")) as T;
    } catch {
      return fallback;
    }
  }

  writeJsonFile(filePath: string, data: unknown, secret = false): void {
    const text = JSON.stringify(data, null, 2) + "\n";
    if (secret) atomicWriteSecretFile(filePath, text);
    else atomicWriteFile(filePath, text);
  }

  // -------------------------------------------------------------------------
  // Per-book SQLite + Markdown folder layout
  // -------------------------------------------------------------------------

  bookDir(slug: string): string {
    return join(this.rootDir, "books", slug);
  }

  bookDbPath(slug: string): string {
    return join(this.bookDir(slug), "index.sqlite");
  }

  openBookDb(slug: string): DatabaseSync {
    const cached = this.dbCache.get(slug);
    if (cached) return cached;
    const dbPath = this.bookDbPath(slug);
    ensureDir(dirname(dbPath));
    const db = openDatabase(dbPath);
    this.dbCache.set(slug, db);
    return db;
  }

  closeAll(): void {
    for (const db of this.dbCache.values()) {
      db.close();
    }
    this.dbCache.clear();
  }

  listBooks(): BookSummary[] {
    const booksRoot = join(this.rootDir, "books");
    if (!existsSync(booksRoot)) return [];
    const results: BookSummary[] = [];
    for (const entry of readdirSync(booksRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dbPath = join(booksRoot, entry.name, "index.sqlite");
      if (!existsSync(dbPath)) continue;
      try {
        const db = this.openBookDb(entry.name);
        const row = db
          .prepare(
            "SELECT id, title, slug, genre, style_notes, status, created_at, updated_at, rev FROM books LIMIT 1",
          )
          .get() as BookRow | undefined;
        if (!row) continue;
        const stats = db
          .prepare(
            "SELECT COUNT(*) AS chapterCount, COALESCE(SUM(word_count), 0) AS totalWords FROM chapters WHERE book_id = ?",
          )
          .get(row.id) as { chapterCount: number; totalWords: number };
        const pending = db
          .prepare(
            "SELECT COUNT(*) AS pendingCount FROM candidates WHERE book_id = ? AND status = 'pending'",
          )
          .get(row.id) as { pendingCount: number };
        results.push({
          ...row,
          chapterCount: stats.chapterCount,
          totalWords: stats.totalWords,
          pendingCandidates: pending.pendingCount,
        });
      } catch {
        // Ignore corrupted or unrelated subdirectories
      }
    }
    return results.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  createBook(input: {
    title: string;
    slug?: string;
    genre?: string;
    styleNotes?: string;
  }): BookRow {
    const baseSlug = sanitizeSegment(input.slug || input.title, "book");
    let slug = baseSlug;
    let n = 2;
    while (existsSync(this.bookDir(slug))) {
      slug = `${baseSlug}-${n++}`;
    }

    const db = this.openBookDb(slug);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO books (id, title, slug, genre, style_notes, status, created_at, updated_at, rev)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, 1)`,
    ).run(id, input.title.trim(), slug, input.genre ?? "", input.styleNotes ?? "", now, now);

    const row: BookRow = {
      id,
      title: input.title.trim(),
      slug,
      genre: input.genre ?? "",
      style_notes: input.styleNotes ?? "",
      status: "active",
      created_at: now,
      updated_at: now,
      rev: 1,
    };
    this.writeJsonFile(join(this.bookDir(slug), "book.json"), row);
    ensureDir(join(this.bookDir(slug), "正文"));
    return row;
  }

  getBookDetail(slug: string): BookDetail | null {
    if (!existsSync(this.bookDbPath(slug))) return null;
    const db = this.openBookDb(slug);
    const book = db
      .prepare(
        "SELECT id, title, slug, genre, style_notes, status, created_at, updated_at, rev FROM books LIMIT 1",
      )
      .get() as BookRow | undefined;
    if (!book) return null;

    const contract = db
      .prepare("SELECT * FROM story_contracts WHERE book_id = ?")
      .get(book.id) as StoryContractRow | undefined;
    const chapters = db
      .prepare(
        `SELECT id, book_id, volume_no, volume_title, chapter_no, title, content, word_count,
                status, md_path, md_hash, rev, updated_at
         FROM chapters WHERE book_id = ? ORDER BY volume_no, chapter_no`,
      )
      .all(book.id) as unknown as ChapterRow[];
    const plans = db
      .prepare(
        `SELECT * FROM story_plans WHERE book_id = ?
         ORDER BY scope, COALESCE(volume_no, 0), COALESCE(chapter_no, 0)`,
      )
      .all(book.id) as unknown as StoryPlanRow[];
    const entities = db
      .prepare(
        "SELECT * FROM entity_cards WHERE book_id = ? ORDER BY kind, name",
      )
      .all(book.id) as unknown as EntityCardRow[];
    const promises = db
      .prepare(
        "SELECT * FROM promises WHERE book_id = ? ORDER BY kind, heat DESC, origin_chapter_no",
      )
      .all(book.id) as unknown as PromiseRow[];
    const candidates = db
      .prepare(
        "SELECT * FROM candidates WHERE book_id = ? ORDER BY created_at DESC LIMIT 50",
      )
      .all(book.id) as unknown as CandidateRow[];
    const events = db
      .prepare(
        "SELECT * FROM story_events WHERE book_id = ? ORDER BY seq ASC",
      )
      .all(book.id) as unknown as StoryEventRow[];
    const summaries = db
      .prepare(
        "SELECT * FROM memory_summaries WHERE book_id = ? ORDER BY chapter_from ASC, chapter_to ASC",
      )
      .all(book.id) as unknown as MemorySummaryRow[];

    return {
      book,
      contract: contract ?? null,
      chapters,
      plans,
      entities,
      promises,
      candidates,
      events,
      summaries,
    };
  }

  private chapterRelPath(
    volumeNo: number,
    volumeTitle: string,
    chapterNo: number,
    title: string,
  ): string {
    const volDir = `${String(volumeNo).padStart(2, "0")}-${sanitizeSegment(volumeTitle, "第一卷")}`;
    const fileName = `${String(chapterNo).padStart(3, "0")}-${sanitizeSegment(title, "未命名")}.md`;
    return join("正文", volDir, fileName);
  }

  private formatChapterMarkdown(chapter: {
    id: string;
    rev: number;
    chapterNo: number;
    title: string;
    updatedAt: string;
    content: string;
  }): string {
    return [
      "---",
      `id: ${chapter.id}`,
      `chapter_no: ${chapter.chapterNo}`,
      `title: ${JSON.stringify(chapter.title)}`,
      `rev: ${chapter.rev}`,
      `updated_at: ${chapter.updatedAt}`,
      "---",
      "",
      `# 第${chapter.chapterNo}章 ${chapter.title}`,
      "",
      chapter.content.trimEnd(),
      "",
    ].join("\n");
  }

  private mirrorChapter(
    slug: string,
    chapter: {
      id: string;
      rev: number;
      volumeNo: number;
      volumeTitle: string;
      chapterNo: number;
      title: string;
      content: string;
      updatedAt: string;
    },
    oldRelPath?: string,
  ): { mdPath: string; mdHash: string } {
    const relPath = this.chapterRelPath(
      chapter.volumeNo,
      chapter.volumeTitle,
      chapter.chapterNo,
      chapter.title,
    );
    const fullPath = join(this.bookDir(slug), relPath);
    const markdown = this.formatChapterMarkdown({
      id: chapter.id,
      rev: chapter.rev,
      chapterNo: chapter.chapterNo,
      title: chapter.title,
      updatedAt: chapter.updatedAt,
      content: chapter.content,
    });
    atomicWriteFile(fullPath, markdown);

    if (oldRelPath && oldRelPath !== relPath) {
      const oldFull = join(this.bookDir(slug), oldRelPath);
      if (existsSync(oldFull)) {
        try {
          unlinkSync(oldFull);
        } catch {
          // Non-fatal if already moved
        }
      }
    }
    return { mdPath: relPath, mdHash: sha256(chapter.content) };
  }

  createChapter(
    slug: string,
    input: {
      volumeNo?: number;
      volumeTitle?: string;
      chapterNo?: number;
      title: string;
      content?: string;
      status?: "draft" | "final";
    },
  ): ChapterRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);

    const volumeNo = input.volumeNo ?? 1;
    const volumeTitle = input.volumeTitle ?? "第一卷";
    const maxRow = db
      .prepare(
        "SELECT COALESCE(MAX(chapter_no), 0) AS maxNo FROM chapters WHERE book_id = ? AND volume_no = ?",
      )
      .get(book.id, volumeNo) as { maxNo: number };
    const chapterNo = input.chapterNo ?? maxRow.maxNo + 1;
    const content = input.content ?? "";
    const id = randomUUID();
    const now = new Date().toISOString();
    const wordCount = countChars(content);

    const { mdPath, mdHash } = this.mirrorChapter(slug, {
      id,
      rev: 1,
      volumeNo,
      volumeTitle,
      chapterNo,
      title: input.title,
      content,
      updatedAt: now,
    });

    db.prepare(
      `INSERT INTO chapters (id, book_id, volume_no, volume_title, chapter_no, title, content,
                             word_count, status, md_path, md_hash, rev, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      id,
      book.id,
      volumeNo,
      volumeTitle,
      chapterNo,
      input.title,
      content,
      wordCount,
      input.status ?? "draft",
      mdPath,
      mdHash,
      now,
    );

    db.prepare(
      `INSERT INTO chapter_revisions (id, chapter_id, rev, source, content, summary_diff, created_at)
       VALUES (?, ?, 1, 'manual', ?, '初始创建', ?)`,
    ).run(randomUUID(), id, content, now);

    db.prepare("UPDATE books SET updated_at = ? WHERE id = ?").run(now, book.id);

    return db
      .prepare("SELECT * FROM chapters WHERE id = ?")
      .get(id) as unknown as ChapterRow;
  }

  saveChapter(
    slug: string,
    chapterId: string,
    input: {
      title?: string;
      content: string;
      expectedRev?: number;
      source?: "manual" | "autosave" | "ai_apply";
    },
  ): { chapter: ChapterRow; needsReviewCount: number } {
    const db = this.openBookDb(slug);
    const existing = db
      .prepare("SELECT * FROM chapters WHERE id = ?")
      .get(chapterId) as unknown as ChapterRow | undefined;
    if (!existing) throw new Error(`Chapter not found: ${chapterId}`);

    if (
      input.expectedRev !== undefined &&
      input.expectedRev !== existing.rev
    ) {
      throw new StateConflictError(
        `版本冲突：当前章节已更新为 v${existing.rev}，请先刷新再保存（避免旧版本覆盖新稿）。`,
      );
    }

    const nextRev = existing.rev + 1;
    const nextTitle = input.title?.trim() || existing.title;
    const now = new Date().toISOString();
    const wordCount = countChars(input.content);

    const { mdPath, mdHash } = this.mirrorChapter(
      slug,
      {
        id: existing.id,
        rev: nextRev,
        volumeNo: existing.volume_no,
        volumeTitle: existing.volume_title,
        chapterNo: existing.chapter_no,
        title: nextTitle,
        content: input.content,
        updatedAt: now,
      },
      existing.md_path,
    );

    db.exec("BEGIN;");
    let needsReviewCount = 0;
    try {
      db.prepare(
        `UPDATE chapters
         SET title = ?, content = ?, word_count = ?, md_path = ?, md_hash = ?, rev = ?, updated_at = ?
         WHERE id = ?`,
      ).run(nextTitle, input.content, wordCount, mdPath, mdHash, nextRev, now, chapterId);

      db.prepare(
        `INSERT INTO chapter_revisions (id, chapter_id, rev, source, content, summary_diff, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        chapterId,
        nextRev,
        input.source ?? "manual",
        input.content,
        "",
        now,
      );

      // Invalidate quote anchors in story_events and promises if edited away
      const evRows = db
        .prepare(
          "SELECT id, quote_anchor FROM story_events WHERE chapter_id = ? AND quote_anchor != '' AND quote_status = 'ok'",
        )
        .all(chapterId) as Array<{ id: string; quote_anchor: string }>;
      for (const ev of evRows) {
        if (!input.content.includes(ev.quote_anchor)) {
          db.prepare(
            "UPDATE story_events SET quote_status = 'needs_review' WHERE id = ?",
          ).run(ev.id);
          needsReviewCount++;
        }
      }

      const prRows = db
        .prepare(
          "SELECT id, clue_quote FROM promises WHERE clue_chapter_id = ? AND clue_quote != '' AND clue_quote_status = 'ok'",
        )
        .all(chapterId) as Array<{ id: string; clue_quote: string }>;
      for (const pr of prRows) {
        if (!input.content.includes(pr.clue_quote)) {
          db.prepare(
            "UPDATE promises SET clue_quote_status = 'needs_review' WHERE id = ?",
          ).run(pr.id);
          needsReviewCount++;
        }
      }

      db.prepare("UPDATE books SET updated_at = ? WHERE id = ?").run(
        now,
        existing.book_id,
      );
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }

    const updated = db
      .prepare("SELECT * FROM chapters WHERE id = ?")
      .get(chapterId) as unknown as ChapterRow;
    return { chapter: updated, needsReviewCount };
  }

  upsertContract(
    slug: string,
    input: {
      hook: string;
      readerPromise: string;
      immediatePayoff: string;
      protagonistDesire: string;
      protagonistFlaw: string;
      antagonist: string;
      coreRules: string[];
      arcChange: string;
      taboos: string[];
    },
  ): StoryContractRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const now = new Date().toISOString();
    const existing = db
      .prepare("SELECT rev FROM story_contracts WHERE book_id = ?")
      .get(book.id) as { rev: number } | undefined;
    const nextRev = (existing?.rev ?? 0) + 1;

    db.prepare(
      `INSERT INTO story_contracts (
         book_id, hook, reader_promise, immediate_payoff,
         protagonist_desire, protagonist_flaw, antagonist,
         core_rules_json, arc_change, taboos_json, rev, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(book_id) DO UPDATE SET
         hook = excluded.hook,
         reader_promise = excluded.reader_promise,
         immediate_payoff = excluded.immediate_payoff,
         protagonist_desire = excluded.protagonist_desire,
         protagonist_flaw = excluded.protagonist_flaw,
         antagonist = excluded.antagonist,
         core_rules_json = excluded.core_rules_json,
         arc_change = excluded.arc_change,
         taboos_json = excluded.taboos_json,
         rev = excluded.rev,
         updated_at = excluded.updated_at`,
    ).run(
      book.id,
      input.hook,
      input.readerPromise,
      input.immediatePayoff,
      input.protagonistDesire,
      input.protagonistFlaw,
      input.antagonist,
      JSON.stringify(input.coreRules),
      input.arcChange,
      JSON.stringify(input.taboos),
      nextRev,
      now,
    );

    return db
      .prepare("SELECT * FROM story_contracts WHERE book_id = ?")
      .get(book.id) as unknown as StoryContractRow;
  }

  upsertPlan(
    slug: string,
    input: {
      scope: "volume" | "arc" | "chapter";
      refKey: string;
      volumeNo: number | null;
      chapterNo: number | null;
      title: string;
      goal: string;
      conflict: string;
      turn: string;
      hook: string;
      beats: string[];
      status?: "idea" | "active" | "diverged" | "done" | "dropped";
    },
  ): StoryPlanRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const now = new Date().toISOString();
    const existing = db
      .prepare(
        "SELECT id, rev FROM story_plans WHERE book_id = ? AND scope = ? AND ref_key = ?",
      )
      .get(book.id, input.scope, input.refKey) as
      | { id: string; rev: number }
      | undefined;
    const id = existing?.id ?? randomUUID();
    const rev = (existing?.rev ?? 0) + 1;

    db.prepare(
      `INSERT INTO story_plans (
         id, book_id, scope, ref_key, volume_no, chapter_no,
         title, goal, conflict, turn, hook, beats_json, status, rev, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(book_id, scope, ref_key) DO UPDATE SET
         volume_no = excluded.volume_no,
         chapter_no = excluded.chapter_no,
         title = excluded.title,
         goal = excluded.goal,
         conflict = excluded.conflict,
         turn = excluded.turn,
         hook = excluded.hook,
         beats_json = excluded.beats_json,
         status = excluded.status,
         rev = excluded.rev,
         updated_at = excluded.updated_at`,
    ).run(
      id,
      book.id,
      input.scope,
      input.refKey,
      input.volumeNo,
      input.chapterNo,
      input.title,
      input.goal,
      input.conflict,
      input.turn,
      input.hook,
      JSON.stringify(input.beats),
      input.status ?? "active",
      rev,
      now,
    );

    return db
      .prepare("SELECT * FROM story_plans WHERE id = ?")
      .get(id) as unknown as StoryPlanRow;
  }

  upsertEntity(
    slug: string,
    input: {
      kind: "character" | "location" | "item" | "rule" | "faction";
      name: string;
      aliases?: string[];
      scope?: string;
      canonLevel?: "hard" | "soft" | "fog";
      publicBrief?: string;
      secretNote?: string;
      actingHint?: string;
      status?: "active" | "dead" | "disabled" | "temp";
      firstChapterNo?: number | null;
    },
  ): EntityCardRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const existing = db
      .prepare(
        "SELECT id, rev FROM entity_cards WHERE book_id = ? AND kind = ? AND name = ?",
      )
      .get(book.id, input.kind, input.name) as
      | { id: string; rev: number }
      | undefined;
    const id = existing?.id ?? randomUUID();
    const rev = (existing?.rev ?? 0) + 1;

    db.prepare(
      `INSERT INTO entity_cards (
         id, book_id, kind, name, aliases_json, scope, canon_level,
         public_brief, secret_note, acting_hint, status, first_chapter_no, last_chapter_no, rev
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(book_id, kind, name) DO UPDATE SET
         aliases_json = excluded.aliases_json,
         scope = excluded.scope,
         canon_level = excluded.canon_level,
         public_brief = excluded.public_brief,
         secret_note = excluded.secret_note,
         acting_hint = excluded.acting_hint,
         status = excluded.status,
         rev = excluded.rev`,
    ).run(
      id,
      book.id,
      input.kind,
      input.name,
      JSON.stringify(input.aliases ?? []),
      input.scope ?? "global",
      input.canonLevel ?? "soft",
      input.publicBrief ?? "",
      input.secretNote ?? "",
      input.actingHint ?? "",
      input.status ?? "active",
      input.firstChapterNo ?? null,
      input.firstChapterNo ?? null,
      rev,
    );

    return db
      .prepare("SELECT * FROM entity_cards WHERE id = ?")
      .get(id) as unknown as EntityCardRow;
  }

  addPromise(
    slug: string,
    input: {
      kind?: "promise" | "foreshadow";
      visibility?: "reader" | "author_only";
      title: string;
      detail?: string;
      heat?: number;
      originChapterNo?: number;
      lastChapterNo?: number;
      targetHint?: string;
    },
  ): PromiseRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const id = randomUUID();
    const now = new Date().toISOString();
    const kind = input.kind ?? "promise";
    const visibility =
      input.visibility ?? (kind === "foreshadow" ? "author_only" : "reader");
    const heat = Math.min(5, Math.max(1, Math.round(input.heat ?? 3)));
    const origin = input.originChapterNo ?? 1;
    const last = input.lastChapterNo ?? origin;

    db.prepare(
      `INSERT INTO promises (
         id, book_id, kind, visibility, title, detail, heat, state,
         origin_chapter_no, last_chapter_no, target_hint, rev, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'seeded', ?, ?, ?, 1, ?)`,
    ).run(
      id,
      book.id,
      kind,
      visibility,
      input.title,
      input.detail ?? "",
      heat,
      origin,
      last,
      input.targetHint ?? "",
      now,
    );

    return db
      .prepare("SELECT * FROM promises WHERE id = ?")
      .get(id) as unknown as PromiseRow;
  }

  upsertMemorySummary(
    slug: string,
    input: {
      scope?: "chapter" | "arc" | "volume";
      refId: string;
      chapterFrom: number;
      chapterTo?: number;
      summary3Lines: string;
      keyEntities?: string[];
    },
  ): MemorySummaryRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const now = new Date().toISOString();
    const scope = input.scope ?? "chapter";
    const chapterTo = Math.max(input.chapterFrom, input.chapterTo ?? input.chapterFrom);
    const entitiesJson = JSON.stringify(input.keyEntities ?? []);

    const existing = db
      .prepare(
        "SELECT id FROM memory_summaries WHERE book_id = ? AND scope = ? AND ref_id = ?",
      )
      .get(book.id, scope, input.refId) as { id: string } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE memory_summaries
         SET chapter_from = ?, chapter_to = ?, summary_3lines = ?, key_entities_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(input.chapterFrom, chapterTo, input.summary3Lines.trim(), entitiesJson, now, existing.id);
      return db
        .prepare("SELECT * FROM memory_summaries WHERE id = ?")
        .get(existing.id) as unknown as MemorySummaryRow;
    }

    const id = randomUUID();
    db.prepare(
      `INSERT INTO memory_summaries (
         id, book_id, scope, ref_id, chapter_from, chapter_to, summary_3lines, key_entities_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, book.id, scope, input.refId, input.chapterFrom, chapterTo, input.summary3Lines.trim(), entitiesJson, now);
    return db
      .prepare("SELECT * FROM memory_summaries WHERE id = ?")
      .get(id) as unknown as MemorySummaryRow;
  }

  addCandidate(
    slug: string,
    input: {
      chapterId?: string | null;
      chapterRev?: number | null;
      type: "spark" | "event" | "rule" | "character" | "promise" | "summary" | "draft_option";
      payload: Record<string, unknown>;
      quoteAnchor?: string;
      source?: "ai_spark" | "ai_extract" | "ai_trial" | "dsh_tool" | "manual";
    },
  ): CandidateRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO candidates (
         id, book_id, chapter_id, chapter_rev, type, payload_json, quote_anchor, status, reject_reason, source, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)`,
    ).run(
      id,
      book.id,
      input.chapterId ?? null,
      input.chapterRev ?? null,
      input.type,
      JSON.stringify(input.payload),
      input.quoteAnchor ?? "",
      input.source ?? "ai_extract",
      now,
    );
    return db
      .prepare("SELECT * FROM candidates WHERE id = ?")
      .get(id) as unknown as CandidateRow;
  }

  appendEvent(
    slug: string,
    input: {
      chapterId?: string | null;
      chapterRev?: number | null;
      storyTime?: string;
      kind?:
        | "gain"
        | "cost"
        | "learn"
        | "relation"
        | "rule_new"
        | "rule_break"
        | "rule_expire"
        | "character_shift"
        | "state_change"
        | "other";
      actors?: string[];
      premise?: string;
      action: string;
      outcome?: string;
      delta?: Record<string, unknown>;
      witnesses?: string[];
      secretHint?: string;
      irreversible?: boolean;
      quoteAnchor?: string;
    },
  ): StoryEventRow {
    const db = this.openBookDb(slug);
    const book = db.prepare("SELECT id FROM books LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (!book) throw new Error(`Book not found: ${slug}`);
    const maxRow = db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM story_events WHERE book_id = ?")
      .get(book.id) as { m: number };
    const seq = (maxRow?.m ?? 0) + 1;
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO story_events (
         id, book_id, seq, chapter_id, chapter_rev, story_time, kind,
         actors_json, premise, action, outcome, delta_json, witnesses_json,
         secret_hint, irreversible, quote_anchor, quote_status, confirmed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?)`,
    ).run(
      id,
      book.id,
      seq,
      input.chapterId ?? null,
      input.chapterRev ?? null,
      input.storyTime ?? "",
      input.kind ?? "state_change",
      JSON.stringify(input.actors ?? []),
      input.premise ?? "",
      input.action,
      input.outcome ?? "",
      JSON.stringify(input.delta ?? {}),
      JSON.stringify(input.witnesses ?? []),
      input.secretHint ?? "",
      input.irreversible ? 1 : 0,
      input.quoteAnchor ?? "",
      now,
    );
    return db
      .prepare("SELECT * FROM story_events WHERE id = ?")
      .get(id) as unknown as StoryEventRow;
  }

  resolveCandidate(
    slug: string,
    candidateId: string,
    decision: "accepted" | "rejected",
    rejectReason = "",
  ): { candidate: CandidateRow; event?: StoryEventRow; promise?: PromiseRow } {
    const db = this.openBookDb(slug);
    const row = db
      .prepare("SELECT * FROM candidates WHERE id = ?")
      .get(candidateId) as unknown as CandidateRow | undefined;
    if (!row) throw new Error(`Candidate not found: ${candidateId}`);
    const now = new Date().toISOString();
    // Only a pending candidate may be decided. The status guard lives in the
    // UPDATE itself so a repeat call (or a race) cannot append a second fact
    // to the immutable ledger or flip an accepted candidate back to rejected.
    const res = db
      .prepare(
        `UPDATE candidates SET status = ?, reject_reason = ?, resolved_at = ?
           WHERE id = ? AND status = 'pending'`,
      )
      .run(decision, decision === "rejected" ? rejectReason : "", now, candidateId);
    if (Number(res.changes) === 0) {
      throw new StateConflictError(
        `候选已处理为「${row.status}」，不能再次${decision === "accepted" ? "接受" : "拒绝"}（事实账本只追加一次）。`,
      );
    }

    const updated = db
      .prepare("SELECT * FROM candidates WHERE id = ?")
      .get(candidateId) as unknown as CandidateRow;

    if (decision !== "accepted") return { candidate: updated };

    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (row.type === "event" || row.type === "rule") {
      const action = String(payload.action ?? payload.title ?? payload.summary ?? "").trim();
      if (action) {
        const ev = this.appendEvent(slug, {
          chapterId: row.chapter_id,
          chapterRev: row.chapter_rev,
          storyTime: String(payload.storyTime ?? ""),
          kind:
            row.type === "rule"
              ? "rule_new"
              : ((payload.kind as "gain" | "cost" | "learn" | "relation" | "state_change" | "other") ?? "state_change"),
          actors: Array.isArray(payload.actors) ? (payload.actors as string[]) : [],
          action,
          outcome: String(payload.outcome ?? ""),
          irreversible: Boolean(payload.irreversible ?? true),
          quoteAnchor: row.quote_anchor,
        });
        return { candidate: updated, event: ev };
      }
    }

    if (row.type === "promise") {
      const title = String(payload.title ?? payload.action ?? "").trim();
      if (title) {
        const pr = this.addPromise(slug, {
          kind: payload.kind === "foreshadow" ? "foreshadow" : "promise",
          title,
          detail: String(payload.detail ?? payload.outcome ?? ""),
          heat: typeof payload.heat === "number" ? payload.heat : 3,
          originChapterNo: typeof payload.chapterNo === "number" ? payload.chapterNo : 1,
          targetHint: String(payload.targetHint ?? ""),
        });
        return { candidate: updated, promise: pr };
      }
    }

    if (row.type === "character") {
      const name = String(payload.name ?? payload.title ?? "").trim();
      if (name) {
        this.upsertEntity(slug, {
          kind: "character",
          name,
          publicBrief: String(payload.detail ?? payload.publicBrief ?? payload.action ?? name),
          secretNote: String(payload.secretNote ?? ""),
          actingHint: String(payload.actingHint ?? ""),
        });
      }
    }

    return { candidate: updated };
  }

  exportBookMarkdown(slug: string): { path: string; content: string } {
    const detail = this.getBookDetail(slug);
    if (!detail) throw new Error(`Book not found: ${slug}`);
    const lines: string[] = [
      `# 《${detail.book.title}》`,
      "",
      detail.book.genre ? `题材：${detail.book.genre}` : "",
      detail.contract?.hook ? `核心脑洞：${detail.contract.hook}` : "",
      "",
      "---",
      "",
    ];
    for (const ch of detail.chapters) {
      lines.push(`## 第${ch.chapter_no}章 ${ch.title}`);
      lines.push("");
      lines.push(ch.content.trim());
      lines.push("");
      lines.push("---");
      lines.push("");
    }
    const content = lines.filter((l) => l !== undefined).join("\n");
    const outPath = join(this.bookDir(slug), "导出", `${sanitizeSegment(detail.book.title, "book")}.md`);
    atomicWriteFile(outPath, content);
    return { path: outPath, content };
  }
}

export interface BookRow {
  id: string;
  title: string;
  slug: string;
  genre: string;
  style_notes: string;
  status: string;
  created_at: string;
  updated_at: string;
  rev: number;
}

export interface BookSummary extends BookRow {
  chapterCount: number;
  totalWords: number;
  pendingCandidates: number;
}

export interface ChapterRow {
  id: string;
  book_id: string;
  volume_no: number;
  volume_title: string;
  chapter_no: number;
  title: string;
  content: string;
  word_count: number;
  status: "draft" | "final";
  md_path: string;
  md_hash: string;
  rev: number;
  updated_at: string;
}

export interface StoryContractRow {
  book_id: string;
  hook: string;
  reader_promise: string;
  immediate_payoff: string;
  protagonist_desire: string;
  protagonist_flaw: string;
  antagonist: string;
  core_rules_json: string;
  arc_change: string;
  taboos_json: string;
  rev: number;
  updated_at: string;
}

export interface StoryPlanRow {
  id: string;
  book_id: string;
  scope: "volume" | "arc" | "chapter";
  ref_key: string;
  volume_no: number | null;
  chapter_no: number | null;
  title: string;
  goal: string;
  conflict: string;
  turn: string;
  hook: string;
  beats_json: string;
  status: "idea" | "active" | "diverged" | "done" | "dropped";
  rev: number;
  updated_at: string;
}

export interface EntityCardRow {
  id: string;
  book_id: string;
  kind: "character" | "location" | "item" | "rule" | "faction";
  name: string;
  aliases_json: string;
  scope: string;
  canon_level: "hard" | "soft" | "fog";
  public_brief: string;
  secret_note: string;
  acting_hint: string;
  status: "active" | "dead" | "disabled" | "temp";
  first_chapter_no: number | null;
  last_chapter_no: number | null;
  rev: number;
}

export interface PromiseRow {
  id: string;
  book_id: string;
  kind: "promise" | "foreshadow";
  visibility: "reader" | "author_only";
  title: string;
  detail: string;
  heat: number;
  state: string;
  origin_chapter_no: number;
  last_chapter_no: number;
  target_hint: string;
  clue_chapter_id: string | null;
  clue_rev: number | null;
  clue_quote: string;
  clue_quote_status: string;
  rev: number;
  updated_at: string;
}

export interface CandidateRow {
  id: string;
  book_id: string;
  chapter_id: string | null;
  chapter_rev: number | null;
  type: string;
  payload_json: string;
  quote_anchor: string;
  status: string;
  reject_reason: string;
  source: string;
  created_at: string;
  resolved_at: string | null;
}

export interface StoryEventRow {
  id: string;
  book_id: string;
  seq: number;
  chapter_id: string | null;
  chapter_rev: number | null;
  story_time: string;
  kind: string;
  actors_json: string;
  premise: string;
  action: string;
  outcome: string;
  delta_json: string;
  witnesses_json: string;
  secret_hint: string;
  irreversible: number;
  quote_anchor: string;
  quote_status: string;
  confirmed_at: string;
}

export interface MemorySummaryRow {
  id: string;
  book_id: string;
  scope: "chapter" | "arc" | "volume";
  ref_id: string;
  chapter_from: number;
  chapter_to: number;
  summary_3lines: string;
  key_entities_json: string;
  updated_at: string;
}

export interface BookDetail {
  book: BookRow;
  contract: StoryContractRow | null;
  chapters: ChapterRow[];
  plans: StoryPlanRow[];
  entities: EntityCardRow[];
  promises: PromiseRow[];
  candidates: CandidateRow[];
  events: StoryEventRow[];
  summaries: MemorySummaryRow[];
}
