#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ArchiveDb } from "./db.js";
import { extractHashtagsFromText } from "./extractors.js";
import { mediaDirForPost, writePostMarkdown } from "./markdown.js";
import {
  DEFAULT_PATHS,
  ensureBaseDirs,
  ensureDir,
  ensureOutputRootDirs,
  isoNow,
  normalizeStatusUrl,
  outputRootsFromConfig,
  parseMetricCount,
  readJsonFileIfExists,
  ROOT_DIR,
  toRelativePath
} from "./utils.js";

const HOST = "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "3040", 10);
const runs = new Map();
let nextRunId = 1;

const allowedCommands = new Set([
  "init-profile",
  "auto",
  "crawl-homepage",
  "crawl-top-account",
  "rank-account",
  "crawl-account",
  "crawl-url",
  "export-markdown",
  "resume",
  "verify",
  "stats"
]);

const allowedOptions = new Set([
  "url",
  "handle",
  "since",
  "until",
  "lookback-days",
  "top",
  "limit",
  "window-days",
  "max-discovery-scrolls",
  "max-retries",
  "slow-mo-ms",
  "min-delay-ms",
  "max-delay-ms",
  "account-url",
  "min-views",
  "min-replies",
  "search-mode",
  "skip-media",
  "include-first-comment",
  "include-comments",
  "max-comments",
  "save-root",
  "data-root",
  "export-root",
  "json-root",
  "raw-html-root",
  "screenshots-root",
  "media-root",
  "profile-dir",
  "browser-channel",
  "headless",
  "markdown-root",
  "ranking-root"
]);

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function sendExtensionJson(req, res, status, data) {
  const origin = req.headers.origin || "";
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  };
  if (origin.startsWith("chrome-extension://") || origin.startsWith("edge-extension://")) {
    headers["access-control-allow-origin"] = origin;
    headers.vary = "origin";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data, null, 2));
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": contentType, "cache-control": "no-store" });
  res.end(body);
}

async function readBody(req, maxBytes = 100_000) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) {
      throw new Error("Request body too large");
    }
  }
  return raw ? JSON.parse(raw) : {};
}

function booleanOption(value, fallback = false) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value === "boolean") {
    return value;
  }
  return !/^(0|false|no|off)$/i.test(String(value).trim());
}

function shouldDownloadMedia(options = {}) {
  if (booleanOption(options["skip-media"], false)) {
    return false;
  }
  return booleanOption(options.downloadMedia, true);
}

function writeRawHtmlSnapshot(postId, rawHtml, roots) {
  if (!rawHtml) {
    return null;
  }
  ensureDir(roots.rawHtmlRoot);
  const absolutePath = path.join(roots.rawHtmlRoot, `${postId}.html`);
  fs.writeFileSync(absolutePath, String(rawHtml), "utf8");
  return toRelativePath(absolutePath);
}

function writeExtensionScreenshot(postId, dataUrl, roots) {
  if (!dataUrl) {
    return null;
  }
  const match = String(dataUrl).match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return null;
  }
  ensureDir(roots.screenshotsRoot);
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const absolutePath = path.join(roots.screenshotsRoot, `${postId}.${ext}`);
  fs.writeFileSync(absolutePath, Buffer.from(match[2], "base64"));
  return toRelativePath(absolutePath);
}

function writeJsonSnapshot(post, roots) {
  ensureDir(roots.jsonRoot);
  const absolutePath = path.join(roots.jsonRoot, `${post.post_id}.json`);
  fs.writeFileSync(absolutePath, `${JSON.stringify(post, null, 2)}\n`, "utf8");
  return toRelativePath(absolutePath);
}

function upgradeImageUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "pbs.twimg.com" && parsed.pathname.startsWith("/media/")) {
      parsed.searchParams.set("name", "large");
      return parsed.href;
    }
  } catch {
    // keep original url
  }
  return url;
}

async function downloadExtensionImages(post, roots) {
  const media = Array.isArray(post.media) ? post.media : [];
  const images = media.filter((item) => item.type === "image" && /pbs\.twimg\.com\/media\//.test(item.url || ""));
  if (images.length === 0) {
    return media;
  }
  const dir = roots.mediaRootExplicit
    ? path.join(roots.mediaRoot, post.post_id)
    : mediaDirForPost(post, roots.markdownRoot);
  ensureDir(dir);
  let index = 0;
  for (const item of images) {
    index += 1;
    try {
      const downloadUrl = upgradeImageUrl(item.url);
      const response = await fetch(downloadUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType = response.headers.get("content-type") || "";
      const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
      const absolutePath = path.join(dir, `${String(index).padStart(2, "0")}.${ext}`);
      fs.writeFileSync(absolutePath, Buffer.from(await response.arrayBuffer()));
      item.local_path = toRelativePath(absolutePath);
      item.download_url = downloadUrl;
    } catch (error) {
      item.download_error = error.message;
    }
  }
  return media;
}

function extensionSkipReason(post, options = {}) {
  const media = Array.isArray(post.media) ? post.media : [];
  if (media.some((item) => item.type === "video_or_gif")) {
    return "video-or-gif";
  }
  const minViews = Number.parseInt(options.minViews ?? options["min-views"] ?? 0, 10) || 0;
  if (minViews > 0) {
    const views = parseMetricCount(post.metrics?.views);
    if (views === null) {
      return `views-unknown-below-${minViews}`;
    }
    if (views < minViews) {
      return `views-${views}-below-${minViews}`;
    }
  }
  const minReplies = Number.parseInt(options.minReplies ?? options["min-replies"] ?? 0, 10) || 0;
  if (minReplies > 0) {
    const replies = parseMetricCount(post.metrics?.replies);
    if (replies === null) {
      return `replies-unknown-below-${minReplies}`;
    }
    if (replies < minReplies) {
      return `replies-${replies}-below-${minReplies}`;
    }
  }
  return null;
}

function normalizeExtensionThreadContext(incoming, firstComment) {
  const context = Array.isArray(incoming.thread_context) ? incoming.thread_context : [];
  if (!firstComment) {
    return context;
  }
  const hasMarkedComment = context.some((item) => item?.is_first_comment);
  if (hasMarkedComment) {
    return context;
  }
  return [
    ...context,
    {
      position: 1,
      post_id: firstComment.post_id,
      canonical_url: firstComment.canonical_url,
      author_handle: firstComment.author_handle,
      author_name: firstComment.author_name,
      created_at: firstComment.created_at,
      text: firstComment.text,
      is_first_comment: true
    }
  ];
}

function normalizeExtensionComments(items, firstComment, includeComments) {
  const source = Array.isArray(items) ? items : [];
  const comments = source.map((item, index) => ({
    position: Number.isFinite(Number(item.position)) ? Number(item.position) : index + 1,
    post_id: item.post_id || null,
    canonical_url: item.canonical_url || null,
    author_handle: item.author_handle || null,
    author_name: item.author_name || null,
    created_at: item.created_at || null,
    text: String(item.text || item.expanded_text || item.full_text || "").trim(),
    metrics: item.metrics || {},
    is_first_comment: item.is_first_comment || index === 0 || undefined
  })).filter((item) => item.post_id || item.canonical_url || item.text);
  if (comments.length || !includeComments || !firstComment) {
    return comments;
  }
  return [{
    position: 1,
    post_id: firstComment.post_id || null,
    canonical_url: firstComment.canonical_url || null,
    author_handle: firstComment.author_handle || null,
    author_name: firstComment.author_name || null,
    created_at: firstComment.created_at || null,
    text: String(firstComment.text || "").trim(),
    metrics: {},
    is_first_comment: true
  }];
}

async function saveExtensionPost({ db, body }) {
  const incoming = body.post || {};
  const options = body.options || {};
  const roots = outputRootsFromConfig(options);
  ensureOutputRootDirs(roots);
  const normalized = normalizeStatusUrl(incoming.canonical_url || incoming.url || incoming.original_url);
  const fullText = String(incoming.expanded_text || incoming.full_text || incoming.text || "").trim();
  const media = Array.isArray(incoming.media) ? incoming.media : [];
  const externalLinks = Array.isArray(incoming.external_links) ? incoming.external_links : [];
  const incomingFirstComment = incoming.first_comment || null;
  const includeComments = booleanOption(options.includeComments ?? options["include-comments"], false);
  const comments = normalizeExtensionComments(incoming.comments, incomingFirstComment, includeComments);
  const firstComment = incomingFirstComment || comments.find((item) => item.is_first_comment) || comments[0] || null;
  const hashtags = Array.isArray(incoming.hashtags) && incoming.hashtags.length
    ? incoming.hashtags
    : extractHashtagsFromText(fullText);
  const basePost = {
    post_id: normalized.postId,
    canonical_url: normalized.canonicalUrl,
    author_handle: incoming.author_handle || normalized.handle,
    author_name: incoming.author_name || null,
    created_at: incoming.created_at || null,
    full_text: fullText,
    expanded_text: fullText,
    thread_context: normalizeExtensionThreadContext(incoming, firstComment),
    comments,
    first_comment: firstComment,
    quoted_post: incoming.quoted_post || null,
    reply_to: incoming.reply_to || null,
    media,
    external_links: externalLinks,
    hashtags,
    metrics: incoming.metrics || {},
    raw_html_path: null,
    screenshot_path: null,
    collected_at: isoNow(),
    parse_status: "ok-extension",
    error_message: null,
    source: "edge-extension",
    original_url: body.page_url || incoming.page_url || normalized.canonicalUrl
  };
  const skipReason = extensionSkipReason(basePost, body.options || {});
  if (skipReason) {
    return { skipped: true, reason: skipReason, postId: basePost.post_id, canonicalUrl: basePost.canonical_url };
  }
  if (shouldDownloadMedia(options)) {
    basePost.media = await downloadExtensionImages(basePost, roots);
  }
  basePost.raw_html_path = writeRawHtmlSnapshot(basePost.post_id, incoming.raw_html_snapshot || body.raw_html_snapshot, roots);
  basePost.screenshot_path = writeExtensionScreenshot(basePost.post_id, body.screenshot_data_url, roots);
  basePost.json_path = writeJsonSnapshot(basePost, roots);
  const { markdownRoot } = roots;
  db.savePost(basePost);
  const markdownPath = writePostMarkdown(basePost, markdownRoot);
  db.updatePostMarkdownPath(basePost.post_id, markdownPath);
  return {
    skipped: false,
    postId: basePost.post_id,
    canonicalUrl: basePost.canonical_url,
    markdownPath,
    rawHtmlPath: basePost.raw_html_path,
    screenshotPath: basePost.screenshot_path
  };
}

function buildArgs(command, options = {}) {
  if (!allowedCommands.has(command)) {
    throw new Error(`Command is not allowed: ${command}`);
  }
  const args = [path.join(ROOT_DIR, "src", "cli.js"), command];
  for (const [key, value] of Object.entries(options)) {
    if (!allowedOptions.has(key) || value === undefined || value === null || value === "" || value === false) {
      continue;
    }
    args.push(`--${key}`);
    if (value !== true) {
      args.push(String(value));
    }
  }
  return args;
}

function publicRun(run) {
  return {
    id: run.id,
    command: run.command,
    args: run.args,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    exitCode: run.exitCode,
    logs: run.logs.slice(-500)
  };
}

function appendLog(run, stream, chunk) {
  const text = chunk.toString();
  for (const line of text.split(/\r?\n/)) {
    if (!line) {
      continue;
    }
    run.logs.push({ ts: new Date().toISOString(), stream, line });
  }
  if (run.logs.length > 1200) {
    run.logs.splice(0, run.logs.length - 1200);
  }
}

function startRun(command, options) {
  const args = buildArgs(command, options);
  const id = String(nextRunId++);
  const child = spawn(process.execPath, args, {
    cwd: ROOT_DIR,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, FORCE_COLOR: "0" }
  });
  const run = {
    id,
    command,
    args: args.slice(1),
    child,
    status: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    logs: []
  };
  runs.set(id, run);
  child.stdout.on("data", (chunk) => appendLog(run, "stdout", chunk));
  child.stderr.on("data", (chunk) => appendLog(run, "stderr", chunk));
  child.on("error", (error) => {
    run.status = "failed";
    run.finishedAt = new Date().toISOString();
    appendLog(run, "server", Buffer.from(error.message));
  });
  child.on("exit", (code, signal) => {
    run.status = code === 0 ? "done" : "failed";
    run.exitCode = code ?? signal;
    run.finishedAt = new Date().toISOString();
  });
  return publicRun(run);
}

function readState() {
  let counts = { posts: 0, jobs: {} };
  try {
    const db = new ArchiveDb(DEFAULT_PATHS.db);
    counts = db.counts();
    db.close();
  } catch {
    counts = { posts: 0, jobs: {} };
  }
  return {
    counts,
    config: readJsonFileIfExists(DEFAULT_PATHS.config, {}),
    defaultBrowserChannel: "msedge",
    defaultProfileDir: "profiles/edge-persistent",
    runs: [...runs.values()].map(publicRun).reverse()
  };
}

function serveStatic(reqUrl, res) {
  const urlPath = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
  const filePath = path.normalize(path.join(DEFAULT_PATHS.public, decodeURIComponent(urlPath)));
  const relative = path.relative(DEFAULT_PATHS.public, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "Not found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  };
  sendText(res, 200, fs.readFileSync(filePath), types[ext] || "application/octet-stream");
}

async function route(req, res) {
  const reqUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  try {
    if (req.method === "OPTIONS" && reqUrl.pathname.startsWith("/api/extension/")) {
      const origin = req.headers.origin || "";
      const headers = {
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type"
      };
      if (origin.startsWith("chrome-extension://") || origin.startsWith("edge-extension://")) {
        headers["access-control-allow-origin"] = origin;
        headers.vary = "origin";
      }
      res.writeHead(204, headers);
      res.end();
      return;
    }
    if (req.method === "GET" && reqUrl.pathname === "/api/state") {
      sendJson(res, 200, readState());
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/extension/post") {
      const body = await readBody(req, 25 * 1024 * 1024);
      const db = new ArchiveDb(DEFAULT_PATHS.db);
      try {
        const result = await saveExtensionPost({ db, body });
        sendExtensionJson(req, res, 200, result);
      } finally {
        db.close();
      }
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/run") {
      const body = await readBody(req);
      sendJson(res, 200, startRun(body.command, body.options || {}));
      return;
    }
    const inputMatch = reqUrl.pathname.match(/^\/api\/runs\/([^/]+)\/input$/);
    if (req.method === "POST" && inputMatch) {
      const run = runs.get(inputMatch[1]);
      if (!run || run.status !== "running") {
        sendJson(res, 404, { error: "Run is not active" });
        return;
      }
      run.child.stdin.write("\n");
      sendJson(res, 200, publicRun(run));
      return;
    }
    const killMatch = reqUrl.pathname.match(/^\/api\/runs\/([^/]+)\/kill$/);
    if (req.method === "POST" && killMatch) {
      const run = runs.get(killMatch[1]);
      if (!run || run.status !== "running") {
        sendJson(res, 404, { error: "Run is not active" });
        return;
      }
      run.child.kill();
      sendJson(res, 200, publicRun(run));
      return;
    }
    serveStatic(reqUrl, res);
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

ensureBaseDirs();
const server = http.createServer((req, res) => {
  route(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`X archive UI running at http://${HOST}:${PORT}`);
});
