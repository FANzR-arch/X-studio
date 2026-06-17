import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PATHS, ensureDir, fromRelativePath, sanitizeFilename, toRelativePath } from "./utils.js";

function yamlValue(value) {
  if (value === null || value === undefined || value === "") {
    return "null";
  }
  return JSON.stringify(value);
}

function listBlock(items, mapper) {
  if (!items || items.length === 0) {
    return "_None captured._";
  }
  return items.map(mapper).join("\n");
}

function codeJson(value) {
  return `\`\`\`json\n${JSON.stringify(value ?? null, null, 2)}\n\`\`\``;
}

function commentAuthor(comment) {
  const name = comment.author_name || "";
  const handle = comment.author_handle ? `(@${comment.author_handle})` : "";
  return [name, handle].filter(Boolean).join(" ") || comment.post_id || "unknown";
}

function renderComment(comment, index) {
  return [
    `### ${index + 1}. ${commentAuthor(comment)}`,
    comment.canonical_url ? `Source: [${comment.canonical_url}](${comment.canonical_url})` : null,
    comment.created_at ? `Created: ${comment.created_at}` : null,
    "",
    comment.text || "_No text captured._"
  ].filter((line) => line !== null).join("\n");
}

export function markdownPathForPost(post, exportRoot = DEFAULT_PATHS.exports) {
  const handle = sanitizeFilename(post.author_handle || "unknown");
  const created = post.created_at ? post.created_at.slice(0, 10) : "unknown-date";
  const file = `${created}_${sanitizeFilename(post.post_id)}.md`;
  return path.join(exportRoot, handle, file);
}

export function mediaDirForPost(post, exportRoot = DEFAULT_PATHS.exports) {
  const handle = sanitizeFilename(post.author_handle || "unknown");
  return path.join(exportRoot, handle, "media", sanitizeFilename(post.post_id));
}

export function renderPostMarkdown(post, exportRoot = DEFAULT_PATHS.exports) {
  const titleText = String(post.full_text || post.expanded_text || "").split("\n").find(Boolean) || post.canonical_url;
  const title = titleText.length > 90 ? `${titleText.slice(0, 87)}...` : titleText;
  const media = Array.isArray(post.media) ? post.media : [];
  const links = Array.isArray(post.external_links) ? post.external_links : [];
  const context = Array.isArray(post.thread_context) ? post.thread_context : [];
  const firstComment = post.first_comment || context.find((item) => item.is_first_comment) || null;
  const comments = Array.isArray(post.comments) && post.comments.length
    ? post.comments
    : firstComment ? [firstComment] : [];
  return `---
post_id: ${yamlValue(post.post_id)}
canonical_url: ${yamlValue(post.canonical_url)}
author_handle: ${yamlValue(post.author_handle)}
author_name: ${yamlValue(post.author_name)}
created_at: ${yamlValue(post.created_at)}
collected_at: ${yamlValue(post.collected_at)}
parse_status: ${yamlValue(post.parse_status)}
raw_html_path: ${yamlValue(post.raw_html_path)}
screenshot_path: ${yamlValue(post.screenshot_path)}
json_path: ${yamlValue(post.json_path)}
---

# ${title}

Source: [${post.canonical_url}](${post.canonical_url})

Author: ${post.author_name || ""} ${post.author_handle ? `(@${post.author_handle})` : ""}

Created: ${post.created_at || "unknown"}

Collected: ${post.collected_at || "unknown"}

## Text

${post.expanded_text || post.full_text || "_No text captured._"}

## First Comment

${firstComment ? [
    firstComment.canonical_url ? `Source: [${firstComment.canonical_url}](${firstComment.canonical_url})` : null,
    firstComment.author_handle ? `Author: ${firstComment.author_name || ""} (@${firstComment.author_handle})` : null,
    firstComment.created_at ? `Created: ${firstComment.created_at}` : null,
    "",
    firstComment.text || "_No text captured._"
  ].filter((line) => line !== null).join("\n") : "_Not captured._"}

## Comments

${comments.length ? comments.map(renderComment).join("\n\n") : "_Not captured._"}

## Links

${listBlock(links, (link) => `- [${link.text || link.url}](${link.url})`)}

## Media

${listBlock(media, (item) => {
    const label = `- ${item.type || "media"}: ${item.url || item.poster || "unknown"}${item.alt ? ` (${item.alt})` : ""}`;
    if (!item.local_path) {
      return label;
    }
    const markdownDir = path.dirname(markdownPathForPost(post, exportRoot));
    const relative = path.relative(markdownDir, fromRelativePath(item.local_path)).replace(/\\/g, "/");
    return `${label}\n  ![${item.alt || "image"}](${relative})`;
  })}

## Quoted Post

${post.quoted_post ? codeJson(post.quoted_post) : "_None captured._"}

## Reply To

${post.reply_to ? codeJson(post.reply_to) : "_None captured._"}

## Thread Context

${context.length ? context.map((item) => {
    const label = item.position === 0 ? "target" : item.position > 0 ? `+${item.position}` : String(item.position);
    return `### ${label}: ${item.canonical_url || item.post_id || "unknown"}\n\n${item.text || "_No text captured._"}`;
  }).join("\n\n") : "_No thread context captured._"}

## Metrics

${codeJson(post.metrics || {})}
`;
}

export function writePostMarkdown(post, exportRoot = DEFAULT_PATHS.exports) {
  const absolutePath = markdownPathForPost(post, exportRoot);
  ensureDir(path.dirname(absolutePath));
  fs.writeFileSync(absolutePath, renderPostMarkdown(post, exportRoot), "utf8");
  return toRelativePath(absolutePath);
}

export function markdownExists(post) {
  return Boolean(post.markdown_path && fs.existsSync(fromRelativePath(post.markdown_path)));
}
