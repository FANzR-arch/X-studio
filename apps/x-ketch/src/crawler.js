import fs from "node:fs";
import path from "node:path";
import {
  clickExpandableControls,
  ensurePageUsable,
  launchPersistentBrowser,
  scrollAndCollectStatusUrls,
  waitForEnter
} from "./browser.js";
import { extractPostFromPage } from "./extractors.js";
import { mediaDirForPost, writePostMarkdown } from "./markdown.js";
import { exportRankingMarkdown, rankPosts } from "./ranking.js";
import {
  DEFAULT_PATHS,
  ensureBaseDirs,
  ensureDir,
  ensureOutputRootDirs,
  extractStatusUrlsFromHrefs,
  isoNow,
  jitterSleep,
  lookbackDateWindow,
  normalizeAccountHomepageUrl,
  normalizeHandle,
  normalizeStatusUrl,
  parseMetricCount,
  parseIntegerOption,
  outputRootsFromConfig,
  readJsonFileIfExists,
  splitDateWindows,
  toRelativePath
} from "./utils.js";

function optionsWithDefaults(options) {
  const config = readJsonFileIfExists(DEFAULT_PATHS.config, {});
  const defaults = config.defaults || {};
  const browserChannel = "msedge";
  const settings = {
    windowDays: parseIntegerOption(options["window-days"], defaults.windowDays ?? 7, "window-days"),
    limit: parseIntegerOption(options.limit, defaults.limit ?? 5, "limit"),
    maxDiscoveryScrolls: parseIntegerOption(options["max-discovery-scrolls"], defaults.maxDiscoveryScrolls ?? 6, "max-discovery-scrolls"),
    maxRetries: parseIntegerOption(options["max-retries"], defaults.maxRetries ?? 2, "max-retries"),
    slowMoMs: parseIntegerOption(options["slow-mo-ms"], defaults.slowMoMs ?? 120, "slow-mo-ms"),
    minDelayMs: parseIntegerOption(options["min-delay-ms"], defaults.minDelayMs ?? 1800, "min-delay-ms"),
    maxDelayMs: parseIntegerOption(options["max-delay-ms"], defaults.maxDelayMs ?? 5200, "max-delay-ms"),
    browserChannel,
    profileDir: options["profile-dir"] || defaults.profileDir || DEFAULT_PATHS.edgeProfile,
    headless: options.headless ? true : (defaults.headless ?? false),
    minViews: parseIntegerOption(options["min-views"], defaults.minViews ?? 0, "min-views"),
    minReplies: parseIntegerOption(options["min-replies"] ?? options.minReplies, defaults.minReplies ?? 0, "min-replies"),
    searchMode: options["search-mode"] || defaults.searchMode || "live",
    downloadMedia: options["skip-media"] ? false : (defaults.downloadMedia ?? true),
    includeFirstComment: options["include-first-comment"] || options.includeFirstComment
      ? true
      : (defaults.includeFirstComment ?? false),
    includeComments: options["include-comments"] || options.includeComments
      ? true
      : (defaults.includeComments ?? false),
    maxComments: parseIntegerOption(options["max-comments"] ?? options.maxComments, defaults.maxComments ?? 20, "max-comments"),
    ...outputRootsFromConfig(options)
  };
  ensureOutputRootDirs(settings);
  return settings;
}

function searchUrlFor(query, searchMode) {
  const tab = searchMode === "top" ? "top" : "live";
  return `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=${tab}`;
}

async function gotoAndPrepare(page, url, logger, settings = {}) {
  logger.info("navigating", { url });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  await ensurePageUsable(page, logger, { headless: settings.headless });
}

async function savePageArtifacts(page, postId, settings) {
  ensureDir(settings.rawHtmlRoot);
  ensureDir(settings.screenshotsRoot);
  const rawHtmlAbsolute = path.join(settings.rawHtmlRoot, `${postId}.html`);
  const screenshotAbsolute = path.join(settings.screenshotsRoot, `${postId}.png`);
  fs.writeFileSync(rawHtmlAbsolute, await page.content(), "utf8");
  await page.screenshot({ path: screenshotAbsolute, fullPage: true, animations: "disabled" });
  return {
    rawHtmlPath: toRelativePath(rawHtmlAbsolute),
    screenshotPath: toRelativePath(screenshotAbsolute)
  };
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

async function downloadPostImages(page, post, logger, settings) {
  const media = Array.isArray(post.media) ? post.media : [];
  const images = media.filter((item) => item.type === "image" && /pbs\.twimg\.com\/media\//.test(item.url || ""));
  if (images.length === 0) {
    return media;
  }
  const dir = settings.mediaRootExplicit
    ? path.join(settings.mediaRoot, post.post_id)
    : mediaDirForPost(post, settings.markdownRoot);
  ensureDir(dir);
  let index = 0;
  for (const item of images) {
    index += 1;
    try {
      const downloadUrl = upgradeImageUrl(item.url);
      const response = await page.request.get(downloadUrl, { timeout: 30000 });
      if (!response.ok()) {
        throw new Error(`HTTP ${response.status()}`);
      }
      const contentType = response.headers()["content-type"] || "";
      const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
      const absolutePath = path.join(dir, `${String(index).padStart(2, "0")}.${ext}`);
      fs.writeFileSync(absolutePath, await response.body());
      item.local_path = toRelativePath(absolutePath);
      item.download_url = downloadUrl;
    } catch (error) {
      item.download_error = error.message;
      logger.warn("image download failed", { postId: post.post_id, url: item.url, error: error.message });
    }
  }
  return media;
}

function saveJsonSnapshot(post, settings) {
  ensureDir(settings.jsonRoot);
  const jsonAbsolute = path.join(settings.jsonRoot, `${post.post_id}.json`);
  fs.writeFileSync(jsonAbsolute, `${JSON.stringify(post, null, 2)}\n`, "utf8");
  return toRelativePath(jsonAbsolute);
}

async function loadCommentArea(page, logger, settings) {
  const maxScrolls = settings.includeComments
    ? Math.min(4, Math.max(1, Math.ceil(settings.maxComments / 6)))
    : 1;
  logger.info("loading comment area", {
    includeComments: settings.includeComments,
    maxComments: settings.includeComments ? settings.maxComments : 1,
    scrolls: maxScrolls
  });
  for (let index = 0; index < maxScrolls; index += 1) {
    await page.evaluate(() => {
      window.scrollBy({ top: Math.max(520, Math.round(window.innerHeight * 0.72)), behavior: "auto" });
    }).catch(() => {});
    await page.waitForTimeout(1600).catch(() => {});
    await clickExpandableControls(page, logger);
  }
}

function mergeCommentContext(basePost, enrichedPost) {
  if (!enrichedPost) {
    return basePost;
  }
  const enrichedContext = Array.isArray(enrichedPost.thread_context) ? enrichedPost.thread_context : [];
  return {
    ...basePost,
    thread_context: enrichedContext.length ? enrichedContext : basePost.thread_context,
    comments: Array.isArray(enrichedPost.comments) && enrichedPost.comments.length
      ? enrichedPost.comments
      : basePost.comments || [],
    first_comment: enrichedPost.first_comment || basePost.first_comment || null
  };
}

export function skipReasonForPost(post, settings = {}) {
  const media = Array.isArray(post.media) ? post.media : [];
  if (media.some((item) => item.type === "video_or_gif")) {
    return "video-or-gif";
  }
  if (settings.minViews > 0) {
    const views = parseMetricCount(post.metrics?.views);
    if (views === null) {
      return `views-unknown-below-${settings.minViews}`;
    }
    if (views < settings.minViews) {
      return `views-${views}-below-${settings.minViews}`;
    }
  }
  if (settings.minReplies > 0) {
    const replies = parseMetricCount(post.metrics?.replies);
    if (replies === null) {
      return `replies-unknown-below-${settings.minReplies}`;
    }
    if (replies < settings.minReplies) {
      return `replies-${replies}-below-${settings.minReplies}`;
    }
  }
  return null;
}

export async function initProfile(options, logger) {
  ensureBaseDirs();
  const settings = optionsWithDefaults(options);
  const startUrl = options.url || "https://x.com/home";
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: false
  });
  try {
    await gotoAndPrepare(page, startUrl, logger, { ...settings, headless: false });
    logger.info("profile browser ready", { profileDir: settings.profileDir, browserChannel: settings.browserChannel, url: page.url() });
    await waitForEnter("Log in or confirm the X session in the browser, then press Enter to close it: ");
  } finally {
    await context.close();
  }
}

export async function crawlOneJob({ db, job, page, logger, settings }) {
  const normalized = normalizeStatusUrl(job.url);
  db.incrementJobAttempt(job.url);
  try {
    await gotoAndPrepare(page, normalized.canonicalUrl, logger, settings);
    if (/\/article\//i.test(page.url())) {
      db.markJob(job.url, "skipped", "x-article");
      logger.info("skipped X article", { url: job.url, landedOn: page.url() });
      return true;
    }
    await page.locator("article, time[datetime]").first().waitFor({ timeout: 25000 }).catch(() => {});
    await clickExpandableControls(page, logger);
    await ensurePageUsable(page, logger, { headless: settings.headless });
    let post = await extractPostFromPage(page, normalized.canonicalUrl, {
      includeFirstComment: settings.includeFirstComment,
      includeComments: settings.includeComments,
      maxComments: settings.maxComments
    });
    if (settings.includeFirstComment || settings.includeComments) {
      await loadCommentArea(page, logger, settings);
      const enrichedPost = await extractPostFromPage(page, normalized.canonicalUrl, {
        includeFirstComment: settings.includeFirstComment,
        includeComments: settings.includeComments,
        maxComments: settings.maxComments
      });
      post = mergeCommentContext(post, enrichedPost);
    }
    const skipReason = skipReasonForPost(post, settings);
    if (skipReason) {
      db.markJob(job.url, "skipped", skipReason);
      logger.info("skipped post by content filter", {
        url: job.url,
        postId: post.post_id,
        reason: skipReason
      });
      return true;
    }
    if (settings.downloadMedia) {
      post.media = await downloadPostImages(page, post, logger, settings);
    }
    const artifacts = await savePageArtifacts(page, post.post_id, settings);
    const collected = {
      ...post,
      raw_html_path: artifacts.rawHtmlPath,
      screenshot_path: artifacts.screenshotPath,
      collected_at: isoNow(),
      source: job.source,
      original_url: job.url
    };
    collected.json_path = saveJsonSnapshot(collected, settings);
    db.savePost(collected);
    const markdownPath = writePostMarkdown(collected, settings.markdownRoot);
    db.updatePostMarkdownPath(collected.post_id, markdownPath);
    db.markJob(job.url, "done", null);
    logger.info("post saved", {
      postId: collected.post_id,
      url: collected.canonical_url,
      markdownPath
    });
    await jitterSleep(settings.minDelayMs, settings.maxDelayMs, logger, "between-posts");
  } catch (error) {
    const attempts = (db.getJobByUrl(job.url)?.attempts ?? job.attempts ?? 0);
    const status = /Manual intervention required/i.test(error.message)
      ? "needs_manual"
      : attempts >= settings.maxRetries ? "failed" : "pending";
    db.markJob(job.url, status, error.message);
    logger.error("post crawl failed", {
      url: job.url,
      attempts,
      nextStatus: status,
      error: error.message
    });
    if (status === "failed") {
      return false;
    }
  }
  return true;
}

export async function crawlUrl({ db, options, logger }) {
  ensureBaseDirs();
  const settings = optionsWithDefaults(options);
  if (!options.url) {
    throw new Error("crawl-url requires --url");
  }
  const normalized = normalizeStatusUrl(options.url);
  db.upsertJob({
    url: normalized.canonicalUrl,
    postId: normalized.postId,
    handle: normalized.handle,
    source: "crawl-url"
  });
  const job = db.getJobByUrl(normalized.canonicalUrl);
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: settings.headless
  });
  try {
    await crawlOneJob({ db, job, page, logger, settings });
  } finally {
    await context.close();
  }
}

async function discoverFromUrl({ db, page, logger, url, handle, source, settings, remaining }) {
  await gotoAndPrepare(page, url, logger, settings);
  await clickExpandableControls(page, logger);
  const hrefs = await scrollAndCollectStatusUrls(page, {
    logger,
    maxScrolls: settings.maxDiscoveryScrolls,
    limit: remaining,
    minDelayMs: settings.minDelayMs,
    maxDelayMs: settings.maxDelayMs,
    headless: settings.headless
  });
  const statuses = extractStatusUrlsFromHrefs(hrefs).filter((item) => item.handle.toLowerCase() === handle.toLowerCase());
  for (const status of statuses.slice(0, remaining)) {
    db.upsertJob({
      url: status.canonicalUrl,
      postId: status.postId,
      handle,
      source
    });
  }
  logger.info("discovery page complete", {
    source,
    found: statuses.length,
    insertedOrUpdated: Math.min(statuses.length, remaining)
  });
  await jitterSleep(settings.minDelayMs, settings.maxDelayMs, logger, "between-discovery-pages");
  return statuses.length;
}

export async function crawlAccount({ db, options, logger }) {
  ensureBaseDirs();
  if (!options.handle || !options.since || !options.until) {
    throw new Error("crawl-account requires --handle, --since, and --until");
  }
  const settings = optionsWithDefaults(options);
  const handle = normalizeHandle(options.handle);
  const windows = splitDateWindows(options.since, options.until, settings.windowDays);
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: settings.headless
  });
  try {
    let discovered = 0;
    discovered += await discoverFromUrl({
      db,
      page,
      logger,
      url: `https://x.com/${handle}`,
      handle,
      source: "account-home",
      settings,
      remaining: Math.max(settings.limit - discovered, 1)
    });
    for (const window of windows) {
      if (discovered >= settings.limit) {
        break;
      }
      const query = `from:${handle} since:${window.since} until:${window.until}`;
      const searchUrl = searchUrlFor(query, settings.searchMode);
      discovered += await discoverFromUrl({
        db,
        page,
        logger,
        url: searchUrl,
        handle,
        source: `search:${window.since}:${window.until}`,
        settings,
        remaining: Math.max(settings.limit - discovered, 1)
      });
    }
    const jobs = db.listJobs({
      handle,
      statuses: ["pending"],
      limit: settings.limit,
      includeExceeded: false,
      maxRetries: settings.maxRetries
    });
    logger.info("starting detail crawl", { handle, jobs: jobs.length });
    for (const job of jobs) {
      await crawlOneJob({ db, job, page, logger, settings });
    }
  } finally {
    await context.close();
  }
}

async function crawlTopForHandle({ db, page, logger, settings, handle, since, until, top, candidateLimit }) {
  const windows = splitDateWindows(since, until, settings.windowDays);
  let discovered = 0;
  discovered += await discoverFromUrl({
    db,
    page,
    logger,
    url: `https://x.com/${handle}`,
    handle,
    source: "account-home",
    settings,
    remaining: Math.max(candidateLimit - discovered, 1)
  });
  for (const window of windows) {
    if (discovered >= candidateLimit) {
      break;
    }
    const query = `from:${handle} since:${window.since} until:${window.until}`;
    discovered += await discoverFromUrl({
      db,
      page,
      logger,
      url: searchUrlFor(query, "top"),
      handle,
      source: `search-top:${window.since}:${window.until}`,
      settings,
      remaining: Math.max(candidateLimit - discovered, 1)
    });
  }
  const jobs = db.listJobs({
    handle,
    statuses: ["pending"],
    limit: candidateLimit,
    includeExceeded: false,
    maxRetries: settings.maxRetries
  });
  logger.info("starting top-candidate detail crawl", { handle, jobs: jobs.length });
  for (const job of jobs) {
    await crawlOneJob({ db, job, page, logger, settings });
  }
  const ranked = rankPosts(db.listPostsByHandle(handle), top);
  const rankingPath = exportRankingMarkdown({ handle, ranked, rankingRoot: settings.rankingRoot });
  logger.info("ranking exported", { handle, rankingPath, rankedPosts: ranked.length });
  return rankingPath;
}

export async function crawlTopAccount({ db, options, logger }) {
  ensureBaseDirs();
  if (!options.handle) {
    throw new Error("crawl-top-account requires --handle");
  }
  const settings = optionsWithDefaults(options);
  const handle = normalizeHandle(options.handle);
  const top = parseIntegerOption(options.top, 20, "top");
  const fallbackWindow = lookbackDateWindow(parseIntegerOption(options["lookback-days"], 30, "lookback-days"));
  const since = options.since || fallbackWindow.since;
  const until = options.until || fallbackWindow.until;
  const candidateLimit = parseIntegerOption(options.limit, top * 2, "limit");
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: settings.headless
  });
  try {
    await crawlTopForHandle({ db, page, logger, settings, handle, since, until, top, candidateLimit });
  } finally {
    await context.close();
  }
}

export async function crawlHomepage({ db, options, logger }) {
  ensureBaseDirs();
  const accountInput = options["account-url"] || options.url;
  if (!accountInput) {
    throw new Error("crawl-homepage requires --account-url");
  }
  const settings = { ...optionsWithDefaults(options), searchMode: "top" };
  const { handle } = normalizeAccountHomepageUrl(accountInput);
  const top = parseIntegerOption(options.top, 50, "top");
  const fallbackWindow = lookbackDateWindow(parseIntegerOption(options["lookback-days"], 365, "lookback-days"));
  const since = options.since || fallbackWindow.since;
  const until = options.until || fallbackWindow.until;
  const candidateLimit = parseIntegerOption(options.limit, 80, "limit");
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: settings.headless
  });
  try {
    logger.info("homepage crawl started", {
      handle,
      since,
      until,
      minViews: settings.minViews,
      candidateLimit
    });
    await crawlTopForHandle({ db, page, logger, settings, handle, since, until, top, candidateLimit });
  } finally {
    await context.close();
  }
}

export async function autoRun({ db, options, logger }) {
  ensureBaseDirs();
  const settings = optionsWithDefaults(options);
  const config = readJsonFileIfExists(DEFAULT_PATHS.config, {});
  const autoDefaults = config.autoDefaults || {};
  const accounts = (config.accounts || [])
    .map((entry) => (typeof entry === "string" ? { handle: entry } : entry))
    .filter((entry) => entry && entry.handle);
  if (accounts.length === 0) {
    throw new Error(`No accounts configured. Add handles to ${DEFAULT_PATHS.config} under "accounts".`);
  }
  const lookbackDays = parseIntegerOption(options["lookback-days"], autoDefaults.lookbackDays ?? 30, "lookback-days");
  const defaultTop = parseIntegerOption(options.top, autoDefaults.top ?? 10, "top");
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: settings.headless
  });
  const results = [];
  try {
    for (const account of accounts) {
      const handle = normalizeHandle(account.handle);
      const top = parseIntegerOption(account.top, defaultTop, "top");
      const window = lookbackDateWindow(account.lookbackDays ?? lookbackDays);
      const since = account.since || window.since;
      const until = account.until || window.until;
      const candidateLimit = parseIntegerOption(account.limit, top * 2, "limit");
      logger.info("auto: account started", { handle, since, until, top, candidateLimit });
      try {
        const rankingPath = await crawlTopForHandle({
          db, page, logger, settings, handle, since, until, top, candidateLimit
        });
        results.push({ handle, status: "ok", rankingPath });
      } catch (error) {
        logger.error("auto: account failed, continuing with next", { handle, error: error.message });
        results.push({ handle, status: "failed", error: error.message });
      }
      await jitterSleep(settings.minDelayMs * 2, settings.maxDelayMs * 2, logger, "between-accounts");
    }
  } finally {
    await context.close();
  }
  logger.info("auto run complete", { results });
  console.log(JSON.stringify(results, null, 2));
  return results;
}

export async function resume({ db, options, logger }) {
  ensureBaseDirs();
  const settings = optionsWithDefaults(options);
  const handle = options.handle ? normalizeHandle(options.handle) : null;
  const jobs = db.listJobs({
    handle,
    statuses: ["pending", "failed", "running", "needs_manual"],
    limit: settings.limit,
    includeExceeded: false,
    maxRetries: settings.maxRetries
  });
  logger.info("resume jobs selected", { count: jobs.length, handle });
  const { context, page } = await launchPersistentBrowser({
    profileDir: settings.profileDir,
    browserChannel: settings.browserChannel,
    slowMoMs: settings.slowMoMs,
    headless: false
  });
  try {
    for (const job of jobs) {
      await crawlOneJob({ db, job, page, logger, settings });
    }
  } finally {
    await context.close();
  }
}
