(() => {
  const SCRIPT_VERSION = "0.4.2";
  if (window.__xKetchContentVersion === SCRIPT_VERSION) {
    return;
  }
  window.__xKetchContentVersion = SCRIPT_VERSION;
  window.__xKetchContentLoaded = true;

  const STATUS_RE = /^\/([^/]+)\/status(?:es)?\/(\d+)/i;
  const continuousState = {
    running: false,
    targetKey: "",
    startedAt: null,
    stoppedAt: null,
    saved: 0,
    skipped: 0,
    failed: 0,
    seen: new Set(),
    lastError: null,
    lastMessage: null
  };
  const monitorState = {
    runId: null,
    kind: "extension",
    timer: null,
    root: null
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function compactText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function pageKey(url = location.href) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
      return `${host}${pathname}`;
    } catch {
      return "";
    }
  }

  function runtimeSend(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, error: "empty response" });
      });
    });
  }

  function visible(element) {
    if (!element) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  }

  function normalizeStatusUrl(input) {
    try {
      const url = new URL(input, location.href);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
        return null;
      }
      const match = url.pathname.match(STATUS_RE);
      if (!match) {
        return null;
      }
      return {
        handle: decodeURIComponent(match[1]).replace(/^@+/, ""),
        postId: match[2],
        canonicalUrl: `https://x.com/${decodeURIComponent(match[1])}/status/${match[2]}`
      };
    } catch {
      return null;
    }
  }

  function parseMetricText(value) {
    const text = compactText(value);
    if (!text) {
      return null;
    }
    const match = text.match(/([\d,.]+)\s*([KMBkmb万千亿]?)/);
    if (!match) {
      return null;
    }
    const base = Number.parseFloat(match[1].replace(/,/g, ""));
    if (!Number.isFinite(base)) {
      return null;
    }
    const unit = match[2].toLowerCase();
    const multiplier = unit === "k" || unit === "千"
      ? 1e3
      : unit === "m" || unit === "万"
        ? (unit === "m" ? 1e6 : 1e4)
        : unit === "b" || unit === "亿"
          ? (unit === "b" ? 1e9 : 1e8)
          : 1;
    return Math.round(base * multiplier);
  }

  function parseAriaMetrics(article) {
    const labels = [...article.querySelectorAll("[aria-label]")]
      .map((node) => node.getAttribute("aria-label"))
      .filter(Boolean);
    const joined = labels.join(" | ");
    const metrics = { raw_labels: labels.slice(0, 40) };
    const patterns = [
      ["replies", /([\d,.]+\s*[KMBkmb万千亿]?)\s*(?:repl|回复)/i],
      ["reposts", /([\d,.]+\s*[KMBkmb万千亿]?)\s*(?:repost|转发|轉發)/i],
      ["likes", /([\d,.]+\s*[KMBkmb万千亿]?)\s*(?:like|喜欢|喜歡)/i],
      ["views", /([\d,.]+\s*[KMBkmb万千亿]?)\s*(?:view|查看|浏览|瀏覽|观看|觀看)/i]
    ];
    for (const [key, pattern] of patterns) {
      const match = joined.match(pattern);
      if (match) {
        metrics[key] = parseMetricText(match[1]);
      }
    }
    const analyticsLink = article.querySelector('a[href*="/analytics"]');
    const analyticsText = compactText(analyticsLink?.innerText || analyticsLink?.getAttribute("aria-label"));
    if (analyticsText && metrics.views === undefined) {
      metrics.views = parseMetricText(analyticsText);
    }
    return metrics;
  }

  function textNodesForArticle(article) {
    return [...article.querySelectorAll('[data-testid="tweetText"]')]
      .filter((node) => node.closest("article") === article)
      .map((node) => node.innerText.trim())
      .filter(Boolean);
  }

  function parseAuthorName(article, fallbackHandle) {
    const block = article.querySelector('[data-testid="User-Name"]');
    const lines = String(block?.innerText || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.find((line) => !line.startsWith("@") && !line.includes("·") && !/^\d/.test(line)) || fallbackHandle;
  }

  function mediaForArticle(article) {
    const items = [];
    const images = [...article.querySelectorAll('img[src*="pbs.twimg.com/media/"]')]
      .filter((img) => img.closest("article") === article);
    for (const img of images) {
      items.push({
        type: "image",
        url: img.currentSrc || img.src,
        alt: img.alt || ""
      });
    }
    const hasVideo = [...article.querySelectorAll("video, [data-testid='videoPlayer'], [aria-label*='GIF' i]")]
      .some((node) => node.closest("article") === article);
    if (hasVideo) {
      items.push({ type: "video_or_gif", url: null });
    }
    return items;
  }

  function linksForArticle(article) {
    return [...article.querySelectorAll("a[href]")]
      .filter((link) => link.closest("article") === article)
      .map((link) => ({ url: link.href, text: compactText(link.innerText) }))
      .filter((link) => {
        const normalized = normalizeStatusUrl(link.url);
        if (normalized) {
          return false;
        }
        try {
          const url = new URL(link.url);
          if (!/^https?:$/.test(url.protocol)) {
            return false;
          }
          if (["x.com", "twitter.com"].includes(url.hostname.replace(/^www\./, ""))) {
            return false;
          }
          return true;
        } catch {
          return false;
        }
      })
      .slice(0, 20);
  }

  function hashtagsFromText(text) {
    const seen = new Set();
    const tags = [];
    for (const match of String(text || "").matchAll(/#[\p{L}\p{N}_]+/gu)) {
      const tag = match[0];
      const key = tag.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(tag);
      }
    }
    return tags;
  }

  function isShowMoreText(text) {
    const value = compactText(text);
    const lower = value.toLowerCase();
    return lower.includes("show more")
      || value.includes("\u663e\u793a\u66f4\u591a")
      || value.includes("\u986f\u793a\u66f4\u591a")
      || value.includes("\u5c55\u5f00")
      || value.includes("\u5c55\u958b");
  }

  async function clickShowMore(scope = document, options = {}) {
    const root = scope || document;
    const requestedMax = Number(options.maxClicks);
    const maxClicks = Number.isFinite(requestedMax) ? Math.max(0, Math.floor(requestedMax)) : 6;
    const candidates = [...root.querySelectorAll('button, div[role="button"]')]
      .filter((node) => isShowMoreText(node.innerText));
    let clicked = 0;
    for (const node of candidates.slice(0, maxClicks)) {
      try {
        node.click();
        clicked += 1;
      } catch {
        // ignore
      }
    }
    const settleMs = options.settleMs === undefined ? 120 : Math.max(0, Number(options.settleMs) || 0);
    if (clicked > 0 && settleMs > 0) {
      await sleep(settleMs);
    }
    return clicked;
  }

  function extractArticle(article, options = {}) {
    const requireVisible = options.requireVisible !== false;
    if (!article || (requireVisible && !visible(article))) {
      return null;
    }
    const statusLink = [...article.querySelectorAll('a[href*="/status/"]')]
      .map((link) => normalizeStatusUrl(link.href))
      .find(Boolean);
    if (!statusLink) {
      return null;
    }
    const text = textNodesForArticle(article).join("\n\n").trim();
    const time = article.querySelector("time[datetime]");
    const metrics = parseAriaMetrics(article);
    return {
      post_id: statusLink.postId,
      canonical_url: statusLink.canonicalUrl,
      author_handle: statusLink.handle,
      author_name: parseAuthorName(article, statusLink.handle),
      created_at: time?.getAttribute("datetime") || null,
      full_text: text,
      expanded_text: text,
      thread_context: [],
      quoted_post: null,
      reply_to: null,
      media: mediaForArticle(article),
      external_links: linksForArticle(article),
      hashtags: hashtagsFromText(text),
      metrics,
      raw_html_snapshot: article.outerHTML,
      page_url: location.href
    };
  }

  function threadItemFromPost(post, position, isFirstComment = false) {
    return {
      position,
      post_id: post.post_id,
      canonical_url: post.canonical_url,
      author_handle: post.author_handle,
      author_name: post.author_name,
      created_at: post.created_at,
      text: post.expanded_text || post.full_text || "",
      is_first_comment: isFirstComment || undefined
    };
  }

  function postIdForArticle(article) {
    return [...article.querySelectorAll('a[href*="/status/"]')]
      .map((link) => normalizeStatusUrl(link.href))
      .find(Boolean)?.postId || null;
  }

  function firstCommentArticleAfter(targetArticle, targetPostId) {
    const articles = [...document.querySelectorAll("article")];
    const startIndex = Math.max(0, targetArticle ? articles.indexOf(targetArticle) + 1 : 0);
    for (const article of articles.slice(startIndex)) {
      if (!visible(article)) {
        continue;
      }
      const postId = postIdForArticle(article);
      if (!postId || postId === targetPostId) {
        continue;
      }
      if (!textNodesForArticle(article).length && !article.querySelector("time[datetime]")) {
        continue;
      }
      return article;
    }
    return null;
  }

  function normalizeFirstComment(post) {
    return {
      post_id: post.post_id,
      canonical_url: post.canonical_url,
      author_handle: post.author_handle,
      author_name: post.author_name,
      created_at: post.created_at,
      text: post.expanded_text || post.full_text || ""
    };
  }

  function optionEnabled(options, keys, fallback = false) {
    for (const key of keys) {
      const value = options?.[key];
      if (value === undefined || value === null || value === "") {
        continue;
      }
      if (typeof value === "boolean") {
        return value;
      }
      return !/^(0|false|no|off)$/i.test(String(value).trim());
    }
    return fallback;
  }

  function maxCommentsFromOptions(options = {}) {
    const parsed = Number.parseInt(options.maxComments ?? options["max-comments"] ?? 20, 10);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
  }

  function commentItemFromPost(post, position, isFirstComment = false) {
    return {
      ...threadItemFromPost(post, position, isFirstComment),
      metrics: post.metrics || {}
    };
  }

  function collectCommentPosts(targetArticle, targetPostId, maxComments) {
    const articles = [...document.querySelectorAll("article")];
    const startIndex = Math.max(0, targetArticle ? articles.indexOf(targetArticle) + 1 : 0);
    const seen = new Set();
    const comments = [];
    for (const article of articles.slice(startIndex)) {
      const post = extractArticle(article, { requireVisible: false });
      if (!post || post.post_id === targetPostId) {
        continue;
      }
      if (!post.created_at && !post.full_text && !post.canonical_url) {
        continue;
      }
      const key = post.post_id || post.canonical_url || post.full_text;
      if (!key || seen.has(key)) {
        continue;
      }
      seen.add(key);
      comments.push(post);
      if (comments.length >= maxComments) {
        break;
      }
    }
    return comments;
  }

  async function attachComments(post, targetArticle, options = {}) {
    const includeComments = Boolean(options.includeComments);
    const maxComments = includeComments ? maxCommentsFromOptions(options) : 1;
    post.thread_context = [threadItemFromPost(post, 0)];
    let commentPosts = collectCommentPosts(targetArticle, post.post_id, maxComments);
    const maxScrolls = includeComments ? Math.min(4, Math.max(1, Math.ceil(maxComments / 6))) : 1;
    for (let index = 0; commentPosts.length < maxComments && index < maxScrolls; index += 1) {
      window.scrollBy({ top: Math.max(520, Math.round(window.innerHeight * 0.72)), behavior: "auto" });
      await sleep(1400);
      await clickShowMore(document);
      commentPosts = collectCommentPosts(null, post.post_id, maxComments);
    }
    if (!commentPosts.length) {
      return post;
    }
    post.first_comment = normalizeFirstComment(commentPosts[0]);
    post.thread_context.push(...commentPosts.map((comment, index) => threadItemFromPost(comment, index + 1, index === 0)));
    if (includeComments) {
      post.comments = commentPosts.map((comment, index) => commentItemFromPost(comment, index + 1, index === 0));
    }
    return post;
  }

  async function extractCurrentPost(options = {}) {
    const includeFirstComment = optionEnabled(options, ["includeFirstComment", "include-first-comment"]);
    const includeComments = optionEnabled(options, ["includeComments", "include-comments"]);
    const article = currentStatusArticle();
    await clickShowMore(article || document);
    const post = extractArticle(article || currentStatusArticle());
    if (post && (includeFirstComment || includeComments)) {
      await attachComments(post, article, { ...options, includeComments });
    }
    return post;
  }

  function currentStatusArticle() {
    const current = normalizeStatusUrl(location.href);
    const articles = [...document.querySelectorAll("article")];
    if (!current) {
      return articles.find(visible) || null;
    }
    return articles.find((article) => {
      return [...article.querySelectorAll('a[href*="/status/"]')]
        .map((link) => normalizeStatusUrl(link.href))
        .some((item) => item?.postId === current.postId);
    }) || articles.find(visible) || null;
  }

  function extractVisibleArticles() {
    const seen = new Set();
    const posts = [];
    for (const article of document.querySelectorAll("article")) {
      const post = extractArticle(article);
      if (!post || seen.has(post.post_id)) {
        continue;
      }
      seen.add(post.post_id);
      posts.push(post);
    }
    return posts;
  }

  function collectStatusUrls() {
    const seen = new Set();
    const urls = [];
    for (const link of document.querySelectorAll('a[href*="/status/"], a[href*="/statuses/"]')) {
      const normalized = normalizeStatusUrl(link.href || link.getAttribute("href"));
      if (!normalized || seen.has(normalized.postId)) {
        continue;
      }
      seen.add(normalized.postId);
      urls.push(normalized.canonicalUrl);
    }
    return urls;
  }

  function pageDiagnostics() {
    const bodyText = compactText(document.body?.innerText || "");
    return {
      url: location.href,
      title: document.title,
      articleCount: document.querySelectorAll("article").length,
      tweetTextCount: document.querySelectorAll('[data-testid="tweetText"]').length,
      statusUrlCount: collectStatusUrls().length,
      bodyLength: bodyText.length,
      excerpt: bodyText.slice(0, 320)
    };
  }

  async function expandedVisibleArticles() {
    const articles = [...document.querySelectorAll("article")].filter((article) => visible(article));
    let remaining = 6;
    let clicked = 0;
    for (const article of articles) {
      if (remaining <= 0) {
        break;
      }
      const articleClicks = await clickShowMore(article, { maxClicks: remaining, settleMs: 0 });
      clicked += articleClicks;
      remaining -= articleClicks;
    }
    if (clicked > 0) {
      await sleep(120);
    }
    return extractVisibleArticles();
  }

  function waitForNewStatus(previousUrls, timeoutMs) {
    const previous = new Set(previousUrls);
    return new Promise((resolve) => {
      let finished = false;
      let timer = null;
      const root = document.body || document.documentElement;
      const observer = new MutationObserver(() => {
        if (collectStatusUrls().some((url) => !previous.has(url))) {
          finish(true);
        }
      });
      function finish(foundNewStatus) {
        if (finished) {
          return;
        }
        finished = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(foundNewStatus);
      }
      observer.observe(root, { childList: true, subtree: true });
      timer = setTimeout(() => finish(false), timeoutMs);
    });
  }

  async function scrollExtract({ scrolls = 4, delayMs = 1400 } = {}) {
    const seen = new Map();
    for (let index = 0; index <= scrolls; index += 1) {
      for (const post of await expandedVisibleArticles()) {
        seen.set(post.post_id, post);
      }
      if (index < scrolls) {
        const previousUrls = collectStatusUrls();
        window.scrollBy({ top: Math.round(window.innerHeight * 0.85), behavior: "smooth" });
        const foundNewStatus = await waitForNewStatus(previousUrls, delayMs + Math.round(Math.random() * 200));
        if (foundNewStatus) {
          await sleep(150);
        }
      }
    }
    return [...seen.values()];
  }

  async function scrollOnce(delayMs = 1400) {
    const previousUrls = collectStatusUrls();
    window.scrollBy({ top: Math.round(window.innerHeight * 0.85), behavior: "smooth" });
    const timeoutMs = Math.max(600, Number(delayMs) || 1400) + Math.round(Math.random() * 200);
    const foundNewStatus = await waitForNewStatus(previousUrls, timeoutMs);
    if (foundNewStatus) {
      await sleep(150);
    }
    return (await expandedVisibleArticles()).length;
  }

  function continuousStatus() {
    return {
      running: continuousState.running,
      targetKey: continuousState.targetKey,
      startedAt: continuousState.startedAt,
      stoppedAt: continuousState.stoppedAt,
      saved: continuousState.saved,
      skipped: continuousState.skipped,
      failed: continuousState.failed,
      seen: continuousState.seen.size,
      lastError: continuousState.lastError,
      lastMessage: continuousState.lastMessage,
      url: location.href
    };
  }

  async function saveContinuousPost(post, options) {
    const response = await runtimeSend({
      type: "xketch-save-post",
      page_url: location.href,
      options,
      post
    });
    if (!response?.ok) {
      continuousState.failed += 1;
      continuousState.lastError = response?.error || "save failed";
      return;
    }
    if (response.result?.skipped) {
      continuousState.skipped += 1;
      continuousState.lastMessage = `skipped ${post.post_id}: ${response.result.reason}`;
      return;
    }
    continuousState.saved += 1;
    continuousState.lastMessage = `saved ${post.post_id}`;
  }

  async function continuousLoop(options = {}) {
    const minDelay = Math.max(900, Number(options.delayMs) || 1400);
    try {
      while (continuousState.running) {
        if (pageKey() !== continuousState.targetKey) {
          throw new Error(`page changed: ${location.href}`);
        }
        const posts = await expandedVisibleArticles();
        for (const post of posts) {
          if (!continuousState.running) {
            break;
          }
          if (continuousState.seen.has(post.post_id)) {
            continue;
          }
          continuousState.seen.add(post.post_id);
          await saveContinuousPost(post, options);
          await sleep(250);
        }
        await scrollOnce(minDelay);
      }
    } catch (error) {
      continuousState.lastError = error.message || String(error);
      continuousState.running = false;
      continuousState.stoppedAt = new Date().toISOString();
    }
  }

  function startContinuous(options = {}) {
    if (continuousState.running) {
      return continuousStatus();
    }
    continuousState.running = true;
    continuousState.targetKey = pageKey();
    continuousState.startedAt = new Date().toISOString();
    continuousState.stoppedAt = null;
    continuousState.saved = 0;
    continuousState.skipped = 0;
    continuousState.failed = 0;
    continuousState.seen = new Set();
    continuousState.lastError = null;
    continuousState.lastMessage = "started";
    continuousLoop(options);
    return continuousStatus();
  }

  function stopContinuous() {
    continuousState.running = false;
    continuousState.stoppedAt = new Date().toISOString();
    continuousState.lastMessage = "stopped";
    return continuousStatus();
  }

  function ensureMonitorRoot() {
    if (monitorState.root?.isConnected) {
      return monitorState.root;
    }
    const root = document.createElement("div");
    root.id = "xketch-run-monitor";
    root.style.cssText = [
      "position:fixed",
      "top:14px",
      "right:14px",
      "z-index:2147483647",
      "width:278px",
      "padding:12px",
      "border:1px solid rgba(17,19,21,.18)",
      "border-radius:10px",
      "background:rgba(255,255,255,.96)",
      "box-shadow:0 10px 30px rgba(15,23,42,.18)",
      "color:#111315",
      "font:12px/1.45 system-ui,-apple-system,BlinkMacSystemFont,'Microsoft YaHei UI','Microsoft YaHei',sans-serif",
      "backdrop-filter:blur(8px)",
      "pointer-events:auto"
    ].join(";");

    const title = document.createElement("div");
    title.dataset.role = "title";
    title.style.cssText = "font-weight:800;margin-bottom:6px;";
    title.textContent = "X Ketch 后台运行中";

    const detail = document.createElement("div");
    detail.dataset.role = "detail";
    detail.style.cssText = "color:#4b5563;white-space:normal;word-break:break-word;";
    detail.textContent = "正在同步任务状态...";

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;margin-top:10px;";

    const stop = document.createElement("button");
    stop.type = "button";
    stop.textContent = "停止";
    stop.style.cssText = [
      "height:30px",
      "padding:0 10px",
      "border:1px solid #f0b7b2",
      "border-radius:8px",
      "background:#fff3f1",
      "color:#b42318",
      "font:800 12px system-ui,-apple-system,BlinkMacSystemFont,'Microsoft YaHei UI','Microsoft YaHei',sans-serif",
      "cursor:pointer"
    ].join(";");
    stop.addEventListener("click", async () => {
      detail.textContent = "正在停止后台任务...";
      const response = monitorState.kind === "server" && monitorState.runId
        ? await runtimeSend({ type: "xketch-kill-run", runId: monitorState.runId })
        : await runtimeSend({ type: "xketch-stop-background-capture" });
      if (!response?.ok) {
        detail.textContent = `停止失败：${response?.error || "unknown error"}`;
      }
      await updateRunMonitor();
    });

    const hide = document.createElement("button");
    hide.type = "button";
    hide.textContent = "隐藏";
    hide.style.cssText = [
      "height:30px",
      "padding:0 10px",
      "border:1px solid #dce1e6",
      "border-radius:8px",
      "background:#fff",
      "color:#111315",
      "font:800 12px system-ui,-apple-system,BlinkMacSystemFont,'Microsoft YaHei UI','Microsoft YaHei',sans-serif",
      "cursor:pointer"
    ].join(";");
    hide.addEventListener("click", () => stopRunMonitor({ remove: true }));

    actions.append(stop, hide);
    root.append(title, detail, actions);
    document.documentElement.append(root);
    monitorState.root = root;
    return root;
  }

  function renderRunMonitor(run, message = "") {
    const root = ensureMonitorRoot();
    const title = root.querySelector('[data-role="title"]');
    const detail = root.querySelector('[data-role="detail"]');
    if (!run) {
      title.textContent = "X Ketch 后台状态";
      detail.textContent = message || "没有找到后台任务。";
      return;
    }
    const running = run.running || run.status === "running";
    const latest = (run.logs || []).slice(-1)[0]?.line || "";
    title.textContent = running ? "X Ketch 后台运行中" : "X Ketch 后台任务已结束";
    const summary = run.command
      ? `#${run.id} ${run.command} / ${run.status}`
      : `保存 ${run.saved || 0}，跳过 ${run.skipped || 0}，失败 ${run.failed || 0}`;
    detail.textContent = `${summary}${latest ? `\n${latest}` : ""}`;
  }

  async function updateRunMonitor() {
    const response = monitorState.kind === "server"
      ? await runtimeSend({ type: "xketch-service-state" })
      : await runtimeSend({ type: "xketch-background-capture-state" });
    if (!response?.ok) {
      renderRunMonitor(null, `无法读取本地服务：${response?.error || "unknown error"}`);
      return;
    }
    const run = monitorState.kind === "server"
      ? (response.result?.runs || []).find((item) => item.id === monitorState.runId) || null
      : response.state || null;
    renderRunMonitor(run, run ? "" : monitorState.kind === "server" ? `未找到任务 #${monitorState.runId}` : "没有正在运行的扩展后台任务");
    if (run && !(run.running || run.status === "running")) {
      stopRunMonitor({ remove: false, keepVisible: true });
    }
  }

  function startRunMonitor(runId, kind = "server") {
    monitorState.runId = String(runId || "");
    monitorState.kind = kind;
    if (kind === "server" && !monitorState.runId) {
      return;
    }
    ensureMonitorRoot();
    updateRunMonitor();
    if (monitorState.timer) {
      clearInterval(monitorState.timer);
    }
    monitorState.timer = setInterval(updateRunMonitor, 1800);
  }

  function stopRunMonitor({ remove = false, keepVisible = false } = {}) {
    if (monitorState.timer) {
      clearInterval(monitorState.timer);
      monitorState.timer = null;
    }
    monitorState.runId = null;
    if (remove && monitorState.root) {
      monitorState.root.remove();
      monitorState.root = null;
    } else if (!keepVisible && monitorState.root) {
      monitorState.root.remove();
      monitorState.root = null;
    }
  }

  function startExtensionRunMonitor() {
    startRunMonitor("", "extension");
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      if (message?.type === "xketch-page-info") {
        sendResponse({
          ok: true,
          version: SCRIPT_VERSION,
          supportsContinuous: true,
          url: location.href,
          title: document.title,
          statusPage: Boolean(normalizeStatusUrl(location.href)),
          visiblePosts: extractVisibleArticles().length
        });
        return;
      }
      if (message?.type === "xketch-current-post") {
        const post = await extractCurrentPost(message.options || {});
        sendResponse({ ok: Boolean(post), post, error: post ? null : "当前页面没有识别到帖子" });
        return;
      }
      if (message?.type === "xketch-visible-posts") {
        sendResponse({ ok: true, posts: await expandedVisibleArticles() });
        return;
      }
      if (message?.type === "xketch-status-urls") {
        sendResponse({ ok: true, urls: collectStatusUrls(), diagnostics: pageDiagnostics() });
        return;
      }
      if (message?.type === "xketch-page-diagnostics") {
        sendResponse({ ok: true, diagnostics: pageDiagnostics() });
        return;
      }
      if (message?.type === "xketch-scroll-posts") {
        const posts = await scrollExtract({ scrolls: Number(message.scrolls) || 4 });
        sendResponse({ ok: true, posts });
        return;
      }
      if (message?.type === "xketch-scroll-once") {
        const visiblePosts = await scrollOnce(Number(message.delayMs) || 1400);
        sendResponse({ ok: true, visiblePosts });
        return;
      }
      if (message?.type === "xketch-start-continuous") {
        sendResponse({ ok: true, status: startContinuous(message.options || {}) });
        return;
      }
      if (message?.type === "xketch-stop-continuous") {
        sendResponse({ ok: true, status: stopContinuous() });
        return;
      }
      if (message?.type === "xketch-continuous-status") {
        sendResponse({ ok: true, status: continuousStatus() });
        return;
      }
      if (message?.type === "xketch-monitor-run") {
        startRunMonitor(message.runId);
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "xketch-monitor-extension-run") {
        startExtensionRunMonitor();
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "xketch-hide-monitor-run") {
        stopRunMonitor({ remove: true });
        sendResponse({ ok: true });
        return;
      }
      sendResponse({ ok: false, error: "unknown message" });
    })().catch((error) => {
      sendResponse({ ok: false, error: error.message || String(error) });
    });
    return true;
  });
})();
