import { useMemo, useState } from "react";
import type { AiTraceEntry } from "./types";

interface TraceDrawerProps {
  open: boolean;
  traces: AiTraceEntry[];
  nowMs: number;
  onClose: () => void;
  onRefresh: () => void;
  onClear: () => void;
}

type FilterMode = "all" | "running" | "error";

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function TraceDrawer({
  open,
  traces,
  nowMs,
  onClose,
  onRefresh,
  onClear,
}: TraceDrawerProps) {
  const [filter, setFilter] = useState<FilterMode>("all");

  const filtered = useMemo(() => {
    if (filter === "running") return traces.filter((t) => t.status === "running");
    if (filter === "error") return traces.filter((t) => t.status === "error");
    return traces;
  }, [traces, filter]);

  const runningCount = useMemo(
    () => traces.filter((t) => t.status === "running").length,
    [traces],
  );

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(35, 29, 22, 0.28)",
        display: "flex",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(640px, 95vw)",
          height: "100%",
          background: "var(--surface)",
          borderLeft: "1px solid var(--border)",
          boxShadow: "-8px 0 32px rgba(28, 22, 16, 0.14)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>
              AI 运行透视台{" "}
              {runningCount > 0 && (
                <span className="badge amber" style={{ marginLeft: 6 }}>
                  运行中 {runningCount}
                </span>
              )}
            </h2>
            <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 2 }}>
              实时查看 Prompt、DeepSeek 思考链、原始返回、耗时与 Token（绝不记录 API Key）
            </div>
          </div>

          <div className="control-row" style={{ gap: 6 }}>
            <button className="btn btn-sm" onClick={onRefresh}>
              刷新
            </button>
            <button className="btn btn-sm btn-ghost" onClick={onClear}>
              清空
            </button>
            <button className="btn btn-sm" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>

        <div
          style={{
            padding: "10px 20px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            gap: 6,
            alignItems: "center",
          }}
        >
          {(
            [
              ["all", `全部 (${traces.length})`],
              ["running", `进行中 (${runningCount})`],
              [
                "error",
                `失败 (${traces.filter((t) => t.status === "error").length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={`btn btn-sm ${filter === key ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "14px 20px 28px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {filtered.length === 0 ? (
            <div
              style={{
                textAlign: "center",
                padding: "48px 16px",
                color: "var(--ink-faint)",
                fontSize: 13.5,
              }}
            >
              暂无运行记录。点一次「去字面抽味道」「孵化活籽」或「测试连通性」，这里会实时显示 AI 每一步在干什么。
            </div>
          ) : (
            filtered.map((entry, idx) => {
              const elapsed =
                entry.status === "running"
                  ? Math.max(0, nowMs - entry.startedMs)
                  : (entry.durationMs ?? 0);
              const badgeClass =
                entry.status === "ok"
                  ? "sage"
                  : entry.status === "error"
                    ? "accent"
                    : "amber";
              const statusLabel =
                entry.status === "ok"
                  ? `完成 · ${fmtDuration(elapsed)}`
                  : entry.status === "error"
                    ? `失败 · ${fmtDuration(elapsed)}`
                    : `运行中 · ${fmtDuration(elapsed)}`;

              return (
                <div
                  key={entry.id}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    padding: "12px 14px",
                    background:
                      entry.status === "running"
                        ? "var(--surface-muted)"
                        : "var(--bg)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 13.5 }}>{entry.label}</strong>
                      <span className={`badge ${badgeClass}`}>{statusLabel}</span>
                      {entry.jsonMode && <span className="badge">JSON</span>}
                      {entry.thinkingSuppressed && <span className="badge amber">思考关</span>}
                    </div>
                    <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
                      {new Date(entry.startedAt).toLocaleTimeString()}
                    </span>
                  </div>

                  <div
                    style={{
                      fontSize: 11.5,
                      color: "var(--ink-soft)",
                      marginTop: 6,
                      lineHeight: 1.5,
                      wordBreak: "break-all",
                    }}
                  >
                    {entry.providerName} · <code>{entry.model}</code> · {entry.endpointHost}
                    {typeof entry.temperature === "number"
                      ? ` · temp=${entry.temperature}`
                      : ""}
                    {entry.attempts && entry.attempts > 1 ? ` · 网络重试 ${entry.attempts} 次` : ""}
                    {entry.maxTokens ? ` · max=${entry.maxTokens}` : ""}
                    {entry.finishReason ? ` · finish=${entry.finishReason}` : ""}
                    {entry.usage
                      ? ` · tokens=${entry.usage.promptTokens ?? "?"}→${entry.usage.completionTokens ?? "?"}`
                      : ""}
                  </div>

                  {entry.error && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "rgba(180, 62, 47, 0.08)",
                        color: "#8f2c22",
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {entry.error}
                    </div>
                  )}

                  {entry.reasoning && (
                    <details open={idx === 0} style={{ marginTop: 8 }}>
                      <summary
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "var(--sage)",
                          cursor: "pointer",
                        }}
                      >
                        思考过程 reasoning（{entry.reasoning.length} 字）
                      </summary>
                      <pre
                        style={{
                          margin: "6px 0 0",
                          padding: 10,
                          borderRadius: 8,
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          fontSize: 11.5,
                          lineHeight: 1.55,
                          whiteSpace: "pre-wrap",
                          maxHeight: 260,
                          overflowY: "auto",
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        }}
                      >
                        {entry.reasoning}
                      </pre>
                    </details>
                  )}

                  <details style={{ marginTop: 8 }}>
                    <summary
                      style={{
                        fontSize: 12,
                        color: "var(--ink-soft)",
                        cursor: "pointer",
                      }}
                    >
                      查看发送的 Prompt（System {entry.systemPrompt.length} 字 / User {entry.userPrompt.length} 字）
                    </summary>
                    <pre
                      style={{
                        margin: "6px 0 0",
                        padding: 10,
                        borderRadius: 8,
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        fontSize: 11.5,
                        lineHeight: 1.55,
                        whiteSpace: "pre-wrap",
                        maxHeight: 260,
                        overflowY: "auto",
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      }}
                    >
                      {`=== SYSTEM ===\n${entry.systemPrompt}\n\n=== USER ===\n${entry.userPrompt}`}
                    </pre>
                  </details>

                  {entry.output && (
                    <details style={{ marginTop: 8 }}>
                      <summary
                        style={{
                          fontSize: 12,
                          color: "var(--ink-soft)",
                          cursor: "pointer",
                        }}
                      >
                        查看 AI 原始返回（{entry.output.length} 字）
                      </summary>
                      <pre
                        style={{
                          margin: "6px 0 0",
                          padding: 10,
                          borderRadius: 8,
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          fontSize: 11.5,
                          lineHeight: 1.55,
                          whiteSpace: "pre-wrap",
                          maxHeight: 260,
                          overflowY: "auto",
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        }}
                      >
                        {entry.output}
                      </pre>
                    </details>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
