import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { DEFAULT_PATHS, ensureDir, jitterSleep, randomInt } from "./utils.js";

export function resolveEdgeExecutablePath() {
  const roots = [
    process.env["ProgramFiles(x86)"],
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA
  ].filter(Boolean);
  const candidates = [
    ...roots.map((root) => path.join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error("Microsoft Edge executable was not found. Install Microsoft Edge, then retry.");
  }
  return found;
}

export async function launchPersistentBrowser({
  profileDir = DEFAULT_PATHS.profile,
  browserChannel = "chromium",
  slowMoMs = 120,
  headless = false
} = {}) {
  ensureDir(profileDir);
  const normalizedChannel = browserChannel === "edge" ? "msedge" : browserChannel;
  const launchOptions = {
    headless,
    slowMo: slowMoMs,
    viewport: { width: 1365, height: 900 },
    locale: "en-US",
    colorScheme: "light",
    acceptDownloads: false
  };
  if (normalizedChannel === "msedge") {
    launchOptions.executablePath = resolveEdgeExecutablePath();
  } else if (normalizedChannel && normalizedChannel !== "chromium") {
    launchOptions.channel = normalizedChannel;
  }
  const context = await chromium.launchPersistentContext(profileDir, launchOptions);
  context.setDefaultTimeout(15000);
  context.setDefaultNavigationTimeout(60000);
  const page = context.pages()[0] || await context.newPage();
  return { context, page };
}

export async function waitForEnter(message) {
  const rl = readline.createInterface({ input, output });
  try {
    await rl.question(message);
  } finally {
    rl.close();
  }
}

export async function detectAccessIssue(page) {
  const url = page.url();
  const title = await page.title().catch(() => "");
  const bodyText = await page.locator("body").innerText({ timeout: 3000 }).catch(() => "");
  const articleCount = await page.locator("article").count().catch(() => 0);
  const statusHrefCount = await page.locator('a[href*="/status/"], a[href*="/statuses/"]').count().catch(() => 0);
  const text = `${title}\n${bodyText}`.slice(0, 12000);
  const checks = [
    {
      type: "login",
      pattern: /(log in to x|sign in to x|login to x|登录 X|登入 X|\/i\/flow\/login)/i
    },
    {
      type: "captcha_or_challenge",
      pattern: /(captcha|challenge|verify you are human|unusual activity|unusual traffic|验证码|验证你是真人|安全检查)/i
    },
    {
      type: "rate_limit_or_block",
      pattern: /(rate limit|too many requests|try again later|temporarily restricted|暂时受限|请求过多)/i
    },
    {
      type: "load_failure",
      pattern: /(something went wrong|加载失败|出错了|出了点问题)/i
    }
  ];
  if (/\/i\/flow\/login/i.test(url)) {
    return { blocked: true, type: "login", url, title, excerpt: text.slice(0, 500) };
  }
  if (!bodyText.trim()) {
    return { blocked: true, type: "blank_page", url, title, excerpt: "" };
  }
  for (const check of checks) {
    if (check.pattern.test(text)) {
      return { blocked: true, type: check.type, url, title, excerpt: text.slice(0, 500) };
    }
  }
  if (articleCount === 0 && /\b(retry|try again)\b|重试/i.test(text)) {
    return { blocked: true, type: "load_failure", url, title, excerpt: text.slice(0, 500) };
  }
  return { blocked: false, url, title, articleCount, statusHrefCount, excerpt: text.slice(0, 500) };
}

export async function pauseForManualIntervention(page, logger, issue) {
  logger.warn("manual intervention required", issue);
  console.log("");
  console.log("Browser is paused because X is asking for login, verification, rate-limit recovery, or manual retry.");
  console.log("Handle it in the visible browser window. The script will continue only after you press Enter here.");
  await waitForEnter("Press Enter after manual handling, or Ctrl+C to stop: ");
  await page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
}

export async function ensurePageUsable(page, logger, { headless = false } = {}) {
  const issue = await detectAccessIssue(page);
  if (!issue.blocked) {
    return;
  }
  if (headless) {
    logger.warn("manual intervention required in headless mode", issue);
    throw new Error(`Manual intervention required in headed mode: ${issue.type}`);
  }
  await pauseForManualIntervention(page, logger, issue);
  const after = await detectAccessIssue(page);
  if (after.blocked) {
    throw new Error(`Manual intervention still required: ${after.type}`);
  }
}

export async function clickExpandableControls(page, logger) {
  const textPatterns = [
    /^(Show more|View more|\u663e\u793a\u66f4\u591a|\u986f\u793a\u66f4\u591a|\u67e5\u770b\u66f4\u591a)$/i,
    /^(\u5c55\u5f00|\u5c55\u958b)$/i
  ];
  for (const pattern of textPatterns) {
    const locator = page.getByText(pattern);
    const count = Math.min(await locator.count().catch(() => 0), 5);
    for (let index = 0; index < count; index += 1) {
      const item = locator.nth(index);
      if (!(await item.isVisible().catch(() => false))) {
        continue;
      }
      try {
        await item.click({ timeout: 2000 });
        logger.info("clicked expandable control", { textPattern: String(pattern) });
        await page.waitForTimeout(randomInt(400, 1000));
      } catch (error) {
        logger.debug("expandable control click skipped", { error: error.message });
      }
    }
  }
}

export async function collectStatusUrlsFromPage(page) {
  return page.evaluate(() => {
    const hrefs = new Set();
    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = anchor.href || anchor.getAttribute("href") || "";
      if (/\/status(?:es)?\/\d+/i.test(href)) {
        hrefs.add(href);
      }
    }
    for (const html of [document.documentElement.innerHTML || "", document.body?.innerHTML || ""]) {
      for (const match of html.matchAll(/(?:https?:\/\/(?:x|twitter)\.com)?\/[A-Za-z0-9_]{1,15}\/status(?:es)?\/\d+/gi)) {
        hrefs.add(new URL(match[0], location.origin).href);
      }
    }
    return [...hrefs];
  });
}

export async function discoveryDiagnostics(page) {
  return page.evaluate(() => {
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
    const anchors = [...document.querySelectorAll("a[href]")];
    const statusLinks = anchors.filter((anchor) => /\/status(?:es)?\/\d+/i.test(anchor.href || anchor.getAttribute("href") || ""));
    return {
      url: location.href,
      title: document.title,
      bodyLength: text.length,
      excerpt: text.slice(0, 500),
      articleCount: document.querySelectorAll("article").length,
      anchorCount: anchors.length,
      statusHrefCount: statusLinks.length,
      tweetTextCount: document.querySelectorAll('[data-testid="tweetText"]').length
    };
  }).catch((error) => ({ error: error.message }));
}

export async function scrollAndCollectStatusUrls(page, {
  logger,
  maxScrolls = 6,
  limit = 50,
  minDelayMs = 1800,
  maxDelayMs = 5200,
  headless = false
} = {}) {
  const seen = new Set();
  const hrefs = [];
  for (let index = 0; index <= maxScrolls; index += 1) {
    const pageHrefs = await collectStatusUrlsFromPage(page);
    for (const href of pageHrefs) {
      if (!seen.has(href)) {
        seen.add(href);
        hrefs.push(href);
      }
    }
    logger?.info("discovered status hrefs on page", {
      scroll: index,
      total: hrefs.length
    });
    if (hrefs.length >= limit) {
      break;
    }
    await page.mouse.wheel(0, randomInt(850, 1700));
    await jitterSleep(minDelayMs, maxDelayMs, logger, "post-discovery-scroll");
    await ensurePageUsable(page, logger, { headless });
  }
  if (hrefs.length === 0) {
    logger?.warn("no status hrefs discovered after scrolling", await discoveryDiagnostics(page));
  }
  return hrefs;
}
