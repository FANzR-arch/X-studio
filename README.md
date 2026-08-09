# X-studio

个人、本地优先的 X 运营工作台。这个仓库是唯一代码真源，统一收纳内容编排、发帖排期、时间线热度判断和帖子归档。

## 模块

| 模块 | 位置 | 用途 |
|---|---|---|
| X-time | `apps/x-time/` | 导入 Markdown 队列，通过 X 原生界面保存草稿或排期 |
| Xheat | `apps/xheat/` | 在 X 时间线显示热度、速度和趋势徽章 |
| X-ketch | `apps/x-ketch/` | 用 Edge 扩展或 Playwright 归档帖子到 SQLite/Markdown |
| 工作流 | `profiles/`、`skills/`、`docs/` | 雷达、起草、人审、发布和回流规则 |
| 本地数据 | `data/` | 雷达结果、改写池和待发布队列，不上传 GitHub |

## 日常数据流

```text
X-ketch / Grok / Xheat
          ↓
  radar 与 rewrite pool
          ↓
    AI 起草 + Phil 人审
          ↓
     X-time 原生排期
          ↓
   发布复盘与风格回流
```

## 安装与验证

要求 Node.js 24+ 和 Microsoft Edge。

```powershell
npm install --prefix apps/x-ketch
npm test
```

加载浏览器扩展：

- 排期：在 `edge://extensions` 加载 `apps/x-time/x-native-scheduler-test-plugin/`
- 热度：加载 `apps/xheat/`
- 当前页面归档：加载 `apps/x-ketch/edge-extension/`

启动 X-ketch 本地控制台：

```powershell
npm start
```

完整流程见 [工作流使用流程](docs/工作流使用流程.md)，产品边界见 [X-studio PRD](X-studio_PRD.md)。

## 安全边界

- 不调用 X 私有 API，不绕过登录、验证码或平台风控。
- 发布前的人审不省略。
- `apps/x-ketch/profiles/`、SQLite、采集结果、日志和 `data/` 只保存在本机。
- 客户账号与个人账号继续使用独立 profile 和数据目录。

文件即接口 · 真源唯一 · 人不出局。
