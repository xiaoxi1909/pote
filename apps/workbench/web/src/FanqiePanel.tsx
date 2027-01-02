import { useEffect, useRef, useState } from "react";
import { api } from "./types";

interface FqBook {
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
  genre: string;
  tags: string[];
  categoryV2?: string;
  heat: string;
  heatValue: number | null;
  chapterCount: number;
  pageUrl: string;
  fontUnmapped: boolean;
}
interface FqBoard {
  id: string;
  name: string;
  source: string;
  items: FqBook[];
  hasMore: boolean;
  nextOffset: number;
  fontUnmapped: boolean;
}
interface FqChapter {
  itemId: string;
  title: string;
  volumeName: string;
  order: number;
  wordCount: number;
  needPay: boolean;
  firstPassTime: number;
}
interface FqDetail extends FqBook {
  status: string;
  categoryV2: string;
  lastChapterId: string;
  lastChapterTitle: string;
  lastPublishTime: string;
  chapters: FqChapter[];
}
interface FqComment {
  id: string;
  text: string;
  author: string;
  likes: number;
  replyCount: number;
  paraQuote: string;
  paraIndex: number;
  createdAt: string;
  isAuthor: boolean;
}
interface FqCommentPage {
  items: FqComment[];
  total: number;
  hasMore: boolean;
  cursor: string;
  paraQuote: string;
  score: string;
}
interface FqSummary {
  bookId: string;
  itemId: string;
  counts: Record<string, number>;
  authorParas: number[];
  titleCount: number;
  totalCount: number;
}
interface FqSpecField {
  field: string;
  source: string;
  downstreamUse: string;
}
interface FqSnapshotKind {
  label: string;
  count: number;
  recent: unknown[];
}
interface FqSnapshots {
  dir: string;
  kinds: Record<string, FqSnapshotKind>;
}

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
  return String(n);
}
function fmtTime(raw: string): string {
  if (!raw) return "—";
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 0) {
    const d = new Date(asNum > 1e12 ? asNum : asNum * 1000);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString("zh-CN", { hour12: false });
  }
  return raw;
}

export function FanqiePanel() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>("");
  const [boards, setBoards] = useState<FqBoard[]>([]);
  const [detail, setDetail] = useState<FqDetail | null>(null);
  const [dirChapters, setDirChapters] = useState<FqChapter[]>([]);
  const [comments, setComments] = useState<FqCommentPage | null>(null);
  const [summary, setSummary] = useState<FqSummary | null>(null);
  const [spec, setSpec] = useState<FqSpecField[]>([]);
  const [snapshots, setSnapshots] = useState<FqSnapshots | null>(null);
  const [searchQ, setSearchQ] = useState("");
  const [itemId, setItemId] = useState("");
  const [paraIndex, setParaIndex] = useState("0");
  const [appSummary, setAppSummary] = useState<FqBook | null>(null);
  const [packSummaries, setPackSummaries] = useState<FqSummary[]>([]);
  const [enrichInfo, setEnrichInfo] = useState<{ boardId: string; done: number; total: number } | null>(null);
  const cancelRef = useRef(false);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  const loadSnapshots = () =>
    run("snapshots", async () => {
      setSnapshots(await api<FqSnapshots>("/api/fanqie/snapshots?limit=5"));
    });

  useEffect(() => {
    void (async () => {
      try {
        const s = await api<{ fields: FqSpecField[] }>("/api/fanqie/spec");
        setSpec(s.fields ?? []);
      } catch {
        /* spec is decorative */
      }
      try {
        const snap = await api<FqSnapshots>("/api/fanqie/snapshots?limit=5");
        setSnapshots(snap);
      } catch {
        /* snapshots panel will show empty state */
      }
    })();
  }, []);

  const loadBoards = () =>
    run("boards", async () => {
      const r = await api<{ boards: FqBoard[] }>("/api/fanqie/boards");
      setBoards(r.boards ?? []);
      await loadSnapshotsQuiet();
    });
  const loadRecommend = () =>
    run("recommend", async () => {
      const b = await api<FqBoard>("/api/fanqie/recommend?limit=20&offset=0");
      setBoards([b]);
      await loadSnapshotsQuiet();
    });
  const loadTopBooks = () =>
    run("top-books", async () => {
      const b = await api<FqBoard>("/api/fanqie/top-books?limit=20&offset=0");
      setBoards([b]);
      await loadSnapshotsQuiet();
    });
  const loadPublications = () =>
    run("publications", async () => {
      const b = await api<FqBoard>("/api/fanqie/publications?pageIndex=0&pageCount=20");
      setBoards([b]);
      await loadSnapshotsQuiet();
    });
  const doSearch = () =>
    run("search", async () => {
      const q = searchQ.trim();
      if (!q) throw new Error("先输入搜索关键词");
      const r = await api<{ items: FqBook[] }>("/api/fanqie/search?q=" + encodeURIComponent(q) + "&offset=0&count=20");
      setBoards([{
        id: "search:" + q,
        name: "搜索：" + q,
        source: "web-search",
        items: r.items ?? [],
        hasMore: false,
        nextOffset: (r.items ?? []).length,
        fontUnmapped: (r.items ?? []).some((x) => x.fontUnmapped),
      }]);
      await loadSnapshotsQuiet();
    });

  async function loadSnapshotsQuiet() {
    try {
      setSnapshots(await api<FqSnapshots>("/api/fanqie/snapshots?limit=5"));
    } catch {
      /* ignore */
    }
  }

  const loadDetail = (bookId: string) =>
    run("detail", async () => {
      const d = await api<FqDetail>("/api/fanqie/book/" + encodeURIComponent(bookId) + "/detail");
      setDetail(d);
      setDirChapters([]);
      setAppSummary(null);
      setPackSummaries([]);
      setComments(null);
      setSummary(null);
      if (d.chapters?.[0]?.itemId) setItemId(d.chapters[0].itemId);
    });

  const loadDirectory = () => {
    if (!detail) return;
    run("directory", async () => {
      const r = await api<{ chapters: FqChapter[]; summary: FqBook | null }>("/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/directory");
      setDirChapters(r.chapters ?? []);
      setAppSummary(r.summary ?? null);
      if (r.chapters?.[0]?.itemId) setItemId(r.chapters[0].itemId);
      await loadSnapshotsQuiet();
    });
  };

  const loadBookComments = () => {
    if (!detail) return;
    run("comments", async () => {
      const p = await api<FqCommentPage>("/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/comments?sort=hot");
      setComments(p);
      await loadSnapshotsQuiet();
    });
  };

  const loadSummary = () => {
    if (!detail || !itemId.trim()) return;
    run("summary", async () => {
      const s = await api<FqSummary>(
        "/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/paragraph-counts?itemId=" + encodeURIComponent(itemId.trim()),
      );
      setSummary(s);
      await loadSnapshotsQuiet();
    });
  };

  const loadChapterComments = () => {
    if (!detail || !itemId.trim()) return;
    run("chapter-comments", async () => {
      const pi = Number(paraIndex);
      let url =
        "/api/fanqie/book/" + encodeURIComponent(detail.bookId) +
        "/chapter-comments?itemId=" + encodeURIComponent(itemId.trim()) + "&sort=hot";
      if (Number.isFinite(pi)) url += "&paraIndex=" + String(pi);
      const p = await api<FqCommentPage>(url);
      setComments(p);
      await loadSnapshotsQuiet();
    });
  };

  const loadDeepPack = async () => {
    if (!detail) return;
    await run("deep-pack", async () => {
      const dir = await api<{ chapters: FqChapter[]; summary: FqBook | null }>("/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/directory");
      setDirChapters(dir.chapters ?? []);
      setAppSummary(dir.summary ?? null);
      if (dir.chapters?.[0]?.itemId) setItemId(dir.chapters[0].itemId);
      const bc = await api<FqCommentPage>("/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/comments?sort=hot");
      setComments(bc);
      const fromDir = (dir.chapters ?? []).slice(0, 3).map((c) => c.itemId).filter(Boolean);
      const targets = fromDir.length ? fromDir : (detail.chapters ?? []).slice(0, 3).map((c) => c.itemId);
      const packs: FqSummary[] = [];
      for (const iid of targets) {
        try {
          packs.push(await api<FqSummary>("/api/fanqie/book/" + encodeURIComponent(detail.bookId) + "/paragraph-counts?itemId=" + encodeURIComponent(iid)));
        } catch {
          /* per-chapter failures are non-fatal */
        }
      }
      setPackSummaries(packs);
      await loadSnapshotsQuiet();
    });
  };

  const enrichBoard = async (board: FqBoard) => {
    cancelRef.current = false;
    setEnrichInfo({ boardId: board.id, done: 0, total: board.items.length });
    setError("");
    const merged = new Map<string, FqBook>(board.items.map((i) => [i.bookId, i]));
    const mergeBook = (d: FqBook | FqDetail) => {
      const prev = merged.get(d.bookId);
      const next: FqBook = prev
        ? {
            ...prev,
            score: d.score || prev.score,
            wordCount: d.wordCount || prev.wordCount,
            readCount: d.readCount ?? prev.readCount,
            readCountRaw: d.readCountRaw || prev.readCountRaw,
            chapterCount: d.chapterCount || prev.chapterCount,
            heat: d.heat || prev.heat,
            heatValue: d.heatValue ?? prev.heatValue,
            tags: d.tags?.length ? d.tags : prev.tags,
            abstract: d.abstract || prev.abstract,
            categoryV2: ("categoryV2" in d && d.categoryV2) || prev.categoryV2,
            genre: d.genre || prev.genre,
            shelfCount: d.shelfCount || prev.shelfCount,
          }
        : (d as FqBook);
      merged.set(d.bookId, next);
      setBoards((prevBoards) =>
        prevBoards.map((bd) =>
          bd.id !== board.id ? bd : { ...bd, items: bd.items.map((x) => (x.bookId === d.bookId ? next : x)) },
        ),
      );
    };
    try {
      // Phase 1: signed multi-detail batch — the reliable score source.
      try {
        const r = await api<{ books: FqBook[] }>("/api/fanqie/multi-detail", {
          method: "POST",
          body: JSON.stringify({ bookIds: board.items.map((i) => i.bookId) }),
        });
        for (const b of r.books ?? []) mergeBook(b);
      } catch {
        /* fall through to the SSR detail phase */
      }
      const filled = board.items.filter((i) => merged.get(i.bookId)?.score || merged.get(i.bookId)?.wordCount).length;
      setEnrichInfo({ boardId: board.id, done: filled, total: board.items.length });
      // Phase 2: SSR detail pages for books still missing score/word count.
      let idx = 0;
      for (const it of board.items) {
        if (cancelRef.current) break;
        idx++;
        const cur = merged.get(it.bookId);
        if (cur?.score && cur?.wordCount) continue;
        try {
          const d = await api<FqDetail>("/api/fanqie/book/" + encodeURIComponent(it.bookId) + "/detail");
          mergeBook(d);
        } catch {
          /* skip this book */
        }
        setEnrichInfo({ boardId: board.id, done: idx, total: board.items.length });
      }
    } finally {
      setEnrichInfo(null);
      void loadSnapshotsQuiet();
    }
  };

  const shownChapters = dirChapters.length > 0 ? dirChapters : detail?.chapters ?? [];
  const shownChaptersLabel = dirChapters.length > 0 ? "App 目录" : "详情页章节表（SSR）";
  const detailTagChips = detail
    ? [...new Set([detail.category, ...(detail.categoryV2 ? detail.categoryV2.split("/") : []), ...(detail.tags ?? [])])].filter(Boolean)
    : [];

  const topParas = summary
    ? Object.entries(summary.counts).sort((a, b) => b[1] - a[1]).slice(0, 10)
    : [];

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="hero-intro">
        <h1>番茄数据（榜单 / 详情 / 评论证据）</h1>
        <p>
          所有获取都会<strong>追加落盘到服务端的快照库</strong>（JSONL），后续选材直接读快照、不重复抓取。
          若按钮报错 <code>fetch failed</code>，多半是<strong>当前运行机器连不上番茄域名</strong>——请在本地机器上运行工作台再取。
        </p>
      </div>

      {error && (
        <div className="panel" style={{ borderColor: "var(--danger, #c0392b)", padding: 12 }}>
          <strong>获取失败：</strong> {error}
        </div>
      )}

      <section className="panel">
        <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <strong>榜单与搜索（网页通道，无签名）</strong>
          <span className="muted-note">{busy ? `正在获取：${busy}…` : ""}</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void loadBoards()}>总榜 / 阅读榜 / 新书榜</button>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => void loadRecommend()}>推荐榜</button>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => void loadTopBooks()}>热门榜</button>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => void loadPublications()}>出版书单</button>
          <input
            className="input"
            style={{ width: 220 }}
            placeholder="搜索书名 / 作者关键词"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void doSearch(); }}
          />
          <button className="btn btn-sm" disabled={!!busy} onClick={() => void doSearch()}>搜索</button>
        </div>
        <p className="muted-note" style={{ marginTop: 8 }}>
          点书名看详情；详情里可拉 App 目录（签名通道）、书评、段评计数与段落评论高赞原话。
        </p>
      </section>

      {boards.map((board) => (
        <section key={board.id} className="panel">
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <strong>{board.name}</strong>
            <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="muted-note">
                来源 {board.source} · {board.items.length} 本
                {board.fontUnmapped ? " · ⚠ 有书名未解码（字体映射外，原文保留）" : ""}
              </span>
              {enrichInfo?.boardId === board.id ? (
                <>
                  <span className="muted-note">补齐中 {enrichInfo.done}/{enrichInfo.total}…</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => { cancelRef.current = true; }}>停止</button>
                </>
              ) : (
                <button className="btn btn-sm" disabled={!!busy} title="榜单接口本身没有评分/字数，逐本拉详情页补齐（每本都会落盘详情快照）" onClick={() => void enrichBoard(board)}>
                  补齐评分/字数
                </button>
              )}
            </span>
          </div>
          {board.items.length === 0 ? (
            <p className="muted-note" style={{ marginTop: 8 }}>这个榜单没有返回条目。</p>
          ) : (
            <div style={{ marginTop: 8 }}>
              {board.items.map((b, i) => (
                <div
                  key={b.bookId + ":" + i}
                  className="row-between"
                  style={{ gap: 10, padding: "6px 0", borderBottom: "1px solid var(--border, #ddd)", alignItems: "baseline" }}
                >
                  <span style={{ minWidth: 28, textAlign: "right" }}>{i + 1}</span>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ textAlign: "left", fontWeight: 600 }}
                    onClick={() => void loadDetail(b.bookId)}
                    title={"book_id=" + b.bookId}
                  >
                    {b.title || "(无标题)"}
                  </button>
                  <span className="muted-note" style={{ flex: 1 }}>{b.author}</span>
                  <span className="muted-note">{b.categoryV2 || b.category}</span>
                  {!b.categoryV2 && b.tags?.length ? <span className="muted-note">{b.tags.slice(0, 2).join("/")}</span> : null}
                  {b.chapterCount ? <span className="muted-note">{fmtNum(b.chapterCount)}章</span> : null}
                  <span className="muted-note">评分 {b.score || "—"}</span>
                  {b.heat ? <span className="muted-note">热度 {b.heat}</span> : null}
                  <span className="muted-note">在读 {fmtNum(b.readCount ?? null)}</span>
                  <span className="muted-note">{b.wordCount ? fmtNum(b.wordCount) + "字" : "字数见详情"}</span>
                  <span className="muted-note">{b.creationStatus === "0" ? "连载" : b.creationStatus === "1" ? "完结" : b.creationStatus || "—"}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}

      {detail && (
        <section className="panel" style={{ borderColor: "var(--accent)" }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <strong style={{ fontSize: 17 }}>《{detail.title}》</strong>
            <span className="muted-note">
              {detail.author} · {detail.categoryV2 || detail.category} · 评分 {detail.score || "—"} · 在读 {fmtNum(detail.readCount ?? null)} · {fmtNum(detail.wordCount)}字 · {detail.chapterCount}章
            </span>
          </div>
          <p style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{detail.abstract || "（无简介）"}</p>
          <p className="muted-note" style={{ marginTop: 6 }}>
            book_id={detail.bookId} · 最新章《{detail.lastChapterTitle || "—"}》 · 更新 {fmtTime(detail.lastPublishTime)}
            {detail.pageUrl ? <> · <a href={detail.pageUrl} target="_blank" rel="noreferrer">番茄原页</a></> : null}
          </p>
          {detailTagChips.length > 0 && (
            <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
              {detailTagChips.map((t) => (
                <span key={t} className="badge">{t}</span>
              ))}
            </div>
          )}
          {appSummary && (
            <div className="panel" style={{ marginTop: 10, padding: 10 }}>
              <strong>App 目录 book_info（签名通道全字段）</strong>
              <p className="muted-note" style={{ marginTop: 4 }}>
                评分 {appSummary.score || "—"} · 在读 {fmtNum(appSummary.readCount ?? null)} · 书架 {appSummary.shelfCount || "—"} · {fmtNum(appSummary.wordCount)}字 · {appSummary.chapterCount}章
                {appSummary.heat ? ` · 热度 ${appSummary.heat}` : ""}
              </p>
              {appSummary.tags.length > 0 && <p className="muted-note" style={{ marginTop: 2 }}>标签：{appSummary.tags.join(" / ")}</p>}
              {appSummary.abstract && appSummary.abstract !== detail.abstract && <p style={{ marginTop: 4 }}>{appSummary.abstract}</p>}
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10, alignItems: "center" }}>
            <button className="btn btn-sm" disabled={!!busy} onClick={loadDirectory}>App 目录（签名）</button>
            <button className="btn btn-sm" disabled={!!busy} onClick={loadBookComments}>热门书评</button>
            <button className="btn btn-primary btn-sm" disabled={!!busy} title="一次拉齐：App目录（含 book_info 全字段）+ 热门书评 + 前3章段评计数热力图，全部落盘" onClick={() => void loadDeepPack()}>
              一键深读包
            </button>
            <input className="input" style={{ width: 240 }} placeholder="item_id（章节ID）" value={itemId} onChange={(e) => setItemId(e.target.value)} />
            <button className="btn btn-sm" disabled={!!busy} onClick={loadSummary}>段评计数</button>
            <input className="input" style={{ width: 110 }} placeholder="段落序号 para" value={paraIndex} onChange={(e) => setParaIndex(e.target.value)} title="段落序号：正文段落从 0 起；10000=章题下评论" />
            <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={loadChapterComments}>段评/章评高赞</button>
          </div>

          {summary && (
            <div style={{ marginTop: 12 }}>
              <strong>段评分布</strong>
              <span className="muted-note"> 总计 {summary.totalCount} 条 · 章题 {summary.titleCount} 条 · 段数 {Object.keys(summary.counts).length}</span>
              <p className="muted-note" style={{ marginTop: 4 }}>
                评论最密的段落：{topParas.map(([k, v]) => `#${k}(${v})`).join("  ") || "—"}（把序号填进上面的段落框即可看高赞原话）
              </p>
              {summary.authorParas?.length ? (
                <p className="muted-note" style={{ marginTop: 2 }}>
                  作者下场段落：#{summary.authorParas.join(" #")}（作者本人在这些段落发过评论，引用原话时注意剔除）
                </p>
              ) : null}
            </div>
          )}

          {packSummaries.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <strong>深读包 · 前几章段评热力</strong>
              {packSummaries.map((ps) => {
                const top = Object.entries(ps.counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
                return (
                  <p key={ps.itemId} className="muted-note" style={{ marginTop: 4 }}>
                    章 …{ps.itemId.slice(-6)}：共 {ps.totalCount} 条 · 章题 {ps.titleCount} · 最密段 {top.map(([k, v]) => `#${k}(${v})`).join(" ") || "—"}
                  </p>
                );
              })}
            </div>
          )}

          {shownChapters.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <strong>{shownChaptersLabel}（前 200 章，共 {shownChapters.length} 章，点击填入 item_id）</strong>
              <div style={{ marginTop: 6, maxHeight: 320, overflowY: "auto" }}>
                {shownChapters.slice(0, 200).map((c) => (
                  <div key={c.itemId} className="row-between" style={{ gap: 8, padding: "3px 0", borderBottom: "1px solid var(--border, #eee)" }}>
                    <span className="muted-note" style={{ minWidth: 44 }}>{c.order}</span>
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ textAlign: "left", flex: 1 }}
                      title={"item_id=" + c.itemId}
                      onClick={() => setItemId(c.itemId)}
                    >
                      {c.title || "(无标题)"}
                    </button>
                    {c.wordCount ? <span className="muted-note">{fmtNum(c.wordCount)}字</span> : null}
                    <span className="muted-note">{c.volumeName}</span>
                    <span className="muted-note">{c.needPay ? "付费" : "免费"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {comments && (
            <div style={{ marginTop: 12 }}>
              <strong>评论（共 {comments.total} 条{comments.score ? ` · 书页评分 ${comments.score}` : ""}）</strong>
              {comments.paraQuote && <p className="muted-note" style={{ marginTop: 4 }}>段落原文：{comments.paraQuote}</p>}
              {comments.items.length === 0 ? (
                <p className="muted-note" style={{ marginTop: 6 }}>暂无评论条目。</p>
              ) : (
                <div style={{ marginTop: 6 }}>
                  {comments.items.map((c) => (
                    <div key={c.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--border, #eee)" }}>
                      <div className="row-between" style={{ gap: 8 }}>
                        <span>
                          <strong>{c.author}</strong>
                          {c.isAuthor ? <span className="badge">作者本人</span> : null}
                        </span>
                        <span className="muted-note">👍 {c.likes} · 回复 {c.replyCount} · {fmtTime(c.createdAt)}</span>
                      </div>
                      <p style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{c.text}</p>
                      {c.paraQuote && <p className="muted-note" style={{ marginTop: 2 }}>引用段落：{c.paraQuote}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="panel">
        <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <strong>已落盘快照（本地库）</strong>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => void loadSnapshots()}>刷新</button>
        </div>
        {snapshots ? (
          <>
            <p className="muted-note" style={{ marginTop: 6 }}>目录：<code>{snapshots.dir}</code></p>
            {Object.entries(snapshots.kinds).map(([kind, v]) => (
              <div key={kind} style={{ marginTop: 10 }}>
                <strong>{v.label}</strong>
                <span className="muted-note"> · {v.count} 条已落盘</span>
                {v.count === 0 ? (
                  <p className="muted-note">尚无记录——点上面任意获取按钮就会追加写入。</p>
                ) : (
                  <div style={{ marginTop: 4 }}>
                    {v.recent.map((row, i) => (
                      <div
                        key={i}
                        className="muted-note"
                        style={{
                          padding: "6px 8px",
                          border: "1px solid var(--border, #eee)",
                          borderRadius: 6,
                          marginBottom: 6,
                          wordBreak: "break-all",
                          whiteSpace: "pre-wrap",
                        }}
                      >
                        {JSON.stringify(row).slice(0, 500)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </>
        ) : (
          <p className="muted-note" style={{ marginTop: 6 }}>快照读取中…</p>
        )}
      </section>

      {spec.length > 0 && (
        <section className="panel">
          <strong>数据字段口径（这批数据的用途）</strong>
          <div style={{ marginTop: 8 }}>
            {spec.map((f) => (
              <div key={f.field} className="row-between" style={{ gap: 8, padding: "4px 0", borderBottom: "1px solid var(--border, #eee)", alignItems: "baseline" }}>
                <code style={{ minWidth: 180 }}>{f.field}</code>
                <span className="muted-note" style={{ minWidth: 170 }}>{f.source}</span>
                <span style={{ flex: 1 }}>{f.downstreamUse}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
