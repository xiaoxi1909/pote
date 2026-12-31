import { useCallback, useEffect, useState } from "react";
import { api } from "./types";

// 灵感页的素材选择器：只能勾选「已通过」的素材，勾选结果随野火种盲盒一起发送。
// 搜索得到的新素材先进入待审，需要到「设置 → 素材审核」里通过。

interface Material {
  id: string;
  title: string;
  url: string;
  snippet: string;
  sourceType: string;
  status: "pending" | "approved" | "rejected";
}

interface Props {
  directMode: boolean;
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  onNotify: (text: string, kind?: "info" | "error") => void;
}

export function MaterialPicker({ directMode, selectedIds, onChange, onNotify }: Props) {
  const [approved, setApproved] = useState<Material[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([
        api<{ items: Material[] }>("/api/materials?status=approved"),
        api<{ items: Material[] }>("/api/materials?status=pending"),
      ]);
      setApproved(a.items);
      setPendingCount(p.items.length);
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

  const toggle = (id: string) => {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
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
            <div className="control-row" style={{ gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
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
              <button className="btn btn-sm btn-primary" disabled={busy || !query.trim()} onClick={() => void search()}>
                {busy ? "检索中…" : "检索素材"}
              </button>
            </div>
            {approved.length === 0 ? (
              <p style={{ fontSize: 12.5, color: "var(--ink-soft)", margin: 0 }}>
                还没有已通过的素材。检索后到「设置 → 素材审核」里通过，才会出现在这里。
              </p>
            ) : (
              <div style={{ display: "grid", gap: 6 }}>
                {approved.map((m) => (
                  <label key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, cursor: "pointer" }}>
                    <input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => toggle(m.id)} style={{ marginTop: 3 }} />
                    <span>
                      <strong>{m.title}</strong>
                      <span style={{ color: "var(--ink-faint)" }}> [{m.sourceType}]</span>
                      <br />
                      <span style={{ color: "var(--ink-soft)" }}>{m.snippet || "（无摘要）"}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            <p style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 0 }}>
              素材只作灵感参考，不照搬原文。勾选后会随下一次盲盒一起使用。
            </p>
          </>
        )
      )}
    </section>
  );
}
