# NovelOS（墨枢）v2

> 本地优先的长篇网文连载 AI 创作工作台 ＋ 确定性故事账本。
> 大模型负责想象、起草、摘要与候选提取；程序死守记账、算账、防穿帮、追欠账与保原稿。

完整架构决策与开发规范见 [`NovelOS-v2-开发文档与AI开发提示词.md`](./NovelOS-v2-开发文档与AI开发提示词.md)。

## 架构总览

- `packages/core` — 纯 TypeScript 内核（零 UI、零 DSH 依赖）：单一 SQLite Schema（严格 ≤ 10 张表）、原子 Markdown 落盘、确定性故事引擎、分层上下文与 BYOK AI 接口。
- `apps/workbench` — 唯一完整 UI（独立本地 Web 工作台，零环境变量启动、10 秒建书开写；M1 启动）。
- `adapters/dsh-plugin` — 超薄 DSH 原生插件（6 工具 + 2 模式 + 状态摘要卡与打开工作台深链；M4 启动）。
- `adapters/mcp` — 超薄 MCP Server（复用同一套 6 工具；M4 启动）。
- `scripts/check-budget.ts` — 自动化反漂移预算门禁。

## 环境要求

- **Node.js `>= 22.13.0`**（使用内置 `node:sqlite`，免去 `better-sqlite3` 原生编译问题；Node 22 下运行时可能输出一条 `ExperimentalWarning: SQLite is an experimental feature`，属于正常提示）
- **npm `>= 10`**（使用 npm workspaces，无需额外安装 pnpm）

## 快速验证（当前阶段：M0–M3 已交付，M4 待启动）

```bash
npm install
npm run typecheck
npm run build
npm test
npm run check-budget
```

> 上述命令同时由 `.github/workflows/ci.yml` 在每次 push 与 PR 上自动执行（build → typecheck → test → check-budget），无需依赖人工记忆。

## 当前阶段与诚实进度

| 模块 | 等级 | 说明 |
| --- | --- | --- |
| Monorepo 骨架 + `tsconfig.base.json` + `.gitignore` | L3 | npm workspaces 配置完成，编译/类型检查全绿 |
| `packages/core/src/schema.ts`（10 表 + 不可变触发器 + Zod 契约） | L3 | 真实 SQLite 单测全绿，已接入读写 API 与 UI |
| `packages/core/src/storage.ts`（原子落盘 / 快照 / 引文失效 / 整书导出） | L3 | Markdown 镜像 + `rev` 乐观锁 + 候选→事实状态机 |
| `packages/core/src/ai.ts` · `director.ts` · `wildsparks.ts` · `spark.ts` · `refract.ts` | L2 | 单测用模拟模型覆盖主流程；**未用真实模型端到端验证**，灵感生成结果质量未评估 |
| `apps/workbench`（三栏写作台 + 导演台 + 浏览器直连模式） | L2 | 建书 / 保存 / 账本 / 导出接口已用真实服务验证；灵感与导演台 AI 接口仅验证无 Key 与坏输出的错误路径；页面点击未测 |
| `scripts/check-budget.ts`（硬预算门禁） | L3 | 校验 Git、单 Schema ≤ 10 表、环境变量 ≤ 3、Core 纯净度、DSH UI ≤ 300 行 |
| `.github/workflows/ci.yml`（CI 门禁自动化） | L3 | push/PR 自动跑 build → typecheck → test → check-budget，首次运行已绿（PR #2） |
| `adapters/dsh-plugin` / `adapters/mcp` | L0 | 仅工作区骨架，未进入 M4 |

> **环境变量预算（≤ 3，全有默认值）**：`NOVELOS_LIB_DIR`、`NOVELOS_PORT`、`NOVELOS_ALLOW_HOSTS`。
