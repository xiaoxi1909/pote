import { useCallback, useEffect, useMemo, useState } from "react";
import {
  browserAuditSpark,
  browserBuildLaunchPack,
  browserDistillFragment,
  browserGenerateAiSeeds,
  browserGenerateSparks,
  browserGrowSeed,
  browserMixSparks,
  browserPulseSparks,
  browserRepairSpark,
  browserTestProvider,
  clearBrowserTraces,
  getEffectiveBrowserKey,
  listBrowserTraces,
  loadBrowserDirectMode,
  loadBrowserKeys,
  saveBrowserDirectMode,
  saveBrowserKey,
} from "./browser-ai";
import { DirectorView } from "./DirectorView";
import { FanqiePanel } from "./FanqiePanel";
import { MaterialSearchSettings } from "./MaterialSearchSettings";
import { MaterialPicker } from "./MaterialPicker";
import { TraceDrawer } from "./TraceDrawer";
import {
  api,
  type AiTraceEntry,
  type AppStatePayload,
  type BookDetail,
  type BookSummary,
  type DistillResult,
  type DistilledTension,
  type EntryMode,
  type LivingSeed,
  type ModelRole,
  type ProviderPresetKey,
  type PublicModelProvider,
  type PublicModelsConfig,
  type SeedTriple,
  type SparkAudit,
  type SparkCard,
} from "./types";

type TabKey = "spark" | "books" | "fanqie" | "settings";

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

  // Spark / Refraction Studio state
  const [entryMode, setEntryMode] = useState<EntryMode>("emotion");
  const [entryText, setEntryText] = useState("");
  const [useOrthogonalAxes, setUseOrthogonalAxes] = useState(false);
  const [distillBusy, setDistillBusy] = useState(false);
  const [distillResult, setDistillResult] = useState<DistillResult | null>(null);
  const [selectedTensionId, setSelectedTensionId] = useState<string | null>(null);
  const [livingSeeds, setLivingSeeds] = useState<LivingSeed[]>([]);
  const [pulseBusy, setPulseBusy] = useState(false);
  const [growingIds, setGrowingIds] = useState<Record<string, boolean>>({});
  const [seeds, setSeeds] = useState<SeedTriple>({
    role: "",
    rule: "",
    emotion: "",
  });
  const [locked, setLocked] = useState<Partial<Record<keyof SeedTriple, boolean>>>({});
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
  const [selectedGenres, setSelectedGenres] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem("novelos_spark_genres");
      if (saved) {
        const arr = JSON.parse(saved) as unknown;
        if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === "string");
      }
    } catch {
      // ignore storage errors
    }
    return ["都市脑洞", "玄幻脑洞"];
  });
  const toggleGenre = (g: string) => {
    setSelectedGenres((prev) => {
      const next = prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g];
      try {
        window.localStorage.setItem("novelos_spark_genres", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  const clearGenres = () => {
    setSelectedGenres([]);
    try {
      window.localStorage.setItem("novelos_spark_genres", "[]");
    } catch {
      // ignore
    }
  };
  const selectedGenreStr = selectedGenres.join("、");
  const [skipTaste, setSkipTaste] = useState(true);
  const [moodHint, setMoodHint] = useState("");
  const EMOTION_OPTIONS = [
    "苦难逆袭",
    "满级碾压",
    "捡漏暴富",
    "躺平迪化",
    "苟道稳健",
    "幕后操盘",
    "解谜黑幕",
    "护短救赎",
    "搞怪整活",
    "宿敌智斗",
  ] as const;
  const BRAINHOLE_MODE_OPTIONS = [
    "繁殖型外挂",
    "直给爽感派",
    "奇观公理反转",
  ] as const;
  const [selectedEmotions, setSelectedEmotions] = useState<string[]>([]);
  const [selectedBrainholeModes, setSelectedBrainholeModes] = useState<string[]>([]);
  const toggleEmotion = (em: string) => {
    setSelectedEmotions((prev) =>
      prev.includes(em) ? prev.filter((x) => x !== em) : [...prev, em],
    );
  };
  const toggleBrainholeMode = (bm: string) => {
    setSelectedBrainholeModes((prev) =>
      prev.includes(bm) ? prev.filter((x) => x !== bm) : [...prev, bm],
    );
  };
  const [wildBusy, setWildBusy] = useState(false);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState<string[]>([]);
  const [wildResult, setWildResult] = useState<{
    fresh: Array<{
      id: string;
      genre: string;
      hookLabel: string;
      spark: string;
      firstAction: string;
      tone: string;
      brainholeType?: string;
      anchor: string;
      twist: string;
      worldOrder?: string;
      boon?: string;
      bane?: string;
      witness?: string;
      assetLedger?: string;
      opponentInterest?: string;
      seat?: string;
      freshnessScore: number;
      noveltyScore?: number;
      longevityScore?: number;
      brainholeRule?: string;
      ruleType?: string;
      halfRule?: string;
      repeatLoop?: string;
      originPath?: string;
      node?: string;
      understandScore?: number;
      agencyScore?: number;
      limitScore?: number;
      stabilityScore?: number;
      marketScore?: number;
      engine?: string;
      cost?: string;
      escalationAxis?: string;
      verdict: string;
      killed: boolean;
    }>;
    killed: Array<{
      id: string;
      genre: string;
      hookLabel: string;
      spark: string;
      firstAction: string;
      tone: string;
      brainholeType?: string;
      anchor: string;
      twist: string;
      worldOrder?: string;
      boon?: string;
      bane?: string;
      witness?: string;
      assetLedger?: string;
      opponentInterest?: string;
      seat?: string;
      freshnessScore: number;
      noveltyScore?: number;
      longevityScore?: number;
      brainholeRule?: string;
      ruleType?: string;
      halfRule?: string;
      repeatLoop?: string;
      originPath?: string;
      node?: string;
      understandScore?: number;
      agencyScore?: number;
      limitScore?: number;
      stabilityScore?: number;
      marketScore?: number;
      engine?: string;
      cost?: string;
      escalationAxis?: string;
      verdict: string;
      killed: boolean;
    }>;
  } | null>(null);
  const [seenWildAnchors, setSeenWildAnchors] = useState<string[]>([]);
  // v8 历史尺子：作者亲手选中/毙掉的卡（localStorage 持久化，喂回生成端当 few-shot）
  const [wildLiked, setWildLiked] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("novelos.wildLiked.v1") ?? "[]") as string[]; } catch { return []; }
  });
  const [wildDisliked, setWildDisliked] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("novelos.wildDisliked.v1") ?? "[]") as string[]; } catch { return []; }
  });
  const [hiddenWildIds, setHiddenWildIds] = useState<string[]>([]);
  const rememberWildExample = (kind: "liked" | "disliked", w: { hookLabel: string; spark: string; engine?: string; boon?: string; bane?: string; brainholeRule?: string; halfRule?: string; repeatLoop?: string; node?: string }) => {
    const line = `${w.hookLabel}：${w.spark}${w.brainholeRule ? `（规则：${w.brainholeRule.slice(0, 34)}｜限制：${(w.halfRule ?? "").slice(0, 22)}｜循环：${(w.repeatLoop ?? "").slice(0, 22)}）` : w.boon ? `（双面：${w.boon.slice(0, 26)}／${(w.bane ?? "").slice(0, 26)}）` : ""}${w.node ? `｜节点：${w.node.slice(0, 28)}` : ""}${w.engine ? `（引擎：${w.engine.slice(0, 40)}）` : ""}`;
    if (kind === "liked") {
      setWildLiked((prev) => {
        const next = [...prev.filter((x) => x !== line), line].slice(-12);
        try { localStorage.setItem("novelos.wildLiked.v1", JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    } else {
      setWildDisliked((prev) => {
        const next = [...prev.filter((x) => x !== line), line].slice(-12);
        try { localStorage.setItem("novelos.wildDisliked.v1", JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    }
  };
  const [feedback, setFeedback] = useState("");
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

  // Live AI trace / observability state
  const [traceOpen, setTraceOpen] = useState(false);
  const [traces, setTraces] = useState<AiTraceEntry[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [directorBusy, setDirectorBusy] = useState(false);
  const [newBookGenre, setNewBookGenre] = useState("");
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [cardDraft, setCardDraft] = useState<SparkCard | null>(null);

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

  const anyAiBusy = useMemo(
    () =>
      distillBusy ||
      wildBusy ||
      pulseBusy ||
      sparkBusy ||
      seedBusy ||
      launchBusy ||
      directorBusy ||
      batchAuditing ||
      testingId !== null ||
      Object.values(growingIds).some(Boolean) ||
      Object.values(auditingIds).some(Boolean) ||
      Object.values(repairingIds).some(Boolean),
    [
      distillBusy,
      wildBusy,
      pulseBusy,
      sparkBusy,
      seedBusy,
      launchBusy,
      directorBusy,
      batchAuditing,
      testingId,
      growingIds,
      auditingIds,
      repairingIds,
    ],
  );

  const fetchTraces = useCallback(async () => {
    if (directMode) {
      setTraces(listBrowserTraces());
      return;
    }
    try {
      const res = await api<{ traces: AiTraceEntry[] }>("/api/logs");
      setTraces(res.traces);
    } catch {
      // keep existing logs on transient network hiccup
    }
  }, [directMode]);

  const handleClearTraces = useCallback(async () => {
    if (directMode) {
      clearBrowserTraces();
      setTraces([]);
      return;
    }
    try {
      await api("/api/logs", { method: "DELETE" });
      setTraces([]);
    } catch (err) {
      showToast((err as Error).message, "error");
    }
  }, [directMode, showToast]);

  // Poll logs ONLY while busy or drawer is open (zero idle overhead!)
  useEffect(() => {
    if (!traceOpen && !anyAiBusy) return;
    void fetchTraces();
    const poll = setInterval(() => {
      void fetchTraces();
      setNowMs(Date.now());
    }, 750);
    return () => clearInterval(poll);
  }, [traceOpen, anyAiBusy, fetchTraces]);

  const runningTraces = useMemo(
    () => traces.filter((t) => t.status === "running"),
    [traces],
  );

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

  const selectChapter = (chapterOrId: string | BookDetail["chapters"][number]) => {
    const ch =
      typeof chapterOrId === "string"
        ? activeBook?.chapters.find((c) => c.id === chapterOrId)
        : chapterOrId;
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

  const activeEntryMeta = state?.entryModes?.[entryMode];

  const handleDistill = async () => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key", "error");
      setTab("settings");
      return;
    }
    if (!entryText.trim()) {
      showToast("请先在输入框里丢一句真实碎片（或点下方快捷示例）", "error");
      return;
    }
    setDistillBusy(true);
    try {
      let res: DistillResult;
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        res = await browserDistillFragment(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          entryText,
          tasteDraft || state.taste,
        );
      } else {
        res = await api<DistillResult>("/api/sparks/distill", {
          method: "POST",
          body: JSON.stringify({ rawFragment: entryText }),
        });
      }
      setDistillResult(res);
      setSelectedTensionId(res.tensions[0]?.id ?? null);
      showToast(
        `已物理剥离 ${res.strippedNouns.length} 个原词，抽出了 ${res.tensions.length} 股行为张力！选一条即可二跳联想`,
        "ok",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setDistillBusy(false);
    }
  };

  const handleWildSparks = async (extraMood?: string) => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key", "error");
      setTab("settings");
      return;
    }
    if (directMode) {
      showToast("野火种盲盒（主角规则＋半条限制＋重复循环先行）目前需走本地服务模式（关闭右上角浏览器直连）", "error");
      return;
    }
    setWildBusy(true);
    try {
      const res = await api<{
        fresh: NonNullable<typeof wildResult>["fresh"];
        killed: NonNullable<typeof wildResult>["killed"];
      }>("/api/sparks/wild", {
        method: "POST",
        body: JSON.stringify({
          genres: selectedGenres.length > 0 ? selectedGenres : ["都市脑洞", "玄幻脑洞"],
          count: 15,
          avoidAnchors: seenWildAnchors.slice(-72),
          ...(selectedEmotions.length > 0 ? { emotionKeys: selectedEmotions } : {}),
          ...(selectedBrainholeModes.length > 0 ? { brainholeModes: selectedBrainholeModes } : {}),
          // v8: emotion/mode chips are now soft preferences in the hint, not slot assignments
          moodHint: [
            extraMood ?? moodHint,
            selectedEmotions.length > 0 ? `偏好情绪方向：${selectedEmotions.join("、")}（仅倾向，不要硬凑）` : "",
            selectedBrainholeModes.length > 0 ? `偏好打开方式：${selectedBrainholeModes.join("、")}（仅倾向）` : "",
          ].filter(Boolean).join("；") || undefined,
          ...(selectedMaterialIds.length > 0 ? { materialIds: selectedMaterialIds } : {}),
          ...(wildLiked.length > 0 ? { likedExamples: wildLiked.slice(-3) } : {}),
          ...(wildDisliked.length > 0 ? { dislikedExamples: wildDisliked.slice(-3) } : {}),
        }),
      });
      setWildResult(res);
      setSeenWildAnchors((prev) => [
        ...prev.slice(-60),
        ...res.fresh.map((x) => x.anchor),
        ...res.killed.map((x) => x.anchor),
      ]);
      showToast(
        `真脑洞三件套（规则句＋半条限制＋重复循环）先行生成 ${res.fresh.length + res.killed.length} 条火种 → 五维责编已毙掉 ${res.killed.length} 条，留下 ${res.fresh.length} 条${wildLiked.length || wildDisliked.length ? "（已结合你的历史品味）" : ""}！`,
        "ok",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setWildBusy(false);
    }
  };

  const handlePromoteWildSpark = async (w: NonNullable<typeof wildResult>["fresh"][number]) => {
    const tempSeed: LivingSeed = {
      id: w.id,
      entryMode: "concept",
      sourceNote: `野火种v12真脑洞（${w.genre} · ${w.ruleType ?? "规则"}）规则：${w.brainholeRule ?? w.spark}｜限制：${w.halfRule ?? "—"}｜循环：${w.repeatLoop ?? "—"}｜节点：${w.node ?? "—"}`,
      title: w.hookLabel,
      oneLiner: w.spark,
      aliveFactor: w.verdict,
      arenaHint: w.genre,
      threeDoors: [
        `初期：${w.firstAction}`,
        "中期：顺着这条反常规则滚大利益、代价与势力博弈",
        "后期：掀开这个异变背后的更大世界真相",
      ],
      tags: [w.genre, w.hookLabel, ...(w.ruleType ? [w.ruleType] : [])],
      providerId: "wild",
      providerName: "野火种盲盒",
      modelName: "",
      createdAt: new Date().toISOString(),
    };
    rememberWildExample("liked", w);
    await handleGrowSeed(tempSeed);
  };

  const handlePulse = async (overrideTension?: DistilledTension) => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key", "error");
      setTab("settings");
      return;
    }
    const chosenTension =
      entryMode === "refract"
        ? overrideTension ??
          distillResult?.tensions.find((t) => t.id === selectedTensionId)
        : undefined;
    if (entryMode === "refract" && !chosenTension) {
      showToast("请先点「① 去字面抽味道」，再选一条你想折射的张力", "error");
      return;
    }
    setPulseBusy(true);
    try {
      let nextSeeds: LivingSeed[];
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        nextSeeds = await browserPulseSparks(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          {
            entryMode,
            ...(entryMode !== "refract" ? { inputText: entryText } : {}),
            ...(chosenTension ? { distilledTension: chosenTension } : {}),
            ...(selectedGenreStr ? { genre: selectedGenreStr } : {}),
            moodHint,
            skipTaste,
            taste: tasteDraft || state.taste,
          },
        );
      } else {
        const res = await api<{ seeds: LivingSeed[] }>("/api/sparks/pulse", {
          method: "POST",
          body: JSON.stringify({
            entryMode,
            ...(entryMode !== "refract" ? { inputText: entryText } : {}),
            ...(chosenTension ? { distilledTension: chosenTension } : {}),
            ...(selectedGenreStr ? { genre: selectedGenreStr } : {}),
            moodHint,
            skipTaste,
            useOrthogonalAxes,
          }),
        });
        nextSeeds = res.seeds;
      }
      setLivingSeeds(nextSeeds);
      showToast(
        entryMode === "refract"
          ? `二跳联想完成！原文词已彻底隔离，跳出 ${nextSeeds.length} 粒全新活籽`
          : `已孵化 ${nextSeeds.length} 粒故事活籽，点顺眼的那粒「长成完整提案」`,
        "ok",
      );
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setPulseBusy(false);
    }
  };

  const handleGrowSeed = async (seed: LivingSeed) => {
    if (!hasReadyModel) {
      showToast("请先去「多模型与品味」填入 API Key", "error");
      return;
    }
    setGrowingIds((prev) => ({ ...prev, [seed.id]: true }));
    try {
      let card: SparkCard;
      if (directMode && state) {
        const primary =
          configuredProviders.find((p) => p.id === state.models.roles.spark) ??
          configuredProviders[0];
        if (!primary) throw new Error("请先配置至少一家模型 API Key");
        card = await browserGrowSeed(
          primary,
          getEffectiveBrowserKey(primary, browserKeys),
          seed,
          feedback,
          tasteDraft || state.taste,
        );
        await api("/api/sparks/save", {
          method: "POST",
          body: JSON.stringify({ cards: [card] }),
        }).catch(() => {});
      } else {
        const res = await api<{ card: SparkCard }>("/api/sparks/grow", {
          method: "POST",
          body: JSON.stringify({ seed, extraNote: feedback }),
        });
        card = res.card;
      }
      setSparks((prev) => [card, ...prev].slice(0, 60));
      setCurrentRaceId(card.raceId);
      setShowHistory(false);
      showToast(`《${displayTitle(card.title)}》已长成完整提案（含三段门 50 章检验）`, "ok");
    } catch (err) {
      showToast((err as Error).message, "error");
    } finally {
      setGrowingIds((prev) => ({ ...prev, [seed.id]: false }));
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
            realSlice: entryText,
            recentCards: sparks,
            mode: effectiveMode,
            ...(selectedGenreStr ? { genre: selectedGenreStr } : {}),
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
            realSlice: entryText,
            mode: effectiveMode,
            ...(selectedGenreStr ? { genre: selectedGenreStr } : {}),
            moodHint,
            feedback,
            useOrthogonalAxes,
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

  const handleSaveCardEdit = async () => {
    if (!cardDraft) return;
    const saved: SparkCard = { ...cardDraft, title: displayTitle(cardDraft.title) };
    setSparks((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
    setEditingCardId(null);
    setCardDraft(null);
    try {
      await api("/api/sparks/update", {
        method: "POST",
        body: JSON.stringify({ cardId: saved.id, card: saved }),
      });
      showToast(`已保存手改《${saved.title}》`, "ok");
    } catch {
      showToast("已更新界面；如在纯浏览器模式下刷新前记得开书", "info");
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
            className={`nav-tab ${tab === "fanqie" ? "active" : ""}`}
            onClick={() => setTab("fanqie")}
          >
            番茄数据
          </button>
          <button
            className={`nav-tab ${tab === "settings" ? "active" : ""}`}
            onClick={() => setTab("settings")}
          >
            多模型与品味
          </button>
        </nav>

        <div className="control-row" style={{ gap: 8 }}>
          <button
            className={`status-pill ${runningTraces.length > 0 ? "warn" : ""}`}
            onClick={() => {
              void fetchTraces();
              setTraceOpen(true);
            }}
            title="打开 AI 运行透视台（实时查看 Prompt、思考过程、耗时与 Token）"
          >
            <span className="dot" />
            {runningTraces.length > 0
              ? `运行中 ${Math.max(0, Math.floor((nowMs - runningTraces[0]!.startedMs) / 1000))}s · ${runningTraces[0]!.label}`
              : `运行日志${traces.length > 0 ? ` (${traces.length})` : ""}`}
          </button>

          <button
            className={`status-pill ${hasReadyModel ? "ok" : "warn"}`}
            onClick={() => setTab("settings")}
          >
            <span className="dot" />
            {hasReadyModel
              ? `已就绪 ${configuredProviders.length} 家模型${activeRaceCount >= 2 ? " · 盲选赛马" : ""}`
              : "点击配置 API Key"}
          </button>
        </div>
      </header>

      {runningTraces.length > 0 && !traceOpen && (
        <div
          style={{
            background: "var(--surface-muted)",
            borderBottom: "1px solid var(--border)",
            padding: "8px 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 12.5,
            gap: 12,
          }}
        >
          <span>
            正在调用 <strong>{runningTraces[0]!.providerName}</strong>（<code>{runningTraces[0]!.model}</code>）执行{" "}
            <strong>{runningTraces[0]!.label}</strong> · 已耗时{" "}
            <strong>{Math.max(0, (nowMs - runningTraces[0]!.startedMs) / 1000).toFixed(1)}s</strong>
            {runningTraces.length > 1 ? `（另有 ${runningTraces.length - 1} 个并行请求）` : ""}
          </span>
          <button
            className="btn btn-sm"
            onClick={() => {
              void fetchTraces();
              setTraceOpen(true);
            }}
          >
            展开透视台
          </button>
        </div>
      )}

      <main className="page">
        {/* ==================== TAB 1: STORY REFRACTION STUDIO ==================== */}
        {tab === "spark" && (
          <>
            <div className="hero-intro">
              <h1>第 1 层只做一件事：炸出一句让你“卧槽/哈哈”的野火种</h1>
              <p>
                <strong>灵感不是大纲！</strong>用<strong>「具体生活/修行锚点 × 反常机制」</strong>程序碰撞 16 组全新组合，再交给<strong>冷血毒舌责编</strong>当场毙掉老梗——留下的每一条都不超过 45 字，<strong>你挑中真心动的那 1 句，才往下长成书。</strong>
              </p>
            </div>

            {/* ==================== WILD SPARK BLIND-BOX (Anti-cliché 2-Pass!) ==================== */}
            <section className="seed-panel" style={{ borderColor: "var(--accent)", background: "var(--surface)" }}>
              <div className="row-between" style={{ gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                <div>
                  <strong style={{ fontSize: 15 }}>⚡ 野火种盲盒（随机碰撞 16 组 → 毒舌责编毙老梗）</strong>
                  <span style={{ fontSize: 12, color: "var(--ink-faint)", marginLeft: 8 }}>
                    彻底脱离碎片/旧书味/三段论大纲，只出 20–48 字有画面的反常瞬间
                  </span>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={wildBusy}
                  onClick={() => void handleWildSparks()}
                >
                  {wildBusy ? "正在碰撞 16 组并冷血筛稿…" : wildResult ? "换一批全新碰撞（去重）" : "来 1 盒野火种盲盒"}
                </button>
              </div>

              <div className="control-row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "var(--ink-soft)", fontWeight: 600 }}>赛道：</span>
                {GENRE_OPTIONS.map((g) => {
                  const active = selectedGenres.includes(g);
                  return (
                    <button
                      key={`wild-${g}`}
                      type="button"
                      className="chip"
                      style={
                        active
                          ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)", fontWeight: 600 }
                          : undefined
                      }
                      onClick={() => toggleGenre(g)}
                    >
                      {active ? "✓ " : ""}
                      {g}
                    </button>
                  );
                })}
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 180, fontSize: 12.5, padding: "5px 10px" }}
                  placeholder="可选味道（如：轻松不憋屈 / 节奏飞快 / 烟火气浓）"
                  value={moodHint}
                  onChange={(e) => setMoodHint(e.target.value)}
                />
              </div>

              <details style={{ marginTop: 8 }}>
                <summary style={{ fontSize: 12, color: "var(--ink-faint)", cursor: "pointer" }}>
                  筛选情绪底盘（10 大类，不选则全轮转）& 脑洞引擎（3 大类，不选则混出）
                  {(selectedEmotions.length > 0 || selectedBrainholeModes.length > 0) && (
                    <span style={{ color: "var(--accent)", marginLeft: 6, fontWeight: 600 }}>
                      · 已选 {selectedEmotions.length} 情绪 / {selectedBrainholeModes.length} 脑洞
                    </span>
                  )}
                </summary>
                <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                  <div className="control-row" style={{ gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                    <span style={{ fontSize: 11.5, color: "var(--ink-soft)", fontWeight: 600 }}>情绪底盘：</span>
                    {EMOTION_OPTIONS.map((em) => {
                      const active = selectedEmotions.includes(em);
                      return (
                        <button
                          key={em}
                          type="button"
                          className="chip"
                          style={
                            active
                              ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }
                              : { fontSize: 11.5 }
                          }
                          onClick={() => toggleEmotion(em)}
                        >
                          {active ? "✓ " : ""}
                          {em}
                        </button>
                      );
                    })}
                  </div>
                  <div className="control-row" style={{ gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                    <span style={{ fontSize: 11.5, color: "var(--ink-soft)", fontWeight: 600 }}>脑洞类型：</span>
                    {BRAINHOLE_MODE_OPTIONS.map((bm) => {
                      const active = selectedBrainholeModes.includes(bm);
                      return (
                        <button
                          key={bm}
                          type="button"
                          className="chip"
                          style={
                            active
                              ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }
                              : { fontSize: 11.5 }
                          }
                          onClick={() => toggleBrainholeMode(bm)}
                        >
                          {active ? "✓ " : ""}
                          {bm}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </details>

              {wildResult && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 8 }}>
                    通过毒舌责编初筛的新鲜火种：<strong>{wildResult.fresh.length} 条</strong>
                    {wildResult.killed.length > 0 && (
                      <span style={{ color: "var(--ink-faint)", marginLeft: 8 }}>
                        （已当场毙掉 {wildResult.killed.length} 条老梗/没画面废片）
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {wildResult.fresh.filter((w) => !hiddenWildIds.includes(w.id)).map((w) => (
                      <div
                        key={w.id}
                        style={{
                          border: "1px solid var(--border)",
                          borderRadius: 10,
                          padding: 12,
                          background: "var(--bg)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div className="row-between" style={{ gap: 6 }}>
                          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <span className="badge">{w.genre}</span>
                            {w.tone && <span className="badge amber">{w.tone}</span>}
                            {(w.brainholeType || w.twist) && (
                              <span className="badge">{w.brainholeType || w.twist}</span>
                            )}
                            <strong style={{ fontSize: 13 }}>{w.hookLabel}</strong>
                          </div>
                          <span
                            className={`badge ${w.freshnessScore >= 8 ? "sage" : ""}`}
                            title="可用性 = 秒懂/主动/限制/稳定四维结构均值（代码计算）；任一结构维 <6 封顶5分并毙掉；市场参考分不参与生死"
                          >
                            可用性 {w.freshnessScore}/10
                          </span>
                        </div>
                        <div style={{ fontSize: 14, lineHeight: 1.65, fontWeight: 500 }}>
                          {w.spark}
                        </div>
                        {w.brainholeRule && (
                          <div style={{ fontSize: 12, color: "var(--ink-soft)", lineHeight: 1.55, borderLeft: "3px solid var(--accent)", paddingLeft: 8 }}>
                            <div><strong style={{ color: "var(--ink)" }}>脑洞规则{w.ruleType ? `（${w.ruleType}）` : ""}：</strong>{w.brainholeRule}</div>
                            {w.halfRule && <div><strong style={{ color: "var(--ink)" }}>半条限制：</strong>{w.halfRule}</div>}
                            {w.repeatLoop && <div><strong style={{ color: "var(--ink)" }}>重复循环：</strong>{w.repeatLoop}</div>}
                            {w.node && <div><strong style={{ color: "var(--ink)" }}>改写节点：</strong>{w.node}</div>}
                            {w.originPath && <div style={{ color: "var(--ink-faint)" }}>溯源：{w.originPath}</div>}
                          </div>
                        )}
                        {(w.engine || w.cost || w.escalationAxis) && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-soft)", lineHeight: 1.55 }}>
                            {w.engine && <div><strong style={{ color: "var(--ink)" }}>引擎（主角每章亲手做什么）：</strong>{w.engine}</div>}
                            {w.cost && <div><strong style={{ color: "var(--ink)" }}>代价（怎么咬人）：</strong>{w.cost}</div>}
                            {w.escalationAxis && <div><strong style={{ color: "var(--ink)" }}>升级轴（100 章去哪）：</strong>{w.escalationAxis}</div>}
                          </div>
                        )}
                        {w.firstAction && (
                          <div
                            style={{
                              fontSize: 12.5,
                              color: "var(--accent)",
                              background: "rgba(0,0,0,0.03)",
                              padding: "5px 8px",
                              borderRadius: 6,
                              lineHeight: 1.5,
                            }}
                          >
                            <strong>第 1 章引爆点：</strong>
                            {w.firstAction}
                          </div>
                        )}
                        <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
                          气质：{w.tone || "—"}
                          {typeof w.understandScore === "number" ? ` · 秒懂 ${w.understandScore}` : typeof w.noveltyScore === "number" ? ` · 秒懂 ${w.noveltyScore}` : ""}
                          {typeof w.agencyScore === "number" ? ` · 主动 ${w.agencyScore}` : ""}
                          {typeof w.limitScore === "number" ? ` · 限制 ${w.limitScore}` : ""}
                          {typeof w.stabilityScore === "number" ? ` · 稳定 ${w.stabilityScore}` : typeof w.longevityScore === "number" ? ` · 稳定 ${w.longevityScore}` : ""}
                          {typeof w.marketScore === "number" ? ` · 市场参考 ${w.marketScore}` : ""}
                          {wildLiked.length + wildDisliked.length > 0 ? ` · 历史尺子：在学（选中 ${wildLiked.length} / 毙掉 ${wildDisliked.length}）` : ""}
                        </div>
                        {w.boon && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-soft)" }}>
                            底座：{w.worldOrder}｜兑现/咬人：{w.boon}／{w.bane}
                          </div>
                        )}
                        {w.witness && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
                            见证者：{w.witness}｜资产总账：{w.assetLedger}｜对手：{w.opponentInterest}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                          责编短评：{w.verdict}
                        </div>
                        <div className="control-row" style={{ gap: 6, marginTop: "auto", paddingTop: 4 }}>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={Boolean(growingIds[w.id])}
                            onClick={() => void handlePromoteWildSpark(w)}
                          >
                            {growingIds[w.id] ? "扩成提案中…" : "这句击中我 → 扩成书"}
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={wildBusy}
                            onClick={() => void handleWildSparks(`参考这种感觉继续炸全新的：${w.spark}`)}
                          >
                            同款味再来一盒
                          </button>
                          <button
                            className="btn btn-sm btn-ghost"
                            title="记为反例：下批生成会避开这张的毛病，并把你的口味喂回去"
                            onClick={() => {
                              rememberWildExample("disliked", w);
                              setHiddenWildIds((prev) => [...prev, w.id]);
                              showToast(`已记为反例「${w.hookLabel}」——下批会避开它的毛病；上方计数会显示尺子进度`, "ok");
                            }}
                          >
                            ✕ 这张不行（记反例）
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {wildResult.killed.length > 0 && (
                    <details style={{ marginTop: 12, fontSize: 12 }}>
                      <summary style={{ cursor: "pointer", color: "var(--ink-faint)" }}>
                        查看毒舌责编已替你毙掉的 {wildResult.killed.length} 条老梗/平庸废片（透明可见）
                      </summary>
                      <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                        {wildResult.killed.map((k) => (
                          <div
                            key={k.id}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 6,
                              background: "var(--surface-soft, rgba(0,0,0,0.03))",
                              border: "1px dashed var(--border)",
                              color: "var(--ink-faint)",
                            }}
                          >
                            <span style={{ textDecoration: "line-through" }}>
                              【{k.genre} · {k.hookLabel}】{k.spark}
                            </span>
                            <div style={{ marginTop: 2, color: "#b45309" }}>
                              ✕ {k.freshnessScore}/10 — {k.verdict}
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
            </section>

            <MaterialPicker
              directMode={directMode}
              selectedIds={selectedMaterialIds}
              onChange={setSelectedMaterialIds}
              onNotify={(text, kind) => showToast(text, kind)}
              autoContext={{
                genres: selectedGenres.length > 0 ? selectedGenres : ["都市脑洞", "玄幻脑洞"],
                moodHint,
                emotionKeys: selectedEmotions,
                brainholeModes: selectedBrainholeModes,
              }}
            />

            <section className="seed-panel">
              {/* 4 True Entry Doors */}
              <div className="control-row" style={{ gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
                {(["emotion", "character", "refract", "concept"] as const).map((key) => {
                  const meta = state?.entryModes?.[key];
                  return (
                    <button
                      key={key}
                      className={`btn btn-sm ${entryMode === key ? "btn-primary" : ""}`}
                      onClick={() => {
                        setEntryMode(key);
                        setEntryText("");
                        setDistillResult(null);
                        setSelectedTensionId(null);
                      }}
                    >
                      {meta?.label ?? key}
                    </button>
                  );
                })}
                <span style={{ fontSize: 12.5, color: "var(--ink-soft)", marginLeft: 4 }}>
                  {activeEntryMeta?.tagline}
                </span>
              </div>

              <textarea
                className="textarea"
                style={{ width: "100%", minHeight: 74, fontSize: 14, lineHeight: 1.6, marginBottom: 10 }}
                placeholder={activeEntryMeta?.placeholder ?? "输入你的起点…"}
                value={entryText}
                onChange={(e) => setEntryText(e.target.value)}
              />

              {/* Starter chips */}
              {activeEntryMeta?.starterChips && activeEntryMeta.starterChips.length > 0 && (
                <div className="control-row" style={{ gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "var(--ink-faint)" }}>试试点一条：</span>
                  {activeEntryMeta.starterChips.map((chip) => (
                    <button
                      key={chip}
                      className="btn btn-sm btn-ghost"
                      style={{ fontSize: 12, padding: "4px 9px" }}
                      onClick={() => setEntryText(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              )}

              {/* Step 1 output ONLY for Refract Mode: physically stripped nouns + clickable tensions */}
              {entryMode === "refract" && distillResult && (
                <div
                  style={{
                    marginBottom: 12,
                    padding: "12px 14px",
                    borderRadius: 12,
                    background: "var(--surface-muted)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 8 }}>
                    <strong>已物理剥离原词</strong>（下一步联想<strong>看不到</strong>这些词，也不再看到原文）：{" "}
                    {distillResult.strippedNouns.map((n) => (
                      <span
                        key={n}
                        className="badge"
                        style={{ marginRight: 5, textDecoration: "line-through", opacity: 0.7 }}
                      >
                        {n}
                      </span>
                    ))}
                  </div>
                  <div className="spark-grid" style={{ gap: 8 }}>
                    {distillResult.tensions.map((t) => {
                      const active = selectedTensionId === t.id;
                      const leaks = distillResult.leakedTokens[t.id] ?? [];
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTensionId(t.id)}
                          style={{
                            textAlign: "left",
                            padding: "10px 12px",
                            borderRadius: 10,
                            border: active ? "2px solid var(--accent)" : "1px solid var(--border)",
                            background: active ? "var(--surface)" : "transparent",
                            cursor: "pointer",
                            font: "inherit",
                            color: "inherit",
                          }}
                        >
                          <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                            {active ? "✓ " : ""}{t.label}
                            {leaks.length > 0 && (
                              <span className="badge amber" style={{ marginLeft: 6 }}>
                                残留词：{leaks.join("/")}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--ink-soft)" }}>
                            {t.essence}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 4 }}>
                            赌注：{t.humanStake}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="control-row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
                <span style={{ fontSize: 12.5, color: "var(--ink-soft)", fontWeight: 600, marginRight: 2 }}>
                  题材方向：
                </span>
                <button
                  type="button"
                  className={`chip ${selectedGenres.length === 0 ? "active" : ""}`}
                  style={
                    selectedGenres.length === 0
                      ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }
                      : undefined
                  }
                  onClick={clearGenres}
                >
                  不限题材
                </button>
                {GENRE_OPTIONS.map((g) => {
                  const active = selectedGenres.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      className="chip"
                      style={
                        active
                          ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)", fontWeight: 600 }
                          : undefined
                      }
                      onClick={() => toggleGenre(g)}
                    >
                      {active ? "✓ " : ""}
                      {g}
                    </button>
                  );
                })}
                <span style={{ fontSize: 11.5, color: "var(--ink-faint)", marginLeft: 4 }}>
                  {selectedGenres.length > 0 ? `已锁定：${selectedGenres.join(" / ")}（可多选）` : "自由跨题材"}
                </span>
                <label
                  style={{
                    fontSize: 12,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    marginLeft: "auto",
                    cursor: "pointer",
                    color: skipTaste ? "var(--accent)" : "var(--ink-faint)",
                    fontWeight: skipTaste ? 600 : 400,
                  }}
                  title="默认开启，防止以前试写过的旧书（如《沉默经纪人》）把 taste.md 里的旧套路带进新一轮灵感"
                >
                  <input
                    type="checkbox"
                    checked={skipTaste}
                    onChange={(e) => setSkipTaste(e.target.checked)}
                  />
                  纯净重摇（不带旧书 taste.md）
                </label>
              </div>

              <div className="control-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <input
                  className="input grow"
                  placeholder="可选：一句口味偏好（如：别写太苦大仇深、偏干脆爽快）"
                  value={moodHint}
                  onChange={(e) => setMoodHint(e.target.value)}
                />
                {entryMode === "refract" ? (
                  <>
                    <button
                      className="btn"
                      disabled={distillBusy}
                      onClick={() => void handleDistill()}
                    >
                      {distillBusy ? "正在抽味道…" : distillResult ? "重抽味道" : "① 去字面抽味道"}
                    </button>
                    <button
                      className="btn btn-primary"
                      disabled={pulseBusy || !selectedTensionId}
                      onClick={() => void handlePulse()}
                    >
                      {pulseBusy ? "正在跳进新世界…" : "② 跳进全新世界（6 粒活籽）"}
                    </button>
                  </>
                ) : (
                  <button
                    className="btn btn-primary"
                    disabled={pulseBusy}
                    onClick={() => void handlePulse()}
                  >
                    {pulseBusy ? "正在孵化 6 粒活籽…" : "先发散 6 粒活籽（快）"}
                  </button>
                )}
              </div>

              <details style={{ marginTop: 12 }}>
                <summary style={{ fontSize: 12.5, color: "var(--ink-faint)", cursor: "pointer" }}>
                  高级选项：一步直出 4 张完整提案 / 开启防撞车正交坐标 / 手动三格种子
                </summary>
                <div style={{ marginTop: 10 }}>
                  <div className="control-row" style={{ marginBottom: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
                    <label style={{ fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={useOrthogonalAxes}
                        onChange={(e) => setUseOrthogonalAxes(e.target.checked)}
                      />
                      启用正交防撞坐标（默认关闭，不给灵感戴镣铐；批量盲摇怕撞车时再开）
                    </label>
                    <div className="control-row" style={{ gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        disabled={seedBusy}
                        onClick={() => void handleAiSeeds()}
                      >
                        {seedBusy ? "生成中…" : "AI 现造三格种子"}
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => void rollSeedTriple()}>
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
                          清空
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="seed-grid">
                    {(
                      [
                        ["role", "处境（可选）", "留空 = 不限"],
                        ["rule", "异变/规则（可选）", "留空 = 不限"],
                        ["emotion", "情绪（可选）", "留空 = 不限"],
                      ] as const
                    ).map(([key, label, placeholder]) => (
                      <div key={key} className={`seed-card ${locked[key] ? "locked" : ""}`}>
                        <div className="seed-label-row">
                          <span>{label}</span>
                          <button
                            className="btn btn-sm btn-ghost"
                            onClick={() => setLocked((prev) => ({ ...prev, [key]: !prev[key] }))}
                          >
                            {locked[key] ? "已锁" : "锁"}
                          </button>
                        </div>
                        <input
                          className="input"
                          style={{ width: "100%", border: "none", background: "transparent", padding: 0 }}
                          placeholder={placeholder}
                          value={seeds[key]}
                          onChange={(e) => setSeeds((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="control-row" style={{ marginTop: 10 }}>
                    <input
                      className="input grow"
                      placeholder="微调/吐槽意见（同时传给「长成完整提案」与「按挑刺修这张」）"
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                    <button
                      className="btn"
                      disabled={sparkBusy}
                      onClick={() => void handleGenerateSparks(hasAnySeed ? "seeded" : "free")}
                    >
                      {sparkBusy
                        ? "直出中…"
                        : activeRaceCount >= 2
                          ? `盲选赛马直出（${activeRaceCount} 家）`
                          : "一步直出 4 张完整提案"}
                    </button>
                  </div>
                </div>
              </details>
            </section>

            {/* Fast Living Seeds Zone (Step 2 output) */}
            {livingSeeds.length > 0 && (
              <section style={{ marginBottom: 22 }}>
                <div className="control-row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
                  <strong style={{ fontSize: 14 }}>
                    活籽孵化区（{livingSeeds.length} 粒 · 挑你真正心动的，点「长成完整提案」）
                  </strong>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => setLivingSeeds([])}
                  >
                    收起活籽
                  </button>
                </div>
                <div className="spark-grid">
                  {livingSeeds.map((seed) => {
                    const isGrowing = Boolean(growingIds[seed.id]);
                    return (
                      <article key={seed.id} className="spark-card" style={{ padding: 16 }}>
                        <div className="control-row" style={{ gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
                          <span className="badge accent">{state?.entryModes?.[seed.entryMode]?.label ?? seed.entryMode}</span>
                          {seed.arenaHint && <span className="badge sage">{seed.arenaHint}</span>}
                          {seed.tags.map((t) => (
                            <span key={t} className="badge">{t}</span>
                          ))}
                        </div>
                        <h3 style={{ margin: "4px 0 6px", fontSize: 17 }}>《{displayTitle(seed.title)}》</h3>
                        <p style={{ margin: "0 0 8px", fontSize: 14, lineHeight: 1.55 }}>{seed.oneLiner}</p>
                        <div style={{ fontSize: 12.5, color: "var(--ink-soft)", marginBottom: 8 }}>
                          <strong>活在哪：</strong>{seed.aliveFactor}
                        </div>
                        {seed.threeDoors.length > 0 && (
                          <div style={{ fontSize: 12, color: "var(--ink-faint)", lineHeight: 1.55, marginBottom: 10 }}>
                            <strong>能打开的三扇门：</strong>
                            {seed.threeDoors.join(" → ")}
                          </div>
                        )}
                        <div className="control-row" style={{ justifyContent: "flex-end" }}>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={isGrowing}
                            onClick={() => void handleGrowSeed(seed)}
                          >
                            {isGrowing ? "正在扩写提案…" : "就看中这粒 → 长成完整提案"}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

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
                      placeholder="混搭方向（如：用A的危机+B的性格）"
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

            {sparks.length === 0 && livingSeeds.length === 0 ? (
              <div className="empty-state">
                <p style={{ fontSize: 16, marginBottom: 8 }}>还没有孵化出故事活籽或提案</p>
                <p style={{ fontSize: 13, marginBottom: 16 }}>
                  {hasReadyModel
                    ? "选上面任意一道门（推荐先点示例词），点「先发散 6 粒活籽（快）」就可以开始！"
                    : "先花 30 秒在「多模型与品味」里填入模型 API Key，就可以开始。"}
                </p>
                {!hasReadyModel && (
                  <button className="btn btn-primary" onClick={() => setTab("settings")}>
                    去填模型 API Key →
                  </button>
                )}
              </div>
            ) : sparks.length === 0 ? null : (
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
                          {card.threeGates && (
                            <div>
                              <strong>三段门检验：</strong>
                              初期「{card.threeGates.early}」→ 中期「{card.threeGates.mid}」→ 后期「{card.threeGates.late}」
                            </div>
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
                            className="btn btn-sm"
                            onClick={() => {
                              if (editingCardId === card.id) {
                                setEditingCardId(null);
                                setCardDraft(null);
                              } else {
                                setEditingCardId(card.id);
                                setCardDraft(JSON.parse(JSON.stringify(card)) as SparkCard);
                              }
                            }}
                          >
                            {editingCardId === card.id ? "取消手改" : "手改"}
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

                        {editingCardId === card.id && cardDraft && (
                          <div
                            style={{
                              marginTop: 12,
                              padding: 12,
                              borderRadius: 10,
                              border: "1px solid var(--border)",
                              background: "var(--surface-muted)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 8,
                              fontSize: 12.5,
                            }}
                          >
                            <div style={{ fontWeight: 700 }}>直接手改这张卡（改两个字/数字，不烧 AI 重写）</div>
                            <input
                              className="input"
                              placeholder="书名"
                              value={cardDraft.title}
                              onChange={(e) => setCardDraft({ ...cardDraft, title: e.target.value })}
                            />
                            <input
                              className="input"
                              placeholder="一句话卖点"
                              value={cardDraft.hook}
                              onChange={(e) => setCardDraft({ ...cardDraft, hook: e.target.value })}
                            />
                            <label>
                              <div style={{ color: "var(--ink-soft)", marginBottom: 3 }}>开场第一幕</div>
                              <textarea
                                className="textarea"
                                style={{ width: "100%", minHeight: 74 }}
                                value={cardDraft.opening200}
                                onChange={(e) => setCardDraft({ ...cardDraft, opening200: e.target.value })}
                              />
                            </label>
                            <label>
                              <div style={{ color: "var(--ink-soft)", marginBottom: 3 }}>第 3 章爽点</div>
                              <textarea
                                className="textarea"
                                style={{ width: "100%", minHeight: 68 }}
                                value={cardDraft.ch3Payoff}
                                onChange={(e) => setCardDraft({ ...cardDraft, ch3Payoff: e.target.value })}
                              />
                            </label>
                            <label>
                              <div style={{ color: "var(--ink-soft)", marginBottom: 3 }}>核心代价</div>
                              <textarea
                                className="textarea"
                                style={{ width: "100%", minHeight: 56 }}
                                value={cardDraft.costAndLimit}
                                onChange={(e) => setCardDraft({ ...cardDraft, costAndLimit: e.target.value })}
                              />
                            </label>
                            <label>
                              <div style={{ color: "var(--ink-soft)", marginBottom: 3 }}>长线升级线</div>
                              <textarea
                                className="textarea"
                                style={{ width: "100%", minHeight: 56 }}
                                value={cardDraft.longArcEngine ?? ""}
                                onChange={(e) => setCardDraft({ ...cardDraft, longArcEngine: e.target.value })}
                              />
                            </label>
                            {cardDraft.threeGates && (
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                                <textarea
                                  className="textarea"
                                  style={{ minHeight: 60 }}
                                  placeholder="初期"
                                  value={cardDraft.threeGates.early}
                                  onChange={(e) =>
                                    setCardDraft({
                                      ...cardDraft,
                                      threeGates: { ...cardDraft.threeGates!, early: e.target.value },
                                    })
                                  }
                                />
                                <textarea
                                  className="textarea"
                                  style={{ minHeight: 60 }}
                                  placeholder="中期"
                                  value={cardDraft.threeGates.mid}
                                  onChange={(e) =>
                                    setCardDraft({
                                      ...cardDraft,
                                      threeGates: { ...cardDraft.threeGates!, mid: e.target.value },
                                    })
                                  }
                                />
                                <textarea
                                  className="textarea"
                                  style={{ minHeight: 60 }}
                                  placeholder="后期"
                                  value={cardDraft.threeGates.late}
                                  onChange={(e) =>
                                    setCardDraft({
                                      ...cardDraft,
                                      threeGates: { ...cardDraft.threeGates!, late: e.target.value },
                                    })
                                  }
                                />
                              </div>
                            )}
                            <div className="control-row" style={{ gap: 8 }}>
                              <button className="btn btn-primary btn-sm" onClick={() => void handleSaveCardEdit()}>
                                保存手改
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  setEditingCardId(null);
                                  setCardDraft(null);
                                }}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        )}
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

        {tab === "fanqie" && <FanqiePanel />}

        {/* ==================== TAB 2: M2 本章导演台 ==================== */}
        {tab === "books" && (
          <DirectorView
            books={state?.books ?? []}
            selectedSlug={activeBook?.book.slug ?? null}
            detail={activeBook}
            activeChapterId={activeChapterId}
            chapterTitle={editTitle}
            chapterContent={editContent}
            dirty={dirty}
            saving={savingChapter}
            newBookTitle={newBookTitle}
            newBookGenre={newBookGenre}
            onNewBookTitleChange={setNewBookTitle}
            onNewBookGenreChange={setNewBookGenre}
            onCreateBook={() => void handleCreateBook()}
            onOpenBook={(slug) => void selectBook(slug)}
            onSelectChapter={(ch) => selectChapter(ch)}
            onChapterTitleChange={(v) => {
              setEditTitle(v);
              setDirty(true);
            }}
            onChapterContentChange={(v) => {
              setEditContent(v);
              setDirty(true);
            }}
            onCreateChapter={() => void handleCreateChapter()}
            onSaveChapter={() => void handleSaveChapter()}
            onExportMarkdown={() => void handleExportBook()}
            onDetailUpdated={(nextDetail: BookDetail, nextBooks?: BookSummary[]) => {
              setActiveBook(nextDetail);
              if (nextBooks) {
                setState((prev) => (prev ? { ...prev, books: nextBooks } : prev));
              }
            }}
            onNotify={(text, kind) => showToast(text, kind)}
            onTraceRefresh={() => void fetchTraces()}
            onBusyChange={setDirectorBusy}
          />
        )}

        {/* ==================== TAB 3: SETTINGS ==================== */}
        {tab === "settings" && draftModels && state && (
          <div className="settings-grid">
            <MaterialSearchSettings directMode={directMode} onNotify={(text, kind) => showToast(text, kind)} />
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

      <TraceDrawer
        open={traceOpen}
        traces={traces}
        nowMs={nowMs}
        onClose={() => setTraceOpen(false)}
        onRefresh={() => void fetchTraces()}
        onClear={() => void handleClearTraces()}
      />

      {toast && <div className={`toast-bar ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
