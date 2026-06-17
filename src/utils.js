import fs from "node:fs";
import path from "node:path";

export const ROOT_DIR = process.cwd();

export const DEFAULT_PATHS = {
  db: path.join(ROOT_DIR, "data", "archive.sqlite"),
  data: path.join(ROOT_DIR, "data"),
  json: path.join(ROOT_DIR, "data", "json"),
  rawHtml: path.join(ROOT_DIR, "data", "raw_html"),
  screenshots: path.join(ROOT_DIR, "data", "screenshots"),
  media: path.join(ROOT_DIR, "data", "media"),
  exports: path.join(ROOT_DIR, "exports", "markdown"),
  rankings: path.join(ROOT_DIR, "exports", "rankings"),
  logs: path.join(ROOT_DIR, "logs"),
  profile: path.join(ROOT_DIR, "profiles", "x-persistent"),
  edgeProfile: path.join(ROOT_DIR, "profiles", "edge-persistent"),
  public: path.join(ROOT_DIR, "public"),
  config: path.join(ROOT_DIR, "config", "accounts.json")
};

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function ensureBaseDirs() {
  for (const dir of [
    DEFAULT_PATHS.data,
    DEFAULT_PATHS.json,
    DEFAULT_PATHS.rawHtml,
    DEFAULT_PATHS.screenshots,
    DEFAULT_PATHS.media,
    DEFAULT_PATHS.exports,
    DEFAULT_PATHS.rankings,
    DEFAULT_PATHS.logs,
    DEFAULT_PATHS.profile,
    DEFAULT_PATHS.edgeProfile
  ]) {
    ensureDir(dir);
  }
}

export function ensureOutputRootDirs(roots = outputRootsFromConfig({})) {
  for (const dir of [
    roots.dataRoot,
    roots.jsonRoot,
    roots.rawHtmlRoot,
    roots.screenshotsRoot,
    roots.mediaRoot,
    roots.markdownRoot,
    roots.rankingRoot
  ]) {
    ensureDir(dir);
  }
}

export function isoNow() {
  return new Date().toISOString();
}

export function runTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join("");
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function jitterSleep(minMs, maxMs, logger, label = "delay") {
  const ms = randomInt(minMs, maxMs);
  if (logger) {
    logger.debug(`${label}: ${ms}ms`);
  }
  await sleep(ms);
}

export function sanitizeFilename(value) {
  return String(value || "unknown")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 140) || "unknown";
}

export function normalizeHandle(handle) {
  const normalized = String(handle || "").trim().replace(/^@+/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(normalized)) {
    throw new Error(`Invalid X handle: ${handle}`);
  }
  return normalized;
}

export function normalizeAccountHomepageUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) {
    throw new Error("Missing X account homepage URL");
  }
  if (/^@?[A-Za-z0-9_]{1,15}$/.test(raw)) {
    const handle = normalizeHandle(raw);
    return { handle, homepageUrl: `https://x.com/${handle}` };
  }
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(withProtocol);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
    throw new Error(`Unsupported host for X account URL: ${url.hostname}`);
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 1) {
    throw new Error("Expected an X account homepage URL like https://x.com/openai");
  }
  const disallowed = new Set(["home", "explore", "search", "i", "messages", "settings", "notifications"]);
  if (disallowed.has(parts[0].toLowerCase())) {
    throw new Error(`Not an account homepage URL: ${input}`);
  }
  const handle = normalizeHandle(decodeURIComponent(parts[0]));
  return { handle, homepageUrl: `https://x.com/${handle}` };
}

export function normalizeStatusUrl(input) {
  if (!input) {
    throw new Error("Missing status URL");
  }
  const url = new URL(input, "https://x.com");
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
    throw new Error(`Unsupported host for status URL: ${url.hostname}`);
  }
  const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
  if (!match) {
    throw new Error(`Not an X status URL: ${input}`);
  }
  const handle = normalizeHandle(decodeURIComponent(match[1]));
  const postId = match[2];
  return {
    postId,
    handle,
    canonicalUrl: `https://x.com/${handle}/status/${postId}`
  };
}

export function extractStatusUrlsFromHrefs(hrefs) {
  const seen = new Map();
  for (const href of hrefs) {
    try {
      const normalized = normalizeStatusUrl(href);
      if (!seen.has(normalized.postId)) {
        seen.set(normalized.postId, normalized);
      }
    } catch {
      continue;
    }
  }
  return [...seen.values()];
}

export function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  const positionals = [];
  for (let i = 0; i < rest.length; i += 1) {
    const item = rest[i];
    if (!item.startsWith("--")) {
      positionals.push(item);
      continue;
    }
    const withoutPrefix = item.slice(2);
    const eqIndex = withoutPrefix.indexOf("=");
    if (eqIndex >= 0) {
      const key = withoutPrefix.slice(0, eqIndex);
      options[key] = withoutPrefix.slice(eqIndex + 1);
      continue;
    }
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      options[withoutPrefix] = true;
      continue;
    }
    options[withoutPrefix] = next;
    i += 1;
  }
  return { command, options, positionals };
}

export function readJsonFileIfExists(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function resolveConfiguredPath(value, fallback) {
  if (!value) {
    return fallback;
  }
  const raw = String(value).trim();
  const expanded = raw.replace(/^~(?=$|[\\/])/, process.env.USERPROFILE || process.env.HOME || "~");
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.join(ROOT_DIR, expanded);
}

export function outputRootsFromConfig(options = {}) {
  const config = readJsonFileIfExists(DEFAULT_PATHS.config, {});
  const defaults = config.defaults || {};
  const saveRootValue = options["save-root"] || options.saveRoot || defaults.saveRoot || defaults.outputRoot;
  const saveRoot = saveRootValue ? resolveConfiguredPath(saveRootValue, DEFAULT_PATHS.data) : null;
  const useSaveRootFallback = Boolean(options["save-root"] || options.saveRoot);
  const dataRoot = resolveConfiguredPath(
    options["data-root"] || options.dataRoot || (useSaveRootFallback ? null : defaults.dataRoot),
    saveRoot ? path.join(saveRoot, "data") : DEFAULT_PATHS.data
  );
  const exportRoot = resolveConfiguredPath(
    options["export-root"] || options.exportRoot || (useSaveRootFallback ? null : defaults.exportRoot),
    saveRoot ? path.join(saveRoot, "exports") : path.join(ROOT_DIR, "exports")
  );
  const mediaRootValue = options["media-root"] || options.mediaRoot || (useSaveRootFallback ? null : defaults.mediaRoot);
  return {
    saveRoot,
    dataRoot,
    jsonRoot: resolveConfiguredPath(
      options["json-root"] || options.jsonRoot || (useSaveRootFallback ? null : defaults.jsonRoot),
      path.join(dataRoot, "json")
    ),
    rawHtmlRoot: resolveConfiguredPath(
      options["raw-html-root"] || options.rawHtmlRoot || (useSaveRootFallback ? null : defaults.rawHtmlRoot),
      path.join(dataRoot, "raw_html")
    ),
    screenshotsRoot: resolveConfiguredPath(
      options["screenshots-root"] || options.screenshotsRoot || (useSaveRootFallback ? null : defaults.screenshotsRoot),
      path.join(dataRoot, "screenshots")
    ),
    mediaRoot: resolveConfiguredPath(mediaRootValue, path.join(dataRoot, "media")),
    mediaRootExplicit: Boolean(mediaRootValue),
    markdownRoot: resolveConfiguredPath(
      options["markdown-root"] || (useSaveRootFallback ? null : defaults.markdownRoot || defaults.markdownExportRoot),
      path.join(exportRoot, "markdown")
    ),
    rankingRoot: resolveConfiguredPath(
      options["ranking-root"] || (useSaveRootFallback ? null : defaults.rankingRoot || defaults.rankingExportRoot),
      path.join(exportRoot, "rankings")
    )
  };
}

export function parseIntegerOption(value, fallback, name) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return parsed;
}

export function parseDateOnly(value, name) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    throw new Error(`Invalid ${name}; expected YYYY-MM-DD`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return date;
}

export function formatDateOnly(date) {
  return date.toISOString().slice(0, 10);
}

export function splitDateWindows(since, until, windowDays) {
  const start = parseDateOnly(since, "since");
  const end = parseDateOnly(until, "until");
  if (start >= end) {
    throw new Error("since must be earlier than until; X search treats until as exclusive");
  }
  const days = Math.max(1, windowDays);
  const windows = [];
  let cursor = new Date(start);
  while (cursor < end) {
    const next = new Date(cursor);
    next.setUTCDate(next.getUTCDate() + days);
    const windowEnd = next > end ? end : next;
    windows.push({
      since: formatDateOnly(cursor),
      until: formatDateOnly(windowEnd)
    });
    cursor = windowEnd;
  }
  return windows;
}

export function parseMetricCount(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.round(value) : null;
  }
  const text = String(value).trim().replace(/,/g, "");
  const match = text.match(/^([\d.]+)\s*([KMBkmb万千亿]?)$/);
  if (!match) {
    return null;
  }
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) {
    return null;
  }
  const multipliers = { "": 1, k: 1e3, m: 1e6, b: 1e9, "千": 1e3, "万": 1e4, "亿": 1e8 };
  const multiplier = multipliers[match[2].toLowerCase()] ?? 1;
  return Math.round(base * multiplier);
}

export function lookbackDateWindow(lookbackDays, now = new Date()) {
  const days = Math.max(1, Number.parseInt(lookbackDays, 10) || 1);
  const until = new Date(now);
  until.setUTCDate(until.getUTCDate() + 1);
  const since = new Date(now);
  since.setUTCDate(since.getUTCDate() - days);
  return { since: formatDateOnly(since), until: formatDateOnly(until) };
}

export function toRelativePath(filePath) {
  const relative = path.relative(ROOT_DIR, filePath);
  const isInsideRoot = relative && !relative.startsWith("..") && !path.isAbsolute(relative);
  return (isInsideRoot ? relative : path.normalize(filePath)).replace(/\\/g, "/");
}

export function fromRelativePath(filePath) {
  if (!filePath) {
    return null;
  }
  return path.isAbsolute(filePath) ? filePath : path.join(ROOT_DIR, filePath);
}
