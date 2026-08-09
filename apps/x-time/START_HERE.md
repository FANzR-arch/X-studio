# X 定时测试插件入口

当前主插件：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\x-native-scheduler-test-plugin
```

打包文件：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\x-native-scheduler-test-plugin.zip
```

## 加载或刷新插件

1. 打开 Edge 或 Chrome。
2. 进入 `edge://extensions` 或 `chrome://extensions`。
3. 打开“开发者模式”。
4. 如果已经加载过旧版，点扩展卡片上的“刷新”；如果没有加载过，点“加载已解压的扩展程序”。
5. 选择：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\x-native-scheduler-test-plugin
```

## 新版测试流程

1. 打开 `https://x.com/home` 并确认已经登录。
2. 点击浏览器工具栏里的插件图标，它会打开完整显示的独立悬浮窗口。
3. 导入这个模拟测试文件：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\simulated_x_post_queue.md
```

4. 如果要测试图片，先在“媒体库”选择：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\test-media\sample-image.png
```

5. 点“预览”。
6. 点“开始”。
7. 如果失败，先看底部“执行日志”，里面会记录目标标签页、页面脚本注入、媒体大小和原始错误。
8. 去 X 的 `Unsent posts / Scheduled` 里确认是否出现。

如果同时打开多个 X 标签页，插件会在开始前显示目标标签页并要求确认。运行中不要刷新目标页；如果刷新、关闭或其他错误导致中断，重新打开插件后点击“继续原创”或“继续回复”，已完成项不会重复执行。

默认“今天智能开始”会按目标时区从当前时间加 10 分钟起排；如果已经超过每日结束时间，则从次日窗口开始。也可以切换为“固定每日开始时间”。后续内容超过当天窗口时会继续顺延到次日。

自动生成的排期默认加入前后 `5-20` 分钟波动，预览卡片会显示每条实际偏移；手动和文档指定时间不变。

填写“排期结束”后，时间波动和自动分配都不会越过该时间；范围不足时插件会提示调整，而不是自动突破结束时间。

如果要测试视频，把你自己的小 MP4 放到 `test-media`，命名为 `sample-video.mp4`，再导入：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\simulated_x_post_queue_with_video.md
```

扩展测试版限制单个媒体和单次队列总媒体均不超过 25MB。大视频建议用 Playwright CLI 版本。

## 回复排期测试流程

1. 刷新扩展后，同时刷新已经打开的 `x.com` 标签页。
2. 打开插件，切换到“回复排期”。
3. 从常用城市快捷按钮选择目标时区，或搜索“旧金山 / San Francisco / UTC-7”；预览会显示目标时区和北京时间换算。
4. 导入：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\x-native-scheduler-test-plugin\sample_reply_queue.md
```

5. 把示例 URL 替换为你自己可访问的测试帖子链接。
6. 点击“开始”。插件会逐条打开目标帖子、填入回复并检测回复框的 X 原生排期入口。
7. 如果某条日志提示“回复编辑器没有原生排期按钮”，插件会关闭刚填入的回复草稿，静默跳过并继续下一条，且不会立即发送。
8. 修复页面或登录问题后，点击“从失败项继续”；已成功项目不会重复。

## 给 AI 的写作规范

复制这个文件给 AI，让它按插件要求生成队列：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\X_POST_QUEUE_FORMAT_SKILL.md
```

生成回复队列使用：

```text
D:\00_Formula\03_Coding\Xstudio\apps\x-time\X_REPLY_QUEUE_FORMAT_SKILL.md
```
