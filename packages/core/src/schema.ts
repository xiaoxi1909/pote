import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

/**
 * NovelOS v2 Single Source of Truth Schema (v2 — 10 canonical tables).
 *
 * Hard invariants (enforced by scripts/check-budget.ts):
 * - ALL DDL statements in the entire repository MUST live in this file.
 * - V1 total tables MUST be <= 10.
 * - Schema migration version uses SQLite's built-in `PRAGMA user_version`.
 * - Four-state physical isolation: Plan (story_plans) != Draft (chapters) !=
 *   Candidate (candidates) != Fact (story_events).
 */
export const SCHEMA_VERSION = 2;

export const TABLE_NAMES = [
  "books",
  "chapters",
  "chapter_revisions",
  "story_contracts",
  "story_plans",
  "story_events",
  "promises",
  "memory_summaries",
  "candidates",
  "entity_cards",
] as const;

export type TableName = (typeof TABLE_NAMES)[number];

export const CHAPTER_STATUSES = ["draft", "final"] as const;
export const REVISION_SOURCES = ["manual", "autosave", "ai_apply"] as const;
export const PLAN_SCOPES = ["volume", "arc", "chapter"] as const;
export const PLAN_STATUSES = [
  "idea",
  "active",
  "diverged",
  "done",
  "dropped",
] as const;
export const EVENT_KINDS = [
  "gain",
  "cost",
  "learn",
  "relation",
  "rule_new",
  "rule_break",
  "rule_expire",
  "character_shift",
  "state_change",
  "other",
] as const;
export const QUOTE_STATUSES = ["ok", "needs_review"] as const;
export const PROMISE_KINDS = ["promise", "foreshadow"] as const;
export const PROMISE_VISIBILITIES = ["reader", "author_only"] as const;
export const PROMISE_STATES = [
  "seeded",
  "escalated",
  "blocked",
  "partial",
  "paid",
  "dropped",
] as const;
export const SUMMARY_SCOPES = ["chapter", "arc", "volume"] as const;
export const CANDIDATE_TYPES = [
  "spark",
  "event",
  "rule",
  "character",
  "promise",
  "summary",
  "draft_option",
] as const;
export const CANDIDATE_STATUSES = [
  "pending",
  "accepted",
  "edited_accepted",
  "rejected",
] as const;
export const CANDIDATE_SOURCES = [
  "ai_spark",
  "ai_extract",
  "ai_trial",
  "dsh_tool",
  "manual",
] as const;
export const ENTITY_KINDS = [
  "character",
  "location",
  "item",
  "rule",
  "faction",
] as const;
export const ENTITY_STATUSES = ["active", "dead", "disabled", "temp"] as const;
export const CANON_LEVELS = ["hard", "soft", "fog"] as const;

// ---------------------------------------------------------------------------
// Shared Zod Contracts
// ---------------------------------------------------------------------------

export const BookInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(120).optional(),
  genre: z.string().trim().max(60).default(""),
  styleNotes: z.string().max(2000).default(""),
});

export const ChapterInputSchema = z.object({
  bookId: z.string().min(1),
  volumeNo: z.number().int().min(1).default(1),
  volumeTitle: z.string().trim().min(1).max(80).default("第一卷"),
  chapterNo: z.number().int().min(1),
  title: z.string().trim().min(1).max(120),
  content: z.string().default(""),
  status: z.enum(CHAPTER_STATUSES).default("draft"),
});

export const StoryContractInputSchema = z.object({
  bookId: z.string().min(1),
  hook: z.string().max(800).default(""),
  readerPromise: z.string().max(800).default(""),
  immediatePayoff: z.string().max(800).default(""),
  protagonistDesire: z.string().max(600).default(""),
  protagonistFlaw: z.string().max(600).default(""),
  antagonist: z.string().max(600).default(""),
  coreRules: z.array(z.string().min(1)).default([]),
  arcChange: z.string().max(600).default(""),
  taboos: z.array(z.string().min(1)).default([]),
});

export const StoryPlanInputSchema = z.object({
  bookId: z.string().min(1),
  scope: z.enum(PLAN_SCOPES).default("chapter"),
  refKey: z.string().trim().min(1).max(80),
  volumeNo: z.number().int().min(1).nullable().default(1),
  chapterNo: z.number().int().min(1).nullable().default(null),
  title: z.string().trim().min(1).max(160),
  goal: z.string().max(800).default(""),
  conflict: z.string().max(800).default(""),
  turn: z.string().max(800).default(""),
  hook: z.string().max(800).default(""),
  beats: z.array(z.string().min(1)).default([]),
  status: z.enum(PLAN_STATUSES).default("idea"),
});

export const StoryEventInputSchema = z.object({
  bookId: z.string().min(1),
  chapterId: z.string().min(1).nullable().default(null),
  chapterRev: z.number().int().min(1).nullable().default(null),
  storyTime: z.string().max(120).default(""),
  kind: z.enum(EVENT_KINDS),
  actors: z.array(z.string().min(1)).default([]),
  premise: z.string().max(500).default(""),
  action: z.string().trim().min(1).max(500),
  outcome: z.string().max(500).default(""),
  delta: z.record(z.string(), z.unknown()).default({}),
  witnesses: z.array(z.string().min(1)).default([]),
  secretHint: z.string().max(500).default(""),
  irreversible: z.boolean().default(false),
  quoteAnchor: z.string().max(600).default(""),
});

export const PromiseInputSchema = z.object({
  bookId: z.string().min(1),
  kind: z.enum(PROMISE_KINDS).default("promise"),
  visibility: z.enum(PROMISE_VISIBILITIES).default("reader"),
  title: z.string().trim().min(1).max(120),
  detail: z.string().max(1000).default(""),
  heat: z.number().int().min(1).max(5).default(3),
  state: z.enum(PROMISE_STATES).default("seeded"),
  originChapterNo: z.number().int().min(1),
  lastChapterNo: z.number().int().min(1),
  targetHint: z.string().max(300).default(""),
  clueChapterId: z.string().min(1).nullable().default(null),
  clueRev: z.number().int().min(1).nullable().default(null),
  clueQuote: z.string().max(600).default(""),
});

export const CandidateInputSchema = z.object({
  bookId: z.string().min(1),
  chapterId: z.string().min(1).nullable().default(null),
  chapterRev: z.number().int().min(1).nullable().default(null),
  type: z.enum(CANDIDATE_TYPES),
  payload: z.record(z.string(), z.unknown()),
  quoteAnchor: z.string().max(600).default(""),
  source: z.enum(CANDIDATE_SOURCES).default("manual"),
});

export const EntityCardInputSchema = z.object({
  bookId: z.string().min(1),
  kind: z.enum(ENTITY_KINDS),
  name: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().min(1)).default([]),
  scope: z.string().trim().max(80).default("global"),
  canonLevel: z.enum(CANON_LEVELS).default("soft"),
  publicBrief: z.string().max(1200).default(""),
  secretNote: z.string().max(2000).default(""),
  actingHint: z.string().max(500).default(""),
  status: z.enum(ENTITY_STATUSES).default("active"),
  firstChapterNo: z.number().int().min(1).nullable().default(null),
  lastChapterNo: z.number().int().min(1).nullable().default(null),
});

// ---------------------------------------------------------------------------
// DDL (v2 — exactly 10 canonical tables)
// ---------------------------------------------------------------------------

const SCHEMA_V2_SQL = `
CREATE TABLE IF NOT EXISTS books (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  genre       TEXT NOT NULL DEFAULT '',
  style_notes TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  rev         INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1)
);

CREATE TABLE IF NOT EXISTS chapters (
  id           TEXT PRIMARY KEY,
  book_id      TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  volume_no    INTEGER NOT NULL DEFAULT 1 CHECK (volume_no >= 1),
  volume_title TEXT NOT NULL DEFAULT '第一卷',
  chapter_no   INTEGER NOT NULL CHECK (chapter_no >= 1),
  title        TEXT NOT NULL,
  content      TEXT NOT NULL DEFAULT '',
  word_count   INTEGER NOT NULL DEFAULT 0 CHECK (word_count >= 0),
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final')),
  md_path      TEXT NOT NULL DEFAULT '',
  md_hash      TEXT NOT NULL DEFAULT '',
  rev          INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
  updated_at   TEXT NOT NULL,
  UNIQUE (book_id, volume_no, chapter_no)
);

CREATE TABLE IF NOT EXISTS chapter_revisions (
  id           TEXT PRIMARY KEY,
  chapter_id   TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  rev          INTEGER NOT NULL CHECK (rev >= 1),
  source       TEXT NOT NULL CHECK (source IN ('manual', 'autosave', 'ai_apply')),
  content      TEXT NOT NULL,
  summary_diff TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  UNIQUE (chapter_id, rev)
);

CREATE TABLE IF NOT EXISTS story_contracts (
  book_id            TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  hook               TEXT NOT NULL DEFAULT '',
  reader_promise     TEXT NOT NULL DEFAULT '',
  immediate_payoff   TEXT NOT NULL DEFAULT '',
  protagonist_desire TEXT NOT NULL DEFAULT '',
  protagonist_flaw   TEXT NOT NULL DEFAULT '',
  antagonist         TEXT NOT NULL DEFAULT '',
  core_rules_json    TEXT NOT NULL DEFAULT '[]',
  arc_change         TEXT NOT NULL DEFAULT '',
  taboos_json        TEXT NOT NULL DEFAULT '[]',
  rev                INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS story_plans (
  id         TEXT PRIMARY KEY,
  book_id    TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  scope      TEXT NOT NULL CHECK (scope IN ('volume', 'arc', 'chapter')),
  ref_key    TEXT NOT NULL,
  volume_no  INTEGER,
  chapter_no INTEGER,
  title      TEXT NOT NULL,
  goal       TEXT NOT NULL DEFAULT '',
  conflict   TEXT NOT NULL DEFAULT '',
  turn       TEXT NOT NULL DEFAULT '',
  hook       TEXT NOT NULL DEFAULT '',
  beats_json TEXT NOT NULL DEFAULT '[]',
  status     TEXT NOT NULL DEFAULT 'idea' CHECK (status IN (
               'idea', 'active', 'diverged', 'done', 'dropped'
             )),
  rev        INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
  updated_at TEXT NOT NULL,
  UNIQUE (book_id, scope, ref_key)
);

CREATE TABLE IF NOT EXISTS story_events (
  id             TEXT PRIMARY KEY,
  book_id        TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL CHECK (seq >= 1),
  chapter_id     TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  chapter_rev    INTEGER,
  story_time     TEXT NOT NULL DEFAULT '',
  kind           TEXT NOT NULL CHECK (kind IN (
                   'gain', 'cost', 'learn', 'relation',
                   'rule_new', 'rule_break', 'rule_expire',
                   'character_shift', 'state_change', 'other'
                 )),
  actors_json    TEXT NOT NULL DEFAULT '[]',
  premise        TEXT NOT NULL DEFAULT '',
  action         TEXT NOT NULL,
  outcome        TEXT NOT NULL DEFAULT '',
  delta_json     TEXT NOT NULL DEFAULT '{}',
  witnesses_json TEXT NOT NULL DEFAULT '[]',
  secret_hint    TEXT NOT NULL DEFAULT '',
  irreversible   INTEGER NOT NULL DEFAULT 0 CHECK (irreversible IN (0, 1)),
  quote_anchor   TEXT NOT NULL DEFAULT '',
  quote_status   TEXT NOT NULL DEFAULT 'ok' CHECK (quote_status IN ('ok', 'needs_review')),
  confirmed_at   TEXT NOT NULL,
  UNIQUE (book_id, seq)
);

-- Event Sourcing immutability guard:
-- Only quote_status (and chapter_id ON DELETE SET NULL) may change after confirmation.
CREATE TRIGGER IF NOT EXISTS trg_story_events_immutable
BEFORE UPDATE ON story_events
WHEN
  NEW.id             IS NOT OLD.id OR
  NEW.book_id        IS NOT OLD.book_id OR
  NEW.seq            IS NOT OLD.seq OR
  NEW.story_time     IS NOT OLD.story_time OR
  NEW.kind           IS NOT OLD.kind OR
  NEW.actors_json    IS NOT OLD.actors_json OR
  NEW.premise        IS NOT OLD.premise OR
  NEW.action         IS NOT OLD.action OR
  NEW.outcome        IS NOT OLD.outcome OR
  NEW.delta_json     IS NOT OLD.delta_json OR
  NEW.witnesses_json IS NOT OLD.witnesses_json OR
  NEW.secret_hint    IS NOT OLD.secret_hint OR
  NEW.irreversible   IS NOT OLD.irreversible OR
  NEW.quote_anchor   IS NOT OLD.quote_anchor OR
  NEW.confirmed_at   IS NOT OLD.confirmed_at
BEGIN
  SELECT RAISE(ABORT, 'story_events records are append-only and immutable');
END;

CREATE TABLE IF NOT EXISTS promises (
  id                TEXT PRIMARY KEY,
  book_id           TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL DEFAULT 'promise' CHECK (kind IN ('promise', 'foreshadow')),
  visibility        TEXT NOT NULL DEFAULT 'reader' CHECK (visibility IN ('reader', 'author_only')),
  title             TEXT NOT NULL,
  detail            TEXT NOT NULL DEFAULT '',
  heat              INTEGER NOT NULL CHECK (heat BETWEEN 1 AND 5),
  state             TEXT NOT NULL DEFAULT 'seeded' CHECK (state IN (
                      'seeded', 'escalated', 'blocked', 'partial', 'paid', 'dropped'
                    )),
  origin_chapter_no INTEGER NOT NULL CHECK (origin_chapter_no >= 1),
  last_chapter_no   INTEGER NOT NULL CHECK (last_chapter_no >= 1),
  target_hint       TEXT NOT NULL DEFAULT '',
  clue_chapter_id   TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  clue_rev          INTEGER,
  clue_quote        TEXT NOT NULL DEFAULT '',
  clue_quote_status TEXT NOT NULL DEFAULT 'ok' CHECK (clue_quote_status IN ('ok', 'needs_review')),
  rev               INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_summaries (
  id                TEXT PRIMARY KEY,
  book_id           TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  scope             TEXT NOT NULL CHECK (scope IN ('chapter', 'arc', 'volume')),
  ref_id            TEXT NOT NULL,
  chapter_from      INTEGER NOT NULL CHECK (chapter_from >= 1),
  chapter_to        INTEGER NOT NULL CHECK (chapter_to >= chapter_from),
  summary_3lines    TEXT NOT NULL DEFAULT '',
  key_entities_json TEXT NOT NULL DEFAULT '[]',
  updated_at        TEXT NOT NULL,
  UNIQUE (book_id, scope, ref_id)
);

CREATE TABLE IF NOT EXISTS candidates (
  id            TEXT PRIMARY KEY,
  book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_id    TEXT REFERENCES chapters(id) ON DELETE SET NULL,
  chapter_rev   INTEGER,
  type          TEXT NOT NULL CHECK (type IN (
                  'spark', 'event', 'rule', 'character', 'promise', 'summary', 'draft_option'
                )),
  payload_json  TEXT NOT NULL,
  quote_anchor  TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
                  'pending', 'accepted', 'edited_accepted', 'rejected'
                )),
  reject_reason TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT 'manual' CHECK (source IN (
                  'ai_spark', 'ai_extract', 'ai_trial', 'dsh_tool', 'manual'
                )),
  created_at    TEXT NOT NULL,
  resolved_at   TEXT
);

CREATE TABLE IF NOT EXISTS entity_cards (
  id               TEXT PRIMARY KEY,
  book_id          TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN (
                     'character', 'location', 'item', 'rule', 'faction'
                   )),
  name             TEXT NOT NULL,
  aliases_json     TEXT NOT NULL DEFAULT '[]',
  scope            TEXT NOT NULL DEFAULT 'global',
  canon_level      TEXT NOT NULL DEFAULT 'soft' CHECK (canon_level IN ('hard', 'soft', 'fog')),
  public_brief     TEXT NOT NULL DEFAULT '',
  secret_note      TEXT NOT NULL DEFAULT '',
  acting_hint      TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
                     'active', 'dead', 'disabled', 'temp'
                   )),
  first_chapter_no INTEGER,
  last_chapter_no  INTEGER,
  rev              INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
  UNIQUE (book_id, kind, name)
);
`;

const SCHEMA_V2_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_chapters_book_order
  ON chapters(book_id, volume_no, chapter_no);
CREATE INDEX IF NOT EXISTS idx_plans_book_scope
  ON story_plans(book_id, scope, volume_no, chapter_no);
CREATE INDEX IF NOT EXISTS idx_events_book_seq
  ON story_events(book_id, seq);
CREATE INDEX IF NOT EXISTS idx_events_chapter
  ON story_events(chapter_id);
CREATE INDEX IF NOT EXISTS idx_promises_book_state
  ON promises(book_id, kind, state, last_chapter_no);
CREATE INDEX IF NOT EXISTS idx_candidates_book_status
  ON candidates(book_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_entities_book_kind
  ON entity_cards(book_id, kind, status);
`;

export function openDatabase(filePath: string): DatabaseSync {
  const db = new DatabaseSync(filePath);
  initDatabase(db);
  return db;
}

export function initDatabase(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");

  const row = db.prepare("PRAGMA user_version;").get() as
    | { user_version: number }
    | undefined;
  const currentVersion = row?.user_version ?? 0;

  if (currentVersion > SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${currentVersion} is newer than supported version ${SCHEMA_VERSION}.`,
    );
  }

  if (currentVersion === 0) {
    db.exec("BEGIN;");
    try {
      db.exec(SCHEMA_V2_SQL);
      db.exec(SCHEMA_V2_INDEXES_SQL);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
    return;
  }

  if (currentVersion === 1) {
    // Clean upgrade path from v1 (9 tables) -> v2 (10 tables)
    db.exec("BEGIN;");
    try {
      db.exec(SCHEMA_V2_SQL);
      db.exec("ALTER TABLE story_events ADD COLUMN story_time TEXT NOT NULL DEFAULT '';");
      db.exec("ALTER TABLE promises ADD COLUMN kind TEXT NOT NULL DEFAULT 'promise';");
      db.exec("ALTER TABLE promises ADD COLUMN visibility TEXT NOT NULL DEFAULT 'reader';");
      db.exec("ALTER TABLE promises ADD COLUMN clue_chapter_id TEXT;");
      db.exec("ALTER TABLE promises ADD COLUMN clue_rev INTEGER;");
      db.exec("ALTER TABLE promises ADD COLUMN clue_quote TEXT NOT NULL DEFAULT '';");
      db.exec("ALTER TABLE promises ADD COLUMN clue_quote_status TEXT NOT NULL DEFAULT 'ok';");
      db.exec("ALTER TABLE entity_cards ADD COLUMN scope TEXT NOT NULL DEFAULT 'global';");
      db.exec("ALTER TABLE entity_cards ADD COLUMN canon_level TEXT NOT NULL DEFAULT 'soft';");
      db.exec(SCHEMA_V2_INDEXES_SQL);
      db.exec("DROP TRIGGER IF EXISTS trg_story_events_immutable;");
      db.exec(`
        CREATE TRIGGER trg_story_events_immutable
        BEFORE UPDATE ON story_events
        WHEN
          NEW.id             IS NOT OLD.id OR
          NEW.book_id        IS NOT OLD.book_id OR
          NEW.seq            IS NOT OLD.seq OR
          NEW.story_time     IS NOT OLD.story_time OR
          NEW.kind           IS NOT OLD.kind OR
          NEW.actors_json    IS NOT OLD.actors_json OR
          NEW.premise        IS NOT OLD.premise OR
          NEW.action         IS NOT OLD.action OR
          NEW.outcome        IS NOT OLD.outcome OR
          NEW.delta_json     IS NOT OLD.delta_json OR
          NEW.witnesses_json IS NOT OLD.witnesses_json OR
          NEW.secret_hint    IS NOT OLD.secret_hint OR
          NEW.irreversible   IS NOT OLD.irreversible OR
          NEW.quote_anchor   IS NOT OLD.quote_anchor OR
          NEW.confirmed_at   IS NOT OLD.confirmed_at
        BEGIN
          SELECT RAISE(ABORT, 'story_events records are append-only and immutable');
        END;
      `);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }
}

export function listTables(db: DatabaseSync): string[] {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;",
    )
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

export function getSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version;").get() as
    | { user_version: number }
    | undefined;
  return row?.user_version ?? 0;
}
