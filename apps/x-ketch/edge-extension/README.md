# X Ketch Edge Capture

这个目录是给 Microsoft Edge 加载的本地扩展。它不登录新浏览器 profile，而是直接使用你当前 Edge 里已经登录好的 X 页面。

## 一次性安装本机启动器

先运行一次：

```powershell
cd D:\00_Formula\03_Coding\Xstudio\apps\x-ketch
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-xketch-protocol.ps1
```

安装后，点开扩展弹窗时如果本地服务没开，会自动调用 `xketch://start` 启动后台服务。第一次调用时 Edge 可能会弹出「是否打开 X Ketch 启动器」之类的确认，允许即可。

如果你想手动启动，也仍然可以运行：

```powershell
npm run ui
```

## 安装到 Edge

1. 在 Edge 打开 `edge://extensions/`
2. 打开「开发人员模式」
3. 点击「加载解压缩的扩展」
4. 选择这个目录：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-ketch\edge-extension
```

## 抓取流程

1. 在你平时使用的 Edge 中打开已经登录的 X。
2. 打开要采集的 X 页面：单帖页、账号主页、搜索结果或时间线都可以。
3. 点击工具栏里的 `X Ketch` 扩展。
4. 按需填写「最低曝光数」和「最低评论数」；填 `0` 表示不按该项过滤。
5. 点「后台自动抓取」。扩展只读取并滚动当前这个 X 标签页，不再自动新开详情页或临时窗口。
6. 要结束时点「停止后台任务」。需要查看数据或后台日志时点「打开本地控制台」。

正常情况下不需要你先运行 `npm run ui`，也不需要手动打开 `127.0.0.1:3040`。点开扩展弹窗就会自动启动本地服务。

## 多账号并行

可以。推荐做法是：

1. 一个账号一个独立 X 标签页，例如 `https://x.com/accountA`、`https://x.com/accountB`。
2. 在每个标签页分别点扩展里的「后台自动抓取」。
3. 每个标签页会各自滚动，不会共享页面状态。
4. 本地服务会统一写入同一个 SQLite 和 Obsidian 目录。

如果你用多个 Edge 窗口，也可以并行；只要这些窗口都加载了这个扩展，并且能访问 `127.0.0.1:3040`。

停止时要切回对应账号的 X 标签页，再点「停止后台任务」。关闭该 X 标签页也会停止该页的持续抓取。

## 保存位置

扩展弹窗不再提供保存目录选项；扩展写入本地服务的默认保存位置。需要自定义保存目录时，从本地控制台或 CLI 传入 `--save-root`。

```text
<Save root>/data/json/
<Save root>/data/raw_html/
<Save root>/data/screenshots/
<Save root>/exports/markdown/
<Save root>/exports/markdown/<handle>/media/<post_id>/
<Save root>/exports/rankings/
```

SQLite 索引仍保存在项目内：

```text
data/archive.sqlite
```

## 边界

- 扩展只读取当前页面 DOM，不使用 X API，不调用内部 GraphQL。
- 帖子里的 `pbs.twimg.com/media` 图片会由本地服务下载到对应账号 Markdown 文件夹里的 `media/<post_id>/`，并用相对路径链接到 Markdown 文档；视频和 GIF 仍会跳过。
- 扩展只保存当前页面 DOM 能看到的帖子内容；不会自动打开详情页补全 thread 或评论。
- 「后台自动抓取」会一直滚动当前 X 标签页；建议专门打开一个 X 标签页给它用。
- Edge MV3 扩展不能直接稳定写入任意本地目录，所以自定义保存路径和图片落盘都通过本地 `127.0.0.1:3040` companion 服务完成。
