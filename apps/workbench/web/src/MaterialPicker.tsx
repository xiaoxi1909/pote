import { useCallback, useEffect, useState } from "react";
import { api } from "./types";
import { MaterialReviewPanel } from "./MaterialReviewPanel";

// 灵感页的素材选择器：只能勾选「已通过」的素材，勾选结果随野火种盲盒一起发送。
// 搜索得到的新素材先进入待审，需要到「设置 → 素材审核」里通过。

interface MaterialStructure {
  payer: string;
  gain: string;
  constraint: string;
  cost: string;
  desire: string;
  resistance: string;
  quotes: string[];
}

interface Material {
  id: string;
  title: string;
  url: string;
  snippet: string;
  sourceType: string;
  status: "pending" | "approved" | "rejected";
  /** 深读后抽出的结构；未深读不存在。 */
  structure?: MaterialStructure;
  fetchedAt?: string;
  relevance?: number | null;
  query?: string;
  extractionSource?: "heuristic" | "model";
}

interface GapCardPreview {
  id: string;
  label: string;
  desire: string;
  underlyingDesire?: string;
  resistance: string;
  strength: number;
  evidence: Array<{ quote: string; url: string; date: string }>;
}

interface Props {
  directMode: boolean;
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  onNotify: (text: string, kind?: "info" | "error") => void;
  /** 自动检索上下文：页面已选赛道/口味/情绪偏好，自动生成检索词，用户无需手打。 */
  autoContext?: {
    genres?: string[];
    moodHint?: string;
    emotionKeys?: string[];
    brainholeModes?: string[];
  };
}

const GENRE_OPTIONS = [
  "都市脑洞",
  "都市高武",
  "玄幻脑洞",
  "仙侠修真",
  "悬疑灵异",
  "科幻末世",
  "历史架空",
  "轻喜剧日常",
] as const;

export function MaterialPicker({ directMode, selectedIds, onChange, onNotify, autoContext }: Props) {
  // 题材选择就放在素材区头部（不再要跑去盲盒区找）；默认同步页面赛道勾选，本地区改后不再被覆盖。
  const contextGenresKey = (autoContext?.genres ?? []).join("、");
  const [localGenres, setLocalGenres] = useState<string[]>(() => autoContext?.genres?.length ? [...autoContext.genres] : ["玄幻脑洞"]);
  const [genresTouched, setGenresTouched] = useState(false);
  useEffect(() => {
    if (!genresTouched && contextGenresKey) {
      setLocalGenres(contextGenresKey.split("、").filter(Boolean));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextGenresKey]);
  const toggleLocalGenre = (g: string) => {
    setGenresTouched(true);
    setLocalGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));
  };
  const [approved, setApproved] = useState<Material[]>([]);
  const [pending, setPending] = useState<Material[]>([]);
  const [autoBusy, setAutoBusy] = useState(false);
  const pendingCount = pending.length;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [deepReadingId, setDeepReadingId] = useState<string | null>(null);
  const [gapCards, setGapCards] = useState<GapCardPreview[]>([]);
  const [flashBusyId, setFlashBusyId] = useState<string | null>(null);
  const [showAllPending, setShowAllPending] = useState(false);
  const [flashesByCard, setFlashesByCard] = useState<Record<string, Array<{ flash: string; node?: string; kind?: string; rule: string; limit?: string; engine?: string; exit?: string; reskin?: string; mechanism?: string; cost?: string; derivation: string; similarityRisk: boolean; sustainabilityRisk?: boolean; mechanismRisk?: boolean; nodeRisk?: boolean; kindRisk?: boolean; limitRisk?: boolean; dispenserRisk?: boolean; tooLong?: boolean }>>>({});
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, p, g] = await Promise.all([
        api<{ items: Material[] }>("/api/materials?status=approved"),
        api<{ items: Material[] }>("/api/materials?status=pending"),
        api<{ cards: GapCardPreview[] }>("/api/materials/gaps").catch(() => ({ cards: [] as GapCardPreview[] })),
      ]);
      setGapCards(g.cards);
      setApproved(a.items);
      setPending(p.items);
      // 去掉已经不再通过的旧勾选
      const valid = new Set(a.items.map((x) => x.id));
      const kept = selectedIds.filter((id) => valid.has(id));
      if (kept.length !== selectedIds.length) onChange(kept);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "读取素材失败", "error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!directMode) void load();
  }, [directMode, load]);

  const search = async () => {
    if (!query.trim()) return;
    setBusy(true);
    try {
      const res = await api<{ added: unknown[]; skipped: number; rejected: number }>("/api/materials/search", {
        method: "POST",
        body: JSON.stringify({ query: query.trim(), count: 5 }),
      });
      onNotify(`检索完成：新增 ${res.added.length} 条待审，重复 ${res.skipped}，丢弃 ${res.rejected}`);
      setQuery("");
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "检索失败", "error");
    } finally {
      setBusy(false);
    }
  };

  // 自动检索：按当前赛道+口味生成检索词并批量搜入待审，不用手打关键词。
  const autoSearch = async () => {
    setAutoBusy(true);
    try {
      const res = await api<{ addedCount: number; skipped: number; rejected: number; queries: string[] }>(
        "/api/materials/auto-search",
        {
          method: "POST",
          body: JSON.stringify({ ...(autoContext ?? {}), genres: localGenres, countPerQuery: 5 }),
        },
      );
      onNotify(
        res.addedCount > 0
          ? `自动检索完成：新增 ${res.addedCount} 条待审（${res.queries.length} 个检索词），在下方点「通过」即可使用`
          : `自动检索完成：没有新的素材（重复 ${res.skipped}，丢弃 ${res.rejected}），换换口味或赛道再试`,
      );
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "自动检索失败", "error");
    } finally {
      setAutoBusy(false);
    }
  };

  // 原地审核：待审素材在素材区直接通过/拒绝，不用跑去设置页。
  const review = async (m: Material, status: "approved" | "rejected") => {
    try {
      await api(`/api/materials/${encodeURIComponent(m.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      onNotify(status === "approved" ? `「${m.title}」已通过，勾选后可随盲盒使用` : `「${m.title}」已拒绝`);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "审核失败", "error");
    }
  };

  const rejectAllPending = async () => {
    if (!window.confirm(`拒绝全部 ${pending.length} 条待审素材？拒绝后不会再次入库。`)) return;
    try {
      for (const m of pending) {
        await api(`/api/materials/${encodeURIComponent(m.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "rejected" }),
        });
      }
      onNotify(`已拒绝全部 ${pending.length} 条待审素材`);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "批量拒绝失败", "error");
    }
  };

  // 用一张缺口卡翻转生成闪念：结构是食材，这一步才是灵感（强制换身份与规则载体）。
  const generateFlash = async (cardId: string) => {
    setFlashBusyId(cardId);
    try {
      const res = await api<{ flashes: Array<{ flash: string; node?: string; kind?: string; rule: string; limit?: string; engine?: string; exit?: string; reskin?: string; mechanism?: string; cost?: string; derivation: string; similarityRisk: boolean; sustainabilityRisk?: boolean; mechanismRisk?: boolean; nodeRisk?: boolean; kindRisk?: boolean; limitRisk?: boolean; dispenserRisk?: boolean; tooLong?: boolean }> }>(
        `/api/materials/gaps/${encodeURIComponent(cardId)}/flash`,
        { method: "POST", body: JSON.stringify({ genres: localGenres }) },
      );
      setFlashesByCard((prev) => ({ ...prev, [cardId]: res.flashes }));
      onNotify(`已从缺口卡翻转生成 ${res.flashes.length} 条闪念候选`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "闪念生成失败", "error");
    } finally {
      setFlashBusyId(null);
    }
  };

  const copyFlash = async (f: { flash: string; node?: string; kind?: string; rule: string; limit?: string; engine?: string; exit?: string; reskin?: string; mechanism?: string; cost?: string; derivation: string }) => {
    try {
      await navigator.clipboard.writeText(
        `${f.flash}${f.node ? `\n改写节点：${f.node}` : ""}${f.kind ? `\n不可能类型：${f.kind}` : ""}${f.rule ? `\n规则：${f.rule}` : ""}${f.limit ? `\n半条限制：${f.limit}` : ""}${f.engine ? `\n持续引擎：${f.engine}` : ""}${f.exit ? `\n出口门票：${f.exit}` : ""}${f.reskin ? `\n动作换皮：${f.reskin}` : ""}${f.mechanism ? `\n机制：${f.mechanism}` : ""}${f.cost ? `\n代价曲线：${f.cost}` : ""}${f.derivation ? `\n推导：${f.derivation}` : ""}`,
      );
      onNotify("闪念已复制，可粘贴到盲盒口味框或你的笔记里");
    } catch {
      onNotify("复制失败（浏览器权限限制），请手动选中复制", "error");
    }
  };

  const toggle = (id: string) => {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  };

  // 深读：抓全文抽结构（别人经历 → 谁付出/限制/代价），抽完刷新列表。
  const deepRead = async (m: Material) => {
    setDeepReadingId(m.id);
    try {
      const res = await api<{ item: Material }>(`/api/materials/${encodeURIComponent(m.id)}/deep-read`, {
        method: "POST",
      });
      onNotify(
        res.item.extractionSource === "model"
          ? `「${m.title}」深读完成，结构由模型抽取`
          : `「${m.title}」深读完成，结构为本地启发式粗抽（未配置模型时）`,
      );
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "深读失败", "error");
    } finally {
      setDeepReadingId(null);
    }
  };

  return (
    <section className="seed-panel" style={{ marginTop: 12 }}>
      <div className="row-between" style={{ gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
        <div>
          <strong style={{ fontSize: 14 }}>📚 外部素材（可选）</strong>
          <span style={{ fontSize: 12, color: "var(--ink-faint)", marginLeft: 8 }}>
            已通过 {approved.length} 条，已勾选 {selectedIds.length} 条，待审 {pendingCount} 条
          </span>
        </div>
        <button className="btn btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? "收起" : "展开"}
        </button>
      </div>

      {directMode ? (
        <p style={{ fontSize: 12.5, color: "var(--danger, #b00020)", margin: 0 }}>
          当前为「浏览器直连」模式，素材库需要本地后端。请切换为「本地后端转发」。
        </p>
      ) : (
        open && (
          <>
            <div className="control-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: "var(--ink-soft)", fontWeight: 600 }}>检索题材：</span>
              {GENRE_OPTIONS.map((g) => {
                const active = localGenres.includes(g);
                return (
                  <button
                    key={g}
                    type="button"
                    className="chip"
                    style={active ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)", fontWeight: 600 } : undefined}
                    onClick={() => toggleLocalGenre(g)}
                  >
                    {active ? "✓ " : ""}{g}
                  </button>
                );
              })}
              <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
                {localGenres.length > 0 ? `已选：${localGenres.join(" / ")}（可多选，决定自动检索词）` : "未选题材：只按口味与通用词检索"}
              </span>
            </div>
            <div style={{ marginBottom: 8 }}>
              <button className="btn btn-sm btn-primary" disabled={autoBusy} onClick={() => void autoSearch()}>
                {autoBusy ? "自动检索中…" : "自动找素材（按当前赛道＋口味，不用填词）"}
              </button>
              <span style={{ fontSize: 12, color: "var(--ink-faint)", marginLeft: 8 }}>
                检索词由上方已选赛道与口味自动生成
              </span>
            </div>
            <details style={{ marginBottom: 8 }}>
              <summary style={{ fontSize: 12, cursor: "pointer", color: "var(--ink-faint)" }}>手动指定检索词（高级，可选）</summary>
              <div className="control-row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                <input
                  className="input"
                  placeholder="检索词，如：淬火 原理 科普"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void search();
                  }}
                  style={{ flex: 1, minWidth: 220 }}
                />
                <button className="btn btn-sm" disabled={busy || !query.trim()} onClick={() => void search()}>
                  {busy ? "检索中…" : "检索素材"}
                </button>
              </div>
            </details>
            {pending.length > 0 ? (
              <div style={{ marginBottom: 8 }}>
                <div className="control-row" style={{ gap: 8, alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-faint)" }}>待审 {pending.length} 条 — 点「通过」即可在下方勾选使用：</span>
                  <button className="btn btn-sm" onClick={() => void rejectAllPending()}>全部拒绝</button>
                </div>
                <div style={{ display: "grid", gap: 6 }}>
                  {(showAllPending ? pending : pending.slice(0, 6)).map((m) => (
                    <div key={m.id} className="provider-card" style={{ margin: 0, padding: "8px 10px", display: "flex", gap: 8, alignItems: "flex-start" }}>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 12.5 }}>
                        <strong style={{ display: "block" }}>{m.title}</strong>
                        <span style={{ color: "var(--ink-faint)", fontSize: 11.5 }}>
                          [{m.sourceType}]{m.relevance != null ? ` 相关度 ${m.relevance.toFixed(2)}` : ""}{m.query ? `｜检索词：${m.query}` : ""}
                        </span>
                        {m.snippet ? (
                          <span
                            title={m.snippet}
                            style={{
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                              color: "var(--ink-soft)",
                              marginTop: 2,
                            }}
                          >
                            {m.snippet}
                          </span>
                        ) : null}
                      </span>
                      <span style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button className="btn btn-sm btn-primary" onClick={() => void review(m, "approved")}>通过</button>
                        <button className="btn btn-sm" onClick={() => void review(m, "rejected")}>拒绝</button>
                      </span>
                    </div>
                  ))}
                </div>
                {pending.length > 6 ? (
                  <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => setShowAllPending((v) => !v)}>
                    {showAllPending ? "收起待审列表" : `展开全部 ${pending.length} 条待审`}
                  </button>
                ) : null}
              </div>
            ) : null}
            {approved.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--ink-soft)", margin: 0 }}>
                还没有已通过的素材。点「自动找素材」搜完后，在上方待审区点「通过」就能在这里勾选使用（不用去设置页）。
              </p>
            ) : (
              <div style={{ display: "grid", gap: 6, marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)" }}>已通过（勾选后随盲盒注入；先点「深读抽结构」，再勾选）：</div>
                {approved.map((m) => (
                  <div key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5 }}>
                    <input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => toggle(m.id)} style={{ marginTop: 3 }} />
                    <span style={{ flex: 1, cursor: "pointer" }} onClick={() => toggle(m.id)}>
                      <strong>{m.title}</strong>
                      <span style={{ color: "var(--ink-faint)" }}> [{m.sourceType}]</span>
                      {m.structure ? (
                        <span style={{ color: "var(--ink-faint)", fontSize: 11 }}> · 已深读{m.extractionSource === "model" ? "（模型抽结构）" : "（启发式粗抽）"}</span>
                      ) : null}
                      <span
                        title={m.snippet || ""}
                        style={{
                          display: "-webkit-box",
                          WebkitLineClamp: 1,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          color: "var(--ink-soft)",
                          marginTop: 2,
                        }}
                      >
                        {m.snippet || "（无摘要）"}
                      </span>
                      {m.structure ? (
                        <details style={{ marginTop: 2 }}>
                          <summary style={{ fontSize: 11.5, color: "var(--ink-faint)", cursor: "pointer" }}>查看已抽结构</summary>
                          <span style={{ color: "var(--ink-soft)", fontSize: 12 }}>
                            {[m.structure.payer ? `${m.structure.payer}付出${m.structure.cost || "?"}` : "", m.structure.gain ? `换「${m.structure.gain}」` : "", m.structure.constraint ? `限制：${m.structure.constraint}` : ""].filter(Boolean).join("；")}
                          </span>
                        </details>
                      ) : null}
                    </span>
                    <button
                      className="btn btn-sm"
                      disabled={deepReadingId === m.id}
                      onClick={() => void deepRead(m)}
                      title="抓全文并抽取结构：谁付出什么、限制在哪、代价是什么"
                    >
                      {deepReadingId === m.id ? "深读中…" : m.structure ? "重读" : "深读抽结构"}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {gapCards.length > 0 ? (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", marginBottom: 4 }}>
                  已深读素材生成的缺口卡（勾选素材开盲盒时自动注入）：
                </div>
                <div style={{ display: "grid", gap: 6 }}>
                  {gapCards.map((c) => (
                    <div key={c.id} className="provider-card" style={{ margin: 0, padding: "8px 10px", fontSize: 12.5 }}>
                      <div>
                        <strong>渴望：</strong>{c.desire || "（未抽出）"}
                        {c.underlyingDesire ? <span style={{ color: "var(--ink-faint)" }}> ｜底层欲望：{c.underlyingDesire}</span> : null}
                        <span style={{ color: "var(--ink-faint)" }}> ｜{c.strength} 条来源</span>
                      </div>
                      <div><strong>阻力：</strong>{c.resistance || c.label}</div>
                      {c.evidence[0] ? (
                        <div style={{ color: "var(--ink-soft)", fontSize: 11.5, marginTop: 2 }}>
                          证据：「{c.evidence[0].quote}」
                          {c.evidence[0].url ? (
                            <>（<a href={c.evidence[0].url} target="_blank" rel="noreferrer">来源</a>{c.evidence[0].date ? `，${c.evidence[0].date.slice(0, 10)}` : ""}）</>
                          ) : null}
                        </div>
                      ) : null}
                      <div style={{ marginTop: 6 }}>
                        <button className="btn btn-sm btn-primary" disabled={flashBusyId === c.id} onClick={() => void generateFlash(c.id)}>
                          {flashBusyId === c.id ? "翻转生成中…" : "用这张卡生成闪念"}
                        </button>
                        <span style={{ fontSize: 11.5, color: "var(--ink-faint)", marginLeft: 8 }}>
                          按题材「{localGenres.length > 0 ? localGenres.join("、") : "未指定"}」落地 · 强制换身份与规则载体，不复刻来源
                        </span>
                      </div>
                      {(flashesByCard[c.id] ?? []).map((f, i) => (
                        <div key={i} className="provider-card" style={{ margin: "8px 0 0", padding: "10px 12px" }}>
                          <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                            <span style={{ flex: 1, fontWeight: 600, fontSize: 13.5, lineHeight: 1.5 }}>{i + 1}. {f.flash}</span>
                            <button className="btn btn-sm" style={{ flexShrink: 0 }} onClick={() => void copyFlash(f)}>复制采用</button>
                          </div>
                          {f.node ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 4 }}><strong>改写节点：</strong>{f.node}</div> : null}
                          {f.kind ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>不可能类型：</strong>{f.kind}</div> : null}
                          {f.rule ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 4 }}><strong>规则：</strong>{f.rule}</div> : null}
                          {f.limit ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>半条限制：</strong>{f.limit}</div> : null}
                          {f.engine ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>持续引擎：</strong>{f.engine}</div> : null}
                          {f.exit ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>出口门票：</strong>{f.exit}</div> : null}
                          {f.reskin ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>动作换皮：</strong>{f.reskin}</div> : null}
                          {f.mechanism ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>机制：</strong>{f.mechanism}</div> : null}
                          {f.cost ? <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 2 }}><strong>代价曲线：</strong>{f.cost}</div> : null}
                          {f.derivation ? <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 2 }}>推导：{f.derivation}</div> : null}
                          {f.dispenserRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 触发掉落嫌疑：奖励像由道具无逻辑掉落（没有输入→计算→输出），不是机制算出的产出。慎用。</div>
                          ) : null}
                          {f.limitRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 半条限制存疑：须写成「只能/必须/否则」且成功时也咬人，不能只列交出旧物的清单。</div>
                          ) : null}
                          {f.kindRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 类型存疑：缺不可能类型（本批应按计划逐条执行、互不重复）。</div>
                          ) : null}
                          {f.nodeRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 节点存疑：这个节点在本题材里是真稀缺、被锁死的吗？职级/榜单这类正常台阶不算锁——普通人本来就能走到。</div>
                          ) : null}
                          {f.mechanismRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 机制存疑：没写清谁发放、为何只对主角生效——换个路人做同样动作也会发生吗？无主发放慎用。</div>
                          ) : null}
                          {f.sustainabilityRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 持续性存疑：缺出口门票或动作换皮——很可能只是把同一动作越压越重，主角会被锁死在原动作上。慎用，建议重生成。</div>
                          ) : null}
                          {f.tooLong ? (
                            <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 2 }}>闪念偏长（超过34字，多半写成了说明书）</div>
                          ) : null}
                          {f.similarityRisk ? (
                            <div style={{ fontSize: 11.5, color: "var(--danger, #b00020)", marginTop: 2 }}>⚠ 与来源文本过于接近（疑似复刻），慎用</div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <p style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 8 }}>
              素材只作灵感参考，不照搬原文。勾选后会随下一次盲盒一起使用。
            </p>
            <details>
              <summary style={{ fontSize: 12, cursor: "pointer", color: "var(--ink-faint)" }}>全部素材审核（待审 / 已通过 / 已拒绝，可撤回）</summary>
              <div style={{ marginTop: 8 }}>
                <MaterialReviewPanel directMode={directMode} onNotify={onNotify} onChanged={() => void load()} />
              </div>
            </details>
          </>
        )
      )}
    </section>
  );
}
