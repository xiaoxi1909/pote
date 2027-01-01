# 独立测试：AI 如何找到灵感

不接入主应用（`packages/`、`apps/` 均未修改），纯 Node 标准库脚本，
用一本书的全本 + 段评实测完整链路，每一步留痕可审计：

```
段评挖矿 → 主题聚类 → 负面峰值(供给缺口) → 正文摩擦提取 → 大众缺口卡
→ 结构翻转生成闪念候选 → 新颖度闸淘汰换皮 → 等待作者共鸣确认
```

## 运行

```bash
# 1) 无文件自测（解析器/聚类/生成/淘汰四项断言）
node experiments/inspiration-discovery/run.mjs --selftest

# 2) 实测：自动找 /tmp/arena-coding-uploads/ 下的 *全本*.txt 与 *段评*.txt
node experiments/inspiration-discovery/run.mjs

# 3) 实测：手动指定文件与输出目录
node experiments/inspiration-discovery/run.mjs \
  --book "/path/to/全本.txt" --comments "/path/to/段评.txt" \
  --out experiments/inspiration-discovery/out --seed 7

# 4) Live 模式：把同一张缺口卡交给 OpenAI 兼容接口（需自带 Key，沙箱内不可达）
INSP_LLM_BASE_URL=https://api.deepseek.com/v1 \
INSP_LLM_API_KEY=sk-xxxx INSP_LLM_MODEL=deepseek-chat \
node experiments/inspiration-discovery/run.mjs --live
```

输出（默认写到 `experiments/inspiration-discovery/out/`，已 gitignore）：

- `report.md` — 五个阶段的完整人读报告
- `gap-card.json` — 大众缺口卡（人群/渴望/阻力/时长证据/抱怨原话/供给评价）
- `flashes.json` — 闪念候选、被淘汰换皮候选、（如有）live 候选

## 两种模式的区别（诚实标注）

| | offline（默认） | live（--live） |
|---|---|---|
| 证据挖掘 | 词典聚类段评 + 正文摩擦检索，代码可审计 | 同左（同一张缺口卡） |
| 闪念生成 | 人工编写的变异模板池按证据参数选定 | LLM 基于缺口卡约束生成（汇率可算账/载体限制/价目不许暗改/禁复刻标志词） |
| 打分 | 启发式公式，代码内可复算 | 同左（离线候选）；live 候选不自动排序 |
| 作者闸 | 只列候选，不替作者选 | 同左 |

## 关键设计依据（来自样本段评实测）

- **负面峰值 = 供给缺口**：第26章"压战力"主题占全章点赞约七成，是全书最强信号——
  读者最恨的不是阻力本身，而是已承诺的兑换汇率被作者暗中作废。生成模板内置
  "价目表公开可查、改价必须公示"作为承诺守护。
- **人群按处境标注**："62岁主角"的高共鸣（"62岁正是打拼的年纪"👍16、
  "大部分年轻人的真实写照"👍13）来自穷/怕老/没资源的处境投射，脚本在缺口卡中保留不确定性说明。
- **新颖度闸**：直接复刻"一铜板一年功力"的候选会被标志词/双字组重叠检出并淘汰，
  演示"AI 生成 ≠ 换皮抄爆款"。
- **时长证据不足**：样本仅约两周，脚本如实写入缺口卡，不编长期趋势；
  抱怨原话 `url` 为 null（源文件未提供），正式产品需补链接+抓取日期才可审计。

## Windows 本地运行（PowerShell）

在本仓库根目录 `C:\Users\K\pote` 执行：

```powershell
# 0) 先拉到这个文件（分支 arena/5eb42140-pote）
git pull origin arena/5eb42140-pote

# 1) 自测（不需要任何 txt 文件）
node experiments/inspiration-discovery/run.mjs --selftest

# 2) 实测：把《全本.txt》和《段评.txt》放进 Downloads（或仓库根目录），脚本会自动找到
node experiments/inspiration-discovery/run.mjs

# 2b) 或手动指定路径（文件名含冒号的记得带引号）
node experiments/inspiration-discovery/run.mjs --book "C:\Users\K\Downloads\莫欺老年穷：我一个铜板一年功力_全本.txt" --comments "C:\Users\K\Downloads\莫欺老年穷：我一个铜板一年功力_段评.txt"

# 3) 看输出：experiments\inspiration-discovery\out\report.md
notepad experiments\inspiration-discovery\out\report.md
```

要求 Node >= 20（`node -v` 确认）。若 `Cannot find module ...run.mjs`，
说明还没 `git pull` 到本分支最新提交，先回到第 0 步。
