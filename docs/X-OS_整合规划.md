# X-OS 整合规划：五个项目合并为个人 X 运营操作系统

> 起草：2026-07-10 · 2026-08-09 更新：Phil 已确认统一为 `X-studio` GitHub 仓库；三个旧仓库的代码与历史迁入 `apps/`，本文其余内容保留为产品架构依据。
> 工作名 X-OS，可改。定位：一套服务 Phil 主账号、可参数化复用到 Lucius/Boyuan 客户账号的 X 内容运营系统。

---

## 一、现状盘点：你已经有什么

| 项目 | 本质 | 在新系统里的角色 | 状态 |
|------|------|------------------|------|
| **X-ketch** | Playwright 本地归档器：爬对标账号高流量帖 → SQLite/Markdown/榜单 | **语料库引擎**（需求 5） | 可用，功能完整 |
| **X-time** | 浏览器扩展：Markdown 队列 → X 原生排期，支持原创队列 + 回复队列 + 媒体 + 时区 + 时间波动 | **发布引擎**（需求 4） | 可用，已跑通 |
| **Xheat** | 浏览器扩展：时间线热度徽章（速度/加速度/质量/排名） | **人工刷帖时的辅助雷达**（需求 3 辅助） | 可用 |
| **Lucius 矩阵雷达** | Grok 抓帖 + Claude 起草的参数化多账号框架（profile 制，一套 skill 服务 N 账号） | **多账号架构范式** | Felix 已跑通 |
| **Boyuan 雷达 v11** | 单账号雷达的最成熟版本：三场制、去重、Comments harvest、往返 KPI、反虚构铁律 | **雷达提示词的真源模板**（需求 3） | 迭代 11 版，经过数据复盘 |
| **Philthink vault** | 风格 DNA v2.2 + 写作铁律 + 质检链 + x-post-queue skill + 内容资产库 | **风格记忆 + 原创生产线**（需求 1、2） | 今天刚试跑一天 15 条 |

结论：**不需要新写任何一个大功能，需要写的是数据契约和编排层。** 五个项目目前是五座孤岛，格式互不相认，账号策略各存一份。

---

## 二、总架构

```
【输入层】
  X-ketch 爬对标 ──→ corpus/（对标爆帖语料）──→ 母题提炼 ──┐
  新闻源 WebSearch/agent-reach ─────────────────────────────┤
  Clippings/ + 内容资产库（Philthink）──────────────────────┤
  Grok CLI 雷达 ──→ radar/帖子收集/（clippings）            │
  Xheat 人工发现 ──→ 手动丢进 radar 收件箱                  │
                                                            ↓
【生产层】                                          【两条草稿线】
  x-daily-factory（Claude）→ 原创队列 15条/天 ←──── 素材按配比混合
  x-draft（Claude）→ 回复/引用队列 ←──────────────── 消费雷达 clippings
                          ↓
【人审层】每天两个 5 分钟：审原创队列 + 审回复队列
                          ↓
【发布层】X-time 扩展吃队列文件 → X 原生排期 → 自动错峰发布
                          ↓
【回流层】published-post-review 补数据 → 手改 diff 回流风格 DNA → 爆帖沉淀资产库
```

核心设计原则（三条）：

1. **文件即接口。** 模块之间只靠 Markdown 文件契约通信，不做进程间调用。队列格式、clipping 格式、语料格式是三个标准，谁产出谁消费都按格式来。坏处是不够"一体化"，好处是任何一个模块挂了/换了，其他模块无感。
2. **真源唯一。** 风格 DNA 真源在 Philthink vault（继续跟着发布数据迭代）；雷达提示词真源在各账号 profile；对标名单真源一份，X-ketch 和雷达共用。所有其他位置只放指针。
3. **人不出局。** Grok 侧无法定时（X 搜索能力在 Grok），雷达保持手动触发；发布前两个人审点不省略。全自动是账号毁灭器，半自动才是护城河。

---

## 三、五大模块设计（对应你的五个需求）

### M1 风格记忆（了解我的表达习惯并记录）

现状已解决 80%：`Phil风格DNA.md` v2.2 + `phil-writing-rules.md`，且已有"批审 → 手改对照 → 提炼新规则"的更新机制（v2.1、v2.2 都是这么来的）。

整合动作：
- 把"手改回流"固化为流程：每次你手改队列稿后，跑一次 diff 提炼（改了什么 → 为什么 → 新规则候选），追加进 DNA 第十/十一部分。这一步写进 x-daily-factory 的收尾。
- 借 Lucius 的 profile 制：`profiles/phil/` 里放账号定位、受众、支柱、KPI、风格文件指针。加客户账号 = 加一个 profile 文件夹，零新代码。

### M2 批量原创产出（时效新闻 + 思考，15条/天）

今天已经手动跑通一遍。固化为 `x-daily-factory` skill：

- 配比制：热点快评 4 + 素材/语料翻新 4 + 提示词美学 3 + 互动 2 + 教程/长文拆条 2
- 素材优先级：Clippings 强素材 > 语料库高分对标帖翻新 > 新闻 > 资产库母题
- 质检链沿用 vault 现有路径：dbs-content → dbs-ai-check → shuorenhua（重点防金句堆叠和节奏同质化——今天 v1 的教训）
- 输出：`03-待发布/短推/YYYY-MM-DD-队列.md`，X-time 直接导入
- 新闻这条线的铁律：新闻只当钩子，payload 必须是你的判断，纯搬运新闻直接毙

### M3 Grok 雷达（搜值得回复/改写的帖 → 存本地 → 生成互动评论）

**直接移植 Boyuan v11，不重新发明。** 它已经踩过的坑：Grok 只抓帖不写文案、verbatim 反虚构、parent context 强制、跨场次去重、大号回复淹没要改回中腰部评论者、往返率是第一 KPI 而非曝光。这些全是拿真实数据换来的，Phil 版全部继承。

改造点（Boyuan 版 → Phil 版）：
- 受众和支柱换掉：中文 AI Twitter 圈，支柱 = AI 工具判断 / 建筑→AI 转型叙事 / 提示词美学 / 搞钱认知
- PRIORITY LIST 换成你的对标和关系目标账号（与 X-ketch 的 accounts.json 同源维护）
- 新增 `用途: rewrite` 标签：值得改写（而非互动）的帖 → 存入 M2 的翻新素材池，打通"雷达喂原创"这条线
- 起草侧走你的风格链而不是 Boyuan 的 voice ceiling
- 输出两份：互动草稿 → **X-time 回复队列格式**（reply queue，X-time 原生支持，这个闭环现成的）；改写素材 → 素材池

场次可以先简化：Boyuan 一天三场是英文时区打法，你先跑一天一场（晚上，卡中文圈活跃窗口），有效再加。

### M4 自动排期发布

X-time 现状够用，短期零改动。中期增强（P3）：
- 队列文件夹监听自动导入（受浏览器扩展文件权限限制，需评估 File System Access API）
- 发布回执写回队列文件（`posted_at` 标记），给复盘层用

### M5 对标语料库

X-ketch 现状够用。整合动作：
- `config/accounts.json` 维护对标清单，每周跑一次 `npm run auto`
- 新写一个轻量 skill `x-corpus-digest`：读 `exports/rankings/` 高分帖 → 提炼母题/钩子结构/情绪杠杆 → 沉淀进 Philthink `内容资产库/01-主题母题/`，并给 M2 供翻新候选
- 榜单流量分公式已有（views×1 + likes×8 + reposts×20 + replies×12 + bookmarks×10），直接用

### Xheat 的位置

保持独立。它是你人工刷时间线时的"顺手雷达"：看到高热徽章的帖 → 手动丢链接给雷达收件箱或直接让 Claude 起草。P3 可以加一个"一键存入收件箱"按钮（Xheat 已在页面注入 UI，加个按钮成本低）。

---

## 四、落地目录结构

```
D:\00_Formula\03_Coding\Xstudio\      ← 唯一仓库：应用 + 编排层 + 本地数据
├── README.md                          ← 系统总说明 + 数据流图
├── profiles\
│   └── phil\
│       ├── profile.md                 ← 定位/受众/支柱/KPI/配比
│       ├── radar-prompt.md            ← 雷达任务提示词（Boyuan v11 改）
│       └── accounts.json              ← 对标+关系目标名单（X-ketch 共用）
├── skills\
│   ├── x-radar\SKILL.md               ← Grok 侧抓帖（改自 boyuan-x-radar）
│   ├── x-draft\SKILL.md               ← Claude 侧起草互动（消费 clippings）
│   ├── x-daily-factory\SKILL.md       ← 每日原创流水线
│   └── x-corpus-digest\SKILL.md       ← 语料提炼进资产库
├── data\
│   ├── radar\YYYYMMDD\帖子收集\R1\    ← 雷达 clippings（沿用 Boyuan 落盘规范）
│   ├── rewrite-pool\                  ← 雷达标记的改写素材
│   └── queues\                        ← 原创队列 + 回复队列（X-time 消费）
└── docs\
    ├── 队列格式规范.md                ← 从 X-time 收编，唯一真源
    └── clipping落盘规范.md            ← 从 Boyuan 收编

已迁入：X-ketch / X-time / Xheat 位于 `apps/`；三个旧本地目录和旧 GitHub 仓库已在迁移验证通过后删除。
Philthink vault：风格 DNA、质检链、资产库、已发布复盘留在 vault（真源），
X-OS 的 skill 通过路径指针读取。skill 可用 dbs-bridge 桥接进各 Agent 工作台。
```

---

## 五、实施阶段

**P0 · 骨架 + 回复链路（第 1 周）**
1. 建 X-OS 仓库骨架 + `profiles/phil/`
2. 把 Boyuan 雷达提示词改写成 Phil 版（受众/支柱/名单/中文圈时段）
3. 移植 x-radar（Grok 侧）+ x-draft（Claude 侧）两个 skill
4. 跑通一条完整链路：Grok CLI 跑雷达 → clippings 落盘 → Claude 起草 → 回复队列 → X-time 排期发布
   验收标准：一天内从雷达到发出 ≥3 条回复，其中 ≥1 条获得目标作者回应

**P1 · 原创流水线固化（第 2 周）**
5. 把这两天试跑的流程写成 x-daily-factory skill（含手改回流步骤）
6. 配平媒体环节：设计帖的配图提示词 → 生图 → media 字段闭环
7. Cowork/本机定时任务：每天早上自动产出队列草稿等审

**P2 · 语料库接入（第 3 周）**
8. accounts.json 定稿（对标 10-20 个账号），每周日跑 X-ketch auto
9. 写 x-corpus-digest，第一批母题入资产库
10. M2 配比里的"翻新"开始吃语料库供给

**P3 · 增强项（有余力再做）**
11. X-time 文件夹监听 + 发布回执
12. Xheat 一键收件箱按钮
13. 复盘数据自动回流（published-post-review 半自动化）

---

## 六、风险与边界

- **账号安全是第一约束。** 爬取（X-ketch 独立 profile，低频断点续跑，保持现状）、批量互动（学 Boyuan：质量>数量，一天 ~10 个有意义对话封顶，绝不刷量）、批量发布（15条/天已是上限，靠 X-time 时间波动错峰）三件事叠在同一账号上，任何一环贪多都可能连坐。
- **雷达不追求全自动。** X 搜索能力在 Grok 侧，只能手动触发，这是架构事实不是缺陷。
- **两个人审点永不省略。** 原创审风格和事实，回复审语境和身份（回错人比不回严重得多）。
- **客户账号隔离。** Lucius/Boyuan 的 profile、名单、语料与 Phil 主账号物理分目录，防撞稿规则沿用 Lucius 矩阵的跨账号检查。

## 七、需要你拍板的三件事

1. **系统名**：X-OS 只是工作名。要不要延续你的命名系（X-ketch/X-time/Xheat）取一个？
2. **雷达场次**：Phil 主账号先一天一场（建议晚 21:00 左右，卡中文圈+美东早上）还是直接上 Boyuan 的三场制？
3. **P0 的对标名单**：雷达 PRIORITY LIST 需要 10-20 个 handle 起步（你想建立关系的 + 想改写其内容的两类）。这份名单只能你出。
