import { useCallback, useEffect, useState } from "react";
import { api } from "./types";

// 素材审核：检索结果默认待审，只有通过的素材才会参与灵感生成。

type Status = "pending" | "approved" | "rejected";

interface Material {
  id: string;
  query: string;
  title: string;
  url: string;
  snippet: string;
  sourceType: string;
  relevance: number | null;
  retrievedAt: string;
  status: Status;
  reviewedAt: string | null;
}

const TABS: Array<{ key: Status; label: string }> = [
  { key: "pending", label: "待审" },
  { key: "approved", label: "已通过" },
  { key: "rejected", label: "已拒绝" },
];

interface Props {
  directMode: boolean;
  onNotify: (text: string, kind?: "info" | "error") => void;
  /** 审核状态变化后通知宿主刷新（如素材区列表）。 */
  onChanged?: () => void;
}

export function MaterialReviewPanel({ directMode, onNotify, onChanged }: Props) {
  const [tab, setTab] = useState<Status>("pending");
  const [items, setItems] = useState<Material[]>([]);
  const [counts, setCounts] = useState<Record<Status, number>>({ pending: 0, approved: 0, rejected: 0 });
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [current, pending, approved, rejected] = await Promise.all([
        api<{ items: Material[] }>(`/api/materials?status=${tab}`),
        api<{ items: Material[] }>("/api/materials?status=pending"),
        api<{ items: Material[] }>("/api/materials?status=approved"),
        api<{ items: Material[] }>("/api/materials?status=rejected"),
      ]);
      setItems(current.items);
      setCounts({ pending: pending.items.length, approved: approved.items.length, rejected: rejected.items.length });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "读取素材失败", "error");
    }
  }, [tab, onNotify]);

  useEffect(() => {
    if (!directMode) void load();
  }, [directMode, load]);

  const review = async (id: string, status: Status) => {
    setBusyId(id);
    try {
      await api(`/api/materials/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await load();
      onChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "审核失败", "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="panel">
      <h3 style={{ marginTop: 0 }}>素材审核</h3>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        检索结果默认待审。只有「已通过」的素材会参与灵感生成；拒绝的素材会保留记录，不会再次入库。
      </p>
      {directMode ? (
        <p style={{ fontSize: 12.5, color: "var(--danger, #b00020)" }}>
          当前为「浏览器直连」模式，素材库需要本地后端。请切换为「本地后端转发」。
        </p>
      ) : (
        <>
          <div className="control-row" style={{ gap: 8, marginBottom: 10 }}>
            {TABS.map((t) => (
              <button
                key={t.key}
                className={`btn btn-sm${tab === t.key ? " btn-primary" : ""}`}
                onClick={() => setTab(t.key)}
              >
                {t.label}（{counts[t.key]}）
              </button>
            ))}
          </div>
          {items.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-soft)" }}>这里没有素材。</p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {items.map((m) => (
                <div key={m.id} className="provider-card" style={{ margin: 0 }}>
                  <div className="control-row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>{m.title}</strong>
                      <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                        {m.sourceType}
                        {m.relevance !== null ? `｜相关度 ${m.relevance.toFixed(2)}` : ""}｜检索词：{m.query}
                      </div>
                      <div style={{ fontSize: 12.5, marginTop: 4 }}>{m.snippet || "（无摘要）"}</div>
                      <a href={m.url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                        {m.url}
                      </a>
                    </div>
                    <div className="control-row" style={{ gap: 6, flexShrink: 0 }}>
                      {m.status !== "approved" && (
                        <button className="btn btn-sm btn-primary" disabled={busyId === m.id} onClick={() => void review(m.id, "approved")}>
                          通过
                        </button>
                      )}
                      {m.status !== "rejected" && (
                        <button className="btn btn-sm" disabled={busyId === m.id} onClick={() => void review(m.id, "rejected")}>
                          拒绝
                        </button>
                      )}
                      {m.status !== "pending" && (
                        <button className="btn btn-sm" disabled={busyId === m.id} onClick={() => void review(m.id, "pending")}>
                          撤回为待审
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
