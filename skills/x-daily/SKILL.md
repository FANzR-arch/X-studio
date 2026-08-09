# x-daily(MVP 版)

> 每日一条指令跑完:雷达采集 → 起草 → 生成 X-time 队列。人只在最后 X-time 导入时审一次。

## 触发

Phil 对 Claude Code 说"跑今天的 X 流程"/ "/x-daily" 即触发。

## 步骤(Claude 编排)

1. **读参数**:`profiles/phil/profile.md`(支柱关键词、名单指针、回复风格、采集量)。名单为空 → 泛搜模式。
2. **调雷达**:组装 `profiles/phil/radar-prompt.md` 为实参提示词,经 Bash 调用本机 grok CLI 无头模式:
   ```
   grok -p "<组装后的提示词>" --output-format plain
   ```
   注意:grok 只采集不写作;超时上限 10 分钟;失败原样报错不重试刷请求。
3. **落盘**:stdout 中的 `--- clip ---` blocks 解析后写入 `data/radar/YYYYMMDD/clippings.md`;`用途: rewrite` 的条目同时登记到 `data/rewrite-pool/`。
4. **起草**(Claude,走风格 DNA + profile 回复风格字段 + 写作红线):
   - reply 候选 → 回复稿;`context_missing: true` 的条目**直接拦下**,标注原因,不进队列
   - rewrite 候选 → 引用改写稿(正文含原帖 URL,发出后自动成引用卡片)→ 进原创队列
5. **出队列**(X-time 格式,timezone 必须与扩展所选一致,默认 Asia/Shanghai):
   - `data/queues/YYYY-MM-DD-回复队列.md`(--- reply --- 格式,纯文字,仅 id/url/scheduled_at)
   - `data/queues/YYYY-MM-DD-原创队列.md`(--- post --- 格式)
6. **汇报**:输出摘要(采了几条、拦了几条、每条一句话预览),提示 Phil:打开 X-time → 导入 → 预览人审 → 开始。

## 红线

- 一天回复 ≤10 条有意义对话;发布 ≤15 条/天
- 人审(X-time 导入前)永不省略
- parent context 缺失必拦;原文必须 verbatim
