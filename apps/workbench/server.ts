import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import {
  ENTRY_MODE_META,
  LibraryStore,
  PROVIDER_PRESETS,
  applyChapterFixes,
  auditChapterFacts,
  auditSparkCard,
  blindReadChapter,
  clearAiTraces,
  createBookFromSpark,
  distillFragment,
  draftChapterTwoPass,
  extractChapterBookkeeping,
  generateAiSeeds,
  generateSparks,
  generateWildSparks,
  getProviderForRole,
  growSparkSeed,
  humanizeChapter,
  isProviderConfigured,
  listAiTraces,
  InputError,
  MaterialLibrary,
  isMaterialStatus,
  ModelOutputError,
  buildMaterialBlock,
  buildAutoMaterialQueries,
  generateGapFlashes,
  buildGapBlock,
  buildGapCards,
  deepReadMaterial,
  readSavedSearchKey,
  searchKeyStatus,
  writeSavedSearchKey,
  loadModelsConfig,
  materialAdapterFromEnv,
  mixSparks,
  pulseSparks,
  readRuntimeConfig,
  repairSparkCard,
  rewriteSelection,
  rollSeeds,
  saveLaunchPackToStore,
  saveModelsConfig,
  searchAndStore,
  suggestChapterDirections,
  suggestOpeningHooks,
  testProvider,
  toPublicModelsConfig,
  type DistilledTension,
  type EntryMode,
  type LivingSeed,
  type ModelProvider,
  type ModelRole,
  type SeedTriple,
  type SparkAudit,
  type SparkCard,
  StateConflictError,
  createFanqieService,
  FANQIE_DATA_SPEC,
  type FanqieService,
} from "@novelos/core";

const cfg = readRuntimeConfig();
const store = new LibraryStore(cfg.libraryDir);
// 番茄数据获取（榜单/详情/搜索 + 签名评论/目录）。仅在接口被调用时构造，
// 构造本身只确保库目录存在、不发出网络请求。
let fanqieService: FanqieService | null = null;
function getFanqie(): FanqieService {
  if (!fanqieService) fanqieService = createFanqieService(store.rootDir);
  return fanqieService;
}

// Parse optional CLI flags: --host 0.0.0.0 --port 4387
const args = process.argv.slice(2);
let bindHost = "127.0.0.1";
let port = cfg.port;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--host" && args[i + 1]) bindHost = args[i + 1]!;
  if (args[i] === "--port" && args[i + 1]) {
    const p = Number(args[i + 1]);
    if (Number.isInteger(p) && p > 0 && p <= 65535) port = p;
  }
}

const WEB_DIST = resolve(process.cwd(), "dist/web");
const ALLOWED_LOCAL = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function isHostAllowed(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostOnly = hostHeader
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "");
  if (ALLOWED_LOCAL.has(hostOnly)) return true;
  for (const pattern of cfg.allowHosts) {
    const p = pattern.trim().toLowerCase();
    if (!p) continue;
    if (p === "*") return true;
    if (p.startsWith("*.")) {
      const suffix = p.slice(1); // ".e2b.app"
      if (hostOnly.endsWith(suffix) && hostOnly.length > suffix.length) return true;
    } else if (hostOnly === p) {
      return true;
    }
  }
  return false;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 4 * 1024 * 1024) {
      throw new Error("请求体过大（上限 4MB）");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

function serveStatic(reqPath: string, res: ServerResponse): void {
  const safePath = reqPath === "/" ? "/index.html" : reqPath;
  const fullPath = resolve(WEB_DIST, `.${safePath}`);
  if (!fullPath.startsWith(WEB_DIST)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  let target = fullPath;
  if (!existsSync(target) || statSync(target).isDirectory()) {
    target = join(WEB_DIST, "index.html");
  }
  if (!existsSync(target)) {
    sendJson(res, 503, {
      error: "工作台前端尚未构建，请先运行 npm run build。",
    });
    return;
  }
  const ext = extname(target);
  const content = readFileSync(target);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
  });
  res.end(content);
}

async function handleApi(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (!pathname.startsWith("/api/")) return false;

  // Health / initial state
  if (method === "GET" && pathname === "/api/state") {
    const models = loadModelsConfig(store);
    const books = store.listBooks();
    const recentSparks = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
    sendJson(res, 200, {
      libraryDir: store.rootDir,
      models: toPublicModelsConfig(models),
      presets: PROVIDER_PRESETS,
      entryModes: ENTRY_MODE_META,
      taste: store.readTaste(),
      books,
      recentSparks: recentSparks.slice(0, 24),
    });
    return true;
  }

  // Live AI execution traces (zero API keys stored or exposed!)
  if (method === "GET" && pathname === "/api/logs") {
    const traces = listAiTraces(40);
    const activeCount = traces.filter((t) => t.status === "running").length;
    sendJson(res, 200, { traces, activeCount });
    return true;
  }

  if (method === "DELETE" && pathname === "/api/logs") {
    clearAiTraces();
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Models configuration (keys masked on read, preserved when blank on save)
  if (method === "PUT" && pathname === "/api/models") {
    const body = await readJsonBody<{
      providers: Array<
        Omit<ModelProvider, "apiKey"> & { apiKey?: string; id?: string }
      >;
      roles: Record<ModelRole, string | null>;
      raceProviderIds: string[];
    }>(req);
    const saved = saveModelsConfig(store, body);
    sendJson(res, 200, { models: toPublicModelsConfig(saved) });
    return true;
  }

  if (method === "POST" && pathname === "/api/models/test") {
    const body = await readJsonBody<{
      providerId?: string;
      draft?: Partial<ModelProvider>;
    }>(req);
    const models = loadModelsConfig(store);
    const existing = body.providerId
      ? models.providers.find((p) => p.id === body.providerId)
      : undefined;
    const target: ModelProvider | null = body.draft
      ? {
          id: existing?.id ?? "draft",
          name: body.draft.name ?? existing?.name ?? "测试模型",
          preset: body.draft.preset ?? existing?.preset ?? "custom",
          baseUrl: body.draft.baseUrl ?? existing?.baseUrl ?? "",
          model: body.draft.model ?? existing?.model ?? "",
          apiKey:
            body.draft.apiKey && body.draft.apiKey.trim().length > 0
              ? body.draft.apiKey.trim()
              : (existing?.apiKey ?? ""),
          temperature: body.draft.temperature ?? existing?.temperature ?? 0.2,
          enabled: true,
        }
      : (existing ?? null);

    if (!target) {
      sendJson(res, 404, { error: "未找到要测试的模型配置" });
      return true;
    }
    const result = await testProvider(target);
    sendJson(res, 200, result);
    return true;
  }

  // Taste memory (`taste.md`)
  if (method === "PUT" && pathname === "/api/taste") {
    const body = await readJsonBody<{ content: string }>(req);
    store.writeTaste(String(body.content ?? ""));
    sendJson(res, 200, { taste: store.readTaste() });
    return true;
  }

  if (method === "POST" && pathname === "/api/taste/append") {
    const body = await readJsonBody<{
      kind: "like" | "dislike" | "note";
      text: string;
    }>(req);
    const taste = store.appendTaste(body.kind, body.text ?? "");
    sendJson(res, 200, { taste });
    return true;
  }

  // Spark lab: hard-seed roller (works offline, zero API key needed!)
  if (method === "POST" && pathname === "/api/sparks/seeds") {
    const body = await readJsonBody<{
      locked?: Partial<SeedTriple>;
      previous?: SeedTriple;
    }>(req);
    sendJson(res, 200, { seeds: rollSeeds(body.locked, body.previous) });
    return true;
  }

  // Spark lab: live AI-generated seed directions (not hardcoded!)
  if (method === "POST" && pathname === "/api/sparks/ai-seeds") {
    const body = await readJsonBody<{
      locked?: Partial<SeedTriple>;
      moodHint?: string;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    const seeds = await generateAiSeeds(provider, {
      ...(body.locked ? { locked: body.locked } : {}),
      ...(body.moodHint ? { moodHint: body.moodHint } : {}),
      taste: store.readTaste(),
    });
    sendJson(res, 200, { seeds });
    return true;
  }

  // Spark lab: clear saved spark history
  if (method === "DELETE" && pathname === "/api/sparks") {
    store.writeJsonFile(store.sparksPath, []);
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Inspiration materials: list / search (adapter from env) / delete
  if (method === "GET" && pathname === "/api/materials") {
    const statusParam = new URL(req.url ?? "/", "http://localhost").searchParams.get("status");
    const filter = statusParam && isMaterialStatus(statusParam) ? { status: statusParam } : undefined;
    sendJson(res, 200, { items: new MaterialLibrary(store).list(filter) });
    return true;
  }

  // 审核：待审 → 通过 / 拒绝；通过的可以撤回为待审。
  const materialReviewMatch = pathname.match(/^\/api\/materials\/([^/]+)$/);
  if (method === "PATCH" && materialReviewMatch) {
    const body = await readJsonBody<{ status?: unknown }>(req);
    if (!isMaterialStatus(body.status)) {
      sendJson(res, 400, { error: "status 必须是 pending / approved / rejected 之一" });
      return true;
    }
    const updated = new MaterialLibrary(store).setStatus(
      decodeURIComponent(materialReviewMatch[1]!),
      body.status,
      new Date().toISOString(),
    );
    sendJson(res, updated ? 200 : 404, updated ? { item: updated } : { error: "素材不存在" });
    return true;
  }

  // 大众缺口卡：已审核+已深读素材按阻力聚类（带原话证据与链接，可审计）。
  if (method === "GET" && pathname === "/api/materials/gaps") {
    const cards = buildGapCards(new MaterialLibrary(store).list({ status: "approved" }));
    sendJson(res, 200, { cards });
    return true;
  }

  // 深读一条素材：抓全文 → 抽结构（有模型优先用模型，失败/无模型回退启发式）。
  const materialDeepReadMatch = pathname.match(/^\/api\/materials\/([^/]+)\/deep-read$/);
  if (method === "POST" && materialDeepReadMatch) {
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    try {
      const updated = await deepReadMaterial(
        new MaterialLibrary(store),
        decodeURIComponent(materialDeepReadMatch[1]!),
        { provider: provider && isProviderConfigured(provider) ? provider : null },
      );
      const { body: _body, ...item } = updated;
      void _body;
      sendJson(res, 200, { item });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "深读失败";
      console.error(`[material-deep-read] failed id=${materialDeepReadMatch[1]}: ${msg}`);
      sendJson(res, 502, { error: msg });
    }
    return true;
  }

  // 缺口卡翻转生成闪念：食材（结构/缺口）→ 灵感候选（强制换身份与规则载体，禁复刻来源）。
  const gapFlashMatch = pathname.match(/^\/api\/materials\/gaps\/([^/]+)\/flash$/);
  if (method === "POST" && gapFlashMatch) {
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key，再用缺口卡生成闪念" });
      return true;
    }
    const cards = buildGapCards(new MaterialLibrary(store).list({ status: "approved" }));
    const card = cards.find((c) => c.id === decodeURIComponent(gapFlashMatch[1]!));
    if (!card) {
      sendJson(res, 404, { error: "缺口卡不存在（素材可能尚未通过审核或未深读抽结构）" });
      return true;
    }
    let genres: string[] = [];
    try {
      const b = await readJsonBody<{ genres?: unknown }>(req);
      if (Array.isArray(b.genres)) genres = b.genres.filter((x): x is string => typeof x === "string");
    } catch { /* 无请求体时按未指定题材处理 */ }
    try {
      const flashes = await generateGapFlashes(provider, card, genres);
      console.log(`[gap-flash] ok card=${card.id} genres=${genres.join("、") || "(未指定)"} flashes=${flashes.length} weakSustainability=${flashes.filter((f) => f.sustainabilityRisk).length} weakMechanism=${flashes.filter((f) => f.mechanismRisk).length} weakNode=${flashes.filter((f) => f.nodeRisk).length} weakKind=${flashes.filter((f) => f.kindRisk).length} weakLimit=${flashes.filter((f) => f.limitRisk).length} weakDispenser=${flashes.filter((f) => f.dispenserRisk).length}`);
      sendJson(res, 200, { card, flashes, genres });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "闪念生成失败";
      console.error(`[gap-flash] failed card=${card.id} genres=${genres.join("、") || "(未指定)"}: ${msg}`);
      sendJson(res, 502, { error: msg });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/materials/config") {
    sendJson(res, 200, searchKeyStatus(process.env, store));
    return true;
  }

  if (method === "PUT" && pathname === "/api/materials/config") {
    const body = await readJsonBody<{ apiKey?: string; clear?: boolean }>(req);
    if (body.clear === true) {
      writeSavedSearchKey(store, null);
    } else if (typeof body.apiKey === "string" && body.apiKey.trim()) {
      writeSavedSearchKey(store, body.apiKey);
    }
    // 留空保存不覆盖原 Key。
    sendJson(res, 200, searchKeyStatus(process.env, store));
    return true;
  }

  // ---- 番茄数据获取接口（快照落盘到 <libraryDir>/fanqie/）----
  if (method === "GET" && pathname === "/api/fanqie/spec") {
    sendJson(res, 200, { fields: FANQIE_DATA_SPEC });
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/snapshots") {
    const u = new URL(req.url ?? "", "http://localhost");
    const limit = Math.min(50, Math.max(1, Number(u.searchParams.get("limit") ?? 10) || 10));
    const dir = join(store.rootDir, "fanqie");
    const kinds: Record<string, { file: string; label: string }> = {
      ranks: { file: "ranks.jsonl", label: "榜单快照" },
      details: { file: "details.jsonl", label: "书籍详情" },
      chapters: { file: "chapters.jsonl", label: "章节目录" },
      comments: { file: "comments.jsonl", label: "评论" },
      paragraph_counts: { file: "paragraph_counts.jsonl", label: "段评计数" },
    };
    const out: Record<string, { label: string; count: number; recent: unknown[] }> = {};
    for (const [kind, spec] of Object.entries(kinds)) {
      const fp = join(dir, spec.file);
      let lines: string[] = [];
      try {
        if (existsSync(fp)) lines = readFileSync(fp, "utf-8").split("\n").filter((l) => l.trim());
      } catch {
        lines = [];
      }
      const recent = lines
        .slice(-limit)
        .map((l) => {
          try {
            return JSON.parse(l) as unknown;
          } catch {
            return l;
          }
        })
        .reverse();
      out[kind] = { label: spec.label, count: lines.length, recent };
    }
    sendJson(res, 200, { dir, kinds: out });
    return true;
  }
  if (method === "POST" && pathname === "/api/fanqie/multi-detail") {
    const body = await readJsonBody<{ bookIds?: unknown }>(req);
    const ids = Array.isArray(body.bookIds)
      ? body.bookIds.map((x) => String(x)).filter((x) => /^\d+$/.test(x)).slice(0, 120)
      : [];
    if (ids.length === 0) {
      sendJson(res, 400, { error: "bookIds 必须是非空数字字符串数组" });
      return true;
    }
    try {
      const books = await getFanqie().multiDetail(ids);
      sendJson(res, 200, { books });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "multi-detail 获取失败（签名通道）" });
    }
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/boards") {
    try {
      const boards = await getFanqie().boards();
      sendJson(res, 200, { boards });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "番茄榜单获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/recommend") {
    const u = new URL(req.url ?? "", "http://localhost");
    const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") ?? 20) || 20));
    const offset = Math.max(0, Number(u.searchParams.get("offset") ?? 0) || 0);
    try {
      sendJson(res, 200, await getFanqie().recommend(limit, offset));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "推荐榜获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/top-books") {
    const u = new URL(req.url ?? "", "http://localhost");
    const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") ?? 20) || 20));
    const offset = Math.max(0, Number(u.searchParams.get("offset") ?? 0) || 0);
    try {
      sendJson(res, 200, await getFanqie().topBooks(limit, offset));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "热门榜获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/publications") {
    const u = new URL(req.url ?? "", "http://localhost");
    const pageIndex = Math.max(0, Number(u.searchParams.get("pageIndex") ?? 0) || 0);
    const pageCount = Math.min(100, Math.max(1, Number(u.searchParams.get("pageCount") ?? 20) || 20));
    try {
      sendJson(res, 200, await getFanqie().publications(pageIndex, pageCount));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "出版书单获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname === "/api/fanqie/search") {
    const u = new URL(req.url ?? "", "http://localhost");
    const q = u.searchParams.get("q") ?? "";
    if (!q.trim()) {
      sendJson(res, 400, { error: "缺少查询参数 q" });
      return true;
    }
    const offset = Math.max(0, Number(u.searchParams.get("offset") ?? 0) || 0);
    const count = Math.min(100, Math.max(1, Number(u.searchParams.get("count") ?? 20) || 20));
    try {
      sendJson(res, 200, await getFanqie().search(q, offset, count));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "番茄搜索失败" });
    }
    return true;
  }
  if (method === "GET" && pathname.startsWith("/api/fanqie/book/") && pathname.endsWith("/detail")) {
    const bookId = decodeURIComponent(pathname.slice("/api/fanqie/book/".length, -"/detail".length));
    try {
      sendJson(res, 200, await getFanqie().bookDetail(bookId));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "书籍详情获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname.startsWith("/api/fanqie/book/") && pathname.endsWith("/directory")) {
    const bookId = decodeURIComponent(pathname.slice("/api/fanqie/book/".length, -"/directory".length));
    try {
      sendJson(res, 200, await getFanqie().directory(bookId));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "章节目录获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname.startsWith("/api/fanqie/book/") && pathname.endsWith("/comments")) {
    const bookId = decodeURIComponent(pathname.slice("/api/fanqie/book/".length, -"/comments".length));
    const u = new URL(req.url ?? "", "http://localhost");
    try {
      sendJson(res, 200, await getFanqie().bookComments(bookId, {
        cursor: u.searchParams.get("cursor") ?? undefined,
        sort: u.searchParams.get("sort") ?? undefined,
      }));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "书评获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname.startsWith("/api/fanqie/book/") && pathname.endsWith("/chapter-comments")) {
    const bookId = decodeURIComponent(pathname.slice("/api/fanqie/book/".length, -"/chapter-comments".length));
    const u = new URL(req.url ?? "", "http://localhost");
    const itemId = u.searchParams.get("itemId") ?? "";
    const cursor = u.searchParams.get("cursor") ?? undefined;
    const sort = u.searchParams.get("sort") ?? undefined;
    const paraIndexRaw = u.searchParams.get("paraIndex");
    try {
      if (paraIndexRaw !== null && paraIndexRaw !== "") {
        const paraIndex = Number(paraIndexRaw);
        sendJson(res, 200, await getFanqie().paragraphComments(bookId, itemId, paraIndex, { cursor, sort }));
      } else {
        sendJson(res, 200, await getFanqie().chapterComments(bookId, itemId, { cursor, sort }));
      }
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "章节评论获取失败" });
    }
    return true;
  }
  if (method === "GET" && pathname.startsWith("/api/fanqie/book/") && pathname.endsWith("/paragraph-counts")) {
    const bookId = decodeURIComponent(pathname.slice("/api/fanqie/book/".length, -"/paragraph-counts".length));
    const u = new URL(req.url ?? "", "http://localhost");
    const itemId = u.searchParams.get("itemId") ?? "";
    try {
      sendJson(res, 200, await getFanqie().chapterCommentSummary(bookId, itemId));
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "段评计数获取失败" });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/materials/search") {
    const body = await readJsonBody<{ query?: string; count?: number }>(req);
    // 只使用检索专用 Key（环境变量或设置页保存），绝不复用模型服务商的 Key。
    const adapter = materialAdapterFromEnv(process.env, undefined, readSavedSearchKey(store));
    if (!adapter) {
      sendJson(res, 400, { error: "未配置素材检索：请在设置页填写「素材检索 Key」，或设置环境变量 DEEPSEEK_SEARCH_KEY" });
      return true;
    }
    try {
      const result = await searchAndStore(adapter, new MaterialLibrary(store), String(body.query ?? ""), body.count ?? 5);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "素材检索失败" });
    }
    return true;
  }

  // 自动检索：按页面当前赛道+口味生成检索词，批量搜入待审（用户无需手打关键词）。
  if (method === "POST" && pathname === "/api/materials/auto-search") {
    const body = await readJsonBody<{
      genres?: string[];
      moodHint?: string;
      emotionKeys?: string[];
      brainholeModes?: string[];
      countPerQuery?: number;
    }>(req);
    const adapter = materialAdapterFromEnv(process.env, undefined, readSavedSearchKey(store));
    if (!adapter) {
      sendJson(res, 400, { error: "未配置素材检索：请在设置页填写「素材检索 Key」，或设置环境变量 DEEPSEEK_SEARCH_KEY" });
      return true;
    }
    const queries = buildAutoMaterialQueries(body);
    const library = new MaterialLibrary(store);
    const perQuery: Array<{ query: string; added: number; skipped: number; rejected: number }> = [];
    let skipped = 0;
    let rejected = 0;
    try {
      for (const q of queries) {
        const r = await searchAndStore(adapter, library, q, body.countPerQuery ?? 5);
        perQuery.push({ query: q, added: r.added.length, skipped: r.skipped, rejected: r.rejected });
        skipped += r.skipped;
        rejected += r.rejected;
      }
      const addedCount = perQuery.reduce((n, x) => n + x.added, 0);
      sendJson(res, 200, { queries, perQuery, addedCount, skipped, rejected });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "自动检索失败" });
    }
    return true;
  }

  const materialDeleteMatch = pathname.match(/^\/api\/materials\/([^/]+)$/);
  if (method === "DELETE" && materialDeleteMatch) {
    const removed = new MaterialLibrary(store).remove(decodeURIComponent(materialDeleteMatch[1]!));
    sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { error: "素材不存在" });
    return true;
  }

  // Wild Spark Blind-Box: orthogonal (Anchor x Twist) collisions -> independent cold cliché critic!
  if (method === "POST" && pathname === "/api/sparks/wild") {
    const body = await readJsonBody<{
      genres?: string[];
      count?: number;
      avoidAnchors?: string[];
      emotionKeys?: string[];
      brainholeModes?: string[];
      moodHint?: string;
      likedExamples?: string[];
      dislikedExamples?: string[];
      materialIds?: string[];
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    // Optional inspiration materials chosen by the author (ids from the material library).
    const pickedIds = new Set(body.materialIds ?? []);
    const pickedMaterials = pickedIds.size > 0
      ? new MaterialLibrary(store).list().filter((x) => pickedIds.has(x.id))
      : [];
    const materialContext = pickedMaterials.length > 0
      ? [buildMaterialBlock(pickedMaterials), buildGapBlock(buildGapCards(pickedMaterials))]
          .filter(Boolean)
          .join("\n\n")
      : "";
    // v8: independent critic — prefer the dedicated critic role, fall back to spark/draft.
    const criticProvider =
      getProviderForRole(models, "critic") ??
      getProviderForRole(models, "draft") ??
      provider;
    const result = await generateWildSparks(provider, {
      genres: body.genres ?? ["都市脑洞", "玄幻脑洞"],
      ...(body.count ? { count: body.count } : {}),
      ...(body.avoidAnchors ? { avoidAnchors: body.avoidAnchors } : {}),
      ...(body.emotionKeys ? { emotionKeys: body.emotionKeys } : {}),
      ...(body.brainholeModes ? { brainholeModes: body.brainholeModes } : {}),
      ...(body.moodHint ? { moodHint: body.moodHint } : {}),
      ...(body.likedExamples?.length ? { likedExamples: body.likedExamples.slice(-3) } : {}),
      ...(body.dislikedExamples?.length ? { dislikedExamples: body.dislikedExamples.slice(-3) } : {}),
      ...(criticProvider !== provider ? { criticProvider } : {}),
      ...(materialContext ? { materialContext } : {}),
    });
    sendJson(res, 200, result);
    return true;
  }

  // Story Refraction: Step 1 - physical noun stripping ("去字面蒸馏")
  if (method === "POST" && pathname === "/api/sparks/distill") {
    const body = await readJsonBody<{ rawFragment: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    const result = await distillFragment(provider, body.rawFragment ?? "", store.readTaste());
    sendJson(res, 200, result);
    return true;
  }

  // Story Refraction: Step 2 - fast 6 living seeds from any of the 4 entry doors
  if (method === "POST" && pathname === "/api/sparks/pulse") {
    const body = await readJsonBody<{
      entryMode: EntryMode;
      inputText?: string;
      distilledTension?: DistilledTension;
    genre?: string;
    moodHint?: string;
    useOrthogonalAxes?: boolean;
    skipTaste?: boolean;
    count?: number;
  }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    const seeds = await pulseSparks(store, provider, {
      entryMode: body.entryMode ?? "emotion",
      ...(body.inputText ? { inputText: body.inputText } : {}),
      ...(body.distilledTension ? { distilledTension: body.distilledTension } : {}),
      ...(body.genre ? { genre: body.genre } : {}),
      ...(body.moodHint ? { moodHint: body.moodHint } : {}),
      ...(body.useOrthogonalAxes !== undefined
        ? { useOrthogonalAxes: body.useOrthogonalAxes }
        : {}),
      ...(body.skipTaste !== undefined ? { skipTaste: body.skipTaste } : {}),
      ...(body.count ? { count: body.count } : {}),
    });
    sendJson(res, 200, { seeds });
    return true;
  }

  // Story Refraction: Step 3 - grow ONE chosen living seed into a full pitch card
  if (method === "POST" && pathname === "/api/sparks/grow") {
    const body = await readJsonBody<{ seed: LivingSeed; extraNote?: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    const card = await growSparkSeed(store, provider, body.seed, body.extraNote);
    sendJson(res, 200, { card });
    return true;
  }

  // Spark lab: generate sparks (2-stage diverge->expand; orthogonal axes opt-in)
  if (method === "POST" && pathname === "/api/sparks/generate") {
    const body = await readJsonBody<{
      seeds?: SeedTriple;
      realSlice?: string;
      mode?: "free" | "seeded";
      genre?: string;
      moodHint?: string;
      feedback?: string;
      useOrthogonalAxes?: boolean;
      blindRace?: boolean;
      countPerModel?: number;
    }>(req);
    const models = loadModelsConfig(store);
    const configured = models.providers.filter((p) => isProviderConfigured(p));
    let selected: ModelProvider[] = [];
    if (body.blindRace && models.raceProviderIds.length > 1) {
      selected = configured.filter((p) => models.raceProviderIds.includes(p.id));
    }
    if (selected.length === 0) {
      const primary = getProviderForRole(models, "spark");
      if (primary) selected = [primary];
    }
    // Missing key is a configuration issue the author can fix, not a server fault.
    if (selected.length === 0 || !selected.some((p) => isProviderConfigured(p))) {
      sendJson(res, 400, {
        error: "还没有已配置 API Key 的模型。请先在「多模型与品味」里填写至少一家模型（例如 DeepSeek V4.1 Flash）。",
      });
      return true;
    }

    const race = await generateSparks(store, selected, {
      ...(body.seeds ? { seeds: body.seeds } : {}),
      ...(body.realSlice ? { realSlice: body.realSlice } : {}),
      ...(body.mode ? { mode: body.mode } : {}),
      ...(body.genre ? { genre: body.genre } : {}),
      ...(body.moodHint ? { moodHint: body.moodHint } : {}),
      ...(body.feedback ? { feedback: body.feedback } : {}),
      ...(body.useOrthogonalAxes !== undefined
        ? { useOrthogonalAxes: body.useOrthogonalAxes }
        : {}),
      ...(body.countPerModel ? { countPerModel: body.countPerModel } : {}),
    });
    sendJson(res, 200, race);
    return true;
  }

  // Spark lab: independent cold-eye audit (uses `critic` slot, falls back to `spark`)
  if (method === "POST" && pathname === "/api/sparks/audit") {
    const body = await readJsonBody<{ card: SparkCard; peerCards?: SparkCard[] }>(req);
    const models = loadModelsConfig(store);
    const provider =
      getProviderForRole(models, "critic") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置至少一家模型 API Key 再进行挑刺体检" });
      return true;
    }
    const audit = await auditSparkCard(store, provider, body.card, body.peerCards ?? []);
    sendJson(res, 200, { audit });
    return true;
  }

  // Spark lab: targeted surgical repair based on audit findings
  if (method === "POST" && pathname === "/api/sparks/repair") {
    const body = await readJsonBody<{ card: SparkCard; note?: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置至少一家模型 API Key 再修补火花卡" });
      return true;
    }
    const card = await repairSparkCard(store, provider, body.card, body.note);
    sendJson(res, 200, { card });
    return true;
  }

  // Persist browser-side audit or card update (zero API key touches server!)
  if (method === "POST" && pathname === "/api/sparks/update") {
    const body = await readJsonBody<{ cardId: string; card?: SparkCard; audit?: SparkAudit }>(req);
    const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
    const updated = history.map((c) => {
      if (c.id !== body.cardId) return c;
      if (body.card) return body.card;
      if (body.audit) return { ...c, audit: body.audit };
      return c;
    });
    store.writeJsonFile(store.sparksPath, updated);
    sendJson(res, 200, { ok: true });
    return true;
  }

  // Spark lab: mix two cards
  if (method === "POST" && pathname === "/api/sparks/mix") {
    const body = await readJsonBody<{
      cardA: SparkCard;
      cardB: SparkCard;
      note?: string;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置并启用「构思火花」模型 API Key" });
      return true;
    }
    const result = await mixSparks(store, provider, body.cardA, body.cardB, body.note);
    sendJson(res, 200, result);
    return true;
  }

  // Spark lab: reject card -> log into taste.md
  if (method === "POST" && pathname === "/api/sparks/reject") {
    const body = await readJsonBody<{ card: SparkCard; reason?: string }>(req);
    const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
    const updated = history.map((c) =>
      c.id === body.card.id
        ? { ...c, status: "rejected" as const, rejectNote: body.reason ?? "" }
        : c,
    );
    store.writeJsonFile(store.sparksPath, updated);
    const reasonText = body.reason?.trim()
      ? `讨厌《${body.card.title}》（${body.card.hook.slice(0, 40)}）：${body.reason.trim()}`
      : `觉得太俗/不想看：《${body.card.title}》—— ${body.card.hook.slice(0, 50)}`;
    const taste = store.appendTaste("dislike", reasonText);
    sendJson(res, 200, { taste });
    return true;
  }

  // Spark lab: launch a real book from chosen spark card!
  if (method === "POST" && pathname === "/api/sparks/launch") {
    const body = await readJsonBody<{ spark: SparkCard; directorNote?: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先配置至少一家模型 API Key 再一键开书" });
      return true;
    }
    const detail = await createBookFromSpark(
      store,
      provider,
      body.spark,
      body.directorNote,
    );
    sendJson(res, 201, {
      detail,
      books: store.listBooks(),
      taste: store.readTaste(),
    });
    return true;
  }

  // Save browser-generated sparks into local history (zero API key touches server!)
  if (method === "POST" && pathname === "/api/sparks/save") {
    const body = await readJsonBody<{ cards: SparkCard[] }>(req);
    const incoming = Array.isArray(body.cards) ? body.cards : [];
    const history = store.readJsonFile<SparkCard[]>(store.sparksPath, []);
    store.writeJsonFile(store.sparksPath, [...incoming, ...history].slice(0, 60));
    sendJson(res, 200, { ok: true, count: incoming.length });
    return true;
  }

  // Save a browser-generated launch pack into SQLite + atomic Markdown (zero API key touches server!)
  if (method === "POST" && pathname === "/api/books/from-pack") {
    const body = await readJsonBody<{ pack: unknown; spark?: SparkCard }>(req);
    const detail = saveLaunchPackToStore(store, body.pack, body.spark);
    sendJson(res, 201, {
      detail,
      books: store.listBooks(),
      taste: store.readTaste(),
    });
    return true;
  }

  // Manual book creation (10-second path, zero API key needed)
  if (method === "POST" && pathname === "/api/books") {
    const body = await readJsonBody<{
      title: string;
      genre?: string;
      styleNotes?: string;
    }>(req);
    if (!body.title?.trim()) {
      sendJson(res, 400, { error: "请输入书名" });
      return true;
    }
    const book = store.createBook({
      title: body.title.trim(),
      genre: body.genre ?? "",
      styleNotes: body.styleNotes ?? "",
    });
    store.createChapter(book.slug, {
      chapterNo: 1,
      title: "第一章",
      content: "",
    });
    sendJson(res, 201, {
      detail: store.getBookDetail(book.slug),
      books: store.listBooks(),
    });
    return true;
  }

  // Per-book routes
  const bookMatch = pathname.match(/^\/api\/books\/([^/]+)$/);
  if (method === "GET" && bookMatch?.[1]) {
    const slug = decodeURIComponent(bookMatch[1]);
    const detail = store.getBookDetail(slug);
    if (!detail) {
      sendJson(res, 404, { error: "未找到该作品" });
      return true;
    }
    sendJson(res, 200, { detail });
    return true;
  }

  const chCreateMatch = pathname.match(/^\/api\/books\/([^/]+)\/chapters$/);
  if (method === "POST" && chCreateMatch?.[1]) {
    const slug = decodeURIComponent(chCreateMatch[1]);
    const body = await readJsonBody<{ title: string; content?: string }>(req);
    const chapter = store.createChapter(slug, {
      title: body.title?.trim() || "新章节",
      content: body.content ?? "",
    });
    sendJson(res, 201, { chapter, detail: store.getBookDetail(slug) });
    return true;
  }

  const chSaveMatch = pathname.match(/^\/api\/books\/([^/]+)\/chapters\/([^/]+)$/);
  if (method === "PUT" && chSaveMatch?.[1] && chSaveMatch[2]) {
    const slug = decodeURIComponent(chSaveMatch[1]);
    const chapterId = decodeURIComponent(chSaveMatch[2]);
    const body = await readJsonBody<{
      title?: string;
      content: string;
      expectedRev?: number;
      source?: "manual" | "autosave" | "ai_apply";
    }>(req);
    const result = store.saveChapter(slug, chapterId, body);
    sendJson(res, 200, { ...result, detail: store.getBookDetail(slug) });
    return true;
  }

  // M2 本章导演台: upsert plan — chapter （章纲） or volume/arc （卷纲/弧纲 = 大纲分卷）
  const planSaveMatch = pathname.match(/^\/api\/books\/([^/]+)\/plans$/);
  if (method === "POST" && planSaveMatch?.[1]) {
    const slug = decodeURIComponent(planSaveMatch[1]);
    const body = await readJsonBody<{
      scope?: "volume" | "arc" | "chapter";
      refKey?: string;
      volumeNo?: number | null;
      chapterNo?: number | null;
      title: string;
      goal?: string;
      conflict?: string;
      turn?: string;
      hook?: string;
      beats?: string[];
      status?: "idea" | "active" | "diverged" | "done" | "dropped";
    }>(req);
    const scope = body.scope ?? "chapter";
    const volumeNo = body.volumeNo ?? 1;
    const chapterNo = scope === "chapter" ? (body.chapterNo ?? 1) : null;
    const refKey =
      body.refKey?.trim() ||
      (scope === "chapter"
        ? `ch-${chapterNo}`
        : scope === "volume"
          ? `vol-${volumeNo}`
          : `arc-${volumeNo}`);
    const plan = store.upsertPlan(slug, {
      scope,
      refKey,
      volumeNo,
      chapterNo,
      title:
        body.title?.trim() ||
        (scope === "chapter" ? `第${chapterNo}章` : scope === "volume" ? `第${volumeNo}卷` : `弧线 ${volumeNo}`),
      goal: body.goal ?? "",
      conflict: body.conflict ?? "",
      turn: body.turn ?? "",
      hook: body.hook ?? "",
      beats: Array.isArray(body.beats) ? body.beats.filter((b) => b.trim()) : [],
      status: body.status ?? "active",
    });
    sendJson(res, 200, { plan, detail: store.getBookDetail(slug) });
    return true;
  }

  // M2 本章导演台: upsert story contract （核心契约 = 大纲总纲：卖点/承诺/主角/对手/规则/长线演变）
  const contractSaveMatch = pathname.match(/^\/api\/books\/([^/]+)\/contract$/);
  if (method === "PUT" && contractSaveMatch?.[1]) {
    const slug = decodeURIComponent(contractSaveMatch[1]);
    const body = await readJsonBody<{
      hook?: string;
      readerPromise?: string;
      immediatePayoff?: string;
      protagonistDesire?: string;
      protagonistFlaw?: string;
      antagonist?: string;
      coreRules?: string[];
      arcChange?: string;
      taboos?: string[];
    }>(req);
    const contract = store.upsertContract(slug, {
      hook: body.hook ?? "",
      readerPromise: body.readerPromise ?? "",
      immediatePayoff: body.immediatePayoff ?? "",
      protagonistDesire: body.protagonistDesire ?? "",
      protagonistFlaw: body.protagonistFlaw ?? "",
      antagonist: body.antagonist ?? "",
      coreRules: Array.isArray(body.coreRules) ? body.coreRules.filter((r) => r.trim()) : [],
      arcChange: body.arcChange ?? "",
      taboos: Array.isArray(body.taboos) ? body.taboos.filter((r) => r.trim()) : [],
    });
    sendJson(res, 200, { contract, detail: store.getBookDetail(slug) });
    return true;
  }

  // M2 本章导演台: upsert entity card （人物/地点/物品/规则/势力） — keyed by kind+name
  const entitySaveMatch = pathname.match(/^\/api\/books\/([^/]+)\/entities$/);
  if (method === "POST" && entitySaveMatch?.[1]) {
    const slug = decodeURIComponent(entitySaveMatch[1]);
    const body = await readJsonBody<{
      kind?: "character" | "location" | "item" | "rule" | "faction";
      name?: string;
      aliases?: string[];
      scope?: string;
      canonLevel?: "hard" | "soft" | "fog";
      publicBrief?: string;
      secretNote?: string;
      actingHint?: string;
      status?: "active" | "dead" | "disabled" | "temp";
      firstChapterNo?: number | null;
    }>(req);
    if (!body.name?.trim()) {
      sendJson(res, 400, { error: "实体名称不能为空" });
      return true;
    }
    const entity = store.upsertEntity(slug, {
      kind: body.kind ?? "character",
      name: body.name.trim(),
      aliases: Array.isArray(body.aliases) ? body.aliases.filter((a) => a.trim()) : [],
      scope: body.scope ?? "global",
      canonLevel: body.canonLevel ?? "soft",
      publicBrief: body.publicBrief ?? "",
      secretNote: body.secretNote ?? "",
      actingHint: body.actingHint ?? "",
      status: body.status ?? "active",
      firstChapterNo: body.firstChapterNo ?? null,
    });
    sendJson(res, 200, { entity, detail: store.getBookDetail(slug) });
    return true;
  }

  // M2 本章导演台: resolve pending candidate (accept -> story_events / promises / entities)
  const candResolveMatch = pathname.match(/^\/api\/books\/([^/]+)\/candidates\/([^/]+)\/resolve$/);
  if (method === "POST" && candResolveMatch?.[1] && candResolveMatch[2]) {
    const slug = decodeURIComponent(candResolveMatch[1]);
    const candidateId = decodeURIComponent(candResolveMatch[2]);
    const body = await readJsonBody<{
      decision: "accepted" | "rejected";
      reason?: string;
    }>(req);
    const resolved = store.resolveCandidate(slug, candidateId, body.decision, body.reason ?? "");
    sendJson(res, 200, {
      ...resolved,
      detail: store.getBookDetail(slug),
      books: store.listBooks(),
    });
    return true;
  }

  // M2 本章导演台: 6 opening-hook archetype tasters (strip boring admin flow, focus on human interest!)
  if (method === "POST" && pathname === "/api/director/openings") {
    const body = await readJsonBody<{ slug: string; extraHint?: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "spark") ?? getProviderForRole(models, "draft");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await suggestOpeningHooks(store, provider, body.slug, body.extraHint ?? "");
    sendJson(res, 200, result);
    return true;
  }

  // M2 本章导演台: 3-way chapter directions
  if (method === "POST" && pathname === "/api/director/directions") {
    const body = await readJsonBody<{
      slug: string;
      chapterNo: number;
      authorHint?: string;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await suggestChapterDirections(
      store,
      provider,
      body.slug,
      body.chapterNo,
      body.authorHint ?? "",
    );
    sendJson(res, 200, result);
    return true;
  }

  // M2 本章导演台: 3-stage de-anchored chapter draft (skeleton -> dry beats -> fresh human voice)
  if (method === "POST" && pathname === "/api/director/draft") {
    const body = await readJsonBody<{
      slug: string;
      chapterId: string;
      planOverride?: {
        title?: string;
        goal?: string;
        conflict?: string;
        turn?: string;
        hook?: string;
        beats?: string[];
      };
      authorNote?: string;
      skipPolish?: boolean;
      voice?: "street_dry" | "plain_spoken" | "crisp_fast";
      styleSample?: string;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await draftChapterTwoPass(store, provider, body.slug, body.chapterId, {
      ...(body.planOverride ? { planOverride: body.planOverride } : {}),
      ...(body.authorNote ? { authorNote: body.authorNote } : {}),
      ...(body.skipPolish !== undefined ? { skipPolish: body.skipPolish } : {}),
      ...(body.voice ? { voice: body.voice } : {}),
      ...(body.styleSample ? { styleSample: body.styleSample } : {}),
    });
    sendJson(res, 200, {
      ...result,
      detail: store.getBookDetail(body.slug),
      books: store.listBooks(),
    });
    return true;
  }

  // M2 本章导演台: pre-publish fact/math/realism cold audit
  if (method === "POST" && pathname === "/api/director/audit") {
    const body = await readJsonBody<{ slug: string; chapterId: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "critic") ?? getProviderForRole(models, "ledger") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const audit = await auditChapterFacts(store, provider, body.slug, body.chapterId);
    sendJson(res, 200, { audit });
    return true;
  }

  // M2 本章导演台: blind-read simulator (strictly ignores outline/contract, diagnoses opening hook!)
  if (method === "POST" && pathname === "/api/director/blind-read") {
    const body = await readJsonBody<{ slug: string; chapterId: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "critic") ?? getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const report = await blindReadChapter(store, provider, body.slug, body.chapterId);
    sendJson(res, 200, { report });
    return true;
  }

  // M2 本章导演台: surgically apply selected fact-audit fixes (without regenerating whole chapter!)
  if (method === "POST" && pathname === "/api/director/apply-fixes") {
    const body = await readJsonBody<{
      slug: string;
      chapterId: string;
      issues: Array<{
        kind: "entity_split" | "time_math" | "money_math" | "realism_break" | "dialogue_repeat";
        severity: "high" | "medium" | "low";
        quote: string;
        problem: string;
        fixHint: string;
      }>;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "draft") ?? getProviderForRole(models, "critic") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await applyChapterFixes(store, provider, body.slug, body.chapterId, body.issues ?? []);
    sendJson(res, 200, {
      ...result,
      detail: store.getBookDetail(body.slug),
      books: store.listBooks(),
    });
    return true;
  }

  // M2 本章导演台: selection-only rewrite
  if (method === "POST" && pathname === "/api/director/rewrite") {
    const body = await readJsonBody<{
      slug: string;
      chapterNo: number;
      beforeContext: string;
      selectedText: string;
      afterContext: string;
      note: string;
    }>(req);
    if (!body.selectedText?.trim()) {
      sendJson(res, 400, { error: "请先在正文里选中要修改的片段" });
      return true;
    }
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await rewriteSelection(store, provider, body.slug, body);
    sendJson(res, 200, { ...result, taste: store.readTaste() });
    return true;
  }

  // M2 本章导演台: end-of-chapter silent bookkeeping (3-line summary + <=3 candidates)
  if (method === "POST" && pathname === "/api/director/bookkeep") {
    const body = await readJsonBody<{ slug: string; chapterId: string }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "ledger") ?? getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await extractChapterBookkeeping(store, provider, body.slug, body.chapterId);
    sendJson(res, 200, {
      ...result,
      detail: store.getBookDetail(body.slug),
      books: store.listBooks(),
    });
    return true;
  }

  // M2 本章导演台: humanize chapter voice (break uniform AI rhythm + optional author style sample)
  if (method === "POST" && pathname === "/api/director/humanize") {
    const body = await readJsonBody<{
      slug: string;
      chapterId: string;
      voice?: "street_dry" | "plain_spoken" | "crisp_fast";
      mode?: "rebeat" | "rewrite";
      styleSample?: string;
      authorNote?: string;
    }>(req);
    const models = loadModelsConfig(store);
    const provider = getProviderForRole(models, "draft") ?? getProviderForRole(models, "spark");
    if (!provider || !isProviderConfigured(provider)) {
      sendJson(res, 400, { error: "请先在「模型设置」中配置并启用模型 API Key" });
      return true;
    }
    const result = await humanizeChapter(store, provider, body.slug, body.chapterId, {
      ...(body.voice ? { voice: body.voice } : {}),
      ...(body.mode ? { mode: body.mode } : {}),
      ...(body.styleSample ? { styleSample: body.styleSample } : {}),
      ...(body.authorNote ? { authorNote: body.authorNote } : {}),
    });
    sendJson(res, 200, {
      ...result,
      detail: store.getBookDetail(body.slug),
      books: store.listBooks(),
    });
    return true;
  }

  const exportMatch = pathname.match(/^\/api\/books\/([^/]+)\/export$/);
  if (method === "POST" && exportMatch?.[1]) {
    const slug = decodeURIComponent(exportMatch[1]);
    const exported = store.exportBookMarkdown(slug);
    sendJson(res, 200, exported);
    return true;
  }

  sendJson(res, 404, { error: `未知接口：${method} ${pathname}` });
  return true;
}

const server = createServer(async (req, res) => {
  if (!isHostAllowed(req.headers.host)) {
    sendJson(res, 400, {
      error: `Host 不在允许列表中：${req.headers.host ?? "(empty)"}`,
    });
    return;
  }
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
  const method = req.method ?? "GET";

  try {
    const handled = await handleApi(method, url.pathname, req, res);
    if (!handled) {
      serveStatic(url.pathname, res);
    }
  } catch (err) {
    // Business-state conflicts (stale revision, already-decided candidate) are
    // client errors the author can act on, not server faults: report 409 and
    // keep the stack out of the server log.
    if (err instanceof StateConflictError) {
      sendJson(res, 409, { error: err.message, code: err.code });
      return;
    }
    // 作者输入问题 → 400；模型输出不合格 → 502（可重试，不是服务器故障）。
    if (err instanceof InputError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    if (err instanceof ModelOutputError) {
      console.error(`[${method} ${url.pathname}] model-output: ${err.message}`);
      sendJson(res, 502, { error: err.message });
      return;
    }
    console.error(`[${method} ${url.pathname}]`, err);
    sendJson(res, 500, {
      error: (err as Error)?.message || "服务器内部错误",
    });
  }
});

server.listen(port, bindHost, () => {
  console.log(`NovelOS v2 Workbench running at http://${bindHost}:${port}`);
  console.log(`Library dir: ${store.rootDir}`);
  if (cfg.allowHosts.length > 0) {
    console.log(`Allowed extra hosts: ${cfg.allowHosts.join(", ")}`);
  }
});

process.on("SIGTERM", () => {
  store.closeAll();
  server.close(() => process.exit(0));
});
process.on("SIGINT", () => {
  store.closeAll();
  server.close(() => process.exit(0));
});
