#!/usr/bin/env node
import { ArchiveDb } from "./db.js";
import { Logger } from "./logger.js";
import { writePostMarkdown } from "./markdown.js";
import { DEFAULT_PATHS, ensureBaseDirs, normalizeHandle, outputRootsFromConfig, parseCliArgs } from "./utils.js";
import { verifyArchive } from "./verify.js";

function printHelp() {
  console.log(`
X account post local archiver

Commands:
  init-profile [--url https://x.com/home] [--profile-dir profiles/edge-persistent]
  auto [--lookback-days 30] [--top 10]
      Crawl every account in config/accounts.json: discover top posts,
      archive details + images, export a ranking per account.
  crawl-homepage --account-url https://x.com/xxx [--min-views 5000|10000] [--limit 80] [--lookback-days 365]
  crawl-top-account --handle xxx [--since YYYY-MM-DD --until YYYY-MM-DD | --lookback-days 30] [--top 20] [--limit 40]
  rank-account --handle xxx [--top 50]
  crawl-account --handle xxx --since YYYY-MM-DD --until YYYY-MM-DD [--limit 5] [--window-days 7] [--search-mode live|top]
  crawl-url --url https://x.com/<handle>/status/<post_id>
  export-markdown --handle xxx
  resume [--handle xxx] [--limit 5]
  verify [--handle xxx] [--limit 10]

Common options:
  --profile-dir PATH
  --headless            (run collection commands without opening a browser window)
  --slow-mo-ms 120
  --min-delay-ms 1800
  --max-delay-ms 5200
  --max-retries 2
  --min-views 5000|10000
  --search-mode live|top
  --skip-media          (do not download post images locally)
  --include-first-comment
                        (load and save the first visible reply/comment on a status page)
  --include-comments    (load and save visible replies/comments with author name and handle)
  --max-comments 20     (maximum comments to save when --include-comments is enabled)
  --save-root PATH      (store JSON/HTML/screenshots plus account Markdown folders under PATH)
  --media-root PATH     (optional override; by default images live beside Markdown in <handle>/media/<post_id>/)
  --markdown-root PATH
  --ranking-root PATH

This tool uses the visible X web UI through Playwright. It does not use API
tokens, X API calls, private GraphQL endpoints, proxy pools, or challenge bypasses.
`);
}

async function main() {
  const { command, options } = parseCliArgs(process.argv.slice(2));
  if (!command || command === "help" || command === "--help") {
    printHelp();
    return;
  }

  ensureBaseDirs();
  const outputRoots = outputRootsFromConfig(options);
  const logger = new Logger({ command });
  const db = new ArchiveDb(DEFAULT_PATHS.db);
  const runId = db.beginRun(command, options);
  try {
    logger.info("command started", { command, options });
    if (command === "init-profile") {
      const { initProfile } = await import("./crawler.js");
      await initProfile(options, logger);
    } else if (command === "auto") {
      const { autoRun } = await import("./crawler.js");
      await autoRun({ db, options, logger });
    } else if (command === "crawl-homepage") {
      const { crawlHomepage } = await import("./crawler.js");
      await crawlHomepage({ db, options, logger });
    } else if (command === "crawl-top-account") {
      const { crawlTopAccount } = await import("./crawler.js");
      await crawlTopAccount({ db, options, logger });
    } else if (command === "rank-account") {
      if (!options.handle) {
        throw new Error("rank-account requires --handle");
      }
      const { rankPosts, exportRankingMarkdown } = await import("./ranking.js");
      const handle = normalizeHandle(options.handle);
      const top = Number.parseInt(options.top, 10) || 50;
      const ranked = rankPosts(db.listPostsByHandle(handle), top);
      const rankingPath = exportRankingMarkdown({ handle, ranked, rankingRoot: outputRoots.rankingRoot });
      logger.info("ranking exported", { handle, rankingPath, rankedPosts: ranked.length });
      console.log(rankingPath);
    } else if (command === "crawl-account") {
      const { crawlAccount } = await import("./crawler.js");
      await crawlAccount({ db, options, logger });
    } else if (command === "crawl-url") {
      const { crawlUrl } = await import("./crawler.js");
      await crawlUrl({ db, options, logger });
    } else if (command === "resume") {
      const { resume } = await import("./crawler.js");
      await resume({ db, options, logger });
    } else if (command === "export-markdown") {
      if (!options.handle) {
        throw new Error("export-markdown requires --handle");
      }
      const handle = normalizeHandle(options.handle);
      const posts = db.listPostsByHandle(handle);
      for (const post of posts) {
        const markdownPath = writePostMarkdown(post, outputRoots.markdownRoot);
        db.updatePostMarkdownPath(post.post_id, markdownPath);
      }
      logger.info("markdown export complete", { handle, count: posts.length });
    } else if (command === "verify") {
      const result = verifyArchive({ db, options, logger });
      console.log(JSON.stringify(result, null, 2));
      if (result.issues.length > 0) {
        process.exitCode = 2;
      }
    } else if (command === "stats") {
      console.log(JSON.stringify(db.counts(), null, 2));
    } else {
      throw new Error(`Unknown command: ${command}`);
    }
    db.finishRun(runId, "ok");
    logger.info("command finished", { command });
  } catch (error) {
    db.finishRun(runId, "failed", error.message);
    logger.error("command failed", { error: error.message, stack: error.stack });
    process.exitCode = 1;
  } finally {
    db.close();
    await logger.close();
  }
}

await main();
