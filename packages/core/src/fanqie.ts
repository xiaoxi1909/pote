// Fanqie novel platform data acquisition.
//
// Two channels, mirroring MyDouyin (Apache-2.0) internal/fq:
//  - Web channel (fanqienovel.com + novel.snssdk.com): rank boards, recommend
//    / top-book lists, search, SSR book detail pages. No signature needed.
//  - App channel (api5-normal-sinfonlinea.fqnovel.com): anonymous guest device
//    registration + signed requests (see fanqieSign.ts) for comments
//    (book/chapter/paragraph) and the chapter directory.
//
// Everything fetched is appended to JSONL snapshot files under the library
// root so downstream work (material mining, trend tracking, deep reads) can
// re-derive without re-fetching, and so platform parse drift never loses data.
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { signFanqieGET, signFanqiePOST } from "./fanqieSign.js";

// ---------------------------------------------------------------------------
// Data spec: exactly what we collect and why (the backing for later stages).
// ---------------------------------------------------------------------------
export interface FanqieDataFieldSpec {
  field: string;
  source: string;
  downstreamUse: string;
}
export const FANQIE_DATA_SPEC: FanqieDataFieldSpec[] = [
  { field: "bookId", source: "rank/search/detail", downstreamUse: "stable key joining books, chapters and comments" },
  { field: "title/author", source: "rank/search/detail", downstreamUse: "display + dedupe against local samples" },
  { field: "abstract", source: "rank/search/detail", downstreamUse: "genre/promise sniffing before deep read" },
  { field: "category/categoryV2", source: "rank/detail", downstreamUse: "genre slicing (e.g. 玄幻脑洞) for material mining" },
  { field: "creationStatus/status", source: "rank/detail", downstreamUse: "连载/完结 filter; 完结书适合全本深读" },
  { field: "score", source: "rank/detail/book-comment extra", downstreamUse: "quality signal; 部落书评页评分" },
  { field: "wordCount/chapterCount", source: "rank/detail/directory", downstreamUse: "length class; 采样窗口与全本下载决策" },
  { field: "readCount (在读人数)", source: "rank/recommend/search", downstreamUse: "heat ranking + snapshot trend over time" },
  { field: "shelfCount (加入书架)", source: "search", downstreamUse: "second heat signal, less campaign-inflated" },
  { field: "coverUrl/pageUrl", source: "all", downstreamUse: "evidence links back to the platform page" },
  { field: "lastChapterTitle/lastPublishTime", source: "detail", downstreamUse: "更新活跃度; 判断是否值得追更采样" },
  { field: "boardId/boardName/rank/fetchedAt", source: "snapshot wrapper", downstreamUse: "榜单来源与时间序列; 同一本书的热度变化" },
  { field: "chapters[] itemId/title/order/volume/needPay", source: "detail SSR + app directory", downstreamUse: "章节定位、段评归属、后续正文采样计划" },
  { field: "comments: text/likes/replyCount/createdAt/paraIndex/paraQuote", source: "app commentapi (signed)", downstreamUse: "素材原话与摩擦证据的核心来源（段评/章评/书评）" },
  { field: "comments: author/isAuthor", source: "app commentapi", downstreamUse: "作者本人发言单独标记, 避免当读者证据误用" },
  { field: "raw snapshot line", source: "store", downstreamUse: "解析口径变化时可重解析, 不必重抓" },
];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export interface FanqieBook {
  bookId: string;
  title: string;
  author: string;
  abstract: string;
  category: string;
  creationStatus: string;
  coverUrl: string;
  score: string;
  wordCount: number;
  readCountRaw: string;
  readCount: number | null;
  shelfCount: string;
  chapterCount: number;
  pageUrl: string;
  fontUnmapped: boolean;
}
export interface FanqieChapterMeta {
  itemId: string;
  title: string;
  volumeName: string;
  order: number;
  wordCount: number;
  needPay: boolean;
  firstPassTime: number;
}
export interface FanqieBookDetail extends FanqieBook {
  status: string;
  categoryV2: string;
  lastChapterId: string;
  lastChapterTitle: string;
  lastPublishTime: string;
  chapters: FanqieChapterMeta[];
}
export interface FanqieBoard {
  id: string;
  name: string;
  source: string;
  items: FanqieBook[];
  hasMore: boolean;
  nextOffset: number;
  fontUnmapped: boolean;
}
export interface FanqieBookSnapshot {
  fetchedAt: string;
  boardId: string;
  boardName: string;
  source: string;
  rank: number;
  book: FanqieBook;
}
export interface FanqieComment {
  id: string;
  bookId: string;
  itemId: string;
  kind: "book" | "chapter" | "paragraph";
  paraIndex: number;
  paraQuote: string;
  author: string;
  userId: string;
  text: string;
  images: string[];
  createdAt: string;
  likes: number;
  replyCount: number;
  isAuthor: boolean;
  isVip: boolean;
  authorDigg: boolean;
  authorPin: boolean;
  score: string;
}
export interface FanqieCommentPage {
  items: FanqieComment[];
  total: number;
  hasMore: boolean;
  cursor: string;
  paraQuote: string;
  score: string;
}
export interface FanqieChapterCommentSummary {
  bookId: string;
  itemId: string;
  counts: Record<string, number>;
  titleCount: number;
  totalCount: number;
}

// ---------------------------------------------------------------------------
// PUA font decoding (titles/authors on rank pages are obfuscated with a
// private-use-area font; the mapping for font dc027189e0ba4cd is factual).
// ---------------------------------------------------------------------------
const PUA_RAW = "D在主特家军然表场4要只v和?6别还g现儿岁??此象月3出战工相o男直失世F都平文什VO将真T那当?会立些u是十张学气大爱两命全后东性通被1它乐接而感车山公了常以何可话先pi叫轻M士w着变尔快l个说少色里安花远7难师放t报认面道S?克地度I好机U民写把万同水新没书电吃像斯5为y白几日教看但第加候作上拉住有法r事应位利你声身国问马女他Y比父xAHNsX边美对所金活回意到z从j知又内因点Q三定8Rb正或夫向德听更?得告并本q过记L让打f人就者去原满体做经K走如孩cG给使物?最笑部?员等受k行一条果动光门头见往自解成处天能于名其发总母的死手入路进心来h时力多开已许d至由很界n小与Z想代么分生口再妈望次西风种带J?实情才这?E我神格长觉间年眼无不亲关结0友信下却重己老2音字m呢明之前高PB目太e9起稜她也W用方子英每理便四数期中C外样a海们任";
const PUA_START = 0xe3e8;
const PUA_END = 0xe55b;
const DEFAULT_FONT_ID = "dc027189e0ba4cd";
const PUA_TABLE: (string | null)[] = [...PUA_RAW].map((ch) => (ch === "?" ? null : ch));

export function hasFanqiePUA(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0xe000 && c <= 0xf8ff) return true;
  }
  return false;
}
export function decodeFanqiePUA(text: string, fontId?: string): { text: string; unmapped: boolean } {
  if (!hasFanqiePUA(text)) return { text, unmapped: false };
  if (fontId && fontId.toLowerCase() !== DEFAULT_FONT_ID) return { text, unmapped: true };
  let out = "";
  let unmapped = false;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= PUA_START && c <= PUA_END) {
      const mapped = PUA_TABLE[c - PUA_START];
      if (mapped) {
        out += mapped;
        continue;
      }
      unmapped = true;
      out += ch;
      continue;
    }
    if (c >= 0xe000 && c <= 0xf8ff) unmapped = true;
    out += ch;
  }
  return { text: out, unmapped };
}
export function extractFanqieFontId(html: string): { fontId: string; fontUrl: string } {
  const re = /((?:https?:)?\/\/[A-Za-z0-9._:/-]+?\/([A-Fa-f0-9]{8,32})\.(?:woff2?|ttf)(?:\?[^'")\s]*)?)/gi;
  const trusted = ["bytetos.com", "byteimg.com", "fqnovel.com", "snssdk.com"];
  let best: { fontId: string; fontUrl: string; score: number } | null = null;
  for (const m of html.matchAll(re)) {
    const url = m[1]!;
    const id = m[2]!;
    let score = 0;
    try {
      const host = new URL(url.startsWith("//") ? "https:" + url : url).hostname;
      if (trusted.some((d) => host === d || host.endsWith("." + d))) score += 10;
    } catch { /* ignore */ }
    if (/awesome|font/i.test(url)) score += 3;
    if (!best || score > best.score) best = { fontId: id, fontUrl: url, score };
  }
  return best ? { fontId: best.fontId, fontUrl: best.fontUrl } : { fontId: "", fontUrl: "" };
}

// ---------------------------------------------------------------------------
// Small parsing helpers
// ---------------------------------------------------------------------------
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function flexStr(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}
export function flexInt(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string") {
    const n = parseInt(v.replace(/,/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}
const flexBool = (v: unknown): boolean => v === true || v === "true" || v === 1 || v === "1";
const firstStr = (o: Obj, ...keys: string[]): string => {
  for (const k of keys) {
    const s = flexStr(o[k]).trim();
    if (s) return s;
  }
  return "";
};
export function stripHtmlText(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .trim();
}
export function parseReadCount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const clean = raw.replace(/,/g, "").trim();
  const m = clean.match(/^([\d.]+)\s*(亿|万)?/);
  if (!m) return null;
  const n = parseFloat(m[1]!);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1;
  return Math.round(n * mult);
}
function extractInitialState(html: string): Obj {
  const marker = "window.__INITIAL_STATE__";
  let searchFrom = 0;
  for (;;) {
    const idx = html.indexOf(marker, searchFrom);
    if (idx < 0) throw new Error("fanqie: missing window.__INITIAL_STATE__");
    let i = idx + marker.length;
    while (i < html.length && /\s/.test(html[i]!)) i++;
    if (html[i] !== "=") {
      searchFrom = idx + marker.length;
      continue;
    }
    i++;
    while (i < html.length && /\s/.test(html[i]!)) i++;
    if (html[i] !== "{") {
      searchFrom = i;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < html.length; j++) {
      const ch = html[j]!;
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const parsed = JSON.parse(html.slice(i, j + 1)) as unknown;
          const obj = asObj(parsed);
          if (!obj) throw new Error("fanqie: initial state is not an object");
          return obj;
        }
      }
    }
    throw new Error("fanqie: unterminated initial state");
  }
}
function mapRawBook(r: Obj, fontId: string): FanqieBook {
  const dec = (s: string) => decodeFanqiePUA(stripHtmlText(s), fontId || undefined);
  const titleD = dec(firstStr(r, "book_name", "bookName", "title"));
  const authorD = dec(firstStr(r, "author"));
  const readRaw = firstStr(r, "read_count", "readCount");
  return {
    bookId: firstStr(r, "book_id", "bookId"),
    title: titleD.text,
    author: authorD.text,
    abstract: dec(firstStr(r, "abstract", "desc")).text,
    category: dec(firstStr(r, "category")).text,
    creationStatus: firstStr(r, "creation_status", "creationStatus"),
    coverUrl: firstStr(r, "thumb_url", "thumbUri", "cover_url").trim(),
    score: firstStr(r, "score", "rank_score"),
    wordCount: flexInt(r["word_number"] ?? r["wordNumber"]),
    readCountRaw: readRaw,
    readCount: parseReadCount(readRaw),
    shelfCount: firstStr(r, "add_bookshelf_count", "shelf_count"),
    chapterCount: flexInt(r["chapterTotal"] ?? r["chapter_count"]),
    pageUrl: firstStr(r, "page_url"),
    fontUnmapped: titleD.unmapped || authorD.unmapped,
  };
}
export function parseFanqieRankBoards(html: string): { boards: FanqieBoard[]; categories: { id: string; name: string; type: number }[] } {
  const { fontId } = extractFanqieFontId(html);
  const state = extractInitialState(html);
  const rank = asObj(state["rank"]) ?? {};
  const mk = (id: string, name: string, rows: unknown[]): FanqieBoard => {
    const items = asArr(rows).map((x) => mapRawBook(asObj(x) ?? {}, fontId)).filter((b) => b.bookId);
    return { id, name, source: "web-rank", items, hasMore: false, nextOffset: items.length, fontUnmapped: items.some((b) => b.fontUnmapped) };
  };
  const boards = [
    mk("book_list", "总榜", asArr(rank["book_list"])),
    mk("read_rank", "阅读榜", asArr(rank["readRankList"])),
    mk("new_rank", "新书榜", asArr(rank["newRankList"])),
  ].filter((b) => b.items.length > 0);
  const rawCats = asArr(rank["rankCategoryTypeList"]);
  const categories = rawCats
    .map((x) => {
      const o = asObj(x) ?? {};
      const rawName = firstStr(o, "name", "cat_name", "catName");
      return {
        id: firstStr(o, "id", "type_id", "typeId") || String(flexInt(o["type"])),
        name: decodeFanqiePUA(stripHtmlText(rawName), fontId || undefined).text,
        type: flexInt(o["type"]),
      };
    })
    .filter((c) => c.id || c.name);
  return { boards, categories };
}
export function parseFanqieBookListEnvelope(text: string, id: string, name: string): FanqieBoard {
  const env = asObj(JSON.parse(text) as unknown) ?? {};
  const code = flexInt(env["code"]);
  if (code !== 0) throw new Error(`fanqie ${id} error code ${code}: ${flexStr(env["message"] || env["msg"])}`);
  const data = asObj(env["data"]) ?? {};
  const rows =
    asArr(data["book_list"]).length ? asArr(data["book_list"]) :
    asArr(data["publication_list"]).length ? asArr(data["publication_list"]) :
    asArr(data["data_list"]).length ? asArr(data["data_list"]) :
    asArr(data["list"]).length ? asArr(data["list"]) :
    asArr(env["book_list"]).length ? asArr(env["book_list"]) :
    asArr(env["publication_list"]).length ? asArr(env["publication_list"]) :
    asArr(env["data_list"]).length ? asArr(env["data_list"]) :
    asArr(env["list"]);
  const items = rows.map((x) => mapRawBook(asObj(x) ?? {}, "")).filter((b) => b.bookId);
  let nextOffset = flexInt(data["offset"]) || flexInt(env["offset"]);
  if (!nextOffset) nextOffset = flexInt(data["offset"]) === 0 && id === "publication" ? 0 : items.length;
  const total = flexInt(data["total_count"]) || flexInt(data["total"]) || flexInt(env["total_count"]) || flexInt(env["total"]);
  const hasMore = flexBool(data["has_more"]) || flexBool(env["has_more"]) || (total > 0 && items.length > 0 && total > items.length);
  return { id, name, source: "web-api", items, hasMore, nextOffset, fontUnmapped: items.some((b) => b.fontUnmapped) };
}
function categoryV2ToText(v: unknown): string {
  if (typeof v === "string") return stripHtmlText(v);
  if (Array.isArray(v)) {
    return v
      .map((x) => {
        const o = asObj(x);
        return o ? stripHtmlText(firstStr(o, "name", "category_name", "cat_name")) : stripHtmlText(flexStr(x));
      })
      .filter(Boolean)
      .join("/");
  }
  const o = asObj(v);
  if (o) {
    const name = firstStr(o, "name", "category_name");
    if (name) return stripHtmlText(name);
  }
  return "";
}
export function parseFanqieBookDetailHtml(html: string, expectedBookId: string): FanqieBookDetail {
  const { fontId } = extractFanqieFontId(html);
  const state = extractInitialState(html);
  const p = asObj(state["page"]) ?? {};
  const dec = (s: string) => decodeFanqiePUA(stripHtmlText(s), fontId || undefined).text;
  const catV2 = categoryV2ToText(p["categoryV2"]);
  let category = dec(firstStr(p, "category"));
  if (!category && catV2) category = catV2.split(/[/|]/)[0] ?? "";
  const chapters: FanqieChapterMeta[] = [];
  const vols = asArr(p["chapterListWithVolume"]);
  const volNames = asArr(p["volumeNameList"]).map((x) => dec(flexStr(x)));
  vols.forEach((vol, vi) => {
    for (const ch of asArr(vol)) {
      const o = asObj(ch) ?? {};
      const itemId = firstStr(o, "itemId", "item_id");
      if (!itemId) continue;
      chapters.push({
        itemId,
        title: dec(firstStr(o, "title", "chapter_title")),
        volumeName: dec(firstStr(o, "volumeName", "volume_name")) || volNames[vi] || "",
        order: chapters.length + 1,
        wordCount: flexInt(o["wordNumber"] ?? o["word_number"] ?? o["chapter_word_number"]),
        needPay: flexBool(o["needPay"] ?? o["need_pay"]),
        firstPassTime: flexInt(o["firstPassTime"] ?? o["first_pass_time"]),
      });
    }
  });
  const readRaw = firstStr(p, "readCount", "read_count");
  const bookId = firstStr(p, "bookId", "book_id") || expectedBookId;
  return {
    bookId,
    title: dec(firstStr(p, "bookName", "book_name", "title")),
    author: dec(firstStr(p, "author")),
    abstract: dec(firstStr(p, "abstract", "desc")),
    category,
    creationStatus: firstStr(p, "creationStatus", "creation_status"),
    coverUrl: firstStr(p, "thumbUri", "thumb_url", "cover_url").trim(),
    score: firstStr(p, "score", "rank_score"),
    wordCount: flexInt(p["wordNumber"] ?? p["word_number"]),
    readCountRaw: readRaw,
    readCount: parseReadCount(readRaw),
    shelfCount: firstStr(p, "shelfCount", "shelf_count"),
    chapterCount: flexInt(p["chapterTotal"] ?? p["chapter_count"]) || chapters.length,
    pageUrl: `https://fanqienovel.com/page/${bookId}`,
    fontUnmapped: false,
    status: firstStr(p, "status"),
    categoryV2: catV2,
    lastChapterId: firstStr(p, "lastChapterItemId", "last_chapter_item_id"),
    lastChapterTitle: dec(firstStr(p, "lastChapterTitle", "last_chapter_title")),
    lastPublishTime: firstStr(p, "lastPublishTime", "last_publish_time"),
    chapters,
  };
}
export function parseFanqieSearchEnvelope(text: string): { items: FanqieBook[]; hasMore: boolean; nextOffset: number } {
  const env = asObj(JSON.parse(text) as unknown) ?? {};
  const code = flexInt(env["code"]);
  if (code !== 0) throw new Error(`fanqie search error code ${code}: ${flexStr(env["message"] || env["msg"])}`);
  const data = asObj(env["data"]) ?? {};
  const rows = asArr(data["ret_data"]);
  const items = rows
    .map((x) => {
      const o = asObj(x) ?? {};
      return { o, book: mapRawBook(o, "") };
    })
    .filter(({ o }) => {
      const g = firstStr(o, "genre");
      return g === "0" || g === "6" || g === "";
    })
    .map(({ book }) => book)
    .filter((b) => b.bookId);
  const nextOffset = flexInt(data["offset"]) || rows.length;
  return { items, hasMore: flexBool(data["has_more"]), nextOffset };
}

// ---------------------------------------------------------------------------
// Comment parsing (app API `data` payloads; envelope code already checked)
// ---------------------------------------------------------------------------
function collectImages(content: Obj): string[] {
  const out: string[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 3 || out.length >= 16) return;
    if (typeof v === "string") {
      if (/^https?:\/\//.test(v)) out.push(v);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    const o = asObj(v);
    if (!o) return;
    for (const k of ["url", "uri", "image_url", "src", "thumb_url"]) {
      const s = flexStr(o[k]);
      if (/^https?:\/\//.test(s)) out.push(s);
    }
    for (const val of Object.values(o)) visit(val, depth + 1);
  };
  visit(content["image_data_list"], 0);
  return [...new Set(out)];
}
export function parseFanqieCommentsData(
  dataIn: unknown,
  ctx: { bookId: string; itemId: string; kind: FanqieComment["kind"]; paraIndex: number },
): FanqieCommentPage {
  const data = asObj(dataIn) ?? {};
  const info = asObj(data["common_list_info"]) ?? asObj(data["comment_list_info"]) ?? {};
  const extra = asObj(data["extra"]) ?? {};
  const pageQuote = flexStr(extra["para_content"]).trim();
  const rows = asArr(data["data_list"]);
  const seen = new Set<string>();
  const items: FanqieComment[] = [];
  for (const rowV of rows) {
    const row = asObj(rowV);
    if (!row) continue;
    const cm = asObj(row["comment"]);
    const common = cm ? asObj(cm["common"]) : null;
    if (!cm || !common) continue;
    const expand = asObj(cm["expand"]) ?? {};
    const status = common["status"];
    if (typeof status === "number" && status !== 1) continue;
    const id = flexStr(cm["comment_id"]).trim();
    const content = asObj(common["content"]) ?? {};
    const text = flexStr(content["text"]).trim();
    const images = collectImages(content);
    if (!id || id.length > 120 || (!text && images.length === 0)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const userInfo = asObj(common["user_info"]) ?? {};
    const base = asObj(userInfo["base_info"]) ?? {};
    const userTag = asObj(userInfo["user_tag"]) ?? {};
    const author = flexStr(base["user_name"]).trim() || "番茄书友";
    const stat = asObj(cm["stat"]) ?? asObj(row["stat"]) ?? {};
    const createdTS = flexInt(common["create_timestamp"]);
    const paraQuote = flexStr(expand["para_src_content"]).trim() || pageQuote;
    const sticker = asObj(userTag["sticker"]);
    items.push({
      id,
      bookId: ctx.bookId,
      itemId: ctx.itemId,
      kind: ctx.kind,
      paraIndex: ctx.paraIndex,
      paraQuote: paraQuote.slice(0, 2000),
      author: author.slice(0, 200),
      userId: firstStr(base, "user_id") || flexStr(userInfo["user_id"]),
      text: text.slice(0, 20000),
      images,
      createdAt: createdTS > 0 ? new Date(createdTS * 1000).toISOString() : "",
      likes: Math.max(0, flexInt(stat["digg_count"] ?? expand["digg_count"])),
      replyCount: Math.max(0, flexInt(stat["reply_count"])),
      isAuthor: flexBool(userTag["is_author"]),
      isVip: flexBool(userTag["is_vip"]) || flexBool(userTag["is_blue_vip"]),
      authorDigg: false,
      authorPin: false,
      score: ctx.kind === "book" ? flexStr(expand["score"]) : "",
    });
    const ua = asObj(cm["user_action"]);
    if (ua) {
      const last = items[items.length - 1]!;
      last.authorPin = flexBool(ua["is_author_stick"]);
      last.authorDigg = flexBool(ua["author_digg"]) || flexInt(ua["author"]) > 0;
    }
    void sticker;
  }
  let score = "";
  if (ctx.kind === "book") {
    score = flexStr(asObj(extra["book_info"])?.["score"]) || flexStr(extra["credibility_score"]);
    if (score === "0" || score.startsWith("-")) score = "";
  }
  return {
    items,
    total: Math.max(0, flexInt(info["total"])),
    hasMore: flexBool(info["has_more"]),
    cursor: flexBool(info["has_more"]) ? flexStr(info["cursor"]) : "",
    paraQuote: pageQuote.slice(0, 2000),
    score,
  };
}
export function parseFanqieChapterCommentSummary(
  dataIn: unknown,
  bookId: string,
  itemId: string,
): FanqieChapterCommentSummary {
  const data = asObj(dataIn) ?? {};
  const inner = asObj(data["data"]) ?? data;
  const counts: Record<string, number> = {};
  let titleCount = 0;
  let totalCount = 0;
  for (const [k, v] of Object.entries(inner)) {
    const idx = parseInt(k.trim(), 10);
    if (!Number.isFinite(idx) || idx < 0 || idx > 10000) continue;
    const entry = asObj(v);
    if (!entry) continue;
    const cnt = Math.max(0, flexInt(entry["count"]));
    const isAuthor = flexBool(entry["is_author_comment"]);
    if (cnt <= 0 && !isAuthor) continue;
    counts[String(idx)] = cnt;
    if (idx === 10000) titleCount = cnt;
    totalCount += cnt;
  }
  return { bookId, itemId, counts, titleCount, totalCount };
}

// ---------------------------------------------------------------------------
// HTTP plumbing (injectable fetcher; production defaults to global fetch)
// ---------------------------------------------------------------------------
export interface FanqieFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  headers?: { get(name: string): string | null; getSetCookie?: () => string[] };
}
export type FanqieFetcher = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: Uint8Array | Buffer | string },
) => Promise<FanqieFetchResponse>;
const defaultFetcher: FanqieFetcher = async (url, init) => {
  const reqInit: { method: string; headers?: Record<string, string>; body?: Uint8Array | Buffer | string } = {
    method: init?.method ?? "GET",
  };
  if (init?.headers) reqInit.headers = init.headers;
  if (init?.body !== undefined) reqInit.body = init.body;
  const resp = await fetch(url, reqInit);
  return resp as unknown as FanqieFetchResponse;
};
const WEB_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const FANQIE_WEB_BASE = "https://fanqienovel.com";
export const FANQIE_SEARCH_BASE = "https://novel.snssdk.com";

export class FanqieWebClient {
  private readonly baseUrl: string;
  private readonly searchBaseUrl: string;
  private readonly fetcher: FanqieFetcher;
  private readonly userAgent: string;
  constructor(opts: { baseUrl?: string; searchBaseUrl?: string; fetcher?: FanqieFetcher; userAgent?: string } = {}) {
    this.baseUrl = (opts.baseUrl ?? FANQIE_WEB_BASE).replace(/\/+$/, "");
    this.searchBaseUrl = (opts.searchBaseUrl ?? FANQIE_SEARCH_BASE).replace(/\/+$/, "");
    this.fetcher = opts.fetcher ?? defaultFetcher;
    this.userAgent = opts.userAgent ?? WEB_UA;
  }
  private async get(url: string): Promise<string> {
    const resp = await this.fetcher(url, {
      headers: { "User-Agent": this.userAgent, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
    });
    if (!resp.ok) throw new Error(`fanqie web GET ${new URL(url).pathname} returned HTTP ${resp.status}`);
    return resp.text();
  }
  async rankBoards(): Promise<{ boards: FanqieBoard[]; categories: { id: string; name: string; type: number }[] }> {
    return parseFanqieRankBoards(await this.get(`${this.baseUrl}/rank`));
  }
  async recommendList(limit = 20, offset = 0): Promise<FanqieBoard> {
    const url = `${this.baseUrl}/api/rank/recommend/list?limit=${limit}&offset=${offset}`;
    return parseFanqieBookListEnvelope(await this.get(url), "recommend", "推荐榜");
  }
  async topBookList(limit = 20, offset = 0): Promise<FanqieBoard> {
    const url = `${this.baseUrl}/api/author/misc/top_book_list/v1/?limit=${limit}&offset=${offset}`;
    return parseFanqieBookListEnvelope(await this.get(url), "top_books", "热门榜");
  }
  async publicationList(pageIndex = 0, pageCount = 20): Promise<FanqieBoard> {
    const url = `${this.baseUrl}/api/node/publication/list?page_index=${pageIndex}&page_count=${pageCount}`;
    return parseFanqieBookListEnvelope(await this.get(url), "publication", "出版书单");
  }
  async search(query: string, offset = 0, count = 20): Promise<{ items: FanqieBook[]; hasMore: boolean; nextOffset: number }> {
    const q = new URLSearchParams({ aid: "13", q: query, offset: String(offset), count: String(count) });
    return parseFanqieSearchEnvelope(await this.get(`${this.searchBaseUrl}/api/novel/channel/homepage/search/search/v1/?${q}`));
  }
  async bookDetail(bookId: string): Promise<FanqieBookDetail> {
    if (!/^\d+$/.test(bookId)) throw new Error(`fanqie: invalid book id ${bookId}`);
    return parseFanqieBookDetailHtml(await this.get(`${this.baseUrl}/page/${bookId}`), bookId);
  }
}

// ---------------------------------------------------------------------------
// App API client: anonymous guest device + signed comment/directory access
// ---------------------------------------------------------------------------
const APP_API_ORIGIN = "https://api5-normal-sinfonlinea.fqnovel.com";
const APP_REGISTER_ORIGIN = "https://log5-applog-lq.fqnovel.com";
const APP_REGISTER_PATH = "/service/2/device_register/";
const APP_AID = "1967";
const APP_VERSION_NAME = "6.1.7.32";
const APP_VERSION_CODE = "61732";
const APP_DEVICE = {
  brand: "Xiaomi",
  model: "23127PN0CC",
  osVersion: "14",
  osApi: 34,
  build: "UKQ1.230804.001",
  resolution: "1200*2670",
  dpi: 460,
  channel: "xiaomi_1967_64",
};
const APP_UA = `com.dragon.read/${APP_VERSION_CODE} (Linux; U; Android ${APP_DEVICE.osVersion}; zh_CN; ${APP_DEVICE.model}; Build/${APP_DEVICE.build}; Cronet/TTNetVersion:8d40f833 2026-03-03 QuicVersion:21ac1950 2025-11-18)`;
const TT_ENCRYPT_CONSTANT = Buffer.from("4dd4c2e6b83162090e52b3c7a6733ba41cb2462b829ab58a196b39db57177524f49baf7f08e8d68d26a72e37c1a95a2f1f05a51892aef2949732b62a38aadd58", "hex");
const TT_ENCRYPT_PREFIX = Buffer.from("3176c9b6d71579d7e82179c9e7cbde787b54d541bad3b15f2e8fed92293fa25a", "hex");

interface FanqieDeviceProfile {
  cdid: string;
  openudid: string;
  clientudid: string;
  oaid: string;
  req_id: string;
  device_id?: string;
  install_id?: string;
  ttreq?: string;
  store_region?: string;
  store_region_src?: string;
  created_at?: string;
}
function newUuid(rand: Uint8Array): string {
  const b = new Uint8Array(rand.slice(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = (x: Uint8Array) => Array.from(x, (v) => v.toString(16).padStart(2, "0")).join("");
  return `${hex(b.slice(0, 4))}-${hex(b.slice(4, 6))}-${hex(b.slice(6, 8))}-${hex(b.slice(8, 10))}-${hex(b.slice(10, 16))}`;
}
function ttEncrypt(input: Uint8Array): Uint8Array {
  const sha512 = (d: Uint8Array) => new Uint8Array(createHash("sha512").update(d).digest());
  const prefixHash = sha512(new Uint8Array(TT_ENCRYPT_PREFIX));
  const keyIv = sha512(Buffer.concat([Buffer.from(prefixHash), TT_ENCRYPT_CONSTANT]));
  const digest = sha512(input);
  let plain = Buffer.concat([Buffer.from(digest), Buffer.from(input)]);
  const padding = 16 - (plain.length % 16);
  plain = Buffer.concat([plain, Buffer.alloc(padding, padding)]);
  const cipher = createCipheriv("aes-128-cbc", Buffer.from(keyIv.slice(0, 16)), Buffer.from(keyIv.slice(16, 32)));
  cipher.setAutoPadding(false);
  const out = Buffer.concat([cipher.update(plain), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([0x74, 0x63, 0x05, 0x10, 0x00, 0x00]), TT_ENCRYPT_PREFIX, out]));
}
class FanqieEmptyResponseError extends Error {
  constructor(path: string) {
    super(`fanqie app api returned empty response (device throttled?) @ ${path}`);
  }
}

export class FanqieAppClient {
  private readonly rootDir: string;
  private readonly fetcher: FanqieFetcher;
  private readonly now: () => number;
  private profile: FanqieDeviceProfile | null = null;
  constructor(opts: { rootDir: string; fetcher?: FanqieFetcher; now?: () => number }) {
    this.rootDir = opts.rootDir;
    this.fetcher = opts.fetcher ?? defaultFetcher;
    this.now = opts.now ?? (() => Date.now());
  }
  private get profilePath(): string {
    return join(this.rootDir, "fanqie-device.json");
  }
  private loadProfile(): FanqieDeviceProfile {
    if (this.profile) return this.profile;
    try {
      if (existsSync(this.profilePath)) {
        const parsed = JSON.parse(readFileSync(this.profilePath, "utf-8")) as FanqieDeviceProfile;
        if (parsed && typeof parsed.cdid === "string") {
          this.profile = parsed;
          return parsed;
        }
      }
    } catch { /* regenerate below */ }
    const raw = randomBytes(72);
    this.profile = {
      cdid: newUuid(raw.subarray(0, 16)),
      openudid: raw.subarray(16, 24).toString("hex"),
      clientudid: newUuid(raw.subarray(24, 40)),
      oaid: newUuid(raw.subarray(40, 56)),
      req_id: newUuid(raw.subarray(56, 72)),
      created_at: new Date(this.now()).toISOString(),
    };
    return this.profile;
  }
  private saveProfile(): void {
    if (!this.profile) return;
    mkdirSync(this.rootDir, { recursive: true });
    writeFileSync(this.profilePath, JSON.stringify(this.profile, null, 2), { mode: 0o600 });
  }
  resetDevice(): void {
    this.profile = null;
    try {
      rmSync(this.profilePath, { force: true });
    } catch { /* ignore */ }
  }
  private deviceQueryPairs(p: FanqieDeviceProfile): [string, string][] {
    const d = APP_DEVICE;
    return [
      ["iid", p.install_id ?? ""],
      ["device_id", p.device_id ?? ""],
      ["ac", "wifi"],
      ["channel", d.channel],
      ["aid", APP_AID],
      ["app_name", "novelapp"],
      ["cdid", p.cdid],
      ["version_code", APP_VERSION_CODE],
      ["version_name", APP_VERSION_NAME],
      ["device_platform", "android"],
      ["os", "android"],
      ["ssmix", "a"],
      ["device_type", d.model],
      ["device_brand", d.brand],
      ["language", "zh"],
      ["os_api", String(d.osApi)],
      ["os_version", d.osVersion],
      ["manifest_version_code", APP_VERSION_CODE],
      ["resolution", d.resolution],
      ["dpi", String(d.dpi)],
      ["update_version_code", APP_VERSION_CODE],
      ["host_abi", "arm64-v8a"],
      ["dragon_device_type", "phone"],
      ["pv_player", APP_VERSION_CODE],
      ["compliance_status", "0"],
      ["need_personal_recommend", "1"],
      ["player_so_load", "1"],
      ["is_android_pad_screen", "0"],
      ["openudid", p.openudid],
    ];
  }
  private guestCookie(p: FanqieDeviceProfile): string {
    const parts: string[] = [];
    if (p.store_region) parts.push(`store-region=${p.store_region}`);
    if (p.store_region_src) parts.push(`store-region-src=${p.store_region_src}`);
    if (p.install_id) parts.push(`install_id=${p.install_id}`);
    if (p.ttreq) parts.push(`ttreq=${p.ttreq}`);
    return parts.join("; ");
  }
  private async register(p: FanqieDeviceProfile): Promise<FanqieDeviceProfile> {
    const nowMillis = this.now();
    const d = APP_DEVICE;
    // Field order mirrors the app's ss_app_log envelope (struct order in Go).
    const header = {
      display_name: "番茄免费小说",
      update_version_code: 61732,
      manifest_version_code: 61732,
      app_version_minor: APP_VERSION_NAME,
      aid: 1967,
      channel: d.channel,
      package: "com.dragon.read",
      app_version: APP_VERSION_NAME,
      version_code: 61732,
      os: "Android",
      os_version: d.osVersion,
      os_api: d.osApi,
      device_model: d.model,
      device_brand: d.brand,
      device_manufacturer: d.brand,
      cpu_abi: "arm64-v8a",
      language: "zh",
      timezone: 8,
      access: "wifi",
      region: "CN",
      tz_name: "Asia/Shanghai",
      tz_offset: 28800,
      cdid: p.cdid,
      openudid: p.openudid,
      clientudid: p.clientudid,
      ipv6_list: [] as string[],
      sim_serial_number: [] as string[],
      oaid: {
        req_id: p.oaid,
        hw_id_version_code: "0",
        take_ms: "6",
        is_track_limited: "false",
        query_times: "1",
        id: p.oaid,
        time: String(nowMillis - 200),
      },
      oaid_may_support: true,
      req_id: p.req_id,
      device_platform: "android",
      guest_mode: 0,
      is_system_app: 0,
      sdk_flavor: "china",
      device_id: "0",
      install_id: "0",
    };
    const plain = `{"magic_tag":"ss_app_log","header":${JSON.stringify(header)},"_gen_time":${nowMillis}}`;
    const gzBuf = gzipSync(Buffer.from(plain, "utf-8"));
    // Go's gzip writer stamps ModTime + OS=255; mimic the header bytes so the
    // ciphertext matches the reference implementation's expectations.
    gzBuf.writeUInt32LE(Math.floor(nowMillis / 1000), 4);
    gzBuf[9] = 255;
    const gz: Buffer = gzBuf;
    const body = ttEncrypt(new Uint8Array(gz));
    const stub = createHash("md5").update(body).digest("hex").toUpperCase();
    const url = `${APP_REGISTER_ORIGIN}${APP_REGISTER_PATH}?req_id=${encodeURIComponent(p.req_id)}&tt_data=a`;
    const resp = await this.fetcher(url, {
      method: "POST",
      headers: {
        "User-Agent": APP_UA,
        "Content-Type": "application/octet-stream;tt-data=a",
        "log-encode-type": "gzip",
        "sdk-version": "2",
        "passport-sdk-version": "5051452",
        "x-vc-bdturing-sdk-version": "4.0.3.cn",
        "x-ss-dp": APP_AID,
        "X-SS-STUB": stub,
      },
      body,
    });
    if (!resp.ok) throw new Error(`fanqie device_register HTTP ${resp.status}`);
    const parsed = asObj(JSON.parse(await resp.text()) as unknown) ?? {};
    const deviceId = firstStr(parsed, "device_id_str") || flexStr(parsed["device_id"]);
    const installId = firstStr(parsed, "install_id_str") || flexStr(parsed["install_id"]);
    if (!deviceId || deviceId === "0" || !installId || installId === "0") {
      throw new Error("fanqie: anonymous registration returned no device_id/install_id");
    }
    p.device_id = deviceId;
    p.install_id = installId;
    const setCookies = resp.headers?.getSetCookie?.() ?? [];
    for (const line of setCookies) {
      const kv = line.split(";")[0] ?? "";
      const eq = kv.indexOf("=");
      if (eq <= 0) continue;
      const name = kv.slice(0, eq).trim();
      const value = kv.slice(eq + 1).trim();
      if (name === "ttreq") p.ttreq = value;
      else if (name === "store-region") p.store_region = value;
      else if (name === "store-region-src") p.store_region_src = value;
    }
    this.saveProfile();
    return p;
  }
  private async ensureGuest(): Promise<FanqieDeviceProfile> {
    const p = this.loadProfile();
    if (!p.device_id || p.device_id === "0" || !p.install_id || p.install_id === "0") {
      return this.register(p);
    }
    return { ...p };
  }
  private mergePairs(base: [string, string][], extra: [string, string][]): [string, string][] {
    const out = base.map((kv) => [...kv] as [string, string]);
    for (const [k, v] of extra) {
      const found = out.find((kv) => kv[0] === k);
      if (found) found[1] = v;
      else out.push([k, v]);
    }
    return out;
  }
  private parseEnvelope(text: string, path: string): unknown {
    if (!text.trim()) throw new FanqieEmptyResponseError(path);
    const env = asObj(JSON.parse(text) as unknown);
    if (!env) throw new Error(`fanqie app api response is not json @ ${path}`);
    const codeRaw = env["code"];
    const code = typeof codeRaw === "number" ? codeRaw : parseInt(flexStr(codeRaw), 10);
    if ((Number.isFinite(code) && code !== 0) || (!Number.isFinite(code) && flexStr(codeRaw) !== "") ) {
      throw new Error(`fanqie app api: ${flexStr(env["message"] || env["msg"])} (code=${flexStr(codeRaw)}) @ ${path}`);
    }
    return env["data"] ?? env;
  }
  private async signedRequest(
    method: "GET" | "POST",
    path: string,
    extraPairs: [string, string][],
    bodyObj?: unknown,
    retried = false,
  ): Promise<unknown> {
    const p = await this.ensureGuest();
    const ticket = this.now();
    const pairs = this.mergePairs(this.deviceQueryPairs(p), extraPairs);
    const bodyBytes = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), "utf-8") : null;
    const signed = bodyBytes
      ? signFanqiePOST(path, pairs, ticket, p.device_id!, APP_VERSION_NAME, new Uint8Array(bodyBytes))
      : signFanqieGET(pairs, ticket, p.device_id!, APP_VERSION_NAME);
    const headers: Record<string, string> = {
      "User-Agent": APP_UA,
      "x-ss-dp": APP_AID,
      lc: "101",
      Cookie: this.guestCookie(p),
      "Accept-Encoding": "gzip",
      ...signed.headers,
      "x-reading-request": `${ticket}-${Math.floor(Math.random() * 0x7fffffff)}`,
    };
    const url = `${APP_API_ORIGIN}${path}?${signed.query}`;
    try {
      const resp = await this.fetcher(url, {
        method,
        headers,
        ...(bodyBytes ? { body: bodyBytes } : {}),
      });
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`fanqie app api: HTTP ${resp.status} @ ${path}`);
      }
      return this.parseEnvelope(await resp.text(), path);
    } catch (err) {
      if (err instanceof FanqieEmptyResponseError && !retried) {
        this.resetDevice();
        return this.signedRequest(method, path, extraPairs, bodyObj, true);
      }
      throw err;
    }
  }
  private assertNumericId(id: string, label: string): string {
    const t = id.trim();
    if (!/^\d+$/.test(t)) throw new Error(`fanqie: invalid ${label} id ${id}`);
    return t;
  }
  async directory(bookId: string): Promise<{ chapters: FanqieChapterMeta[]; bookInfo: Obj }> {
    const id = this.assertNumericId(bookId, "book");
    const data = asObj(await this.signedRequest("GET", "/reading/bookapi/directory/all_items/v", [
      ["book_id", id],
      ["need_book_info", "1"],
      ["tab_type", "0"],
    ])) ?? {};
    const rows = asArr(data["item_data_list"]);
    const chapters = rows.map((x, i) => {
      const o = asObj(x) ?? {};
      return {
        itemId: firstStr(o, "item_id", "itemId"),
        title: flexStr(o["title"]).trim(),
        volumeName: flexStr(o["volume_name"]).trim(),
        order: i + 1,
        wordCount: flexInt(o["chapter_word_number"]),
        needPay: flexStr(o["chapter_type"]) === "1" || flexBool(o["need_pay"]),
        firstPassTime: flexInt(o["first_pass_time"]),
      };
    }).filter((c) => c.itemId);
    return { chapters, bookInfo: asObj(data["book_info"]) ?? {} };
  }
  private resolveSort(sort: string | undefined): number {
    return sort === "latest" ? 3 : 1;
  }
  async bookComments(bookId: string, opts: { cursor?: string | undefined; sort?: string | undefined } = {}): Promise<FanqieCommentPage> {
    const id = this.assertNumericId(bookId, "book");
    const payload: Record<string, unknown> = {
      comment_source: 1,
      server_channel: 34,
      group_id: id,
      group_type: 1,
      comment_type: 2,
      sort: this.resolveSort(opts.sort),
      count: 20,
      fold_type: 0,
      business_param: { book_id: id, need_count: true, real_level: 2, req_type: 0 },
    };
    if (opts.cursor) payload["cursor"] = opts.cursor;
    const data = await this.signedRequest("POST", `/novel/commentapi/comment/list/${id}/v1/`, [], payload);
    return parseFanqieCommentsData(data, { bookId: id, itemId: id, kind: "book", paraIndex: -1 });
  }
  async paragraphComments(
    bookId: string,
    itemId: string,
    paraIndex: number,
    opts: { cursor?: string | undefined; sort?: string | undefined } = {},
  ): Promise<FanqieCommentPage> {
    const bid = this.assertNumericId(bookId, "book");
    const iid = this.assertNumericId(itemId, "item");
    if (!Number.isInteger(paraIndex) || paraIndex < 0 || paraIndex > 10000) {
      throw new Error(`fanqie: invalid paragraph index ${paraIndex}`);
    }
    const payload: Record<string, unknown> = {
      comment_source: 2,
      server_channel: 0,
      group_id: iid,
      group_type: 15,
      comment_type: 1,
      sort: this.resolveSort(opts.sort),
      count: 20,
      business_param: {
        book_id: bid,
        item_id: iid,
        para_index: paraIndex,
        version: "1",
        item_version: "1",
        need_count: true,
      },
    };
    if (opts.cursor) payload["cursor"] = opts.cursor;
    const data = await this.signedRequest("POST", `/novel/commentapi/comment/list/${iid}/v1/`, [], payload);
    return parseFanqieCommentsData(data, {
      bookId: bid,
      itemId: iid,
      kind: paraIndex === 10000 ? "chapter" : "paragraph",
      paraIndex,
    });
  }
  async chapterComments(
    bookId: string,
    itemId: string,
    opts: { cursor?: string | undefined; sort?: string | undefined } = {},
  ): Promise<FanqieCommentPage> {
    return this.paragraphComments(bookId, itemId, 10000, opts);
  }
  async chapterCommentSummary(bookId: string, itemId: string): Promise<FanqieChapterCommentSummary> {
    const bid = this.assertNumericId(bookId, "book");
    const iid = this.assertNumericId(itemId, "item");
    const data = await this.signedRequest("GET", `/novel/commentapi/idea/list/${iid}/v1/`, [
      ["book_id", bid],
      ["item_id", iid],
    ]);
    return parseFanqieChapterCommentSummary(data, bid, iid);
  }
}

// ---------------------------------------------------------------------------
// Local snapshot store: append-only JSONL under <rootDir>/fanqie/
// ---------------------------------------------------------------------------
export interface FanqieStore {
  rootDir: string;
  appendRanks(snapshots: FanqieBookSnapshot[]): number;
  appendDetail(detail: FanqieBookDetail, fetchedAt: string): void;
  appendComments(page: FanqieCommentPage, fetchedAt: string, sort: string): number;
  appendChapterSummary(summary: FanqieChapterCommentSummary, fetchedAt: string): void;
  appendChapters(bookId: string, chapters: FanqieChapterMeta[], fetchedAt: string, source: string): void;
}

export class FanqieSnapshotStore implements FanqieStore {
  readonly rootDir: string;
  constructor(rootDir: string) {
    this.rootDir = join(rootDir, "fanqie");
    mkdirSync(this.rootDir, { recursive: true });
  }
  private appendLine(file: string, value: unknown): void {
    appendFileSync(join(this.rootDir, file), JSON.stringify(value) + "\n", "utf-8");
  }
  appendRanks(snapshots: FanqieBookSnapshot[]): number {
    if (snapshots.length === 0) return 0;
    const lines = snapshots.map((s) => JSON.stringify(s)).join("\n") + "\n";
    appendFileSync(join(this.rootDir, "ranks.jsonl"), lines, "utf-8");
    return snapshots.length;
  }
  appendDetail(detail: FanqieBookDetail, fetchedAt: string): void {
    this.appendLine("details.jsonl", { fetchedAt, source: "web-detail", detail });
    if (detail.chapters.length) {
      this.appendChapters(detail.bookId, detail.chapters, fetchedAt, "web-detail");
    }
  }
  appendComments(page: FanqieCommentPage, fetchedAt: string, sort: string): number {
    if (page.items.length === 0) return 0;
    const lines = page.items.map((c) => JSON.stringify({ fetchedAt, source: "app-api", sort, comment: c })).join("\n") + "\n";
    appendFileSync(join(this.rootDir, "comments.jsonl"), lines, "utf-8");
    return page.items.length;
  }
  appendChapterSummary(summary: FanqieChapterCommentSummary, fetchedAt: string): void {
    this.appendLine("paragraph_counts.jsonl", { fetchedAt, source: "app-api", summary });
  }
  appendChapters(bookId: string, chapters: FanqieChapterMeta[], fetchedAt: string, source: string): void {
    if (chapters.length === 0) return;
    const lines = chapters.map((c) => JSON.stringify({ fetchedAt, source, bookId, chapter: c })).join("\n") + "\n";
    appendFileSync(join(this.rootDir, "chapters.jsonl"), lines, "utf-8");
  }
}

export function createFanqieStore(rootDir: string): FanqieStore {
  return new FanqieSnapshotStore(rootDir);
}

// Thin typed facade used by the workbench server routes.
export interface FanqieService {
  web: FanqieWebClient;
  app: FanqieAppClient;
  store: FanqieStore;
  boards(): Promise<FanqieBoard[]>;
  recommend(limit: number, offset: number): Promise<FanqieBoard>;
  topBooks(limit: number, offset: number): Promise<FanqieBoard>;
  publications(pageIndex: number, pageCount: number): Promise<FanqieBoard>;
  search(query: string, offset: number, count: number): Promise<{ items: FanqieBook[]; hasMore: boolean; nextOffset: number }>;
  bookDetail(bookId: string): Promise<FanqieBookDetail>;
  directory(bookId: string): Promise<{ chapters: FanqieChapterMeta[]; bookInfo: Obj }>;
  bookComments(bookId: string, opts?: { cursor?: string | undefined; sort?: string | undefined }): Promise<FanqieCommentPage>;
  paragraphComments(bookId: string, itemId: string, paraIndex: number, opts?: { cursor?: string | undefined; sort?: string | undefined }): Promise<FanqieCommentPage>;
  chapterComments(bookId: string, itemId: string, opts?: { cursor?: string | undefined; sort?: string | undefined }): Promise<FanqieCommentPage>;
  chapterCommentSummary(bookId: string, itemId: string): Promise<FanqieChapterCommentSummary>;
}

export function createFanqieService(rootDir: string): FanqieService {
  const web = new FanqieWebClient();
  const app = new FanqieAppClient({ rootDir });
  const store = createFanqieStore(rootDir);
  const nowIso = () => new Date().toISOString();
  return {
    web,
    app,
    store,
    async boards() {
      const { boards } = await web.rankBoards();
      const fetchedAt = nowIso();
      for (const b of boards) {
        store.appendRanks(b.items.map((book, i) => ({
          fetchedAt, boardId: b.id, boardName: b.name, source: b.source, rank: i + 1, book,
        })));
      }
      return boards;
    },
    async recommend(limit, offset) {
      const board = await web.recommendList(limit, offset);
      const fetchedAt = nowIso();
      store.appendRanks(board.items.map((book, i) => ({
        fetchedAt, boardId: board.id, boardName: board.name, source: board.source, rank: offset + i + 1, book,
      })));
      return board;
    },
    async topBooks(limit, offset) {
      const board = await web.topBookList(limit, offset);
      const fetchedAt = nowIso();
      store.appendRanks(board.items.map((book, i) => ({
        fetchedAt, boardId: board.id, boardName: board.name, source: board.source, rank: offset + i + 1, book,
      })));
      return board;
    },
    async publications(pageIndex, pageCount) {
      const board = await web.publicationList(pageIndex, pageCount);
      const fetchedAt = nowIso();
      store.appendRanks(board.items.map((book, i) => ({
        fetchedAt, boardId: board.id, boardName: board.name, source: board.source, rank: pageIndex * pageCount + i + 1, book,
      })));
      return board;
    },
    async search(query, offset, count) {
      const result = await web.search(query, offset, count);
      const fetchedAt = nowIso();
      store.appendRanks(result.items.map((book, i) => ({
        fetchedAt, boardId: `search:${query}`, boardName: `搜索:${query}`, source: "web-search", rank: offset + i + 1, book,
      })));
      return result;
    },
    async bookDetail(bookId) {
      const detail = await web.bookDetail(bookId);
      store.appendDetail(detail, nowIso());
      return detail;
    },
    async directory(bookId) {
      const result = await app.directory(bookId);
      store.appendChapters(bookId, result.chapters, nowIso(), "app-directory");
      return result;
    },
    async bookComments(bookId, opts = {}) {
      const page = await app.bookComments(bookId, opts);
      store.appendComments(page, nowIso(), opts.sort ?? "hot");
      return page;
    },
    async paragraphComments(bookId, itemId, paraIndex, opts = {}) {
      const page = await app.paragraphComments(bookId, itemId, paraIndex, opts);
      store.appendComments(page, nowIso(), opts.sort ?? "hot");
      return page;
    },
    async chapterComments(bookId, itemId, opts = {}) {
      return this.paragraphComments(bookId, itemId, 10000, opts);
    },
    async chapterCommentSummary(bookId, itemId) {
      const summary = await app.chapterCommentSummary(bookId, itemId);
      store.appendChapterSummary(summary, nowIso());
      return summary;
    },
  };
}
