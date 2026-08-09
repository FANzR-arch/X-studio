# X 账号帖子本地归档器

一个低频、可人工接管的 X 帖子本地归档 MVP。它使用 Playwright 的 persistent browser context 复用本地登录态，不使用 X API、不调用非公开接口、不绕过登录、验证码、风控或付费墙。

## 边界

- 只采集你有权访问的公开内容，或你本人登录后可正常查看的内容。
- 不采集 DM、受保护账号、被屏蔽或无权限内容。
- 遇到登录页、验证码、风控、加载失败、空白页时，程序会暂停并提示你在有头浏览器里人工处理。
- 不承诺 100% 完整；设计目标是低频、断点续跑、可复查、可补采。
- 解析只基于页面 DOM：`article`、`time[datetime]`、`a[href*="/status/"]`、可见文本等 fallback，不抓 X 内部 GraphQL。

## 安装

要求 Node.js 24+，因为主数据库使用 Node 自带的 `node:sqlite`。

```powershell
npm install
npx playwright install chromium
```

## 文件结构

```text
data/archive.sqlite
data/json/{post_id}.json
data/raw_html/{post_id}.html
data/screenshots/{post_id}.png
exports/markdown/{handle}/{created_at}_{post_id}.md
exports/markdown/{handle}/media/{post_id}/01.jpg
exports/rankings/{handle}_top_posts.md
logs/run-YYYYMMDD-HHMMSS-*.log
config/accounts.json
profiles/x-persistent/
profiles/edge-persistent/
```

`profiles/edge-persistent/` 是默认的 Microsoft Edge 持久浏览器 profile。你登录一次后，后续命令会复用这个 profile。

## 命令

### 0. 本地前端控制台

```powershell
npm run ui
```

这是手动打开本地控制台的方式。日常从 Edge 插件使用时，不需要先运行这条命令，也不需要手动打开 `http://127.0.0.1:3040`；安装过 `xketch://` 启动协议后，点开插件弹窗会自动启动后台服务。前端默认使用：

也可以直接双击项目根目录的 `快速启动归档器.cmd` 或 `静默启动归档器.vbs`，它们会明确打开 Microsoft Edge，不走系统默认浏览器。

```text
browser-channel = msedge
profile-dir = profiles/edge-persistent
```

建议先在前端点“打开登录窗口”，在弹出的 Edge 窗口里登录 X，然后点“发送 Enter”关闭初始化任务。后续采集会复用 `profiles/edge-persistent/`。登录、人工处理、采集窗口全部固定使用 Microsoft Edge，不再走 Chrome。

注意：你平常使用的 Edge 已经登录，并不会自动同步到 `profiles/edge-persistent/`。这是为了不影响你正在使用的 Edge 窗口。第一次仍然需要在归档器弹出的 Edge 窗口里单独登录一次，之后会复用这个专用 profile。

日常想尽量无感运行时，保持使用项目内的 `profiles/edge-persistent/`，不要复用系统 Edge 的真实 profile。这样你可以继续用自己平常的 Edge 浏览器做别的事，归档器使用的是另一个独立 profile，不会抢你的标签页、历史记录或登录态文件。

Edge 插件现在使用你当前已经登录的 Edge 会话：点“后台自动抓取”会让扩展后台读取并滚动当前这个 X 标签页，保存当前页面 DOM 能看到的帖子内容和图片。它不会启动 Playwright，也不会自动新开详情标签页或临时窗口；popup 关闭后扩展后台会继续运行，重新点开插件会同步状态，“停止后台任务”会停止当前标签页的后台抓取。

插件会在当前 X 页面右上角显示一个页内运行浮层，用来提示后台任务仍在运行并提供停止按钮。它是网页内浮层，不是操作系统级“永远置顶”窗口；Edge 标准扩展不能强制 popup 或窗口盖在所有应用之上。

前端里的“后台运行，不弹浏览器窗口”会给采集命令加上 `--headless`。推荐流程是：

1. 先用“打开登录窗口”有头登录一次。
2. 确认 `profiles/edge-persistent/` 能访问 X。
3. 再勾选“后台运行，不弹浏览器窗口”执行 `crawl-url`、`crawl-account`、`crawl-top-account`、`auto` 或 `resume`。

如果 X 要求登录、验证码、风控确认或页面加载异常，headless 任务会停止并标记 `needs_manual`，不会尝试绕过。处理方法是取消勾选后台运行，用有头模式打开登录窗口或 `resume`，人工处理后再继续。

如果你一定要复用系统 Edge 已登录的真实 profile，可以把 `profile-dir` 改成类似：

```powershell
$env:LOCALAPPDATA\Microsoft\Edge\User Data
```

这种方式必须先完全关闭 Edge，否则 profile 可能被锁；长期使用更建议保留项目内的 `profiles/edge-persistent/` 专用 profile。

### 1. 初始化登录 profile

```powershell
npm run x-archive -- init-profile --profile-dir profiles/edge-persistent
```

脚本会打开有头 Edge 到 `https://x.com/home`。你在浏览器里登录或确认会话后，回到终端按 Enter 关闭。

### 2. 输入账号主页并开始

在前端的“账号主页”里输入：

```text
https://x.com/openai
```

在 `Min views` 里输入任意浏览量门槛，例如 `5000`、`10000`、`30000`；输入 `0` 表示不按浏览量过滤。然后点“开始采集”。程序会优先发现热门候选帖，逐条打开详情页，只保存满足流量阈值的纯文字帖和图文帖；视频、GIF 和 X Article 长文会跳过。

### 3. 全自动：抓取所有对标账号的高流量帖子

先在 `config/accounts.json` 的 `accounts` 里填入对标账号（参考 `_accounts_example` 的写法）：

```json
{
  "accounts": [
    "elonmusk",
    { "handle": "OpenAI", "top": 15, "lookbackDays": 60 }
  ]
}
```

然后一条命令跑完全部账号：

```powershell
npm run auto
```

对每个账号它会自动：

1. 打开账号主页 + X 网页搜索 Top tab（`from:handle since:... until:...`，按 `windowDays` 切片）发现热门候选帖。
2. 逐条打开详情页，保存全文、HTML、截图、JSON、SQLite、Markdown，并把帖子图片原图下载到对应账号 Markdown 文件夹里的 `media/{post_id}/`。
3. X Article 长文帖自动跳过（标记 `skipped`）。
4. 按本地流量分排序，导出榜单 `exports/rankings/{handle}_top_posts.md`。

流量分公式：`score = views*1 + likes*8 + reposts*20 + replies*12 + bookmarks*10`，采不到的指标按 0 计。

可调参数：`npm run auto -- --lookback-days 60 --top 20`；单个账号也可以在 `accounts` 条目里单独覆盖 `top`、`lookbackDays`、`since`、`until`、`limit`。

中途遇到登录失效、验证码、风控时会暂停等你人工处理；某个账号失败不影响后面的账号，结束时输出每个账号的结果汇总。

### 4. 单个账号的高流量帖采集

```powershell
npm run x-archive -- crawl-top-account --handle openai --lookback-days 30 --top 20
```

也可以直接用账号主页 URL：

```powershell
npm run x-archive -- crawl-homepage --account-url "https://x.com/openai" --min-views 5000 --limit 80 --lookback-days 365
```

等价于 `auto` 对单个账号做的事。`--limit` 控制候选帖数量（默认 `top*2`）。

### 4. 只对已采集数据重新排榜

```powershell
npm run x-archive -- rank-account --handle openai --top 50
```

不开浏览器，纯本地从 SQLite 计算流量分并重写榜单。

### 5. 小规模采集账号最近/指定时间窗口帖子

最近 5 条左右的 MVP 流程：

```powershell
npm run x-archive -- crawl-account --handle openai --since 2026-06-01 --until 2026-06-11 --limit 5
```

说明：

- 先打开账号主页发现近期帖子。
- 再用 X 网页搜索页按时间切片发现 URL：`from:handle since:YYYY-MM-DD until:YYYY-MM-DD`。
- 发现 URL 后逐条打开详情页采集完整内容、HTML、截图、图片原图并导出 Markdown。
- `until` 按 X 搜索语义视为排他日期。
- `--search-mode top` 会改用 X 搜索的 Top tab，优先发现热门帖；默认 `live` 按时间倒序。
- 加 `--skip-media` 可以跳过图片下载。
- 加 `--include-first-comment` 会在单帖详情页轻滚到评论区，尝试把第一条可见评论/回复保存到 Markdown 的 `First Comment` 段落和 `thread_context` 里。
- 加 `--include-comments --max-comments 20` 会继续保存可见评论/回复列表，包含评论者名称、handle、评论正文、评论链接和时间；数据会进入 JSON、SQLite 的 `comments_json` 和 Markdown 的 `Comments` 段落。
- 加 `--save-root "D:\path\to\XArchive"` 可以自定义总保存目录；JSON/HTML/截图会进入 `data/`，Markdown/榜单会进入 `exports/`，图片默认进入对应账号 Markdown 文件夹里的 `media/{post_id}/` 并自动链接到文档。仍可用 `--markdown-root`、`--ranking-root` 和 `--media-root` 单独覆盖目录。

可调参数：

```powershell
npm run x-archive -- crawl-account --handle openai --since 2026-06-01 --until 2026-06-11 --limit 5 --window-days 3 --max-discovery-scrolls 4
```

### 6. 采集单条帖子 URL

```powershell
npm run x-archive -- crawl-url --url "https://x.com/openai/status/1234567890"
```

这是最小测试路径，适合先验证登录、截图、HTML、SQLite 和 Markdown 是否正常。

如果这条帖子的正文接在首条评论里：

```powershell
npm run x-archive -- crawl-url --url "https://x.com/openai/status/1234567890" --include-first-comment
```

如果想同时保存评论列表：
```powershell
npm run x-archive -- crawl-url --url "https://x.com/openai/status/1234567890" --include-comments --max-comments 20
```

### 7. 断点续跑

```powershell
npm run x-archive -- resume --limit 5
```

只续跑数据库中 `pending`、`failed`、`running`、`needs_manual` 的 job，且有最大重试次数限制。失败的帖子会标记状态，不影响其他帖子。

### 8. 重新导出 Markdown

```powershell
npm run x-archive -- export-markdown --handle openai
```

### 9. 抽样校验

```powershell
npm run x-archive -- verify --handle openai --limit 10
```

会抽样检查数据库记录、Markdown、HTML、截图是否齐全。发现问题时命令退出码为 `2`。

## 保存字段

SQLite 主表 `posts` 会保存：

- `post_id`
- `canonical_url`
- `author_handle`
- `author_name`
- `created_at`
- `full_text`
- `expanded_text`
- `thread_context_json`
- `comments_json`
- `quoted_post_json`
- `reply_to_json`
- `media_json`
- `external_links_json`
- `hashtags_json`
- `metrics_json`
- `json_path`
- `raw_html_path`
- `screenshot_path`
- `markdown_path`
- `collected_at`
- `parse_status`
- `error_message`

截图和 HTML 独立保存，后续如果 X 页面结构变化，可以基于原始 HTML 重新解析。

## 建议运行节奏

- 先用 `crawl-url` 验证单条帖子。
- 再用 `crawl-account --limit 5` 验证小批量。
- 长期归档时把时间窗口切小，例如 `--window-days 3` 或 `--window-days 7`。
- 如果浏览器出现验证码、登录失效、风控提示，不要重试刷请求；在浏览器里人工处理后再继续。

## 本地测试

不访问 X 的纯函数测试：

```powershell
npm test
```

归档链路小规模手工测试：

```powershell
npm run x-archive -- init-profile
npm run x-archive -- crawl-url --url "https://x.com/<handle>/status/<post_id>"
npm run x-archive -- verify --limit 1
```
