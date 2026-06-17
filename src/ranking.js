import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_PATHS,
  ensureDir,
  isoNow,
  parseMetricCount,
  sanitizeFilename,
  toRelativePath
} from "./utils.js";

export const SCORE_WEIGHTS = {
  views: 1,
  likes: 8,
  reposts: 20,
  replies: 12,
  bookmarks: 10
};

export function computeScore(metrics = {}, weights = SCORE_WEIGHTS) {
  const parsed = {};
  let score = 0;
  let hasAnyMetric = false;
  for (const [key, weight] of Object.entries(weights)) {
    const count = parseMetricCount(metrics[key]);
    if (count === null) {
      continue;
    }
    parsed[key] = count;
    score += count * weight;
    hasAnyMetric = true;
  }
  return { score, parsed, hasAnyMetric };
}

export function rankPosts(posts, limit = 50) {
  return posts
    .map((post) => {
      const { score, parsed, hasAnyMetric } = computeScore(post.metrics || {});
      return { post, score, parsedMetrics: parsed, hasAnyMetric };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, limit));
}

function metricCell(value) {
  return value === undefined ? "-" : String(value);
}

function excerpt(text, maxLength = 80) {
  const oneLine = String(text || "").replace(/\s+/g, " ").trim();
  if (!oneLine) {
    return "_No text captured._";
  }
  return oneLine.length > maxLength ? `${oneLine.slice(0, maxLength - 3)}...` : oneLine;
}

export function renderRankingMarkdown({ handle, ranked }) {
  const lines = [
    `# @${handle} 高流量帖子榜单`,
    "",
    `Generated: ${isoNow()}`,
    "",
    `Score = views*${SCORE_WEIGHTS.views} + likes*${SCORE_WEIGHTS.likes} + reposts*${SCORE_WEIGHTS.reposts} + replies*${SCORE_WEIGHTS.replies} + bookmarks*${SCORE_WEIGHTS.bookmarks}`,
    ""
  ];
  ranked.forEach(({ post, score, parsedMetrics, hasAnyMetric }, index) => {
    lines.push(
      `## ${index + 1}. ${excerpt(post.full_text)}`,
      "",
      `- URL: ${post.canonical_url}`,
      `- 发布时间: ${post.created_at || "unknown"}`,
      `- score: ${hasAnyMetric ? score : "无可用指标"}`,
      `- views: ${metricCell(parsedMetrics.views)} | likes: ${metricCell(parsedMetrics.likes)} | reposts: ${metricCell(parsedMetrics.reposts)} | replies: ${metricCell(parsedMetrics.replies)} | bookmarks: ${metricCell(parsedMetrics.bookmarks)}`,
      `- Markdown: ${post.markdown_path || "-"}`,
      `- 截图: ${post.screenshot_path || "-"}`,
      ""
    );
  });
  if (ranked.length === 0) {
    lines.push("_数据库中没有该账号的帖子，请先采集。_", "");
  }
  return `${lines.join("\n")}\n`;
}

export function exportRankingMarkdown({ handle, ranked, rankingRoot = DEFAULT_PATHS.rankings }) {
  ensureDir(rankingRoot);
  const absolutePath = path.join(rankingRoot, `${sanitizeFilename(handle)}_top_posts.md`);
  fs.writeFileSync(absolutePath, renderRankingMarkdown({ handle, ranked }), "utf8");
  return toRelativePath(absolutePath);
}
