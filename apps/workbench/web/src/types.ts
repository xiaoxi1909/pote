export type ModelRole = "spark" | "draft" | "ledger" | "critic";
export type ProviderPresetKey = "deepseek" | "qwen" | "openai" | "ollama" | "custom";

export interface PublicModelProvider {
  id: string;
  name: string;
  preset: ProviderPresetKey;
  baseUrl: string;
  model: string;
  temperature?: number;
  enabled: boolean;
  hasKey: boolean;
  keyPreview: string;
  /** Transient draft field kept only in browser memory before save */
  apiKeyDraft?: string;
}

export interface PublicModelsConfig {
  providers: PublicModelProvider[];
  roles: Record<ModelRole, string | null>;
  raceProviderIds: string[];
}

export interface PresetInfo {
  label: string;
  baseUrl: string;
  defaultModel: string;
  note: string;
}

export interface SeedTriple {
  role: string;
  rule: string;
  emotion: string;
}

export interface SparkAxes {
  arena: string;
  cost: string;
  driver: string;
  escalation: string;
}

export interface SparkAuditIssue {
  kind:
    | "logic_contradiction"
    | "rule_self_break"
    | "payoff_mismatch"
    | "cliche_echo"
    | "arc_dead_end";
  severity: "high" | "medium" | "low";
  evidence: string;
  fixHint: string;
}

export interface SparkAudit {
  score: number;
  verdict: "pass" | "warn" | "fix";
  summary: string;
  issues: SparkAuditIssue[];
  auditorName: string;
  auditorModel: string;
  checkedAt: string;
}

export type EntryMode = "emotion" | "character" | "refract" | "concept";

export interface EntryModeMeta {
  key: EntryMode;
  label: string;
  tagline: string;
  placeholder: string;
  starterChips: string[];
}

export interface DistilledTension {
  id: string;
  label: string;
  essence: string;
  humanStake: string;
}

export interface DistillResult {
  strippedNouns: string[];
  tensions: DistilledTension[];
  leakedTokens: Record<string, string[]>;
}

export interface LivingSeed {
  id: string;
  title: string;
  oneLiner: string;
  aliveFactor: string;
  arenaHint: string;
  threeDoors: string[];
  tags: string[];
  entryMode: EntryMode;
  sourceNote: string;
  axes?: SparkAxes;
  providerId: string;
  providerName: string;
  modelName: string;
  createdAt: string;
}

export interface SparkThreeGates {
  early: string;
  mid: string;
  late: string;
}

export interface SparkCard {
  id: string;
  title: string;
  hook: string;
  opening200: string;
  ch3Payoff: string;
  costAndLimit: string;
  longArcEngine?: string;
  threeGates?: SparkThreeGates;
  ch50DeathTrap: string;
  tags: string[];
  blindLabel: string;
  providerId: string;
  providerName: string;
  modelName: string;
  seeds: SeedTriple;
  entryMode?: EntryMode;
  sourceNote?: string;
  axes?: SparkAxes;
  audit?: SparkAudit;
  createdAt: string;
  raceId: string;
  status: "active" | "liked" | "rejected";
  rejectNote?: string;
}

export interface BookSummary {
  id: string;
  title: string;
  slug: string;
  genre: string;
  style_notes: string;
  chapterCount: number;
  totalWords: number;
  pendingCandidates: number;
  updated_at: string;
}

export interface ChapterRow {
  id: string;
  chapter_no: number;
  title: string;
  content: string;
  word_count: number;
  md_path: string;
  rev: number;
  updated_at: string;
}

export interface BookDetail {
  book: {
    id: string;
    title: string;
    slug: string;
    genre: string;
    style_notes: string;
  };
  contract: {
    hook: string;
    reader_promise: string;
    immediate_payoff: string;
    protagonist_desire: string;
    protagonist_flaw: string;
    antagonist: string;
    core_rules_json: string;
    arc_change: string;
    taboos_json: string;
  } | null;
  chapters: ChapterRow[];
  plans: Array<{
    id: string;
    scope: string;
    ref_key: string;
    volume_no: number | null;
    chapter_no: number | null;
    title: string;
    goal: string;
    conflict: string;
    turn: string;
    hook: string;
    beats_json: string;
    status: string;
    rev?: number;
  }>;
  entities: Array<{
    id: string;
    kind: string;
    name: string;
    aliases_json: string;
    scope: string;
    canon_level: string;
    public_brief: string;
    secret_note: string;
    acting_hint: string;
    status: string;
    first_chapter_no: number | null;
    last_chapter_no: number | null;
  }>;
  promises: Array<{
    id: string;
    kind: "promise" | "foreshadow";
    visibility: "reader" | "author_only";
    title: string;
    detail: string;
    heat: number;
    state: string;
    target_hint: string;
    clue_quote_status: string;
  }>;
  candidates: Array<{
    id: string;
    chapter_id: string | null;
    type: string;
    payload_json: string;
    quote_anchor: string;
    status: string;
    reject_reason: string;
    source: string;
    created_at: string;
  }>;
  events: Array<{
    id: string;
    seq: number;
    story_time: string;
    kind: string;
    action: string;
    outcome: string;
    irreversible: number;
    quote_anchor: string;
    confirmed_at: string;
  }>;
  summaries: Array<{
    id: string;
    scope: string;
    ref_id: string;
    chapter_from: number;
    chapter_to: number;
    summary_3lines: string;
    key_entities_json: string;
    updated_at: string;
  }>;
}

export interface ChapterDirection {
  title: string;
  angle: string;
  goal: string;
  conflict: string;
  turn: string;
  hook: string;
  beats: string[];
  promiseHint: string;
  /** 3 章小闭环节点 / 第30章拐点标注（后端实证规则注入，旧数据可能缺失） */
  loopNode?: string;
  /** 本章主打段评互动引擎（谋略推演/造梗外号/伏笔猜谜/国民痛点梗回收） */
  engagementEngine?: string;
}

export interface ChapterCraftReport {
  sentenceCount: number;
  avgLen: number;
  stdDev: number;
  minLen: number;
  maxLen: number;
  foreignTokens: string[];
  cadenceHint: string;
  paragraphCount: number;
  medianParagraphChars: number;
  shortSentenceShare: number;
  dialogueShare: number;
  clicheCount: number;
  clichePer10k: number;
  clicheHits: string[];
  warnings: string[];
}

export interface AiTraceEntry {
  attempts?: number;
  id: string;
  startedAt: string;
  startedMs: number;
  finishedAt?: string;
  durationMs?: number;
  status: "running" | "ok" | "error";
  label: string;
  providerName: string;
  model: string;
  endpointHost: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  thinkingSuppressed?: boolean;
  systemPrompt: string;
  userPrompt: string;
  reasoning?: string;
  output?: string;
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  error?: string;
}

export interface AppStatePayload {
  libraryDir: string;
  models: PublicModelsConfig;
  presets: Record<ProviderPresetKey, PresetInfo>;
  entryModes: Record<EntryMode, EntryModeMeta>;
  taste: string;
  books: BookSummary[];
  recentSparks: SparkCard[];
}

export async function api<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}
