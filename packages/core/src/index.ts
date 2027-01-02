export { InputError, ModelOutputError } from "./errors.js";
// Fanqie (番茄小说) data acquisition: web boards/detail/search + signed app
// comments/directory. See fanqie.ts for the field spec.
export {
  FANQIE_DATA_SPEC,
  FANQIE_WEB_BASE,
  FANQIE_SEARCH_BASE,
  decodeFanqiePUA,
  extractFanqieFontId,
  hasFanqiePUA,
  parseFanqieRankBoards,
  parseFanqieBookListEnvelope,
  parseFanqieBookDetailHtml,
  parseFanqieSearchEnvelope,
  parseFanqieCommentsData,
  parseFanqieChapterCommentSummary,
  parseReadCount,
  normalizeFanqieScore,
  extractFanqieTagList,
  mapFanqieAppBookInfo,
  FanqieWebClient,
  FanqieAppClient,
  FanqieSnapshotStore,
  createFanqieService,
  createFanqieStore,
} from "./fanqie.js";
export type {
  FanqieBook,
  FanqieBookDetail,
  FanqieBoard,
  FanqieBookSnapshot,
  FanqieChapterMeta,
  FanqieComment,
  FanqieCommentPage,
  FanqieChapterCommentSummary,
  FanqieDataFieldSpec,
  FanqieService,
  FanqieStore,
  FanqieFetcher,
  FanqieFetchResponse,
} from "./fanqie.js";
export {
  fanqieSm3,
  fanqieXGorgon,
  fanqieHelios,
  fanqieXmxor,
  fanqieKeyHash,
  fanqieAssembleMedusa,
  signFanqieGET,
  signFanqiePOST,
} from "./fanqieSign.js";
export type { FanqieEntropy, FanqieSignedRequest } from "./fanqieSign.js";

export { stripInternalLabels } from "./wildsparks.js";
import { homedir } from "node:os";
import { join } from "node:path";

export {
  BookInputSchema,
  CANDIDATE_SOURCES,
  CANDIDATE_STATUSES,
  CANDIDATE_TYPES,
  CANON_LEVELS,
  CHAPTER_STATUSES,
  CandidateInputSchema,
  ChapterInputSchema,
  ENTITY_KINDS,
  ENTITY_STATUSES,
  EVENT_KINDS,
  EntityCardInputSchema,
  PLAN_SCOPES,
  PLAN_STATUSES,
  PROMISE_KINDS,
  PROMISE_STATES,
  PROMISE_VISIBILITIES,
  PromiseInputSchema,
  QUOTE_STATUSES,
  REVISION_SOURCES,
  SCHEMA_VERSION,
  SUMMARY_SCOPES,
  StoryContractInputSchema,
  StoryEventInputSchema,
  StoryPlanInputSchema,
  TABLE_NAMES,
  getSchemaVersion,
  initDatabase,
  listTables,
  openDatabase,
} from "./schema.js";
export type { TableName } from "./schema.js";

export {
  DEFAULT_TASTE_MD,
  LibraryStore,
  StateConflictError,
  atomicWriteFile,
  countChars,
  sanitizeSegment,
  sha256,
} from "./storage.js";
export type {
  BookDetail,
  BookRow,
  BookSummary,
  CandidateRow,
  ChapterRow,
  EntityCardRow,
  MemorySummaryRow,
  PromiseRow,
  StoryContractRow,
  StoryEventRow,
  StoryPlanRow,
} from "./storage.js";

export {
  AI_MAX_ATTEMPTS,
  PROVIDER_PRESETS,
  callChat,
  computeBackoffMs,
  getNetworkErrorCode,
  isTransientNetworkError,
  parseRetryAfterMs,
  callStructured,
  clearAiTraces,
  clearProviderCapabilityNotes,
  extractJsonBlock,
  salvageTruncatedJson,
  summarizeStructuredError,
  getChatEndpoint,
  getProviderForRole,
  isProviderConfigured,
  listAiTraces,
  loadModelsConfig,
  maskKey,
  saveModelsConfig,
  testProvider,
  toPublicModelsConfig,
} from "./ai.js";
export type {
  AiTraceEntry,
  ChatResult,
  ModelProvider,
  ModelRole,
  ModelsConfig,
  PublicModelProvider,
  PublicModelsConfig,
} from "./ai.js";

export {
  ARENA_AXES,
  COST_AXES,
  DRIVER_AXES,
  ESCALATION_AXES,
  LaunchPackSchema,
  SEED_EMOTIONS,
  SEED_ROLES,
  SEED_RULES,
  SparkAuditIssueSchema,
  SparkAuditSchema,
  SparkBatchSchema,
  SparkItemSchema,
  SparkKernelBatchSchema,
  SparkKernelSchema,
  assignSparkAxes,
  auditSparkCard,
  cleanTitle,
  createBookFromSpark,
  generateAiSeeds,
  generateSparks,
  mixSparks,
  repairSparkCard,
  rollSeeds,
  saveLaunchPackToStore,
} from "./spark.js";
export type {
  SeedTriple,
  SparkAudit,
  SparkAxes,
  SparkCard,
  SparkRaceResult,
  SparkThreeGates,
} from "./spark.js";

export {
  DistillResultSchema,
  DistilledTensionSchema,
  ENTRY_MODES,
  ENTRY_MODE_META,
  GrownSparkSchema,
  LivingSeedBatchSchema,
  LivingSeedItemSchema,
  REFRACT_LENSES,
  SPARK_GENRES,
  ThreeGatesSchema,
  distillFragment,
  findNounLeaks,
  formatGenreConstraint,
  growSparkSeed,
  pulseSparks,
} from "./refract.js";
export type {
  DistillResult,
  DistilledTension,
  EntryMode,
  EntryModeMeta,
  LivingSeed,
  PulseInput,
  SparkGenreOption,
} from "./refract.js";

export {
  BRAINHOLE_MODES,
  EMOTION_ENGINES,
  GENRE_SPARK_ENGINES,
  generateWildSparks,
  wildSparkSlotPlan,
  rollWildCollisions,
  wildSparkSimilarity,
  wildSparkRitualTriggerRisk,
} from "./wildsparks.js";
export type {
  BrainholeModeOption,
  EmotionEngineOption,
  GenreSparkEngine,
  WildCollision,
  WildSpark,
  WildSparkResult,
} from "./wildsparks.js";

export {
  CLICHE_PHRASES,
  EMPIRICAL_CRAFT_BLOCK,
  OPENING_ARCHETYPES,
  VOICE_PRESETS,
  analyzeChapterCraft,
  analyzeProseRhythm,
  chapterLoopHint,
  applyChapterFixes,
  auditChapterFacts,
  blindReadChapter,
  buildChapterContext,
  draftChapterTwoPass,
  extractChapterBookkeeping,
  extractNumericLedger,
  formatNovelParagraphs,
  humanizeChapter,
  rewriteSelection,
  suggestChapterDirections,
  suggestOpeningHooks,
} from "./director.js";
export type {
  AppliedFixItem,
  ApplyFixesResult,
  BlindReadReport,
  BookkeepResult,
  ChapterCraftReport,
  ChapterDirection,
  ChapterFactAudit,
  ChapterFactIssue,
  DirectorContextBundle,
  HumanizeResult,
  OpeningHookCard,
  ProseRhythmReport,
  RewriteSelectionResult,
  TwoPassDraftResult,
  VoicePresetKey,
} from "./director.js";

export const CORE_VERSION = "0.2.0-m1";

/**
 * Runtime configuration — strictly capped at 3 NOVELOS_* env vars,
 * ALL with safe zero-config defaults so users can launch & create a book immediately.
 */
export interface RuntimeConfig {
  libraryDir: string;
  port: number;
  allowHosts: string[];
}

export function readRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfig {
  const rawPort = Number(env.NOVELOS_PORT ?? "4387");
  const port =
    Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
      ? rawPort
      : 4387;

  const allowHosts = (env.NOVELOS_ALLOW_HOSTS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    libraryDir: env.NOVELOS_LIB_DIR?.trim() || join(homedir(), "NovelOSLibrary"),
    port,
    allowHosts,
  };
}

export {
  DEFAULT_SOURCE_LABEL,
  MIN_RELEVANCE,
  MaterialLibrary,
  buildMaterialBlock,
  buildAutoMaterialQueries,
  buildGapBlock,
  buildGapFlashPrompt,
  findFlashList,
  generateGapFlashes,
  sanitizeGapFlashes,
  gapFlashSustainabilityRisk,
  gapFlashMechanismRisk,
  gapFlashNodeRisk,
  gapFlashKindRisk,
  gapFlashLimitRisk,
  gapFlashDispenserRisk,
  planGapFlashKinds,
  GAP_FLASH_KINDS,
  buildGapCards,
  deepReadMaterial,
  extractStructureHeuristic,
  fetchMaterialText,
  htmlToText,
  sanitizeStructure,
  UNDERLYING_DESIRES,
  isUnderlyingDesire,
  createDeepSeekSearchAdapter,
  createHttpSearchAdapter,
  materialAdapterFromEnv,
  materialIdFromUrl,
  readSavedSearchKey,
  searchKeyStatus,
  writeSavedSearchKey,
  normalizeMaterialUrl,
  sanitizeHit,
  searchAndStore,
  type MaterialItem,
  type MaterialStructure,
  type MaterialGapCard,
  type MaterialGapEvidence,
  type DeepReadOptions,
  type AutoMaterialContext,
  type GapFlash,
  type UnderlyingDesire,
  type MaterialSearchAdapter,
  type MaterialSearchHit,
  MATERIAL_STATUSES,
  isMaterialStatus,
  type MaterialStatus,
  type MaterialSearchKeyStatus,
  type MaterialSourceType,
} from "./materials.js";
