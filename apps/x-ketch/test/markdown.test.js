import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mediaDirForPost, renderPostMarkdown } from "../src/markdown.js";
import { toRelativePath } from "../src/utils.js";

test("renders captured first comment from thread context", () => {
  const markdown = renderPostMarkdown({
    post_id: "1",
    canonical_url: "https://x.com/openai/status/1",
    author_handle: "openai",
    full_text: "Main post",
    expanded_text: "Main post",
    thread_context: [
      {
        position: 1,
        post_id: "2",
        canonical_url: "https://x.com/openai/status/2",
        author_handle: "openai",
        author_name: "OpenAI",
        created_at: "2026-06-14T00:00:00.000Z",
        text: "First comment body",
        is_first_comment: true
      }
    ],
    media: [],
    external_links: [],
    metrics: {}
  });

  assert.match(markdown, /## First Comment/);
  assert.match(markdown, /First comment body/);
  assert.match(markdown, /https:\/\/x\.com\/openai\/status\/2/);
});

test("renders captured comments with commenter name and handle", () => {
  const markdown = renderPostMarkdown({
    post_id: "1",
    canonical_url: "https://x.com/openai/status/1",
    author_handle: "openai",
    full_text: "Main post",
    expanded_text: "Main post",
    comments: [
      {
        position: 1,
        post_id: "2",
        canonical_url: "https://x.com/user/status/2",
        author_handle: "user",
        author_name: "Comment User",
        created_at: "2026-06-14T00:00:00.000Z",
        text: "Comment body"
      }
    ],
    thread_context: [],
    media: [],
    external_links: [],
    metrics: {}
  });

  assert.match(markdown, /## Comments/);
  assert.match(markdown, /Comment User \(@user\)/);
  assert.match(markdown, /Comment body/);
  assert.match(markdown, /https:\/\/x\.com\/user\/status\/2/);
});

test("renders local images relative to the account markdown folder", () => {
  const exportRoot = path.join(process.cwd(), "tmp", "markdown-root");
  const post = {
    post_id: "123",
    canonical_url: "https://x.com/openai/status/123",
    author_handle: "openai",
    full_text: "Post with image",
    expanded_text: "Post with image",
    media: [
      {
        type: "image",
        url: "https://pbs.twimg.com/media/example.jpg",
        local_path: toRelativePath(path.join(mediaDirForPost({ author_handle: "openai", post_id: "123" }, exportRoot), "01.jpg"))
      }
    ],
    external_links: [],
    thread_context: [],
    metrics: {}
  };

  const markdown = renderPostMarkdown(post, exportRoot);
  assert.match(markdown, /!\[image\]\(media\/123\/01\.jpg\)/);
});
