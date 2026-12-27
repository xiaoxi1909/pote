import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
// V1 schema upgraded once from 9 -> 10 tables to add `story_plans`,
// physically isolating future plans from past summaries and immutable events.
const MAX_TABLES = 10;
const MAX_ENV_VARS = 3;
const MAX_DSH_UI_LINES = 300;

const SCHEMA_REL = "packages/core/src/schema.ts";
const SCAN_ROOTS = ["packages", "apps", "adapters"];
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "coverage",
  ".git",
  ".vite",
]);

const FORBIDDEN_CORE_PACKAGES = [
  "react",
  "react-dom",
  "vite",
  "electron",
  "@tauri-apps",
  "cordis",
  "dsh",
  "@deepseek",
];

const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const UI_EXTS = new Set([".tsx", ".jsx"]);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walk(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function getExt(path: string): string {
  const idx = path.lastIndexOf(".");
  return idx === -1 ? "" : path.slice(idx);
}

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function countNonEmptyLines(text: string): number {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
}

function fail(failures: string[], message: string): void {
  failures.push(message);
  console.error(`FAIL: ${message}`);
}

function pass(message: string): void {
  console.log(`PASS: ${message}`);
}

async function main(): Promise<void> {
  const failures: string[] = [];

  // 1. Git repository check
  if (!existsSync(join(ROOT, ".git"))) {
    fail(failures, "Repository is missing .git directory.");
  } else {
    pass("Git repository initialized.");
  }

  // Collect source files across workspaces
  const allFiles = SCAN_ROOTS.flatMap((dir) => walk(join(ROOT, dir)));
  const sourceFiles = allFiles.filter((f) => SOURCE_EXTS.has(getExt(f)));
  const testFiles = sourceFiles.filter((f) =>
    relative(ROOT, f).includes("/test/"),
  );
  const srcFiles = sourceFiles.filter(
    (f) => !relative(ROOT, f).includes("/test/"),
  );

  // 2. Single schema & table count check
  const createTableHits: Array<{ rel: string; count: number }> = [];
  let schemaTableCount = 0;

  for (const file of srcFiles) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const content = stripComments(readFileSync(file, "utf8"));
    const matches = content.match(/\bCREATE\s+TABLE\b/gi) ?? [];
    if (matches.length > 0) {
      createTableHits.push({ rel, count: matches.length });
      if (rel === SCHEMA_REL) {
        schemaTableCount = matches.length;
      } else {
        fail(
          failures,
          `CREATE TABLE found outside ${SCHEMA_REL}: ${rel} (${matches.length})`,
        );
      }
    }
  }

  if (schemaTableCount === 0) {
    fail(failures, `No CREATE TABLE statements found in ${SCHEMA_REL}.`);
  } else if (schemaTableCount > MAX_TABLES) {
    fail(
      failures,
      `Schema table count ${schemaTableCount} exceeds V1 budget ${MAX_TABLES}.`,
    );
  } else if (createTableHits.length === 1 && createTableHits[0]?.rel === SCHEMA_REL) {
    pass(`Single schema file verified (${schemaTableCount}/${MAX_TABLES} tables).`);
  }

  // 2b. Runtime SQLite table count check when dist build exists
  const coreDistEntry = join(ROOT, "packages/core/dist/index.js");
  if (existsSync(coreDistEntry)) {
    const mod = (await import(pathToFileURL(coreDistEntry).href)) as {
      openDatabase: (path: string) => { close: () => void };
      listTables: (db: { close: () => void }) => string[];
      TABLE_NAMES: readonly string[];
    };
    const db = mod.openDatabase(":memory:");
    try {
      const runtimeTables = mod.listTables(db);
      const expected = [...mod.TABLE_NAMES].sort();
      if (runtimeTables.length > MAX_TABLES) {
        fail(
          failures,
          `Runtime SQLite tables (${runtimeTables.length}) exceed budget ${MAX_TABLES}.`,
        );
      } else if (runtimeTables.join(",") !== expected.join(",")) {
        fail(
          failures,
          `Runtime tables [${runtimeTables.join(", ")}] do not match TABLE_NAMES [${expected.join(", ")}].`,
        );
      } else {
        pass(
          `Runtime SQLite schema matches TABLE_NAMES (${runtimeTables.length}/${MAX_TABLES}).`,
        );
      }
    } finally {
      db.close();
    }
  } else {
    console.log(
      "NOTE: packages/core/dist/index.js not built yet; skipping runtime DB check (run npm run build first).",
    );
  }

  // 3. Env var budget check
  const envVars = new Set<string>();
  for (const file of srcFiles) {
    const content = stripComments(readFileSync(file, "utf8"));
    const matches = content.match(/\bNOVELOS_[A-Z0-9_]+\b/g) ?? [];
    for (const name of matches) {
      envVars.add(name);
    }
  }
  if (envVars.size > MAX_ENV_VARS) {
    fail(
      failures,
      `NOVELOS_* env vars (${envVars.size}) exceed budget ${MAX_ENV_VARS}: ${[...envVars].sort().join(", ")}`,
    );
  } else {
    pass(
      `Env var budget OK (${envVars.size}/${MAX_ENV_VARS}: ${[...envVars].sort().join(", ") || "none"}).`,
    );
  }

  // 4. @novelos/core purity check (no UI / host dependencies)
  const corePkgPath = join(ROOT, "packages/core/package.json");
  const corePkg = JSON.parse(readFileSync(corePkgPath, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const coreDeps = Object.keys({
    ...(corePkg.dependencies ?? {}),
    ...(corePkg.peerDependencies ?? {}),
  });
  let coreImpure = false;
  for (const dep of coreDeps) {
    if (
      FORBIDDEN_CORE_PACKAGES.some(
        (bad) => dep === bad || dep.startsWith(`${bad}/`) || dep.startsWith(`${bad}-`),
      )
    ) {
      fail(failures, `@novelos/core declares forbidden dependency: ${dep}`);
      coreImpure = true;
    }
  }
  const coreSrcFiles = walk(join(ROOT, "packages/core/src")).filter((f) =>
    SOURCE_EXTS.has(getExt(f)),
  );
  for (const file of coreSrcFiles) {
    const content = readFileSync(file, "utf8");
    const importRegex = /(?:from|import)\s+["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(content)) !== null) {
      const spec = m[1] ?? "";
      if (
        FORBIDDEN_CORE_PACKAGES.some(
          (bad) => spec === bad || spec.startsWith(`${bad}/`) || spec.startsWith(`${bad}-`),
        )
      ) {
        fail(
          failures,
          `@novelos/core imports forbidden module "${spec}" in ${relative(ROOT, file)}`,
        );
        coreImpure = true;
      }
    }
  }
  if (!coreImpure) {
    pass("@novelos/core is pure (zero UI / zero DSH / zero host dependencies).");
  }

  // 5. Thin DSH plugin UI budget check
  const dshUiFiles = walk(join(ROOT, "adapters/dsh-plugin")).filter((f) =>
    UI_EXTS.has(getExt(f)),
  );
  let dshUiLines = 0;
  for (const file of dshUiFiles) {
    dshUiLines += countNonEmptyLines(readFileSync(file, "utf8"));
  }
  if (dshUiLines > MAX_DSH_UI_LINES) {
    fail(
      failures,
      `adapters/dsh-plugin UI lines (${dshUiLines}) exceed thin-adapter limit ${MAX_DSH_UI_LINES}.`,
    );
  } else {
    pass(`DSH plugin UI thinness OK (${dshUiLines}/${MAX_DSH_UI_LINES} lines).`);
  }

  // 6. Telemetry summary (anti-drift visibility)
  let srcLines = 0;
  for (const file of srcFiles) {
    srcLines += countNonEmptyLines(readFileSync(file, "utf8"));
  }
  let testLines = 0;
  for (const file of testFiles) {
    testLines += countNonEmptyLines(readFileSync(file, "utf8"));
  }
  const docFiles = walk(ROOT).filter((f) => f.endsWith(".md"));
  let docLines = 0;
  for (const file of docFiles) {
    docLines += countNonEmptyLines(readFileSync(file, "utf8"));
  }

  const avgSrcLines = srcFiles.length > 0 ? (srcLines / srcFiles.length).toFixed(1) : "0.0";
  console.log("\n--- NovelOS v2 Budget Telemetry ---");
  console.log(`Source files      : ${srcFiles.length} (${srcLines} non-empty lines, avg ${avgSrcLines}/file)`);
  console.log(`Test files        : ${testFiles.length} (${testLines} non-empty lines)`);
  console.log(`Schema tables     : ${schemaTableCount}/${MAX_TABLES}`);
  console.log(`NOVELOS_* env vars: ${envVars.size}/${MAX_ENV_VARS}`);
  console.log(`DSH UI lines      : ${dshUiLines}/${MAX_DSH_UI_LINES}`);
  console.log(`Markdown docs     : ${docFiles.length} files (${docLines} non-empty lines)`);

  if (failures.length > 0) {
    console.error(`\nBudget check FAILED with ${failures.length} violation(s).`);
    process.exit(1);
  }
  console.log("\nBudget check PASSED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
