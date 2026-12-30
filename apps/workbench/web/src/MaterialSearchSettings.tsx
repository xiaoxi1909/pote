import { useEffect, useState } from "react";
import { api } from "./types";

// 素材检索专用 Key（DeepSeek 官方 Search API）。
// 与模型服务商的 Key 完全分开：这里的 Key 只用于素材检索，不会用于模型调用。

interface SearchKeyStatus {
  hasKey: boolean;
  keyPreview: string;
  source: "env" | "saved" | "none";
}

interface Props {
  directMode: boolean;
  onNotify: (text: string, kind?: "info" | "error") => void;
}

export function MaterialSearchSettings({ directMode, onNotify }: Props) {
  const [status, setStatus] = useState<SearchKeyStatus | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setStatus(await api<SearchKeyStatus>("/api/materials/config"));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "读取检索配置失败", "error");
    }
  };

  useEffect(() => {
    if (!directMode) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directMode]);

  const save = async () => {
    setBusy(true);
    try {
      const next = await api<SearchKeyStatus>("/api/materials/config", {
        method: "PUT",
        body: JSON.stringify({ apiKey: draft }),
      });
      setStatus(next);
      setDraft("");
      onNotify(draft.trim() ? "已保存检索 Key（仅存于本机）" : "未填写新 Key，原 Key 保留");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      setStatus(
        await api<SearchKeyStatus>("/api/materials/config", {
          method: "PUT",
          body: JSON.stringify({ clear: true }),
        }),
      );
      onNotify("已清除保存的检索 Key");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "清除失败", "error");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const res = await api<{ added: unknown[]; skipped: number; rejected: number }>(
        "/api/materials/search",
        { method: "POST", body: JSON.stringify({ query: "淬火 原理 科普", count: 3 }) },
      );
      onNotify(`检索成功：新增 ${res.added.length}，重复 ${res.skipped}，丢弃 ${res.rejected}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "检索失败", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    // 设置页是两列网格：本区块横跨两列，避免单独占一列造成布局错位。
    <section className="panel" style={{ gridColumn: "1 / -1" }}>
      <h3 style={{ marginTop: 0 }}>素材检索（DeepSeek 官方 Search API）</h3>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        这是检索专用的 Key，与上方模型服务商的 Key 分开保存。模型网关（如 opencode）的 Key 不能用于检索。
      </p>
      {directMode && (
        <p style={{ fontSize: 12.5, color: "var(--danger, #b00020)", marginTop: 0 }}>
          当前为「浏览器直连」模式，检索需要经过本地后端才能保护 Key。请切换为「本地后端转发」后再配置检索。
        </p>
      )}
      {!directMode && status && (
        <>
          <p style={{ fontSize: 12.5, marginTop: 0 }}>
            当前状态：
            {status.hasKey
              ? `已配置（${status.source === "env" ? "环境变量" : "本机保存"}，${status.keyPreview}）`
              : "未配置"}
          </p>
          <div className="control-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={status.hasKey ? "留空则保留原 Key" : "粘贴检索专用 Key"}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              style={{ flex: 1, minWidth: 220 }}
            />
            <button className="btn btn-primary btn-sm" disabled={busy || !draft.trim()} onClick={() => void save()}>
              保存检索 Key
            </button>
            <button className="btn btn-sm" disabled={busy || status.source !== "saved"} onClick={() => void clear()}>
              清除
            </button>
            <button className="btn btn-sm" disabled={busy || !status.hasKey} onClick={() => void test()}>
              测试检索
            </button>
          </div>
        </>
      )}
    </section>
  );
}
