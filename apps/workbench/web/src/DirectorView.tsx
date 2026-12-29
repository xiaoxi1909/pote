import { useEffect, useMemo, useRef, useState } from "react";
import type { BookDetail, BookSummary, ChapterCraftReport, ChapterDirection, ChapterRow } from "./types";

interface DirectorViewProps {
  books: BookSummary[];
  selectedSlug: string | null;
  detail: BookDetail | null;
  activeChapterId: string | null;
  chapterTitle: string;
  chapterContent: string;
  dirty: boolean;
  saving: boolean;
  newBookTitle: string;
  newBookGenre: string;
  onNewBookTitleChange: (v: string) => void;
  onNewBookGenreChange: (v: string) => void;
  onCreateBook: () => void;
  onOpenBook: (slug: string) => void;
  onSelectChapter: (ch: ChapterRow) => void;
  onChapterTitleChange: (v: string) => void;
  onChapterContentChange: (v: string) => void;
  onCreateChapter: () => void;
  onSaveChapter: () => void;
  onExportMarkdown: () => void;
  onDetailUpdated: (nextDetail: BookDetail, nextBooks?: BookSummary[]) => void;
  onNotify: (text: string, kind?: "ok" | "error") => void;
  onTraceRefresh: () => void;
  onBusyChange?: (busy: boolean) => void;
}

function safeBeats(json?: string): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** 前端版章节位置提示（与后端 chapterLoopHint 同口径，仅作界面提醒） */
function frontLoopHint(chapterNo: number): string {
  if (chapterNo === 1) return "第 1 章 · 点火：≤300 字内亮金手指/核心卖点，第 2 章首口兑现、第 3 章见证者放大";
  if (chapterNo === 2) return "第 2 章 · 首口兑现：卖点第一次真见效，不许只铺垫";
  if (chapterNo === 3) return "第 3 章 · 见证者放大：安排见证者替读者把爽点说破";
  if (chapterNo >= 4 && chapterNo <= 5) return "第 4–5 章 · 切新场：首个小闭环后干净换场";
  if (chapterNo >= 28 && chapterNo <= 35) return "⚠️ 第 30 章拐点窗口：必须安排强反弹（换图/跃升/清盘/造梗爆点），否则热度暴跌";
  return "常规推进章：一次小额兑现 + 章末钩子，底牌攒够要清盘";
}

const ENTITY_KIND_LABELS: Record<string, string> = {
  character: "👤 人物",
  location: "📍 地点",
  item: "🎒 物品",
  rule: "📜 规则",
  faction: "🏯 势力",
};

const EMPTY_ENTITY_FORM = {
  kind: "character",
  name: "",
  aliasesText: "",
  scope: "global",
  canonLevel: "soft",
  publicBrief: "",
  secretNote: "",
  actingHint: "",
  status: "active",
  firstChapterNo: "",
};

const EMPTY_OUTLINE_PLAN_FORM = {
  scope: "volume" as "volume" | "arc",
  refKey: "",
  volumeNo: "1",
  title: "",
  goal: "",
  conflict: "",
  turn: "",
  hook: "",
  beatsText: "",
};

export function DirectorView(props: DirectorViewProps) {
  const {
    books,
    selectedSlug,
    detail,
    activeChapterId,
    chapterTitle,
    chapterContent,
    dirty,
    saving,
    newBookTitle,
    newBookGenre,
    onNewBookTitleChange,
    onNewBookGenreChange,
    onCreateBook,
    onOpenBook,
    onSelectChapter,
    onChapterTitleChange,
    onChapterContentChange,
    onCreateChapter,
    onSaveChapter,
    onExportMarkdown,
    onDetailUpdated,
    onNotify,
    onTraceRefresh,
    onBusyChange,
  } = props;

  const activeChapter = useMemo(
    () => detail?.chapters.find((c) => c.id === activeChapterId) ?? null,
    [detail, activeChapterId],
  );

  const activePlan = useMemo(
    () =>
      activeChapter
        ? detail?.plans.find(
            (p) => p.scope === "chapter" && p.chapter_no === activeChapter.chapter_no,
          ) ?? null
        : null,
    [detail, activeChapter],
  );

  const activeSummary = useMemo(
    () =>
      activeChapter
        ? detail?.summaries?.find((s) => s.ref_id === activeChapter.id) ?? null
        : null,
    [detail, activeChapter],
  );

  const pendingCandidates = useMemo(
    () => (detail?.candidates ?? []).filter((c) => c.status === "pending"),
    [detail],
  );

  // Step 0: 6 opening-hook archetype tasters (focus on fun/human interest, zero boring admin flow!)
  const [openingHooks, setOpeningHooks] = useState<
    Array<{
      archetype: string;
      label: string;
      readerTrigger: string;
      opening: string;
      nextBeat: string;
    }>
  >([]);
  const [loadingHooks, setLoadingHooks] = useState(false);

  // Step 1: 3-way directions
  const [authorHint, setAuthorHint] = useState("");
  const [directions, setDirections] = useState<ChapterDirection[]>([]);
  const [loadingDirs, setLoadingDirs] = useState(false);

  // Step 2: editable outline / beats
  const [planOpen, setPlanOpen] = useState(true);
  const [planGoal, setPlanGoal] = useState("");
  const [planConflict, setPlanConflict] = useState("");
  const [planTurn, setPlanTurn] = useState("");
  const [planHook, setPlanHook] = useState("");
  const [planBeatsText, setPlanBeatsText] = useState("");
  const [skipPolish, setSkipPolish] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState("");

  // Step 3: selection-only rewrite
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [selRange, setSelRange] = useState<{ start: number; end: number; text: string } | null>(null);
  const [rewriteNote, setRewriteNote] = useState("");
  const [rewriting, setRewriting] = useState(false);
  const [rewritePreview, setRewritePreview] = useState<{
    start: number;
    end: number;
    original: string;
    replacement: string;
    note: string;
  } | null>(null);

  // Step 4: bookkeeping
  const [bookkeeping, setBookkeeping] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Humanize / voice rhythm rewrite
  const [voice, setVoice] = useState<"street_dry" | "plain_spoken" | "crisp_fast">("street_dry");
  const [styleSample, setStyleSample] = useState(() => {
    try {
      return localStorage.getItem("novelos.styleSample") ?? "";
    } catch {
      return "";
    }
  });
  const [showSampleBox, setShowSampleBox] = useState(false);
  const [humanizing, setHumanizing] = useState(false);

  // Pre-publish fact & math cold audit
  const [auditing, setAuditing] = useState(false);
  const [applyingFixIdx, setApplyingFixIdx] = useState<number | "all" | null>(null);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [activeIssueIdx, setActiveIssueIdx] = useState<number | null>(null);
  const [factAudit, setFactAudit] = useState<{
    score: number;
    summary: string;
    checkedLedger?: string;
    auditorName: string;
    auditorModel: string;
    issues: Array<{
      kind: string;
      severity: string;
      quote: string;
      problem: string;
      fixHint: string;
    }>;
  } | null>(null);

  // Blind-read simulator (strictly hides outline/contract, tests opening hook!)
  const [blindReading, setBlindReading] = useState(false);
  const [blindReport, setBlindReport] = useState<{
    keepReadingScore: number;
    dropOffQuote: string;
    dropOffReason: string;
    missingElements: string[];
    hookRewrites: Array<{ angle: string; opening: string }>;
    readerName: string;
    craft?: ChapterCraftReport;
  } | null>(null);

  // ---- Main-stage workspace tabs: 写章 / 大纲 / 章纲 / 人物与设定 / 账本 ----
  const [mainTab, setMainTab] = useState<"write" | "outline" | "chapters" | "people" | "ledger">("write");

  // 大纲①：核心契约表单（story_contracts）
  const [contractForm, setContractForm] = useState({
    hook: "",
    readerPromise: "",
    immediatePayoff: "",
    protagonistDesire: "",
    protagonistFlaw: "",
    antagonist: "",
    coreRulesText: "",
    arcChange: "",
    taboosText: "",
  });
  const [savingContract, setSavingContract] = useState(false);

  // 大纲②：卷纲/弧纲表单（story_plans scope=volume/arc）
  const [outlinePlanForm, setOutlinePlanForm] = useState({ ...EMPTY_OUTLINE_PLAN_FORM });
  const [savingOutlinePlan, setSavingOutlinePlan] = useState(false);

  // 人物与设定：实体卡表单（entity_cards）
  const [entityForm, setEntityForm] = useState({ ...EMPTY_ENTITY_FORM });
  const [editingEntityName, setEditingEntityName] = useState<string | null>(null);
  const [savingEntity, setSavingEntity] = useState(false);

  // 切书时：回「写章」页签，并用新书契约回填大纲表单
  useEffect(() => {
    if (!detail || detail.book.slug !== selectedSlug) return;
    setMainTab("write");
    const c = detail.contract;
    setContractForm({
      hook: c?.hook ?? "",
      readerPromise: c?.reader_promise ?? "",
      immediatePayoff: c?.immediate_payoff ?? "",
      protagonistDesire: c?.protagonist_desire ?? "",
      protagonistFlaw: c?.protagonist_flaw ?? "",
      antagonist: c?.antagonist ?? "",
      coreRulesText: safeBeats(c?.core_rules_json).join("\n"),
      arcChange: c?.arc_change ?? "",
      taboosText: safeBeats(c?.taboos_json).join("\n"),
    });
    setEntityForm({ ...EMPTY_ENTITY_FORM });
    setEditingEntityName(null);
    setOutlinePlanForm({ ...EMPTY_OUTLINE_PLAN_FORM });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.book.slug]);

  useEffect(() => {
    const anyBusy =
      loadingHooks ||
      loadingDirs ||
      drafting ||
      rewriting ||
      bookkeeping ||
      humanizing ||
      auditing ||
      blindReading ||
      applyingFixIdx !== null;
    onBusyChange?.(anyBusy);
  }, [loadingHooks, loadingDirs, drafting, rewriting, bookkeeping, humanizing, auditing, blindReading, applyingFixIdx, onBusyChange]);

  // Sync outline fields when switching chapter
  useEffect(() => {
    setDirections([]);
    setOpeningHooks([]);
    setRewritePreview(null);
    setSelRange(null);
    setFactAudit(null);
    setBlindReport(null);
    setAnnotateMode(false);
    setActiveIssueIdx(null);
    setPlanGoal(activePlan?.goal ?? "");
    setPlanConflict(activePlan?.conflict ?? "");
    setPlanTurn(activePlan?.turn ?? "");
    setPlanHook(activePlan?.hook ?? "");
    setPlanBeatsText(safeBeats(activePlan?.beats_json).join("\n"));
  }, [activeChapterId, activePlan?.id]);

  const parsedBeats = useMemo(
    () =>
      planBeatsText
        .split("\n")
        .map((s) => s.replace(/^\s*\d+[.、)]\s*/, "").trim())
        .filter(Boolean),
    [planBeatsText],
  );

  const handleGenerateOpeningHooks = async () => {
    if (!selectedSlug) return;
    setLoadingHooks(true);
    try {
      const res = await fetch("/api/director/openings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: selectedSlug, extraHint: authorHint }),
      });
      const data = (await res.json()) as {
        hooks?: typeof openingHooks;
        error?: string;
      };
      if (!res.ok || !data.hooks) throw new Error(data.error ?? "生成开篇试吃失败");
      setOpeningHooks(data.hooks);
      onNotify("已生成 6 种不同原型的开篇试吃，挑一个真觉得有趣的再开写！");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setLoadingHooks(false);
      onTraceRefresh();
    }
  };

  const applyOpeningHook = (hook: (typeof openingHooks)[number]) => {
    onChapterContentChange(hook.opening.trim());
    setPlanGoal(`从「${hook.label}」开场直接切入，甩掉枯燥业务流程，把人性反差和看点拉满`);
    setPlanHook(hook.nextBeat);
    setPlanBeatsText(
      [
        `直接以这段开头落笔：${hook.opening.replace(/\s+/g, " ").slice(0, 90)}…`,
        `紧接着推进：${hook.nextBeat}`,
        "让当事人亮出真正舍不得丢的脸面/利益/底牌，引发当场反差或翻车",
        "章末落在一个更扎心或更想吃瓜的新悬念上",
      ].join("\n"),
    );
    setDraftNote(`开篇严格沿用这段「${hook.label}」开头往下顺接，不要退回枯燥办事算账流程！`);
    setPlanOpen(true);
    onNotify(`已锁定「${hook.label}」开头并填入细纲，点「② 一键脱稿生成整章」就能扩成整章`);
  };

  const handleGenerateDirections = async () => {
    if (!selectedSlug || !activeChapter) return;
    setLoadingDirs(true);
    try {
      const res = await fetch("/api/director/directions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterNo: activeChapter.chapter_no,
          authorHint,
        }),
      });
      const data = (await res.json()) as { directions?: ChapterDirection[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "生成章纲方向失败");
      setDirections(data.directions ?? []);
      setPlanOpen(true);
      onNotify("已给出 3 条不同走势，点选一条即可填入细纲");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setLoadingDirs(false);
      onTraceRefresh();
    }
  };

  const applyDirection = (dir: ChapterDirection) => {
    onChapterTitleChange(dir.title);
    setPlanGoal(dir.goal);
    setPlanConflict(dir.conflict);
    setPlanTurn(dir.turn);
    setPlanHook(dir.hook);
    setPlanBeatsText(dir.beats.join("\n"));
    setPlanOpen(true);
    onNotify(`已采纳方向「${dir.title}」，可直接微调细纲或点「两遍生成正文」`);
  };

  const handleSavePlan = async () => {
    if (!selectedSlug || !activeChapter) return;
    setSavingPlan(true);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(selectedSlug)}/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chapterNo: activeChapter.chapter_no,
          title: chapterTitle,
          goal: planGoal,
          conflict: planConflict,
          turn: planTurn,
          hook: planHook,
          beats: parsedBeats,
          status: "active",
        }),
      });
      const data = (await res.json()) as { detail?: BookDetail; error?: string };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "保存细纲失败");
      onDetailUpdated(data.detail);
      onNotify("本章细纲已保存");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSaveContract = async () => {
    if (!selectedSlug) return;
    setSavingContract(true);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(selectedSlug)}/contract`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hook: contractForm.hook,
          readerPromise: contractForm.readerPromise,
          immediatePayoff: contractForm.immediatePayoff,
          protagonistDesire: contractForm.protagonistDesire,
          protagonistFlaw: contractForm.protagonistFlaw,
          antagonist: contractForm.antagonist,
          coreRules: contractForm.coreRulesText.split("\n").map((x) => x.trim()).filter(Boolean),
          arcChange: contractForm.arcChange,
          taboos: contractForm.taboosText.split("\n").map((x) => x.trim()).filter(Boolean),
        }),
      });
      const data = (await res.json()) as { detail?: BookDetail; error?: string };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "保存核心契约失败");
      onDetailUpdated(data.detail);
      onNotify("核心契约（大纲总纲）已保存——后续章纲/正文都会以它为锚");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setSavingContract(false);
    }
  };

  const handleSaveOutlinePlan = async () => {
    if (!selectedSlug) return;
    if (!outlinePlanForm.title.trim()) {
      onNotify("请先给这卷/这条弧起个标题", "error");
      return;
    }
    setSavingOutlinePlan(true);
    try {
      const beats = outlinePlanForm.beatsText
        .split("\n")
        .map((x) => x.replace(/^\s*\d+[.、)]\s*/, "").trim())
        .filter(Boolean);
      const res = await fetch(`/api/books/${encodeURIComponent(selectedSlug)}/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: outlinePlanForm.scope,
          refKey: outlinePlanForm.refKey.trim() || undefined,
          volumeNo: Number(outlinePlanForm.volumeNo) || 1,
          title: outlinePlanForm.title,
          goal: outlinePlanForm.goal,
          conflict: outlinePlanForm.conflict,
          turn: outlinePlanForm.turn,
          hook: outlinePlanForm.hook,
          beats,
          status: "active",
        }),
      });
      const data = (await res.json()) as { detail?: BookDetail; error?: string };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "保存卷纲/弧纲失败");
      onDetailUpdated(data.detail);
      setOutlinePlanForm({ ...EMPTY_OUTLINE_PLAN_FORM });
      onNotify("卷纲/弧纲已保存（大纲层）");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setSavingOutlinePlan(false);
    }
  };

  const startEditOutlinePlan = (plan: BookDetail["plans"][number]) => {
    setOutlinePlanForm({
      scope: plan.scope === "arc" ? "arc" : "volume",
      refKey: plan.ref_key,
      volumeNo: String(plan.volume_no ?? 1),
      title: plan.title,
      goal: plan.goal,
      conflict: plan.conflict,
      turn: plan.turn,
      hook: plan.hook,
      beatsText: safeBeats(plan.beats_json).join("\n"),
    });
    onNotify(`正在编辑「${plan.title}」——改完点保存即覆盖同一条（按 ref_key 锁定）`);
  };

  const startEditEntity = (ent: BookDetail["entities"][number]) => {
    setEditingEntityName(ent.name);
    setEntityForm({
      kind: ent.kind,
      name: ent.name,
      aliasesText: safeBeats(ent.aliases_json).join("、"),
      scope: ent.scope || "global",
      canonLevel: ent.canon_level || "soft",
      publicBrief: ent.public_brief,
      secretNote: ent.secret_note,
      actingHint: ent.acting_hint,
      status: ent.status || "active",
      firstChapterNo: ent.first_chapter_no ? String(ent.first_chapter_no) : "",
    });
    onNotify(`正在编辑设定卡「${ent.name}」（名称为锁定键，不可改；要改名请新建一张再停用旧卡）`);
  };

  const handleSaveEntity = async () => {
    if (!selectedSlug) return;
    if (!entityForm.name.trim()) {
      onNotify("请先填名称", "error");
      return;
    }
    setSavingEntity(true);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(selectedSlug)}/entities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: entityForm.kind,
          name: entityForm.name.trim(),
          aliases: entityForm.aliasesText.split(/[、,，]/).map((x) => x.trim()).filter(Boolean),
          scope: entityForm.scope || "global",
          canonLevel: entityForm.canonLevel,
          publicBrief: entityForm.publicBrief,
          secretNote: entityForm.secretNote,
          actingHint: entityForm.actingHint,
          status: entityForm.status,
          firstChapterNo: entityForm.firstChapterNo ? Number(entityForm.firstChapterNo) : null,
        }),
      });
      const data = (await res.json()) as { detail?: BookDetail; error?: string };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "保存设定卡失败");
      onDetailUpdated(data.detail);
      setEntityForm({ ...EMPTY_ENTITY_FORM });
      setEditingEntityName(null);
      onNotify(editingEntityName ? `设定卡「${entityForm.name.trim()}」已更新` : `设定卡「${entityForm.name.trim()}」已建档`);
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setSavingEntity(false);
    }
  };

  const jumpToChapter = (chapterNo: number) => {
    const ch = detail?.chapters.find((c) => c.chapter_no === chapterNo);
    if (!ch) {
      onNotify(`第 ${chapterNo} 章尚未建章，请先在左侧点「+ 新章」`, "error");
      return;
    }
    onSelectChapter(ch);
    setMainTab("write");
  };

  const handleDraftTwoPass = async () => {
    if (!selectedSlug || !activeChapter) return;
    setDrafting(true);
    try {
      const res = await fetch("/api/director/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterId: activeChapter.id,
          planOverride: {
            title: chapterTitle,
            goal: planGoal,
            conflict: planConflict,
            turn: planTurn,
            hook: planHook,
            beats: parsedBeats,
          },
          authorNote: draftNote,
          skipPolish,
          voice,
          styleSample: styleSample.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        detail?: BookDetail;
        books?: BookSummary[];
        wordCount?: number;
        craft?: ChapterCraftReport;
        error?: string;
      };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "生成正文失败");
      onDetailUpdated(data.detail, data.books);
      const updated = data.detail.chapters.find((c) => c.id === activeChapter.id);
      if (updated) onSelectChapter(updated);
      const craftNote = data.craft
        ? data.craft.warnings.length > 0
          ? `⚠️ 工艺体检 ${data.craft.warnings.length} 项预警：${data.craft.warnings[0]}`
          : `✅ 工艺达标（段落中位 ${data.craft.medianParagraphChars} 字 · 套词 ${data.craft.clichePer10k}/万字）`
        : "";
      onNotify(
        skipPolish
          ? `骨架初稿已落盘（${data.wordCount ?? 0} 字），历史版本已保留${craftNote ? "；" + craftNote : ""}`
          : `两遍正文已生成（${data.wordCount ?? 0} 字），已自动保存新版本${craftNote ? "；" + craftNote : ""}`,
      );
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setDrafting(false);
      onTraceRefresh();
    }
  };

  const captureSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end - start >= 4) {
      setSelRange({
        start,
        end,
        text: chapterContent.slice(start, end),
      });
    }
  };

  const handleRewriteSelection = async () => {
    if (!selectedSlug || !activeChapter || !selRange) return;
    if (!rewriteNote.trim()) {
      onNotify("先写一句吐槽或想怎么改（比如：太像说明书了，改成动作和短句）", "error");
      return;
    }
    setRewriting(true);
    try {
      const beforeContext = chapterContent.slice(Math.max(0, selRange.start - 400), selRange.start);
      const afterContext = chapterContent.slice(selRange.end, selRange.end + 400);
      const res = await fetch("/api/director/rewrite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterNo: activeChapter.chapter_no,
          beforeContext,
          selectedText: selRange.text,
          afterContext,
          note: rewriteNote,
        }),
      });
      const data = (await res.json()) as {
        replacement?: string;
        note?: string;
        error?: string;
      };
      if (!res.ok || !data.replacement) throw new Error(data.error ?? "局部重写失败");
      setRewritePreview({
        start: selRange.start,
        end: selRange.end,
        original: selRange.text,
        replacement: data.replacement,
        note: data.note ?? "",
      });
      onNotify("局部重写已生成，对照满意后点「只替换这一段」");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setRewriting(false);
      onTraceRefresh();
    }
  };

  const applyRewritePreview = () => {
    if (!rewritePreview) return;
    const { start, end, original, replacement } = rewritePreview;
    let next = chapterContent;
    if (chapterContent.slice(start, end) === original) {
      next = chapterContent.slice(0, start) + replacement + chapterContent.slice(end);
    } else if (chapterContent.includes(original)) {
      next = chapterContent.replace(original, replacement);
    } else {
      onNotify("原文已被改动，无法精确替换，请重新选中片段", "error");
      return;
    }
    onChapterContentChange(next);
    setRewritePreview(null);
    setSelRange(null);
    setRewriteNote("");
    onNotify("已只替换选中片段，记得点「保存正文」（Ctrl+S）落盘");
  };

  const handleBookkeep = async () => {
    if (!selectedSlug || !activeChapter) return;
    if (!chapterContent.trim()) {
      onNotify("本章正文还是空的，先写完再记账", "error");
      return;
    }
    setBookkeeping(true);
    try {
      // Save latest unsaved edits first so bookkeeping matches the latest rev
      if (dirty) onSaveChapter();
      const res = await fetch("/api/director/bookkeep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterId: activeChapter.id,
        }),
      });
      const data = (await res.json()) as {
        detail?: BookDetail;
        books?: BookSummary[];
        candidates?: Array<{ id: string }>;
        error?: string;
      };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "章末记账失败");
      onDetailUpdated(data.detail, data.books);
      onNotify(`记账完成：已更新 3 句摘要 + ${data.candidates?.length ?? 0} 条待拍板新事实`);
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setBookkeeping(false);
      onTraceRefresh();
    }
  };

  const handleHumanize = async () => {
    if (!selectedSlug || !activeChapter) return;
    if (chapterContent.trim().length < 100) {
      onNotify("正文至少先写 100 字再做换人味重写", "error");
      return;
    }
    try {
      localStorage.setItem("novelos.styleSample", styleSample);
    } catch {
      // ignore storage errors
    }
    setHumanizing(true);
    try {
      if (dirty) onSaveChapter();
      const res = await fetch("/api/director/humanize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterId: activeChapter.id,
          voice,
          mode: "rebeat",
          styleSample: styleSample.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        detail?: BookDetail;
        books?: BookSummary[];
        wordCount?: number;
        error?: string;
      };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "换人味重写失败");
      onDetailUpdated(data.detail, data.books);
      const updated = data.detail.chapters.find((c) => c.id === activeChapter.id);
      if (updated) onSelectChapter(updated);
      onNotify(`已按选定腔调重写整章（${data.wordCount ?? 0} 字），原版本已保留`);
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setHumanizing(false);
      onTraceRefresh();
    }
  };

  const handleFactAudit = async () => {
    if (!selectedSlug || !activeChapter) return;
    if (chapterContent.trim().length < 60) {
      onNotify("正文太短，先写完再做事实/算术核查", "error");
      return;
    }
    setAuditing(true);
    try {
      if (dirty) onSaveChapter();
      const res = await fetch("/api/director/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterId: activeChapter.id,
        }),
      });
      const data = (await res.json()) as {
        audit?: typeof factAudit;
        error?: string;
      };
      if (!res.ok || !data.audit) throw new Error(data.error ?? "事实核查失败");
      setFactAudit(data.audit);
      if (data.audit.issues.length > 0) {
        setAnnotateMode(true);
        setActiveIssueIdx(0);
      }
      onNotify(
        data.audit.issues.length > 0
          ? `事实体检完成：${data.audit.score}/10（已在正文标出 ${data.audit.issues.length} 处）`
          : `事实体检完成：${data.audit.score}/10（未发现硬伤）`,
      );
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setAuditing(false);
      onTraceRefresh();
    }
  };

  const handleBlindRead = async () => {
    if (!selectedSlug || !activeChapter) return;
    if (chapterContent.trim().length < 80) {
      onNotify("正文太短，先写完再做路人盲读", "error");
      return;
    }
    setBlindReading(true);
    try {
      if (dirty) onSaveChapter();
      const res = await fetch("/api/director/blind-read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: selectedSlug, chapterId: activeChapter.id }),
      });
      const data = (await res.json()) as {
        report?: typeof blindReport;
        error?: string;
      };
      if (!res.ok || !data.report) throw new Error(data.error ?? "盲读失败");
      setBlindReport(data.report);
      onNotify(`路人盲读追读分：${data.report.keepReadingScore}/10，已给 2 版强钩子新开头`);
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setBlindReading(false);
      onTraceRefresh();
    }
  };

  const handleApplyFixes = async (targetIdx: number | "all") => {
    if (!selectedSlug || !activeChapter || !factAudit) return;
    const picked =
      targetIdx === "all"
        ? factAudit.issues
        : factAudit.issues[targetIdx]
          ? [factAudit.issues[targetIdx]!]
          : [];
    if (picked.length === 0) return;

    setApplyingFixIdx(targetIdx);
    try {
      if (dirty) onSaveChapter();
      const res = await fetch("/api/director/apply-fixes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: selectedSlug,
          chapterId: activeChapter.id,
          issues: picked,
        }),
      });
      const data = (await res.json()) as {
        detail?: BookDetail;
        books?: BookSummary[];
        appliedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "应用修改失败");
      onDetailUpdated(data.detail, data.books);
      const updated = data.detail.chapters.find((c) => c.id === activeChapter.id);
      if (updated) onSelectChapter(updated);

      if (targetIdx === "all") {
        setFactAudit({ ...factAudit, issues: [] });
        setActiveIssueIdx(null);
        setAnnotateMode(false);
      } else {
        const remaining = factAudit.issues.filter((_, i) => i !== targetIdx);
        setFactAudit({
          ...factAudit,
          issues: remaining,
        });
        setActiveIssueIdx(remaining.length > 0 ? 0 : null);
        if (remaining.length === 0) setAnnotateMode(false);
      }
      onNotify(`已精准替换 ${data.appliedCount ?? picked.length} 处问题（未动其余正文，已保存新版本）`, "ok");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setApplyingFixIdx(null);
      onTraceRefresh();
    }
  };

  const handleFormatParagraphs = () => {
    const raw = chapterContent.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!raw) return;

    // Also re-merge mistakenly split attribution lines like:
    // "“我还没想好。”\n\n他顿了顿，“女方叫了律师。”" -> single cohesive paragraph
    const preMerged = raw.replace(
      /([。！？!?]”)\s*\n+\s*([^“\n]{1,18}[，,：:]\s*“)/g,
      "$1$2",
    );

    const out: string[] = [];
    for (const lineRaw of preMerged.split("\n")) {
      const line = lineRaw.trim();
      if (!line) continue;
      const split = line
        .replace(/”\s*“/g, "”\n“")
        .replace(/([。！？!?]”)\s*(?![^。\n]{0,18}[，,：:]\s*“)(?=[^\s”’）)])/g, "$1\n")
        .replace(/([。！？!?])\s*(?=“)/g, "$1\n");
      for (const p of split.split("\n")) {
        const t = p.trim();
        if (t) out.push(t);
      }
    }
    const formatted = out.join("\n\n");
    const changed = formatted !== chapterContent.trim();
    onChapterContentChange(formatted);
    onNotify(
      changed
        ? `已整理对话与段落（合并碎行、拆开粘连，共 ${out.length} 段），记得点「保存正文」`
        : `排版已经很清爽啦（共 ${out.length} 段）`,
      "ok",
    );
  };

  const handleResolveCandidate = async (candidateId: string, decision: "accepted" | "rejected") => {
    if (!selectedSlug) return;
    setResolvingId(candidateId);
    try {
      const res = await fetch(
        `/api/books/${encodeURIComponent(selectedSlug)}/candidates/${encodeURIComponent(candidateId)}/resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      );
      const data = (await res.json()) as {
        detail?: BookDetail;
        books?: BookSummary[];
        error?: string;
      };
      if (!res.ok || !data.detail) throw new Error(data.error ?? "操作失败");
      onDetailUpdated(data.detail, data.books);
      onNotify(decision === "accepted" ? "已入账，下一章会自动带上这条记忆" : "已忽略");
    } catch (err) {
      onNotify((err as Error).message, "error");
    } finally {
      setResolvingId(null);
    }
  };

  const wordCount = chapterContent.replace(/\s+/g, "").length;

  const rhythm = useMemo(() => {
    const cleaned = chapterContent.trim();
    if (cleaned.length < 40) return null;
    const lens = cleaned
      .split(/[。！？!?]+/)
      .map((s) => s.replace(/[\s“”"‘’']/g, "").length)
      .filter((n) => n >= 2);
    const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
    const std = lens.length
      ? Math.sqrt(lens.reduce((acc, n) => acc + (n - avg) ** 2, 0) / lens.length)
      : 0;
    const ignore = new Set(["APP", "PPT", "PDF", "VIP", "CEO", "ATM", "BMW", "SUV", "KTV", "POS", "SIM", "USB", "GPS", "WiFi", "OK", "ID", "IP", "A4", "A3", "B1", "B2"]);
    const foreign = Array.from(
      new Set((cleaned.match(/[a-zA-Z]{3,}/g) ?? []).filter((w) => !ignore.has(w) && !ignore.has(w.toUpperCase()))),
    ).slice(0, 6);

    // 热书工艺仪表（12 本对标书实证基线，与后端 analyzeChapterCraft 同口径）
    const paraLens = cleaned
      .split(/\r?\n/)
      .map((l) => l.replace(/\s/g, "").length)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    const medianPara = paraLens.length ? paraLens[Math.floor(paraLens.length / 2)]! : 0;
    const shortShare = lens.length ? lens.filter((n) => n <= 10).length / lens.length : 0;
    const totalChars = Math.max(1, cleaned.replace(/\s/g, "").length);
    let dialogueChars = 0;
    for (const m of cleaned.matchAll(/“([^”]*)”/g)) dialogueChars += m[1]!.length;
    for (const m of cleaned.matchAll(/"([^"]*)"/g)) dialogueChars += m[1]!.length;
    const dialogueShare = dialogueChars / totalChars;
    const clicheList = ["倒吸一口凉气", "瞳孔一缩", "瞳孔骤缩", "眉头紧皱", "眉头一皱", "嘴角勾起", "嘴角微微", "心中一凛", "心头一震", "冷汗直冒", "空气仿佛凝固", "空气瞬间凝固", "时间仿佛静止", "一股寒意", "深吸一口气", "眼中闪过一丝", "杀意凛然", "恐怖如斯", "不寒而栗", "毛骨悚然", "如临大敌"];
    let clicheCount = 0;
    const clicheHits: string[] = [];
    for (const phrase of clicheList) {
      const hits = cleaned.split(phrase).length - 1;
      if (hits > 0) {
        clicheCount += hits;
        clicheHits.push(`${phrase}×${hits}`);
      }
    }
    const clichePer10k = (clicheCount / totalChars) * 10000;
    const craftWarnings: string[] = [];
    if (paraLens.length >= 10 && medianPara > 45)
      craftWarnings.push(`段落中位 ${medianPara} 字偏长（热书约 21 字）`);
    if (lens.length >= 20 && avg > 30)
      craftWarnings.push(`句均 ${avg.toFixed(1)} 字偏长（热书约 15 字）`);
    if (lens.length >= 20 && shortShare < 0.15)
      craftWarnings.push(`≤10 字短句仅 ${(shortShare * 100).toFixed(0)}%（热书约 35–42%）`);
    if (totalChars >= 800 && dialogueShare > 0.38)
      craftWarnings.push(`对话占比 ${(dialogueShare * 100).toFixed(0)}% 偏高（热书约 11–13%）`);
    if (clichePer10k > 6)
      craftWarnings.push(`套词密度 ${clichePer10k.toFixed(1)}/万字偏高（热书 ≤3.5）：${clicheHits.slice(0, 3).join("、")}`);

    return {
      count: lens.length,
      avg: avg.toFixed(1),
      std: std.toFixed(1),
      min: lens.length ? Math.min(...lens) : 0,
      max: lens.length ? Math.max(...lens) : 0,
      foreign,
      medianPara,
      shortShare,
      dialogueShare,
      clichePer10k,
      clicheHits,
      warnings: craftWarnings,
    };
  }, [chapterContent]);

  const issueCount = factAudit?.issues.length ?? 0;

  const annotationData = useMemo(() => {
    const issues = factAudit?.issues ?? [];
    const foreign = rhythm?.foreign ?? [];
    type Range = {
      start: number;
      end: number;
      kind: "issue" | "foreign";
      issueIdx?: number;
      token?: string;
    };
    const ranges: Range[] = [];
    const matchedIssueIdxs = new Set<number>();

    issues.forEach((it, idx) => {
      const q = it.quote.replace(/^[「“"]|[」”"]$/g, "").trim();
      if (!q) return;
      let pos = chapterContent.indexOf(q);
      let len = q.length;
      if (pos === -1 && q.length > 12) {
        const head = q.slice(0, Math.min(18, q.length));
        pos = chapterContent.indexOf(head);
        len = head.length;
      }
      if (pos !== -1) {
        ranges.push({ start: pos, end: pos + len, kind: "issue", issueIdx: idx });
        matchedIssueIdxs.add(idx);
      }
    });

    for (const tok of foreign) {
      let from = 0;
      while (from < chapterContent.length) {
        const pos = chapterContent.indexOf(tok, from);
        if (pos === -1) break;
        ranges.push({ start: pos, end: pos + tok.length, kind: "foreign", token: tok });
        from = pos + tok.length;
      }
    }

    ranges.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    const merged: Range[] = [];
    let cursor = 0;
    for (const r of ranges) {
      if (r.start >= cursor) {
        merged.push(r);
        cursor = r.end;
      }
    }

    const segments: Array<{
      kind: "text" | "issue" | "foreign";
      text: string;
      issueIdx?: number;
    }> = [];
    let pos = 0;
    for (const r of merged) {
      if (r.start > pos) {
        segments.push({ kind: "text", text: chapterContent.slice(pos, r.start) });
      }
      segments.push({
        kind: r.kind,
        text: chapterContent.slice(r.start, r.end),
        ...(r.issueIdx !== undefined ? { issueIdx: r.issueIdx } : {}),
      });
      pos = r.end;
    }
    if (pos < chapterContent.length) {
      segments.push({ kind: "text", text: chapterContent.slice(pos) });
    }

    const unmatched = issues
      .map((it, idx) => ({ it, idx }))
      .filter(({ idx }) => !matchedIssueIdxs.has(idx));

    return { segments, unmatched };
  }, [chapterContent, factAudit, rhythm]);

  const jumpToEditQuote = (quote: string) => {
    setAnnotateMode(false);
    setTimeout(() => {
      const el = editorRef.current;
      if (!el) return;
      const q = quote.replace(/^[「“"]|[」”"]$/g, "").trim();
      const idx = q ? chapterContent.indexOf(q) : -1;
      el.focus();
      if (idx !== -1) {
        el.setSelectionRange(idx, idx + q.length);
        setSelRange({ start: idx, end: idx + q.length, text: q });
      }
    }, 30);
  };

  const ISSUE_LABEL_MAP: Record<string, string> = {
    entity_split: "人物裂变",
    time_math: "时间算术",
    money_math: "金额算术",
    realism_break: "现实穿帮",
    dialogue_repeat: "重复追问",
  };


  // ---- 五区面板：大纲 / 章纲总览 / 人物与设定 / 账本（写章区为下方原有流程）----
  const chapterPlans = (detail?.plans ?? []).filter((pl) => pl.scope === "chapter");
  const outlinePlans = (detail?.plans ?? [])
    .filter((pl) => pl.scope === "volume" || pl.scope === "arc")
    .sort((a, b) => (a.volume_no ?? 0) - (b.volume_no ?? 0));

  const outlinePanel = (
    <div className="stack" style={{ gap: 14 }}>
      <div style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, fontSize: 12.5, lineHeight: 1.6 }}>
        <strong>大纲层级（从上往下锚定每一章）</strong>
        <div style={{ color: "var(--ink-soft)", marginTop: 4 }}>
          总纲（核心契约：卖点/承诺/规则/长线演变）→ 卷纲·弧纲（每卷打什么、怎么升级）→ 章纲（在「写章」区每章一条：目标/冲突/转折/钩子）→ 分场细纲 beats。
          下面先把总纲和卷纲定住，章纲/细纲才有锚，不会写着写着跑偏。
        </div>
      </div>

      <div className="row-between">
        <strong>① 核心契约（大纲总纲）</strong>
        <button className="btn btn-primary btn-sm" disabled={savingContract} onClick={() => void handleSaveContract()}>
          {savingContract ? "保存中…" : "保存核心契约"}
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">核心卖点 / 脑洞一句话（hook）</span>
          <textarea className="textarea" style={{ minHeight: 56, fontSize: 13 }} placeholder="例：每天多活一年修为，但每次突破都会引来天劫提前结算…" value={contractForm.hook} onChange={(e) => setContractForm((f) => ({ ...f, hook: e.target.value }))} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">读者承诺（长期追读靠什么）</span>
          <textarea className="textarea" style={{ minHeight: 52, fontSize: 13 }} placeholder="例：无敌不憋屈，每 3 章必有一次当场见钱/见血的兑现…" value={contractForm.readerPromise} onChange={(e) => setContractForm((f) => ({ ...f, readerPromise: e.target.value }))} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">即时回报（前三章内要兑现什么）</span>
          <textarea className="textarea" style={{ minHeight: 52, fontSize: 13 }} placeholder="例：第 1 章亮金手指，第 2 章首口见效，第 3 章见证者放大…" value={contractForm.immediatePayoff} onChange={(e) => setContractForm((f) => ({ ...f, immediatePayoff: e.target.value }))} />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">主角欲望</span>
            <input className="input" placeholder="他到底想要什么（钱/复仇/回家/护住谁）" value={contractForm.protagonistDesire} onChange={(e) => setContractForm((f) => ({ ...f, protagonistDesire: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">主角弱点 / 代价 / 枷锁</span>
            <input className="input" placeholder="金手指的代价、性格短板、处境死穴" value={contractForm.protagonistFlaw} onChange={(e) => setContractForm((f) => ({ ...f, protagonistFlaw: e.target.value }))} />
          </label>
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">主要对手 / 阻力</span>
          <input className="input" placeholder="谁在卡他脖子（组织/对手/规则本身）" value={contractForm.antagonist} onChange={(e) => setContractForm((f) => ({ ...f, antagonist: e.target.value }))} />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">核心规则（每行一条）</span>
            <textarea className="textarea" style={{ minHeight: 76, fontSize: 13 }} placeholder={"如：优雅=无敌，但脏手即失效\n如：每日只能用一次，且会被世界意识盯上"} value={contractForm.coreRulesText} onChange={(e) => setContractForm((f) => ({ ...f, coreRulesText: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">禁忌（每行一条，绝不能写）</span>
            <textarea className="textarea" style={{ minHeight: 76, fontSize: 13 }} placeholder={"如：禁止主角圣母放虎归山\n如：禁止硬憋不还手的龟男桥段"} value={contractForm.taboosText} onChange={(e) => setContractForm((f) => ({ ...f, taboosText: e.target.value }))} />
          </label>
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">长线演变（大纲主线：这本书怎么烧满百万字）</span>
          <textarea className="textarea" style={{ minHeight: 76, fontSize: 13 }} placeholder="例：县城→省城→全球；每次换地图解锁新玩法；第 30 章阶段清盘、终局回收首章伏笔…" value={contractForm.arcChange} onChange={(e) => setContractForm((f) => ({ ...f, arcChange: e.target.value }))} />
        </label>
      </div>

      <div className="row-between">
        <strong>② 卷纲 / 弧纲（分卷大纲）</strong>
        <span className="muted-note">共 {outlinePlans.length} 条</span>
      </div>
      {outlinePlans.length === 0 && (
        <p className="muted-note">还没有卷纲——先在下面给第一卷立一条：这一卷要打穿的对手、换什么地图、章末留什么大钩子。</p>
      )}
      <div className="stack" style={{ gap: 8 }}>
        {outlinePlans.map((pl) => (
          <div key={pl.id} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10, background: "var(--surface)", fontSize: 12.5, lineHeight: 1.55 }}>
            <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
              <strong>
                <span className="badge">{pl.scope === "volume" ? `第 ${pl.volume_no ?? 1} 卷` : `弧线 ${pl.volume_no ?? 1}`}</span>{" "}
                《{pl.title}》
              </strong>
              <button className="btn btn-sm" onClick={() => startEditOutlinePlan(pl)}>编辑这条</button>
            </div>
            {pl.goal && <div><strong>目标：</strong>{pl.goal}</div>}
            {pl.conflict && <div><strong>核心冲突：</strong>{pl.conflict}</div>}
            {pl.turn && <div><strong>转折：</strong>{pl.turn}</div>}
            {pl.hook && <div><strong>卷末钩子：</strong>{pl.hook}</div>}
            {safeBeats(pl.beats_json).length > 0 && (
              <ol style={{ margin: "4px 0 0 18px", padding: 0, color: "var(--ink-soft)" }}>
                {safeBeats(pl.beats_json).map((b, i) => <li key={i}>{b}</li>)}
              </ol>
            )}
          </div>
        ))}
      </div>

      <div style={{ border: "1px dashed var(--border)", borderRadius: 10, padding: 12 }} className="stack">
        <strong style={{ fontSize: 13 }}>{outlinePlanForm.refKey ? `编辑中：${outlinePlanForm.refKey}` : "新建卷纲 / 弧纲"}</strong>
        <div style={{ display: "grid", gridTemplateColumns: "140px 110px 1fr", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">类型</span>
            <select className="select" value={outlinePlanForm.scope} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, scope: e.target.value as "volume" | "arc" }))}>
              <option value="volume">卷纲（第 N 卷）</option>
              <option value="arc">弧线（剧情弧）</option>
            </select>
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">卷号 / 弧号</span>
            <input className="input" type="number" min={1} value={outlinePlanForm.volumeNo} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, volumeNo: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">标题</span>
            <input className="input" placeholder="如：第一卷 · 县城起盘" value={outlinePlanForm.title} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, title: e.target.value }))} />
          </label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <input className="input" placeholder="本卷目标" value={outlinePlanForm.goal} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, goal: e.target.value }))} />
          <input className="input" placeholder="核心冲突" value={outlinePlanForm.conflict} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, conflict: e.target.value }))} />
          <input className="input" placeholder="关键转折（如第 30 章清盘）" value={outlinePlanForm.turn} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, turn: e.target.value }))} />
          <input className="input" placeholder="卷末钩子" value={outlinePlanForm.hook} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, hook: e.target.value }))} />
        </div>
        <textarea className="textarea" style={{ minHeight: 76, fontSize: 13 }} placeholder={"分段细纲（每行一段：起势 → 升级 → 清盘 → 新地图入口）"} value={outlinePlanForm.beatsText} onChange={(e) => setOutlinePlanForm((f) => ({ ...f, beatsText: e.target.value }))} />
        <div className="control-row" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" disabled={savingOutlinePlan} onClick={() => void handleSaveOutlinePlan()}>
            {savingOutlinePlan ? "保存中…" : "保存卷纲 / 弧纲"}
          </button>
          {outlinePlanForm.refKey && (
            <button className="btn btn-sm" onClick={() => setOutlinePlanForm({ ...EMPTY_OUTLINE_PLAN_FORM })}>取消编辑（新建）</button>
          )}
          <span className="muted-note">编辑已有条目时按 ref_key 覆盖同一条，不会重复建行。</span>
        </div>
      </div>
    </div>
  );

  const chaptersPanel = (
    <div className="stack" style={{ gap: 10 }}>
      <div style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, fontSize: 12.5, lineHeight: 1.6 }}>
        <strong>章纲总览</strong>
        <span style={{ color: "var(--ink-soft)" }}>
          {" "}—— 每章一条章纲（目标/冲突/转折/钩子/分场细纲），已排 {chapterPlans.length} / 共 {detail?.chapters.length ?? 0} 章。
          点「去写这章」跳到写章区继续编辑细纲与生成正文；「未排章纲」= 该章还没有拍板的章纲，AI 写章时会缺锚。
        </span>
      </div>
      {(detail?.chapters ?? []).map((ch) => {
        const pl = chapterPlans.find((x) => x.chapter_no === ch.chapter_no);
        return (
          <div key={ch.id} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10, background: "var(--surface)", fontSize: 12.5, lineHeight: 1.55 }}>
            <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
              <strong>
                第 {ch.chapter_no} 章 {ch.title}
                <span className="badge" style={{ marginLeft: 8 }}>{pl ? "✅ 已排章纲" : "⚠️ 未排章纲"}</span>
                <span className="muted-note" style={{ marginLeft: 8 }}>{ch.word_count} 字</span>
              </strong>
              <button className="btn btn-sm" onClick={() => jumpToChapter(ch.chapter_no)}>去写这章 →</button>
            </div>
            {pl ? (
              <div style={{ color: "var(--ink-soft)", marginTop: 4 }}>
                {pl.goal && <div><strong style={{ color: "var(--ink)" }}>目标：</strong>{pl.goal}</div>}
                {pl.conflict && <div><strong style={{ color: "var(--ink)" }}>冲突：</strong>{pl.conflict}</div>}
                {pl.turn && <div><strong style={{ color: "var(--ink)" }}>转折：</strong>{pl.turn}</div>}
                {pl.hook && <div><strong style={{ color: "var(--ink)" }}>钩子：</strong>{pl.hook}</div>}
                {safeBeats(pl.beats_json).length > 0 && (
                  <div>细纲 {safeBeats(pl.beats_json).length} 场：{safeBeats(pl.beats_json).join(" ／ ")}</div>
                )}
                <div className="muted-note">{frontLoopHint(ch.chapter_no)}</div>
              </div>
            ) : (
              <div className="muted-note" style={{ marginTop: 4 }}>{frontLoopHint(ch.chapter_no)}——点上方按钮去写章区排章纲或生成方向。</div>
            )}
          </div>
        );
      })}
      {chapterPlans.filter((pl) => !(detail?.chapters ?? []).some((c) => c.chapter_no === pl.chapter_no)).length > 0 && (
        <div className="muted-note">
          另有章纲先于章节存在：{chapterPlans.filter((pl) => !(detail?.chapters ?? []).some((c) => c.chapter_no === pl.chapter_no)).map((pl) => `第${pl.chapter_no}章` as string).join("、")}（点左侧「+ 新章」补齐章节后即可跳转）。
        </div>
      )}
    </div>
  );

  const peoplePanel = (
    <div className="stack" style={{ gap: 14 }}>
      <div style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, fontSize: 12.5, lineHeight: 1.6 }}>
        <strong>人物与设定卡（entity_cards）</strong>
        <span style={{ color: "var(--ink-soft)" }}>
          {" "}—— 写章时会自动注入最近登场的人物/规则。🔒 作者暗注是伏笔底牌，只给作者看；「演法提示」写这个人说话做事的腔调，能有效防降智。
        </span>
      </div>
      {["character", "location", "item", "rule", "faction"].map((kind) => {
        const items = (detail?.entities ?? []).filter((e) => e.kind === kind);
        if (items.length === 0) return null;
        return (
          <div key={kind} className="stack" style={{ gap: 8 }}>
            <strong style={{ fontSize: 13 }}>{ENTITY_KIND_LABELS[kind] ?? kind}（{items.length}）</strong>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
              {items.map((ent) => (
                <div key={ent.id} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10, background: "var(--surface)", fontSize: 12.5, lineHeight: 1.55 }}>
                  <div className="row-between" style={{ gap: 6, flexWrap: "wrap" }}>
                    <strong>{ent.name}</strong>
                    <button className="btn btn-sm btn-ghost" onClick={() => startEditEntity(ent)}>编辑</button>
                  </div>
                  <div className="control-row" style={{ gap: 4, flexWrap: "wrap", margin: "4px 0" }}>
                    <span className="badge" title="世界观确定性：硬设定/软设定/迷雾">{ent.canon_level === "hard" ? "硬设定" : ent.canon_level === "fog" ? "迷雾" : "软设定"}</span>
                    <span className="badge">{ent.status === "dead" ? "已故/退场" : ent.status === "disabled" ? "已停用" : ent.status === "temp" ? "临时" : "活跃"}</span>
                    {safeBeats(ent.aliases_json).length > 0 && <span className="badge">又名：{safeBeats(ent.aliases_json).join("、")}</span>}
                    {(ent.first_chapter_no || ent.last_chapter_no) && (
                      <span className="muted-note">第 {ent.first_chapter_no ?? "?"}–{ent.last_chapter_no ?? "?"} 章</span>
                    )}
                  </div>
                  {ent.public_brief && <div>{ent.public_brief}</div>}
                  {ent.acting_hint && <div style={{ color: "var(--ink-soft)" }}><strong style={{ color: "var(--ink)" }}>演法：</strong>{ent.acting_hint}</div>}
                  {ent.secret_note && <div style={{ color: "#b54708" }}>🔒 作者暗注：{ent.secret_note}</div>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {(detail?.entities ?? []).length === 0 && (
        <p className="muted-note">还没有任何设定卡——在下面先建主角、主要对手和核心规则，写章时 AI 才知道谁是谁、谁有底牌。</p>
      )}

      <div style={{ border: "1px dashed var(--border)", borderRadius: 10, padding: 12 }} className="stack">
        <strong style={{ fontSize: 13 }}>{editingEntityName ? `编辑设定卡：${editingEntityName}` : "新建设定卡"}</strong>
        <div style={{ display: "grid", gridTemplateColumns: "130px 1fr 1fr", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">类型</span>
            <select className="select" value={entityForm.kind} disabled={Boolean(editingEntityName)} onChange={(e) => setEntityForm((f) => ({ ...f, kind: e.target.value }))}>
              <option value="character">👤 人物</option>
              <option value="location">📍 地点</option>
              <option value="item">🎒 物品</option>
              <option value="rule">📜 规则</option>
              <option value="faction">🏯 势力</option>
            </select>
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">名称（锁定键）</span>
            <input className="input" placeholder="如：张榭 / 世界意识 / 青铜门" disabled={Boolean(editingEntityName)} value={entityForm.name} onChange={(e) => setEntityForm((f) => ({ ...f, name: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">别名（顿号分隔）</span>
            <input className="input" placeholder="如：小榭、瑞长老" value={entityForm.aliasesText} onChange={(e) => setEntityForm((f) => ({ ...f, aliasesText: e.target.value }))} />
          </label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">确定性</span>
            <select className="select" value={entityForm.canonLevel} onChange={(e) => setEntityForm((f) => ({ ...f, canonLevel: e.target.value }))}>
              <option value="hard">硬设定（不可改）</option>
              <option value="soft">软设定（可演绎）</option>
              <option value="fog">迷雾（留悬念）</option>
            </select>
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">状态</span>
            <select className="select" value={entityForm.status} onChange={(e) => setEntityForm((f) => ({ ...f, status: e.target.value }))}>
              <option value="active">活跃</option>
              <option value="dead">已故 / 退场</option>
              <option value="temp">临时</option>
              <option value="disabled">已停用</option>
            </select>
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">作用域 scope</span>
            <input className="input" placeholder="global / 卷一 / 第3章起" value={entityForm.scope} onChange={(e) => setEntityForm((f) => ({ ...f, scope: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">首次登场章号</span>
            <input className="input" type="number" min={1} placeholder="如 1" value={entityForm.firstChapterNo} onChange={(e) => setEntityForm((f) => ({ ...f, firstChapterNo: e.target.value }))} />
          </label>
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted-note">公开简介（读者能看到的）</span>
          <textarea className="textarea" style={{ minHeight: 56, fontSize: 13 }} placeholder="身份、外形、明面上的能力与处境…" value={entityForm.publicBrief} onChange={(e) => setEntityForm((f) => ({ ...f, publicBrief: e.target.value }))} />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">演法提示（防降智：他怎么说话、怎么算账）</span>
            <textarea className="textarea" style={{ minHeight: 64, fontSize: 13 }} placeholder="如：老狐狸，永远先算退路；说三句留一句；绝不主动挑衅强者…" value={entityForm.actingHint} onChange={(e) => setEntityForm((f) => ({ ...f, actingHint: e.target.value }))} />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted-note">🔒 作者暗注（伏笔底牌）</span>
            <textarea className="textarea" style={{ minHeight: 64, fontSize: 13 }} placeholder="如：其实是前代圣婴，第三卷揭晓；真实立场是双面间谍…" value={entityForm.secretNote} onChange={(e) => setEntityForm((f) => ({ ...f, secretNote: e.target.value }))} />
          </label>
        </div>
        <div className="control-row" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" disabled={savingEntity} onClick={() => void handleSaveEntity()}>
            {savingEntity ? "保存中…" : editingEntityName ? "保存修改" : "建档这张设定卡"}
          </button>
          {editingEntityName && (
            <button className="btn btn-sm" onClick={() => { setEditingEntityName(null); setEntityForm({ ...EMPTY_ENTITY_FORM }); }}>取消编辑</button>
          )}
          <span className="muted-note">编辑时名称/类型锁定（按类型+名称建卡）；要改名请新建一张，再把旧卡状态改「已停用」。</span>
        </div>
      </div>
    </div>
  );

  const ledgerPanel = (
    <div className="stack" style={{ gap: 14 }}>
      <strong>待拍板记账（{pendingCandidates.length}）</strong>
      {pendingCandidates.length === 0 && <p className="muted-note">暂无待拍板。写完章点「④ 章末静默记账」后，新事实会先出现在这里，你点「入账」才进正式账本。</p>}
      <div className="stack" style={{ gap: 8 }}>
        {pendingCandidates.map((cand) => {
          let payload: Record<string, unknown> = {};
          try { payload = JSON.parse(cand.payload_json) as Record<string, unknown>; } catch { payload = {}; }
          return (
            <div key={cand.id} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: 10, fontSize: 12.5 }}>
              <div style={{ fontWeight: 600, marginBottom: 3 }}>
                [{cand.type === "event" ? "事实" : cand.type === "promise" ? "伏笔" : cand.type === "character" ? "人物" : "规则"}]{" "}
                {String(payload.title ?? payload.name ?? "新条目")}
              </div>
              <div style={{ color: "var(--ink-soft)", lineHeight: 1.5, marginBottom: 6 }}>{String(payload.detail ?? payload.action ?? "")}</div>
              <div className="control-row" style={{ gap: 6 }}>
                <button className="btn btn-primary btn-sm" disabled={resolvingId === cand.id} onClick={() => void handleResolveCandidate(cand.id, "accepted")}>入账</button>
                <button className="btn btn-sm" disabled={resolvingId === cand.id} onClick={() => void handleResolveCandidate(cand.id, "rejected")}>忽略</button>
              </div>
            </div>
          );
        })}
      </div>

      <strong>已确认事实 / 事件账本（{detail?.events.length ?? 0}）</strong>
      {(detail?.events ?? []).length === 0 && <p className="muted-note">暂无已确认事实——拍板入账的「事实」会出现在这里，并自动注入后续写章上下文。</p>}
      <div className="stack" style={{ gap: 6 }}>
        {(detail?.events ?? []).slice().reverse().map((ev) => (
          <div key={ev.id} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 8, fontSize: 12.5, lineHeight: 1.5 }}>
            <strong>#{ev.seq}</strong>{ev.story_time ? ` [${ev.story_time}]` : ""} {ev.action}
            {ev.outcome ? <div className="muted-note">→ {ev.outcome}</div> : null}
          </div>
        ))}
      </div>

      <strong>活跃伏笔与死线（{detail?.promises.length ?? 0}）</strong>
      {(detail?.promises ?? []).length === 0 && <p className="muted-note">暂无伏笔——在「大纲」里定长线时顺手埋，或记账时把新伏笔拍板入账。</p>}
      <div className="stack" style={{ gap: 6 }}>
        {(detail?.promises ?? []).map((pr) => (
          <div key={pr.id} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 8, fontSize: 12.5, lineHeight: 1.5 }}>
            <strong>{pr.title}</strong>
            <span className="badge" style={{ marginLeft: 6 }}>{pr.kind === "foreshadow" ? "暗线伏笔" : "读者承诺"} · 热度 {pr.heat} · {pr.state}</span>
            {pr.detail ? <div className="muted-note">{pr.detail}</div> : null}
            {pr.target_hint ? <div className="muted-note">回收提示：{pr.target_hint}</div> : null}
          </div>
        ))}
      </div>

      <strong>章节摘要（记忆链）</strong>
      {(detail?.summaries ?? []).length === 0 && <p className="muted-note">暂无摘要——每章记账后这里会有一条 3 句摘要，写新章时自动带上最近 3 条。</p>}
      <div className="stack" style={{ gap: 6 }}>
        {(detail?.summaries ?? []).map((sm) => (
          <div key={sm.id} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 8, fontSize: 12.5, lineHeight: 1.5 }}>
            <strong>第 {sm.chapter_from}–{sm.chapter_to} 章</strong>
            <div>{sm.summary_3lines}</div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="split-layout">
      {/* Left Sidebar: Books + Chapters + Ledger */}
      <aside className="sidebar-card">
        <h3 style={{ marginBottom: 10 }}>新建空白书</h3>
        <div className="stack" style={{ gap: 8, marginBottom: 16 }}>
          <input
            className="input"
            placeholder="书名"
            value={newBookTitle}
            onChange={(e) => onNewBookTitleChange(e.target.value)}
          />
          <input
            className="input"
            placeholder="题材（如：都市现实 / 悬疑民俗）"
            value={newBookGenre}
            onChange={(e) => onNewBookGenreChange(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" onClick={onCreateBook}>
            + 直接开新书
          </button>
        </div>

        <h3 style={{ marginBottom: 8 }}>作品列表（{books.length}）</h3>
        <div className="stack" style={{ gap: 6, marginBottom: 16 }}>
          {books.length === 0 && (
            <p className="muted-note">还没有作品，可去「灵感发散台」挑一张点「一键开书」，或上方直接开新书。</p>
          )}
          {books.map((b) => (
            <button
              key={b.id}
              className={`list-item ${selectedSlug === b.slug ? "active" : ""}`}
              onClick={() => onOpenBook(b.slug)}
            >
              <div className="list-item-title">《{b.title}》</div>
              <div className="list-item-meta">
                {b.chapterCount} 章 · {b.totalWords} 字
                {b.pendingCandidates > 0 ? ` · 待拍板 ${b.pendingCandidates}` : ""}
              </div>
            </button>
          ))}
        </div>

        {detail && (
          <>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <h3 style={{ margin: 0 }}>章节目录</h3>
              <button className="btn btn-sm" onClick={onCreateChapter}>
                + 新章
              </button>
            </div>
            <div className="stack" style={{ gap: 4, marginBottom: 16 }}>
              {detail.chapters.map((ch) => (
                <button
                  key={ch.id}
                  className={`list-item ${activeChapterId === ch.id ? "active" : ""}`}
                  onClick={() => onSelectChapter(ch)}
                >
                  <div className="list-item-title">
                    第{ch.chapter_no}章 {ch.title}
                  </div>
                  <div className="list-item-meta">
                    {ch.word_count} 字 · rev {ch.rev}
                  </div>
                </button>
              ))}
            </div>

            <button className="btn btn-sm" style={{ width: "100%" }} onClick={onExportMarkdown}>
              导出全书 Markdown
            </button>
          </>
        )}
      </aside>

      {/* Main Director Stage */}
      <section className="editor-card">
        {!detail ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--ink-soft)" }}>
            <h2>先选一本书</h2>
            <p>打开左侧作品后，这里有五个工作区：✍️ 写章（方向 3 选 1 → 章纲细拍 → 两遍正文）、📖 大纲（核心契约 + 卷纲/弧纲）、🗂️ 章纲总览、👤 人物与设定、📒 账本（事实/伏笔/摘要）。</p>
          </div>
        ) : (
          <div className="stack" style={{ gap: 16 }}>
            {/* Book header strip: contract anchor always visible */}
            <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px", background: "var(--surface-muted)" }}>
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <strong>《{detail.book.title}》{detail.book.genre ? ` · ${detail.book.genre}` : ""}</strong>
                <span className="muted-note">
                  {detail.chapters.length} 章 · {chapterPlans.length} 条章纲 · {detail.entities.length} 张设定卡 · {outlinePlans.length} 条卷纲/弧纲
                </span>
              </div>
              <div className="muted-note" style={{ marginTop: 4, lineHeight: 1.55 }}>
                {detail.contract?.hook ? (
                  <>核心卖点：{detail.contract.hook}</>
                ) : (
                  <>
                    ⚠️ 尚未填写核心契约——卖点/主角/对手/规则都是空的，写章会缺锚。{" "}
                    <button className="btn btn-sm" onClick={() => setMainTab("outline")}>去「📖 大纲」补齐</button>
                  </>
                )}
              </div>
            </div>

            {/* Workspace tabs */}
            <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
              {([
                ["write", "✍️ 写章"],
                ["outline", "📖 大纲"],
                ["chapters", `🗂️ 章纲 ${chapterPlans.length}/${detail.chapters.length}`],
                ["people", `👤 人物与设定 ${detail.entities.length}`],
                ["ledger", pendingCandidates.length > 0 ? `📒 账本（${pendingCandidates.length} 待拍板）` : "📒 账本"],
              ] as const).map(([key, label]) => (
                <button key={key} className={`btn btn-sm ${mainTab === key ? "btn-primary" : ""}`} onClick={() => setMainTab(key)}>
                  {label}
                </button>
              ))}
            </div>

            {mainTab === "write" &&
              (!activeChapter ? (
                <div style={{ padding: 32, textAlign: "center", color: "var(--ink-soft)" }}>
                  <h3>先选一章或新建一章</h3>
                  <p>左侧章节目录点任意章即可开始写章；也可以先去「📖 大纲」把总纲和卷纲定住。</p>
                </div>
              ) : (
          <div className="stack" style={{ gap: 16 }}>
            {/* Top Bar */}
            <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
              <div className="control-row" style={{ gap: 8, flex: 1, minWidth: 220 }}>
                <span className="badge">第 {activeChapter.chapter_no} 章</span>
                <input
                  className="input"
                  style={{ flex: 1, fontWeight: 600, fontSize: 15 }}
                  value={chapterTitle}
                  onChange={(e) => onChapterTitleChange(e.target.value)}
                />
              </div>
              <div className="control-row" style={{ gap: 8 }}>
                <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>
                  {wordCount} 字 · rev {activeChapter.rev} {dirty ? "· 未保存" : "· 已落盘"}
                </span>
                {(issueCount > 0 || (rhythm?.foreign.length ?? 0) > 0) && (
                  <button
                    className={`btn btn-sm ${annotateMode ? "btn-primary" : ""}`}
                    onClick={() => setAnnotateMode((v) => !v)}
                  >
                    {annotateMode
                      ? "返回编辑"
                      : `正文批注 (${issueCount + (rhythm?.foreign.length ?? 0)})`}
                  </button>
                )}
                <button className="btn btn-sm" onClick={handleFormatParagraphs} title="自动拆开粘连对话、按段落留出空行">
                  一键排版换行
                </button>
                <button className="btn btn-primary btn-sm" disabled={saving} onClick={onSaveChapter}>
                  {saving ? "保存中…" : "保存正文"}
                </button>
              </div>
            </div>

            {/* Step 1 + 2: Chapter Director Outline Panel */}
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: 14,
                background: "var(--surface-muted)",
              }}
            >
              <div className="row-between" style={{ marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
                <strong>导演台 · 章纲方向 3 选 1 → 细纲拍板</strong>
                <div className="control-row" style={{ gap: 6 }}>
                  <button className="btn btn-sm" onClick={() => setPlanOpen((v) => !v)}>
                    {planOpen ? "收起细纲" : "展开细纲"}
                  </button>
                </div>
              </div>

              <div className="muted-note" style={{ marginBottom: 8, lineHeight: 1.55 }}>
                🧭 本章位置：{frontLoopHint(activeChapter.chapter_no)}
                {activePlan ? " · 本章章纲已保存到下方细纲区（可继续改）" : " · 本章尚无章纲——点「给 3 个方向」生成并拍板，或直接在下方细纲区手写"}
              </div>
              <div className="control-row" style={{ gap: 8, marginBottom: openingHooks.length > 0 || directions.length > 0 || planOpen ? 12 : 0, flexWrap: "wrap" }}>
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 200 }}
                  placeholder="可选：写你想找的感觉（如：别写算账流程，要更狠更搞笑/让人心里咯噔一下）"
                  value={authorHint}
                  onChange={(e) => setAuthorHint(e.target.value)}
                />
                <button
                  className="btn btn-sm btn-sage"
                  disabled={loadingHooks}
                  onClick={() => void handleGenerateOpeningHooks()}
                >
                  {loadingHooks ? "试吃生成中…" : "试吃 6 种开篇"}
                </button>
                <button
                  className="btn btn-sm"
                  disabled={loadingDirs}
                  onClick={() => void handleGenerateDirections()}
                >
                  {loadingDirs ? "构思 3 条走势中…" : "① 给 3 个方向"}
                </button>
              </div>

              {/* 6 Opening-Hook Archetype Tasters */}
              {openingHooks.length > 0 && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  {openingHooks.map((hk, i) => (
                    <div
                      key={i}
                      style={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        padding: 12,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        fontSize: 12.5,
                      }}
                    >
                      <div className="row-between" style={{ gap: 6 }}>
                        <strong>{hk.label}</strong>
                        <span className="badge">{hk.readerTrigger}</span>
                      </div>
                      <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.7, fontSize: 13 }}>
                        {hk.opening}
                      </div>
                      <div style={{ color: "var(--ink-soft)", lineHeight: 1.45 }}>
                        <strong>下一秒：</strong>
                        {hk.nextBeat}
                      </div>
                      <button
                        className="btn btn-primary btn-sm"
                        style={{ marginTop: "auto" }}
                        onClick={() => applyOpeningHook(hk)}
                      >
                        这个有意思 → 用它当开头
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* 3 Directions Cards */}
              {directions.length > 0 && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  {directions.map((dir, i) => (
                    <div
                      key={i}
                      style={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        padding: 10,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ fontWeight: 700 }}>
                        方向 {i + 1}：《{dir.title}》
                      </div>
                      <div style={{ color: "var(--ink-soft)" }}>{dir.angle}</div>
                      {(dir.loopNode || dir.engagementEngine) && (
                        <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
                          {dir.loopNode && (
                            <span className="badge" title="3 章小闭环 / 第30章拐点节点（12 本热书实证）">
                              🧭 {dir.loopNode}
                            </span>
                          )}
                          {dir.engagementEngine && (
                            <span className="badge" title="本章主打的段评互动引擎（27,575 条段评实证）">
                              💬 {dir.engagementEngine}
                            </span>
                          )}
                        </div>
                      )}
                      <div style={{ lineHeight: 1.45 }}>
                        <strong>转折：</strong>
                        {dir.turn}
                      </div>
                      <div style={{ lineHeight: 1.45 }}>
                        <strong>钩子：</strong>
                        {dir.hook}
                      </div>
                      <button
                        className="btn btn-primary btn-sm"
                        style={{ marginTop: "auto" }}
                        onClick={() => applyDirection(dir)}
                      >
                        选这条 → 填入细纲
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Editable Beats */}
              {planOpen && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="muted-note" style={{ lineHeight: 1.55 }}>
                    本章章纲（{activePlan ? "已保存过，可继续修改后覆盖" : "尚未保存——填完点「保存细纲」，或点上方方向卡自动填入"}）：
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="muted-note">本章目标</span>
                      <input className="input" placeholder="这一章要拿到什么（钱/情报/脸面/地盘）" value={planGoal} onChange={(e) => setPlanGoal(e.target.value)} />
                    </label>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="muted-note">核心冲突</span>
                      <input className="input" placeholder="谁在卡谁脖子、抢什么" value={planConflict} onChange={(e) => setPlanConflict(e.target.value)} />
                    </label>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="muted-note">关键转折</span>
                      <input className="input" placeholder="局势在哪一秒翻面" value={planTurn} onChange={(e) => setPlanTurn(e.target.value)} />
                    </label>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="muted-note">章末钩子</span>
                      <input className="input" placeholder="最后一行让读者必须点下一章的那件事" value={planHook} onChange={(e) => setPlanHook(e.target.value)} />
                    </label>
                  </div>
                  <div className="muted-note">分场细纲 beats（每行一场，建议写清：谁、在哪、冲突动作、兑现点）：</div>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 92, fontSize: 13, lineHeight: 1.55 }}
                    placeholder={"分场细纲（每行 1 场，3–5 场大白话）：\n1. 九点四十老陈把面包车停到民政局后巷...\n2. ...\n3. ..."}
                    value={planBeatsText}
                    onChange={(e) => setPlanBeatsText(e.target.value)}
                  />
                  <div className="control-row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 200 }}
                      placeholder="可选：给主笔的一句语气/细节叮嘱"
                      value={draftNote}
                      onChange={(e) => setDraftNote(e.target.value)}
                    />
                    <label style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={skipPolish}
                        onChange={(e) => setSkipPolish(e.target.checked)}
                      />
                      只出骨架（快）
                    </label>
                    <button
                      className="btn btn-sm"
                      disabled={savingPlan}
                      onClick={() => void handleSavePlan()}
                    >
                      {savingPlan ? "保存中…" : "保存细纲"}
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={drafting}
                      onClick={() => void handleDraftTwoPass()}
                    >
                      {drafting
                        ? skipPolish
                          ? "生成骨架初稿中…"
                          : "三步脱稿生成中（骨架→硬账→人味）…"
                        : "② 一键脱稿生成整章"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Step 3: Prose Editor OR Inline Annotated Prose View */}
            <div className="stack" style={{ gap: 8 }}>
              {annotateMode && (issueCount > 0 || (rhythm?.foreign.length ?? 0) > 0) ? (
                <div
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    background: "var(--surface)",
                    padding: 18,
                    minHeight: 460,
                    fontSize: 15,
                    lineHeight: 1.95,
                    fontFamily: '"Noto Serif SC", "PingFang SC", Georgia, serif',
                  }}
                >
                  <div
                    className="row-between"
                    style={{
                      marginBottom: 12,
                      paddingBottom: 10,
                      borderBottom: "1px solid var(--border)",
                      fontFamily: "system-ui, sans-serif",
                      fontSize: 12.5,
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <span>
                      <strong>正文批注模式</strong>：点击红/黄下划线原句即可原地处理
                      {factAudit ? `（${factAudit.score}/10 · ${factAudit.summary}）` : ""}
                    </span>
                    <div className="control-row" style={{ gap: 6 }}>
                      {issueCount > 0 && (
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={applyingFixIdx !== null}
                          onClick={() => void handleApplyFixes("all")}
                        >
                          {applyingFixIdx === "all" ? "精准修复中…" : `一键修复全部 (${issueCount})`}
                        </button>
                      )}
                      <button className="btn btn-sm" onClick={() => setAnnotateMode(false)}>
                        返回编辑
                      </button>
                    </div>
                  </div>

                  <div style={{ whiteSpace: "pre-wrap" }}>
                    {annotationData.segments.map((seg, si) => {
                      if (seg.kind === "text") {
                        return <span key={si}>{seg.text}</span>;
                      }
                      if (seg.kind === "foreign") {
                        return (
                          <mark
                            key={si}
                            title="疑似外语错词，点击返回编辑修改"
                            onClick={() => jumpToEditQuote(seg.text)}
                            style={{
                              background: "#fee4e2",
                              color: "#b42318",
                              textDecoration: "underline wavy #d92d20",
                              borderRadius: 4,
                              padding: "1px 3px",
                              cursor: "pointer",
                            }}
                          >
                            {seg.text}
                          </mark>
                        );
                      }
                      const idx = seg.issueIdx!;
                      const it = factAudit?.issues[idx];
                      if (!it) return <span key={si}>{seg.text}</span>;
                      const isActive = activeIssueIdx === idx;
                      const isHigh = it.severity === "high";
                      return (
                        <span key={si}>
                          <mark
                            onClick={() => setActiveIssueIdx(isActive ? null : idx)}
                            style={{
                              background: isActive
                                ? isHigh
                                  ? "#fecdd3"
                                  : "#fde68a"
                                : isHigh
                                  ? "#fef3f2"
                                  : "#fffaeb",
                              color: "inherit",
                              textDecoration: `underline wavy ${isHigh ? "#d92d20" : "#d97706"}`,
                              textUnderlineOffset: 4,
                              borderRadius: 4,
                              padding: "1px 3px",
                              cursor: "pointer",
                            }}
                          >
                            {seg.text}
                            <sup
                              style={{
                                fontFamily: "system-ui, sans-serif",
                                fontSize: 10.5,
                                fontWeight: 700,
                                marginLeft: 3,
                                color: isHigh ? "#b42318" : "#b54708",
                              }}
                            >
                              [{ISSUE_LABEL_MAP[it.kind] ?? it.kind}]
                            </sup>
                          </mark>
                          {isActive && (
                            <span
                              style={{
                                display: "block",
                                margin: "8px 0 12px",
                                padding: "10px 12px",
                                borderRadius: 10,
                                border: `1px solid ${isHigh ? "#fecdca" : "#fedf89"}`,
                                background: isHigh ? "#fffbfa" : "#fffcf5",
                                fontFamily: "system-ui, sans-serif",
                                fontSize: 12.5,
                                lineHeight: 1.55,
                                whiteSpace: "normal",
                              }}
                            >
                              <div style={{ fontWeight: 700, marginBottom: 3 }}>
                                {ISSUE_LABEL_MAP[it.kind] ?? it.kind}：{it.problem}
                              </div>
                              <div style={{ color: "#2d6a4f", marginBottom: 8 }}>
                                ↳ 建议：{it.fixHint}
                              </div>
                              <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
                                <button
                                  className="btn btn-primary btn-sm"
                                  disabled={applyingFixIdx !== null}
                                  onClick={() => void handleApplyFixes(idx)}
                                >
                                  {applyingFixIdx === idx ? "修复中…" : "应用这一条"}
                                </button>
                                <button
                                  className="btn btn-sm"
                                  onClick={() => jumpToEditQuote(it.quote)}
                                >
                                  定位去手改
                                </button>
                                <button
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => {
                                    if (!factAudit) return;
                                    const remaining = factAudit.issues.filter((_, i) => i !== idx);
                                    setFactAudit({ ...factAudit, issues: remaining });
                                    setActiveIssueIdx(remaining.length > 0 ? 0 : null);
                                    if (remaining.length === 0) setAnnotateMode(false);
                                  }}
                                >
                                  忽略这条
                                </button>
                              </div>
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </div>

                  {annotationData.unmatched.length > 0 && (
                    <div
                      style={{
                        marginTop: 16,
                        paddingTop: 12,
                        borderTop: "1px dashed var(--border)",
                        fontFamily: "system-ui, sans-serif",
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ color: "var(--ink-soft)", marginBottom: 6 }}>
                        未能逐字定位到原文的提醒（仍可直接应用修复）：
                      </div>
                      {annotationData.unmatched.map(({ it, idx }) => (
                        <div
                          key={idx}
                          style={{
                            padding: 8,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            marginBottom: 6,
                            background: "var(--surface-muted)",
                          }}
                        >
                          <div className="row-between" style={{ gap: 8 }}>
                            <strong>[{ISSUE_LABEL_MAP[it.kind] ?? it.kind}] {it.problem}</strong>
                            <button
                              className="btn btn-sm btn-sage"
                              disabled={applyingFixIdx !== null}
                              onClick={() => void handleApplyFixes(idx)}
                            >
                              应用这一条
                            </button>
                          </div>
                          <div style={{ color: "var(--ink-soft)" }}>原文：「{it.quote}」</div>
                          <div style={{ color: "#2d6a4f" }}>↳ {it.fixHint}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <textarea
                  ref={editorRef}
                  className="textarea"
                  style={{
                    minHeight: 460,
                    fontSize: 15,
                    lineHeight: 1.85,
                    fontFamily: '"Noto Serif SC", "PingFang SC", Georgia, serif',
                    padding: 16,
                  }}
                  placeholder="点上方「② 一键脱稿生成整章」，或者直接在这里动笔。选中任意一段文字即可「划线吐槽局部重写」…"
                  value={chapterContent}
                  onChange={(e) => onChapterContentChange(e.target.value)}
                  onMouseUp={captureSelection}
                  onKeyUp={captureSelection}
                />
              )}

              {/* Selection Rewrite Bar */}
              {selRange && !rewritePreview && (
                <div
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: 10,
                    background: "var(--surface-muted)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12.5 }}>
                    <strong>已选中 {selRange.text.length} 字：</strong>
                    <span style={{ color: "var(--ink-soft)" }}>
                      「{selRange.text.slice(0, 80)}
                      {selRange.text.length > 80 ? "…" : ""}」
                    </span>
                  </div>
                  <div className="control-row" style={{ gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="吐槽/修改指令（如：太像旁白念说明书了，改成对话和手部动作）"
                      value={rewriteNote}
                      onChange={(e) => setRewriteNote(e.target.value)}
                    />
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={rewriting}
                      onClick={() => void handleRewriteSelection()}
                    >
                      {rewriting ? "重写中…" : "③ 只重写选中段"}
                    </button>
                    <button className="btn btn-sm" onClick={() => setSelRange(null)}>
                      取消
                    </button>
                  </div>
                </div>
              )}

              {/* Rewrite Diff Preview */}
              {rewritePreview && (
                <div
                  style={{
                    border: "1px solid var(--accent-soft, #d4a373)",
                    borderRadius: 10,
                    padding: 12,
                    background: "var(--surface)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div className="row-between">
                    <strong style={{ fontSize: 13 }}>局部重写对照</strong>
                    {rewritePreview.note && (
                      <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                        {rewritePreview.note}
                      </span>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 13 }}>
                    <div
                      style={{
                        background: "var(--surface-muted)",
                        borderRadius: 8,
                        padding: 10,
                        whiteSpace: "pre-wrap",
                        lineHeight: 1.65,
                      }}
                    >
                      <div style={{ fontSize: 11.5, color: "var(--ink-soft)", marginBottom: 4 }}>原文</div>
                      {rewritePreview.original}
                    </div>
                    <div
                      style={{
                        background: "#f4faf5",
                        border: "1px solid #b7dfc0",
                        borderRadius: 8,
                        padding: 10,
                        whiteSpace: "pre-wrap",
                        lineHeight: 1.65,
                      }}
                    >
                      <div style={{ fontSize: 11.5, color: "#2d6a4f", marginBottom: 4 }}>重写后</div>
                      {rewritePreview.replacement}
                    </div>
                  </div>
                  <div className="control-row" style={{ gap: 8 }}>
                    <button className="btn btn-primary btn-sm" onClick={applyRewritePreview}>
                      只替换这一段
                    </button>
                    <button className="btn btn-sm" onClick={() => setRewritePreview(null)}>
                      放弃重写
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Step 3.5: Humanize / Voice Cadence Rewrite */}
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: 12,
                background: "var(--surface)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13 }}>换人味腔调</strong>
                  {(
                    [
                      ["street_dry", "市井冷幽默"],
                      ["plain_spoken", "口语大白话"],
                      ["crisp_fast", "干脆快节奏"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      className={`btn btn-sm ${voice === key ? "btn-primary" : ""}`}
                      onClick={() => setVoice(key)}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => setShowSampleBox((v) => !v)}
                  >
                    {showSampleBox ? "收起文风样板" : styleSample.trim() ? "已填文风样板 ✓" : "+ 贴我的文风样板"}
                  </button>
                </div>
                <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-sm"
                    disabled={blindReading}
                    onClick={() => void handleBlindRead()}
                  >
                    {blindReading ? "路人盲读中…" : "路人盲读·测开篇"}
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={auditing}
                    onClick={() => void handleFactAudit()}
                  >
                    {auditing ? "核查事实/算术中…" : "发稿前事实体检"}
                  </button>
                  <button
                    className="btn btn-sm btn-sage"
                    disabled={humanizing}
                    onClick={() => void handleHumanize()}
                  >
                    {humanizing ? "换腔调重写中…" : "去工整感 · 换人味重写"}
                  </button>
                </div>
              </div>
              {showSampleBox && (
                <textarea
                  className="textarea"
                  style={{ minHeight: 86, fontSize: 12.5, lineHeight: 1.6 }}
                  placeholder="可选：贴 1–3 段你自己写过或最顺眼的文字（只学长短句节奏、标点和口吻，不搬情节），自动记在本机浏览器里。"
                  value={styleSample}
                  onChange={(e) => setStyleSample(e.target.value)}
                />
              )}
              <div className="muted-note">
                两步<strong>脱稿重讲</strong>：先抽成干巴巴的事实条目、彻底甩开原句，再按选定腔调从零重写（避免贴着原稿改词残留 AI 句式；保留原版本 rev）。
              </div>
              {rhythm && (
                <div
                  style={{
                    fontSize: 12,
                    color: rhythm.foreign.length > 0 ? "#b42318" : "var(--ink-soft)",
                    background: rhythm.foreign.length > 0 ? "#fef3f2" : "var(--surface-muted)",
                    border: `1px solid ${rhythm.foreign.length > 0 ? "#fecdca" : "var(--border)"}`,
                    borderRadius: 8,
                    padding: "6px 10px",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                  }}
                >
                  <span>
                    实时节奏体检：{rhythm.count} 句 · 均长 {rhythm.avg} 字 · 落差 σ={rhythm.std}（{rhythm.min}–{rhythm.max} 字）
                    {Number(rhythm.std) < 9 ? " · 偏齐整短句" : Number(rhythm.std) >= 14 ? " · 长短错落 ✓" : ""}
                    {" · "}段落中位 {rhythm.medianPara} 字（热书≈21） · ≤10字句 {(rhythm.shortShare * 100).toFixed(0)}%（热书≈35–42%） · 对话 {(rhythm.dialogueShare * 100).toFixed(0)}%（热书≈11–13%） · 套词 {rhythm.clichePer10k.toFixed(1)}/万字（热书≤3.5）
                    {rhythm.warnings.length > 0 ? " · ⚠️ " + rhythm.warnings.join("；") : " · ✅ 达标热书基线"}
                  </span>
                  {rhythm.foreign.length > 0 && (
                    <strong>疑似异语错词：{rhythm.foreign.join("、")}</strong>
                  )}
                </div>
              )}

              {factAudit && !annotateMode && (
                <div
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: 10,
                    background: "var(--surface-muted)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                    <strong>
                      事实/算术体检（{factAudit.auditorName} · {factAudit.score}/10）：
                      <span style={{ fontWeight: 400 }}>{factAudit.summary}</span>
                    </strong>
                    <div className="control-row" style={{ gap: 6 }}>
                      {factAudit.issues.length > 0 && (
                        <>
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              setAnnotateMode(true);
                              setActiveIssueIdx(0);
                            }}
                          >
                            在正文里高亮查看 ({factAudit.issues.length})
                          </button>
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={applyingFixIdx !== null}
                            onClick={() => void handleApplyFixes("all")}
                          >
                            {applyingFixIdx === "all" ? "精准修复中…" : "一键修复全部"}
                          </button>
                        </>
                      )}
                      <button className="btn btn-sm btn-ghost" onClick={() => setFactAudit(null)}>
                        收起
                      </button>
                    </div>
                  </div>
                  {factAudit.issues.length === 0 ? (
                    <div style={{ color: "#2d6a4f" }}>未发现明显的人物裂变、算术错误或现实穿帮，可直接发稿或记账。</div>
                  ) : (
                    <div className="muted-note">
                      点上方「在正文里高亮查看」即可直接在出问题的原句下面点「应用这一条」或「定位去手改」。
                    </div>
                  )}
                  {factAudit.checkedLedger && (
                    <details style={{ fontSize: 12 }}>
                      <summary style={{ cursor: "pointer", color: "var(--ink-soft)" }}>
                        查看审校硬账核对过程
                      </summary>
                      <pre
                        style={{
                          whiteSpace: "pre-wrap",
                          margin: "6px 0 0",
                          padding: 8,
                          borderRadius: 6,
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          fontFamily: "inherit",
                        }}
                      >
                        {factAudit.checkedLedger}
                      </pre>
                    </details>
                  )}
                </div>
              )}

              {blindReport && (
                <div
                  style={{
                    border: "1px solid var(--accent-soft, #d4a373)",
                    borderRadius: 12,
                    padding: 12,
                    background: "var(--surface)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    fontSize: 12.5,
                  }}
                >
                  <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                    <strong>
                      路人盲读追读分（{blindReport.keepReadingScore}/10 · 屏蔽了大纲和设定）
                    </strong>
                    <button className="btn btn-sm btn-ghost" onClick={() => setBlindReport(null)}>
                      收起
                    </button>
                  </div>
                  <div style={{ background: "#fef3f2", border: "1px solid #fecdca", borderRadius: 8, padding: 8, lineHeight: 1.5 }}>
                    <div>
                      <strong>最先想划走的一句：</strong>「{blindReport.dropOffQuote}」
                    </div>
                    <div style={{ color: "#b42318", marginTop: 3 }}>
                      原因：{blindReport.dropOffReason}
                    </div>
                  </div>
                  {blindReport.missingElements.length > 0 && (
                    <div className="control-row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <span style={{ color: "var(--ink-soft)" }}>本章最缺：</span>
                      {blindReport.missingElements.map((el, i) => (
                        <span key={i} className="badge">{el}</span>
                      ))}
                    </div>
                  )}
                  {blindReport.craft && (
                    <div style={{ background: "var(--surface-muted)", border: "1px solid var(--border)", borderRadius: 8, padding: 8, lineHeight: 1.55 }}>
                      <strong>工艺体检（确定性数据 · 热书基线对照）：</strong>
                      段落中位 {blindReport.craft.medianParagraphChars} 字（≈21）· 句均 {blindReport.craft.avgLen} 字（≈15）· ≤10字句 {(blindReport.craft.shortSentenceShare * 100).toFixed(0)}%（≈35–42%）· 对话 {(blindReport.craft.dialogueShare * 100).toFixed(0)}%（≈11–13%）· 套词 {blindReport.craft.clichePer10k}/万字（≤3.5）
                      {blindReport.craft.clicheHits.length > 0 && (
                        <div style={{ color: "#b42318" }}>套词命中：{blindReport.craft.clicheHits.join("、")}</div>
                      )}
                      {blindReport.craft.warnings.length > 0 ? (
                        <div style={{ color: "#b54708" }}>⚠️ {blindReport.craft.warnings.join("；")}</div>
                      ) : (
                        <div style={{ color: "#027a48" }}>✅ 无量化预警，工艺达标</div>
                      )}
                    </div>
                  )}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
                    {blindReport.hookRewrites.map((hr, i) => (
                      <div
                        key={i}
                        style={{
                          background: "var(--surface-muted)",
                          border: "1px solid var(--border)",
                          borderRadius: 10,
                          padding: 10,
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <div style={{ fontWeight: 700 }}>强钩子开头 {i + 1}：{hr.angle}</div>
                        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.75 }}>{hr.opening}</div>
                        <button
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: "auto" }}
                          onClick={() => {
                            const splitIdx = chapterContent.indexOf("\n\n", 180);
                            const rest = splitIdx !== -1 ? chapterContent.slice(splitIdx + 2) : chapterContent;
                            onChapterContentChange(`${hr.opening.trim()}\n\n${rest}`);
                            onNotify(`已替换前段为「${hr.angle}」强钩子开头，记得通顺衔接并点「保存正文」`, "ok");
                          }}
                        >
                          用这版替换开头
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Step 4: End-of-Chapter Silent Bookkeeping */}
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                padding: 12,
                background: "var(--surface-muted)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13 }}>
                  <strong>④ 章末静默记账</strong>{" "}
                  <span style={{ color: "var(--ink-soft)" }}>
                    （自动更新 3 句摘要 + 提取 ≤3 条待拍板新事实，带进下一章）
                  </span>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={bookkeeping}
                  onClick={() => void handleBookkeep()}
                >
                  {bookkeeping ? "记账提取中…" : "更新本章摘要与待拍板"}
                </button>
              </div>
              {activeSummary && (
                <div
                  style={{
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    padding: 10,
                    fontSize: 13,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {activeSummary.summary_3lines}
                </div>
              )}
            </div>
                </div>
              ))}
            {mainTab === "outline" && outlinePanel}
            {mainTab === "chapters" && chaptersPanel}
            {mainTab === "people" && peoplePanel}
            {mainTab === "ledger" && ledgerPanel}
          </div>
        )}
      </section>
    </div>
  );
}
