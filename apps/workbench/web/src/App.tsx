import { useCallback, useEffect, useMemo, useState } from "react";
import {
  browserAuditSpark,
  browserBuildLaunchPack,
  browserGenerateAiSeeds,
  browserGenerateSparks,
  browserMixSparks,
  browserRepairSpark,
  browserTestProvider,
  getEffectiveBrowserKey,
  loadBrowserDirectMode,
  loadBrowserKeys,
  saveBrowserDirectMode,
  saveBrowserKey,
} from "./browser-ai";
import {
  api,
  type AppStatePayload,
  type BookDetail,
  type ModelRole,
  type ProviderPresetKey,
  type PublicModelProvider,
  type PublicModelsConfig,
  type SeedTriple,
  type SparkAudit,
  type SparkCard,
} from "./types";

type TabKey = "spark" | "books" | "settings";

const ROLE_LABELS: Record<ModelRole, string> = {
  spark: "构思火花 / 开书策划",
  draft: "正文执笔（后续 M2）",
  ledger: "后台记账（后续 M3）",
  critic: "独立审稿挑刺（A写B审）",
};

const AUDIT_KIND_LABELS: Record<string, string> = {
  logic_contradiction: "前后穿帮",
  rule_self_break: "设定自打脸",
  payoff_mismatch: "爽点脱节/写反",
  cliche_echo: "撞梗/同质",
  arc_dead_end: "长线乏力",
};

const ENTITY_KIND_LABELS: Record<string, string> = {
  character: "人物",
  location: "地点",
  item: "物品",
  rule: "规则",
  faction: "势力",
};

function displayTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[《〈「『"'“”\s]+/, "")
    .replace(/[》〉」』"'“”\s]+$/, "")
    .replace(/^《+|》+$/g, "")
    .trim();
}

export function App() {
  const [tab, setTab] = useState<TabKey>("spark");
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

  // Spark lab state
  const [seeds, setSeeds] = useState<SeedTriple>({
    role: "",
    rule: "",
    emotion: "",
  });
  const [locked, setLocked] = useState<Partial<Record<keyof SeedTriple, boolean>>>({});
  const [moodHint, setMoodHint] = useState("");
  const [feedback, setFeedback] = useState("");
  const [realSlice, setRealSlice] = useState("");
  const [sparks, setSparks] = useState<SparkCard[]>([]);
  const [auditingIds, setAuditingIds] = useState<Record<string, boolean>>({});
  const [repairingIds, setRepairingIds] = useState<Record<string, boolean>>({});
  const [batchAuditing, setBatchAuditing] = useState(false);
  const [currentRaceId, setCurrentRaceId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [blindMode, setBlindMode] = useState(false);
  const [revealModels, setRevealModels] = useState(false);
  const [mixSelection, setMixSelection] = useState<string[]>([]);
  const [mixNote, setMixNote] = useState("");
  const [sparkBusy, setSparkBusy] = useState(false);
  const [seedBusy, setSeedBusy] = useState(false);
  const [launchTarget, setLaunchTarget] = useState<SparkCard | null>(null);
  const [launchNote, setLaunchNote] = useState("");
  const [launchBusy, setLaunchBusy] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<SparkCard | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // Books state
  const [activeBook, setActiveBook] = useState<BookDetail | null>(null);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savingChapter, setSavingChapter] = useState(false);
  const [newBookTitle, setNewBookTitle] = useState("");
  const [newChapterTitle, setNewChapterTitle] = useState("");

  // Settings state
  const [draftModels, setDraftModels] = useState<PublicModelsConfig | null>(null);
  const [directMode, setDirectMode] = useState<boolean>(() => loadBrowserDirectMode());
  const [browserKeys, setBrowserKeys] = useState<Record<string, string>>(() => loadBrowserKeys());
  const [tasteDraft, setTasteDraft] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const showToast = useCallback(
    (text: string, kind: "ok" | "error" | "info" = "info") => {
      setToast({ kind, text });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const rollSeedTriple = useCallback(
    async (overrideLocked?: Partial<Record<keyof SeedTriple, boolean>>, prev?: SeedTriple) => {
      const lockFlags = overrideLocked ?? locked;
      const lockedValues: Partial<SeedTriple> = {};
      const base = prev ?? seeds;
      if (lockFlags.role) lockedValues.role = base.role;
      if (lockFlags.rule) lockedValues.rule = base.rule;
      if (lockFlags.emotion) lockedValues.emotion = base.emotion;
      const res = await api<{ seeds: SeedTriple }>("/api/sparks/seeds", {
        method: "POST",
        body: JSON.stringify({ locked: lockedValues, previous: base }),
      });
      setSeeds(res.seeds);
    },
    [locked, seeds],
  );

  const loadInitial = useCallback(async () => {
    try {
      const data = await api<AppStatePayload>("/api/state");
      setState(data);
      setDraftModels(data.models);
      setTasteDraft(data.taste);
      setSparks(data.recentSparks);
      setCurrentRaceId(data.recentSparks[0]?.raceId ?? null);
      if (data.books.length > 0 && data.books[0]) {
        const bookRes = await api<{ detail: BookDetail }>(
          `/api/books/${encodeURIComponent(data.books[0].slug)}`,
        );
        setActiveBook(bookRes.detail);
        const firstCh = bookRes.detail.chapters[0];
        if (firstCh) {
          setActiveChapterId(firstCh.id);
          setEditTitle(firstCh.title);
          setEditContent(firstCh.content);
        }
      }
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const configuredProviders = useMemo(
    () =>
      (state?.models.providers ?? []).filter((p) => {
        if (!p.enabled || !p.model || !p.baseUrl) return false;
        if (p.preset === "ollama") return true;
        return directMode ? Boolean(browserKeys[p.id]?.trim()) : p.hasKey;
      }),
    [state, directMode, browserKeys],
  );

  const hasReadyModel = configuredProviders.length > 0;
  const activeRaceCount = useMemo(
    () =>
      configuredProviders.filter((p) =>
        (state?.models.raceProviderIds ?? []).includes(p.id),
      ).length,
    [configuredProviders, state],
  );

  const activeChapter = useMemo(
    () => activeBook?.chapters.find((c) => c.id === activeChapterId) ?? null,
    [activeBook, activeChapterId],
  );

  const selectBook = async (slug: string) => {
    try {
      const res = await api<{ detail: BookDetail }>(`/api/books/${encodeURIComponent(slug)}`);
      setActiveBook(res.detail);
      const firstCh = res.detail.chapters[0];
      setActiveChapterId(firstCh?.id ?? null);
      setEditTitle(firstCh?.title ?? "");
      setEditContent(firstCh?.content ?? "");
      setDirty(false);
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  const selectChapter = (chapterId: string) => {
    const ch = activeBook?.chapters.find((c) => c.id === chapterId);
    if (!ch) return;
    setActiveChapterId(ch.id);
    setEditTitle(ch.title);
    setEditContent(ch.content);
    setDirty(false);
  };

  const handleSaveChapter = useCallback(async () => {
    if (!activeBook || !activeChapter) return;
    setSavingChapter(true);
    try {
      const res = await api<{
        detail: BookDetail;
        needsReviewCount: number;
      }>(
        `/api/books/${encodeURIComponent(activeBook.book.slug)}/chapters/${encodeURIComponent(activeChapter.id)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            title: editTitle,
            content: editContent,
            expectedRev: activeChapter.rev,
            source: "manual",
          }),
        },
      );
      setActiveBook(res.detail);
      setDirty(false);
      showToast(
        res.needsReviewCount > 0
          ? `已落盘保存 · 有 ${res.needsReviewCount} 条旧引文需复核`
          : `已原子落盘为本地 Markdown（v${activeChapter.rev + 1}）`,
        "ok",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setSavingChapter(false);
    }
  }, [activeBook, activeChapter, editTitle, editContent, showToast]);

  // Ctrl+S / Cmd+S shortcut in Books tab
  useEffect(() => {
    if (tab !== "books") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveChapter();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, handleSaveChapter]);

  const hasAnySeed = Boolean(
    seeds.role.trim() || seeds.rule.trim() || seeds.emotion.trim(),
  );

  const currentCards = useMemo(() => {
    if (sparks.length === 0) return [];
    const targetRace = currentRaceId ?? sparks[0]!.raceId;
    return sparks.filter((c) => c.raceId === targetRace);
  }, [sparks, currentRaceId]);

  const historyBatches = useMemo(() => {
    if (sparks.length === 0) return [];
    const targetRace = currentRaceId ?? sparks[0]!.raceId;
    const map = new Map<string, SparkCard[]>();
    for (const c of sparks) {
      if (c.raceId === targetRace) continue;
      const list = map.get(c.raceId) ?? [];
      list.push(c);
      map.set(c.raceId, list);
    }
    return Array.from(map.entries()).map(([raceId, cards]) => ({
      raceId,
      createdAt: cards[0]?.createdAt ?? "",
      cards,
    }));
  }, [sparks, currentRaceId]);

  const handleAiSeeds = async () => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key", "error");
      setTab("settings");
      return;
    }
    setSeedBusy(true);
    try {
      const lockedValues: Partial<SeedTriple> = {};
      if (locked.role && seeds.role.trim()) lockedValues.role = seeds.role.trim();
      if (locked.rule && seeds.rule.trim()) lockedValues.rule = seeds.rule.trim();
      if (locked.emotion && seeds.emotion.trim()) lockedValues.emotion = seeds.emotion.trim();

      let nextSeeds: SeedTriple;
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        nextSeeds = await browserGenerateAiSeeds(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          { locked: lockedValues, moodHint, taste: tasteDraft || state.taste },
        );
      } else {
        const res = await api<{ seeds: SeedTriple }>("/api/sparks/ai-seeds", {
          method: "POST",
          body: JSON.stringify({ locked: lockedValues, moodHint }),
        });
        nextSeeds = res.seeds;
      }
      setSeeds(nextSeeds);
      showToast("已由 AI 现造一组全新种子（可直接手改或锁定）", "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setSeedBusy(false);
    }
  };

  const handleClearSparks = async () => {
    try {
      await api("/api/sparks", { method: "DELETE" });
      setSparks([]);
      setCurrentRaceId(null);
      setMixSelection([]);
      setShowHistory(false);
      showToast("已清空全部火花卡历史", "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  // Spark actions
  const handleGenerateSparks = async (mode: "free" | "seeded") => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key（如 DeepSeek V4.1 Flash）", "error");
      setTab("settings");
      return;
    }
    const effectiveMode = mode === "seeded" && hasAnySeed ? "seeded" : "free";
    setSparkBusy(true);
    setRevealModels(activeRaceCount < 2);
    try {
      let res: {
        cards: SparkCard[];
        blindMode: boolean;
        errors: Array<{ error: string }>;
      };
      if (directMode && state) {
        const selectedIds =
          activeRaceCount >= 2 ? state.models.raceProviderIds : [];
        let pool = configuredProviders.filter((p) =>
          selectedIds.length > 0 ? selectedIds.includes(p.id) : p.id === state.models.roles.spark,
        );
        if (pool.length === 0 && configuredProviders[0]) pool = [configuredProviders[0]];
        res = await browserGenerateSparks(
          pool.map((p) => ({
            provider: p,
            apiKey: getEffectiveBrowserKey(p, browserKeys),
          })),
          {
            seeds,
            realSlice,
            recentCards: sparks,
            mode: effectiveMode,
            moodHint,
            feedback,
            taste: tasteDraft || state.taste,
          },
        );
        await api("/api/sparks/save", {
          method: "POST",
          body: JSON.stringify({ cards: res.cards }),
        }).catch(() => {});
      } else {
        res = await api("/api/sparks/generate", {
          method: "POST",
          body: JSON.stringify({
            seeds: effectiveMode === "seeded" ? seeds : { role: "", rule: "", emotion: "" },
            realSlice,
            mode: effectiveMode,
            moodHint,
            feedback,
            blindRace: activeRaceCount >= 2,
          }),
        });
      }
      const newRaceId = res.cards[0]?.raceId ?? null;
      setSparks((prev) => [...res.cards, ...prev].slice(0, 60));
      setCurrentRaceId(newRaceId);
      setShowHistory(false);
      setBlindMode(res.blindMode);
      setMixSelection([]);
      setFeedback("");
      if (res.errors.length > 0) {
        showToast(`生成 ${res.cards.length} 张火花卡（部分模型失败：${res.errors[0]?.error}）`, "info");
      } else {
        showToast(
          res.blindMode
            ? `盲选赛马完成！本轮已产出 ${res.cards.length} 张新卡（旧卡已收进历史）`
            : effectiveMode === "free"
              ? `自由盲摇完成！本轮 ${res.cards.length} 张跨题材新卡（旧卡已收进历史）`
              : `已按种子生成本轮 ${res.cards.length} 张新卡（旧卡已收进历史）`,
          "ok",
        );
      }
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setSparkBusy(false);
    }
  };

  const handleAuditCard = async (card: SparkCard) => {
    if (!hasReadyModel) {
      showToast("请先配置至少一家模型 API Key", "error");
      return;
    }
    setAuditingIds((prev) => ({ ...prev, [card.id]: true }));
    try {
      let audit: SparkAudit;
      if (directMode && state) {
        const critic =
          configuredProviders.find((p) => p.id === state.models.roles.critic) ??
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!critic) throw new Error("请先配置至少一家模型 API Key");
        audit = await browserAuditSpark(
          critic,
          getEffectiveBrowserKey(critic, browserKeys),
          card,
          sparks,
        );
        await api("/api/sparks/update", {
          method: "POST",
          body: JSON.stringify({ cardId: card.id, audit }),
        }).catch(() => {});
      } else {
        const res = await api<{ audit: SparkAudit }>("/api/sparks/audit", {
          method: "POST",
          body: JSON.stringify({ card, peerCards: sparks.slice(0, 10) }),
        });
        audit = res.audit;
      }
      setSparks((prev) => prev.map((c) => (c.id === card.id ? { ...c, audit } : c)));
      showToast(
        `《${displayTitle(card.title)}》体检完成：${audit.score}/10（${audit.issues.length} 处问题）`,
        audit.verdict === "pass" ? "ok" : "info",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setAuditingIds((prev) => ({ ...prev, [card.id]: false }));
    }
  };

  const handleAuditCurrentBatch = async () => {
    if (currentCards.length === 0 || !hasReadyModel) return;
    setBatchAuditing(true);
    try {
      await Promise.allSettled(currentCards.map((c) => handleAuditCard(c)));
      showToast("本轮全部火花卡已完成独立冷眼体检", "ok");
    } finally {
      setBatchAuditing(false);
    }
  };

  const handleRepairCard = async (card: SparkCard) => {
    if (!hasReadyModel) {
      showToast("请先配置至少一家模型 API Key", "error");
      return;
    }
    setRepairingIds((prev) => ({ ...prev, [card.id]: true }));
    try {
      let patched: SparkCard;
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        patched = await browserRepairSpark(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          card,
          feedback,
        );
        await api("/api/sparks/update", {
          method: "POST",
          body: JSON.stringify({ cardId: card.id, card: patched }),
        }).catch(() => {});
      } else {
        const res = await api<{ card: SparkCard }>("/api/sparks/repair", {
          method: "POST",
          body: JSON.stringify({ card, note: feedback }),
        });
        patched = res.card;
      }
      setSparks((prev) => prev.map((c) => (c.id === card.id ? patched : c)));
      showToast(`已修补《${displayTitle(patched.title)}》，可再次点「挑刺体检」复核`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setRepairingIds((prev) => ({ ...prev, [card.id]: false }));
    }
  };

  const toggleMix = (cardId: string) => {
    setMixSelection((prev) => {
      if (prev.includes(cardId)) return prev.filter((id) => id !== cardId);
      if (prev.length >= 2) return [prev[1]!, cardId];
      return [...prev, cardId];
    });
  };

  const handleMixSparks = async () => {
    if (mixSelection.length !== 2) return;
    const cardA = sparks.find((c) => c.id === mixSelection[0]);
    const cardB = sparks.find((c) => c.id === mixSelection[1]);
    if (!cardA || !cardB) return;
    setSparkBusy(true);
    try {
      let res: { cards: SparkCard[] };
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        res = await browserMixSparks(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          cardA,
          cardB,
          mixNote,
          tasteDraft || state.taste,
        );
        await api("/api/sparks/save", {
          method: "POST",
          body: JSON.stringify({ cards: res.cards }),
        }).catch(() => {});
      } else {
        res = await api<{ cards: SparkCard[] }>("/api/sparks/mix", {
          method: "POST",
          body: JSON.stringify({ cardA, cardB, note: mixNote }),
        });
      }
      setSparks((prev) => [...res.cards, ...prev].slice(0, 60));
      setCurrentRaceId(res.cards[0]?.raceId ?? null);
      setMixSelection([]);
      setMixNote("");
      showToast(`已混搭生成本轮 ${res.cards.length} 张新火花卡（旧卡已收进历史）`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setSparkBusy(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    try {
      const res = await api<{ taste: string }>("/api/sparks/reject", {
        method: "POST",
        body: JSON.stringify({ card: rejectTarget, reason: rejectReason }),
      });
      setSparks((prev) =>
        prev.map((c) =>
          c.id === rejectTarget.id ? { ...c, status: "rejected", rejectNote: rejectReason } : c,
        ),
      );
      setTasteDraft(res.taste);
      setState((prev) => (prev ? { ...prev, taste: res.taste } : prev));
      setRejectTarget(null);
      setRejectReason("");
      showToast("已记入 taste.md，下次不会再犯同款套路", "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  const handleConfirmLaunch = async () => {
    if (!launchTarget) return;
    setLaunchBusy(true);
    try {
      let res: {
        detail: BookDetail;
        books: AppStatePayload["books"];
        taste: string;
      };
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        const pack = await browserBuildLaunchPack(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          launchTarget,
          launchNote,
          tasteDraft || state.taste,
        );
        res = await api("/api/books/from-pack", {
          method: "POST",
          body: JSON.stringify({ pack, spark: launchTarget }),
        });
      } else {
        res = await api("/api/sparks/launch", {
          method: "POST",
          body: JSON.stringify({ spark: launchTarget, directorNote: launchNote }),
        });
      }
      setState((prev) => (prev ? { ...prev, books: res.books, taste: res.taste } : prev));
      setTasteDraft(res.taste);
      setActiveBook(res.detail);
      const firstCh = res.detail.chapters[0];
      setActiveChapterId(firstCh?.id ?? null);
      setEditTitle(firstCh?.title ?? "");
      setEditContent(firstCh?.content ?? "");
      setDirty(false);
      setLaunchTarget(null);
      setLaunchNote("");
      setTab("books");
      showToast(`《${res.detail.book.title}》开书包已就绪，已自动保存第一章！`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setLaunchBusy(false);
    }
  };

  // Manual create book / chapter / export
  const handleCreateBook = async () => {
    const title = newBookTitle.trim();
    if (!title) return;
    try {
      const res = await api<{
        detail: BookDetail;
        books: AppStatePayload["books"];
      }>("/api/books", {
        method: "POST",
        body: JSON.stringify({ title }),
      });
      setState((prev) => (prev ? { ...prev, books: res.books } : prev));
      setActiveBook(res.detail);
      const firstCh = res.detail.chapters[0];
      setActiveChapterId(firstCh?.id ?? null);
      setEditTitle(firstCh?.title ?? "");
      setEditContent(firstCh?.content ?? "");
      setNewBookTitle("");
      showToast(`已创建《${title}》`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  const handleCreateChapter = async () => {
    if (!activeBook) return;
    const title = newChapterTitle.trim() || `第${activeBook.chapters.length + 1}章`;
    try {
      const res = await api<{ detail: BookDetail; chapter: { id: string; title: string; content: string } }>(
        `/api/books/${encodeURIComponent(activeBook.book.slug)}/chapters`,
        {
          method: "POST",
          body: JSON.stringify({ title }),
        },
      );
      setActiveBook(res.detail);
      setActiveChapterId(res.chapter.id);
      setEditTitle(res.chapter.title);
      setEditContent(res.chapter.content);
      setNewChapterTitle("");
      setDirty(false);
      showToast(`已新建「${title}」`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  const handleExportBook = async () => {
    if (!activeBook) return;
    try {
      const res = await api<{ path: string }>(
        `/api/books/${encodeURIComponent(activeBook.book.slug)}/export`,
        { method: "POST" },
      );
      showToast(`已导出整书 Markdown：${res.path}`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  // Settings actions
  const updateProvider = (id: string, patch: Partial<PublicModelProvider>) => {
    setDraftModels((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      };
    });
  };

  const addProvider = (presetKey: ProviderPresetKey) => {
    if (!state || !draftModels) return;
    const preset = state.presets[presetKey];
    const id = `${presetKey}-${Date.now()}`;
    setDraftModels({
      ...draftModels,
      providers: [
        ...draftModels.providers,
        {
          id,
          name: `${preset.label}`,
          preset: presetKey,
          baseUrl: preset.baseUrl,
          model: preset.defaultModel,
          temperature: 0.9,
          enabled: true,
          hasKey: presetKey === "ollama",
          keyPreview: "",
          apiKeyDraft: "",
        },
      ],
    });
  };

  const removeProvider = (id: string) => {
    setDraftModels((prev) => {
      if (!prev || prev.providers.length <= 1) return prev;
      return {
        ...prev,
        providers: prev.providers.filter((p) => p.id !== id),
        raceProviderIds: prev.raceProviderIds.filter((rid) => rid !== id),
      };
    });
  };

  const handleSaveModels = async () => {
    if (!draftModels) return;
    try {
      if (directMode) {
        for (const p of draftModels.providers) {
          if (p.apiKeyDraft?.trim()) saveBrowserKey(p.id, p.apiKeyDraft.trim());
        }
        setBrowserKeys(loadBrowserKeys());
      }
      const res = await api<{ models: PublicModelsConfig }>("/api/models", {
        method: "PUT",
        body: JSON.stringify({
          providers: draftModels.providers.map((p) => ({
            id: p.id,
            name: p.name,
            preset: p.preset,
            baseUrl: p.baseUrl,
            model: p.model,
            temperature: p.temperature ?? 0.9,
            enabled: p.enabled,
            // In browser direct mode, NEVER send API key to server!
            ...(!directMode && p.apiKeyDraft?.trim() ? { apiKey: p.apiKeyDraft.trim() } : {}),
          })),
          roles: draftModels.roles,
          raceProviderIds: draftModels.raceProviderIds,
        }),
      });
      setState((prev) => (prev ? { ...prev, models: res.models } : prev));
      setDraftModels(res.models);
      showToast(
        directMode
          ? "已保存（浏览器直连模式：API Key 仅存在你的浏览器，未发送到云端沙箱）"
          : "多模型配置已保存（API Key 仅存本机，权限 0600）",
        "ok",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  const handleTestProvider = async (provider: PublicModelProvider) => {
    setTestingId(provider.id);
    setTestResults((prev) => ({ ...prev, [provider.id]: { ok: true, msg: "正在测试…" } }));
    try {
      const res = directMode
        ? await browserTestProvider(provider, getEffectiveBrowserKey(provider, browserKeys))
        : await api<{ latencyMs: number; model: string; reply: string }>(
            "/api/models/test",
            {
              method: "POST",
              body: JSON.stringify({
                providerId: provider.id,
                draft: {
                  name: provider.name,
                  preset: provider.preset,
                  baseUrl: provider.baseUrl,
                  model: provider.model,
                  apiKey: provider.apiKeyDraft ?? "",
                  temperature: 0,
                },
              }),
            },
          );
      setTestResults((prev) => ({
        ...prev,
        [provider.id]: { ok: true, msg: `✓ 连通成功 · ${res.latencyMs}ms · ${res.model}` },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider.id]: { ok: false, msg: `✗ ${(err as Error).message}` },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleSaveTaste = async () => {
    try {
      const res = await api<{ taste: string }>("/api/taste", {
        method: "PUT",
        body: JSON.stringify({ content: tasteDraft }),
      });
      setState((prev) => (prev ? { ...prev, taste: res.taste } : prev));
      showToast("taste.md 已保存", "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  };

  if (loading) {
    return (
      <div className="app-shell">
        <div className="page" style={{ textAlign: "center", paddingTop: 120, color: "var(--ink-soft)" }}>
          正在打开墨枢导演台…
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">墨枢 NovelOS</span>
          <span className="brand-sub">个人 AI 网文导演台 · v2</span>
        </div>

        <nav className="nav-tabs" aria-label="主导航">
          <button
            className={`nav-tab ${tab === "spark" ? "active" : ""}`}
            onClick={() => setTab("spark")}
          >
            灵感发散台
          </button>
          <button
            className={`nav-tab ${tab === "books" ? "active" : ""}`}
            onClick={() => setTab("books")}
          >
            我的书库 {state?.books.length ? `(${state.books.length})` : ""}
          </button>
          <button
            className={`nav-tab ${tab === "settings" ? "active" : ""}`}
            onClick={() => setTab("settings")}
          >
            多模型与品味
          </button>
        </nav>

        <button
          className={`status-pill ${hasReadyModel ? "ok" : "warn"}`}
          onClick={() => setTab("settings")}
        >
          <span className="dot" />
          {hasReadyModel
            ? `已就绪 ${configuredProviders.length} 家模型${activeRaceCount >= 2 ? " · 盲选赛马" : ""}`
            : "点击配置 API Key"}
        </button>
      </header>

      <main className="page">
        {/* ==================== TAB 1: SPARK LAB ==================== */}
        {tab === "spark" && (
          <>
            <div className="hero-intro">
              <h1>脑子一片空白？直接盲摇，或者只丢一个模糊念头</h1>
              <p>
                种子现在<strong>完全可选、可直接手改</strong>：推荐先点「自由盲摇 4 个跨题材脑洞」，不绑死任何词条，逼模型一次端出 4 本完全不同的故事。
              </p>
            </div>

            <section className="seed-panel">
              <div className="control-row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>
                  可选参考种子（可全部留空；锁定后「AI 现造」与「本地词条」都会保留它）
                </span>
                <div className="control-row" style={{ gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    disabled={seedBusy}
                    onClick={() => void handleAiSeeds()}
                  >
                    {seedBusy ? "生成中…" : "AI 现造新种子"}
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => void rollSeedTriple()}
                  >
                    本地随机词条
                  </button>
                  {hasAnySeed && (
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setSeeds({ role: "", rule: "", emotion: "" });
                        setLocked({});
                      }}
                    >
                      清空种子
                    </button>
                  )}
                </div>
              </div>

              <div className="seed-grid">
                {(
                  [
                    ["role", "① 处境 / 身份（可选）", "留空 = 不限制主角身份"],
                    ["rule", "② 异变 / 规则（可选）", "留空 = 由 AI 自由设计卖点"],
                    ["emotion", "③ 情绪 / 爽感（可选）", "留空 = 自由发挥节奏与氛围"],
                  ] as const
                ).map(([key, label, placeholder]) => (
                  <div key={key} className={`seed-card ${locked[key] ? "locked" : ""}`}>
                    <div className="seed-label-row">
                      <span>{label}</span>
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setLocked((prev) => ({ ...prev, [key]: !prev[key] }))}
                      >
                        {locked[key] ? "已锁定" : "锁定"}
                      </button>
                    </div>
                    <textarea
                      className="textarea"
                      style={{
                        width: "100%",
                        minHeight: 54,
                        fontSize: 13.5,
                        lineHeight: 1.5,
                        border: "none",
                        background: "transparent",
                        padding: 0,
                        resize: "vertical",
                      }}
                      placeholder={placeholder}
                      value={seeds[key]}
                      onChange={(e) =>
                        setSeeds((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="control-row" style={{ marginBottom: 10 }}>
                <input
                  className="input grow"
                  placeholder="可选·真实世界碎片（外源真种子）：丢一条离谱新闻、冷门行规、吵架现场或你刷到的真事，上限拉高一档"
                  value={realSlice}
                  onChange={(e) => setRealSlice(e.target.value)}
                />
              </div>

              <div className="control-row">
                <input
                  className="input grow"
                  placeholder="可选：一句口味提示（如：偏悬疑惊悚、想要现代都市强代入）"
                  value={moodHint}
                  onChange={(e) => setMoodHint(e.target.value)}
                />
                <input
                  className="input grow"
                  placeholder="可选：上轮修改意见（也会传给「按挑刺修这张」）"
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                />
                <button
                  className="btn btn-primary"
                  disabled={sparkBusy}
                  onClick={() => void handleGenerateSparks("free")}
                >
                  {sparkBusy
                    ? "两步构思中（发散→扩写）…"
                    : activeRaceCount >= 2
                      ? `正交盲选赛马（${activeRaceCount} 家并行）`
                      : "两步盲摇 4 个正交脑洞"}
                </button>
                <button
                  className="btn"
                  disabled={sparkBusy || !hasAnySeed}
                  title={hasAnySeed ? "参考上方填好的种子生成 4 张正交火花卡" : "先填入或生成至少一条种子再使用"}
                  onClick={() => void handleGenerateSparks("seeded")}
                >
                  按当前种子撞火花
                </button>
              </div>
            </section>

            {mixSelection.length > 0 && (
              <div className="mix-bar">
                <span>
                  已选 <strong>{mixSelection.length}/2</strong> 张准备混搭
                  {mixSelection.length === 1 ? "（再挑 1 张）" : ""}
                </span>
                {mixSelection.length === 2 && (
                  <div className="control-row" style={{ flex: 1, justifyContent: "flex-end" }}>
                    <input
                      className="input"
                      style={{ minWidth: 220 }}
                      placeholder="混搭方向（如：用A的危机+B的性格，别用黑话）"
                      value={mixNote}
                      onChange={(e) => setMixNote(e.target.value)}
                    />
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={sparkBusy}
                      onClick={() => void handleMixSparks()}
                    >
                      开始混搭
                    </button>
                  </div>
                )}
                <button className="btn btn-sm btn-ghost" onClick={() => setMixSelection([])}>
                  取消选择
                </button>
              </div>
            )}

            {sparks.length === 0 ? (
              <div className="empty-state">
                <p style={{ fontSize: 16, marginBottom: 8 }}>还没有生成的火花卡</p>
                <p style={{ fontSize: 13, marginBottom: 16 }}>
                  {hasReadyModel
                    ? "直接点上方「自由盲摇 4 个跨题材脑洞」即可开摇，不用填任何种子。"
                    : "先花 30 秒在「多模型与品味」里填入模型 API Key，就可以开摇。"}
                </p>
                {!hasReadyModel && (
                  <button className="btn btn-primary" onClick={() => setTab("settings")}>
                    去填模型 API Key →
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="control-row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                  <div className="control-row" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>
                      本轮最新（{currentCards.length} 张）
                    </strong>
                    {blindMode && (
                      <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>
                        盲选模式已隐藏模型名
                      </span>
                    )}
                  </div>
                  <div className="control-row" style={{ gap: 8 }}>
                    <button
                      className="btn btn-sm"
                      disabled={batchAuditing || currentCards.length === 0}
                      onClick={() => void handleAuditCurrentBatch()}
                    >
                      {batchAuditing ? "体检中…" : "本轮全部体检"}
                    </button>
                    {blindMode && (
                      <button className="btn btn-sm" onClick={() => setRevealModels((v) => !v)}>
                        {revealModels ? "重新隐藏模型名" : "揭晓模型来源"}
                      </button>
                    )}
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        if (window.confirm("确定清空本机保存的全部火花卡记录吗？（已开书的作品和 taste.md 不会受影响）")) {
                          void handleClearSparks();
                        }
                      }}
                    >
                      清空全部
                    </button>
                  </div>
                </div>

                <div className="spark-grid">
                  {currentCards.map((card) => {
                    const isMixed = mixSelection.includes(card.id);
                    const isAuditing = Boolean(auditingIds[card.id]);
                    const isRepairing = Boolean(repairingIds[card.id]);
                    return (
                      <article
                        key={card.id}
                        className={`spark-card ${isMixed ? "selected" : ""} ${card.status === "rejected" ? "rejected" : ""}`}
                      >
                        <div className="spark-head">
                          <div>
                            <div className="control-row" style={{ gap: 6 }}>
                              <span className="badge accent">{card.blindLabel}</span>
                              {card.tags.map((t) => (
                                <span key={t} className="badge">{t}</span>
                              ))}
                              {(revealModels || !blindMode) && (
                                <span className="badge sage">{card.providerName}</span>
                              )}
                              {card.audit && (
                                <span
                                  className={`badge ${
                                    card.audit.verdict === "pass"
                                      ? "sage"
                                      : card.audit.verdict === "fix"
                                        ? "accent"
                                        : "amber"
                                  }`}
                                >
                                  体检 {card.audit.score}/10
                                </span>
                              )}
                              {card.status === "liked" && <span className="badge sage">已立项</span>}
                              {card.status === "rejected" && <span className="badge amber">已毙掉</span>}
                            </div>
                            <h2 className="spark-title">《{displayTitle(card.title)}》</h2>
                            {card.axes && (
                              <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 4 }}>
                                坐标：{card.axes.arena} · {card.axes.driver} · 代价={card.axes.cost} · 长线={card.axes.escalation}
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="spark-hook">{card.hook}</p>
                        <div className="spark-opening">{card.opening200}</div>

                        <div className="spark-meta">
                          <div><strong>第 3 章爽点：</strong>{card.ch3Payoff}</div>
                          <div><strong>核心代价：</strong>{card.costAndLimit}</div>
                          {card.longArcEngine && (
                            <div><strong>长线升级线：</strong>{card.longArcEngine}</div>
                          )}
                          <div><strong>50 章风险：</strong>{card.ch50DeathTrap}</div>
                        </div>

                        {card.audit && (
                          <div
                            style={{
                              marginTop: 10,
                              padding: "10px 12px",
                              borderRadius: 10,
                              fontSize: 12.5,
                              lineHeight: 1.55,
                              background:
                                card.audit.verdict === "pass"
                                  ? "var(--sage-soft)"
                                  : "var(--surface-muted)",
                              border: "1px solid var(--border)",
                            }}
                          >
                            <div style={{ fontWeight: 600, marginBottom: card.audit.issues.length > 0 ? 6 : 0 }}>
                              冷眼体检（{card.audit.auditorName} · {card.audit.score}/10）：{card.audit.summary}
                            </div>
                            {card.audit.issues.map((it, idx) => (
                              <div key={idx} style={{ marginTop: 4, color: "var(--ink-soft)" }}>
                                <span
                                  className={`badge ${it.severity === "high" ? "accent" : "amber"}`}
                                  style={{ marginRight: 6 }}
                                >
                                  {AUDIT_KIND_LABELS[it.kind] ?? it.kind}
                                </span>
                                {it.evidence}
                                <div style={{ fontSize: 12, color: "var(--ink-faint)", paddingLeft: 6 }}>
                                  ↳ 建议：{it.fixHint}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="spark-actions">
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setLaunchTarget(card);
                              setLaunchNote("");
                            }}
                          >
                            就写它 → 一键开书
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={isAuditing}
                            onClick={() => void handleAuditCard(card)}
                          >
                            {isAuditing ? "体检中…" : card.audit ? "重新体检" : "挑刺体检"}
                          </button>
                          {card.audit && card.audit.issues.length > 0 && (
                            <button
                              className="btn btn-sm btn-sage"
                              disabled={isRepairing}
                              onClick={() => void handleRepairCard(card)}
                            >
                              {isRepairing ? "修补中…" : "按挑刺修这张"}
                            </button>
                          )}
                          <button
                            className={`btn btn-sm ${isMixed ? "btn-sage" : ""}`}
                            onClick={() => toggleMix(card.id)}
                          >
                            {isMixed ? "已选混搭" : "加入混搭"}
                          </button>
                          <button
                            className="btn btn-sm btn-ghost"
                            onClick={() => {
                              setRejectTarget(card);
                              setRejectReason("");
                            }}
                          >
                            吐槽
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {historyBatches.length > 0 && (
                  <div style={{ marginTop: 22 }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => setShowHistory((v) => !v)}
                    >
                      {showHistory ? "▼ 收起" : "▶ 展开"} 历史批次（{historyBatches.length} 批 ·{" "}
                      {historyBatches.reduce((sum, b) => sum + b.cards.length, 0)} 张）
                    </button>

                    {showHistory && (
                      <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 18 }}>
                        {historyBatches.map((batch, idx) => (
                          <div key={batch.raceId}>
                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--ink-faint)",
                                marginBottom: 8,
                              }}
                            >
                              历史批次 #{historyBatches.length - idx} · {batch.cards.length} 张 ·{" "}
                              {batch.createdAt ? new Date(batch.createdAt).toLocaleString() : ""}
                            </div>
                            <div className="spark-grid">
                              {batch.cards.map((card) => {
                                const isMixed = mixSelection.includes(card.id);
                                return (
                                  <article
                                    key={card.id}
                                    className={`spark-card ${isMixed ? "selected" : ""} ${card.status === "rejected" ? "rejected" : ""}`}
                                    style={{ opacity: 0.9 }}
                                  >
                                    <div className="spark-head">
                                      <div>
                                        <div className="control-row" style={{ gap: 6 }}>
                                          <span className="badge">{card.blindLabel}</span>
                                          {card.tags.map((t) => (
                                            <span key={t} className="badge">{t}</span>
                                          ))}
                                          <span className="badge sage">{card.providerName}</span>
                                        </div>
                                        <h2 className="spark-title">《{displayTitle(card.title)}》</h2>
                                      </div>
                                    </div>
                                    <p className="spark-hook">{card.hook}</p>
                                    <div className="spark-opening">{card.opening200}</div>
                                    <div className="spark-actions">
                                      <button
                                        className="btn btn-primary btn-sm"
                                        onClick={() => {
                                          setLaunchTarget(card);
                                          setLaunchNote("");
                                        }}
                                      >
                                        就写它 → 一键开书
                                      </button>
                                      <button
                                        className={`btn btn-sm ${isMixed ? "btn-sage" : ""}`}
                                        onClick={() => toggleMix(card.id)}
                                      >
                                        {isMixed ? "已选混搭" : "加入混搭"}
                                      </button>
                                      <button
                                        className="btn btn-sm btn-ghost"
                                        onClick={() => {
                                          setRejectTarget(card);
                                          setRejectReason("");
                                        }}
                                      >
                                        吐槽
                                      </button>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* ==================== TAB 2: BOOKS ==================== */}
        {tab === "books" && (
          <div className="books-layout">
            <aside className="panel">
              <h3>作品与章节</h3>
              <div className="control-row" style={{ marginBottom: 12 }}>
                <input
                  className="input"
                  style={{ width: "100%", fontSize: 13 }}
                  placeholder="快速新建书名…"
                  value={newBookTitle}
                  onChange={(e) => setNewBookTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateBook();
                  }}
                />
                <button className="btn btn-sm" style={{ width: "100%" }} onClick={() => void handleCreateBook()}>
                  ＋ 新建空白书
                </button>
              </div>

              {(state?.books ?? []).map((b) => (
                <button
                  key={b.slug}
                  className={`list-item ${activeBook?.book.slug === b.slug ? "active" : ""}`}
                  onClick={() => void selectBook(b.slug)}
                >
                  <span className="list-item-title">《{b.title}》</span>
                  <span className="list-item-sub">
                    {b.chapterCount} 章 · {b.totalWords} 字
                  </span>
                </button>
              ))}

              {activeBook && (
                <>
                  <h3 style={{ marginTop: 18 }}>目录</h3>
                  {activeBook.chapters.map((ch) => (
                    <button
                      key={ch.id}
                      className={`list-item ${ch.id === activeChapterId ? "active" : ""}`}
                      onClick={() => selectChapter(ch.id)}
                    >
                      <span className="list-item-title">
                        第{ch.chapter_no}章 {ch.title}
                      </span>
                      <span className="list-item-sub">
                        {ch.word_count} 字 · v{ch.rev}
                      </span>
                    </button>
                  ))}
                  <div className="control-row" style={{ marginTop: 10 }}>
                    <input
                      className="input"
                      style={{ width: "100%", fontSize: 13 }}
                      placeholder="新章标题…"
                      value={newChapterTitle}
                      onChange={(e) => setNewChapterTitle(e.target.value)}
                    />
                    <button className="btn btn-sm" style={{ width: "100%" }} onClick={() => void handleCreateChapter()}>
                      ＋ 新建章节
                    </button>
                    <button className="btn btn-sm btn-ghost" style={{ width: "100%" }} onClick={() => void handleExportBook()}>
                      导出整书 Markdown
                    </button>
                  </div>
                </>
              )}
            </aside>

            <section className="panel">
              {!activeBook || !activeChapter ? (
                <div className="empty-state">
                  <p>还没有打开的章节</p>
                  <button className="btn btn-primary" onClick={() => setTab("spark")}>
                    去灵感发散台一键开书
                  </button>
                </div>
              ) : (
                <>
                  <div className="editor-header">
                    <input
                      className="editor-title-input"
                      value={editTitle}
                      onChange={(e) => {
                        setEditTitle(e.target.value);
                        setDirty(true);
                      }}
                    />
                    <span className={`badge ${dirty ? "amber" : "sage"}`}>
                      {dirty ? "未保存" : `已落盘 v${activeChapter.rev}`}
                    </span>
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={savingChapter}
                      onClick={() => void handleSaveChapter()}
                    >
                      {savingChapter ? "保存中…" : "保存 (Ctrl+S)"}
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-faint)", marginBottom: 12 }}>
                    磁盘副本：{activeChapter.md_path || "保存后生成"} · {editContent.replace(/\s+/g, "").length} 字
                  </div>
                  <textarea
                    className="editor-textarea"
                    placeholder="正文从这里开始……每按一次 Ctrl+S 都会原子落盘成你本机干净的 Markdown 文件。"
                    value={editContent}
                    onChange={(e) => {
                      setEditContent(e.target.value);
                      setDirty(true);
                    }}
                  />
                </>
              )}
            </section>

            <aside className="panel">
              <h3>故事记忆卡（自动整理）</h3>
              {!activeBook ? (
                <p style={{ fontSize: 13, color: "var(--ink-faint)" }}>选择一本书后查看设定与章纲。</p>
              ) : (
                <>
                  {activeBook.contract && (
                    <div className="mem-section">
                      <div className="mem-card">
                        <strong>核心脑洞</strong>
                        {activeBook.contract.hook}
                      </div>
                      <div className="mem-card">
                        <strong>主角欲望 / 缺陷</strong>
                        {activeBook.contract.protagonist_desire} / {activeBook.contract.protagonist_flaw}
                      </div>
                      <div className="mem-card">
                        <strong>首位对手</strong>
                        {activeBook.contract.antagonist}
                      </div>
                    </div>
                  )}

                  {activeBook.plans.length > 0 && (
                    <div className="mem-section">
                      <h3>前 3 章章纲（规划态）</h3>
                      {activeBook.plans.map((pl) => (
                        <div key={pl.id} className="mem-card">
                          <strong>第{pl.chapter_no ?? "?"}章 {pl.title}</strong>
                          <div>目标：{pl.goal}</div>
                          <div>转折：{pl.turn}</div>
                          <div>钩子：{pl.hook}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeBook.entities.length > 0 && (
                    <div className="mem-section">
                      <h3>人物 / 规则 / 地点</h3>
                      {activeBook.entities.map((ent) => (
                        <div key={ent.id} className="mem-card">
                          <strong>
                            {ent.name}{" "}
                            <span className="badge">{ENTITY_KIND_LABELS[ent.kind] ?? ent.kind}</span>{" "}
                            {ent.canon_level === "fog" && <span className="badge amber">留白</span>}
                            {ent.canon_level === "hard" && <span className="badge accent">铁律</span>}
                          </strong>
                          <div>{ent.public_brief}</div>
                          {ent.scope !== "global" && (
                            <div style={{ fontSize: 11, color: "var(--ink-faint)" }}>作用域：{ent.scope}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {activeBook.promises.length > 0 && (
                    <div className="mem-section">
                      <h3>期待与暗线伏笔</h3>
                      {activeBook.promises.map((pr) => (
                        <div key={pr.id} className="mem-card">
                          <strong>
                            {pr.title}{" "}
                            <span className={`badge ${pr.kind === "foreshadow" ? "amber" : "sage"}`}>
                              {pr.kind === "foreshadow" ? "暗线伏笔" : `期待 ${pr.heat}/5`}
                            </span>
                            {pr.clue_quote_status === "needs_review" && (
                              <span className="badge accent">引文待复核</span>
                            )}
                          </strong>
                          <div>{pr.detail || pr.target_hint}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </aside>
          </div>
        )}

        {/* ==================== TAB 3: SETTINGS ==================== */}
        {tab === "settings" && draftModels && state && (
          <div className="settings-grid">
            <section className="panel">
              <div className="control-row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>多家模型 API 配置（OpenAI 兼容）</h3>
                <button className="btn btn-primary btn-sm" onClick={() => void handleSaveModels()}>
                  保存全部配置
                </button>
              </div>
              <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
                {directMode
                  ? "当前为「浏览器直连 API」：API Key 仅保存在你的浏览器 localStorage，请求直连模型厂商，不经过云端沙箱。"
                  : `当前为「本地后端转发」：API Key 仅保存在本机 ${state.libraryDir}/models.json（0600 权限），留空保存不会覆盖原密钥。`}
              </p>

              <div className="control-row" style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 10, background: directMode ? "var(--sage-soft)" : "var(--surface-muted)" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={directMode}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setDirectMode(next);
                      saveBrowserDirectMode(next);
                      showToast(
                        next
                          ? "已切换为浏览器直连 API（适合 Arena 预览）"
                          : "已切换为本地后端转发（适合在你自己电脑运行）",
                        "info",
                      );
                    }}
                  />
                  浏览器直连 API（Arena 预览必开 · Key 不经云端后端）
                </label>
              </div>

              {draftModels.providers.map((p) => {
                const tr = testResults[p.id];
                const isRaced = draftModels.raceProviderIds.includes(p.id);
                return (
                  <div key={p.id} className="provider-card">
                    <div className="control-row" style={{ justifyContent: "space-between" }}>
                      <strong>{p.name}</strong>
                      <div className="control-row" style={{ gap: 6 }}>
                        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={isRaced}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...draftModels.raceProviderIds, p.id]
                                : draftModels.raceProviderIds.filter((id) => id !== p.id);
                              setDraftModels({ ...draftModels, raceProviderIds: next });
                            }}
                          />
                          参与盲选赛马
                        </label>
                        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={p.enabled}
                            onChange={(e) => updateProvider(p.id, { enabled: e.target.checked })}
                          />
                          启用
                        </label>
                        {draftModels.providers.length > 1 && (
                          <button className="btn btn-sm btn-ghost" onClick={() => removeProvider(p.id)}>
                            删除
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="field-grid">
                      <div className="field">
                        <label>显示名称</label>
                        <input
                          className="input"
                          value={p.name}
                          onChange={(e) => updateProvider(p.id, { name: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>模型 ID（可按你的平台实际名称修改）</label>
                        <input
                          className="input"
                          placeholder="如 deepseek-v4.1-flash / deepseek-chat"
                          value={p.model}
                          onChange={(e) => updateProvider(p.id, { model: e.target.value })}
                        />
                      </div>
                    </div>

                    <div className="field-grid">
                      <div className="field">
                        <label>Base URL</label>
                        <input
                          className="input"
                          value={p.baseUrl}
                          onChange={(e) => updateProvider(p.id, { baseUrl: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>
                          API Key{" "}
                          {directMode
                            ? browserKeys[p.id]
                              ? `（浏览器已存：${browserKeys[p.id]!.slice(0, 4)}…${browserKeys[p.id]!.slice(-4)}）`
                              : ""
                            : p.hasKey && p.keyPreview
                              ? `（已保存：${p.keyPreview}）`
                              : ""}
                        </label>
                        <input
                          className="input"
                          type="password"
                          placeholder={
                            p.preset === "ollama"
                              ? "本地 Ollama 可留空"
                              : (directMode ? Boolean(browserKeys[p.id]) : p.hasKey)
                                ? "留空保持原 Key"
                                : "sk-..."
                          }
                          value={p.apiKeyDraft ?? ""}
                          onChange={(e) => updateProvider(p.id, { apiKeyDraft: e.target.value })}
                        />
                      </div>
                    </div>

                    <div className="control-row" style={{ justifyContent: "space-between" }}>
                      <button
                        className="btn btn-sm"
                        disabled={testingId === p.id}
                        onClick={() => void handleTestProvider(p)}
                      >
                        {testingId === p.id ? "测试中…" : "测试连通性"}
                      </button>
                      {tr && (
                        <span style={{ fontSize: 12, color: tr.ok ? "var(--sage)" : "#9c2b23" }}>
                          {tr.msg}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              <div className="control-row" style={{ marginBottom: 20 }}>
                <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>添加模型：</span>
                {(Object.keys(state.presets) as ProviderPresetKey[]).map((key) => (
                  <button key={key} className="btn btn-sm" onClick={() => addProvider(key)}>
                    ＋ {state.presets[key].label}
                  </button>
                ))}
              </div>

              <h3>任务槽位分配</h3>
              <div className="field-grid">
                {(Object.keys(ROLE_LABELS) as ModelRole[]).map((role) => (
                  <div key={role} className="field">
                    <label>{ROLE_LABELS[role]}</label>
                    <select
                      className="select"
                      value={draftModels.roles[role] ?? ""}
                      onChange={(e) =>
                        setDraftModels({
                          ...draftModels,
                          roles: { ...draftModels.roles, [role]: e.target.value || null },
                        })
                      }
                    >
                      {draftModels.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.model || "未填"})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </section>

            <section className="panel">
              <div className="control-row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>我的品味记忆（taste.md）</h3>
                <button className="btn btn-primary btn-sm" onClick={() => void handleSaveTaste()}>
                  保存品味
                </button>
              </div>
              <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
                每次点击「太俗了」「一键开书」都会自动沉淀到这里，并注入后续所有构思请求。
              </p>
              <textarea
                className="textarea"
                style={{ width: "100%", minHeight: 420, fontSize: 13.5, lineHeight: 1.7 }}
                value={tasteDraft}
                onChange={(e) => setTasteDraft(e.target.value)}
              />
            </section>
          </div>
        )}
      </main>

      {/* Launch Book Modal */}
      {launchTarget && (
        <div className="modal-backdrop" onClick={() => !launchBusy && setLaunchTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>一键开书：《{displayTitle(launchTarget.title)}》</h2>
            <p style={{ fontSize: 13.5, color: "var(--ink-soft)", marginTop: 0 }}>
              AI 会一次性为你起草：核心设定卡、4–6 个最小世界/人物卡（含留白悬念）、前 3 章章纲、以及第一章 400 字开篇正文——全部落地到本机 SQLite 和 Markdown 文件。
            </p>
            <textarea
              className="textarea"
              style={{ width: "100%", minHeight: 90, marginBottom: 14 }}
              placeholder="可选：给开书策划一句修改意见（如：把背景改现代都市 / 主角更腹黑一点 / 别写宗门大比）"
              value={launchNote}
              onChange={(e) => setLaunchNote(e.target.value)}
            />
            <div className="control-row" style={{ justifyContent: "flex-end" }}>
              <button className="btn" disabled={launchBusy} onClick={() => setLaunchTarget(null)}>
                取消
              </button>
              <button className="btn btn-primary" disabled={launchBusy} onClick={() => void handleConfirmLaunch()}>
                {launchBusy ? "正在组装开书包（约 15–30s）…" : "确认开书"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject & Taste Feedback Modal */}
      {rejectTarget && (
        <div className="modal-backdrop" onClick={() => setRejectTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>毙掉《{displayTitle(rejectTarget.title)}》</h2>
            <p style={{ fontSize: 13.5, color: "var(--ink-soft)", marginTop: 0 }}>
              写一句吐槽（可空），它会自动记进 <code>taste.md</code>，让下次生成更懂你。
            </p>
            <input
              className="input"
              style={{ width: "100%", marginBottom: 14 }}
              placeholder="例如：太像系统爽文 / 开头没冲突 / 主角动机太假"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <div className="control-row" style={{ justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => setRejectTarget(null)}>
                算了
              </button>
              <button className="btn btn-primary" onClick={() => void handleConfirmReject()}>
                记入品味并毙掉
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`toast-bar ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
