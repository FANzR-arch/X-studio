import fs from "node:fs";
import { fromRelativePath, parseIntegerOption } from "./utils.js";

function exists(relativeOrAbsolutePath) {
  const filePath = fromRelativePath(relativeOrAbsolutePath);
  return Boolean(filePath && fs.existsSync(filePath));
}

export function verifyArchive({ db, options, logger }) {
  const limit = parseIntegerOption(options.limit, 10, "limit");
  const handle = options.handle || null;
  const counts = db.counts();
  const sample = db.samplePosts({ handle, limit });
  const issues = [];
  for (const post of sample) {
    if (!exists(post.raw_html_path)) {
      issues.push({ post_id: post.post_id, field: "raw_html_path", path: post.raw_html_path });
    }
    if (!exists(post.json_path)) {
      issues.push({ post_id: post.post_id, field: "json_path", path: post.json_path });
    }
    if (!exists(post.screenshot_path)) {
      issues.push({ post_id: post.post_id, field: "screenshot_path", path: post.screenshot_path });
    }
    if (!exists(post.markdown_path)) {
      issues.push({ post_id: post.post_id, field: "markdown_path", path: post.markdown_path });
    }
    if (!post.canonical_url || !post.post_id) {
      issues.push({ post_id: post.post_id, field: "identity", path: null });
    }
  }
  const result = {
    counts,
    sampledPosts: sample.length,
    issues
  };
  logger.info("verify complete", result);
  return result;
}
